import type pg from 'pg';
import { withTransaction, type Queryable } from '../../db/pool.js';
import { appError } from '../../lib/errors.js';
import { getPlanById } from '../plans/service.js';
import { getSafetyStatus } from '../safety/service.js';
import * as repo from './repo.js';
import type { SessionRow } from './repo.js';
import type {
  Session,
  SessionDetail,
  SessionListItem,
  SessionSummary,
  SetLog,
  SetLogBody,
} from './schema.js';

const isFkViolation = (err: unknown) => (err as { code?: string } | null)?.code === '23503';
const gone = () => appError('UNAUTHENTICATED', 'Authentication required'); // account deleted, token still valid
const notFound = () => appError('NOT_FOUND', 'Session not found');

const toSession = (r: SessionRow): Session => ({
  id: r.id,
  planId: r.planId,
  week: r.week,
  sessionIndex: r.sessionIndex,
  status: r.status,
  blocks: r.blocks,
  startedAt: r.startedAt.toISOString(),
  completedAt: r.completedAt ? r.completedAt.toISOString() : null,
});

/**
 * API-9. Safety first (FR-2), then plan ownership (404), then PLAN_NOT_ACTIVE (EC-14), then the week/index lookup.
 * The plan's blocks are copied into the session.
 */
export async function startSession(
  db: pg.Pool,
  now: Date,
  userId: string,
  input: { planId: string; week: number; sessionIndex: number },
): Promise<Session> {
  if (!(await getSafetyStatus(db, userId)).accepted)
    throw appError('SAFETY_NOT_ACCEPTED', 'Accept the safety check before starting a workout');
  const plan = await getPlanById(db, userId, input.planId);
  if (!plan) throw appError('NOT_FOUND', 'Plan not found');
  if (!plan.active) throw appError('PLAN_NOT_ACTIVE', 'Sessions can only start from your active plan');
  const planned = plan.weeks
    .find((w) => w.week === input.week)
    ?.sessions.find((s) => s.index === input.sessionIndex);
  if (!planned) throw appError('NOT_FOUND', 'That week or session is not in the plan');
  try {
    // One statement ties the insert to the plan still being the user's active one, so a concurrent regeneration
    // (which deactivates the plan) cannot slip a session onto a replaced plan.
    const insert = () =>
      repo.insertSessionFromActivePlan(db, {
        userId,
        planId: plan.id,
        week: input.week,
        sessionIndex: input.sessionIndex,
        blocks: planned.blocks,
        startedAt: now,
      });
    let row: Awaited<ReturnType<typeof insert>>;
    // A concurrent plan regeneration can make Postgres abort one side with a deadlock (40P01); the statement is a
    // single idempotent-until-committed insert, so retrying it is safe.
    for (let attempt = 1; ; attempt++) {
      try {
        row = await insert();
        break;
      } catch (err) {
        if ((err as { code?: string } | null)?.code !== '40P01' || attempt >= 3) throw err;
      }
    }
    if (row) return toSession(row);
  } catch (err) {
    if (isFkViolation(err)) throw gone();
    throw err;
  }
  // No row: the plan stopped being active (or was deleted) after the read above.
  const again = await getPlanById(db, userId, input.planId);
  if (!again) throw appError('NOT_FOUND', 'Plan not found');
  throw appError('PLAN_NOT_ACTIVE', 'Sessions can only start from your active plan');
}

export const listUserSessions = (
  db: Queryable,
  userId: string,
  limit: number,
  offset: number,
): Promise<{ items: SessionListItem[]; total: number; limit: number; offset: number }> =>
  repo.listSessions(db, userId, limit, offset).then((r) => ({ ...r, limit, offset }));

export async function getSessionDetail(db: Queryable, userId: string, id: string): Promise<SessionDetail> {
  const row = await repo.findSession(db, userId, id);
  if (!row) throw notFound();
  return { ...toSession(row), sets: await repo.listSets(db, userId, id), summary: row.summary };
}

/**
 * API-12. One transaction holds the session row lock, so concurrent writes (and complete) queue up; the unique key
 * (session, exercise, set number) turns a retry or double click into SET_EXISTS (D-17, EC-9).
 */
export async function logSet(
  db: pg.Pool,
  now: Date,
  userId: string,
  sessionId: string,
  body: SetLogBody,
): Promise<SetLog> {
  return withTransaction(async (client) => {
    const s = await repo.findSession(client, userId, sessionId, true);
    if (!s) throw notFound();
    if (s.status === 'completed') {
      // A retry of a set saved before completion is SET_EXISTS so the client counts it saved (D-17, EC-9).
      if (await repo.findSet(client, userId, sessionId, body.exerciseId, body.setNumber))
        throw appError('SET_EXISTS', 'This set is already saved');
      throw appError('SESSION_COMPLETED', 'This session is already completed');
    }
    const block = s.blocks.find((b) => b.exerciseId === body.exerciseId);
    if (!block)
      throw appError('VALIDATION_ERROR', 'Exercise is not in this session', [
        { path: '/exerciseId', message: 'Not an exercise of this session' },
      ]);
    if (body.setNumber > block.sets)
      throw appError('VALIDATION_ERROR', 'Set number is beyond the planned sets', [
        { path: '/setNumber', message: `This exercise has ${block.sets} sets in this session` },
      ]);
    const log = await repo.insertSet(client, userId, sessionId, body, now);
    if (!log) throw appError('SET_EXISTS', 'This set is already saved');
    return log;
  }, db);
}

/** API-13: idempotent; a repeat returns the stored session unchanged. */
export async function completeSession(db: pg.Pool, now: Date, userId: string, id: string): Promise<Session> {
  return withTransaction(async (client) => {
    const s = await repo.findSession(client, userId, id, true);
    if (!s) throw notFound();
    return toSession(s.status === 'completed' ? s : await repo.markCompleted(client, userId, id, now));
  }, db);
}

/** API-18 (FR-49): set logs go with the session (FK cascade). */
export async function deleteUserSession(db: Queryable, userId: string, id: string): Promise<void> {
  if (!(await repo.deleteSession(db, userId, id))) throw notFound();
}

// --- For ST-08 (coach next-set and summary). All take a Pool or a transaction client; ownership is enforced. ---

/** One session of this user (blocks, status, stored summary), or null. */
export async function getSessionForCoach(
  client: Queryable,
  userId: string,
  sessionId: string,
): Promise<(Session & { summary: SessionSummary | null }) | null> {
  const row = await repo.findSession(client, userId, sessionId);
  return row ? { ...toSession(row), summary: row.summary } : null;
}

/** The set just logged, or null when the session or the set does not exist for this user. */
export const getSetForCoach = (
  client: Queryable,
  userId: string,
  sessionId: string,
  exerciseId: string,
  setNumber: number,
): Promise<SetLog | null> => repo.findSet(client, userId, sessionId, exerciseId, setNumber);

/** Every set of the session in creation order; empty for an unknown or foreign session. */
export const listSessionSets = (client: Queryable, userId: string, sessionId: string): Promise<SetLog[]> =>
  repo.listSets(client, userId, sessionId);

/** Stores the next-set answer on the set log (the `recommendation` field). False when the set is not this user's. */
export const saveSetRecommendation = (
  client: Queryable,
  userId: string,
  setId: string,
  recommendation: Record<string, unknown>,
): Promise<boolean> => repo.saveRecommendation(client, userId, setId, recommendation);

/** Stores the session summary (replaces an earlier one). False when the session is not this user's. */
export const saveSessionSummary = (
  client: Queryable,
  userId: string,
  sessionId: string,
  summary: SessionSummary,
): Promise<boolean> => repo.saveSummary(client, userId, sessionId, summary);

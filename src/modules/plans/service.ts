import type pg from 'pg';
import { withTransaction, type Queryable } from '../../db/pool.js';
import { appError } from '../../lib/errors.js';
import type { CoachCall } from '../coach/limits.js';
import { templatePlan } from '../coach/providers/rules.js';
import type { PlanInput } from '../coach/schemas.js';
import { userExists } from '../auth/repo.js';
import { getProfile } from '../profile/service.js';
import * as repo from './repo.js';
import type { PlanRow } from './repo.js';
import type { Plan, PlanProgress, PlanWeeks } from './schema.js';
import { PlanInvalidError, validatePlan } from './validate.js';

const WEEK_MS = 7 * 86_400_000;

/** D-20: week from the plan's age (injectable clock), capped at 4. */
export function currentWeek(createdAt: Date, now: Date): number {
  return Math.min(4, Math.max(0, Math.floor((now.getTime() - createdAt.getTime()) / WEEK_MS)) + 1);
}

/** D-20: lowest session index of the current week without a completed session of mine; null when all are done. */
export async function computeProgress(db: Queryable, plan: PlanRow, now: Date): Promise<PlanProgress> {
  const week = currentWeek(plan.createdAt, now);
  const done = await repo.completedIndexes(db, plan.userId, plan.id, week);
  const sessions = plan.weeks.find((w) => w.week === week)?.sessions ?? [];
  const next = sessions.find((s) => !done.has(s.index));
  return { currentWeek: week, todaySessionIndex: next ? next.index : null };
}

async function toPlan(db: Queryable, row: PlanRow, now: Date): Promise<Plan> {
  return {
    id: row.id,
    source: row.source,
    goal: row.goal,
    createdAt: row.createdAt.toISOString(),
    progress: await computeProgress(db, row, now),
    weeks: row.weeks,
  };
}

/**
 * The user's active plan with `progress`, or null. For ST-07 (start a session) and the Today/Plan screens.
 * Takes a Pool or a transaction client; `now` is `app.now()`.
 */
export async function getActivePlan(client: Queryable, userId: string, now: Date): Promise<Plan | null> {
  const row = await repo.findActive(client, userId);
  return row ? toPlan(client, row, now) : null;
}

/**
 * A plan of this user by id, active or not (ST-07 needs the stored blocks and `active` for PLAN_NOT_ACTIVE).
 * null when it does not exist or belongs to someone else.
 */
export async function getPlanById(
  client: Queryable,
  userId: string,
  planId: string,
): Promise<{ id: string; active: boolean; weeks: PlanWeeks } | null> {
  const row = await repo.findById(client, userId, planId);
  return row ? { id: row.id, active: row.active, weeks: row.weeks } : null;
}

export interface GenerateDeps {
  db: pg.Pool;
  now: () => Date;
  coachCall: CoachCall;
}

/**
 * FR-28: plan from the stored profile via the coach chain. The answer is validated and repaired in code; anything
 * unusable, or an answer from `rules`, becomes the built-in template with source "template" (D-7). The new plan
 * replaces the active one in one transaction behind a per-user lock (EC-10); the old plan is kept inactive.
 */
export async function generatePlan(
  deps: GenerateDeps,
  userId: string,
  opts: { signal?: AbortSignal } = {},
): Promise<Plan> {
  const profile = await getProfile(deps.db, userId);
  if (
    !profile.experience ||
    !profile.goal ||
    profile.daysPerWeek === null ||
    profile.sessionMinutes === null
  ) {
    // A token that outlives its deleted account is 401, like the other routes, not a misleading PROFILE_REQUIRED.
    if (!(await userExists(deps.db, userId))) throw appError('UNAUTHENTICATED', 'Authentication required');
    throw appError('PROFILE_REQUIRED', 'Save your profile before creating a plan');
  }
  const input: PlanInput = {
    experience: profile.experience,
    goal: profile.goal,
    daysPerWeek: profile.daysPerWeek,
    sessionMinutes: profile.sessionMinutes,
  };
  const answer = await deps.coachCall(userId, 'generatePlan', (coach) =>
    coach.generatePlan(input, { signal: opts.signal }),
  );

  // The client hung up during the model call: its answer (possibly from `rules`) must not replace the active plan.
  if (opts.signal?.aborted) throw Object.assign(new Error('Client closed request'), { statusCode: 499 });

  let source = answer.kind === 'rules' ? 'template' : answer.source;
  let weeks: PlanWeeks;
  try {
    weeks = validatePlan(answer.result, input);
  } catch (err) {
    if (!(err instanceof PlanInvalidError)) throw err;
    source = 'template';
    weeks = validatePlan(templatePlan(input), input);
  }

  try {
    const row = await withTransaction(async (client) => {
      if (!(await repo.lockUser(client, userId)))
        throw appError('UNAUTHENTICATED', 'Authentication required');
      const createdAt = deps.now(); // taken under the lock, so plan order follows lock order
      await repo.deactivateAll(client, userId);
      return repo.insertActive(client, { userId, source, goal: input.goal, weeks, createdAt });
    }, deps.db);
    return await toPlan(deps.db, row, deps.now());
  } catch (err) {
    if ((err as { code?: string } | null)?.code === '23503')
      throw appError('UNAUTHENTICATED', 'Authentication required');
    throw err;
  }
}

export async function requireActivePlan(db: Queryable, userId: string, now: Date): Promise<Plan> {
  const plan = await getActivePlan(db, userId, now);
  if (!plan) throw appError('NO_ACTIVE_PLAN', 'You have no active plan');
  return plan;
}

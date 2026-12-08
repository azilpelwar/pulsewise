import type { Queryable } from '../../db/pool.js';
import type { PlanBlock } from '../plans/schema.js';
import type { SessionListItem, SessionSummary, SetLog, SetLogBody } from './schema.js';

export interface SessionRow {
  id: string;
  userId: string;
  planId: string | null;
  week: number | null;
  sessionIndex: number | null;
  status: 'in_progress' | 'completed';
  blocks: PlanBlock[];
  summary: SessionSummary | null;
  startedAt: Date;
  completedAt: Date | null;
}

interface SRow {
  id: string;
  user_id: string;
  plan_id: string | null;
  week: number | null;
  session_index: number | null;
  status: SessionRow['status'];
  blocks: PlanBlock[];
  summary: SessionSummary | null;
  started_at: Date;
  completed_at: Date | null;
}
const S_COLS = 'id, user_id, plan_id, week, session_index, status, blocks, summary, started_at, completed_at';
const toSession = (r: SRow): SessionRow => ({
  id: r.id,
  userId: r.user_id,
  planId: r.plan_id,
  week: r.week,
  sessionIndex: r.session_index,
  status: r.status,
  blocks: r.blocks,
  summary: r.summary,
  startedAt: r.started_at,
  completedAt: r.completed_at,
});

interface LRow {
  id: string;
  session_id: string;
  exercise_id: string;
  set_number: number;
  target_reps: number | null;
  target_seconds: number | null;
  reps_done: number;
  reps_left: number | null;
  reps_right: number | null;
  partial_reps: number;
  hold_seconds: number;
  avg_rep_ms: number;
  top_form_issue: string | null;
  reps: SetLog['reps'];
  rpe: number;
  pain: SetLog['pain'];
  recommendation: SetLog['recommendation'];
  created_at: Date;
}
const L_COLS = `id, session_id, exercise_id, set_number, target_reps, target_seconds, reps_done, reps_left,
  reps_right, partial_reps, hold_seconds, avg_rep_ms, top_form_issue, reps, rpe, pain, recommendation, created_at`;
const toSet = (r: LRow): SetLog => ({
  id: r.id,
  sessionId: r.session_id,
  exerciseId: r.exercise_id,
  setNumber: r.set_number,
  ...(r.target_reps !== null ? { targetReps: r.target_reps } : {}),
  ...(r.target_seconds !== null ? { targetSeconds: r.target_seconds } : {}),
  repsDone: r.reps_done,
  repsLeft: r.reps_left,
  repsRight: r.reps_right,
  partialReps: r.partial_reps,
  holdSeconds: r.hold_seconds,
  avgRepMs: r.avg_rep_ms,
  topFormIssue: r.top_form_issue,
  reps: r.reps,
  rpe: r.rpe,
  pain: r.pain,
  recommendation: r.recommendation,
  createdAt: r.created_at.toISOString(),
});

/**
 * Inserts a session only while the plan is the user's active one (FOR SHARE blocks a concurrent regeneration from
 * deactivating it until this commits); null when it is not.
 */
export async function insertSessionFromActivePlan(
  db: Queryable,
  s: {
    userId: string;
    planId: string;
    week: number;
    sessionIndex: number;
    blocks: PlanBlock[];
    startedAt: Date;
  },
): Promise<SessionRow | null> {
  const { rows } = await db.query<SRow>(
    `INSERT INTO sessions (user_id, plan_id, week, session_index, blocks, started_at)
     SELECT user_id, id, $3, $4, $5::jsonb, $6 FROM plans WHERE id = $2 AND user_id = $1 AND active FOR SHARE
     RETURNING ${S_COLS}`,
    [s.userId, s.planId, s.week, s.sessionIndex, JSON.stringify(s.blocks), s.startedAt],
  );
  return rows[0] ? toSession(rows[0]) : null;
}

/** Ownership is in the WHERE clause. `lock` takes the row lock so set writes and complete queue up. */
export async function findSession(
  db: Queryable,
  userId: string,
  id: string,
  lock = false,
): Promise<SessionRow | null> {
  const { rows } = await db.query<SRow>(
    `SELECT ${S_COLS} FROM sessions WHERE id = $1 AND user_id = $2${lock ? ' FOR UPDATE' : ''}`,
    [id, userId],
  );
  return rows[0] ? toSession(rows[0]) : null;
}

export async function markCompleted(
  db: Queryable,
  userId: string,
  id: string,
  at: Date,
): Promise<SessionRow> {
  const { rows } = await db.query<SRow>(
    `UPDATE sessions SET status = 'completed', completed_at = $3 WHERE id = $1 AND user_id = $2 RETURNING ${S_COLS}`,
    [id, userId, at],
  );
  return toSession(rows[0]!);
}

export async function deleteSession(db: Queryable, userId: string, id: string): Promise<boolean> {
  const { rowCount } = await db.query('DELETE FROM sessions WHERE id = $1 AND user_id = $2', [id, userId]);
  return (rowCount ?? 0) > 0;
}

export async function saveSummary(
  db: Queryable,
  userId: string,
  id: string,
  summary: SessionSummary,
): Promise<boolean> {
  const { rowCount } = await db.query(
    'UPDATE sessions SET summary = $3::jsonb WHERE id = $1 AND user_id = $2',
    [id, userId, JSON.stringify(summary)],
  );
  return (rowCount ?? 0) > 0;
}

export async function listSessions(
  db: Queryable,
  userId: string,
  limit: number,
  offset: number,
): Promise<{ items: SessionListItem[]; total: number }> {
  const total = await db.query<{ n: number }>('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1', [
    userId,
  ]);
  const { rows } = await db.query<SRow & { set_count: number; total_reps: number; total_hold: number }>(
    `SELECT s.id, s.week, s.session_index, s.status, s.blocks, s.started_at, s.completed_at,
            COALESCE(a.set_count, 0)::int AS set_count, COALESCE(a.total_reps, 0)::int AS total_reps,
            COALESCE(a.total_hold, 0)::int AS total_hold
     FROM sessions s
     LEFT JOIN LATERAL (
       SELECT count(*) AS set_count, sum(reps_done) AS total_reps, sum(hold_seconds) AS total_hold
       FROM set_logs l WHERE l.session_id = s.id
     ) a ON true
     WHERE s.user_id = $1
     ORDER BY s.started_at DESC, s.id DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset],
  );
  return {
    total: total.rows[0]!.n,
    items: rows.map((r) => ({
      id: r.id,
      week: r.week,
      sessionIndex: r.session_index,
      status: r.status,
      startedAt: r.started_at.toISOString(),
      completedAt: r.completed_at ? r.completed_at.toISOString() : null,
      exerciseIds: [...new Set(r.blocks.map((b) => b.exerciseId))],
      setCount: r.set_count,
      totalReps: r.total_reps,
      totalHoldSeconds: r.total_hold,
    })),
  };
}

/** Inserts a set; null when (session, exercise, setNumber) already exists (the unique key makes retries safe). */
export async function insertSet(
  db: Queryable,
  userId: string,
  sessionId: string,
  b: SetLogBody,
  createdAt: Date,
): Promise<SetLog | null> {
  const { rows } = await db.query<LRow>(
    `INSERT INTO set_logs (session_id, user_id, exercise_id, set_number, target_reps, target_seconds, reps_done,
       reps_left, reps_right, partial_reps, hold_seconds, avg_rep_ms, top_form_issue, reps, rpe, pain, created_at)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14::jsonb, $15, $16, $17)
     ON CONFLICT (session_id, exercise_id, set_number) DO NOTHING
     RETURNING ${L_COLS}`,
    [
      sessionId,
      userId,
      b.exerciseId,
      b.setNumber,
      b.targetReps ?? null,
      b.targetSeconds ?? null,
      b.repsDone,
      b.repsLeft ?? null,
      b.repsRight ?? null,
      b.partialReps,
      b.holdSeconds,
      b.avgRepMs,
      b.topFormIssue,
      JSON.stringify(b.reps),
      b.rpe,
      b.pain,
      createdAt,
    ],
  );
  return rows[0] ? toSet(rows[0]) : null;
}

export async function listSets(db: Queryable, userId: string, sessionId: string): Promise<SetLog[]> {
  const { rows } = await db.query<LRow>(
    `SELECT ${L_COLS} FROM set_logs WHERE session_id = $1 AND user_id = $2 ORDER BY created_at, id`,
    [sessionId, userId],
  );
  return rows.map(toSet);
}

export async function findSet(
  db: Queryable,
  userId: string,
  sessionId: string,
  exerciseId: string,
  setNumber: number,
): Promise<SetLog | null> {
  const { rows } = await db.query<LRow>(
    `SELECT ${L_COLS} FROM set_logs
     WHERE session_id = $1 AND user_id = $2 AND exercise_id = $3 AND set_number = $4`,
    [sessionId, userId, exerciseId, setNumber],
  );
  return rows[0] ? toSet(rows[0]) : null;
}

export async function saveRecommendation(
  db: Queryable,
  userId: string,
  setId: string,
  recommendation: Record<string, unknown>,
): Promise<boolean> {
  const { rowCount } = await db.query(
    'UPDATE set_logs SET recommendation = $3::jsonb WHERE id = $1 AND user_id = $2',
    [setId, userId, JSON.stringify(recommendation)],
  );
  return (rowCount ?? 0) > 0;
}

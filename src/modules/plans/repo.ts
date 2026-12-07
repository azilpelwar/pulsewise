import type { Queryable } from '../../db/pool.js';
import type { PlanWeeks } from './schema.js';

export interface PlanRow {
  id: string;
  userId: string;
  source: string;
  goal: 'general_fitness' | 'strength' | 'mobility';
  weeks: PlanWeeks;
  active: boolean;
  createdAt: Date;
}

interface Row {
  id: string;
  user_id: string;
  source: string;
  goal: PlanRow['goal'];
  weeks: PlanWeeks;
  active: boolean;
  created_at: Date;
}

const COLUMNS = 'id, user_id, source, goal, weeks, active, created_at';
const toPlan = (r: Row): PlanRow => ({
  id: r.id,
  userId: r.user_id,
  source: r.source,
  goal: r.goal,
  weeks: r.weeks,
  active: r.active,
  createdAt: r.created_at,
});

export async function findActive(db: Queryable, userId: string): Promise<PlanRow | null> {
  const { rows } = await db.query<Row>(`SELECT ${COLUMNS} FROM plans WHERE user_id = $1 AND active`, [
    userId,
  ]);
  return rows[0] ? toPlan(rows[0]) : null;
}

/** Ownership is in the WHERE clause: another user's plan is simply not found. */
export async function findById(db: Queryable, userId: string, planId: string): Promise<PlanRow | null> {
  const { rows } = await db.query<Row>(`SELECT ${COLUMNS} FROM plans WHERE id = $1 AND user_id = $2`, [
    planId,
    userId,
  ]);
  return rows[0] ? toPlan(rows[0]) : null;
}

/** Locks the user row so concurrent plan writes for one user queue up. False when the user no longer exists. */
export async function lockUser(db: Queryable, userId: string): Promise<boolean> {
  const { rowCount } = await db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
  return (rowCount ?? 0) > 0;
}

export async function deactivateAll(db: Queryable, userId: string): Promise<void> {
  await db.query('UPDATE plans SET active = false WHERE user_id = $1 AND active', [userId]);
}

export async function insertActive(
  db: Queryable,
  p: { userId: string; source: string; goal: PlanRow['goal']; weeks: PlanWeeks; createdAt: Date },
): Promise<PlanRow> {
  const { rows } = await db.query<Row>(
    `INSERT INTO plans (user_id, source, goal, weeks, active, created_at)
     VALUES ($1, $2, $3, $4::jsonb, true, $5) RETURNING ${COLUMNS}`,
    [p.userId, p.source, p.goal, JSON.stringify(p.weeks), p.createdAt],
  );
  return toPlan(rows[0]!);
}

/**
 * Session indexes completed in (plan, week) by this user. The sessions table arrives with ST-07 (migration 006);
 * until it exists nothing is completed. Remove the guard when 006 is in.
 */
export async function completedIndexes(
  db: Queryable,
  userId: string,
  planId: string,
  week: number,
): Promise<Set<number>> {
  const exists = await db.query("SELECT to_regclass('public.sessions') IS NOT NULL AS ok");
  if (!exists.rows[0]?.ok) return new Set();
  const { rows } = await db.query<{ session_index: number }>(
    `SELECT DISTINCT session_index FROM sessions
     WHERE user_id = $1 AND plan_id = $2 AND week = $3 AND status = 'completed'`,
    [userId, planId, week],
  );
  return new Set(rows.map((r) => r.session_index));
}

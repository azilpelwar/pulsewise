import type { Queryable } from '../../db/pool.js';
import type { ImportSession } from './schema.js';

/** Locks the user's row so two imports of one user run one after the other; false when the user is gone. */
export async function lockUser(db: Queryable, userId: string): Promise<boolean> {
  const { rowCount } = await db.query('SELECT 1 FROM users WHERE id = $1 FOR UPDATE', [userId]);
  return (rowCount ?? 0) > 0;
}

/**
 * Inserts a guest session (no plan: plan_id, week and session_index null, source guest_import). Returns its id and
 * whether it is new; an already imported client id returns the existing id and `inserted: false`.
 */
export async function insertImportedSession(
  db: Queryable,
  userId: string,
  s: ImportSession,
): Promise<{ id: string; inserted: boolean }> {
  const summary = s.summary ? { bullets: s.summary.bullets, source: 'rules' } : null;
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO sessions (user_id, client_id, source, status, blocks, summary, started_at, completed_at)
     VALUES ($1, $2, 'guest_import', $3, $4::jsonb, $5::jsonb, $6, $7)
     ON CONFLICT (user_id, client_id) DO NOTHING
     RETURNING id`,
    [
      userId,
      s.clientId,
      s.status,
      JSON.stringify(s.blocks),
      summary === null ? null : JSON.stringify(summary),
      s.startedAt,
      s.status === 'completed' ? s.completedAt : null,
    ],
  );
  if (rows[0]) return { id: rows[0].id, inserted: true };
  const existing = await db.query<{ id: string }>(
    'SELECT id FROM sessions WHERE user_id = $1 AND client_id = $2',
    [userId, s.clientId],
  );
  return { id: existing.rows[0]!.id, inserted: false };
}

/** Inserts the sets of a newly imported session; a repeated (exercise, set number) is skipped like a retried set. */
export async function insertImportedSets(
  db: Queryable,
  userId: string,
  sessionId: string,
  s: ImportSession,
): Promise<void> {
  const start = Date.parse(s.startedAt);
  for (const [i, b] of s.sets.entries()) {
    await db.query(
      `INSERT INTO set_logs (session_id, user_id, client_id, exercise_id, set_number, target_reps, target_seconds,
         reps_done, reps_left, reps_right, partial_reps, hold_seconds, avg_rep_ms, top_form_issue, reps, rpe, pain,
         created_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb, $16, $17, $18)
       ON CONFLICT (session_id, exercise_id, set_number) DO NOTHING`,
      [
        sessionId,
        userId,
        b.clientId,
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
        // One second apart in upload order, so the sets list in the order they were done.
        new Date(start + i * 1000),
      ],
    );
  }
}

/** How many guest sessions this user has imported so far (all time). */
export async function countImportedSessions(db: Queryable, userId: string): Promise<number> {
  const { rows } = await db.query<{ n: number }>(
    "SELECT count(*)::int AS n FROM sessions WHERE user_id = $1 AND source = 'guest_import'",
    [userId],
  );
  return rows[0]?.n ?? 0;
}

/** The client ids among `clientIds` that this user has already imported. */
export async function knownClientIds(
  db: Queryable,
  userId: string,
  clientIds: string[],
): Promise<Set<string>> {
  if (clientIds.length === 0) return new Set();
  const { rows } = await db.query<{ client_id: string }>(
    'SELECT client_id FROM sessions WHERE user_id = $1 AND client_id = ANY($2::uuid[])',
    [userId, clientIds],
  );
  return new Set(rows.map((r) => r.client_id));
}

/**
 * A session imported before and sent again (another tab kept working on it as a guest): adds the sets that are new
 * (same skip rule as a first import) and, when it is now completed, completes it. Only for guest-imported sessions.
 */
export async function mergeImportedSession(
  db: Queryable,
  userId: string,
  sessionId: string,
  s: ImportSession,
): Promise<void> {
  const { rows } = await db.query<{ status: string }>(
    "SELECT status FROM sessions WHERE id = $1 AND user_id = $2 AND source = 'guest_import' FOR UPDATE",
    [sessionId, userId],
  );
  const current = rows[0];
  if (!current) return;
  await insertImportedSets(db, userId, sessionId, s);
  if (current.status === 'in_progress' && s.status === 'completed') {
    const summary = s.summary ? { bullets: s.summary.bullets, source: 'rules' } : null;
    await db.query(
      `UPDATE sessions SET status = 'completed', completed_at = $3,
         summary = COALESCE(summary, $4::jsonb)
       WHERE id = $1 AND user_id = $2`,
      [sessionId, userId, s.completedAt, summary === null ? null : JSON.stringify(summary)],
    );
  }
}

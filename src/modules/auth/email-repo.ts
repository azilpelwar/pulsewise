import type { Queryable } from '../../db/pool.js';

/** SQL for email_login_codes (migration 007). Every query is parameterized; no HTTP here. */

export interface LoginCodeRow {
  id: string;
  email: string;
  codeHmac: string;
  inviteCodeHash: string | null;
  attempts: number;
  expiresAt: Date;
}

interface Row {
  id: string;
  email: string;
  code_hmac: string;
  invite_code_hash: string | null;
  attempts: number;
  expires_at: Date;
}

const toRow = (r: Row): LoginCodeRow => ({
  id: r.id,
  email: r.email,
  codeHmac: r.code_hmac,
  inviteCodeHash: r.invite_code_hash,
  attempts: r.attempts,
  expiresAt: new Date(r.expires_at),
});

const COLS = 'id, email, code_hmac, invite_code_hash, attempts, expires_at';

/** Serialises starts for one email inside the caller's transaction (the "one live code" rule). */
export async function lockEmail(db: Queryable, email: string): Promise<void> {
  await db.query("SELECT pg_advisory_xact_lock(hashtextextended('login-code:' || lower($1), 0))", [email]);
}

/** Consumes every live code of `email` (a new start supersedes them). Returns the ids it consumed. */
export async function consumeLiveCodes(db: Queryable, email: string, now: Date): Promise<string[]> {
  const { rows } = await db.query<{ id: string }>(
    'UPDATE email_login_codes SET consumed_at = $2 WHERE email = $1 AND consumed_at IS NULL RETURNING id',
    [email, now],
  );
  return rows.map((r) => r.id);
}

export async function insertCode(
  db: Queryable,
  c: {
    email: string;
    codeHmac: string;
    linkTokenHash: string;
    inviteCodeHash: string | null;
    expiresAt: Date;
    createdAt: Date;
  },
): Promise<string> {
  const { rows } = await db.query<{ id: string }>(
    `INSERT INTO email_login_codes (email, code_hmac, link_token_hash, invite_code_hash, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [c.email, c.codeHmac, c.linkTokenHash, c.inviteCodeHash, c.expiresAt, c.createdAt],
  );
  return rows[0]!.id;
}

/**
 * Undoes a start whose email could not be sent: when the new code `newId` is still the live one, it is consumed and the
 * codes it superseded (`previousIds`) are live again (their expiry and attempts unchanged). When another start has
 * superseded it meanwhile, nothing changes. Run under the email's lock.
 */
export async function revertStart(
  db: Queryable,
  email: string,
  newId: string,
  previousIds: string[],
  now: Date,
): Promise<void> {
  const { rowCount } = await db.query(
    'UPDATE email_login_codes SET consumed_at = $3 WHERE id = $1 AND email = $2 AND consumed_at IS NULL',
    [newId, email, now],
  );
  if (!rowCount || previousIds.length === 0) return;
  await db.query(
    'UPDATE email_login_codes SET consumed_at = NULL WHERE id = ANY($1::uuid[]) AND email = $2',
    [previousIds, email],
  );
}

/** The live (unconsumed) code of `email`, row-locked. At most one exists (partial unique index). */
export async function findLiveCodeForUpdate(db: Queryable, email: string): Promise<LoginCodeRow | null> {
  const { rows } = await db.query<Row>(
    `SELECT ${COLS} FROM email_login_codes WHERE email = $1 AND consumed_at IS NULL FOR UPDATE`,
    [email],
  );
  return rows[0] ? toRow(rows[0]) : null;
}

/** The live code whose link token hashes to `hash`, row-locked. */
export async function findLiveByLinkHashForUpdate(db: Queryable, hash: string): Promise<LoginCodeRow | null> {
  const { rows } = await db.query<Row>(
    `SELECT ${COLS} FROM email_login_codes WHERE link_token_hash = $1 AND consumed_at IS NULL FOR UPDATE`,
    [hash],
  );
  return rows[0] ? toRow(rows[0]) : null;
}

export async function markConsumed(db: Queryable, id: string, now: Date): Promise<void> {
  await db.query('UPDATE email_login_codes SET consumed_at = $2 WHERE id = $1', [id, now]);
}

/** Counts one wrong code; the `maxAttempts`-th wrong code also consumes the row (burns it). */
export async function recordWrongAttempt(
  db: Queryable,
  id: string,
  now: Date,
  maxAttempts: number,
): Promise<void> {
  await db.query(
    `UPDATE email_login_codes
     SET attempts = attempts + 1,
         consumed_at = CASE WHEN attempts + 1 >= $3 THEN $2::timestamptz ELSE consumed_at END
     WHERE id = $1`,
    [id, now, maxAttempts],
  );
}

/** Deletes codes that expired before `before` (opportunistic housekeeping). */
export async function sweepExpiredCodes(db: Queryable, before: Date): Promise<void> {
  await db.query('DELETE FROM email_login_codes WHERE expires_at < $1', [before]);
}

/** Counted wrong codes for `key` in the UTC-day window containing `now` (read only; see checkRateLimit windows). */
export async function countWindow(db: Queryable, key: string, windowSec: number, now: Date): Promise<number> {
  const { rows } = await db.query<{ count: number }>(
    `SELECT count FROM rate_limit_counters
     WHERE key = $1 AND window_start = to_timestamp(floor(extract(epoch FROM $2::timestamptz) / $3) * $3)`,
    [key, now.toISOString(), windowSec],
  );
  return rows[0] ? Number(rows[0].count) : 0;
}

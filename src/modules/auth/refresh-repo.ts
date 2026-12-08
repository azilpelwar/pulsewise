import type { Queryable } from '../../db/pool.js';

/** SQL for refresh_tokens (migration 007). Only sha256 hashes of tokens are stored or queried. */

export interface RefreshTokenRow {
  id: string;
  userId: string;
  familyId: string;
  expiresAt: Date;
  rotatedAt: Date | null;
  revokedAt: Date | null;
  user: { id: string; email: string; createdAt: string };
}

export async function insertToken(
  db: Queryable,
  t: { userId: string; familyId: string; tokenHash: string; expiresAt: Date; createdAt: Date },
): Promise<void> {
  await db.query(
    `INSERT INTO refresh_tokens (user_id, family_id, token_hash, expires_at, created_at)
     VALUES ($1, $2, $3, $4, $5)`,
    [t.userId, t.familyId, t.tokenHash, t.expiresAt, t.createdAt],
  );
}

/** The token with this hash and its user, row-locked so two refreshes of one token run one after the other. */
export async function findForUpdate(db: Queryable, tokenHash: string): Promise<RefreshTokenRow | null> {
  const { rows } = await db.query<{
    id: string;
    user_id: string;
    family_id: string;
    expires_at: Date;
    rotated_at: Date | null;
    revoked_at: Date | null;
    email: string;
    user_created_at: Date;
  }>(
    `SELECT t.id, t.user_id, t.family_id, t.expires_at, t.rotated_at, t.revoked_at,
            u.email, u.created_at AS user_created_at
     FROM refresh_tokens t JOIN users u ON u.id = t.user_id
     WHERE t.token_hash = $1
     FOR UPDATE OF t`,
    [tokenHash],
  );
  const r = rows[0];
  if (!r) return null;
  return {
    id: r.id,
    userId: r.user_id,
    familyId: r.family_id,
    expiresAt: new Date(r.expires_at),
    rotatedAt: r.rotated_at ? new Date(r.rotated_at) : null,
    revokedAt: r.revoked_at ? new Date(r.revoked_at) : null,
    user: { id: r.user_id, email: r.email, createdAt: new Date(r.user_created_at).toISOString() },
  };
}

export async function markRotated(db: Queryable, id: string, now: Date): Promise<void> {
  await db.query('UPDATE refresh_tokens SET rotated_at = $2 WHERE id = $1', [id, now]);
}

export async function revokeFamily(db: Queryable, familyId: string, now: Date): Promise<void> {
  await db.query('UPDATE refresh_tokens SET revoked_at = $2 WHERE family_id = $1 AND revoked_at IS NULL', [
    familyId,
    now,
  ]);
}

/** Revokes the family of the token with this hash (logout). No-op for an unknown hash. */
export async function revokeFamilyOfHash(db: Queryable, tokenHash: string, now: Date): Promise<void> {
  await db.query(
    `UPDATE refresh_tokens SET revoked_at = $2
     WHERE revoked_at IS NULL AND family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1)`,
    [tokenHash, now],
  );
}

export async function revokeAllForUser(db: Queryable, userId: string, now: Date): Promise<void> {
  await db.query('UPDATE refresh_tokens SET revoked_at = $2 WHERE user_id = $1 AND revoked_at IS NULL', [
    userId,
    now,
  ]);
}

/** Deletes tokens that expired before `before` (opportunistic housekeeping). */
export async function sweepExpiredTokens(db: Queryable, before: Date): Promise<void> {
  await db.query('DELETE FROM refresh_tokens WHERE expires_at < $1', [before]);
}

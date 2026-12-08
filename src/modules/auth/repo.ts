import type { Queryable } from '../../db/pool.js';
import type { PublicUser } from './schema.js';

interface UserRow {
  id: string;
  email: string;
  /** NULL for accounts created by email sign-in (CR-1.3, migration 007). */
  password_hash: string | null;
  created_at: Date;
}

export interface UserWithHash extends PublicUser {
  passwordHash: string | null;
}

function toUser(row: UserRow): UserWithHash {
  return {
    id: row.id,
    email: row.email,
    createdAt: new Date(row.created_at).toISOString(),
    passwordHash: row.password_hash,
  };
}

/** Case-insensitive (citext) lookup. */
export async function findUserByEmail(db: Queryable, email: string): Promise<UserWithHash | null> {
  const { rows } = await db.query<UserRow>(
    'SELECT id, email, password_hash, created_at FROM users WHERE email = $1',
    [email],
  );
  return rows[0] ? toUser(rows[0]) : null;
}

export async function userExists(db: Queryable, id: string): Promise<boolean> {
  const { rowCount } = await db.query('SELECT 1 FROM users WHERE id = $1', [id]);
  return (rowCount ?? 0) > 0;
}

/** Inserts a user (`passwordHash` null for email sign-in). Throws pg error 23505 when the email is taken. */
export async function insertUser(
  db: Queryable,
  email: string,
  passwordHash: string | null,
): Promise<UserWithHash> {
  const { rows } = await db.query<UserRow>(
    'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id, email, password_hash, created_at',
    [email, passwordHash],
  );
  return toUser(rows[0]!);
}

/**
 * Atomically takes one use of an invite code (D-12). Returns false when the code is unknown, expired at `now`, or
 * used up. The row lock taken by the UPDATE serialises concurrent redemptions.
 */
export async function redeemInvite(db: Queryable, codeHash: string, now: Date): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE invite_codes SET uses = uses + 1
     WHERE code_hash = $1 AND uses < max_uses AND expires_at > $2`,
    [codeHash, now],
  );
  return (rowCount ?? 0) > 0;
}

export async function insertInvite(
  db: Queryable,
  invite: { codeHash: string; maxUses: number; expiresAt: Date; createdAt: Date },
): Promise<void> {
  await db.query(
    'INSERT INTO invite_codes (code_hash, max_uses, expires_at, created_at) VALUES ($1, $2, $3, $4)',
    [invite.codeHash, invite.maxUses, invite.expiresAt, invite.createdAt],
  );
}

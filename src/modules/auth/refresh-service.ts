import { createHash, randomBytes, randomUUID } from 'node:crypto';
import type pg from 'pg';
import type { Config } from '../../config.js';
import { withTransaction, type Queryable } from '../../db/pool.js';
import { appError } from '../../lib/errors.js';
import { checkRateLimit, ipKey } from '../../lib/rate-limit.js';
import * as repo from './refresh-repo.js';
import type { PublicUser } from './schema.js';

export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
/** 32 random bytes, base64url (43 characters, 256 bits). */
export const newOpaqueToken = () => randomBytes(32).toString('base64url');

export interface RefreshServiceDeps {
  db: pg.Pool;
  config: Pick<
    Config,
    | 'REFRESH_TTL_DAYS'
    | 'REFRESH_REUSE_GRACE_SECONDS'
    | 'AUTH_REFRESH_IP_LIMIT_PER_HOUR'
    | 'AUTH_REFRESH_FAMILY_LIMIT_PER_HOUR'
  >;
  now: () => Date;
  signToken: (userId: string, authTime?: number) => string;
}

/** Revokes every refresh token of a user (CR-1.5). Account deletion also removes them by cascade. */
export async function revokeAllRefreshTokens(
  client: Queryable,
  userId: string,
  now: Date = new Date(),
): Promise<void> {
  await repo.revokeAllForUser(client, userId, now);
}

const unauthenticated = () => appError('UNAUTHENTICATED', 'Authentication required');

/** Refresh tokens behind the pw_refresh cookie: 90-day sliding expiry, rotation, family revocation (CR-1.4, D-46). */
export function createRefreshService(deps: RefreshServiceDeps) {
  const { db, config, now } = deps;
  const ttlMs = config.REFRESH_TTL_DAYS * 86_400_000;

  /** Starts a new family (one sign-in) for `userId` and returns the plain token for the cookie. */
  async function issue(client: Queryable, userId: string): Promise<string> {
    const token = newOpaqueToken();
    const t = now();
    await repo.insertToken(client, {
      userId,
      familyId: randomUUID(),
      tokenHash: sha256(token),
      expiresAt: new Date(t.getTime() + ttlMs),
      createdAt: t,
    });
    if (Math.random() < 0.01) await repo.sweepExpiredTokens(client, new Date(t.getTime() - 86_400_000));
    return token;
  }

  /**
   * Rotates `token`: the presented row is marked rotated and a successor with expiry now + TTL is inserted in the same
   * family. A rotated token presented again within the grace window gets 401 (two tabs raced); later it revokes the
   * whole family (theft signal). Every call counts against the per-IP limit (high, for shared NATs); a valid token's
   * rotation also counts against its family's limit, inside the transaction, so a refused (429) call leaves the
   * cookie unrotated and still valid.
   */
  async function rotate(
    token: string | null,
    ip: string,
  ): Promise<{ accessToken: string; refreshToken: string; user: PublicUser }> {
    const t = now();
    await checkRateLimit(db, `auth-refresh:ip:${ipKey(ip)}`, config.AUTH_REFRESH_IP_LIMIT_PER_HOUR, 3600, t);
    if (!token) throw unauthenticated();
    const outcome = await withTransaction(async (client) => {
      const row = await repo.findForUpdate(client, sha256(token));
      if (!row || row.revokedAt) return null;
      if (row.rotatedAt) {
        if (t.getTime() - row.rotatedAt.getTime() > config.REFRESH_REUSE_GRACE_SECONDS * 1000)
          await repo.revokeFamily(client, row.familyId, t);
        return null;
      }
      if (row.expiresAt.getTime() <= t.getTime()) return null;
      await checkRateLimit(
        client,
        `auth-refresh:family:${row.familyId}`,
        config.AUTH_REFRESH_FAMILY_LIMIT_PER_HOUR,
        3600,
        t,
      );
      await repo.markRotated(client, row.id, t);
      const next = newOpaqueToken();
      await repo.insertToken(client, {
        userId: row.userId,
        familyId: row.familyId,
        tokenHash: sha256(next),
        expiresAt: new Date(t.getTime() + ttlMs),
        createdAt: t,
      });
      return { next, user: row.user };
    }, db);
    // Thrown after the commit, so a family revocation sticks.
    if (!outcome) throw unauthenticated();
    return { accessToken: deps.signToken(outcome.user.id), refreshToken: outcome.next, user: outcome.user };
  }

  /** Revokes the family of `token` (this browser's sign-in). Unknown or missing tokens are a no-op. */
  async function logout(token: string | null): Promise<void> {
    if (token) await repo.revokeFamilyOfHash(db, sha256(token), now());
  }

  return { issue, rotate, logout };
}

export type RefreshService = ReturnType<typeof createRefreshService>;

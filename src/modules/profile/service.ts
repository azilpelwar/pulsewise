import type pg from 'pg';
import type { Queryable } from '../../db/pool.js';
import { appError } from '../../lib/errors.js';
import { withTransaction } from '../../db/pool.js';
import { checkRateLimit } from '../../lib/rate-limit.js';
import type { CodeOutcome } from '../auth/email-service.js';
import { getSafetyStatus } from '../safety/service.js';
import * as repo from './repo.js';
import type { Profile, ProfileBody } from './schema.js';

/** Wrong-code attempts on DELETE /me per user per window (a stolen token must not brute-force it). */
const DELETE_LIMIT = 10;
const DELETE_WINDOW_SECONDS = 900;

/**
 * The GET /me/profile shape for a user: profile fields (null before the first PUT), settings, the latest safety
 * acceptance time, and `onboardingComplete` = safety accepted and profile saved. Used by later slices.
 */
export async function getProfile(db: Queryable, userId: string): Promise<Profile> {
  const [p, safety] = await Promise.all([repo.findProfile(db, userId), getSafetyStatus(db, userId)]);
  return {
    displayName: p?.displayName ?? null,
    experience: p?.experience ?? null,
    goal: p?.goal ?? null,
    daysPerWeek: p?.daysPerWeek ?? null,
    sessionMinutes: p?.sessionMinutes ?? null,
    heightCm: p?.heightCm ?? null,
    weightKg: p?.weightKg ?? null,
    settings: p?.settings ?? {},
    safetyAcceptedAt: safety.acceptedAt?.toISOString() ?? null,
    onboardingComplete: p !== null && safety.accepted,
  };
}

export async function saveProfile(db: Queryable, userId: string, input: ProfileBody): Promise<Profile> {
  try {
    await repo.upsertProfile(db, userId, {
      displayName: input.displayName,
      experience: input.experience,
      goal: input.goal,
      daysPerWeek: input.daysPerWeek,
      sessionMinutes: input.sessionMinutes,
      heightCm: input.heightCm ?? null,
      weightKg: input.weightKg ?? null,
      settings: input.settings,
    });
  } catch (err) {
    // The account was deleted while its token was still valid.
    if ((err as { code?: string } | null)?.code === '23503') {
      throw appError('UNAUTHENTICATED', 'Authentication required');
    }
    throw err;
  }
  return getProfile(db, userId);
}

/**
 * DELETE /me { code } (CR-1.5): the code must be the live email code of the user's own email. A wrong code counts an
 * attempt (committed before the 401); the right one is consumed in the same transaction as the delete. Refresh
 * tokens and login codes go with the user row (cascade, repo.deleteUser).
 */
export async function deleteAccountWithCode(
  db: pg.Pool,
  userId: string,
  code: string,
  now: Date,
  consumeLoginCode: (client: Queryable, email: string, code: string) => Promise<CodeOutcome>,
): Promise<void> {
  await checkRateLimit(db, `delete-account:user:${userId}`, DELETE_LIMIT, DELETE_WINDOW_SECONDS, now);
  const outcome = await withTransaction(async (client) => {
    const email = await repo.findUserEmail(client, userId);
    if (email === null) return 'gone' as const;
    const result = await consumeLoginCode(client, email, code);
    if (result === 'ok') await repo.deleteUser(client, userId);
    return result;
  }, db);
  if (outcome === 'gone') throw appError('UNAUTHENTICATED', 'Authentication required');
  if (outcome !== 'ok') throw appError('CODE_INVALID', 'This code is not valid. Request a new one.');
}

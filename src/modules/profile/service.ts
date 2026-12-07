import type { Queryable } from '../../db/pool.js';
import { appError } from '../../lib/errors.js';
import { checkRateLimit } from '../../lib/rate-limit.js';
import { verifyPassword } from '../auth/service.js';
import { getSafetyStatus } from '../safety/service.js';
import * as repo from './repo.js';
import type { Profile, ProfileBody } from './schema.js';

/** Wrong-password attempts on DELETE /me per user per window (a stolen token must not brute-force it). */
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

/** Re-authenticates with the password, then deletes the user row; cascades remove everything else. */
export async function deleteAccount(
  db: Queryable,
  userId: string,
  password: string,
  now: Date,
): Promise<void> {
  await checkRateLimit(db, `delete-account:user:${userId}`, DELETE_LIMIT, DELETE_WINDOW_SECONDS, now);
  const hash = await repo.findPasswordHash(db, userId);
  if (hash === null) throw appError('UNAUTHENTICATED', 'Authentication required');
  if (!(await verifyPassword(password, hash))) {
    throw appError('INVALID_CREDENTIALS', 'Password is incorrect');
  }
  await repo.deleteUser(db, userId);
}

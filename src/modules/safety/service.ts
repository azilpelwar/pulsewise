import type { Queryable } from '../../db/pool.js';
import { appError } from '../../lib/errors.js';
import * as repo from './repo.js';
import type { SafetyBody, SafetyResult } from './schema.js';

export interface SafetyStatus {
  accepted: boolean;
  acceptedAt: Date | null;
  anyYes: boolean;
  clearanceAcknowledged: boolean;
}

/**
 * Current safety state of a user (latest acceptance). `accepted: false` means no acceptance yet, so workouts
 * must be refused with SAFETY_NOT_ACCEPTED (FR-2). Takes a Pool or a transaction client.
 */
export async function getSafetyStatus(client: Queryable, userId: string): Promise<SafetyStatus> {
  const row = await repo.findLatestAcceptance(client, userId);
  if (!row) return { accepted: false, acceptedAt: null, anyYes: false, clearanceAcknowledged: false };
  return { accepted: true, ...row };
}

const isFkViolation = (err: unknown) => (err as { code?: string } | null)?.code === '23503';

export async function acceptSafety(db: Queryable, userId: string, input: SafetyBody): Promise<SafetyResult> {
  const anyYes = Object.values(input.answers).some(Boolean);
  if (anyYes && !input.clearanceAcknowledged) {
    throw appError('CLEARANCE_REQUIRED', 'Please get clearance from a doctor first and acknowledge it');
  }
  try {
    const row = await repo.insertAcceptance(db, userId, input.answers, anyYes, input.clearanceAcknowledged);
    return {
      safetyAcceptedAt: row.acceptedAt.toISOString(),
      anyYes: row.anyYes,
      clearanceAcknowledged: row.clearanceAcknowledged,
    };
  } catch (err) {
    // The account was deleted while its token was still valid.
    if (isFkViolation(err)) throw appError('UNAUTHENTICATED', 'Authentication required');
    throw err;
  }
}

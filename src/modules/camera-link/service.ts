import { createHash, randomBytes } from 'node:crypto';
import type pg from 'pg';
import { MAX_PHONES, type PhoneSlot } from '../../../shared/camera-link.js';
import { withTransaction } from '../../db/pool.js';
import { appError } from '../../lib/errors.js';
import { checkRateLimit, ipKey } from '../../lib/rate-limit.js';
import * as repo from './repo.js';

export interface CameraLinkOptions {
  ttlMinutes: number;
  createIpPerHour: number;
  joinIpPerHour: number;
  maxSockets: number;
  maxSocketsPerIp: number;
  helloTimeoutMs: number;
}

const newToken = () => randomBytes(32).toString('base64url');
/** Tokens are 256 random bits, so a plain hash is enough: there is nothing to guess (unlike a password). */
export const hashToken = (token: string) => createHash('sha256').update(token).digest();

/** Opens a link for one workout screen. No account needed: guests work out too (CR-1.7). */
export async function createLink(db: pg.Pool, now: Date, ip: string, opts: CameraLinkOptions) {
  await checkRateLimit(db, `camera-link:create:ip:${ipKey(ip)}`, opts.createIpPerHour, 3600, now);
  await repo.deleteExpired(db, now);
  const hostToken = newToken();
  const joinToken = newToken();
  const expiresAt = new Date(now.getTime() + opts.ttlMinutes * 60_000);
  await repo.insertLink(db, {
    hostHash: hashToken(hostToken),
    joinHash: hashToken(joinToken),
    createdAt: now,
    expiresAt,
  });
  return { hostToken, joinToken, maxPhones: MAX_PHONES, expiresAt: expiresAt.toISOString() };
}

/** A phone that scanned the code takes a slot. Unknown and expired codes answer the same 404. */
export async function joinLink(
  db: pg.Pool,
  now: Date,
  ip: string,
  joinToken: string,
  opts: CameraLinkOptions,
): Promise<{ linkId: string; phoneToken: string; slot: PhoneSlot; expiresAt: string }> {
  await checkRateLimit(db, `camera-link:join:ip:${ipKey(ip)}`, opts.joinIpPerHour, 3600, now);
  const phoneToken = newToken();
  return withTransaction(async (client) => {
    const link = await repo.lockByJoinToken(client, hashToken(joinToken), now);
    if (!link) throw appError('NOT_FOUND', 'This code is no longer valid. Show a new code on your computer.');
    const slot = await repo.insertPhone(client, link.id, hashToken(phoneToken));
    if (slot === null)
      throw appError(
        'CAMERA_LINK_FULL',
        `This workout already has ${MAX_PHONES} phones. Remove one on your computer first.`,
      );
    return { linkId: link.id, phoneToken, slot, expiresAt: link.expiresAt.toISOString() };
  }, db);
}

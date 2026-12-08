import { createHash, randomBytes } from 'node:crypto';
import type { Queryable } from '../../db/pool.js';
import { insertInvite } from './repo.js';

const BASE32 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';

/** RFC 4648 base32 without padding. */
function base32(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let out = '';
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      out += BASE32[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) out += BASE32[(value << (5 - bits)) & 31];
  return out;
}

/** 32 random base32 characters = 160 bits (D-12, ≥ 128 bits per security.md). */
export function generateInviteCode(): string {
  return base32(randomBytes(20));
}

/** What users type: surrounding and inner whitespace ignored, case-insensitive (codes are upper-case base32). */
export function normaliseInviteCode(code: string): string {
  return code.replace(/\s+/g, '').toUpperCase();
}

/** sha256 hex of the normalised code; the only form stored. */
export function hashInviteCode(code: string): string {
  return createHash('sha256').update(normaliseInviteCode(code)).digest('hex');
}

/** Creates an invite and returns the plain code (shown once, never stored). */
export async function createInvite(
  db: Queryable,
  opts: { uses: number; days: number; now?: Date },
): Promise<{ code: string; maxUses: number; expiresAt: Date }> {
  const now = opts.now ?? new Date();
  const code = generateInviteCode();
  const expiresAt = new Date(now.getTime() + opts.days * 86_400_000);
  await insertInvite(db, { codeHash: hashInviteCode(code), maxUses: opts.uses, expiresAt, createdAt: now });
  return { code, maxUses: opts.uses, expiresAt };
}

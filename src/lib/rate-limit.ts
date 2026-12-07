import type { Queryable } from '../db/pool.js';
import { rateLimitedError } from './errors.js';

/**
 * Client-address part of a rate-limit key. IPv4 (and IPv4-mapped IPv6) is used as is; other IPv6 addresses are
 * cut to their /64 prefix, since one client usually holds a whole /64.
 */
export function ipKey(ip: string): string {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(ip);
  if (mapped) return mapped[1]!;
  if (!ip.includes(':')) return ip;
  const [head = '', tail = ''] = ip.toLowerCase().split('::');
  const h = head ? head.split(':') : [];
  const t = tail ? tail.split(':') : [];
  const groups = ip.includes('::') ? [...h, ...Array(8 - h.length - t.length).fill('0'), ...t] : h;
  return (
    groups
      .slice(0, 4)
      .map((g) => g.replace(/^0+(?=.)/, ''))
      .join(':') + '::/64'
  );
}

/** Deletes windows older than `maxAgeSec` for every key (keys that never return would otherwise stay). */
export async function sweepRateLimits(
  db: Queryable,
  now: Date = new Date(),
  maxAgeSec = 86400,
): Promise<number> {
  const res = await db.query('DELETE FROM rate_limit_counters WHERE window_start < $1', [
    new Date(now.getTime() - maxAgeSec * 1000),
  ]);
  return res.rowCount ?? 0;
}

export interface RateLimitResult {
  /** Requests counted in the current window, this one included. */
  count: number;
  /** Start of the current window (UTC-aligned). */
  windowStart: Date;
  /** Seconds until the current window ends (≥ 1). */
  retryAfterSeconds: number;
}

/**
 * Counts one request against `key` in a fixed window stored in Postgres (`rate_limit_counters`, D-13) and throws
 * 429 RATE_LIMITED when the count exceeds `limit`.
 *
 * - Windows are aligned to UTC: `window_start = to_timestamp(floor(epoch(now) / windowSec) * windowSec)`, so a
 *   3600 s window is the clock hour and a 900 s window is :00/:15/:30/:45.
 * - The increment is one atomic `INSERT … ON CONFLICT DO UPDATE SET count = count + 1 RETURNING count`, safe under
 *   concurrency and across app instances. Every call counts, including the ones that get rejected.
 * - The thrown AppError carries `details: [{ retryAfterSeconds }]` (seconds until the window ends); the app's
 *   error handler copies it into the `Retry-After` header.
 * - Older windows for the same key are deleted on the way, so each key keeps at most one row.
 *
 * @param db a Pool or PoolClient
 * @param key namespaced key, e.g. `register:ip:<ip>`, `login:email:<email>`, `coach:user:<id>`
 * @param limit allowed requests per window (the request that makes count = limit + 1 is rejected)
 * @param windowSec window length in seconds
 * @param now injectable clock for tests (default: current time)
 */
export async function checkRateLimit(
  db: Queryable,
  key: string,
  limit: number,
  windowSec: number,
  now: Date = new Date(),
): Promise<RateLimitResult> {
  const { rows } = await db.query<{ count: number; window_start: Date }>(
    `INSERT INTO rate_limit_counters (key, window_start, count)
     VALUES ($1, to_timestamp(floor(extract(epoch FROM $2::timestamptz) / $3) * $3), 1)
     ON CONFLICT (key, window_start) DO UPDATE SET count = rate_limit_counters.count + 1
     RETURNING count, window_start`,
    [key, now.toISOString(), windowSec],
  );
  const row = rows[0]!;
  const windowStart = new Date(row.window_start);
  await db.query('DELETE FROM rate_limit_counters WHERE key = $1 AND window_start < $2', [key, windowStart]);
  if (Math.random() < 0.01) await sweepRateLimits(db, now);

  const windowEndMs = windowStart.getTime() + windowSec * 1000;
  const retryAfterSeconds = Math.max(1, Math.ceil((windowEndMs - now.getTime()) / 1000));
  if (row.count > limit) throw rateLimitedError(retryAfterSeconds);
  return { count: row.count, windowStart, retryAfterSeconds };
}

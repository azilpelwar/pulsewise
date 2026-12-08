// @covers auth
import { afterAll, describe, expect, it, vi } from 'vitest';
import { checkRateLimit, ipKey, sweepRateLimits } from '../src/lib/rate-limit.js';
import { closeTestPool, testPool } from './helpers/db.js';

afterAll(async () => {
  await closeTestPool();
});

describe('rate-limit helpers', () => {
  it('keys IPv4 as is and IPv6 by its /64 prefix', () => {
    expect(ipKey('203.0.113.7')).toBe('203.0.113.7');
    expect(ipKey('::ffff:203.0.113.7')).toBe('203.0.113.7');
    expect(ipKey('2001:db8:aa:bb:1:2:3:4')).toBe('2001:db8:aa:bb::/64');
    expect(ipKey('2001:0db8:00aa:00bb::9')).toBe('2001:db8:aa:bb::/64');
    expect(ipKey('2001:db8::1')).toBe('2001:db8:0:0::/64');
    expect(ipKey('2001:db8:aa:bb:ffff::1')).toBe(ipKey('2001:db8:aa:bb::2'));
  });

  it('sweeps windows older than a day for every key', async () => {
    // checkRateLimit also sweeps on 1% of calls; pin that off so the explicit sweep below is the one that deletes.
    const random = vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const db = testPool();
    const key = `sweep:test:${Math.random()}`;
    const old = new Date('2026-12-01T00:00:00.000Z');
    await checkRateLimit(db, key, 5, 3600, old);
    const fresh = `${key}:fresh`;
    const now = new Date('2026-12-03T00:00:00.000Z');
    await checkRateLimit(db, fresh, 5, 3600, now);
    expect(await sweepRateLimits(db, now)).toBeGreaterThanOrEqual(1);
    const { rows } = await db.query('SELECT key FROM rate_limit_counters WHERE key = ANY($1)', [
      [key, fresh],
    ]);
    expect(rows.map((r) => r.key)).toEqual([fresh]);
    random.mockRestore();
  });
});

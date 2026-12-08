/** SQL for `coach_usage` (DM-8): global per-provider usage per UTC day. Every write is one atomic statement. */
import type { Queryable } from '../../db/pool.js';

export interface DailyUsage {
  requests: number;
  tokens: number;
}

/** The UTC calendar day of `now` as `YYYY-MM-DD` (the `utc_day` key). */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

export interface ChargeInput {
  provider: string;
  now: Date;
  requests?: number;
  tokens?: number;
}

/** Adds to today's counters unconditionally (`requests = requests + n`), safe under concurrency. */
export async function chargeUsage(db: Queryable, c: ChargeInput): Promise<void> {
  const requests = Math.max(0, Math.trunc(c.requests ?? 0));
  const tokens = Math.max(0, Math.trunc(c.tokens ?? 0));
  await db.query(
    `INSERT INTO coach_usage (provider, utc_day, requests, tokens) VALUES ($1, $2, $3, $4)
     ON CONFLICT (provider, utc_day) DO UPDATE
       SET requests = coach_usage.requests + EXCLUDED.requests, tokens = coach_usage.tokens + EXCLUDED.tokens`,
    [c.provider, utcDay(c.now), requests, tokens],
  );
}

/**
 * Counts one request for `provider` today only if both caps still have room, in one statement: so N racing calls
 * against a cap of C let exactly C through. Returns false when a cap is reached (nothing is counted then).
 */
export async function reserveRequest(
  db: Queryable,
  provider: string,
  now: Date,
  caps: { dailyRequestCap: number; dailyTokenCap: number },
): Promise<boolean> {
  const { rows } = await db.query(
    `INSERT INTO coach_usage (provider, utc_day, requests, tokens) VALUES ($1, $2, 1, 0)
     ON CONFLICT (provider, utc_day) DO UPDATE SET requests = coach_usage.requests + 1
       WHERE coach_usage.requests < $3 AND coach_usage.tokens < $4
     RETURNING requests`,
    [provider, utcDay(now), caps.dailyRequestCap, caps.dailyTokenCap],
  );
  return rows.length > 0;
}

/** Today's usage for the given providers; providers with no row yet are `{ 0, 0 }`. */
export async function getUsage(
  db: Queryable,
  providers: readonly string[],
  now: Date,
): Promise<Map<string, DailyUsage>> {
  const { rows } = await db.query<DailyUsage & { provider: string }>(
    'SELECT provider, requests, tokens FROM coach_usage WHERE utc_day = $1 AND provider = ANY($2::text[])',
    [utcDay(now), [...providers]],
  );
  const out = new Map<string, DailyUsage>(providers.map((p) => [p, { requests: 0, tokens: 0 }]));
  for (const r of rows) out.set(r.provider, { requests: r.requests, tokens: r.tokens });
  return out;
}

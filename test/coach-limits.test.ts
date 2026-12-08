// @covers coach, auth
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../src/lib/errors.js';
import { chargeUsage, getUsage } from '../src/modules/coach/usage-repo.js';
import type { CoachProvider } from '../src/modules/coach/adapter.js';
import { limitProvider, remainingBudget, Semaphore, withCoachLimits } from '../src/modules/coach/limits.js';
import { ProviderSkippedError } from '../src/modules/coach/providers/errors.js';
import type { FakeProvider, FakeScript } from '../src/modules/coach/providers/fake.js';
import type { NextSetInput } from '../src/modules/coach/schemas.js';
import { chainOf, makeApp } from './helpers/app.js';
import { createUser } from './helpers/auth.js';
import { closeTestPool, testPool } from './helpers/db.js';

const nextInput: NextSetInput = {
  exerciseId: 'squat',
  setNumber: 1,
  targetReps: 10,
  repsDone: 10,
  partialReps: 0,
  topFormIssue: null,
  rpe: 5,
  pain: 'none',
  experience: 'beginner',
};
const validNext = JSON.stringify({
  action: 'continue',
  targetReps: 12,
  restSeconds: 60,
  message: 'Strong set. Go again.',
});

let clock = new Date('2030-03-10T10:20:00Z');
const now = () => clock;
const apps: FastifyInstance[] = [];
async function appWith(
  env: Record<string, string>,
  fakeScripts: Record<string, FakeScript> = {},
  logs?: string[],
) {
  const app = await makeApp(
    { COACH_TIMEOUT_MS: '3000', ...(logs ? { LOG_LEVEL: 'info' } : {}), ...env },
    { now, coach: { fakeScripts }, ...(logs ? { logStream: { write: (m) => void logs.push(m) } } : {}) },
  );
  apps.push(app);
  return app;
}
const fakeOf = (app: FastifyInstance) =>
  chainOf(app).providers.find((p) => p.name === 'fake') as FakeProvider;
const nextSetVia = (app: FastifyInstance, userId: string) =>
  withCoachLimits(app, userId, 'nextSet', (coach) => coach.nextSet(nextInput));

beforeEach(async () => {
  clock = new Date('2030-03-10T10:20:00Z');
  await testPool().query('DELETE FROM coach_usage');
  await testPool().query('DELETE FROM rate_limit_counters');
});
afterAll(async () => {
  for (const a of apps) await a.close();
  await closeTestPool();
});

describe('coach daily caps and slots', () => {
  it('skips a provider over its daily request cap until the next UTC day', async () => {
    const app = await appWith({ COACH_PROVIDERS: 'fake,rules', COACH_DAILY_REQUEST_CAP: '2' });
    const { user } = await createUser(app);
    expect((await nextSetVia(app, user.id)).source).toBe('fake');
    expect((await nextSetVia(app, user.id)).source).toBe('fake');
    expect((await nextSetVia(app, user.id)).source).toBe('rules');
    expect(fakeOf(app).calls).toBe(2);
    expect(await remainingBudget(app.db, app.coachConfig, 'fake', now())).toBe(0);
    clock = new Date('2030-03-11T00:00:01Z');
    expect((await nextSetVia(app, user.id)).source).toBe('fake');
    expect(await remainingBudget(app.db, app.coachConfig, 'fake', now())).toBe(1);
    const usage = await testPool().query(
      'SELECT utc_day::text AS d, requests FROM coach_usage WHERE provider = $1 ORDER BY utc_day',
      ['fake'],
    );
    expect(usage.rows).toEqual([
      { d: '2030-03-10', requests: 2 },
      { d: '2030-03-11', requests: 1 },
    ]);
  });

  it('skips a provider over its daily token cap', async () => {
    const app = await appWith(
      { COACH_PROVIDERS: 'fake,rules', COACH_DAILY_TOKEN_CAP: '100' },
      { fake: [{ content: validNext, usage: { promptTokens: 60, completionTokens: 50 } }] },
    );
    const { user } = await createUser(app);
    expect((await nextSetVia(app, user.id)).source).toBe('fake'); // 110 tokens spent, cap 100
    expect((await getUsage(app.db, ['fake'], now())).get('fake')).toEqual({ requests: 1, tokens: 110 });
    expect((await nextSetVia(app, user.id)).source).toBe('rules');
    expect(fakeOf(app).calls).toBe(1);
    expect(await remainingBudget(app.db, app.coachConfig, 'fake', now())).toBe(0);
  });

  it('counts usage atomically under concurrency', async () => {
    const app = await appWith({ COACH_PROVIDERS: 'fake,rules' });
    await Promise.all(
      Array.from({ length: 50 }, () =>
        chargeUsage(app.db, { provider: 'fake', now: now(), requests: 1, tokens: 3 }),
      ),
    );
    expect((await getUsage(app.db, ['fake'], now())).get('fake')).toEqual({ requests: 50, tokens: 150 });
    await testPool().query('DELETE FROM coach_usage');
    // The cap check and the increment are one statement: 50 racing calls against a cap of 20 let exactly 20 through.
    const capped = await appWith({
      COACH_PROVIDERS: 'fake,rules',
      COACH_DAILY_REQUEST_CAP: '20',
      COACH_USER_MINUTE_LIMIT: '1000',
      COACH_USER_HOURLY_LIMIT: '1000',
    });
    const { user } = await createUser(capped);
    const sources = await Promise.all(Array.from({ length: 50 }, () => nextSetVia(capped, user.id)));
    expect(sources.filter((s) => s.source === 'fake')).toHaveLength(20);
    expect(sources.filter((s) => s.source === 'rules')).toHaveLength(30);
    expect((await getUsage(capped.db, ['fake'], now())).get('fake')?.requests).toBe(20);
  });

  it('moves down the chain when no slot frees in time', async () => {
    const app = await appWith(
      { COACH_PROVIDERS: 'fake,rules', COACH_FAKE_MAX_CONCURRENCY: '1', COACH_SLOT_WAIT_MS: '100' },
      { fake: [{ content: validNext, delayMs: 700 }] },
    );
    const { user } = await createUser(app);
    const first = nextSetVia(app, user.id);
    await new Promise((r) => setTimeout(r, 30));
    const started = Date.now();
    const second = await nextSetVia(app, user.id);
    expect(second.source).toBe('rules');
    expect(Date.now() - started).toBeLessThan(600); // waited ~100 ms, not the 700 ms of the first call
    expect((await first).source).toBe('fake');
    expect(fakeOf(app).calls).toBe(1);
    // A skipped call is not charged, and the slot is free again afterwards.
    expect((await getUsage(app.db, ['fake'], now())).get('fake')?.requests).toBe(1);
    expect((await nextSetVia(app, user.id)).source).toBe('fake');
  });

  it('waits for a slot that frees within the wait time', async () => {
    const app = await appWith(
      { COACH_PROVIDERS: 'fake,rules', COACH_FAKE_MAX_CONCURRENCY: '1', COACH_SLOT_WAIT_MS: '2000' },
      { fake: [{ content: validNext, delayMs: 200 }] },
    );
    const { user } = await createUser(app);
    const results = await Promise.all([nextSetVia(app, user.id), nextSetVia(app, user.id)]);
    expect(results.map((r) => r.source)).toEqual(['fake', 'fake']);
  });

  it('releases the slot when a call fails or times out', async () => {
    const app = await appWith(
      { COACH_PROVIDERS: 'fake,rules', COACH_FAKE_MAX_CONCURRENCY: '1', COACH_TIMEOUT_MS: '50' },
      { fake: [{ hang: true }, { error: 'boom' }, { content: validNext }] },
    );
    const { user } = await createUser(app);
    expect((await nextSetVia(app, user.id)).source).toBe('rules'); // timeout
    expect((await nextSetVia(app, user.id)).source).toBe('rules'); // error
    expect((await nextSetVia(app, user.id)).source).toBe('fake'); // slot was released both times
  });

  it('charges the tokens of invalid answers and counts each attempt as a request', async () => {
    const app = await appWith(
      { COACH_PROVIDERS: 'fake,rules' },
      { fake: [{ content: 'not json', usage: { promptTokens: 100, completionTokens: 7 } }] },
    );
    const { user } = await createUser(app);
    expect((await nextSetVia(app, user.id)).source).toBe('rules');
    expect((await getUsage(app.db, ['fake'], now())).get('fake')).toEqual({ requests: 2, tokens: 214 });
  });

  it('AC-12 provider chain scenarios', async () => {
    const app = await appWith(
      {
        COACH_PROVIDERS: 'fake,second,rules',
        COACH_SECOND_KIND: 'fake',
        COACH_SLOT_WAIT_MS: '50',
        COACH_TIMEOUT_MS: '80',
        COACH_DAILY_REQUEST_CAP: '4',
      },
      {
        fake: [{ hang: true }, { content: 'nope' }, { content: 'nope' }, { content: validNext }],
        second: [{ content: validNext }],
      },
    );
    const { user } = await createUser(app);
    const ok = (r: Awaited<ReturnType<typeof nextSetVia>>) => {
      expect(r.result.action).toBe('continue');
      expect(r.result.targetReps).toBeGreaterThanOrEqual(0);
      expect(r.result.targetReps).toBeLessThanOrEqual(1000);
    };
    // timeout: fake hangs, the next provider answers
    let r = await nextSetVia(app, user.id);
    expect(r.source).toBe('second');
    ok(r);
    // invalid twice: the next provider answers
    r = await nextSetVia(app, user.id);
    expect(r.source).toBe('second');
    ok(r);
    // fake answers again, using the 4th and last request it is allowed today (timeout, 2 invalid, this one)
    r = await nextSetVia(app, user.id);
    expect(r.source).toBe('fake');
    ok(r);
    // cap: fake is skipped from now on
    r = await nextSetVia(app, user.id);
    expect(r.source).toBe('second');
    ok(r);
    expect(fakeOf(app).calls).toBe(4);
    expect((await getUsage(app.db, ['fake'], now())).get('fake')?.requests).toBe(4);
  });

  it('AC-12 concurrency: a second caller moves on only because no slot is free', async () => {
    const logs: string[] = [];
    const app = await appWith(
      {
        COACH_PROVIDERS: 'fake,second,rules',
        COACH_SECOND_KIND: 'fake',
        COACH_FAKE_MAX_CONCURRENCY: '1',
        COACH_SLOT_WAIT_MS: '30',
        COACH_TIMEOUT_MS: '300',
        COACH_DAILY_REQUEST_CAP: '100', // far from the cap: a skip here cannot be a cap skip
        COACH_USER_MINUTE_LIMIT: '1000',
      },
      { fake: [{ content: validNext, delayMs: 150 }], second: [{ content: validNext }] },
      logs,
    );
    const { user } = await createUser(app);
    const [a, b] = await Promise.all([nextSetVia(app, user.id), nextSetVia(app, user.id)]);
    expect([a.source, b.source].sort()).toEqual(['fake', 'second']);
    for (const r of [a, b]) {
      expect(r.result.action).toBe('continue');
      expect(r.result.targetReps).toBeGreaterThanOrEqual(0);
      expect(r.result.targetReps).toBeLessThanOrEqual(1000);
    }
    expect(fakeOf(app).calls).toBe(1);
    expect((await getUsage(app.db, ['fake'], now())).get('fake')?.requests).toBe(1); // the skip was not charged
    const reasons = logs
      .map((l) => JSON.parse(l) as { msg?: string; reason?: string })
      .filter((l) => l.msg === 'coach provider skipped')
      .map((l) => l.reason);
    expect(reasons).toEqual(['no free slot']);
  });

  it('skips and frees the slot when the caller aborts as the slot is granted', async () => {
    const slots = new Semaphore(1);
    let called = 0;
    const stub = {
      name: 'fake',
      kind: 'fake',
      scope: 'builtin',
      model: null,
      nextSet: async () => {
        called++;
        return { result: {} };
      },
    } as unknown as CoachProvider;
    const limited = limitProvider(
      stub,
      { name: 'fake', kind: 'fake', label: 'fake', scope: 'builtin', maxConcurrency: 1 },
      slots,
      { db: testPool(), now, coach: { dailyRequestCap: 10, dailyTokenCap: 1000 }, slotWaitMs: 1000 },
    );
    const holder = (await slots.acquire(0))!;
    const ac = new AbortController();
    const pending = expect(limited.nextSet(nextInput, { signal: ac.signal })).rejects.toBeInstanceOf(
      ProviderSkippedError,
    );
    holder(); // the waiter is granted the slot ...
    ac.abort(); // ... and the caller gives up before the grant is acted on
    await pending;
    expect(called).toBe(0);
    expect((await getUsage(testPool(), ['fake'], now())).get('fake')).toEqual({ requests: 0, tokens: 0 });
    expect(await slots.acquire(0)).not.toBeNull(); // the slot was released
  });

  it('charges an estimate when a reply has no usage', async () => {
    const app = await appWith({ COACH_PROVIDERS: 'fake,rules' }, { fake: [{ content: validNext }] });
    const { user } = await createUser(app);
    expect((await nextSetVia(app, user.id)).source).toBe('fake');
    // prompt chars / 4 (rounded up) + the 800-token output ceiling
    const expected = Math.ceil(JSON.stringify(nextInput).length / 4) + 800;
    expect((await getUsage(app.db, ['fake'], now())).get('fake')).toEqual({ requests: 1, tokens: expected });
  });

  it('logs a warning, and still answers, when charging usage fails', async () => {
    const warnings: Array<Record<string, unknown>> = [];
    const db = {
      // the reservation works, the token charge (a different statement) fails
      query: (sql: string, params: unknown[]) =>
        sql.includes('coach_usage.requests < $3')
          ? testPool().query(sql, params)
          : Promise.reject(new Error('db down')),
    };
    const stub = {
      name: 'fake',
      kind: 'fake',
      scope: 'builtin',
      model: null,
      nextSet: async () => ({ result: { ok: true } }),
    } as unknown as CoachProvider;
    const limited = limitProvider(
      stub,
      { name: 'fake', kind: 'fake', label: 'fake', scope: 'builtin', maxConcurrency: 1 },
      new Semaphore(1),
      {
        db: db as never,
        now,
        coach: { dailyRequestCap: 10, dailyTokenCap: 1000 },
        slotWaitMs: 10,
        logger: { info: () => undefined, warn: (o) => void warnings.push(o) },
      },
    );
    const reply = await limited.nextSet(nextInput, { signal: new AbortController().signal });
    expect(reply.result).toEqual({ ok: true });
    expect(warnings).toEqual([{ provider: 'fake', outcome: 'charge_failed', errorName: 'Error' }]);
  });
});

describe('coach chain stays private', () => {
  const CODER = join(import.meta.dirname, '..', 'src');
  const RAW =
    /\b(ProviderChain|buildChain|buildLimitedChain)\b|\b(app|fastify|server|instance)\.coach\b(?!\w)|decorate\(\s*['"]coach['"]/;
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((n) => {
      const f = join(dir, n);
      return statSync(f).isDirectory() ? walk(f) : f.endsWith('.ts') ? [f] : [];
    });

  it('no file outside src/modules/coach/ references the raw chain', () => {
    const offenders = walk(CODER)
      .filter((f) => !relative(CODER, f).startsWith(join('modules', 'coach') + '/'))
      .filter((f) => RAW.test(readFileSync(f, 'utf8')))
      .map((f) => relative(CODER, f));
    expect(offenders).toEqual([]);
  });

  it('the check recognises the ways of reaching the chain', () => {
    for (const bad of [
      'app.coach.nextSet(x)',
      'req.server.coach',
      'ProviderChain',
      "app.decorate('coach', c)",
    ])
      expect(RAW.test(bad)).toBe(true);
    for (const good of ['app.coachCall(id, use, fn)', 'app.coachStatus()', 'config.coach.providers'])
      expect(RAW.test(good)).toBe(false);
  });
});

describe('coach per-user limits', () => {
  it('limits coach calls per user per hour in Postgres', async () => {
    const env = { COACH_PROVIDERS: 'rules', COACH_USER_MINUTE_LIMIT: '1000' };
    const app = await appWith(env);
    const { user } = await createUser(app);
    const { user: other } = await createUser(app);
    for (let i = 0; i < 30; i++) await nextSetVia(app, user.id);
    const err = (await nextSetVia(app, user.id).catch((e: unknown) => e)) as AppError;
    expect(err).toBeInstanceOf(AppError);
    expect(err.statusCode).toBe(429);
    expect(err.code).toBe('RATE_LIMITED');
    expect(err.details).toEqual([{ retryAfterSeconds: 2400 }]); // 10:20 -> 11:00
    // the counter lives in Postgres: a rebuilt app (fresh process state) is still limited, other users are not
    const rebuilt = await appWith(env);
    await expect(nextSetVia(rebuilt, user.id)).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await expect(nextSetVia(rebuilt, other.id)).resolves.toMatchObject({ source: 'rules' });
    // next clock hour
    clock = new Date('2030-03-10T11:00:00Z');
    await expect(nextSetVia(rebuilt, user.id)).resolves.toMatchObject({ source: 'rules' });
  });

  it('limits coach calls per minute and ignores status', async () => {
    const app = await appWith({ COACH_PROVIDERS: 'rules' });
    const { user, token } = await createUser(app);
    for (let i = 0; i < 5; i++) await nextSetVia(app, user.id);
    const err = (await nextSetVia(app, user.id).catch((e: unknown) => e)) as AppError;
    expect(err).toMatchObject({
      statusCode: 429,
      code: 'RATE_LIMITED',
      details: [{ retryAfterSeconds: 60 }],
    });
    const count = async () =>
      (
        await testPool().query('SELECT key, count FROM rate_limit_counters WHERE key LIKE $1 ORDER BY key', [
          `coach:user:${user.id}:%`,
        ])
      ).rows;
    const before = await count();
    expect(before).toEqual([
      { key: `coach:user:${user.id}:hour`, count: 5 }, // the minute-limited call is not charged to the hour
      { key: `coach:user:${user.id}:minute`, count: 6 },
    ]);
    for (let i = 0; i < 5; i++) {
      const res = await app.inject({
        method: 'GET',
        url: '/api/coach/status',
        headers: { authorization: `Bearer ${token}` },
      });
      expect(res.statusCode).toBe(200);
    }
    expect(await count()).toEqual(before);
    // the next minute starts a new window
    clock = new Date('2030-03-10T10:21:00Z');
    await expect(nextSetVia(app, user.id)).resolves.toMatchObject({ source: 'rules' });
  });
});

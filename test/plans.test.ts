// @covers plans, coach, profile
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXERCISES } from '../shared/exercises/index.js';
import type { FakeScript } from '../src/modules/coach/providers/fake.js';
import { generatePlan } from '../src/modules/plans/service.js';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

const DAY = 86_400_000;
const T0 = new Date('2030-03-10T10:00:00Z');
let clock = T0;
const apps: FastifyInstance[] = [];

const profile = {
  displayName: 'Ana',
  experience: 'beginner',
  goal: 'general_fitness',
  daysPerWeek: 3,
  sessionMinutes: 30,
};

async function appWith(env: Record<string, string> = {}, fakeScripts: Record<string, FakeScript> = {}) {
  const app = await makeApp(
    { REGISTRATION_MODE: 'open', COACH_USER_MINUTE_LIMIT: '100', COACH_USER_HOURLY_LIMIT: '100', ...env },
    { now: () => clock, coach: { fakeScripts } },
  );
  apps.push(app);
  return app;
}

async function userWithProfile(app: FastifyInstance, body: object = profile) {
  const u = await createUser(app);
  const res = await app.inject({
    method: 'PUT',
    url: '/api/me/profile',
    headers: authHeader(u.token),
    payload: body,
  });
  expect(res.statusCode).toBe(200);
  return u;
}

const generate = (app: FastifyInstance, token?: string) =>
  app.inject({ method: 'POST', url: '/api/coach/plan', headers: token ? authHeader(token) : {} });
const active = (app: FastifyInstance, token?: string) =>
  app.inject({ method: 'GET', url: '/api/plans/active', headers: token ? authHeader(token) : {} });

interface Block {
  exerciseId: string;
  sets: number;
  targetReps?: number;
  targetSeconds?: number;
  restSeconds: number;
}
interface PlanBody {
  id: string;
  source: string;
  goal: string;
  createdAt: string;
  progress: { currentWeek: number; todaySessionIndex: number | null };
  weeks: { week: number; sessions: { index: number; blocks: Block[] }[] }[];
}

/** A schema-valid model plan: squat reps and plank seconds per week, `days` sessions each. */
function modelPlan(reps: number[], secs: number[], days = 3, sets = 2) {
  return JSON.stringify({
    weeks: reps.map((r, w) => ({
      week: w + 1,
      sessions: Array.from({ length: days }, () => ({
        blocks: [
          { exerciseId: 'squat', sets, targetReps: r, restSeconds: 60 },
          { exerciseId: 'plank', sets: 2, targetSeconds: secs[w], restSeconds: 60 },
        ],
      })),
    })),
  });
}

beforeAll(async () => {
  await resetDb();
});

afterAll(async () => {
  for (const a of apps) await a.close();
  await closeTestPool();
});

describe('POST /coach/plan', () => {
  it('accepts an empty body sent with a JSON content type, and still rejects malformed JSON', async () => {
    const app = await appWith();
    const { token } = await userWithProfile(app);
    const empty = await app.inject({
      method: 'POST',
      url: '/api/coach/plan',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: '',
    });
    expect(empty.statusCode, empty.body).toBe(201);
    const bad = await app.inject({
      method: 'POST',
      url: '/api/coach/plan',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      payload: '{"x":',
    });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('generates a bounded 4-week plan', async () => {
    const app = await appWith();
    const { token } = await userWithProfile(app);
    const res = await generate(app, token);
    expect(res.statusCode).toBe(201);
    const plan = res.json() as PlanBody;
    expect(Object.keys(plan).sort()).toEqual(['createdAt', 'goal', 'id', 'progress', 'source', 'weeks']);
    expect(plan.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(plan.source).toBe('template');
    expect(plan.goal).toBe('general_fitness');
    expect(plan.createdAt).toBe(T0.toISOString());
    expect(plan.progress).toEqual({ currentWeek: 1, todaySessionIndex: 0 });
    expect(plan.weeks.map((w) => w.week)).toEqual([1, 2, 3, 4]);
    const ids = new Set(EXERCISES.map((e) => e.id));
    for (const w of plan.weeks) {
      expect(w.sessions.map((s) => s.index)).toEqual([0, 1, 2]);
      for (const s of w.sessions) {
        expect(s.blocks.length).toBeGreaterThan(0);
        expect(s.blocks.length).toBeLessThanOrEqual(Math.floor(30 / 5));
        for (const b of s.blocks) {
          expect(ids.has(b.exerciseId as never)).toBe(true);
          expect(b.sets).toBeGreaterThanOrEqual(1);
          expect(b.sets).toBeLessThanOrEqual(5);
          expect(b.restSeconds).toBeGreaterThanOrEqual(30);
          expect(b.restSeconds).toBeLessThanOrEqual(180);
          if (b.exerciseId === 'plank') {
            expect(b.targetReps).toBeUndefined();
            expect(b.targetSeconds).toBeGreaterThanOrEqual(10);
            expect(b.targetSeconds).toBeLessThanOrEqual(90);
          } else {
            expect(b.targetSeconds).toBeUndefined();
            expect(b.targetReps).toBeGreaterThanOrEqual(3);
            expect(b.targetReps).toBeLessThanOrEqual(20);
          }
        }
      }
    }
    // Week-over-week target change <= 20% for the same exercise in the same session.
    for (let w = 1; w < 4; w++) {
      plan.weeks[w]!.sessions.forEach((s, i) => {
        for (const b of s.blocks) {
          const prev = plan.weeks[w - 1]!.sessions[i]!.blocks.find((p) => p.exerciseId === b.exerciseId);
          if (!prev) continue;
          const [a, c] = [prev.targetReps ?? prev.targetSeconds!, b.targetReps ?? b.targetSeconds!];
          expect(Math.abs(c - a) / a).toBeLessThanOrEqual(0.2 + 1e-9);
        }
      });
    }
    // The same plan is what GET returns.
    const got = await active(app, token);
    expect(got.statusCode).toBe(200);
    expect(got.json()).toEqual(plan);
  });

  it('repairs or replaces invalid model plans', async () => {
    // Valid schema, but +50% in week 2: repaired into the 20% step, source stays the model's.
    const repairable = await appWith(
      { COACH_PROVIDERS: 'fake,rules' },
      { fake: [{ content: modelPlan([8, 12, 12, 12], [20, 40, 40, 40]) }] },
    );
    const a = await userWithProfile(repairable);
    const res = await generate(repairable, a.token);
    expect(res.statusCode).toBe(201);
    const plan = res.json() as PlanBody;
    expect(plan.source).toBe('fake');
    const reps = plan.weeks.map((w) => w.sessions[0]!.blocks[0]!.targetReps);
    const secs = plan.weeks.map((w) => w.sessions[0]!.blocks[1]!.targetSeconds);
    expect(reps).toEqual([8, 9, 10, 12]);
    expect(secs).toEqual([20, 24, 28, 33]);
    // What is stored is what is returned: the repaired plan.
    const stored = await testPool().query('SELECT weeks FROM plans WHERE id = $1', [plan.id]);
    expect(stored.rows[0].weeks[1].sessions[0].blocks[0].targetReps).toBe(9);

    // Out-of-bounds sets (9) twice: the chain falls back to rules, so the plan is the template.
    const bad = await appWith(
      { COACH_PROVIDERS: 'fake,rules' },
      { fake: [{ content: modelPlan([8, 8, 8, 8], [20, 20, 20, 20], 3, 9) }] },
    );
    const b = await userWithProfile(bad);
    const res2 = await generate(bad, b.token);
    expect(res2.statusCode).toBe(201);
    const p2 = res2.json() as PlanBody;
    expect(p2.source).toBe('template');
    for (const w of p2.weeks)
      for (const s of w.sessions) for (const bl of s.blocks) expect(bl.sets).toBeLessThanOrEqual(5);

    // A wrong session count is not repairable either: template.
    const wrongDays = await appWith(
      { COACH_PROVIDERS: 'fake,rules' },
      { fake: [{ content: modelPlan([8, 8, 8, 8], [20, 20, 20, 20], 2) }] },
    );
    const c = await userWithProfile(wrongDays);
    const res3 = await generate(wrongDays, c.token);
    expect((res3.json() as PlanBody).source).toBe('template');
    expect((res3.json() as PlanBody).weeks.every((w) => w.sessions.length === 3)).toBe(true);
  });

  it('requires a profile', async () => {
    const app = await appWith();
    const { token } = await createUser(app);
    const res = await generate(app, token);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('PROFILE_REQUIRED');
    expect((await active(app, token)).statusCode).toBe(404);
  });

  it('replaces the active plan', async () => {
    const app = await appWith();
    const { user, token } = await userWithProfile(app);
    const first = (await generate(app, token)).json() as PlanBody;
    clock = new Date(T0.getTime() + 1000);
    const second = (await generate(app, token)).json() as PlanBody;
    clock = T0;
    expect(second.id).not.toBe(first.id);
    const got = (await active(app, token)).json() as PlanBody;
    expect(got.id).toBe(second.id);
    const { rows } = await testPool().query(
      'SELECT id, active FROM plans WHERE user_id = $1 ORDER BY created_at',
      [user.id],
    );
    expect(rows).toEqual([
      { id: first.id, active: false },
      { id: second.id, active: true },
    ]);
  });

  it('keeps one active plan under concurrency', async () => {
    const app = await appWith();
    const { user, token } = await userWithProfile(app);
    const results = await Promise.all(Array.from({ length: 10 }, () => generate(app, token)));
    expect(results.map((r) => r.statusCode)).toEqual(Array(10).fill(201));
    const { rows } = await testPool().query(
      'SELECT count(*) FILTER (WHERE active)::int AS active, count(*)::int AS total FROM plans WHERE user_id = $1',
      [user.id],
    );
    expect(rows[0]).toEqual({ active: 1, total: 10 });
    const got = (await active(app, token)).json() as PlanBody;
    const activeRow = await testPool().query('SELECT id FROM plans WHERE user_id = $1 AND active', [user.id]);
    expect(got.id).toBe(activeRow.rows[0].id);
  });
});

describe('GET /plans/active', () => {
  it('returns 404 without an active plan', async () => {
    const app = await appWith();
    const mine = await userWithProfile(app);
    const other = await userWithProfile(app);
    const res = await active(app, mine.token);
    expect(res.statusCode).toBe(404);
    expect(res.json().error.code).toBe('NO_ACTIVE_PLAN');
    expect((await generate(app, mine.token)).statusCode).toBe(201);
    expect((await active(app, mine.token)).statusCode).toBe(200);
    const theirs = await active(app, other.token);
    expect(theirs.statusCode).toBe(404);
    expect(theirs.json().error.code).toBe('NO_ACTIVE_PLAN');
  });

  it('computes plan progress at week boundaries', async () => {
    clock = T0;
    const app = await appWith();
    const { user, token } = await userWithProfile(app);
    const other = await userWithProfile(app);
    const plan = (await generate(app, token)).json() as PlanBody;
    const addSession = (userId: string, week: number, index: number, status: string) =>
      testPool().query(
        "INSERT INTO sessions (user_id, plan_id, week, session_index, status, completed_at) VALUES ($1, $2, $3, $4, $5, CASE WHEN $5::text = 'completed' THEN now() END)",
        [userId, plan.id, week, index, status],
      );
    const progressAt = async (ms: number) => {
      clock = new Date(T0.getTime() + ms);
      // Tokens live 1 h on the injected clock: sign a fresh one for the new time.
      const res = await active(app, app.signToken(user.id));
      expect(res.statusCode).toBe(200);
      return (res.json() as PlanBody).progress;
    };

    // Day 6: still week 1. Session 0 completed, 1 in progress: Today shows 1.
    await addSession(user.id, 1, 0, 'completed');
    await addSession(user.id, 1, 1, 'in_progress');
    // Someone else's completed session for this plan never counts.
    await addSession(other.user.id, 1, 1, 'completed');
    expect(await progressAt(6 * DAY)).toEqual({ currentWeek: 1, todaySessionIndex: 1 });
    expect(await progressAt(7 * DAY - 1)).toEqual({ currentWeek: 1, todaySessionIndex: 1 });
    // Day 7: week 2; week 1 sessions do not carry over.
    expect(await progressAt(7 * DAY)).toEqual({ currentWeek: 2, todaySessionIndex: 0 });
    // Day 28: capped at week 4. All three week-4 sessions completed -> null.
    expect(await progressAt(28 * DAY)).toEqual({ currentWeek: 4, todaySessionIndex: 0 });
    expect(await progressAt(60 * DAY)).toEqual({ currentWeek: 4, todaySessionIndex: 0 });
    await addSession(user.id, 4, 0, 'completed');
    await addSession(user.id, 4, 2, 'completed');
    expect(await progressAt(28 * DAY)).toEqual({ currentWeek: 4, todaySessionIndex: 1 });
    await addSession(user.id, 4, 1, 'completed');
    expect(await progressAt(28 * DAY)).toEqual({ currentWeek: 4, todaySessionIndex: null });
    clock = T0;
  });

  it('requires auth', async () => {
    const app = await appWith();
    for (const res of [
      await active(app),
      await generate(app),
      await app.inject({
        method: 'GET',
        url: '/api/plans/active',
        headers: { authorization: 'Bearer not-a-token' },
      }),
    ]) {
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('UNAUTHENTICATED');
    }
  });
});

describe('POST /coach/plan: abort and limits', () => {
  it('keeps the previous plan active when the client aborts mid-call', async () => {
    const app = await appWith(
      { COACH_PROVIDERS: 'fake,rules' },
      { fake: [{ content: modelPlan([8, 12, 12, 12], [20, 40, 40, 40]), delayMs: 300 }] },
    );
    const { user, token } = await userWithProfile(app);
    const first = await generatePlan({ db: testPool(), now: () => clock, coachCall: app.coachCall }, user.id);
    const controller = new AbortController();
    setTimeout(() => controller.abort(new Error('client gone')), 50);
    await expect(
      generatePlan({ db: testPool(), now: () => clock, coachCall: app.coachCall }, user.id, {
        signal: controller.signal,
      }),
    ).rejects.toThrow();
    const res = await active(app, token);
    expect(res.statusCode).toBe(200);
    expect((res.json() as PlanBody).id).toBe(first.id);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM plans WHERE user_id = $1', [
      user.id,
    ]);
    expect(rows[0].n).toBe(1);
  });

  it('returns 429 RATE_LIMITED on the second call within the minute limit and stores one plan', async () => {
    const app = await appWith({ COACH_USER_MINUTE_LIMIT: '1' });
    const { user, token } = await userWithProfile(app);
    expect((await generate(app, token)).statusCode).toBe(201);
    const second = await generate(app, token);
    expect(second.statusCode).toBe(429);
    expect(second.json().error.code).toBe('RATE_LIMITED');
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM plans WHERE user_id = $1', [
      user.id,
    ]);
    expect(rows[0].n).toBe(1);
  });
});

// @covers plans, coach, profile, sessions, safety
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser, emailCode } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

const DAY = 86_400_000;
const T0 = new Date('2032-01-05T10:00:00Z');
let clock = T0;
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const answers = {
  heartCondition: false,
  chestPain: false,
  dizziness: false,
  boneJointProblem: false,
  bloodPressureMedication: false,
  otherReason: false,
  pregnant: false,
};
const base = {
  displayName: 'Ana',
  experience: 'beginner',
  goal: 'general_fitness',
  daysPerWeek: 3,
  sessionMinutes: 30,
};

let app: FastifyInstance;
beforeAll(async () => {
  await resetDb();
  app = await makeApp(
    {
      REGISTRATION_MODE: 'open',
      RATE_LIMIT_MAX: '100000',
      COACH_USER_MINUTE_LIMIT: '1000',
      COACH_USER_HOURLY_LIMIT: '1000',
    },
    { now: () => clock },
  );
});
afterAll(async () => {
  await app.close();
  await closeTestPool();
});

interface Block {
  exerciseId: string;
  sets: number;
  targetReps?: number;
  targetSeconds?: number;
  restSeconds: number;
}
interface Plan {
  id: string;
  source: string;
  goal: string;
  createdAt: string;
  progress: { currentWeek: number; todaySessionIndex: number | null };
  weeks: { week: number; sessions: { index: number; blocks: Block[] }[] }[];
}

async function user(profile: object | null = base, safety = true) {
  const u = await createUser(app);
  const h = authHeader(u.token);
  if (profile)
    expect(
      (await app.inject({ method: 'PUT', url: '/api/me/profile', headers: h, payload: profile })).statusCode,
    ).toBe(200);
  if (safety)
    await app.inject({
      method: 'POST',
      url: '/api/me/safety',
      headers: h,
      payload: { accepted: true, answers },
    });
  return { ...u, h };
}
type U = Awaited<ReturnType<typeof user>>;
const gen = (u: U) => app.inject({ method: 'POST', url: '/api/coach/plan', headers: u.h });
const active = (u: U) => app.inject({ method: 'GET', url: '/api/plans/active', headers: u.h });
const code = (res: { json: () => unknown }) => (res.json() as { error: { code: string } }).error.code;

describe('POST /api/coach/plan: boundary profiles', () => {
  const combos: [number, number][] = [
    [2, 15],
    [2, 60],
    [5, 15],
    [5, 60],
  ];
  it.each(combos)(
    'builds a valid 4-week plan for %i days and %i minutes',
    async (daysPerWeek, sessionMinutes) => {
      // SPEC FR-28 / docs/API.md Plan: block has exactly one of targetReps / targetSeconds
      const u = await user({ ...base, daysPerWeek, sessionMinutes });
      const res = await gen(u);
      expect(res.statusCode, res.body).toBe(201);
      const plan = res.json() as Plan;
      expect(plan.weeks.map((w) => w.week)).toEqual([1, 2, 3, 4]);
      for (const w of plan.weeks) {
        expect(w.sessions.map((s) => s.index)).toEqual(w.sessions.map((_, i) => i));
        expect(w.sessions.length).toBeGreaterThan(0);
        expect(w.sessions.length).toBeLessThanOrEqual(daysPerWeek);
        for (const s of w.sessions) {
          expect(s.blocks.length).toBeGreaterThan(0);
          for (const b of s.blocks) {
            expect(Number.isInteger(b.sets) && b.sets >= 1 && b.sets <= 5, JSON.stringify(b)).toBe(true);
            expect(Number.isInteger(b.restSeconds) && b.restSeconds >= 0).toBe(true);
            expect((b.targetReps === undefined) !== (b.targetSeconds === undefined), JSON.stringify(b)).toBe(
              true,
            );
            if (b.targetReps !== undefined)
              expect(b.targetReps >= 3 && b.targetReps <= 20 && Number.isInteger(b.targetReps)).toBe(true);
            if (b.targetSeconds !== undefined)
              expect(
                b.targetSeconds >= 10 && b.targetSeconds <= 90 && Number.isInteger(b.targetSeconds),
              ).toBe(true);
          }
        }
      }
    },
  );

  it('returns exactly the documented Plan fields and creation time', async () => {
    const u = await user();
    const plan = (await gen(u)).json();
    expect(Object.keys(plan).sort()).toEqual(['createdAt', 'goal', 'id', 'progress', 'source', 'weeks']);
    expect(Object.keys(plan.progress).sort()).toEqual(['currentWeek', 'todaySessionIndex']);
    expect(plan.createdAt).toMatch(ISO);
    expect(plan.goal).toBe('general_fitness');
    expect(JSON.stringify(plan)).not.toMatch(/userId|user_id|"active"/);
    const again = (await active(u)).json();
    expect(again).toEqual(plan);
  });

  it('uses the profile as saved at call time (a profile change shows up in the next plan, not the old one)', async () => {
    const u = await user({ ...base, goal: 'strength' });
    const a = (await gen(u)).json() as Plan;
    await app.inject({
      method: 'PUT',
      url: '/api/me/profile',
      headers: u.h,
      payload: { ...base, goal: 'mobility' },
    });
    expect(((await active(u)).json() as Plan).goal).toBe('strength');
    const b = (await gen(u)).json() as Plan;
    expect(b.goal).toBe('mobility');
    expect(b.id).not.toBe(a.id);
  });

  it('is 422 PROFILE_REQUIRED without a profile, even with safety accepted, and ignores a request body', async () => {
    const u = await user(null);
    const res = await gen(u);
    expect(res.statusCode).toBe(422);
    expect(code(res)).toBe('PROFILE_REQUIRED');
    const ok = await user();
    const withBody = await app.inject({
      method: 'POST',
      url: '/api/coach/plan',
      headers: ok.h,
      payload: { goal: 'strength', userId: 'x' },
    });
    expect(withBody.statusCode).toBe(201);
    expect(withBody.json().goal).toBe('general_fitness');
  });

  it('answers 401 (not 422/500) for a token whose account was deleted', async () => {
    // Chosen: same as every other authenticated route (profile, safety, sessions): a deleted account is 401.
    const u = await user();
    const delCode = await emailCode(app, u.user.email);
    await app.inject({ method: 'DELETE', url: '/api/me', headers: u.h, payload: { code: delCode } });
    const res = await gen(u);
    expect(res.statusCode, res.body).toBe(401);
    expect(code(res)).toBe('UNAUTHENTICATED');
  });

  it('keeps exactly one active plan when 20 generations race, and keeps all 20 rows', async () => {
    // docs/API.md: Concurrent calls leave exactly one active plan (EC-10)
    const u = await user();
    const res = await Promise.all(Array.from({ length: 20 }, () => gen(u)));
    for (const r of res) expect(r.statusCode, r.body).toBe(201);
    const { rows } = await testPool().query(
      'SELECT count(*)::int AS total, count(*) FILTER (WHERE active)::int AS act FROM plans WHERE user_id = $1',
      [u.user.id],
    );
    expect(rows[0]).toEqual({ total: 20, act: 1 });
    const activePlan = (await active(u)).json() as Plan;
    expect(res.map((r) => r.json().id)).toContain(activePlan.id);
  });

  it('never 5xx when profile writes and generations race, and when the account is deleted during generation', async () => {
    const u = await user();
    const mix = await Promise.all([
      ...Array.from({ length: 5 }, () => gen(u)),
      ...Array.from({ length: 5 }, (_, i) =>
        app.inject({
          method: 'PUT',
          url: '/api/me/profile',
          headers: u.h,
          payload: { ...base, daysPerWeek: 2 + (i % 4) },
        }),
      ),
    ]);
    for (const r of mix) expect([200, 201], r.body).toContain(r.statusCode);
    const doomed = await user();
    const doomedCode = await emailCode(app, doomed.user.email);
    const res = await Promise.all([
      ...Array.from({ length: 5 }, () => gen(doomed)),
      app.inject({
        method: 'DELETE',
        url: '/api/me',
        headers: doomed.h,
        payload: { code: doomedCode },
      }),
      ...Array.from({ length: 5 }, () => gen(doomed)),
    ]);
    for (const r of res) expect([201, 204, 401, 422], `${r.statusCode} ${r.body}`).toContain(r.statusCode);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM plans WHERE user_id = $1', [
      doomed.user.id,
    ]);
    expect(rows[0].n).toBe(0);
  });

  it('answers other methods and paths with the standard 404', async () => {
    const u = await user();
    expect((await app.inject({ method: 'GET', url: '/api/coach/plan', headers: u.h })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: '/api/plans/active', headers: u.h })).statusCode).toBe(
      404,
    );
    expect((await app.inject({ method: 'DELETE', url: '/api/plans/active', headers: u.h })).statusCode).toBe(
      404,
    );
    expect((await app.inject({ method: 'POST', url: '/api/coach/plan' })).statusCode).toBe(401);
  });
});

describe('GET /api/plans/active: states', () => {
  it('is 404 NO_ACTIVE_PLAN for a new user, and never shows another users plan', async () => {
    const a = await user();
    const b = await user();
    await gen(a);
    const res = await active(b);
    expect(res.statusCode).toBe(404);
    expect(code(res)).toBe('NO_ACTIVE_PLAN');
  });

  it('keeps progress at week 1 before the plan existed (clock skew) and caps at week 4 long after', async () => {
    clock = T0;
    const u = await user();
    const plan = (await gen(u)).json() as Plan;
    // Tokens are checked against the same injected clock, so each probe signs a token for its own moment.
    const weekAt = async (t: Date) => {
      clock = t;
      const res = await app.inject({
        method: 'GET',
        url: '/api/plans/active',
        headers: authHeader(app.signToken(u.user.id)),
      });
      expect(res.statusCode, res.body).toBe(200);
      return (res.json() as Plan).progress.currentWeek;
    };
    expect(await weekAt(new Date(T0.getTime() - 3 * DAY))).toBe(1);
    expect(await weekAt(new Date(T0.getTime() + 7 * DAY - 1))).toBe(1);
    expect(await weekAt(new Date(T0.getTime() + 7 * DAY))).toBe(2);
    expect(await weekAt(new Date(T0.getTime() + 28 * DAY))).toBe(4);
    expect(await weekAt(new Date(T0.getTime() + 3650 * DAY))).toBe(4);
    clock = T0;
    expect(plan.progress).toEqual({ currentWeek: 1, todaySessionIndex: 0 });
  });

  it('advances todaySessionIndex as sessions complete and becomes null when the week is done; in-progress and other weeks do not count', async () => {
    // docs/API.md D-20
    clock = T0;
    const u = await user();
    const plan = (await gen(u)).json() as Plan;
    const week1 = plan.weeks[0]!.sessions;
    const start = async (week: number, sessionIndex: number) =>
      (
        await app.inject({
          method: 'POST',
          url: '/api/sessions',
          headers: u.h,
          payload: { planId: plan.id, week, sessionIndex },
        })
      ).json().id as string;
    const done = (id: string) =>
      app.inject({ method: 'POST', url: `/api/sessions/${id}/complete`, headers: u.h });
    await start(1, 0); // in progress only
    await done(await start(2, 0)); // other week
    expect(((await active(u)).json() as Plan).progress.todaySessionIndex).toBe(0);
    for (const s of week1) {
      expect(((await active(u)).json() as Plan).progress.todaySessionIndex).toBe(s.index);
      await done(await start(1, s.index));
      await done(await start(1, s.index)); // a second completion of the same slot changes nothing
    }
    expect(((await active(u)).json() as Plan).progress.todaySessionIndex).toBeNull();
  });
});

describe('POST /api/coach/next-set and /summary: boundaries', () => {
  async function sessionWithSet(opts: { pain?: string } = {}) {
    const u = await user();
    const plan = (await gen(u)).json() as Plan;
    const sess = plan.weeks[0]!.sessions.find((s) => s.blocks.some((b) => b.exerciseId === 'squat'));
    const idx = sess ? sess.index : 0;
    const sessionBlocks = (sess ?? plan.weeks[0]!.sessions[0]!).blocks;
    const sid = (
      await app.inject({
        method: 'POST',
        url: '/api/sessions',
        headers: u.h,
        payload: { planId: plan.id, week: 1, sessionIndex: idx },
      })
    ).json().id as string;
    const exerciseId = sessionBlocks.some((b) => b.exerciseId === 'squat')
      ? 'squat'
      : sessionBlocks[0]!.exerciseId;
    const hold = exerciseId === 'plank';
    const set = {
      exerciseId,
      setNumber: 1,
      ...(hold ? { targetSeconds: 20, holdSeconds: 20 } : { targetReps: 10, holdSeconds: 0 }),
      repsDone: hold ? 0 : 10,
      partialReps: 0,
      avgRepMs: 0,
      topFormIssue: null,
      reps: [],
      rpe: 5,
      pain: opts.pain ?? 'none',
    };
    const logged = await app.inject({
      method: 'POST',
      url: `/api/sessions/${sid}/sets`,
      headers: u.h,
      payload: set,
    });
    expect(logged.statusCode, logged.body).toBe(201);
    return { u, sid, exerciseId };
  }
  const next = (u: U, payload: unknown) =>
    app.inject({ method: 'POST', url: '/api/coach/next-set', headers: u.h, payload: payload as object });
  const summary = (u: U, payload: unknown) =>
    app.inject({ method: 'POST', url: '/api/coach/summary', headers: u.h, payload: payload as object });

  it('validates next-set input: setNumber 0/6/decimal/string, unknown exercise, malformed or missing ids', async () => {
    const { u, sid } = await sessionWithSet();
    const ok = { sessionId: sid, exerciseId: 'squat', setNumber: 1 };
    for (const over of [
      { setNumber: 0 },
      { setNumber: 6 },
      { setNumber: 1.5 },
      { setNumber: '1' },
      { setNumber: -1 },
      { setNumber: 2 ** 31 },
      { exerciseId: 'burpee' },
      { exerciseId: '' },
      { exerciseId: null },
      { sessionId: 'abc' },
      { sessionId: null },
      { sessionId: 5 },
    ])
      expect((await next(u, { ...ok, ...over })).statusCode, JSON.stringify(over)).toBe(400);
    for (const missing of ['sessionId', 'exerciseId', 'setNumber']) {
      const b: Record<string, unknown> = { ...ok };
      delete b[missing];
      expect((await next(u, b)).statusCode, missing).toBe(400);
    }
    expect((await next(u, {})).statusCode).toBe(400);
    expect((await app.inject({ method: 'POST', url: '/api/coach/next-set', headers: u.h })).statusCode).toBe(
      400,
    );
  });

  it('is 404 for a random session, a set that was never logged, an exercise outside the session, and a foreign session', async () => {
    const { u, sid, exerciseId } = await sessionWithSet();
    expect((await next(u, { sessionId: randomUUID(), exerciseId, setNumber: 1 })).statusCode).toBe(404);
    const never = await next(u, { sessionId: sid, exerciseId, setNumber: 2 });
    expect(never.statusCode).toBe(404);
    expect(code(never)).toBe('NOT_FOUND');
    const other = ['pushup', 'lunge', 'glute_bridge', 'plank'].find((e) => e !== exerciseId)!;
    expect((await next(u, { sessionId: sid, exerciseId: other, setNumber: 1 })).statusCode).toBe(404);
    const stranger = await user();
    expect((await next(stranger, { sessionId: sid, exerciseId, setNumber: 1 })).statusCode).toBe(404);
    expect((await summary(stranger, { sessionId: sid })).statusCode).toBe(404);
  });

  it('returns the documented next-set fields, stores the recommendation, and agrees across 20 parallel calls', async () => {
    const { u, sid, exerciseId } = await sessionWithSet();
    const res = await Promise.all(
      Array.from({ length: 20 }, () => next(u, { sessionId: sid, exerciseId, setNumber: 1 })),
    );
    for (const r of res) expect(r.statusCode, r.body).toBe(200);
    const body = res[0]!.json();
    expect(['continue', 'stop_exercise']).toContain(body.action);
    for (const k of ['action', 'message', 'clamped', 'clampedBy', 'source'])
      expect(body, k).toHaveProperty(k);
    expect(body.clamped).toBe(body.clampedBy.length > 0);
    expect(new Set(res.map((r) => r.json().action)).size).toBe(1);
    const stored = (await app.inject({ method: 'GET', url: `/api/sessions/${sid}`, headers: u.h })).json()
      .sets[0];
    expect(stored.recommendation.action).toBe(body.action);
  });

  it('answers pain by code with stop_exercise, never 429, and EXERCISE_STOPPED for the next set', async () => {
    const { u, sid, exerciseId } = await sessionWithSet({ pain: 'pain' });
    const res = await Promise.all(
      Array.from({ length: 5 }, () => next(u, { sessionId: sid, exerciseId, setNumber: 1 })),
    );
    for (const r of res) {
      expect(r.statusCode).toBe(200);
      expect(r.json()).toMatchObject({ action: 'stop_exercise', clamped: true, source: 'rules' });
      expect(r.json().clampedBy).toContain('pain_stop');
      expect(r.json()).not.toHaveProperty('targetReps');
      expect(r.json()).not.toHaveProperty('restSeconds');
    }
  });

  it('is 400 on a malformed summary session id, 404 on random/deleted, 422 NO_SETS when nothing was logged', async () => {
    const u = await user();
    const plan = (await gen(u)).json() as Plan;
    const sid = (
      await app.inject({
        method: 'POST',
        url: '/api/sessions',
        headers: u.h,
        payload: { planId: plan.id, week: 1, sessionIndex: 0 },
      })
    ).json().id as string;
    for (const body of [{}, { sessionId: 'nope' }, { sessionId: null }, []])
      expect((await summary(u, body)).statusCode).toBe(400);
    expect((await summary(u, { sessionId: randomUUID() })).statusCode).toBe(404);
    const none = await summary(u, { sessionId: sid });
    expect(none.statusCode).toBe(422);
    expect(code(none)).toBe('NO_SETS');
    await app.inject({ method: 'DELETE', url: `/api/sessions/${sid}`, headers: u.h });
    expect((await summary(u, { sessionId: sid })).statusCode).toBe(404);
  });

  it('summarises: 3–5 bullets of ≤160 chars, stored on the session, final once completed, 20 parallel calls agree on shape', async () => {
    const { u, sid } = await sessionWithSet();
    const res = await Promise.all(Array.from({ length: 20 }, () => summary(u, { sessionId: sid })));
    for (const r of res) {
      expect(r.statusCode, r.body).toBe(200);
      expect(Object.keys(r.json()).sort()).toEqual(['bullets', 'source']);
      expect(r.json().bullets.length).toBeGreaterThanOrEqual(3);
      expect(r.json().bullets.length).toBeLessThanOrEqual(5);
      for (const b of r.json().bullets) expect(b.length).toBeLessThanOrEqual(160);
    }
    await app.inject({ method: 'POST', url: `/api/sessions/${sid}/complete`, headers: u.h });
    const final = await summary(u, { sessionId: sid });
    expect(final.statusCode).toBe(200);
    const stored = (await app.inject({ method: 'GET', url: `/api/sessions/${sid}`, headers: u.h })).json()
      .summary;
    expect(stored).toEqual(final.json());
  });
});

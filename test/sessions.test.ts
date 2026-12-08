// @covers sessions, plans, safety, profile
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXERCISES } from '../shared/exercises/index.js';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

const profile = {
  displayName: 'Ana',
  experience: 'beginner',
  goal: 'general_fitness',
  daysPerWeek: 3,
  sessionMinutes: 30,
};
const answers = {
  heartCondition: false,
  chestPain: false,
  dizziness: false,
  boneJointProblem: false,
  bloodPressureMedication: false,
  otherReason: false,
  pregnant: false,
};

let app: FastifyInstance;

beforeAll(async () => {
  await resetDb();
  app = await makeApp({
    REGISTRATION_MODE: 'open',
    COACH_USER_MINUTE_LIMIT: '100',
    COACH_USER_HOURLY_LIMIT: '100',
  });
});
afterAll(async () => {
  await app.close();
  await closeTestPool();
});

interface PlanBody {
  id: string;
  weeks: { week: number; sessions: { index: number; blocks: unknown[] }[] }[];
}

/** A user with profile, accepted safety (unless told otherwise) and an active plan. */
async function setup(opts: { safety?: boolean; plan?: boolean } = {}) {
  const u = await createUser(app);
  const h = authHeader(u.token);
  await app.inject({ method: 'PUT', url: '/api/me/profile', headers: h, payload: profile });
  if (opts.safety !== false) {
    const s = await app.inject({
      method: 'POST',
      url: '/api/me/safety',
      headers: h,
      payload: { accepted: true, answers, clearanceAcknowledged: false },
    });
    expect(s.statusCode).toBe(200);
  }
  let plan: PlanBody | null = null;
  if (opts.plan !== false) {
    const p = await app.inject({ method: 'POST', url: '/api/coach/plan', headers: h });
    expect(p.statusCode).toBe(201);
    plan = p.json() as PlanBody;
  }
  return { ...u, h, plan: plan as PlanBody };
}

const startSession = (h: Record<string, string>, payload: object) =>
  app.inject({ method: 'POST', url: '/api/sessions', headers: h, payload });

async function newSession(u: { h: Record<string, string>; plan: PlanBody }, week = 1, sessionIndex = 0) {
  const res = await startSession(u.h, { planId: u.plan.id, week, sessionIndex });
  expect(res.statusCode).toBe(201);
  return res.json() as { id: string; blocks: unknown[]; startedAt: string };
}

const squatSet = (over: Record<string, unknown> = {}) => ({
  exerciseId: 'squat',
  setNumber: 1,
  targetReps: 10,
  repsDone: 9,
  repsLeft: null,
  repsRight: null,
  partialReps: 1,
  holdSeconds: 0,
  avgRepMs: 2100,
  topFormIssue: 'shallow_rep',
  reps: [{ durationMs: 2050, minAngle: 92.5, maxAngle: 171.0, rules: ['shallow_rep'] }],
  rpe: 6,
  pain: 'none',
  ...over,
});
const plankSet = (over: Record<string, unknown> = {}) => ({
  exerciseId: 'plank',
  setNumber: 1,
  targetSeconds: 20,
  repsDone: 0,
  repsLeft: null,
  repsRight: null,
  partialReps: 0,
  holdSeconds: 22,
  avgRepMs: 0,
  topFormIssue: null,
  reps: [],
  rpe: 5,
  pain: 'mild_discomfort',
  ...over,
});

const postSet = (h: Record<string, string>, id: string, payload: unknown) =>
  app.inject({ method: 'POST', url: `/api/sessions/${id}/sets`, headers: h, payload: payload as object });
const complete = (h: Record<string, string>, id: string) =>
  app.inject({ method: 'POST', url: `/api/sessions/${id}/complete`, headers: h });
const getSession = (h: Record<string, string>, id: string) =>
  app.inject({ method: 'GET', url: `/api/sessions/${id}`, headers: h });

describe('POST /sessions', () => {
  it('starts a session from the active plan', async () => {
    const u = await setup();
    const res = await startSession(u.h, { planId: u.plan.id, week: 2, sessionIndex: 1 });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(
      ['blocks', 'completedAt', 'id', 'planId', 'sessionIndex', 'startedAt', 'status', 'week'].sort(),
    );
    expect(body).toMatchObject({
      planId: u.plan.id,
      week: 2,
      sessionIndex: 1,
      status: 'in_progress',
      completedAt: null,
    });
    expect(body.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(Number.isNaN(Date.parse(body.startedAt))).toBe(false);
    // Blocks are copied from the plan's week 2, session 1.
    expect(body.blocks).toEqual(u.plan.weeks[1]!.sessions[1]!.blocks);
    expect(body.blocks.length).toBeGreaterThan(0);

    const detail = (await getSession(u.h, body.id)).json();
    expect(detail).toMatchObject({ id: body.id, status: 'in_progress', sets: [], summary: null });
  });

  it('rejects sessions that cannot start', async () => {
    const u = await setup();
    const ok = { planId: u.plan.id, week: 1, sessionIndex: 0 };

    // Auth.
    expect((await startSession({}, ok)).statusCode).toBe(401);

    // Validation.
    for (const bad of [
      { ...ok, week: 5 },
      { ...ok, week: 0 },
      { ...ok, sessionIndex: -1 },
      { ...ok, sessionIndex: 1.5 },
      { ...ok, planId: 'nope' },
      { week: 1, sessionIndex: 0 },
    ]) {
      const r = await startSession(u.h, bad);
      expect(r.statusCode, JSON.stringify(bad)).toBe(400);
      expect(r.json().error.code).toBe('VALIDATION_ERROR');
    }

    // Unknown session index, unknown plan, someone else's plan.
    const idx = await startSession(u.h, { ...ok, sessionIndex: 99 });
    expect(idx.statusCode).toBe(404);
    expect(idx.json().error.code).toBe('NOT_FOUND');
    expect((await startSession(u.h, { ...ok, planId: randomUUID() })).statusCode).toBe(404);
    const other = await setup();
    expect((await startSession(other.h, ok)).statusCode).toBe(404);

    // Safety not accepted.
    const unsafe = await setup({ safety: false });
    const s = await startSession(unsafe.h, { planId: unsafe.plan.id, week: 1, sessionIndex: 0 });
    expect(s.statusCode).toBe(422);
    expect(s.json().error.code).toBe('SAFETY_NOT_ACCEPTED');

    // Replaced plan.
    const old = u.plan.id;
    const fresh = await app.inject({ method: 'POST', url: '/api/coach/plan', headers: u.h });
    expect(fresh.statusCode).toBe(201);
    const stale = await startSession(u.h, { planId: old, week: 1, sessionIndex: 0 });
    expect(stale.statusCode).toBe(422);
    expect(stale.json().error.code).toBe('PLAN_NOT_ACTIVE');
    expect((await startSession(u.h, { planId: fresh.json().id, week: 1, sessionIndex: 0 })).statusCode).toBe(
      201,
    );
  });
});

describe('POST /sessions/:id/sets', () => {
  it('logs a set with vision summary rpe and pain', async () => {
    const u = await setup();
    const s = await newSession(u);
    const body = squatSet();
    const res = await postSet(u.h, s.id, body);
    expect(res.statusCode).toBe(201);
    const log = res.json();
    expect(log).toMatchObject(body);
    expect(log.sessionId).toBe(s.id);
    expect(log.id).toMatch(/^[0-9a-f-]{36}$/);
    expect(log.recommendation).toBeNull();
    expect(Number.isNaN(Date.parse(log.createdAt))).toBe(false);
    expect(log).not.toHaveProperty('targetSeconds');

    // Hold set, lunge sides, unknown fields stripped.
    const hold = await postSet(u.h, s.id, { ...plankSet(), sneaky: 'x' });
    expect(hold.statusCode).toBe(201);
    expect(hold.json()).toMatchObject(plankSet());
    expect(hold.json()).not.toHaveProperty('targetReps');
    expect(hold.json()).not.toHaveProperty('sneaky');
    const lunge = await postSet(
      u.h,
      s.id,
      squatSet({ exerciseId: 'lunge', repsLeft: 4, repsRight: 3, topFormIssue: null, reps: [] }),
    );
    expect(lunge.statusCode).toBe(201);
    expect(lunge.json()).toMatchObject({ repsLeft: 4, repsRight: 3 });

    // GET returns the sets in creation order with the same shape.
    const detail = (await getSession(u.h, s.id)).json();
    expect(detail.sets.map((x: { exerciseId: string }) => x.exerciseId)).toEqual(['squat', 'plank', 'lunge']);
    expect(detail.sets[0]).toEqual(log);
  });

  it('rejects sets that are not in the session blocks with a details path', async () => {
    const u = await setup();
    const s = await newSession(u);
    // Fixed blocks: 2 sets of squat only.
    await testPool().query('UPDATE sessions SET blocks = $2::jsonb WHERE id = $1', [
      s.id,
      JSON.stringify([{ exerciseId: 'squat', sets: 2, targetReps: 10, restSeconds: 60 }]),
    ]);
    const notInBlocks = await postSet(u.h, s.id, plankSet());
    expect(notInBlocks.statusCode).toBe(400);
    expect(notInBlocks.json().error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(notInBlocks.json().error.details)).toContain('exerciseId');
    const tooHigh = await postSet(u.h, s.id, squatSet({ setNumber: 3 }));
    expect(tooHigh.statusCode).toBe(400);
    expect(tooHigh.json().error.code).toBe('VALIDATION_ERROR');
    expect(JSON.stringify(tooHigh.json().error.details)).toContain('setNumber');
    expect((await getSession(u.h, s.id)).json().sets).toEqual([]);
    expect((await postSet(u.h, s.id, squatSet({ setNumber: 2 }))).statusCode).toBe(201);
  });

  it('validates set logs strictly', async () => {
    const u = await setup();
    const s = await newSession(u);
    const cases: Record<string, unknown>[] = [
      squatSet({ rpe: 11 }),
      squatSet({ rpe: 0 }),
      squatSet({ rpe: 5.5 }),
      squatSet({ pain: 'ouch' }),
      squatSet({ setNumber: 6 }),
      squatSet({ setNumber: 0 }),
      squatSet({ targetReps: 21 }),
      squatSet({ targetReps: 2 }),
      squatSet({ repsDone: 201 }),
      squatSet({ repsDone: -1 }),
      squatSet({ partialReps: 201 }),
      squatSet({ repsLeft: 201 }),
      squatSet({ holdSeconds: 601 }),
      squatSet({ avgRepMs: 60001 }),
      squatSet({ exerciseId: 'burpee' }),
      squatSet({ topFormIssue: 'not_a_rule' }),
      squatSet({ topFormIssue: 'hips_sagging' }), // a rule of another exercise
      squatSet({ reps: [{ durationMs: 1, minAngle: 90, maxAngle: 170, rules: ['not_a_rule'] }] }),
      squatSet({ reps: [{ durationMs: 1, minAngle: 90, maxAngle: 400, rules: [] }] }),
      squatSet({
        reps: Array.from({ length: 201 }, () => ({ durationMs: 1, minAngle: 1, maxAngle: 2, rules: [] })),
      }),
      squatSet({ targetSeconds: 30 }), // reps exercise with targetSeconds only (below) or both
      { ...squatSet(), targetReps: undefined, targetSeconds: 30 },
      { ...squatSet(), targetReps: undefined },
      plankSet({ targetReps: 10 }),
      { ...plankSet(), targetSeconds: undefined, targetReps: 10 },
      plankSet({ targetSeconds: 91 }),
      plankSet({ targetSeconds: 9 }),
      { ...squatSet(), exerciseId: undefined },
      { ...squatSet(), pain: undefined },
      { ...squatSet(), rpe: undefined },
    ];
    for (const c of cases) {
      const r = await postSet(u.h, s.id, c);
      expect(r.statusCode, JSON.stringify(c).slice(0, 200)).toBe(400);
      expect(r.json().error.code).toBe('VALIDATION_ERROR');
    }
    // Nothing was stored.
    expect(((await getSession(u.h, s.id)).json() as { sets: unknown[] }).sets).toEqual([]);

    // Bounds that are allowed. The session's blocks must cover them (squat 5 sets, push-up), so fix the blocks.
    await testPool().query('UPDATE sessions SET blocks = $2::jsonb WHERE id = $1', [
      s.id,
      JSON.stringify([
        { exerciseId: 'squat', sets: 5, targetReps: 10, restSeconds: 60 },
        { exerciseId: 'pushup', sets: 1, targetReps: 10, restSeconds: 60 },
      ]),
    ]);
    expect(
      (await postSet(u.h, s.id, squatSet({ setNumber: 5, targetReps: 20, repsDone: 200 }))).statusCode,
    ).toBe(201);
    // Every rule id of the catalogue is accepted for its own exercise.
    const pushup = EXERCISES.find((e) => e.id === 'pushup')!;
    const ids = pushup.rules.map((r) => r.id);
    const ok = await postSet(
      u.h,
      s.id,
      squatSet({
        exerciseId: 'pushup',
        topFormIssue: ids[0],
        reps: [{ durationMs: 1, minAngle: 0, maxAngle: 360, rules: ids }],
      }),
    );
    expect(ok.statusCode, ok.body).toBe(201);

    // Auth.
    expect((await postSet({}, s.id, squatSet())).statusCode).toBe(401);
  });

  it('rejects oversized set logs', async () => {
    const u = await setup();
    const s = await newSession(u);
    const res = await postSet(u.h, s.id, squatSet({ pad: 'x'.repeat(60 * 1024) }));
    expect(res.statusCode).toBe(413);
    expect(res.json().error.code).toBe('PAYLOAD_TOO_LARGE');
  });

  it('stores a set once', async () => {
    const u = await setup();
    const s = await newSession(u);
    const first = await postSet(u.h, s.id, squatSet());
    expect(first.statusCode).toBe(201);
    const again = await postSet(u.h, s.id, squatSet({ repsDone: 3, rpe: 9 }));
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe('SET_EXISTS');

    // Ten at once for another set: exactly one wins.
    const results = await Promise.all(
      Array.from({ length: 10 }, () => postSet(u.h, s.id, squatSet({ setNumber: 2 }))),
    );
    expect(results.filter((r) => r.statusCode === 201)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 409)).toHaveLength(9);
    for (const r of results.filter((x) => x.statusCode === 409))
      expect(r.json().error.code).toBe('SET_EXISTS');

    // The first write is the one kept, and each (exercise, setNumber) is its own slot.
    const sets = ((await getSession(u.h, s.id)).json() as { sets: { setNumber: number; repsDone: number }[] })
      .sets;
    expect(sets.map((x) => x.setNumber)).toEqual([1, 2]);
    expect(sets[0]!.repsDone).toBe(9);
    expect((await postSet(u.h, s.id, plankSet())).statusCode).toBe(201);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM set_logs WHERE session_id = $1', [
      s.id,
    ]);
    expect(rows[0].n).toBe(3);
  });
});

describe('POST /sessions/:id/complete', () => {
  it('completes idempotently and locks sets', async () => {
    const u = await setup();
    const s = await newSession(u);
    expect((await postSet(u.h, s.id, squatSet())).statusCode).toBe(201);

    const first = await complete(u.h, s.id);
    expect(first.statusCode).toBe(200);
    const body = first.json();
    expect(body).toMatchObject({ id: s.id, status: 'completed' });
    expect(Number.isNaN(Date.parse(body.completedAt))).toBe(false);

    await new Promise((r) => setTimeout(r, 20));
    const second = await complete(u.h, s.id);
    expect(second.statusCode).toBe(200);
    expect(second.json()).toEqual(body);

    // Concurrent completes agree too.
    const s2 = await newSession(u, 1, 1);
    const many = await Promise.all(Array.from({ length: 8 }, () => complete(u.h, s2.id)));
    expect(many.every((r) => r.statusCode === 200)).toBe(true);
    expect(new Set(many.map((r) => r.json().completedAt)).size).toBe(1);

    const late = await postSet(u.h, s.id, squatSet({ setNumber: 2 }));
    expect(late.statusCode).toBe(422);
    expect(late.json().error.code).toBe('SESSION_COMPLETED');
    // A retry of a set saved before completion is 409 SET_EXISTS, so the client counts it saved (D-17, EC-9).
    // (Earlier versions of this test expected 422 here, which contradicted D-17.)
    const retry = await postSet(u.h, s.id, squatSet());
    expect(retry.statusCode).toBe(409);
    expect(retry.json().error.code).toBe('SET_EXISTS');
    expect((await complete({}, s.id)).statusCode).toBe(401);
  });
});

describe('GET /sessions', () => {
  it('paginates sessions newest first', async () => {
    const u = await setup();
    const real = await newSession(u);
    expect((await postSet(u.h, real.id, squatSet({ repsDone: 8 }))).statusCode).toBe(201);
    expect((await postSet(u.h, real.id, plankSet({ holdSeconds: 25 }))).statusCode).toBe(201);
    // 24 more, one minute apart, all older than `real`.
    await testPool().query(
      `INSERT INTO sessions (user_id, plan_id, week, session_index, status, blocks, started_at)
       SELECT $1, $2, 1, 0, 'in_progress', '[]'::jsonb, now() - (g || ' minutes')::interval - interval '1 hour'
       FROM generate_series(1, 24) g`,
      [u.user.id, u.plan.id],
    );
    const page = async (q: string) => app.inject({ method: 'GET', url: `/api/sessions${q}`, headers: u.h });

    const p1 = await page('?limit=20&offset=0');
    expect(p1.statusCode).toBe(200);
    const b1 = p1.json();
    expect(b1).toMatchObject({ total: 25, limit: 20, offset: 0 });
    expect(b1.items).toHaveLength(20);
    expect(b1.items[0]).toEqual({
      id: real.id,
      week: 1,
      sessionIndex: 0,
      status: 'in_progress',
      startedAt: real.startedAt,
      completedAt: null,
      exerciseIds: expect.arrayContaining(['squat', 'plank']) as string[],
      setCount: 2,
      totalReps: 8,
      totalHoldSeconds: 25,
    });

    const p2 = (await page('?limit=20&offset=20')).json();
    expect(p2).toMatchObject({ total: 25, limit: 20, offset: 20 });
    expect(p2.items).toHaveLength(5);
    const times = [...b1.items, ...p2.items].map((i: { startedAt: string }) => Date.parse(i.startedAt));
    expect(times).toEqual([...times].sort((a, b) => b - a));
    expect(new Set([...b1.items, ...p2.items].map((i: { id: string }) => i.id)).size).toBe(25);
    expect(p2.items[0]).toMatchObject({ setCount: 0, totalReps: 0, totalHoldSeconds: 0 });

    // Defaults, bounds, auth, and other users see nothing of mine.
    expect((await page('')).json()).toMatchObject({ limit: 20, offset: 0, total: 25 });
    expect((await page('?limit=100')).statusCode).toBe(200);
    for (const q of ['?limit=101', '?limit=0', '?offset=-1', '?limit=abc']) {
      const r = await page(q);
      expect(r.statusCode, q).toBe(400);
      expect(r.json().error.code).toBe('VALIDATION_ERROR');
    }
    expect((await app.inject({ method: 'GET', url: '/api/sessions' })).statusCode).toBe(401);
    const other = await setup({ plan: false });
    const mine = await app.inject({ method: 'GET', url: '/api/sessions', headers: other.h });
    expect(mine.json()).toEqual({ items: [], total: 0, limit: 20, offset: 0 });
  });
});

describe('session ownership and deletion', () => {
  it('hides other users sessions', async () => {
    const owner = await setup();
    const s = await newSession(owner);
    const intruder = await setup();
    const calls: [string, string, unknown?][] = [
      ['GET', `/api/sessions/${s.id}`],
      ['POST', `/api/sessions/${s.id}/sets`, squatSet()],
      ['POST', `/api/sessions/${s.id}/complete`],
      ['DELETE', `/api/sessions/${s.id}`],
    ];
    for (const [method, url, payload] of calls) {
      const r = await app.inject({
        method: method as 'GET',
        url,
        headers: intruder.h,
        ...(payload ? { payload: payload as object } : {}),
      });
      expect(r.statusCode, `${method} ${url}`).toBe(404);
      expect(r.json().error.code).toBe('NOT_FOUND');
      // Random unknown id: same answer. Malformed id: 400. No token: 401.
      const rnd = url.replace(s.id, randomUUID());
      const unknown = await app.inject({
        method: method as 'GET',
        url: rnd,
        headers: owner.h,
        ...(payload ? { payload: payload as object } : {}),
      });
      expect(unknown.statusCode).toBe(404);
      const bad = await app.inject({
        method: method as 'GET',
        url: url.replace(s.id, 'not-a-uuid'),
        headers: owner.h,
        ...(payload ? { payload: payload as object } : {}),
      });
      expect(bad.statusCode).toBe(400);
      expect(bad.json().error.code).toBe('VALIDATION_ERROR');
      const anon = await app.inject({
        method: method as 'GET',
        url,
        ...(payload ? { payload: payload as object } : {}),
      });
      expect(anon.statusCode).toBe(401);
    }
    // Untouched for the owner; the intruder's list is empty.
    const detail = (await getSession(owner.h, s.id)).json();
    expect(detail).toMatchObject({ status: 'in_progress', sets: [] });
    const list = await app.inject({ method: 'GET', url: '/api/sessions', headers: intruder.h });
    expect(list.json().total).toBe(0);
  });

  it('deletes a session with its sets', async () => {
    const u = await setup();
    const s = await newSession(u);
    const keep = await newSession(u, 1, 1);
    await postSet(u.h, s.id, squatSet());
    await postSet(u.h, s.id, plankSet());
    await postSet(u.h, keep.id, squatSet());
    const del = await app.inject({ method: 'DELETE', url: `/api/sessions/${s.id}`, headers: u.h });
    expect(del.statusCode).toBe(204);
    expect(del.body).toBe('');
    expect((await getSession(u.h, s.id)).statusCode).toBe(404);
    const gone = await testPool().query('SELECT count(*)::int AS n FROM set_logs WHERE session_id = $1', [
      s.id,
    ]);
    expect(gone.rows[0].n).toBe(0);
    const kept = await testPool().query('SELECT count(*)::int AS n FROM set_logs WHERE session_id = $1', [
      keep.id,
    ]);
    expect(kept.rows[0].n).toBe(1);
    expect(
      (await app.inject({ method: 'DELETE', url: `/api/sessions/${s.id}`, headers: u.h })).statusCode,
    ).toBe(404);
    // An in-progress session and a completed one can both be deleted.
    await complete(u.h, keep.id);
    expect(
      (await app.inject({ method: 'DELETE', url: `/api/sessions/${keep.id}`, headers: u.h })).statusCode,
    ).toBe(204);
  });

  it('keeps sessions of a replaced plan usable', async () => {
    const u = await setup();
    const s = await newSession(u);
    const replaced = await app.inject({ method: 'POST', url: '/api/coach/plan', headers: u.h });
    expect(replaced.statusCode).toBe(201);
    expect(replaced.json().id).not.toBe(u.plan.id);

    const detail = await getSession(u.h, s.id);
    expect(detail.statusCode).toBe(200);
    expect(detail.json()).toMatchObject({ id: s.id, planId: u.plan.id, status: 'in_progress' });
    expect((await postSet(u.h, s.id, squatSet())).statusCode).toBe(201);
    const done = await complete(u.h, s.id);
    expect(done.statusCode).toBe(200);
    expect(done.json().status).toBe('completed');
    const list = await app.inject({ method: 'GET', url: '/api/sessions', headers: u.h });
    expect(list.json().total).toBe(1);
  });
});

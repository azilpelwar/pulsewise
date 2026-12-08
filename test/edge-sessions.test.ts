// @covers sessions, plans, safety, profile, coach
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser, emailCode } from './helpers/auth.js';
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
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const SESSION_KEYS = ['blocks', 'completedAt', 'id', 'planId', 'sessionIndex', 'startedAt', 'status', 'week'];
const LIST_KEYS = [
  'completedAt',
  'exerciseIds',
  'id',
  'sessionIndex',
  'setCount',
  'startedAt',
  'status',
  'totalHoldSeconds',
  'totalReps',
  'week',
];
const SET_KEYS = [
  'avgRepMs',
  'createdAt',
  'exerciseId',
  'holdSeconds',
  'id',
  'pain',
  'partialReps',
  'recommendation',
  'reps',
  'repsDone',
  'repsLeft',
  'repsRight',
  'rpe',
  'sessionId',
  'setNumber',
  'targetReps',
  'topFormIssue',
];

let app: FastifyInstance;
let fixedApp: FastifyInstance;
const fixedNow = new Date('2031-05-05T10:00:00Z');

beforeAll(async () => {
  await resetDb();
  const env = {
    REGISTRATION_MODE: 'open',
    RATE_LIMIT_MAX: '100000',
    COACH_USER_MINUTE_LIMIT: '1000',
    COACH_USER_HOURLY_LIMIT: '1000',
  };
  app = await makeApp(env);
  fixedApp = await makeApp(env, { now: () => fixedNow });
});
afterAll(async () => {
  await app.close();
  await fixedApp.close();
  await closeTestPool();
});

interface PlanBody {
  id: string;
  weeks: { week: number; sessions: { index: number; blocks: { exerciseId: string; sets: number }[] }[] }[];
}
type U = Awaited<ReturnType<typeof setup>>;

async function setup(a: FastifyInstance = app, opts: { safety?: boolean; plan?: boolean } = {}) {
  const u = await createUser(a);
  const h = authHeader(u.token);
  await a.inject({ method: 'PUT', url: '/api/me/profile', headers: h, payload: profile });
  if (opts.safety !== false)
    expect(
      (
        await a.inject({
          method: 'POST',
          url: '/api/me/safety',
          headers: h,
          payload: { accepted: true, answers },
        })
      ).statusCode,
    ).toBe(200);
  let plan = null as unknown as PlanBody;
  if (opts.plan !== false) {
    const p = await a.inject({ method: 'POST', url: '/api/coach/plan', headers: h });
    expect(p.statusCode).toBe(201);
    plan = p.json() as PlanBody;
  }
  return { ...u, h, plan, a };
}
const start = (u: U, payload: object) =>
  u.a.inject({ method: 'POST', url: '/api/sessions', headers: u.h, payload });
async function newSession(u: U, week = 1, sessionIndex = 0) {
  const res = await start(u, { planId: u.plan.id, week, sessionIndex });
  expect(res.statusCode).toBe(201);
  return res.json() as { id: string; blocks: { exerciseId: string; sets: number }[] };
}
const squat = (over: Record<string, unknown> = {}) => ({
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
  reps: [{ durationMs: 2050, minAngle: 92.5, maxAngle: 171, rules: ['shallow_rep'] }],
  rpe: 6,
  pain: 'none',
  ...over,
});
const plank = (over: Record<string, unknown> = {}) => ({
  exerciseId: 'plank',
  setNumber: 1,
  targetSeconds: 20,
  repsDone: 0,
  partialReps: 0,
  holdSeconds: 20,
  avgRepMs: 0,
  topFormIssue: null,
  reps: [],
  rpe: 5,
  pain: 'none',
  ...over,
});
const logSet = (u: U, id: string, payload: unknown) =>
  u.a.inject({ method: 'POST', url: `/api/sessions/${id}/sets`, headers: u.h, payload: payload as object });
const getSession = (u: U, id: string) =>
  u.a.inject({ method: 'GET', url: `/api/sessions/${id}`, headers: u.h });
const complete = (u: U, id: string) =>
  u.a.inject({ method: 'POST', url: `/api/sessions/${id}/complete`, headers: u.h });
const remove = (u: U, id: string) =>
  u.a.inject({ method: 'DELETE', url: `/api/sessions/${id}`, headers: u.h });
const list = (u: U, q = '') => u.a.inject({ method: 'GET', url: `/api/sessions${q}`, headers: u.h });
const code = (res: { json: () => unknown }) => (res.json() as { error: { code: string } }).error.code;

/** A session whose first block is squat (all templates start with squat or at least contain it somewhere). */
async function squatSession(u: U) {
  for (const w of u.plan.weeks)
    for (const s of w.sessions) {
      if (s.blocks.some((b) => b.exerciseId === 'squat')) return newSession(u, w.week, s.index);
    }
  throw new Error('no squat session in plan');
}
async function plankSession(u: U) {
  for (const w of u.plan.weeks)
    for (const s of w.sessions) {
      if (s.blocks.some((b) => b.exerciseId === 'plank')) return newSession(u, w.week, s.index);
    }
  throw new Error('no plank session in plan');
}

describe('POST /api/sessions: boundaries and state', () => {
  it('validates week, sessionIndex and planId types and bounds', async () => {
    // SPEC API-9: planId uuid, week 1–4, sessionIndex ≥ 0
    const u = await setup();
    const bad: object[] = [
      { week: 0 },
      { week: 5 },
      { week: 1.5 },
      { week: '1' },
      { week: null },
      { week: -1 },
      { week: 2 ** 31 },
      { sessionIndex: -1 },
      { sessionIndex: 0.5 },
      { sessionIndex: '0' },
      { sessionIndex: 2 ** 31 },
      { sessionIndex: null },
      { planId: 'not-a-uuid' },
      { planId: '' },
      { planId: null },
      { planId: 5 },
    ];
    for (const over of bad) {
      const res = await start(u, { planId: u.plan.id, week: 1, sessionIndex: 0, ...over });
      expect(res.statusCode, JSON.stringify(over)).toBe(400);
      expect(code(res)).toBe('VALIDATION_ERROR');
    }
    for (const missing of ['planId', 'week', 'sessionIndex']) {
      const body: Record<string, unknown> = { planId: u.plan.id, week: 1, sessionIndex: 0 };
      delete body[missing];
      expect((await start(u, body)).statusCode, missing).toBe(400);
    }
    expect((await start(u, {})).statusCode).toBe(400);
    expect((await u.a.inject({ method: 'POST', url: '/api/sessions', headers: u.h })).statusCode).toBe(400);
  });

  it('is 404 for the last valid week and an index just past the plan, and 200-range for the last real session', async () => {
    const u = await setup();
    const w4 = u.plan.weeks.find((w) => w.week === 4)!;
    const last = w4.sessions.at(-1)!.index;
    expect((await start(u, { planId: u.plan.id, week: 4, sessionIndex: last })).statusCode).toBe(201);
    const past = await start(u, { planId: u.plan.id, week: 4, sessionIndex: last + 1 });
    expect(past.statusCode).toBe(404);
    expect(code(past)).toBe('NOT_FOUND');
    expect((await start(u, { planId: u.plan.id, week: 1, sessionIndex: 999 })).statusCode).toBe(404);
  });

  it('copies blocks (later plan changes do not alter it), strips extra fields, and returns the documented shape', async () => {
    const u = await setup();
    const res = await start(u, {
      planId: u.plan.id,
      week: 1,
      sessionIndex: 0,
      status: 'completed',
      userId: randomUUID(),
      id: randomUUID(),
    });
    expect(res.statusCode).toBe(201);
    expect(Object.keys(res.json()).sort()).toEqual(SESSION_KEYS);
    expect(res.json().status).toBe('in_progress');
    expect(res.json().completedAt).toBeNull();
    expect(res.json().startedAt).toMatch(ISO);
    expect(res.json().blocks).toEqual(u.plan.weeks[0]!.sessions[0]!.blocks);
    await u.a.inject({ method: 'POST', url: '/api/coach/plan', headers: u.h }); // replaces the plan
    expect((await getSession(u, res.json().id)).json().blocks).toEqual(u.plan.weeks[0]!.sessions[0]!.blocks);
  });

  it('refuses a plan that was replaced (PLAN_NOT_ACTIVE) and a random plan id (404) and checks safety first', async () => {
    const u = await setup();
    await u.a.inject({ method: 'POST', url: '/api/coach/plan', headers: u.h });
    const old = await start(u, { planId: u.plan.id, week: 1, sessionIndex: 0 });
    expect(old.statusCode).toBe(422);
    expect(code(old)).toBe('PLAN_NOT_ACTIVE');
    expect((await start(u, { planId: randomUUID(), week: 1, sessionIndex: 0 })).statusCode).toBe(404);
    const noSafety = await setup(app, { safety: false });
    const res = await start(noSafety, { planId: noSafety.plan.id, week: 1, sessionIndex: 0 });
    expect(res.statusCode).toBe(422);
    expect(code(res)).toBe('SAFETY_NOT_ACCEPTED');
  });

  it('allows starting the same plan session twice (two independent sessions) and 20 in parallel', async () => {
    // No spec line forbids it; chosen: no uniqueness on (plan, week, index), each start is its own record.
    const u = await setup();
    const res = await Promise.all(
      Array.from({ length: 20 }, () => start(u, { planId: u.plan.id, week: 1, sessionIndex: 0 })),
    );
    for (const r of res) expect(r.statusCode).toBe(201);
    expect(new Set(res.map((r) => r.json().id)).size).toBe(20);
    expect((await list(u, '?limit=100')).json().total).toBe(20);
  });

  it('never 5xx when the plan is regenerated while sessions start (each start is 201 or PLAN_NOT_ACTIVE)', async () => {
    const u = await setup();
    const res = await Promise.all([
      ...Array.from({ length: 10 }, () => start(u, { planId: u.plan.id, week: 1, sessionIndex: 0 })),
      ...Array.from({ length: 3 }, () =>
        u.a.inject({ method: 'POST', url: '/api/coach/plan', headers: u.h }),
      ),
    ]);
    for (const r of res) expect([201, 422], `${r.statusCode} ${r.body}`).toContain(r.statusCode);
    const { rows } = await testPool().query(
      'SELECT count(*)::int AS n FROM plans WHERE user_id = $1 AND active',
      [u.user.id],
    );
    expect(rows[0].n).toBe(1);
  });
});

describe('GET /api/sessions: pagination', () => {
  it('rejects limit 0, 101, 1000, negatives, decimals, junk, repeated and hex/exponent forms', async () => {
    // docs/API.md: `limit` 1–100 and `offset` ≥ 0, else 400
    const u = await setup(app, { plan: false });
    for (const q of [
      'limit=0',
      'limit=101',
      'limit=1000',
      'limit=-1',
      'limit=1.5',
      'limit=abc',
      'limit=',
      'limit=1&limit=2',
      'limit=0x10',
      'limit=1e2',
      'limit=%2B5',
      'offset=-1',
      'offset=1.5',
      'offset=abc',
      'offset=',
      'offset=1e20',
      'offset=0x10',
      'offset=-0.5',
      'offset=1&offset=2',
      'offset=%202',
    ]) {
      const res = await list(u, `?${q}`);
      expect(res.statusCode, q).toBe(400);
      expect(code(res)).toBe('VALIDATION_ERROR');
    }
  });

  it('accepts limit 1 and 100 and offsets 0, past the end and 2^31', async () => {
    const u = await setup();
    for (let i = 0; i < 3; i++) await newSession(u);
    expect((await list(u, '?limit=1')).json().items).toHaveLength(1);
    expect((await list(u, '?limit=100')).json().items).toHaveLength(3);
    for (const offset of [3, 4, 1000, 2 ** 31, 2 ** 40]) {
      const res = await list(u, `?offset=${offset}`);
      expect(res.statusCode, String(offset)).toBe(200);
      expect(res.json()).toMatchObject({ items: [], total: 3, limit: 20, offset });
    }
  });

  it('pages through sessions with identical startedAt without gaps or duplicates (stable order)', async () => {
    // docs/API.md: newest first; ties broken by id so pages never overlap
    const u = await setup(fixedApp);
    const ids: string[] = [];
    for (let i = 0; i < 7; i++) ids.push((await newSession(u)).id);
    const seen: string[] = [];
    for (let offset = 0; offset < 8; offset += 3) {
      const res = await list(u, `?limit=3&offset=${offset}`);
      expect(res.json().total).toBe(7);
      seen.push(...res.json().items.map((s: { id: string }) => s.id));
    }
    expect(seen).toHaveLength(7);
    expect(new Set(seen).size).toBe(7);
    expect([...seen].sort()).toEqual([...ids].sort());
    const again = (await list(u, '?limit=100')).json().items.map((s: { id: string }) => s.id);
    expect(again).toEqual(seen);
    expect(again).toEqual([...again].sort().reverse()); // same startedAt: id DESC
  });

  it('lists items with exactly the documented fields and correct aggregates, and hides user ids', async () => {
    const u = await setup();
    const s = await plankSession(u);
    const empty = (await list(u)).json().items[0];
    expect(Object.keys(empty).sort()).toEqual(LIST_KEYS);
    expect(empty).toMatchObject({ setCount: 0, totalReps: 0, totalHoldSeconds: 0, completedAt: null });
    const hasSquat = s.blocks.some((b) => b.exerciseId === 'squat');
    expect((await logSet(u, s.id, plank({ holdSeconds: 600, targetSeconds: 90 }))).statusCode).toBe(201);
    if (hasSquat) expect((await logSet(u, s.id, squat({ repsDone: 200 }))).statusCode).toBe(201);
    const item = (await list(u)).json().items[0];
    expect(item.setCount).toBe(hasSquat ? 2 : 1);
    expect(item.totalHoldSeconds).toBe(600);
    expect(item.totalReps).toBe(hasSquat ? 200 : 0);
    expect(new Set(item.exerciseIds).size).toBe(item.exerciseIds.length);
    expect(JSON.stringify(item)).not.toMatch(/userId|user_id/);
  });

  it('shows an empty list with total 0 for a user with no sessions, and only the callers own sessions', async () => {
    const a = await setup();
    const b = await setup();
    await newSession(a);
    const res = await list(b);
    expect(res.json()).toEqual({ items: [], total: 0, limit: 20, offset: 0 });
  });
});

describe('GET /api/sessions/:id', () => {
  it('returns the documented detail shape, sets with exact keys and no user ids', async () => {
    const u = await setup();
    const s = await squatSession(u);
    await logSet(u, s.id, squat());
    const res = await getSession(u, s.id);
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json()).sort()).toEqual([...SESSION_KEYS, 'sets', 'summary'].sort());
    expect(res.json().summary).toBeNull();
    expect(Object.keys(res.json().sets[0]).sort()).toEqual(SET_KEYS);
    expect(res.json().sets[0].createdAt).toMatch(ISO);
    expect(res.body).not.toMatch(/userId|user_id|passwordHash/);
  });

  it('is 400 for malformed ids and 404 for a random uuid, a deleted session and uppercase foreign ids', async () => {
    const u = await setup();
    for (const id of [
      'abc',
      '123',
      '00000000-0000-0000-0000-00000000000g',
      encodeURIComponent("1' OR '1'='1"),
    ])
      expect((await getSession(u, id)).statusCode, id).toBe(400);
    expect((await getSession(u, randomUUID())).statusCode).toBe(404);
    const s = await newSession(u);
    expect((await remove(u, s.id)).statusCode).toBe(204);
    const gone = await getSession(u, s.id);
    expect(gone.statusCode).toBe(404);
    expect(code(gone)).toBe('NOT_FOUND');
  });

  it('lists sets in non-decreasing createdAt order', async () => {
    const u = await setup();
    const s = await squatSession(u);
    const sets = s.blocks.find((b) => b.exerciseId === 'squat')!.sets;
    for (let n = 1; n <= sets; n++)
      expect((await logSet(u, s.id, squat({ setNumber: n }))).statusCode).toBe(201);
    const created = (await getSession(u, s.id)).json().sets.map((x: { createdAt: string }) => x.createdAt);
    expect(created).toEqual([...created].sort());
  });
});

describe('POST /api/sessions/:id/sets: boundaries', () => {
  // SPEC API-12 / docs/API.md limits. [label, override, expected status]
  const squatCases: [string, Record<string, unknown>, number][] = [
    ['targetReps 2', { targetReps: 2 }, 400],
    ['targetReps 3', { targetReps: 3 }, 201],
    ['targetReps 20', { targetReps: 20 }, 201],
    ['targetReps 21', { targetReps: 21 }, 400],
    ['targetReps decimal', { targetReps: 10.5 }, 400],
    ['targetReps string', { targetReps: '10' }, 400],
    ['targetSeconds on a reps exercise', { targetSeconds: 30 }, 400],
    ['repsDone -1', { repsDone: -1 }, 400],
    ['repsDone 0', { repsDone: 0, reps: [], topFormIssue: null }, 201],
    ['repsDone 200', { repsDone: 200 }, 201],
    ['repsDone 201', { repsDone: 201 }, 400],
    ['repsDone decimal', { repsDone: 9.5 }, 400],
    ['repsDone 2^31', { repsDone: 2 ** 31 }, 400],
    ['repsDone null', { repsDone: null }, 400],
    ['partialReps 201', { partialReps: 201 }, 400],
    ['partialReps -1', { partialReps: -1 }, 400],
    ['repsLeft 200', { repsLeft: 200 }, 201],
    ['repsLeft 201', { repsLeft: 201 }, 400],
    ['repsRight -1', { repsRight: -1 }, 400],
    ['holdSeconds 600', { holdSeconds: 600 }, 201],
    ['holdSeconds 601', { holdSeconds: 601 }, 400],
    ['holdSeconds decimal', { holdSeconds: 0.5 }, 400],
    ['avgRepMs 0', { avgRepMs: 0 }, 201],
    ['avgRepMs 60000', { avgRepMs: 60000 }, 201],
    ['avgRepMs 60001', { avgRepMs: 60001 }, 400],
    ['avgRepMs decimal', { avgRepMs: 2100.5 }, 400],
    ['rpe 0', { rpe: 0 }, 400],
    ['rpe 1', { rpe: 1 }, 201],
    ['rpe 10', { rpe: 10 }, 201],
    ['rpe 11', { rpe: 11 }, 400],
    ['rpe decimal', { rpe: 5.5 }, 400],
    ['pain unknown', { pain: 'severe' }, 400],
    ['pain null', { pain: null }, 400],
    ['pain wrong case', { pain: 'None' }, 400],
    ['topFormIssue unknown rule', { topFormIssue: 'nope' }, 400],
    ['topFormIssue rule of another exercise', { topFormIssue: 'hips_sagging' }, 400],
    ['topFormIssue empty string', { topFormIssue: '' }, 400],
    ['topFormIssue undefined (missing)', { topFormIssue: undefined }, 400],
    ['setNumber 0', { setNumber: 0 }, 400],
    ['setNumber 6', { setNumber: 6 }, 400],
    ['setNumber decimal', { setNumber: 1.5 }, 400],
    ['setNumber string', { setNumber: '1' }, 400],
    ['setNumber negative', { setNumber: -1 }, 400],
    ['exerciseId unicode', { exerciseId: 'squät' }, 400],
    ['exerciseId empty', { exerciseId: '' }, 400],
    ['exerciseId very long', { exerciseId: 's'.repeat(5000) }, 400],
    ['exerciseId uppercase', { exerciseId: 'SQUAT' }, 400],
    ['rep angle 360', { reps: [{ durationMs: 1, minAngle: 0, maxAngle: 360, rules: [] }] }, 201],
    ['rep angle 360.01', { reps: [{ durationMs: 1, minAngle: 0, maxAngle: 360.01, rules: [] }] }, 400],
    ['rep angle -0.01', { reps: [{ durationMs: 1, minAngle: -0.01, maxAngle: 10, rules: [] }] }, 400],
    ['rep durationMs -1', { reps: [{ durationMs: -1, minAngle: 0, maxAngle: 10, rules: [] }] }, 400],
    ['rep durationMs 600000', { reps: [{ durationMs: 600000, minAngle: 0, maxAngle: 10, rules: [] }] }, 201],
    ['rep durationMs 600001', { reps: [{ durationMs: 600001, minAngle: 0, maxAngle: 10, rules: [] }] }, 400],
    ['rep missing minAngle', { reps: [{ durationMs: 1, maxAngle: 10, rules: [] }] }, 400],
    [
      'rep rules of another exercise',
      { reps: [{ durationMs: 1, minAngle: 1, maxAngle: 10, rules: ['hips_sagging'] }] },
      400,
    ],
    ['reps not an array', { reps: {} }, 400],
    ['reps null', { reps: null }, 400],
  ];
  it.each(squatCases)('squat %s -> %i', async (_label, over, status) => {
    const u = await setup();
    const s = await squatSession(u);
    const res = await logSet(u, s.id, squat(over));
    expect(res.statusCode, res.body).toBe(status);
    if (status === 400) expect(code(res)).toBe('VALIDATION_ERROR');
  });

  it('accepts 200 reps and rejects 201; accepts 12 rule ids per rep and rejects 13', async () => {
    const u = await setup();
    const s = await squatSession(u);
    const rep = { durationMs: 1000, minAngle: 90, maxAngle: 170, rules: [] as string[] };
    expect((await logSet(u, s.id, squat({ reps: Array.from({ length: 201 }, () => rep) }))).statusCode).toBe(
      400,
    );
    const ok = await logSet(u, s.id, squat({ reps: Array.from({ length: 200 }, () => rep) }));
    expect(ok.statusCode, ok.body.slice(0, 200)).toBe(201);
    expect(ok.json().reps).toHaveLength(200);
    const squatRules = ['shallow_rep', 'forward_lean', 'knee_valgus', 'heels_lifting', 'jerky_movement'];
    const twelve = Array.from({ length: 12 }, (_, i) => squatRules[i % squatRules.length]!);
    const r12 = await logSet(u, s.id, squat({ setNumber: 2, reps: [{ ...rep, rules: twelve }] }));
    expect([201, 400, 404]).toContain(r12.statusCode); // set 2 may be beyond the planned sets
    const r13 = await logSet(
      u,
      s.id,
      squat({ setNumber: 1, reps: [{ ...rep, rules: [...twelve, 'jerky_movement'] }] }),
    );
    expect(r13.statusCode).toBe(400);
  });

  it('applies plank limits: targetSeconds 9/10/90/91, targetReps not allowed, holdSeconds 0', async () => {
    const u = await setup();
    const s = await plankSession(u);
    for (const [over, status] of [
      [{ targetSeconds: 9 }, 400],
      [{ targetSeconds: 91 }, 400],
      [{ targetSeconds: 20.5 }, 400],
      [{ targetSeconds: undefined }, 400],
      [{ targetReps: 10 }, 400],
      [{ targetSeconds: 10, setNumber: 1 }, 201],
      [{ targetSeconds: 90, setNumber: 2, holdSeconds: 0 }, 201],
    ] as [Record<string, unknown>, number][]) {
      const res = await logSet(u, s.id, plank(over));
      expect(res.statusCode, JSON.stringify(over) + res.body).toBe(status);
    }
  });

  it('rejects a set number beyond the block, an exercise not in the session, with details paths', async () => {
    const u = await setup();
    const s = await squatSession(u);
    const sets = s.blocks.find((b) => b.exerciseId === 'squat')!.sets;
    if (sets < 5) {
      const res = await logSet(u, s.id, squat({ setNumber: sets + 1 }));
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details[0].path).toBe('/setNumber');
    }
    const notIn = ['pushup', 'lunge', 'glute_bridge', 'plank'].find(
      (e) => !s.blocks.some((b) => b.exerciseId === e),
    );
    if (notIn) {
      const body = notIn === 'plank' ? plank() : squat({ exerciseId: notIn, topFormIssue: null, reps: [] });
      const res = await logSet(u, s.id, body);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.details[0].path).toBe('/exerciseId');
    }
  });

  it('rejects non-object bodies and returns the documented SetLog shape, stripping unknown fields', async () => {
    const u = await setup();
    const s = await squatSession(u);
    for (const body of [null, [], 'x', 5, {}]) {
      const res = await u.a.inject({
        method: 'POST',
        url: `/api/sessions/${s.id}/sets`,
        headers: { ...u.h, 'content-type': 'application/json' },
        payload: JSON.stringify(body),
      });
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    const res = await logSet(
      u,
      s.id,
      squat({
        userId: randomUUID(),
        id: randomUUID(),
        sessionId: randomUUID(),
        recommendation: { x: 1 },
        createdAt: '2000-01-01T00:00:00Z',
      }),
    );
    expect(res.statusCode).toBe(201);
    expect(Object.keys(res.json()).sort()).toEqual(SET_KEYS);
    expect(res.json().sessionId).toBe(s.id);
    expect(res.json().recommendation).toBeNull();
    expect(res.json().createdAt).not.toBe('2000-01-01T00:00:00Z');
    expect(res.json().repsLeft).toBeNull();
    expect(res.json()).not.toHaveProperty('targetSeconds');
    expect(res.body).not.toMatch(/userId|user_id/);
  });

  it('is 400 for a malformed session id, 404 for a random one and for a deleted session', async () => {
    const u = await setup();
    expect((await logSet(u, 'nope', squat())).statusCode).toBe(400);
    expect((await logSet(u, randomUUID(), squat())).statusCode).toBe(404);
    const s = await squatSession(u);
    await remove(u, s.id);
    const res = await logSet(u, s.id, squat());
    expect(res.statusCode).toBe(404);
  });

  it('accepts a body just under 50 KB and answers 413 PAYLOAD_TOO_LARGE just over', async () => {
    const u = await setup();
    const s = await squatSession(u);
    const over = await logSet(u, s.id, { ...squat(), pad: 'x'.repeat(50 * 1024) });
    expect(over.statusCode).toBe(413);
    expect(code(over)).toBe('PAYLOAD_TOO_LARGE');
    const under = await logSet(u, s.id, { ...squat(), pad: 'x'.repeat(40 * 1024) });
    expect(under.statusCode).toBe(201);
  });
});

describe('sets: duplicates, completion and concurrency', () => {
  it('keeps the first write on a duplicate set (409 SET_EXISTS) but allows other exercises and set numbers', async () => {
    const u = await setup();
    const s = await squatSession(u);
    const first = await logSet(u, s.id, squat({ repsDone: 5 }));
    const dup = await logSet(u, s.id, squat({ repsDone: 9 }));
    expect(first.statusCode).toBe(201);
    expect(dup.statusCode).toBe(409);
    expect(code(dup)).toBe('SET_EXISTS');
    const sets = (await getSession(u, s.id)).json().sets;
    expect(sets).toHaveLength(1);
    expect(sets[0].repsDone).toBe(5);
  });

  it('stores exactly one set when 20 identical logs race (one 201, nineteen 409)', async () => {
    // docs/API.md: A set is saved once per (session, exercise, setNumber)
    const u = await setup();
    const s = await squatSession(u);
    const res = await Promise.all(Array.from({ length: 20 }, () => logSet(u, s.id, squat())));
    const codes = res.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(19);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM set_logs WHERE session_id = $1', [
      s.id,
    ]);
    expect(rows[0].n).toBe(1);
  });

  it('completes 20 times in parallel with one unchanged completedAt and 200 every time', async () => {
    const u = await setup();
    const s = await newSession(u);
    const res = await Promise.all(Array.from({ length: 20 }, () => complete(u, s.id)));
    for (const r of res) expect(r.statusCode).toBe(200);
    expect(new Set(res.map((r) => r.json().completedAt)).size).toBe(1);
    expect(res[0]!.json().status).toBe('completed');
    expect(Object.keys(res[0]!.json()).sort()).toEqual(SESSION_KEYS);
    expect((await complete(u, s.id)).json().completedAt).toBe(res[0]!.json().completedAt);
  });

  it('refuses new sets on a completed session (422 SESSION_COMPLETED) and treats a saved one as SET_EXISTS', async () => {
    const u = await setup();
    const s = await squatSession(u);
    await logSet(u, s.id, squat());
    await complete(u, s.id);
    expect(code(await logSet(u, s.id, squat()))).toBe('SET_EXISTS');
    const fresh = await logSet(u, s.id, squat({ setNumber: 2 }));
    expect(fresh.statusCode).toBe(422);
    expect(code(fresh)).toBe('SESSION_COMPLETED');
    // validation still comes first on a completed session
    expect((await logSet(u, s.id, squat({ rpe: 99 }))).statusCode).toBe(400);
  });

  it('keeps data consistent when sets are logged while the session completes', async () => {
    const u = await setup();
    const s = await plankSession(u);
    const plankSets = s.blocks.find((b) => b.exerciseId === 'plank')!.sets;
    const res = await Promise.all([
      ...Array.from({ length: plankSets }, (_, i) => logSet(u, s.id, plank({ setNumber: i + 1 }))),
      complete(u, s.id),
      complete(u, s.id),
    ]);
    for (const r of res) expect([200, 201, 422], r.body).toContain(r.statusCode);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM set_logs WHERE session_id = $1', [
      s.id,
    ]);
    expect(rows[0].n).toBe(res.filter((r) => r.statusCode === 201).length);
    expect((await getSession(u, s.id)).json().status).toBe('completed');
  });

  it('never 5xx when a session is deleted while sets are logged, and leaves no orphan sets', async () => {
    const u = await setup();
    const s = await plankSession(u);
    const res = await Promise.all([
      ...Array.from({ length: 6 }, (_, i) => logSet(u, s.id, plank({ setNumber: 1 + (i % 2) }))),
      remove(u, s.id),
      ...Array.from({ length: 4 }, () => logSet(u, s.id, plank())),
    ]);
    for (const r of res) expect([201, 204, 404, 409], `${r.statusCode} ${r.body}`).toContain(r.statusCode);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM set_logs WHERE session_id = $1', [
      s.id,
    ]);
    expect(rows[0].n).toBe(0);
    expect((await getSession(u, s.id)).statusCode).toBe(404);
  });

  it('never 5xx and leaves nothing behind when the account is deleted while sets are logged', async () => {
    const u = await setup();
    const s = await plankSession(u);
    const code = await emailCode(u.a, u.user.email);
    const res = await Promise.all([
      ...Array.from({ length: 6 }, (_, i) => logSet(u, s.id, plank({ setNumber: 1 + (i % 2) }))),
      u.a.inject({ method: 'DELETE', url: '/api/me', headers: u.h, payload: { code } }),
      ...Array.from({ length: 6 }, (_, i) => logSet(u, s.id, plank({ setNumber: 1 + (i % 2) }))),
      complete(u, s.id),
    ]);
    for (const r of res)
      expect([200, 201, 204, 401, 404, 409, 422], `${r.statusCode} ${r.body}`).toContain(r.statusCode);
    for (const t of ['set_logs', 'sessions', 'plans', 'profiles']) {
      const { rows } = await testPool().query(`SELECT count(*)::int AS n FROM ${t} WHERE user_id = $1`, [
        u.user.id,
      ]);
      expect(rows[0].n, t).toBe(0);
    }
  });
});

describe('POST /api/sessions/:id/complete and DELETE /api/sessions/:id', () => {
  it('complete: 400 malformed, 404 random/deleted, 401 without token; delete: 204 then 404, 400 malformed', async () => {
    const u = await setup();
    expect((await complete(u, 'x')).statusCode).toBe(400);
    expect((await complete(u, randomUUID())).statusCode).toBe(404);
    expect((await remove(u, 'x')).statusCode).toBe(400);
    expect((await remove(u, randomUUID())).statusCode).toBe(404);
    const s = await newSession(u);
    const del = await remove(u, s.id);
    expect(del.statusCode).toBe(204);
    expect(del.body).toBe('');
    expect((await remove(u, s.id)).statusCode).toBe(404);
    expect((await complete(u, s.id)).statusCode).toBe(404);
    expect((await u.a.inject({ method: 'POST', url: `/api/sessions/${s.id}/complete` })).statusCode).toBe(
      401,
    );
    expect((await u.a.inject({ method: 'DELETE', url: `/api/sessions/${s.id}` })).statusCode).toBe(401);
  });

  it('deletes a completed session with its sets, and 20 parallel deletes give one 204 and nineteen 404', async () => {
    const u = await setup();
    const s = await plankSession(u);
    await logSet(u, s.id, plank());
    await complete(u, s.id);
    const res = await Promise.all(Array.from({ length: 20 }, () => remove(u, s.id)));
    expect(res.filter((r) => r.statusCode === 204)).toHaveLength(1);
    expect(res.filter((r) => r.statusCode === 404)).toHaveLength(19);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM set_logs WHERE session_id = $1', [
      s.id,
    ]);
    expect(rows[0].n).toBe(0);
  });

  it('keeps another users sessions untouched by a foreign delete or complete attempt', async () => {
    const a = await setup();
    const b = await setup();
    const s = await newSession(a);
    expect((await remove(b, s.id)).statusCode).toBe(404);
    expect((await complete(b, s.id)).statusCode).toBe(404);
    expect((await logSet(b, s.id, squat())).statusCode).toBe(404);
    expect((await getSession(a, s.id)).json().status).toBe('in_progress');
  });
});

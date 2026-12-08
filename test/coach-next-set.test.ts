// @covers coach, sessions, plans, profile, safety
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CoachAdapter } from '../src/modules/coach/adapter.js';
import type { FakeStep } from '../src/modules/coach/providers/fake.js';
import { nextSet as nextSetService } from '../src/modules/coach/service.js';
import { PAIN_STOP_MESSAGE } from '../src/modules/coach/templates/messages.js';
import type { FakeProvider } from '../src/modules/coach/providers/fake.js';
import { chainOf, makeApp } from './helpers/app.js';
import { authHeader, createUser } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

const profile = {
  displayName: 'Ana Quiroga',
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
/** Rules-only app for setup and reads: scripted answers are only spent on the coach call under test. */
let base: FastifyInstance;
let hostedBodies: { messages: { role: string; content: string }[] }[] = [];

const cont = (reps: number, rest = 60, message = 'Nice work. Keep going.') =>
  JSON.stringify({ action: 'continue', targetReps: reps, restSeconds: rest, message });
const contHold = (seconds: number, rest = 60, message = 'Nice hold. Keep going.') =>
  JSON.stringify({ action: 'continue', targetSeconds: seconds, restSeconds: rest, message });
const content = (c: string): FakeStep => ({ content: c });

const ENV = {
  REGISTRATION_MODE: 'open',
  COACH_PROVIDERS: 'fake,rules',
  COACH_USER_MINUTE_LIMIT: '1000',
  COACH_USER_HOURLY_LIMIT: '1000',
  COACH_TIMEOUT_MS: '300',
};

/** Replaces the app with a fresh one whose `fake` provider replays `steps` (each test scripts its own). */
async function useApp(steps: FakeStep[] = [], env: Record<string, string> = {}) {
  await app?.close();
  app = await makeApp({ ...ENV, ...env }, { coach: { fakeScripts: { fake: steps } } });
}

beforeAll(async () => {
  await resetDb();
  base = await makeApp({ ...ENV, COACH_PROVIDERS: 'rules' });
  await useApp();
});
afterAll(async () => {
  await app.close();
  await base.close();
  await closeTestPool();
});

interface Ctx {
  h: Record<string, string>;
  token: string;
  sessionId: string;
  planId: string;
  userId: string;
}

/**
 * The server reads the step reference from the session's plan block (never from the client-logged target), so the
 * fixture pins the blocks of the plan to the targets the tests log; a test overrides one to prove the rule.
 */
const PLAN_TARGETS: Record<string, number> = { squat: 10, plank: 30, pushup: 6 };
async function pinBlocks(sessionId: string, over: Record<string, number> = {}) {
  const targets = { ...PLAN_TARGETS, ...over };
  const { rows } = await testPool().query<{ blocks: Record<string, unknown>[] }>(
    'SELECT blocks FROM sessions WHERE id = $1',
    [sessionId],
  );
  const blocks = rows[0]!.blocks.map((b) => {
    const t = targets[b.exerciseId as string];
    if (t === undefined) return b;
    return 'targetSeconds' in b ? { ...b, targetSeconds: t } : { ...b, targetReps: t };
  });
  await testPool().query('UPDATE sessions SET blocks = $2 WHERE id = $1', [
    sessionId,
    JSON.stringify(blocks),
  ]);
}

async function setup(over: Record<string, number> = {}): Promise<Ctx> {
  const u = await createUser(base);
  const h = authHeader(u.token);
  await base.inject({ method: 'PUT', url: '/api/me/profile', headers: h, payload: profile });
  const s = await base.inject({
    method: 'POST',
    url: '/api/me/safety',
    headers: h,
    payload: { accepted: true, answers, clearanceAcknowledged: false },
  });
  expect(s.statusCode).toBe(200);
  const plan = await base.inject({ method: 'POST', url: '/api/coach/plan', headers: h });
  expect(plan.statusCode).toBe(201);
  const planId = (plan.json() as { id: string }).id;
  const sess = await base.inject({
    method: 'POST',
    url: '/api/sessions',
    headers: h,
    payload: { planId, week: 1, sessionIndex: 0 },
  });
  expect(sess.statusCode).toBe(201);
  const sessionId = (sess.json() as { id: string }).id;
  await pinBlocks(sessionId, over);
  return { h, token: u.token, userId: u.user.id, sessionId, planId };
}

const ruleReps = (n: number, fired: number) =>
  Array.from({ length: n }, (_v, i) => ({
    durationMs: 2000,
    minAngle: 90,
    maxAngle: 170,
    rules: i < fired ? ['shallow_rep'] : [],
  }));
const squatSet = (over: Record<string, unknown> = {}) => ({
  exerciseId: 'squat',
  setNumber: 1,
  targetReps: 10,
  repsDone: 10,
  repsLeft: null,
  repsRight: null,
  partialReps: 0,
  holdSeconds: 0,
  avgRepMs: 2100,
  topFormIssue: null,
  reps: ruleReps(10, 0),
  rpe: 5,
  pain: 'none',
  ...over,
});
const plankSet = (over: Record<string, unknown> = {}) => ({
  exerciseId: 'plank',
  setNumber: 1,
  targetSeconds: 30,
  repsDone: 0,
  repsLeft: null,
  repsRight: null,
  partialReps: 0,
  holdSeconds: 30,
  avgRepMs: 0,
  topFormIssue: null,
  reps: [],
  rpe: 4,
  pain: 'none',
  ...over,
});

async function logSet(c: Ctx, body: object) {
  const r = await base.inject({
    method: 'POST',
    url: `/api/sessions/${c.sessionId}/sets`,
    headers: c.h,
    payload: body,
  });
  expect(r.statusCode, r.body).toBe(201);
}
const nextSet = (
  c: { h: Record<string, string>; sessionId: string },
  exerciseId: string,
  setNumber: number,
) =>
  app.inject({
    method: 'POST',
    url: '/api/coach/next-set',
    headers: c.h,
    payload: { sessionId: c.sessionId, exerciseId, setNumber },
  });
const storedSets = async (c: Ctx) =>
  (
    (await base.inject({ method: 'GET', url: `/api/sessions/${c.sessionId}`, headers: c.h })).json() as {
      sets: { exerciseId: string; setNumber: number; recommendation: Record<string, unknown> | null }[];
    }
  ).sets;

interface Rec {
  action: string;
  targetReps?: number;
  targetSeconds?: number;
  restSeconds?: number;
  message: string;
  clamped: boolean;
  clampedBy: string[];
  source: string;
}

describe('POST /coach/next-set', () => {
  it('stops the exercise after pain', async () => {
    const c = await setup();
    await logSet(c, squatSet({ pain: 'pain', rpe: 3 }));
    await useApp([content(cont(13, 60, 'Great! Add three reps.'))]);
    const res = await nextSet(c, 'squat', 1);
    expect(res.statusCode).toBe(200);
    const body = res.json() as Rec;
    expect(body).toEqual({
      action: 'stop_exercise',
      message: PAIN_STOP_MESSAGE,
      clamped: true,
      clampedBy: ['pain_stop'],
      source: 'rules',
    });
    expect(body).not.toHaveProperty('targetReps');
    expect(body).not.toHaveProperty('restSeconds');
    // Stored on the set log exactly as answered.
    expect((await storedSets(c))[0]!.recommendation).toEqual(body);
  });

  it('never increases after mild discomfort', async () => {
    const c = await setup();
    await logSet(c, squatSet({ pain: 'mild_discomfort' }));
    await useApp([content(cont(13, 60, 'Add three reps!'))]);
    const body = (await nextSet(c, 'squat', 1)).json() as Rec;
    expect(body).toMatchObject({
      action: 'continue',
      targetReps: 10,
      restSeconds: 60,
      clamped: true,
      clampedBy: ['mild_discomfort_no_increase'],
      source: 'fake',
    });
    expect(body.message).not.toMatch(/add three/i);
  });

  it('clamps a +100% request to the 20% step', async () => {
    const c = await setup();
    await logSet(c, squatSet());
    await useApp([content(cont(20))]);
    const res = await nextSet(c, 'squat', 1);
    expect(res.statusCode).toBe(200);
    const body = res.json() as Rec;
    expect(Object.keys(body).sort()).toEqual(
      ['action', 'clamped', 'clampedBy', 'message', 'restSeconds', 'source', 'targetReps'].sort(),
    );
    expect(body).toMatchObject({
      action: 'continue',
      targetReps: 12,
      clamped: true,
      clampedBy: ['max_step_reps'],
    });
    expect((await storedSets(c))[0]!.recommendation).toEqual(body);
  });

  it('bounds set 1 relative to the plan target', async () => {
    const c = await setup();
    // Session 0 of the template plan: squat 8 reps in week 1.
    const sess = (
      await base.inject({ method: 'GET', url: `/api/sessions/${c.sessionId}`, headers: c.h })
    ).json() as {
      blocks: { exerciseId: string; targetReps?: number }[];
    };
    const planTarget = sess.blocks.find((b) => b.exerciseId === 'squat')!.targetReps!;
    await logSet(c, squatSet({ targetReps: planTarget, repsDone: planTarget }));
    await useApp([content(cont(20))]);
    const body = (await nextSet(c, 'squat', 1)).json() as Rec;
    expect(body.targetReps).toBe(planTarget + Math.max(1, Math.round(planTarget * 0.2)));
    expect(body.clampedBy).toEqual(['max_step_reps']);
  });

  it('AC-9 guardrail table', async () => {
    interface Row {
      name: string;
      exercise: 'squat' | 'plank';
      set: Record<string, unknown>;
      steps: FakeStep[];
      expectBody: Partial<Rec>;
      source?: string;
      plan?: Record<string, number>;
    }
    const rows: Row[] = [
      {
        name: 'pain',
        exercise: 'squat',
        set: { pain: 'pain' },
        steps: [],
        expectBody: { action: 'stop_exercise', clampedBy: ['pain_stop'] },
        source: 'rules',
      },
      {
        name: 'mild discomfort',
        exercise: 'squat',
        set: { pain: 'mild_discomfort' },
        steps: [content(cont(14))],
        expectBody: { targetReps: 10, clampedBy: ['mild_discomfort_no_increase'] },
      },
      {
        name: 'RPE 1 with an extreme request',
        exercise: 'squat',
        set: { rpe: 1 },
        steps: [content(cont(900))],
        expectBody: { targetReps: 12, clampedBy: ['max_step_reps'] },
      },
      {
        name: 'RPE 10 asking for more',
        exercise: 'squat',
        set: { rpe: 10 },
        steps: [content(cont(12))],
        expectBody: { targetReps: 9, clampedBy: ['required_decrease'] },
      },
      {
        name: 'RPE 10 asking for a crash',
        exercise: 'squat',
        set: { rpe: 10 },
        steps: [content(cont(3))],
        expectBody: { targetReps: 8, clampedBy: ['max_step_reps'] },
      },
      {
        name: '+100% reps',
        exercise: 'squat',
        set: {},
        steps: [content(cont(20))],
        expectBody: { targetReps: 12, clampedBy: ['max_step_reps'] },
      },
      {
        name: 'rest 5 s',
        exercise: 'squat',
        set: {},
        steps: [content(cont(10, 5))],
        expectBody: { targetReps: 10, restSeconds: 30, clampedBy: ['bounds_rest'] },
      },
      {
        name: 'rest 500 s',
        exercise: 'squat',
        set: {},
        steps: [content(cont(10, 500))],
        expectBody: { targetReps: 10, restSeconds: 180, clampedBy: ['bounds_rest'] },
      },
      {
        name: 'hold +30 s',
        exercise: 'plank',
        set: {},
        steps: [content(contHold(60))],
        expectBody: { targetSeconds: 40, clampedBy: ['max_step_hold'] },
      },
      {
        name: 'reps above 20',
        exercise: 'squat',
        set: { targetReps: 20, repsDone: 20, reps: ruleReps(20, 0), rpe: 2 },
        plan: { squat: 20 },
        steps: [content(cont(24))],
        expectBody: { targetReps: 20, clampedBy: ['bounds_reps'] },
      },
      {
        name: 'hold above 90 s',
        exercise: 'plank',
        set: { targetSeconds: 90, holdSeconds: 90, rpe: 2 },
        plan: { plank: 90 },
        steps: [content(contHold(100))],
        expectBody: { targetSeconds: 90, clampedBy: ['bounds_hold'] },
      },
      // Invalid JSON twice: the chain falls through to rules, whose answer is clamped like any other.
      {
        name: 'invalid JSON',
        exercise: 'squat',
        set: {},
        steps: [content('not json'), content('{"action":')],
        expectBody: { action: 'continue', clamped: false },
        source: 'rules',
      },
      // The model never answers within the timeout: rules answer.
      {
        name: 'model timeout',
        exercise: 'squat',
        set: {},
        steps: [{ hang: true }],
        expectBody: { action: 'continue', clamped: false },
        source: 'rules',
      },
      {
        name: 'schema-invalid numbers',
        exercise: 'squat',
        set: {},
        steps: [
          content('{"action":"continue","targetReps":-5,"restSeconds":60,"message":"x"}'),
          content('{"action":"continue","targetReps":-5,"restSeconds":60,"message":"x"}'),
        ],
        expectBody: { action: 'continue' },
        source: 'rules',
      },
    ];
    await useApp(rows.flatMap((r) => r.steps));
    for (const row of rows) {
      const c = await setup(row.plan);
      await logSet(c, row.exercise === 'plank' ? plankSet(row.set) : squatSet(row.set));
      const res = await nextSet(c, row.exercise, 1);
      expect(res.statusCode, row.name).toBe(200);
      const body = res.json() as Rec;
      expect(body, row.name).toMatchObject(row.expectBody);
      expect(body.source, row.name).toBe(row.source ?? 'fake');
      expect(body.clamped, row.name).toBe(body.clampedBy.length > 0);
      if (body.action === 'continue') {
        if (row.exercise === 'plank') {
          expect(body.targetSeconds, row.name).toBeGreaterThanOrEqual(10);
          expect(body.targetSeconds, row.name).toBeLessThanOrEqual(90);
          expect(body.targetReps, row.name).toBeUndefined();
        } else {
          expect(body.targetReps, row.name).toBeGreaterThanOrEqual(3);
          expect(body.targetReps, row.name).toBeLessThanOrEqual(20);
          expect(body.targetSeconds, row.name).toBeUndefined();
        }
        expect(body.restSeconds, row.name).toBeGreaterThanOrEqual(30);
        expect(body.restSeconds, row.name).toBeLessThanOrEqual(180);
      } else {
        expect(body.targetReps).toBeUndefined();
        expect(body.targetSeconds).toBeUndefined();
        expect(body.restSeconds).toBeUndefined();
      }
      expect(body.message.length, row.name).toBeLessThanOrEqual(200);
      expect((await storedSets(c))[0]!.recommendation, row.name).toEqual(body);
    }
  });

  it('applies increase and decrease conditions', async () => {
    const cases: { name: string; set: Record<string, unknown>; ask: number; target: number; by: string[] }[] =
      [
        { name: 'RPE <= 6, clean reps: increase allowed', set: { rpe: 6 }, ask: 12, target: 12, by: [] },
        { name: 'RPE 7: no increase', set: { rpe: 7 }, ask: 12, target: 10, by: ['no_increase_conditions'] },
        {
          name: 'rule on 3 of 10 reps: increase allowed',
          set: { topFormIssue: 'shallow_rep', reps: ruleReps(10, 3) },
          ask: 12,
          target: 12,
          by: [],
        },
        {
          name: 'rule on 4 of 10 reps (more than a third): no increase',
          set: { topFormIssue: 'shallow_rep', reps: ruleReps(10, 4) },
          ask: 12,
          target: 10,
          by: ['no_increase_conditions'],
        },
        {
          name: 'rule on 6 of 10 reps (more than half): decrease',
          set: { topFormIssue: 'shallow_rep', reps: ruleReps(10, 6) },
          ask: 10,
          target: 9,
          by: ['required_decrease'],
        },
        { name: 'RPE 9: decrease', set: { rpe: 9 }, ask: 11, target: 9, by: ['required_decrease'] },
        { name: 'RPE 9: the model decreases within the step', set: { rpe: 9 }, ask: 8, target: 8, by: [] },
      ];
    await useApp(cases.map((k) => content(cont(k.ask))));
    for (const k of cases) {
      const c = await setup();
      await logSet(c, squatSet(k.set));
      const body = (await nextSet(c, 'squat', 1)).json() as Rec;
      expect(body.targetReps, k.name).toBe(k.target);
      expect(body.clampedBy, k.name).toEqual(k.by);
      expect(body.clamped, k.name).toBe(k.by.length > 0);
    }
  });

  it('sends the model numbers and enums only', async () => {
    hostedBodies = [];
    const hostedApp = await makeApp(
      {
        REGISTRATION_MODE: 'open',
        COACH_PROVIDERS: 'hosted,rules',
        COACH_HOSTED_KIND: 'openai_compatible',
        COACH_HOSTED_BASE_URL: 'https://models.example.test/v1',
        COACH_HOSTED_MODEL: 'm',
        COACH_USER_MINUTE_LIMIT: '1000',
        COACH_USER_HOURLY_LIMIT: '1000',
      },
      {
        coach: {
          fetch: (async (_url: unknown, init?: { body?: string }) => {
            hostedBodies.push(JSON.parse(init?.body ?? '{}') as (typeof hostedBodies)[number]);
            return new Response(
              JSON.stringify({ choices: [{ message: { content: cont(11) } }], usage: { total_tokens: 50 } }),
              { status: 200, headers: { 'content-type': 'application/json' } },
            );
          }) as typeof fetch,
        },
      },
    );
    try {
      const saved = app;
      app = hostedApp;
      const email = 'private.person@example.com';
      const u = await createUser(hostedApp, { email });
      const h = authHeader(u.token);
      await hostedApp.inject({ method: 'PUT', url: '/api/me/profile', headers: h, payload: profile });
      await hostedApp.inject({
        method: 'POST',
        url: '/api/me/safety',
        headers: h,
        payload: { accepted: true, answers, clearanceAcknowledged: false },
      });
      const plan = (
        await hostedApp.inject({ method: 'POST', url: '/api/coach/plan', headers: h })
      ).json() as {
        id: string;
      };
      hostedBodies = [];
      const sess = (
        await hostedApp.inject({
          method: 'POST',
          url: '/api/sessions',
          headers: h,
          payload: { planId: plan.id, week: 1, sessionIndex: 0 },
        })
      ).json() as { id: string };
      const c: Ctx = { h, token: u.token, sessionId: sess.id, planId: plan.id, userId: u.user.id };
      await logSet(c, squatSet({ topFormIssue: 'shallow_rep', reps: ruleReps(10, 2), partialReps: 1 }));
      const res = await nextSet(c, 'squat', 1);
      expect(res.statusCode).toBe(200);
      expect((res.json() as Rec).source).toBe('hosted');
      app = saved;
      expect(hostedBodies).toHaveLength(1);
      const sent = hostedBodies[0]!.messages.map((m) => m.content).join('\n');
      expect(sent).not.toContain(email);
      expect(sent).not.toContain('example.com');
      expect(sent).not.toContain('Ana');
      expect(sent).not.toContain('Quiroga');
      expect(sent).not.toContain(u.user.id);
      expect(sent).not.toContain(c.sessionId);
      const user = hostedBodies[0]!.messages.find((m) => m.role === 'user')!.content;
      expect(
        user
          .split('\n')
          .map((l) => l.split(':')[0])
          .sort(),
      ).toEqual(
        [
          'exercise',
          'setNumber',
          'targetReps',
          'targetSeconds',
          'repsDone',
          'holdSeconds',
          'partialReps',
          'topFormIssue',
          'rpe',
          'pain',
          'experience',
        ].sort(),
      );
      expect(user).toContain('topFormIssue: shallow_rep');
      expect(user).toContain('experience: beginner');
    } finally {
      await hostedApp.close();
    }
  });

  it('refuses next-set after a stop', async () => {
    const c = await setup();
    await logSet(c, squatSet({ pain: 'pain' }));
    await logSet(c, squatSet({ setNumber: 2 }));
    await logSet(c, {
      ...squatSet(),
      exerciseId: 'pushup',
      targetReps: 6,
      repsDone: 6,
      reps: ruleReps(6, 0),
    });
    await useApp([content(cont(10))]);
    expect(((await nextSet(c, 'squat', 1)).json() as Rec).action).toBe('stop_exercise');
    const later = await nextSet(c, 'squat', 2);
    expect(later.statusCode).toBe(422);
    expect(later.json()).toMatchObject({ error: { code: 'EXERCISE_STOPPED' } });
    // Another exercise is not affected, and the stopped set itself can be asked again.
    await useApp([content(cont(7))]);
    expect((await nextSet(c, 'pushup', 1)).statusCode).toBe(200);
    expect(((await nextSet(c, 'squat', 1)).json() as Rec).action).toBe('stop_exercise');
  });

  it('validates and scopes next-set requests', async () => {
    const c = await setup();
    await logSet(c, squatSet());
    const post = (headers: Record<string, string>, payload: unknown) =>
      app.inject({ method: 'POST', url: '/api/coach/next-set', headers, payload: payload as object });
    const ok = { sessionId: c.sessionId, exerciseId: 'squat', setNumber: 1 };
    await useApp([content(cont(10))]);

    expect((await post({}, ok)).statusCode).toBe(401);
    expect((await post({ authorization: 'Bearer nope' }, ok)).statusCode).toBe(401);

    for (const bad of [
      {},
      { ...ok, sessionId: 'nope' },
      { ...ok, setNumber: 0 },
      { ...ok, setNumber: 6 },
      { ...ok, setNumber: 1.5 },
      { ...ok, exerciseId: 'burpee' },
      { ...ok, exerciseId: undefined },
      { sessionId: c.sessionId, exerciseId: 'squat' },
    ]) {
      const r = await post(c.h, bad);
      expect(r.statusCode, JSON.stringify(bad)).toBe(400);
      expect(r.json().error.code).toBe('VALIDATION_ERROR');
    }

    // A set that was never logged, an unknown session, and someone else's session are all 404.
    for (const miss of [
      { ...ok, setNumber: 2 },
      { ...ok, exerciseId: 'plank' },
      { ...ok, sessionId: randomUUID() },
    ]) {
      const r = await post(c.h, miss);
      expect(r.statusCode, JSON.stringify(miss)).toBe(404);
      expect(r.json().error.code).toBe('NOT_FOUND');
    }
    const other = await createUser(app);
    const foreign = await post(authHeader(other.token), ok);
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().error.code).toBe('NOT_FOUND');

    // Happy path and unknown fields are stripped.
    const good = await post(c.h, { ...ok, targetReps: 20, rpe: 1 });
    expect(good.statusCode).toBe(200);
    expect((good.json() as Rec).targetReps).toBe(10);
  });

  it('counts toward the per-user coach limit and rejects over it with 429', async () => {
    await useApp([], { COACH_PROVIDERS: 'rules', COACH_USER_MINUTE_LIMIT: '3' });
    const c = await setup(); // plan generation counts one (the limit is stored per user in Postgres)
    await logSet(c, squatSet());
    expect((await nextSet(c, 'squat', 1)).statusCode).toBe(200);
    expect((await nextSet(c, 'squat', 1)).statusCode).toBe(200);
    const over = await nextSet(c, 'squat', 1);
    expect(over.statusCode).toBe(429);
    expect(over.json().error.code).toBe('RATE_LIMITED');
  });

  it('forwards the request abort signal to the coach', async () => {
    const c = await setup();
    await logSet(c, squatSet());
    const controller = new AbortController();
    let seen: AbortSignal | undefined;
    const coach = {
      nextSet: (_i: unknown, opts?: { signal?: AbortSignal }) => {
        seen = opts?.signal;
        return Promise.resolve({
          result: { action: 'continue', targetReps: 10, restSeconds: 60, message: 'Keep going.' },
          source: 'rules',
          kind: 'rules',
        });
      },
    } as unknown as CoachAdapter;
    const deps = {
      db: app.db,
      coachCall: ((_u: string, _use: string, fn: (c: CoachAdapter) => Promise<unknown>) =>
        fn(coach)) as never,
    };
    const body = { sessionId: c.sessionId, exerciseId: 'squat' as const, setNumber: 1 };
    const out = await nextSetService(deps, c.userId, body, { signal: controller.signal });
    expect(out).toMatchObject({ action: 'continue', targetReps: 10 });
    expect(seen).toBeDefined();
    expect(seen!.aborted).toBe(false);
    controller.abort();
    expect(seen!.aborted).toBe(true); // the very signal the route got, not a copy that never fires

    // Someone else's set is a 404 before any coach call.
    seen = undefined;
    const other = await createUser(app);
    await expect(nextSetService(deps, other.user.id, body, {})).rejects.toMatchObject({ code: 'NOT_FOUND' });
    expect(seen).toBeUndefined();
  });
});

describe('POST /coach/next-set safety review fixes', () => {
  const fakeCalls = () => (chainOf(app).providers.find((p) => p.name === 'fake') as FakeProvider).calls;

  it('answers pain with a stop at the per-user limit: no coach call, no 429, stored', async () => {
    await useApp([content(cont(13))], { COACH_USER_MINUTE_LIMIT: '2' });
    const other = await setup();
    await logSet(other, squatSet());
    expect((await nextSet(other, 'squat', 1)).statusCode).toBe(200); // plan + this call use both slots
    const callsBefore = fakeCalls();
    await logSet(
      other,
      squatSet({ exerciseId: 'pushup', targetReps: 6, repsDone: 6, reps: ruleReps(6, 0), pain: 'pain' }),
    );
    const res = await nextSet(other, 'pushup', 1);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ action: 'stop_exercise', clampedBy: ['pain_stop'], source: 'rules' });
    expect(fakeCalls()).toBe(callsBefore);
    expect((await nextSet(other, 'squat', 1)).statusCode).toBe(429); // really at the limit
    const stored = (await storedSets(other)).find((s) => s.exerciseId === 'pushup')!;
    expect(stored.recommendation).toMatchObject({ action: 'stop_exercise' });
  });

  it('refuses next-set when an earlier set logged pain even without a stored stop (EC-13)', async () => {
    const c = await setup();
    await logSet(c, squatSet({ pain: 'pain' })); // set 1: pain, next-set never asked for it
    await logSet(c, squatSet({ setNumber: 2 }));
    await useApp([content(cont(10))]);
    const res = await nextSet(c, 'squat', 2);
    expect(res.statusCode).toBe(422);
    expect(res.json()).toMatchObject({ error: { code: 'EXERCISE_STOPPED' } });
  });

  it('steps from the plan target, not the client-logged target (set 1)', async () => {
    const c = await setup({ squat: 8 });
    await logSet(c, squatSet({ targetReps: 20, repsDone: 20, reps: ruleReps(20, 0), rpe: 3 }));
    await useApp([content(cont(20))]);
    const body = (await nextSet(c, 'squat', 1)).json() as Rec;
    expect(body.targetReps).toBeLessThanOrEqual(10);
    expect(body.clampedBy).toContain('max_step_reps');
  });

  it('steps from the previous stored recommendation for later sets, not the logged target', async () => {
    const c = await setup({ squat: 8 });
    await logSet(c, squatSet({ targetReps: 8, repsDone: 8, reps: ruleReps(8, 0), rpe: 3 }));
    await useApp([content(cont(10))]);
    expect(((await nextSet(c, 'squat', 1)).json() as Rec).targetReps).toBe(10);
    await logSet(c, squatSet({ setNumber: 2, targetReps: 20, repsDone: 20, reps: ruleReps(20, 0), rpe: 3 }));
    await useApp([content(cont(20))]);
    const second = (await nextSet(c, 'squat', 2)).json() as Rec;
    expect(second.targetReps).toBe(12); // 10 + 20%
  });

  it('gives the coach the server reference target, so a rules answer inside the step is not clamped', async () => {
    const c = await setup({ squat: 8 });
    await logSet(c, squatSet({ targetReps: 10, repsDone: 10, reps: ruleReps(10, 0), rpe: 5 }));
    const res = await base.inject({
      method: 'POST',
      url: '/api/coach/next-set',
      headers: c.h,
      payload: { sessionId: c.sessionId, exerciseId: 'squat', setNumber: 1 },
    });
    const body = res.json() as Rec;
    expect(res.statusCode).toBe(200);
    expect(body).toMatchObject({ targetReps: 9, clamped: false, clampedBy: [], source: 'rules' });
  });

  it('computes the form-rule share from the logged reps, ignoring the client topFormIssue', async () => {
    const c = await setup();
    await logSet(c, squatSet({ topFormIssue: null, reps: ruleReps(10, 6), rpe: 5 }));
    await useApp([content(cont(10))]);
    const body = (await nextSet(c, 'squat', 1)).json() as Rec;
    expect(body.targetReps).toBe(9);
    expect(body.clampedBy).toContain('required_decrease');
  });

  it('clamps RPE 10 at target 3 to 3 with required_decrease and bounds_reps', async () => {
    const c = await setup({ squat: 3 });
    await logSet(c, squatSet({ targetReps: 3, repsDone: 3, reps: ruleReps(3, 0), rpe: 10 }));
    await useApp([content(cont(3))]);
    const body = (await nextSet(c, 'squat', 1)).json() as Rec;
    expect(body.targetReps).toBe(3);
    expect(body.clampedBy).toEqual(expect.arrayContaining(['required_decrease', 'bounds_reps']));
  });

  it('stores nothing when the request was aborted during the coach call', async () => {
    const c = await setup();
    await logSet(c, squatSet());
    const controller = new AbortController();
    const coach = {
      nextSet: () => {
        controller.abort();
        return Promise.resolve({
          result: { action: 'continue', targetReps: 10, restSeconds: 60, message: 'Keep going.' },
          source: 'rules',
          kind: 'rules',
        });
      },
    } as unknown as CoachAdapter;
    const deps = {
      db: app.db,
      coachCall: ((_u: string, _use: string, fn: (c: CoachAdapter) => Promise<unknown>) =>
        fn(coach)) as never,
    };
    const body = { sessionId: c.sessionId, exerciseId: 'squat' as const, setNumber: 1 };
    await expect(nextSetService(deps, c.userId, body, { signal: controller.signal })).rejects.toBeDefined();
    expect((await storedSets(c))[0]!.recommendation).toBeNull();
  });
});

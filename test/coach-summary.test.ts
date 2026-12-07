// @covers coach, sessions, plans, profile, safety
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { FakeStep } from '../src/modules/coach/providers/fake.js';
import type { CoachAdapter } from '../src/modules/coach/adapter.js';
import { summarise } from '../src/modules/coach/service.js';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser } from './helpers/auth.js';
import { closeTestPool, resetDb } from './helpers/db.js';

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
const ENV = {
  REGISTRATION_MODE: 'open',
  COACH_PROVIDERS: 'fake,rules',
  COACH_USER_MINUTE_LIMIT: '1000',
  COACH_USER_HOURLY_LIMIT: '1000',
  COACH_TIMEOUT_MS: '300',
};

let app: FastifyInstance;
/** Rules-only app for setup and reads: scripted answers are only spent on the coach call under test. */
let base: FastifyInstance;
async function useApp(
  steps: FakeStep[] = [],
  env: Record<string, string> = {},
  fetch?: typeof globalThis.fetch,
) {
  await app?.close();
  app = await makeApp(
    { ...ENV, ...env },
    { coach: { fakeScripts: { fake: steps }, ...(fetch ? { fetch } : {}) } },
  );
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

const bullets = (...b: string[]): FakeStep => ({ content: JSON.stringify({ bullets: b }) });
const GOOD = bullets(
  'You finished every set.',
  'Squat depth was your main form point.',
  'Next time, aim for a deeper squat.',
);

async function setup(email?: string) {
  const u = await createUser(base, email ? { email } : {});
  const h = authHeader(u.token);
  await base.inject({ method: 'PUT', url: '/api/me/profile', headers: h, payload: profile });
  await base.inject({
    method: 'POST',
    url: '/api/me/safety',
    headers: h,
    payload: { accepted: true, answers, clearanceAcknowledged: false },
  });
  const plan = (await base.inject({ method: 'POST', url: '/api/coach/plan', headers: h })).json() as {
    id: string;
  };
  const sess = (
    await base.inject({
      method: 'POST',
      url: '/api/sessions',
      headers: h,
      payload: { planId: plan.id, week: 1, sessionIndex: 0 },
    })
  ).json() as { id: string };
  return { h, sessionId: sess.id, userId: u.user.id };
}
type Ctx = Awaited<ReturnType<typeof setup>>;

const set = (over: Record<string, unknown> = {}) => ({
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
async function logSets(c: Ctx, n = 2) {
  for (let i = 1; i <= n; i++) {
    const r = await base.inject({
      method: 'POST',
      url: `/api/sessions/${c.sessionId}/sets`,
      headers: c.h,
      payload: set({ setNumber: i }),
    });
    expect(r.statusCode, r.body).toBe(201);
  }
}
const summary = (c: { h: Record<string, string>; sessionId: string }) =>
  app.inject({
    method: 'POST',
    url: '/api/coach/summary',
    headers: c.h,
    payload: { sessionId: c.sessionId },
  });
const detail = async (c: Ctx) =>
  (await base.inject({ method: 'GET', url: `/api/sessions/${c.sessionId}`, headers: c.h })).json() as {
    summary: { bullets: string[]; source: string } | null;
  };
const complete = (c: Ctx) =>
  base.inject({ method: 'POST', url: `/api/sessions/${c.sessionId}/complete`, headers: c.h });

describe('POST /coach/summary', () => {
  it('summarises a session in 3 to 5 bullets', async () => {
    await useApp([GOOD]);
    const c = await setup();
    await logSets(c);
    const res = await summary(c);
    expect(res.statusCode).toBe(200);
    const body = res.json() as { bullets: string[]; source: string };
    expect(Object.keys(body).sort()).toEqual(['bullets', 'source']);
    expect(body.source).toBe('fake');
    expect(body.bullets.length).toBeGreaterThanOrEqual(3);
    expect(body.bullets.length).toBeLessThanOrEqual(5);
    for (const b of body.bullets) expect(b.length).toBeLessThanOrEqual(160);
    expect(body.bullets[0]).toBe('You finished every set.');
    // Stored on the session.
    expect((await detail(c)).summary).toEqual(body);
  });

  it('falls back to a template summary when the model is unavailable or answers badly', async () => {
    await useApp(
      [{ error: 'down' }, bullets('<b>hi</b>', 'two', 'three'), bullets('<b>hi</b>', 'two', 'three')],
      {
        COACH_PROVIDERS: 'fake,rules',
      },
    );
    const c = await setup();
    await logSets(c);
    for (const label of ['provider error', 'markup in bullets']) {
      const r = await summary(c);
      expect(r.statusCode, label).toBe(200);
      const body = r.json() as { bullets: string[]; source: string };
      expect(body.source, label).toBe('rules');
      expect(body.bullets.length).toBeGreaterThanOrEqual(3);
      expect(body.bullets.length).toBeLessThanOrEqual(5);
      for (const b of body.bullets) {
        expect(b.length).toBeLessThanOrEqual(160);
        expect(b).not.toMatch(/[<>]/);
      }
    }
  });

  it('mentions pain in the template summary when a set reported it', async () => {
    await useApp([], { COACH_PROVIDERS: 'rules' });
    const c = await setup();
    await base.inject({
      method: 'POST',
      url: `/api/sessions/${c.sessionId}/sets`,
      headers: c.h,
      payload: set({ pain: 'pain' }),
    });
    const body = (await summary(c)).json() as { bullets: string[] };
    expect(body.bullets.join(' ')).toMatch(/pain|discomfort/i);
  });

  it('returns 422 NO_SETS without logged sets and does not call the coach', async () => {
    await useApp([GOOD]);
    const c = await setup();
    const res = await summary(c);
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe('NO_SETS');
    expect((await detail(c)).summary).toBeNull();
    // The refused request did not use up the scripted answer or the user's coach quota.
    await logSets(c);
    expect(((await summary(c)).json() as { source: string }).source).toBe('fake');
  });

  it('reuses the stored summary of a completed session without a new coach call', async () => {
    await useApp([GOOD, bullets('A.', 'B.', 'C.')]);
    const c = await setup();
    await logSets(c);
    expect((await complete(c)).statusCode).toBe(200);
    const first = (await summary(c)).json() as { bullets: string[]; source: string };
    expect(first.bullets[0]).toBe('You finished every set.');
    const again = (await summary(c)).json();
    expect(again).toEqual(first); // the second scripted answer was not used
    expect((await detail(c)).summary).toEqual(first);
  });

  it('regenerates and replaces the summary while the session is still in progress', async () => {
    await useApp([GOOD, bullets('One.', 'Two.', 'Three.')]);
    const c = await setup();
    await logSets(c, 1);
    const first = (await summary(c)).json() as { bullets: string[] };
    await logSets(c, 2).catch(() => undefined); // set 1 already exists: 409 is fine, set 2 is new
    const second = (await summary(c)).json() as { bullets: string[] };
    expect(second.bullets).toEqual(['One.', 'Two.', 'Three.']);
    expect(second.bullets).not.toEqual(first.bullets);
    expect((await detail(c)).summary).toEqual(second);
  });

  it('sends the model numbers and rule ids only', async () => {
    const bodies: { messages: { role: string; content: string }[] }[] = [];
    const email = 'summary.person@example.com';
    await useApp(
      [],
      {
        COACH_PROVIDERS: 'hosted,rules',
        COACH_HOSTED_KIND: 'openai_compatible',
        COACH_HOSTED_BASE_URL: 'https://models.example.test/v1',
        COACH_HOSTED_MODEL: 'm',
      },
      (async (_u: unknown, init?: { body?: string }) => {
        bodies.push(JSON.parse(init?.body ?? '{}') as (typeof bodies)[number]);
        return new Response(
          JSON.stringify({
            choices: [{ message: { content: JSON.stringify({ bullets: ['A.', 'B.', 'C.'] }) } }],
          }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }) as typeof fetch,
    );
    const c = await setup(email);
    await logSets(c);
    bodies.length = 0;
    const res = await summary(c);
    expect((res.json() as { source: string }).source).toBe('hosted');
    expect(bodies).toHaveLength(1);
    const sent = bodies[0]!.messages.map((m) => m.content).join('\n');
    for (const secret of [email, 'example.com', 'Ana', 'Quiroga', c.userId, c.sessionId])
      expect(sent).not.toContain(secret);
    expect(sent).toContain('shallow_rep');
  });

  it('validates and scopes summary requests', async () => {
    await useApp([GOOD]);
    const c = await setup();
    await logSets(c);
    const post = (headers: Record<string, string>, payload: unknown) =>
      app.inject({ method: 'POST', url: '/api/coach/summary', headers, payload: payload as object });
    expect((await post({}, { sessionId: c.sessionId })).statusCode).toBe(401);
    for (const bad of [{}, { sessionId: 'nope' }, { sessionId: 5 }]) {
      const r = await post(c.h, bad);
      expect(r.statusCode, JSON.stringify(bad)).toBe(400);
      expect(r.json().error.code).toBe('VALIDATION_ERROR');
    }
    expect((await post(c.h, { sessionId: randomUUID() })).statusCode).toBe(404);
    const other = await createUser(base);
    const foreign = await post(authHeader(other.token), { sessionId: c.sessionId });
    expect(foreign.statusCode).toBe(404);
    expect(foreign.json().error.code).toBe('NOT_FOUND');
  });

  it('rejects over the per-user coach limit with 429', async () => {
    await useApp([], { COACH_PROVIDERS: 'rules', COACH_USER_MINUTE_LIMIT: '3' });
    const c = await setup(); // plan generation counts one (the limit is stored per user in Postgres)
    await logSets(c);
    expect((await summary(c)).statusCode).toBe(200);
    expect((await summary(c)).statusCode).toBe(200);
    const over = await summary(c);
    expect(over.statusCode).toBe(429);
    expect(over.json().error.code).toBe('RATE_LIMITED');
  });
});

describe('POST /coach/summary abort', () => {
  it('stores no summary when the request was aborted during the coach call', async () => {
    const c = await setup();
    await logSets(c);
    expect((await complete(c)).statusCode).toBe(200);
    const controller = new AbortController();
    const coach = {
      summarise: () => {
        controller.abort();
        return Promise.resolve({
          result: { bullets: ['One.', 'Two.', 'Three.'] },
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
    await expect(
      summarise(deps, c.userId, { sessionId: c.sessionId }, { signal: controller.signal }),
    ).rejects.toBeDefined();
    expect((await detail(c)).summary).toBeNull();
  });
});

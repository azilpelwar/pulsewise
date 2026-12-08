// @covers safety, profile
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser, emailCode } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const KEYS = [
  'heartCondition',
  'chestPain',
  'dizziness',
  'boneJointProblem',
  'bloodPressureMedication',
  'otherReason',
  'pregnant',
] as const;
const none = Object.fromEntries(KEYS.map((k) => [k, false]));

let app: FastifyInstance;
beforeAll(async () => {
  await resetDb();
  app = await makeApp({ REGISTRATION_MODE: 'open', RATE_LIMIT_MAX: '100000' });
});
afterAll(async () => {
  await app.close();
  await closeTestPool();
});

const post = (token: string, payload: unknown) =>
  app.inject({
    method: 'POST',
    url: '/api/me/safety',
    headers: authHeader(token),
    payload: payload as object,
  });
const rows = async (userId: string) =>
  (await testPool().query('SELECT count(*)::int AS n FROM safety_acceptances WHERE user_id = $1', [userId]))
    .rows[0].n as number;

describe('POST /api/me/safety: boundaries', () => {
  it('requires accepted to be exactly boolean true', async () => {
    // docs/API.md: 400 (`accepted` not `true`)
    const u = await createUser(app);
    for (const accepted of [false, 'true', 1, null, undefined, [true]]) {
      const res = await post(u.token, { accepted, answers: none });
      expect(res.statusCode, String(accepted)).toBe(400);
    }
    expect(await rows(u.user.id)).toBe(0);
  });

  it('rejects each answer when missing, null or not a boolean', async () => {
    const u = await createUser(app);
    for (const k of KEYS) {
      const missing = { ...none } as Record<string, unknown>;
      delete missing[k];
      expect((await post(u.token, { accepted: true, answers: missing })).statusCode, `missing ${k}`).toBe(
        400,
      );
      for (const bad of [null, 'false', 0, 'yes']) {
        const res = await post(u.token, { accepted: true, answers: { ...none, [k]: bad } });
        expect(res.statusCode, `${k}=${String(bad)}`).toBe(400);
      }
    }
    expect(await rows(u.user.id)).toBe(0);
  });

  it('rejects answers that are null, an array, a string or absent, and non-object bodies', async () => {
    const u = await createUser(app);
    for (const body of [
      { accepted: true },
      { accepted: true, answers: null },
      { accepted: true, answers: [] },
      { accepted: true, answers: 'no' },
      {},
      [],
      null,
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/me/safety',
        headers: { ...authHeader(u.token), 'content-type': 'application/json' },
        payload: JSON.stringify(body),
      });
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    expect(
      (await app.inject({ method: 'POST', url: '/api/me/safety', headers: authHeader(u.token) })).statusCode,
    ).toBe(400);
  });

  it('rejects a non-boolean clearanceAcknowledged', async () => {
    const u = await createUser(app);
    for (const c of ['yes', 1, null, 'true'])
      expect(
        (await post(u.token, { accepted: true, answers: none, clearanceAcknowledged: c })).statusCode,
      ).toBe(400);
  });

  it('requires clearance for each single yes answer and stores nothing on 422', async () => {
    // docs/API.md: 422 CLEARANCE_REQUIRED (any answer true and clearanceAcknowledged not true)
    const u = await createUser(app);
    for (const k of KEYS) {
      const res = await post(u.token, { accepted: true, answers: { ...none, [k]: true } });
      expect(res.statusCode, k).toBe(422);
      expect(res.json().error.code).toBe('CLEARANCE_REQUIRED');
      const res2 = await post(u.token, {
        accepted: true,
        answers: { ...none, [k]: true },
        clearanceAcknowledged: false,
      });
      expect(res2.statusCode, k).toBe(422);
    }
    expect(await rows(u.user.id)).toBe(0);
    const profile = await app.inject({ method: 'GET', url: '/api/me/profile', headers: authHeader(u.token) });
    expect(profile.json().safetyAcceptedAt).toBeNull();
  });

  it('accepts all seven yes with clearance, and clearance given without any yes', async () => {
    const u = await createUser(app);
    const all = Object.fromEntries(KEYS.map((k) => [k, true]));
    const a = await post(u.token, { accepted: true, answers: all, clearanceAcknowledged: true });
    expect(a.statusCode).toBe(200);
    expect(a.json()).toMatchObject({ anyYes: true, clearanceAcknowledged: true });
    const b = await post(u.token, { accepted: true, answers: none, clearanceAcknowledged: true });
    expect(b.statusCode).toBe(200);
    expect(b.json()).toMatchObject({ anyYes: false, clearanceAcknowledged: true });
  });
});

describe('POST /api/me/safety: state and contract', () => {
  it('returns exactly the three documented fields and strips extras', async () => {
    const u = await createUser(app);
    const res = await post(u.token, {
      accepted: true,
      answers: { ...none, extra: true },
      userId: 'x',
      anyYes: true,
    });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json()).sort()).toEqual(['anyYes', 'clearanceAcknowledged', 'safetyAcceptedAt']);
    expect(res.json().safetyAcceptedAt).toMatch(ISO);
    expect(res.json().anyYes).toBe(false); // server-computed, not client-supplied
    expect(res.json().clearanceAcknowledged).toBe(false); // default
    const { rows: r } = await testPool().query('SELECT answers FROM safety_acceptances WHERE user_id = $1', [
      u.user.id,
    ]);
    expect(r[0].answers).not.toHaveProperty('extra');
  });

  it('appends a row per call and the latest acceptance is what the profile reports', async () => {
    // docs/API.md: Each call stores a new row; the latest is current.
    const u = await createUser(app);
    const times: string[] = [];
    for (let i = 0; i < 3; i++)
      times.push((await post(u.token, { accepted: true, answers: none })).json().safetyAcceptedAt);
    expect(await rows(u.user.id)).toBe(3);
    const profile = await app.inject({ method: 'GET', url: '/api/me/profile', headers: authHeader(u.token) });
    expect(profile.json().safetyAcceptedAt).toBe(times.at(-1));
    expect([...times].sort()).toEqual(times);
  });

  it('stores 20 parallel acceptances without error', async () => {
    const u = await createUser(app);
    const res = await Promise.all(
      Array.from({ length: 20 }, () => post(u.token, { accepted: true, answers: none })),
    );
    for (const r of res) expect(r.statusCode).toBe(200);
    expect(await rows(u.user.id)).toBe(20);
  });

  it('is 401 for a token whose account was deleted, and never 5xx when the account is deleted mid-flight', async () => {
    const u = await createUser(app);
    const code = await emailCode(app, u.user.email);
    const results = await Promise.all([
      ...Array.from({ length: 10 }, () => post(u.token, { accepted: true, answers: none })),
      app.inject({
        method: 'DELETE',
        url: '/api/me',
        headers: authHeader(u.token),
        payload: { code },
      }),
      ...Array.from({ length: 10 }, () => post(u.token, { accepted: true, answers: none })),
    ]);
    for (const r of results) expect([200, 204, 401], String(r.statusCode)).toContain(r.statusCode);
    expect((await post(u.token, { accepted: true, answers: none })).statusCode).toBe(401);
    expect(await rows(u.user.id)).toBe(0);
  });
});

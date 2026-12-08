// @covers profile
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { getProfile } from '../src/modules/profile/service.js';
import { getSafetyStatus } from '../src/modules/safety/service.js';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser, emailCode } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
const valid = {
  displayName: 'Ana',
  experience: 'beginner',
  goal: 'general_fitness',
  daysPerWeek: 3,
  sessionMinutes: 30,
};
const noAnswers = {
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
  app = await makeApp({ REGISTRATION_MODE: 'open' });
});

afterAll(async () => {
  await app.close();
  await closeTestPool();
});

const get = (token: string) =>
  app.inject({ method: 'GET', url: '/api/me/profile', headers: authHeader(token) });
const put = (token: string, payload: unknown) =>
  app.inject({
    method: 'PUT',
    url: '/api/me/profile',
    headers: authHeader(token),
    payload: payload as object,
  });
const safety = (token: string) =>
  app.inject({
    method: 'POST',
    url: '/api/me/safety',
    headers: authHeader(token),
    payload: { accepted: true, answers: noAnswers, clearanceAcknowledged: false },
  });

describe('GET /api/me/profile', () => {
  it('returns an empty profile for a new user', async () => {
    const { token } = await createUser(app);
    const res = await get(token);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      displayName: null,
      experience: null,
      goal: null,
      daysPerWeek: null,
      sessionMinutes: null,
      heightCm: null,
      weightKg: null,
      settings: {},
      safetyAcceptedAt: null,
      onboardingComplete: false,
    });
  });

  it('reports onboarding complete', async () => {
    const { token, user } = await createUser(app);
    expect((await put(token, valid)).json().onboardingComplete).toBe(false);
    const s = await safety(token);
    expect(s.statusCode).toBe(200);
    const res = await get(token);
    const body = res.json();
    expect(body.onboardingComplete).toBe(true);
    expect(body.safetyAcceptedAt).toBe(s.json().safetyAcceptedAt);
    expect(body.safetyAcceptedAt).toMatch(ISO);
    // Exports for later slices.
    expect(await getProfile(testPool(), user.id)).toEqual(body);
    const status = await getSafetyStatus(testPool(), user.id);
    expect(status.accepted).toBe(true);
    const fresh = await createUser(app);
    expect((await getSafetyStatus(testPool(), fresh.user.id)).accepted).toBe(false);
  });
});

describe('PUT /api/me/profile', () => {
  it('saves a valid profile', async () => {
    const { token } = await createUser(app);
    const res = await put(token, valid);
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      ...valid,
      heightCm: null,
      weightKg: null,
      settings: {},
      safetyAcceptedAt: null,
      onboardingComplete: false,
    });
    const full = await put(token, { ...valid, displayName: '  Bo  ', heightCm: 180, weightKg: 72.5 });
    expect(full.statusCode).toBe(200);
    expect(full.json().displayName).toBe('Bo');
    expect(full.json().heightCm).toBe(180);
    expect(full.json().weightKg).toBe(72.5);
    expect((await get(token)).json()).toEqual(full.json());
  });

  it('rejects out-of-range profile fields', async () => {
    const { token } = await createUser(app);
    const cases: [string, unknown, unknown][] = [
      ['displayName', '', 'x'.repeat(51)],
      ['daysPerWeek', 1, 6],
      ['sessionMinutes', 14, 61],
      ['heightCm', 119, 221],
      ['weightKg', 34.9, 250.1],
    ];
    for (const [field, low, high] of cases) {
      for (const bad of [low, high]) {
        const res = await put(token, { ...valid, [field]: bad });
        expect(res.statusCode, `${field}=${String(bad)}`).toBe(400);
        expect(res.json().error.code).toBe('VALIDATION_ERROR');
      }
    }
    const edges: [string, unknown][] = [
      ['displayName', 'x'],
      ['displayName', 'x'.repeat(50)],
      ['daysPerWeek', 2],
      ['daysPerWeek', 5],
      ['sessionMinutes', 15],
      ['sessionMinutes', 60],
      ['heightCm', 120],
      ['heightCm', 220],
      ['weightKg', 35],
      ['weightKg', 250],
    ];
    for (const [field, ok] of edges) {
      const res = await put(token, { ...valid, [field]: ok });
      expect(res.statusCode, `${field}=${String(ok)}`).toBe(200);
    }
    for (const bad of [{ experience: 'expert' }, { goal: 'x' }, { daysPerWeek: 3.5 }, { heightCm: 170.5 }]) {
      expect((await put(token, { ...valid, ...bad })).statusCode).toBe(400);
    }
    expect((await put(token, { displayName: 'Ana' })).statusCode).toBe(400);
  });

  it('caps and strips settings', async () => {
    const { token } = await createUser(app);
    const res = await put(token, {
      ...valid,
      settings: {
        voice: { muted: true, volume: 0.5, extra: 1 },
        exercise: { pushupVariant: 'knees' },
        bogus: { a: 1 },
      },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().settings).toEqual({
      voice: { muted: true, volume: 0.5 },
      exercise: { pushupVariant: 'knees' },
    });
    expect((await get(token)).json().settings).toEqual(res.json().settings);
    // Omitted settings keep the stored ones.
    expect((await put(token, valid)).json().settings).toEqual(res.json().settings);
    // Known-key validation.
    expect((await put(token, { ...valid, settings: { voice: { volume: 2 } } })).statusCode).toBe(400);
    expect((await put(token, { ...valid, settings: { exercise: { pushupVariant: 'x' } } })).statusCode).toBe(
      400,
    );
    // Over 8 KB, even if the keys are unknown.
    const big = await put(token, { ...valid, settings: { junk: 'x'.repeat(9000) } });
    expect(big.statusCode).toBe(400);
    expect(big.json().error.code).toBe('VALIDATION_ERROR');
  });
});

describe('DELETE /api/me', () => {
  it('deletes the account and all its data', async () => {
    const { token, user } = await createUser(app);
    const other = await createUser(app);
    await put(token, valid);
    await put(other.token, valid);
    await safety(token);
    await safety(other.token);
    const del = (t: string, payload: unknown) =>
      app.inject({ method: 'DELETE', url: '/api/me', headers: authHeader(t), payload: payload as object });

    const code = await emailCode(app, user.email);
    const wrong = code === '000000' ? '000001' : '000000';
    expect((await del(token, { code: wrong })).statusCode).toBe(401);
    expect((await del(token, { code: wrong })).json().error.code).toBe('CODE_INVALID');
    expect((await del(token, {})).statusCode).toBe(400);
    expect((await del(token, { password: 'Passw0rd!' })).statusCode).toBe(400);
    expect((await get(token)).json().displayName).toBe('Ana');

    const ok = await del(token, { code });
    expect(ok.statusCode).toBe(204);
    expect(ok.body).toBe('');
    for (const table of ['users', 'profiles', 'safety_acceptances']) {
      const col = table === 'users' ? 'id' : 'user_id';
      const { rows } = await testPool().query(`SELECT 1 FROM ${table} WHERE ${col} = $1`, [user.id]);
      expect(rows, table).toHaveLength(0);
    }
    // Every user-owned table cascades: no table with an FK to users may use another delete rule.
    const { rows: fks } = await testPool().query(
      `SELECT conrelid::regclass::text AS tbl FROM pg_constraint
       WHERE contype = 'f' AND confrelid = 'users'::regclass AND confdeltype <> 'c'`,
    );
    expect(fks).toEqual([]);
    // The other user is untouched.
    expect((await get(other.token)).json().displayName).toBe('Ana');
    // The deleted account's still-valid token is refused everywhere.
    const after = await get(token);
    expect(after.statusCode).toBe(401);
    expect(after.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('limits code attempts on account deletion', async () => {
    const { token, user } = await createUser(app);
    const del = (payload: unknown) =>
      app.inject({
        method: 'DELETE',
        url: '/api/me',
        headers: authHeader(token),
        payload: payload as object,
      });
    // Each start gives a fresh code, so the 5-wrong-codes burn never hides the per-user limit (10 per 15 min).
    let code = '';
    for (let i = 0; i < 10; i++) {
      if (i % 4 === 0) code = await emailCode(app, user.email);
      const wrong = code === '000000' ? '000001' : '000000';
      expect((await del({ code: wrong })).statusCode).toBe(401);
    }
    const blocked = await del({ code });
    expect(blocked.statusCode).toBe(429);
    expect(blocked.json().error.code).toBe('RATE_LIMITED');
    expect(Number(blocked.headers['retry-after'])).toBe(blocked.json().error.details[0].retryAfterSeconds);
  });
});

describe('auth on /api/me', () => {
  it('requires auth on me routes', async () => {
    const calls = [
      { method: 'GET', url: '/api/me/profile' },
      { method: 'PUT', url: '/api/me/profile', payload: valid },
      { method: 'POST', url: '/api/me/safety', payload: { accepted: true, answers: noAnswers } },
      { method: 'DELETE', url: '/api/me', payload: { code: '123456' } },
    ] as const;
    for (const c of calls) {
      for (const headers of [{}, { authorization: 'Bearer not-a-token' }]) {
        const res = await app.inject({ ...c, headers, payload: 'payload' in c ? c.payload : undefined });
        expect(res.statusCode, `${c.method} ${c.url}`).toBe(401);
        expect(res.json().error.code).toBe('UNAUTHENTICATED');
      }
    }
  });
});

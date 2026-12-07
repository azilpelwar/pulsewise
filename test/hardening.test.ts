// @covers sessions, profile, auth, health
/** Review-round hardening: session start cap, health limit, deleted-account counters, config guards, body guard. */
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { inspectJson } from '../src/lib/json-guard.js';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser, randomIp } from './helpers/auth.js';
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

const apps: FastifyInstance[] = [];
async function appWith(env: NodeJS.ProcessEnv) {
  const app = await makeApp({ REGISTRATION_MODE: 'open', RATE_LIMIT_MAX: '100000', ...env });
  apps.push(app);
  return app;
}

beforeAll(resetDb);
afterAll(async () => {
  for (const a of apps) await a.close();
  await closeTestPool();
});

describe('POST /api/sessions start cap', () => {
  it('returns 429 RATE_LIMITED with retryAfterSeconds on start number N+1 in the hour', async () => {
    const app = await appWith({ SESSION_START_HOURLY_LIMIT: '3' });
    const u = await createUser(app);
    const h = authHeader(u.token);
    await app.inject({ method: 'PUT', url: '/api/me/profile', headers: h, payload: profile });
    await app.inject({
      method: 'POST',
      url: '/api/me/safety',
      headers: h,
      payload: { accepted: true, answers, clearanceAcknowledged: false },
    });
    const plan = (await app.inject({ method: 'POST', url: '/api/coach/plan', headers: h })).json() as {
      id: string;
    };
    const start = () =>
      app.inject({
        method: 'POST',
        url: '/api/sessions',
        headers: h,
        payload: { planId: plan.id, week: 1, sessionIndex: 0 },
      });
    for (let i = 0; i < 3; i++) expect((await start()).statusCode).toBe(201);
    const res = await start();
    expect(res.statusCode).toBe(429);
    const body = res.json() as { error: { code: string; details: { retryAfterSeconds: number }[] } };
    expect(body.error.code).toBe('RATE_LIMITED');
    expect(body.error.details[0]?.retryAfterSeconds).toBeGreaterThan(0);
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });
});

describe('GET /api/health', () => {
  it('is under the global limit while /healthz stays exempt', async () => {
    const app = await appWith({ RATE_LIMIT_MAX: '3' });
    const ip = randomIp();
    const codes: number[] = [];
    for (let i = 0; i < 5; i++)
      codes.push((await app.inject({ method: 'GET', url: '/api/health', remoteAddress: ip })).statusCode);
    expect(codes).toEqual([200, 200, 200, 429, 429]);
    for (let i = 0; i < 5; i++)
      expect((await app.inject({ method: 'GET', url: '/api/healthz', remoteAddress: ip })).statusCode).toBe(
        200,
      );
  });
});

describe('DELETE /api/me', () => {
  it('leaves no rate-limit counter key that contains the email', async () => {
    const app = await appWith({});
    const u = await createUser(app);
    const login = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: randomIp(),
      payload: { email: u.user.email, password: u.password },
    });
    expect(login.statusCode).toBe(200);
    const q = "SELECT key FROM rate_limit_counters WHERE key LIKE '%' || $1 || '%'";
    expect((await testPool().query(q, [u.user.email])).rowCount).toBeGreaterThan(0);
    const del = await app.inject({
      method: 'DELETE',
      url: '/api/me',
      headers: authHeader(u.token),
      payload: { password: u.password },
    });
    expect(del.statusCode).toBe(204);
    expect((await testPool().query(q, [u.user.email])).rowCount).toBe(0);
  });
});

describe('config: committed compose secret', () => {
  const secret = 'local-compose-secret-0123456789abcdef-not-for-real-use';
  it('is refused with two proxy hops or a non-open registration mode', () => {
    expect(() => loadConfig({ JWT_SECRET: secret, TRUST_PROXY_HOPS: '2' })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ JWT_SECRET: secret, REGISTRATION_MODE: 'invite' })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ JWT_SECRET: secret, REGISTRATION_MODE: 'closed' })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ JWT_SECRET: 'x-not-for-real-use-x', TRUST_PROXY_HOPS: '3' })).toThrow(
      /JWT_SECRET/,
    );
  });
  it('still works for the local profile and a real secret works everywhere', () => {
    expect(() => loadConfig({ JWT_SECRET: secret, TRUST_PROXY_HOPS: '1' })).not.toThrow();
    expect(() =>
      loadConfig({ JWT_SECRET: 'a'.repeat(40), TRUST_PROXY_HOPS: '2', REGISTRATION_MODE: 'invite' }),
    ).not.toThrow();
  });
});

describe('inspectJson', () => {
  it('flags NUL, deep nesting and passes normal bodies', () => {
    expect(inspectJson({ a: ['x', { b: 1 }] })).toBeNull();
    expect(inspectJson({ a: 'x\u0000' })).not.toBeNull();
    expect(inspectJson({ ['k\u0000']: 1 })).not.toBeNull();
    let deep: unknown = 1;
    for (let i = 0; i < 5000; i++) deep = { a: deep };
    expect(inspectJson(deep)).not.toBeNull();
  });
});

// @covers health, coach, auth
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser } from './helpers/auth.js';
import { closeTestPool, resetDb } from './helpers/db.js';

let app: FastifyInstance;
beforeAll(async () => {
  await resetDb();
  app = await makeApp({ REGISTRATION_MODE: 'open', RATE_LIMIT_MAX: '100000' });
});
afterAll(async () => {
  await app.close();
  await closeTestPool();
});

const shape = (res: { json: () => unknown }) =>
  res.json() as { error: { code: string; message: string; details: unknown[] } };

describe('GET /api/healthz and /api/health', () => {
  it('answers healthz exactly with a query string, 50 parallel requests, and HEAD', async () => {
    // docs/API.md API-17: 200 exactly {"status":"ok"}
    const res = await Promise.all(
      Array.from({ length: 50 }, (_, i) => app.inject({ method: 'GET', url: `/api/healthz?x=${i}` })),
    );
    for (const r of res) {
      expect(r.statusCode).toBe(200);
      expect(r.body).toBe('{"status":"ok"}');
    }
    const head = await app.inject({ method: 'HEAD', url: '/api/healthz' });
    expect(head.statusCode).toBe(200);
  });

  it('rejects mutating methods on health routes with the standard 404', async () => {
    for (const url of ['/api/healthz', '/api/health', '/api/config'])
      for (const method of ['POST', 'PUT', 'DELETE'] as const) {
        const res = await app.inject({ method, url, payload: {} });
        expect(res.statusCode, `${method} ${url}`).toBe(404);
        expect(shape(res).error.code).toBe('NOT_FOUND');
      }
  });

  it('gives every health provider exactly the documented fields with the documented types', async () => {
    // docs/API.md API-16: name, kind, model, reachable, lastLatencyMs, budgetRemaining; no urls/tokens/keys
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['coach', 'status', 'version']);
    expect(body.status).toBe('ok');
    expect(typeof body.version).toBe('string');
    expect(body.coach.length).toBeGreaterThan(0);
    for (const p of body.coach) {
      expect(Object.keys(p).sort()).toEqual([
        'budgetRemaining',
        'kind',
        'lastLatencyMs',
        'model',
        'name',
        'reachable',
      ]);
      expect(typeof p.name).toBe('string');
      expect([null, 'string']).toContain(p.model === null ? null : typeof p.model);
      expect(p.reachable === null || typeof p.reachable === 'boolean').toBe(true);
      expect(p.lastLatencyMs === null || Number.isInteger(p.lastLatencyMs)).toBe(true);
      expect(p.budgetRemaining === null || Number.isInteger(p.budgetRemaining)).toBe(true);
    }
    expect(res.body).not.toMatch(/https?:\/\/|api[_-]?key|bearer|secret/i);
    // the last provider is always the rules fallback (FR-46)
    expect(body.coach.at(-1).name).toBe('rules');
  });

  it('serves /health and /healthz without a token even under 60 parallel calls (no DB failure, no 429)', async () => {
    const res = await Promise.all(
      Array.from({ length: 60 }, (_, i) =>
        app.inject({ method: 'GET', url: i % 2 ? '/api/health' : '/api/healthz' }),
      ),
    );
    for (const r of res) expect(r.statusCode).toBe(200);
  });
});

describe('GET /api/coach/status', () => {
  it('requires a token, returns exactly runsOn, label, sendsDataToProvider and the CR-3 fields', async () => {
    expect((await app.inject({ method: 'GET', url: '/api/coach/status' })).statusCode).toBe(401);
    const u = await createUser(app);
    const res = await app.inject({ method: 'GET', url: '/api/coach/status', headers: authHeader(u.token) });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json()).sort()).toEqual([
      'label',
      'runsOn',
      'sendsDataToProvider',
      'sendsTranscriptToProvider',
      'understandsSpeech',
    ]);
    expect(['local', 'hosted', 'rules']).toContain(res.json().runsOn);
    expect(typeof res.json().sendsDataToProvider).toBe('boolean');
  });
});

describe('global error shape on odd requests', () => {
  it('answers an unknown route, a huge path and a trailing-slash path with the standard 404', async () => {
    for (const url of ['/api/nope', '/api/' + 'a'.repeat(2000), '/api/exercises/', '/']) {
      const res = await app.inject({ method: 'GET', url });
      expect([404, 401], url.slice(0, 30)).toContain(res.statusCode);
      if (res.statusCode === 404) expect(shape(res).error).toMatchObject({ code: 'NOT_FOUND', details: [] });
    }
  });

  it('maps an oversized body to 413 PAYLOAD_TOO_LARGE and a wrong content type to a 4xx error shape', async () => {
    // docs/API.md: body limit 100 KB globally
    const big = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      remoteAddress: '198.18.9.9',
      headers: { 'content-type': 'application/json' },
      payload: JSON.stringify({ email: 'a@b.com', password: 'x'.repeat(101 * 1024) }),
    });
    expect(big.statusCode).toBe(413);
    expect(shape(big).error.code).toBe('PAYLOAD_TOO_LARGE');
    const text = await app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: '198.18.9.10',
      headers: { 'content-type': 'text/plain' },
      payload: 'email=a',
    });
    expect(text.statusCode).toBeGreaterThanOrEqual(400);
    expect(text.statusCode).toBeLessThan(500);
    expect(shape(text).error.code).toBeTruthy();
  });

  it('never leaks stack traces or SQL in any error body', async () => {
    const u = await createUser(app);
    const bad = await app.inject({
      method: 'GET',
      url: '/api/sessions?offset=1e20',
      headers: authHeader(u.token),
    });
    expect(bad.body).not.toMatch(/stack|at .*\(|SELECT|pg_|node_modules/i);
  });
});

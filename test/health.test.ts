// @covers health
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { testPool, closeTestPool } from './helpers/db.js';
import { makeApp } from './helpers/app.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await makeApp({ BUILD_ID: 'test-build' });
});
afterAll(async () => {
  await app.close();
  await closeTestPool();
});

describe('GET /api/healthz', () => {
  it('returns exactly {"status":"ok"} as JSON', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.body).toBe('{"status":"ok"}');
  });

  it('is not served without the /api prefix', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found', details: [] } });
  });
});

describe('GET /api/health', () => {
  it('returns status, build version and an empty coach list', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({ status: 'ok', version: 'test-build', coach: [] });
  });

  it('defaults the version to "dev"', async () => {
    expect(loadConfig({}).BUILD_ID).toBe('dev');
  });
});

describe('config defaults', () => {
  it('matches the committed defaults', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({
      PORT: 3000,
      APP_NAME: 'Health',
      PUBLIC_ORIGIN: 'http://localhost:8080',
      REGISTRATION_MODE: 'open',
      RATE_LIMIT_MAX: 300,
    });
  });
  it('rejects an unknown registration mode', () => {
    expect(() => loadConfig({ REGISTRATION_MODE: 'nope' })).toThrow();
  });
});

describe('database and migrations', () => {
  it('has run 001_init on app_test', async () => {
    const { rows } = await testPool().query('SELECT name FROM schema_migrations ORDER BY name');
    expect(rows.map((r) => r.name)).toContain('001_init.sql');
  });
});

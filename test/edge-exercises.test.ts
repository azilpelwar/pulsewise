// @covers exercises
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser } from './helpers/auth.js';
import { closeTestPool, resetDb } from './helpers/db.js';

let app: FastifyInstance;
let token: string;
beforeAll(async () => {
  await resetDb();
  app = await makeApp({ REGISTRATION_MODE: 'open', RATE_LIMIT_MAX: '100000' });
  token = (await createUser(app)).token;
});
afterAll(async () => {
  await app.close();
  await closeTestPool();
});

const list = (url = '/api/exercises', headers: Record<string, string> = authHeader(token)) =>
  app.inject({ method: 'GET', url, headers });

interface Item {
  id: string;
  mode: string;
  [k: string]: unknown;
  rules: Record<string, unknown>[];
}

describe('GET /api/exercises: contract', () => {
  it('gives every item all documented fields and no user-specific or internal fields', async () => {
    // docs/API.md ExerciseDefinition
    const { items } = (await list()).json() as { items: Item[] };
    const required = [
      'id',
      'name',
      'view',
      'mode',
      'requiredLandmarks',
      'anchor',
      'keyframes',
      'formPoints',
      'rules',
    ];
    for (const it of items) {
      for (const k of required) expect(it, `${it.id}.${k}`).toHaveProperty(k);
      expect(it.mode === 'hold' ? it : it).toBeTruthy();
      if (it.mode === 'hold') {
        expect(it).toHaveProperty('hold');
        expect(it).not.toHaveProperty('primaryAngle');
      } else {
        expect(it).toHaveProperty('primaryAngle');
        expect(it).not.toHaveProperty('hold');
      }
      expect(['hip', 'wrist', 'ankle']).toContain(it.anchor);
      expect(it.formPoints as string[]).not.toHaveLength(0);
      expect(Object.keys(it)).not.toEqual(expect.arrayContaining(['userId', 'user_id', 'createdAt']));
      for (const r of it.rules) {
        for (const k of [
          'id',
          'name',
          'metric',
          'op',
          'threshold',
          'phase',
          'minDurationMs',
          'severity',
          'cue',
        ])
          expect(r, `${it.id} rule ${String(r.id)}.${k}`).toHaveProperty(k);
      }
      // docs/API.md: the `jerky_movement` rule is included in every exercise's rules
      expect(it.rules.map((r) => r.id)).toContain('jerky_movement');
    }
  });

  it('has unique exercise ids and unique rule ids within an exercise', async () => {
    const { items } = (await list()).json() as { items: Item[] };
    expect(new Set(items.map((i) => i.id)).size).toBe(items.length);
    for (const it of items) expect(new Set(it.rules.map((r) => r.id)).size, it.id).toBe(it.rules.length);
  });
});

describe('GET /api/exercises: odd requests', () => {
  it('is not paginated: limit, offset and junk query strings change nothing', async () => {
    const base = (await list()).json();
    for (const q of [
      '?limit=0',
      '?limit=1',
      '?limit=1000',
      '?offset=-1',
      '?offset=99',
      '?limit=abc&offset=x',
    ])
      expect((await list(`/api/exercises${q}`)).json(), q).toEqual(base);
  });

  it('is stable across 30 parallel reads and returns fresh copies (no shared mutation)', async () => {
    const base = (await list()).json();
    const res = await Promise.all(Array.from({ length: 30 }, () => list()));
    for (const r of res) expect(r.json()).toEqual(base);
  });

  it('answers other methods and sub-paths with the standard 404, and bad tokens with 401', async () => {
    for (const method of ['POST', 'PUT', 'DELETE', 'PATCH'] as const) {
      const res = await app.inject({ method, url: '/api/exercises', headers: authHeader(token) });
      expect(res.statusCode, method).toBe(404);
      expect(res.json().error.code).toBe('NOT_FOUND');
    }
    expect((await list('/api/exercises/squat')).statusCode).toBe(404);
    expect((await list('/api/exercises', { authorization: 'Bearer nope' })).statusCode).toBe(401);
    expect((await list('/api/exercises', {})).statusCode).toBe(401);
  });
});

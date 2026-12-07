// @covers safety
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser } from './helpers/auth.js';
import { closeTestPool, resetDb } from './helpers/db.js';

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
const answers = (over: Partial<Record<(typeof KEYS)[number], boolean>> = {}) =>
  Object.fromEntries(KEYS.map((k) => [k, over[k] ?? false]));

let app: FastifyInstance;

beforeAll(async () => {
  await resetDb();
  app = await makeApp({ REGISTRATION_MODE: 'open' });
});

afterAll(async () => {
  await app.close();
  await closeTestPool();
});

describe('POST /api/me/safety', () => {
  const post = (token: string, payload: unknown) =>
    app.inject({
      method: 'POST',
      url: '/api/me/safety',
      headers: authHeader(token),
      payload: payload as object,
    });

  it('stores safety acceptance', async () => {
    const { token } = await createUser(app);
    const res = await post(token, { accepted: true, answers: answers(), clearanceAcknowledged: false });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.safetyAcceptedAt).toMatch(ISO);
    expect(body.anyYes).toBe(false);
    expect(body.clearanceAcknowledged).toBe(false);
    expect(Object.keys(body).sort()).toEqual(['anyYes', 'clearanceAcknowledged', 'safetyAcceptedAt']);
  });

  it('requires clearance acknowledgment when any answer is yes', async () => {
    const { token } = await createUser(app);
    const yes = answers({ pregnant: true });
    for (const payload of [
      { accepted: true, answers: yes, clearanceAcknowledged: false },
      { accepted: true, answers: yes },
    ]) {
      const res = await post(token, payload);
      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('CLEARANCE_REQUIRED');
    }
    const ok = await post(token, { accepted: true, answers: yes, clearanceAcknowledged: true });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().anyYes).toBe(true);
    expect(ok.json().clearanceAcknowledged).toBe(true);
  });

  it('rejects incomplete safety input', async () => {
    const { token } = await createUser(app);
    const { pregnant: _omit, ...missing } = answers();
    const bad = [
      { accepted: false, answers: answers(), clearanceAcknowledged: false },
      { answers: answers(), clearanceAcknowledged: false },
      { accepted: true, answers: missing, clearanceAcknowledged: false },
      { accepted: true, answers: { ...answers(), pregnant: 'no' }, clearanceAcknowledged: false },
      { accepted: true, clearanceAcknowledged: false },
    ];
    for (const payload of bad) {
      const res = await post(token, payload);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    }
    const profile = await app.inject({ method: 'GET', url: '/api/me/profile', headers: authHeader(token) });
    expect(profile.json().safetyAcceptedAt).toBeNull();
  });
});

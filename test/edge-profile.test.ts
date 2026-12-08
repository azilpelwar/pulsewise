// @covers profile, safety, auth
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser, emailCode } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

const valid = {
  displayName: 'Ana',
  experience: 'beginner',
  goal: 'general_fitness',
  daysPerWeek: 3,
  sessionMinutes: 30,
};
const PROFILE_KEYS = [
  'displayName',
  'experience',
  'goal',
  'daysPerWeek',
  'sessionMinutes',
  'heightCm',
  'weightKg',
  'settings',
  'safetyAcceptedAt',
  'onboardingComplete',
].sort();

let app: FastifyInstance;
beforeAll(async () => {
  await resetDb();
  app = await makeApp({ REGISTRATION_MODE: 'open', RATE_LIMIT_MAX: '100000' });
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
const del = (token: string, payload: unknown) =>
  app.inject({ method: 'DELETE', url: '/api/me', headers: authHeader(token), payload: payload as object });

describe('PUT /api/me/profile: boundaries', () => {
  // docs/API.md: displayName 1–50 (trimmed), daysPerWeek int 2–5, sessionMinutes int 15–60,
  // heightCm int 120–220 or null, weightKg number 35–250 or null.
  const cases: [string, string, unknown, number][] = [
    ['displayName', '1 char', 'A', 200],
    ['displayName', '50 chars', 'n'.repeat(50), 200],
    ['displayName', '51 chars', 'n'.repeat(51), 400],
    ['displayName', 'empty', '', 400],
    ['displayName', 'whitespace only', '     ', 400],
    ['displayName', 'tabs and newlines only', '\t\n ', 400],
    ['displayName', 'number', 5, 400],
    ['displayName', 'null', null, 400],
    ['daysPerWeek', '1', 1, 400],
    ['daysPerWeek', '2', 2, 200],
    ['daysPerWeek', '5', 5, 200],
    ['daysPerWeek', '6', 6, 400],
    ['daysPerWeek', '0', 0, 400],
    ['daysPerWeek', 'negative', -3, 400],
    ['daysPerWeek', 'decimal', 2.5, 400],
    ['daysPerWeek', 'string', '3', 400],
    ['daysPerWeek', '2^31', 2 ** 31, 400],
    ['daysPerWeek', 'null', null, 400],
    ['sessionMinutes', '14', 14, 400],
    ['sessionMinutes', '15', 15, 200],
    ['sessionMinutes', '60', 60, 200],
    ['sessionMinutes', '61', 61, 400],
    ['sessionMinutes', 'decimal', 30.5, 400],
    ['sessionMinutes', '2^31', 2 ** 31, 400],
    ['heightCm', '119', 119, 400],
    ['heightCm', '120', 120, 200],
    ['heightCm', '220', 220, 200],
    ['heightCm', '221', 221, 400],
    ['heightCm', 'decimal', 170.5, 400],
    ['heightCm', 'negative', -170, 400],
    ['heightCm', 'null', null, 200],
    ['weightKg', '34.99', 34.99, 400],
    ['weightKg', '35', 35, 200],
    ['weightKg', '250', 250, 200],
    ['weightKg', '250.01', 250.01, 400],
    ['weightKg', 'negative', -70, 400],
    ['weightKg', 'zero', 0, 400],
    ['weightKg', 'string', '70', 400],
    ['weightKg', 'null', null, 200],
    ['experience', 'unknown enum', 'expert', 400],
    ['experience', 'wrong case', 'Beginner', 400],
    ['goal', 'unknown enum', 'weight_loss', 400],
    ['goal', 'empty', '', 400],
  ];
  it.each(cases)('%s %s -> %i', async (field, _label, value, status) => {
    const u = await createUser(app);
    const res = await put(u.token, { ...valid, [field]: value });
    expect(res.statusCode, JSON.stringify(res.json())).toBe(status);
    if (status === 400) {
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.json().error.details)).toBe(true);
    }
  });

  it('accepts a null or omitted optional height and weight and returns null', async () => {
    const u = await createUser(app);
    const res = await put(u.token, { ...valid, heightCm: null, weightKg: null });
    expect(res.json().heightCm).toBeNull();
    expect(res.json().weightKg).toBeNull();
    const res2 = await put(u.token, valid);
    expect(res2.json().heightCm).toBeNull();
  });

  it('rejects Infinity and non-finite numbers sent as JSON overflow', async () => {
    const u = await createUser(app);
    const res = await app.inject({
      method: 'PUT',
      url: '/api/me/profile',
      headers: { ...authHeader(u.token), 'content-type': 'application/json' },
      payload:
        '{"displayName":"A","experience":"beginner","goal":"strength","daysPerWeek":3,"sessionMinutes":30,"weightKg":1e999}',
    });
    expect(res.statusCode).toBe(400);
  });

  it('trims the display name and keeps unicode, markup and emoji verbatim as text', async () => {
    const u = await createUser(app);
    for (const name of ['Zoë 日本語', '<b>Ana</b>', "O'Brien; DROP TABLE users;--", '🙂'.repeat(25)]) {
      const res = await put(u.token, { ...valid, displayName: `  ${name}  ` });
      expect(res.statusCode, name).toBe(200);
      expect(res.json().displayName).toBe(name);
      expect((await get(u.token)).json().displayName).toBe(name);
    }
  });

  it('rounds weightKg to the stored 2 decimals (numeric(5,2)) and returns a JSON number', async () => {
    // Chosen: the DB column is numeric(5,2) (DM-4); more decimals are rounded half away from zero, not rejected.
    const u = await createUser(app);
    const a = await put(u.token, { ...valid, weightKg: 70.555 });
    expect(a.statusCode).toBe(200);
    expect(a.json().weightKg).toBe(70.56);
    const b = await put(u.token, { ...valid, weightKg: 249.999 });
    expect(b.json().weightKg).toBe(250);
    const c = await put(u.token, { ...valid, weightKg: 35.004 });
    expect(c.json().weightKg).toBe(35);
    expect(typeof (await get(u.token)).json().weightKg).toBe('number');
  });

  it('rejects empty, array, null and malformed bodies', async () => {
    const u = await createUser(app);
    for (const body of [{}, [], null, 'x', 7]) {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/me/profile',
        headers: { ...authHeader(u.token), 'content-type': 'application/json' },
        payload: JSON.stringify(body),
      });
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    const noBody = await app.inject({ method: 'PUT', url: '/api/me/profile', headers: authHeader(u.token) });
    expect(noBody.statusCode).toBe(400);
  });

  it('is idempotent and never lets the client set server-controlled fields', async () => {
    const u = await createUser(app);
    const body = {
      ...valid,
      safetyAcceptedAt: '2020-01-01T00:00:00.000Z',
      onboardingComplete: true,
      userId: '00000000-0000-0000-0000-000000000000',
      user_id: '00000000-0000-0000-0000-000000000000',
    };
    const a = await put(u.token, body);
    const b = await put(u.token, body);
    expect(a.json()).toEqual(b.json());
    expect(Object.keys(a.json()).sort()).toEqual(PROFILE_KEYS);
    expect(a.json().safetyAcceptedAt).toBeNull();
    expect(a.json().onboardingComplete).toBe(false);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM profiles WHERE user_id = $1', [
      u.user.id,
    ]);
    expect(rows[0].n).toBe(1);
  });

  it('keeps the last write and a valid row when 20 PUTs race', async () => {
    const u = await createUser(app);
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        put(u.token, { ...valid, displayName: `Name ${i}`, daysPerWeek: 2 + (i % 4) }),
      ),
    );
    for (const r of results) expect(r.statusCode).toBe(200);
    const final = (await get(u.token)).json();
    expect(final.displayName).toMatch(/^Name \d+$/);
    const i = Number(final.displayName.slice(5));
    expect(final.daysPerWeek).toBe(2 + (i % 4)); // one write's fields, never a mix
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM profiles WHERE user_id = $1', [
      u.user.id,
    ]);
    expect(rows[0].n).toBe(1);
  });
});

describe('PUT /api/me/profile: settings', () => {
  const withSettings = (settings: unknown) => ({ ...valid, settings });

  it('accepts a serialised size of exactly 8192 bytes and rejects 8193', async () => {
    // docs/API.md: settings ≤ 8 KB serialised
    const u = await createUser(app);
    const sized = (n: number) => {
      const base = JSON.stringify({ junk: '' }).length; // {"junk":""}
      return { junk: 'x'.repeat(n - base) };
    };
    expect(JSON.stringify(sized(8192))).toHaveLength(8192);
    expect((await put(u.token, withSettings(sized(8192)))).statusCode).toBe(200);
    expect((await put(u.token, withSettings(sized(8193)))).statusCode).toBe(400);
  });

  it('rejects null, array and scalar settings; {} resets, omitted keeps', async () => {
    const u = await createUser(app);
    for (const s of [null, [], 'x', 5, true]) {
      expect((await put(u.token, withSettings(s))).statusCode, JSON.stringify(s)).toBe(400);
    }
    await put(u.token, withSettings({ camera: { mirror: true } }));
    expect((await put(u.token, valid)).json().settings).toEqual({ camera: { mirror: true } });
    expect((await put(u.token, withSettings({}))).json().settings).toEqual({});
  });

  it('bounds known setting values', async () => {
    const u = await createUser(app);
    const bad: unknown[] = [
      { voice: { volume: 1.01 } },
      { voice: { volume: -0.01 } },
      { voice: { volume: '0.5' } },
      { voice: { muted: 'yes' } },
      { voice: { voiceName: 'v'.repeat(101) } },
      { developer: { modelVariant: 'huge' } },
      { exercise: { pushupVariant: 'wall' } },
      { camera: { mirror: 1 } },
      { voice: 'loud' },
    ];
    for (const s of bad)
      expect((await put(u.token, withSettings(s))).statusCode, JSON.stringify(s)).toBe(400);
    const ok = await put(
      u.token,
      withSettings({ voice: { volume: 0, voiceName: 'v'.repeat(100) }, developer: { modelVariant: 'full' } }),
    );
    expect(ok.statusCode).toBe(200);
    expect((await put(u.token, withSettings({ voice: { volume: 1 } }))).statusCode).toBe(200);
    expect((await put(u.token, withSettings({ voice: { voiceName: null } }))).statusCode).toBe(200);
  });

  it('strips unknown keys at every level and does not pollute the prototype', async () => {
    const u = await createUser(app);
    const res = await app.inject({
      method: 'PUT',
      url: '/api/me/profile',
      headers: { ...authHeader(u.token), 'content-type': 'application/json' },
      payload: JSON.stringify({
        ...valid,
        settings: {
          __proto__: { admin: true },
          constructor: { x: 1 },
          voice: { muted: true, extra: 1 },
          other: 1,
        },
      }),
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().settings).toEqual({ voice: { muted: true } });
    expect(({} as Record<string, unknown>).admin).toBeUndefined();
  });
});

describe('GET /api/me/profile: states and contract', () => {
  it('has every documented key with null defaults for a brand-new user', async () => {
    const u = await createUser(app);
    const res = await get(u.token);
    expect(Object.keys(res.json()).sort()).toEqual(PROFILE_KEYS);
    expect(res.json().settings).toEqual({});
    expect(res.json().onboardingComplete).toBe(false);
  });

  it('is 401 for a token whose account was deleted', async () => {
    const u = await createUser(app);
    expect((await del(u.token, { code: await emailCode(app, u.user.email) })).statusCode).toBe(204);
    expect((await get(u.token)).statusCode).toBe(401);
    expect((await put(u.token, valid)).statusCode).toBe(401);
  });
});

describe('DELETE /api/me: states and boundaries', () => {
  it('rejects a missing, malformed or password body with 400 and keeps the account', async () => {
    const u = await createUser(app);
    for (const body of [
      {},
      { password: 'Passw0rd!' },
      { code: '' },
      { code: 123456 },
      { code: '12345' },
      { code: '1234567' },
      { code: 'abcdef' },
      null,
    ]) {
      const res = await app.inject({
        method: 'DELETE',
        url: '/api/me',
        headers: { ...authHeader(u.token), 'content-type': 'application/json' },
        payload: JSON.stringify(body),
      });
      expect(res.statusCode, JSON.stringify(body)).toBe(400);
    }
    const noBody = await app.inject({ method: 'DELETE', url: '/api/me', headers: authHeader(u.token) });
    expect(noBody.statusCode).toBe(400);
    expect((await get(u.token)).statusCode).toBe(200);
  });

  it('is 401 on the second delete and the old refresh cookie stops working', async () => {
    const u = await createUser(app);
    const code = await emailCode(app, u.user.email);
    const first = await del(u.token, { code });
    expect(first.statusCode).toBe(204);
    expect(first.body).toBe('');
    const second = await del(u.token, { code });
    expect(second.statusCode).toBe(401);
    expect(second.json().error.code).toBe('UNAUTHENTICATED');
    const refresh = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      remoteAddress: '198.18.5.5',
      headers: { cookie: u.cookie, 'content-type': 'application/json' },
      payload: '',
    });
    expect(refresh.statusCode).toBe(401);
  });

  it('removes every owned row, including after a profile and safety acceptance', async () => {
    const u = await createUser(app);
    await put(u.token, valid);
    await app.inject({
      method: 'POST',
      url: '/api/me/safety',
      headers: authHeader(u.token),
      payload: {
        accepted: true,
        answers: {
          heartCondition: false,
          chestPain: false,
          dizziness: false,
          boneJointProblem: false,
          bloodPressureMedication: false,
          otherReason: false,
          pregnant: false,
        },
      },
    });
    expect((await del(u.token, { code: await emailCode(app, u.user.email) })).statusCode).toBe(204);
    for (const t of ['profiles', 'safety_acceptances']) {
      const { rows } = await testPool().query(`SELECT count(*)::int AS n FROM ${t} WHERE user_id = $1`, [
        u.user.id,
      ]);
      expect(rows[0].n, t).toBe(0);
    }
  });

  it('never errors with 5xx when 5 deletes race: at least one 204, the rest 204 or 401', async () => {
    const u = await createUser(app);
    const code = await emailCode(app, u.user.email);
    const res = await Promise.all(Array.from({ length: 5 }, () => del(u.token, { code })));
    const codes = res.map((r) => r.statusCode);
    expect(
      codes.every((c) => c === 204 || c === 401),
      codes.join(),
    ).toBe(true);
    expect(codes).toContain(204);
  });
});

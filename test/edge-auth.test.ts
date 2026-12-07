// @covers auth, profile
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser, randomIp, uniqueEmail } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

let app: FastifyInstance;

beforeAll(async () => {
  await resetDb();
  app = await makeApp({ REGISTRATION_MODE: 'open', RATE_LIMIT_MAX: '100000' });
});
afterAll(async () => {
  await app.close();
  await closeTestPool();
});

const register = (payload: unknown, ip = randomIp()) =>
  app.inject({ method: 'POST', url: '/api/auth/register', remoteAddress: ip, payload: payload as object });
const login = (payload: unknown, ip = randomIp()) =>
  app.inject({ method: 'POST', url: '/api/auth/login', remoteAddress: ip, payload: payload as object });

const errCode = (res: { json: () => unknown }) => (res.json() as { error: { code: string } }).error.code;

/** An email of exactly `len` characters (local part 64, then 63-char labels). */
function emailOfLength(len: number): string {
  const local = `u${Math.random().toString(36).slice(2, 10)}`.padEnd(64, 'a');
  let rest = len - local.length - 1; // '@'
  const labels: string[] = [];
  while (rest > 0) {
    // each label: up to 63 chars, joined by '.', last label ends with 'com'
    const take = Math.min(63, rest);
    labels.push('b'.repeat(take));
    rest -= take + 1;
  }
  const domain = labels.join('.');
  const email = `${local}@${domain.slice(0, -3)}com`;
  return email;
}

describe('POST /api/auth/register: boundaries', () => {
  it('accepts a password of exactly 8 and exactly 128 characters, rejects 7 and 129', async () => {
    // SPEC FR-1 / docs/API.md: password 8–128
    for (const [len, status] of [
      [7, 400],
      [8, 201],
      [128, 201],
      [129, 400],
    ] as const) {
      const res = await register({ email: uniqueEmail('pw'), password: 'p'.repeat(len) });
      expect(res.statusCode, `len ${len}`).toBe(status);
      if (status === 400) expect(errCode(res)).toBe('VALIDATION_ERROR');
    }
  });

  it('accepts whitespace-only and unicode passwords of valid length and logs in with them', async () => {
    // Chosen: passwords are never trimmed or normalised; only the length rule applies.
    for (const password of ['        ', '密码密码密码密码', 'pässwörd-ünï']) {
      const email = uniqueEmail('uni');
      expect((await register({ email, password })).statusCode).toBe(201);
      expect((await login({ email, password })).statusCode).toBe(200);
      expect((await login({ email, password: `${password} ` })).statusCode).toBe(401);
    }
  });

  it('rejects an empty password and an empty or whitespace-only email', async () => {
    for (const body of [
      { email: uniqueEmail(), password: '' },
      { email: '', password: 'Passw0rd!' },
      { email: '   ', password: 'Passw0rd!' },
    ])
      expect((await register(body)).statusCode).toBe(400);
  });

  it('enforces the 254 character email limit', async () => {
    // docs/API.md: email string ≤254 valid
    const ok = emailOfLength(254);
    expect(ok.length).toBe(254);
    const res = await register({ email: ok, password: 'Passw0rd!' });
    expect(res.statusCode).toBe(201);
    const tooLong = emailOfLength(255);
    expect(tooLong.length).toBe(255);
    expect((await register({ email: tooLong, password: 'Passw0rd!' })).statusCode).toBe(400);
  });

  it('rejects malformed email shapes', async () => {
    for (const email of [
      'plain',
      'a@',
      '@b.com',
      'a b@c.com',
      'a@@b.com',
      'a@b..com',
      'a@b.c\nom',
      '<x>@b.com',
    ]) {
      const res = await register({ email, password: 'Passw0rd!' });
      expect(res.statusCode, email).toBe(400);
    }
  });

  it('trims and lower-cases the email, and a padded or upper-case login finds it', async () => {
    // docs/API.md: email stored lower-case
    const base = uniqueEmail('Case');
    const res = await register({ email: `  ${base.toUpperCase()}  `, password: 'Passw0rd!' });
    expect(res.statusCode).toBe(201);
    expect(res.json().user.email).toBe(base.toLowerCase());
    expect((await login({ email: ` ${base} `, password: 'Passw0rd!' })).statusCode).toBe(200);
    expect((await register({ email: base.toLowerCase(), password: 'Passw0rd!' })).statusCode).toBe(409);
  });

  it('rejects wrong types and non-object bodies with 400, never 500', async () => {
    const bodies: unknown[] = [
      { email: 123, password: 'Passw0rd!' },
      { email: uniqueEmail(), password: null },
      { email: uniqueEmail(), password: ['Passw0rd!'] },
      { email: { $ne: 1 }, password: 'Passw0rd!' },
      [],
      'text',
      null,
      {},
    ];
    for (const b of bodies) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/register',
        remoteAddress: randomIp(),
        headers: { 'content-type': 'application/json' },
        payload: JSON.stringify(b),
      });
      expect(res.statusCode, JSON.stringify(b)).toBe(400);
      expect(errCode(res)).toBe('VALIDATION_ERROR');
    }
    const malformed = await app.inject({
      method: 'POST',
      url: '/api/auth/register',
      remoteAddress: randomIp(),
      headers: { 'content-type': 'application/json' },
      payload: '{"email": ',
    });
    expect(malformed.statusCode).toBe(400);
  });

  it('bounds the invite code field: 64 characters pass validation, 65 and non-strings are 400', async () => {
    // docs/API.md: inviteCode string ≤64 | null. Open mode ignores the code.
    for (const [code, status] of [
      ['x'.repeat(64), 201],
      ['x'.repeat(65), 400],
      [12345, 400],
      [null, 201],
      ['   ', 201],
    ] as const) {
      const res = await register({ email: uniqueEmail('inv'), password: 'Passw0rd!', inviteCode: code });
      expect(res.statusCode, String(code)).toBe(status);
    }
  });

  it('returns exactly token and user{id,email,createdAt} and never a hash or extra field', async () => {
    const res = await register({
      email: uniqueEmail('shape'),
      password: 'Passw0rd!',
      role: 'admin',
      id: 'x',
    });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['token', 'user']);
    expect(Object.keys(body.user).sort()).toEqual(['createdAt', 'email', 'id']);
    expect(res.body).not.toMatch(/scrypt|password/i);
    const login1 = await login({ email: body.user.email, password: 'Passw0rd!' });
    expect(Object.keys(login1.json()).sort()).toEqual(['token', 'user']);
    expect(Object.keys(login1.json().user).sort()).toEqual(['createdAt', 'email', 'id']);
  });

  it('creates exactly one account when 20 registrations for one email race (EMAIL_TAKEN for the rest)', async () => {
    // SPEC: email unique; docs/API.md 409 EMAIL_TAKEN
    const email = uniqueEmail('race');
    const results = await Promise.all(
      Array.from({ length: 20 }, () => register({ email, password: 'Passw0rd!' })),
    );
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 201)).toHaveLength(1);
    expect(codes.filter((c) => c === 409)).toHaveLength(19);
    const { rows } = await testPool().query('SELECT 1 FROM users WHERE email = $1', [email]);
    expect(rows).toHaveLength(1);
  });

  it('answers 405-like methods and a GET on the endpoint with the standard 404 shape', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/auth/register' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found', details: [] } });
  });
});

describe('POST /api/auth/login: boundaries', () => {
  it('rejects empty, too short, too long and missing credentials with 400', async () => {
    for (const body of [
      { email: 'a@b.com' },
      { password: 'Passw0rd!' },
      { email: 'a@b.com', password: '' },
      { email: 'a@b.com', password: 'p'.repeat(129) },
      { email: '', password: 'Passw0rd!' },
      { email: 'x'.repeat(255) + '@b.com', password: 'Passw0rd!' },
      {},
    ])
      expect((await login(body)).statusCode).toBe(400);
  });

  it('answers 401 with an identical body for an unknown email and a wrong password of the same shape', async () => {
    const u = await createUser(app);
    const a = await login({ email: u.user.email, password: 'wrong-password' });
    const b = await login({ email: uniqueEmail('nobody'), password: 'wrong-password' });
    expect(a.statusCode).toBe(401);
    expect(b.statusCode).toBe(401);
    expect(a.json()).toEqual(b.json());
  });

  it('counts 20 parallel logins on one email exactly: 10 allowed, 10 RATE_LIMITED (AB-4)', async () => {
    // docs/API.md: every attempt counts: 10 per 15 min per email
    const u = await createUser(app);
    const res = await Promise.all(
      Array.from({ length: 20 }, () => login({ email: u.user.email, password: u.password })),
    );
    expect(res.filter((r) => r.statusCode === 200)).toHaveLength(10);
    const limited = res.filter((r) => r.statusCode === 429);
    expect(limited).toHaveLength(10);
    expect(limited[0]!.json().error.code).toBe('RATE_LIMITED');
    expect(limited[0]!.json().error.details[0].retryAfterSeconds).toBeGreaterThan(0);
  });
});

describe('POST /api/auth/refresh and tokens: states', () => {
  it('refuses a refresh for a user deleted after the token was issued', async () => {
    const u = await createUser(app);
    const del = await app.inject({
      method: 'DELETE',
      url: '/api/me',
      headers: authHeader(u.token),
      payload: { password: u.password },
    });
    expect(del.statusCode).toBe(204);
    const res = await app.inject({ method: 'POST', url: '/api/auth/refresh', headers: authHeader(u.token) });
    expect(res.statusCode).toBe(401);
    expect(errCode(res)).toBe('UNAUTHENTICATED');
  });

  it('returns only { token } from refresh, and the new token works', async () => {
    const u = await createUser(app);
    const res = await app.inject({ method: 'POST', url: '/api/auth/refresh', headers: authHeader(u.token) });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json())).toEqual(['token']);
    const me = await app.inject({
      method: 'GET',
      url: '/api/me/profile',
      headers: authHeader(res.json().token),
    });
    expect(me.statusCode).toBe(200);
  });

  it('rejects malformed Authorization headers with 401', async () => {
    for (const authorization of [
      '',
      'Bearer',
      'Bearer ',
      'Bearer a.b.c',
      'Token abc',
      'Bearer ' + 'x'.repeat(5000),
    ]) {
      const res = await app.inject({ method: 'POST', url: '/api/auth/refresh', headers: { authorization } });
      expect(res.statusCode, authorization.slice(0, 20)).toBe(401);
    }
  });

  it('lets a deleted account register again with the same email', async () => {
    const email = uniqueEmail('again');
    const first = await createUser(app, { email });
    await app.inject({
      method: 'DELETE',
      url: '/api/me',
      headers: authHeader(first.token),
      payload: { password: first.password },
    });
    const second = await register({ email, password: 'Another-Passw0rd' });
    expect(second.statusCode).toBe(201);
    expect(second.json().user.id).not.toBe(first.user.id);
    expect((await login({ email, password: first.password })).statusCode).toBe(401);
  });
});

describe('GET /api/config', () => {
  it('returns exactly appName and registrationMode and ignores query strings and methods', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/config?limit=0&x=1' });
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json()).sort()).toEqual(['appName', 'registrationMode']);
    const post = await app.inject({ method: 'POST', url: '/api/config', payload: {} });
    expect(post.statusCode).toBe(404);
    expect(post.json().error.code).toBe('NOT_FOUND');
  });
});

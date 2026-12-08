// @covers auth, profile
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, outboxOf } from './helpers/app.js';
import { authHeader, createUser, emailCode, randomIp, uniqueEmail } from './helpers/auth.js';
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

const start = (payload: unknown, ip = randomIp()) =>
  app.inject({ method: 'POST', url: '/api/auth/email/start', remoteAddress: ip, payload: payload as object });
const verify = (payload: unknown, ip = randomIp()) =>
  app.inject({
    method: 'POST',
    url: '/api/auth/email/verify',
    remoteAddress: ip,
    payload: payload as object,
  });
/** Start + verify with the emailed code. */
async function signIn(email: string) {
  const ip = randomIp();
  expect((await start({ email }, ip)).statusCode).toBe(202);
  return verify({ email, code: outboxOf(app)!.codeFor(email.trim().toLowerCase()) }, ip);
}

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

describe('POST /api/auth/email/start and /verify: boundaries', () => {
  it('enforces the 254 character email limit', async () => {
    // docs/API.md: email string ≤254 valid
    const ok = emailOfLength(254);
    expect(ok.length).toBe(254);
    const res = await signIn(ok);
    expect(res.statusCode).toBe(200);
    const tooLong = emailOfLength(255);
    expect(tooLong.length).toBe(255);
    expect((await start({ email: tooLong })).statusCode).toBe(400);
  });

  it('rejects malformed email shapes', async () => {
    for (const email of [
      '',
      '   ',
      'plain',
      'a@',
      '@b.com',
      'a b@c.com',
      'a@@b.com',
      'a@b..com',
      'a@b.c\nom',
      '<x>@b.com',
    ]) {
      const res = await start({ email });
      expect(res.statusCode, email).toBe(400);
      expect(errCode(res)).toBe('VALIDATION_ERROR');
    }
  });

  it('trims and lower-cases the email, and a padded or upper-case sign-in finds the same account', async () => {
    // docs/API.md: email stored lower-case
    const base = uniqueEmail('Case');
    const first = await signIn(`  ${base.toUpperCase()}  `);
    expect(first.statusCode).toBe(200);
    expect(first.json().user.email).toBe(base.toLowerCase());
    expect(first.json().created).toBe(true);
    const again = await signIn(` ${base} `);
    expect(again.json()).toMatchObject({ created: false, user: { id: first.json().user.id } });
  });

  it('rejects wrong types and non-object bodies with 400, never 500', async () => {
    const bodies: unknown[] = [
      { email: 123 },
      { email: { $ne: 1 } },
      { email: ['a@b.com'] },
      [],
      'text',
      null,
      {},
    ];
    for (const url of ['/api/auth/email/start', '/api/auth/email/verify']) {
      for (const b of bodies) {
        const res = await app.inject({
          method: 'POST',
          url,
          remoteAddress: randomIp(),
          headers: { 'content-type': 'application/json' },
          payload: JSON.stringify(b),
        });
        expect(res.statusCode, `${url} ${JSON.stringify(b)}`).toBe(400);
        expect(errCode(res)).toBe('VALIDATION_ERROR');
      }
      const malformed = await app.inject({
        method: 'POST',
        url,
        remoteAddress: randomIp(),
        headers: { 'content-type': 'application/json' },
        payload: '{"email": ',
      });
      expect(malformed.statusCode).toBe(400);
    }
  });

  it('bounds the invite code field: 64 characters pass validation, 65 and non-strings are 400', async () => {
    // docs/API.md: inviteCode string ≤64 | null. Open mode ignores the code.
    for (const [code, status] of [
      ['x'.repeat(64), 202],
      ['x'.repeat(65), 400],
      [12345, 400],
      [null, 202],
      ['   ', 202],
    ] as const) {
      const res = await start({ email: uniqueEmail('inv'), inviteCode: code });
      expect(res.statusCode, String(code)).toBe(status);
    }
  });

  it('returns exactly token, user{id,email,createdAt} and created, never a hash or extra field', async () => {
    const email = uniqueEmail('shape');
    const ip = randomIp();
    await start({ email, role: 'admin', id: 'x' }, ip);
    const res = await verify({ email, code: outboxOf(app)!.codeFor(email), role: 'admin', id: 'x' }, ip);
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['created', 'token', 'user']);
    expect(Object.keys(body.user).sort()).toEqual(['createdAt', 'email', 'id']);
    expect(res.body).not.toMatch(/scrypt|password|code_hmac/i);
  });

  it('answers a GET on the removed register and login endpoints with the standard 404 shape', async () => {
    for (const url of ['/api/auth/register', '/api/auth/login']) {
      for (const method of ['GET', 'POST'] as const) {
        const res = await app.inject({ method, url, payload: method === 'POST' ? {} : undefined });
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found', details: [] } });
      }
    }
  });
});

describe('POST /api/auth/refresh and tokens: states', () => {
  const refreshWith = (cookie: string) =>
    app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      remoteAddress: randomIp(),
      headers: { cookie, 'content-type': 'application/json' },
      payload: '',
    });

  it('refuses a refresh for a user deleted after the cookie was issued', async () => {
    const u = await createUser(app);
    const del = await app.inject({
      method: 'DELETE',
      url: '/api/me',
      headers: authHeader(u.token),
      payload: { code: await emailCode(app, u.user.email) },
    });
    expect(del.statusCode).toBe(204);
    const res = await refreshWith(u.cookie);
    expect(res.statusCode).toBe(401);
    expect(errCode(res)).toBe('UNAUTHENTICATED');
  });

  it('returns { token, user } from a cookie refresh, and the new token works', async () => {
    const u = await createUser(app);
    const res = await refreshWith(u.cookie);
    expect(res.statusCode).toBe(200);
    expect(Object.keys(res.json()).sort()).toEqual(['token', 'user']);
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

  it('lets a deleted account sign in again with the same email as a new account', async () => {
    const email = uniqueEmail('again');
    const first = await createUser(app, { email });
    const del = await app.inject({
      method: 'DELETE',
      url: '/api/me',
      headers: authHeader(first.token),
      payload: { code: await emailCode(app, email) },
    });
    expect(del.statusCode).toBe(204);
    const second = await signIn(email);
    expect(second.statusCode).toBe(200);
    expect(second.json().created).toBe(true);
    expect(second.json().user.id).not.toBe(first.user.id);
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

// @covers auth
import { createHash, createHmac, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashPassword, verifyPassword } from '../src/modules/auth/service.js';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser, decodeJwt, randomIp, uniqueEmail } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{3})?Z$/;
// Invite codes as the script makes them: upper-case base32-like characters.
const newCode = (prefix: string) => `${prefix}${randomUUID().replace(/-/g, '').toUpperCase()}`;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let openApp: FastifyInstance;
let inviteApp: FastifyInstance;
let closedApp: FastifyInstance;

beforeAll(async () => {
  await resetDb();
  openApp = await makeApp({ REGISTRATION_MODE: 'open' });
  inviteApp = await makeApp({ REGISTRATION_MODE: 'invite' });
  closedApp = await makeApp({ REGISTRATION_MODE: 'closed' });
});

afterAll(async () => {
  await openApp.close();
  await inviteApp.close();
  await closedApp.close();
  await closeTestPool();
});

function register(app: FastifyInstance, payload: unknown, ip = randomIp()) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/register',
    remoteAddress: ip,
    payload: payload as object,
  });
}

function login(app: FastifyInstance, payload: unknown, ip = randomIp()) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/login',
    remoteAddress: ip,
    payload: payload as object,
  });
}

function refresh(app: FastifyInstance, token?: string) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/refresh',
    remoteAddress: randomIp(),
    headers: token === undefined ? {} : authHeader(token),
  });
}

async function insertInvite(code: string, maxUses: number, uses: number, expiresAt: Date) {
  await testPool().query(
    'INSERT INTO invite_codes (code_hash, max_uses, uses, expires_at) VALUES ($1, $2, $3, $4)',
    [sha256(code), maxUses, uses, expiresAt],
  );
}

async function inviteUses(code: string): Promise<number> {
  const { rows } = await testPool().query<{ uses: number }>(
    'SELECT uses FROM invite_codes WHERE code_hash = $1',
    [sha256(code)],
  );
  return rows[0]!.uses;
}

describe('GET /api/config', () => {
  it('returns the app name and the registration mode of this instance', async () => {
    for (const [app, mode] of [
      [openApp, 'open'],
      [inviteApp, 'invite'],
      [closedApp, 'closed'],
    ] as const) {
      const res = await app.inject({ method: 'GET', url: '/api/config' });
      expect(res.statusCode).toBe(200);
      expect(res.json()).toEqual({ appName: 'Health', registrationMode: mode });
    }
  });
});

describe('POST /api/auth/register', () => {
  it('registers a user in open mode', async () => {
    const local = `Ana.Mixed-${randomUUID()}`;
    const res = await register(openApp, { email: `${local}@Example.COM`, password: '12345678' });
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(['token', 'user']);
    expect(Object.keys(body.user).sort()).toEqual(['createdAt', 'email', 'id']);
    expect(body.user.id).toMatch(UUID);
    expect(body.user.email).toBe(`${local}@example.com`.toLowerCase());
    expect(body.user.createdAt).toMatch(ISO);
    expect(typeof body.token).toBe('string');

    const payload = decodeJwt(body.token);
    expect(payload.sub).toBe(body.user.id);
    expect(typeof payload.authTime).toBe('number');
    expect((payload.exp as number) - (payload.iat as number)).toBe(3600);

    const { rows } = await testPool().query('SELECT email, password_hash FROM users WHERE id = $1', [
      body.user.id,
    ]);
    expect(rows[0].email).toBe(body.user.email);
    expect(rows[0].password_hash).not.toContain('12345678');
    expect(rows[0].password_hash).toMatch(/^scrypt\$/);

    // A 128-character password is the longest accepted.
    const long = await register(openApp, { email: uniqueEmail(), password: 'x'.repeat(128) });
    expect(long.statusCode).toBe(201);
  });

  it('rejects a duplicate email case-insensitively', async () => {
    const email = uniqueEmail('dup');
    expect((await register(openApp, { email, password: 'Passw0rd!' })).statusCode).toBe(201);
    const res = await register(openApp, { email: email.toUpperCase(), password: 'Other-pass1' });
    expect(res.statusCode).toBe(409);
    expect(res.json()).toEqual({ error: { code: 'EMAIL_TAKEN', message: expect.any(String), details: [] } });
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM users WHERE email = $1', [email]);
    expect(rows[0].n).toBe(1);
  });

  it('rejects invalid registration input', async () => {
    const cases: unknown[] = [
      { email: uniqueEmail(), password: '1234567' },
      { email: uniqueEmail(), password: 'x'.repeat(129) },
      { email: 'not-an-email', password: 'Passw0rd!' },
      { email: `${'a'.repeat(250)}@example.com`, password: 'Passw0rd!' },
      { password: 'Passw0rd!' },
      { email: uniqueEmail() },
      { email: uniqueEmail(), password: 12345678 },
      { email: uniqueEmail(), password: 'Passw0rd!', inviteCode: 'x'.repeat(65) },
    ];
    for (const payload of cases) {
      const res = await register(openApp, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
      expect(Array.isArray(res.json().error.details)).toBe(true);
    }
    const malformed = await openApp.inject({
      method: 'POST',
      url: '/api/auth/register',
      headers: { 'content-type': 'application/json' },
      payload: '{"email":',
    });
    expect(malformed.statusCode).toBe(400);
    expect(malformed.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('enforces invite codes in invite mode', async () => {
    const now = Date.now();
    const valid = newCode('VALID');
    const expired = newCode('EXPIRED');
    const usedUp = newCode('USEDUP');
    await insertInvite(valid, 2, 0, new Date(now + 86_400_000));
    await insertInvite(expired, 5, 0, new Date(now - 60_000));
    await insertInvite(usedUp, 1, 1, new Date(now + 86_400_000));

    for (const inviteCode of [undefined, '', '   ']) {
      const res = await register(inviteApp, { email: uniqueEmail(), password: 'Passw0rd!', inviteCode });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('INVITE_REQUIRED');
    }

    const messages = new Set<string>();
    for (const inviteCode of [newCode('UNKNOWN'), expired, usedUp]) {
      const res = await register(inviteApp, { email: uniqueEmail(), password: 'Passw0rd!', inviteCode });
      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe('INVITE_INVALID');
      messages.add(res.json().error.message);
    }
    expect(messages.size).toBe(1);
    expect(await inviteUses(expired)).toBe(0);
    expect(await inviteUses(usedUp)).toBe(1);

    const ok = await register(inviteApp, { email: uniqueEmail(), password: 'Passw0rd!', inviteCode: valid });
    expect(ok.statusCode).toBe(201);
    expect(await inviteUses(valid)).toBe(1);

    // A taken email does not burn a use (D-12).
    const taken = await createUser(openApp);
    const dup = await register(inviteApp, {
      email: taken.user.email,
      password: 'Passw0rd!',
      inviteCode: valid,
    });
    expect(dup.statusCode).toBe(409);
    expect(await inviteUses(valid)).toBe(1);

    // Codes are matched case-insensitively with surrounding spaces ignored; the second use is the last.
    const second = await register(inviteApp, {
      email: uniqueEmail(),
      password: 'Passw0rd!',
      inviteCode: `  ${valid.toLowerCase()} `,
    });
    expect(second.statusCode).toBe(201);
    expect(await inviteUses(valid)).toBe(2);
    const third = await register(inviteApp, {
      email: uniqueEmail(),
      password: 'Passw0rd!',
      inviteCode: valid,
    });
    expect(third.statusCode).toBe(422);
    expect(third.json().error.code).toBe('INVITE_INVALID');
    expect(await inviteUses(valid)).toBe(2);
  });

  it('rejects registration but allows login in closed mode', async () => {
    const existing = await createUser(openApp);
    const res = await register(closedApp, { email: uniqueEmail(), password: 'Passw0rd!' });
    expect(res.statusCode).toBe(403);
    expect(res.json()).toEqual({
      error: { code: 'REGISTRATION_CLOSED', message: expect.any(String), details: [] },
    });

    const ok = await login(closedApp, { email: existing.user.email, password: existing.password });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user).toEqual(existing.user);
  });

  it('redeems a single-use invite exactly once under concurrency', async () => {
    const code = newCode('RACE');
    await insertInvite(code, 1, 0, new Date(Date.now() + 86_400_000));
    const emails = Array.from({ length: 20 }, () => uniqueEmail('race'));
    const results = await Promise.all(
      emails.map((email) => register(inviteApp, { email, password: 'Passw0rd!', inviteCode: code })),
    );
    const statuses = results.map((r) => r.statusCode);
    expect(statuses.filter((s) => s === 201)).toHaveLength(1);
    expect(statuses.filter((s) => s === 422)).toHaveLength(19);
    expect(await inviteUses(code)).toBe(1);
    const { rows } = await testPool().query(
      'SELECT count(*)::int AS n FROM users WHERE email = ANY($1::text[])',
      [emails],
    );
    expect(rows[0].n).toBe(1);
  });

  it('limits registrations per IP', async () => {
    let clock = Date.parse('2026-12-07T10:20:00.000Z');
    const app = await makeApp({ REGISTRATION_MODE: 'open' }, { now: () => new Date(clock) });
    try {
      const ip = randomIp();
      for (let i = 0; i < 5; i++) {
        const res = await register(app, { email: uniqueEmail('rl'), password: 'Passw0rd!' }, ip);
        expect(res.statusCode).toBe(201);
      }
      const sixth = await register(app, { email: uniqueEmail('rl'), password: 'Passw0rd!' }, ip);
      expect(sixth.statusCode).toBe(429);
      expect(sixth.json()).toEqual({
        error: { code: 'RATE_LIMITED', message: expect.any(String), details: [{ retryAfterSeconds: 2400 }] },
      });
      expect(sixth.headers['retry-after']).toBe('2400');

      // Another address is not affected.
      expect((await register(app, { email: uniqueEmail('rl'), password: 'Passw0rd!' })).statusCode).toBe(201);

      // The next UTC hour opens a new window.
      clock = Date.parse('2026-12-07T11:00:00.000Z');
      expect((await register(app, { email: uniqueEmail('rl'), password: 'Passw0rd!' }, ip)).statusCode).toBe(
        201,
      );
    } finally {
      await app.close();
    }
  });
});

describe('POST /api/auth/login', () => {
  it('logs in and hides which credential was wrong', async () => {
    const { user, password } = await createUser(openApp);

    const ok = await login(openApp, { email: user.email.toUpperCase(), password });
    expect(ok.statusCode).toBe(200);
    const body = ok.json();
    expect(Object.keys(body).sort()).toEqual(['token', 'user']);
    expect(body.user).toEqual(user);
    expect(decodeJwt(body.token).sub).toBe(user.id);
    expect((await refresh(openApp, body.token)).statusCode).toBe(200);

    const wrongPassword = await login(openApp, { email: user.email, password: 'Wrong-pass1' });
    const unknownEmail = await login(openApp, { email: uniqueEmail('nobody'), password });
    expect(wrongPassword.statusCode).toBe(401);
    expect(unknownEmail.statusCode).toBe(401);
    expect(wrongPassword.json()).toEqual({
      error: { code: 'INVALID_CREDENTIALS', message: expect.any(String), details: [] },
    });
    expect(unknownEmail.json()).toEqual(wrongPassword.json());

    for (const payload of [
      { email: user.email },
      { email: 'bad', password },
      { email: user.email, password: 'x'.repeat(129) },
    ]) {
      const res = await login(openApp, payload);
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('limits login attempts per email and IP', async () => {
    // Fixed clock so no 15-minute window boundary can fall inside the test.
    let clock = Date.parse('2026-12-07T11:05:00.000Z');
    const app = await makeApp({ REGISTRATION_MODE: 'open' }, { now: () => new Date(clock) });
    try {
      // Per email, from many addresses: every attempt counts, even a correct one after the limit.
      const { user, password } = await createUser(app);
      for (let i = 0; i < 10; i++) {
        const res = await login(app, { email: user.email, password: 'Wrong-pass1' });
        expect(res.statusCode).toBe(401);
      }
      const blocked = await login(app, { email: user.email.toUpperCase(), password });
      expect(blocked.statusCode).toBe(429);
      expect(blocked.json().error.code).toBe('RATE_LIMITED');
      const retry = blocked.json().error.details[0].retryAfterSeconds;
      expect(Number.isInteger(retry)).toBe(true);
      expect(retry).toBe(600);
      expect(blocked.headers['retry-after']).toBe(String(retry));

      // Per address, across many emails.
      const ip = randomIp();
      for (let i = 0; i < 10; i++) {
        const res = await login(app, { email: uniqueEmail('spray'), password: 'Wrong-pass1' }, ip);
        expect(res.statusCode).toBe(401);
      }
      const sprayed = await login(app, { email: uniqueEmail('spray'), password: 'Wrong-pass1' }, ip);
      expect(sprayed.statusCode).toBe(429);
      expect(sprayed.json().error.code).toBe('RATE_LIMITED');

      // The next window allows the right password again.
      clock += 600_000;
      const after = await login(app, { email: user.email, password });
      expect(after.statusCode).toBe(200);
    } finally {
      await app.close();
    }
  });

  it('derives the client IP from trusted proxy hops only', async () => {
    const clock = Date.parse('2026-12-07T12:10:00.000Z');
    const reg = (app: FastifyInstance, remoteAddress: string, xff: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/register',
        remoteAddress,
        headers: { 'x-forwarded-for': xff },
        payload: { email: uniqueEmail('xff'), password: 'Passw0rd!' },
      });

    // Default (0 hops): X-Forwarded-For is ignored, so changing it does not dodge the per-IP limit.
    const direct = await makeApp({ REGISTRATION_MODE: 'open' }, { now: () => new Date(clock) });
    try {
      const ip = randomIp();
      for (let i = 0; i < 5; i++) expect((await reg(direct, ip, randomIp())).statusCode).toBe(201);
      expect((await reg(direct, ip, randomIp())).statusCode).toBe(429);
    } finally {
      await direct.close();
    }

    // 1 hop (behind nginx): the address nginx appended is the client; earlier, client-written entries are not.
    const proxied = await makeApp(
      { REGISTRATION_MODE: 'open', TRUST_PROXY_HOPS: '1' },
      { now: () => new Date(clock) },
    );
    try {
      const nginx = randomIp();
      const client = randomIp();
      for (let i = 0; i < 5; i++) {
        expect((await reg(proxied, nginx, `${randomIp()}, ${client}`)).statusCode).toBe(201);
      }
      expect((await reg(proxied, nginx, `${randomIp()}, ${client}`)).statusCode).toBe(429);
      expect((await reg(proxied, nginx, `${randomIp()}, ${randomIp()}`)).statusCode).toBe(201);
    } finally {
      await proxied.close();
    }
  });
});

describe('POST /api/auth/refresh', () => {
  it('refreshes a valid token and rejects an expired one', async () => {
    const t0 = Date.parse('2026-12-07T08:00:00.000Z');
    let clock = t0;
    const app = await makeApp({ REGISTRATION_MODE: 'open' }, { now: () => new Date(clock) });
    try {
      const { user, token: first } = await createUser(app);
      const authTime = decodeJwt(first).authTime;
      expect(authTime).toBe(t0 / 1000);

      clock = t0 + 30 * 60_000;
      const res = await refresh(app, first);
      expect(res.statusCode).toBe(200);
      expect(Object.keys(res.json())).toEqual(['token']);
      let token: string = res.json().token;
      const p = decodeJwt(token);
      expect(p.sub).toBe(user.id);
      expect(p.authTime).toBe(authTime);
      expect(p.iat).toBe(clock / 1000);
      expect(p.exp).toBe(clock / 1000 + 3600);

      // The first token expired at t0 + 1 h; the refreshed one is still valid.
      clock = t0 + 61 * 60_000;
      const expired = await refresh(app, first);
      expect(expired.statusCode).toBe(401);
      expect(expired.json()).toEqual({
        error: { code: 'UNAUTHENTICATED', message: expect.any(String), details: [] },
      });

      // Keep refreshing every 50 minutes up to 11 h 50 min after authTime.
      for (clock = t0 + 50 * 60_000; clock <= t0 + 710 * 60_000; clock += 50 * 60_000) {
        const r = await refresh(app, token);
        expect(r.statusCode, `at +${(clock - t0) / 60_000} min`).toBe(200);
        token = r.json().token;
        expect(decodeJwt(token).authTime).toBe(authTime);
      }
      // Past 12 h from authTime a still-unexpired token cannot be refreshed.
      clock = t0 + 12 * 3_600_000 + 60_000;
      expect((decodeJwt(token).exp as number) * 1000).toBeGreaterThan(clock);
      const tooOld = await refresh(app, token);
      expect(tooOld.statusCode).toBe(401);
      expect(tooOld.json().error.code).toBe('UNAUTHENTICATED');

      // A deleted user cannot refresh.
      const gone = await createUser(app);
      await testPool().query('DELETE FROM users WHERE id = $1', [gone.user.id]);
      const deleted = await refresh(app, gone.token);
      expect(deleted.statusCode).toBe(401);
      expect(deleted.json().error.code).toBe('UNAUTHENTICATED');
    } finally {
      await app.close();
    }

    // Missing, malformed, wrongly signed and unsigned tokens.
    const { token: good } = await createUser(openApp);
    const [h, payload] = good.split('.');
    const forged = `${h}.${payload}.${createHmac('sha256', 'another-secret').update(`${h}.${payload}`).digest('base64url')}`;
    const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${payload}.`;
    for (const bad of [undefined, 'garbage', forged, none]) {
      const r = await refresh(openApp, bad);
      expect(r.statusCode, String(bad)).toBe(401);
      expect(r.json()).toEqual({
        error: { code: 'UNAUTHENTICATED', message: expect.any(String), details: [] },
      });
    }
  });
});

describe('password hashing', () => {
  it('uses a random salt and verifies only the right password', async () => {
    const a = await hashPassword('Passw0rd!');
    const b = await hashPassword('Passw0rd!');
    expect(a).not.toBe(b);
    expect(await verifyPassword('Passw0rd!', a)).toBe(true);
    expect(await verifyPassword('Passw0rd?', a)).toBe(false);
    expect(await verifyPassword('Passw0rd!', 'not-a-hash')).toBe(false);
  });
});

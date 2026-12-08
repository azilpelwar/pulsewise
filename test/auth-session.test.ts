// @covers auth
import { createHash } from 'node:crypto';
import type { FastifyInstance, LightMyRequestResponse } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser, decodeJwt, randomIp, uniqueEmail } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';
import { createOutbox, type Outbox } from './helpers/mail.js';

const T0 = new Date('2026-12-08T10:05:00.000Z');
const DAY = 86_400_000;

let app: FastifyInstance;
let outbox: Outbox;
const clock = { t: new Date(T0) };
const opened: FastifyInstance[] = [];

beforeAll(async () => {
  await resetDb();
  outbox = createOutbox();
  app = await makeApp(
    { RATE_LIMIT_MAX: '100000', REGISTRATION_MODE: 'open', TRUST_PROXY_HOPS: '1' },
    { now: () => clock.t, mailer: outbox.mailer },
  );
  opened.push(app);
});

afterAll(async () => {
  for (const a of opened) await a.close();
  await closeTestPool();
});

const cookieOf = (res: LightMyRequestResponse): string => {
  const raw = String(res.headers['set-cookie'] ?? '');
  const m = /pw_refresh=([^;]*)/.exec(raw);
  if (!m) throw new Error(`no pw_refresh cookie in ${raw}`);
  return m[1]!;
};

async function signIn(headers: Record<string, string> = {}, target = app, box = outbox) {
  const email = uniqueEmail('sess');
  await target.inject({
    method: 'POST',
    url: '/api/auth/email/start',
    remoteAddress: randomIp(),
    payload: { email },
  });
  const res = await target.inject({
    method: 'POST',
    url: '/api/auth/email/verify',
    remoteAddress: randomIp(),
    headers,
    payload: { email, code: box.codeFor(email) },
  });
  if (res.statusCode !== 200) throw new Error(`verify failed: ${res.statusCode} ${res.body}`);
  return {
    res,
    cookie: cookieOf(res),
    body: res.json() as { token: string; user: { id: string; email: string } },
  };
}

const refresh = (cookie: string | null, headers: Record<string, string> = {}, target = app) =>
  target.inject({
    method: 'POST',
    url: '/api/auth/refresh',
    remoteAddress: randomIp(),
    headers: {
      'content-type': 'application/json',
      ...(cookie !== null ? { cookie: `pw_refresh=${cookie}` } : {}),
      ...headers,
    },
  });

const at = async <T>(offsetMs: number, fn: () => Promise<T>): Promise<T> => {
  clock.t = new Date(T0.getTime() + offsetMs);
  try {
    return await fn();
  } finally {
    clock.t = new Date(T0);
  }
};

describe('refresh cookie', () => {
  it('sets the refresh cookie with the required attributes', async () => {
    const { res } = await signIn();
    const raw = String(res.headers['set-cookie']);
    expect(raw).toMatch(/HttpOnly/);
    expect(raw).toMatch(/SameSite=Strict/);
    expect(raw).toMatch(/Path=\/api\/auth(;|$)/);
    expect(raw).toMatch(/Max-Age=7776000/);
    expect(raw).not.toMatch(/Secure/);

    // Behind the trusted proxy, an https request gets Secure (COOKIE_SECURE=auto).
    const https = await signIn({ 'x-forwarded-proto': 'https' });
    expect(String(https.res.headers['set-cookie'])).toMatch(/;\s*Secure/);

    // COOKIE_SECURE=true forces it even on plain http.
    const box = createOutbox();
    const forced = await makeApp(
      { RATE_LIMIT_MAX: '100000', COOKIE_SECURE: 'true' },
      { now: () => clock.t, mailer: box.mailer },
    );
    opened.push(forced);
    const f = await signIn({}, forced, box);
    expect(String(f.res.headers['set-cookie'])).toMatch(/;\s*Secure/);
  });

  it('slides the 90-day expiry on every refresh', async () => {
    const first = await signIn();
    const r1 = await at(89 * DAY, () => refresh(first.cookie));
    expect(r1.statusCode).toBe(200);
    const body = r1.json();
    expect(body).toEqual({ token: expect.any(String), user: first.body.user });
    const claims = decodeJwt(body.token);
    expect(Number(claims.exp) - Number(claims.iat)).toBe(3600);
    const next = cookieOf(r1);
    expect(next).not.toBe(first.cookie);
    expect(String(r1.headers['set-cookie'])).toMatch(/Max-Age=7776000/);
    const { rows } = await testPool().query('SELECT expires_at FROM refresh_tokens WHERE token_hash = $1', [
      createHash('sha256').update(next).digest('hex'),
    ]);
    expect(new Date(rows[0].expires_at).getTime()).toBe(T0.getTime() + 89 * DAY + 90 * DAY);
    // The new access token works.
    const me = await app.inject({ method: 'GET', url: '/api/me/profile', headers: authHeader(body.token) });
    expect(me.statusCode).toBe(200);
    // Day 178 (89 days after the refresh) still works with the rotated token.
    expect((await at(178 * DAY, () => refresh(next))).statusCode).toBe(200);

    const idle = await signIn();
    const late = await at(91 * DAY, () => refresh(idle.cookie));
    expect(late.statusCode).toBe(401);
    expect(late.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('rotates the refresh cookie and revokes the family on reuse', async () => {
    const s = await signIn();
    const r1 = await refresh(s.cookie);
    expect(r1.statusCode).toBe(200);
    const c2 = cookieOf(r1);

    // Reuse within 10 s: a two-tab race, 401 without revoking.
    const race = await at(5_000, () => refresh(s.cookie));
    expect(race.statusCode).toBe(401);
    const r2 = await at(6_000, () => refresh(c2));
    expect(r2.statusCode).toBe(200);
    const c3 = cookieOf(r2);

    // Reuse long after rotation: theft signal, the whole family goes, the newest token included.
    const theft = await at(60_000, () => refresh(s.cookie));
    expect(theft.statusCode).toBe(401);
    expect(theft.json().error.code).toBe('UNAUTHENTICATED');
    const after = await at(61_000, () => refresh(c3));
    expect(after.statusCode).toBe(401);

    // Another login of the same user (another family) is untouched.
    const other = await signIn();
    expect((await refresh(other.cookie)).statusCode).toBe(200);
  });

  it('lets exactly one of 10 parallel refreshes of one cookie win (the rest 401 inside the grace window)', async () => {
    const s = await signIn();
    const results = await Promise.all(Array.from({ length: 10 }, () => refresh(s.cookie)));
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 200)).toHaveLength(1);
    expect(codes.filter((c) => c === 401)).toHaveLength(9);
    const winner = results.find((r) => r.statusCode === 200)!;
    // Losers are a benign race: no family revocation, so the winner's new cookie still works.
    const { rows } = await testPool().query(
      'SELECT count(*)::int AS n FROM refresh_tokens WHERE family_id = (SELECT family_id FROM refresh_tokens WHERE token_hash = $1) AND rotated_at IS NULL AND revoked_at IS NULL',
      [createHash('sha256').update(cookieOf(winner)).digest('hex')],
    );
    expect(rows[0].n).toBe(1);
    expect((await refresh(cookieOf(winner))).statusCode).toBe(200);
  });

  it('stores refresh tokens hashed', async () => {
    const s = await signIn();
    const r = await refresh(s.cookie);
    const c2 = cookieOf(r);
    const { rows } = await testPool().query('SELECT * FROM refresh_tokens');
    expect(rows.length).toBeGreaterThan(1);
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain(s.cookie);
    expect(dump).not.toContain(c2);
    for (const row of rows) expect(row.token_hash).toMatch(/^[0-9a-f]{64}$/);
    const hashes = rows.map((x) => x.token_hash);
    expect(hashes).toContain(createHash('sha256').update(c2).digest('hex'));
  });

  it('answers 401 without a cookie, with an unknown one, and refuses a non-JSON request', async () => {
    const none = await refresh(null);
    expect(none.statusCode).toBe(401);
    expect(none.json().error.code).toBe('UNAUTHENTICATED');
    const unknown = await refresh('A'.repeat(43));
    expect(unknown.statusCode).toBe(401);
    const s = await signIn();
    const form = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      remoteAddress: randomIp(),
      headers: { 'content-type': 'text/plain', cookie: `pw_refresh=${s.cookie}` },
      payload: 'x',
    });
    expect(form.statusCode).toBeGreaterThanOrEqual(400);
    expect(form.statusCode).toBeLessThan(500);
    // The cookie is still good: the refused request did not rotate it.
    expect((await refresh(s.cookie)).statusCode).toBe(200);
  });

  it('refuses the Bearer-only refresh since the cut-over', async () => {
    const { token } = await createUser(app);
    const res = await app.inject({ method: 'POST', url: '/api/auth/refresh', headers: authHeader(token) });
    expect(res.statusCode).toBe(401);
    expect(res.json().error.code).toBe('UNAUTHENTICATED');
  });

  it('limits refreshes per IP', async () => {
    const limited = await makeApp(
      { RATE_LIMIT_MAX: '100000', AUTH_REFRESH_IP_LIMIT_PER_HOUR: '60' },
      { now: () => clock.t },
    );
    opened.push(limited);
    const ip = randomIp();
    const call = () =>
      limited.inject({
        method: 'POST',
        url: '/api/auth/refresh',
        remoteAddress: ip,
        headers: { 'content-type': 'application/json', cookie: 'pw_refresh=unknown' },
      });
    for (let i = 0; i < 60; i++) expect((await call()).statusCode).toBe(401);
    const over = await call();
    expect(over.statusCode).toBe(429);
    expect(over.json().error.code).toBe('RATE_LIMITED');
  });

  it('lets many signed-in users behind one NAT reload, and limits each login on its own', async () => {
    // Default limits: 600 per hour per IP, 60 per hour per refresh-token family (one sign-in).
    const ip = randomIp();
    const call = (cookie: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/refresh',
        remoteAddress: ip,
        headers: { 'content-type': 'application/json', cookie: `pw_refresh=${cookie}` },
      });
    const users = [await signIn(), await signIn(), await signIn()];
    const cookies = users.map((u) => u.cookie);
    // 3 × 30 = 90 page loads from one address: more than the old 60/h per-IP limit, all fine.
    for (let i = 0; i < 30; i++)
      for (const [k, c] of cookies.entries()) {
        const r = await call(c);
        expect(r.statusCode).toBe(200);
        cookies[k] = cookieOf(r);
      }
    // One login hits its own limit at 60 an hour; the cookie it holds stays valid (not rotated), others carry on.
    for (let i = 30; i < 60; i++) {
      const r = await call(cookies[0]!);
      expect(r.statusCode).toBe(200);
      cookies[0] = cookieOf(r);
    }
    const over = await call(cookies[0]!);
    expect(over.statusCode).toBe(429);
    expect(over.json().error.code).toBe('RATE_LIMITED');
    expect(over.headers['retry-after']).toBeDefined();
    expect((await call(cookies[1]!)).statusCode).toBe(200);
    clock.t = new Date(clock.t.getTime() + 3600_000);
    try {
      expect((await call(cookies[0]!)).statusCode).toBe(200);
    } finally {
      clock.t = new Date(T0);
    }
  });
});

describe('POST /api/auth/logout', () => {
  it('logs out by revoking the refresh token', async () => {
    const s = await signIn();
    const r = await refresh(s.cookie);
    const c2 = cookieOf(r);
    const out = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { 'content-type': 'application/json', cookie: `pw_refresh=${c2}` },
    });
    expect(out.statusCode).toBe(204);
    const raw = String(out.headers['set-cookie']);
    expect(raw).toMatch(/pw_refresh=;/);
    expect(raw).toMatch(/Max-Age=0/);
    expect(raw).toMatch(/Path=\/api\/auth/);
    expect((await refresh(c2)).statusCode).toBe(401);

    // Without a cookie it is still 204 (idempotent).
    const again = await app.inject({
      method: 'POST',
      url: '/api/auth/logout',
      headers: { 'content-type': 'application/json' },
    });
    expect(again.statusCode).toBe(204);
  });
});

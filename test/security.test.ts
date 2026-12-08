// @covers auth, profile, safety, exercises, plans, sessions, coach
/**
 * Attacker-style tests (/security-audit, harness/rules/security.md): every route against ID tampering, mass
 * assignment, bad input, broken auth and injection, plus the feature-specific attacks this product has (invite
 * codes users present, security headers, CORS, secrets in logs and health). Each test names the SPEC.md line or rule
 * it checks. A failing test here is a vulnerability: fix the code, not the test.
 */
import { createHmac, randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInvite, generateInviteCode } from '../src/modules/auth/invite.js';
import { makeApp, outboxOf } from './helpers/app.js';
import { authHeader, createUser, emailCode, randomIp, uniqueEmail } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

const SECRET = 'security-test-secret-0123456789abcdef';
const INJECTION = "' OR 1=1 --";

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

let app: FastifyInstance;
const extraApps: FastifyInstance[] = [];

beforeAll(async () => {
  await resetDb();
  app = await makeApp({
    REGISTRATION_MODE: 'open',
    JWT_SECRET: SECRET,
    RATE_LIMIT_MAX: '100000',
    EMAIL_START_IP_LIMIT_PER_HOUR: '100000',
    EMAIL_START_EMAIL_LIMIT_PER_HOUR: '100000',
    EMAIL_VERIFY_IP_LIMIT_PER_15MIN: '100000',
    COACH_USER_MINUTE_LIMIT: '100000',
    COACH_USER_HOURLY_LIMIT: '100000',
  });
});
afterAll(async () => {
  await app.close();
  for (const a of extraApps) await a.close();
  await closeTestPool();
});

// ---------- helpers ----------

const b64url = (v: unknown) => Buffer.from(JSON.stringify(v)).toString('base64url');
function signJwt(
  payload: Record<string, unknown>,
  secret = SECRET,
  header: object = { alg: 'HS256', typ: 'JWT' },
) {
  const data = `${b64url(header)}.${b64url(payload)}`;
  return `${data}.${createHmac('sha256', secret).update(data).digest('base64url')}`;
}
const nowSec = () => Math.floor(Date.now() / 1000);

/** The passwordless sign-in (CR-1.1, CR-1.2): POST /auth/email/start, then /auth/email/verify with the emailed code. */
async function emailSignIn(
  target: FastifyInstance,
  email: string,
  opts: { inviteCode?: string; ip?: string; extra?: Record<string, unknown> } = {},
) {
  const ip = opts.ip ?? randomIp();
  const start = await target.inject({
    method: 'POST',
    url: '/api/auth/email/start',
    remoteAddress: ip,
    payload: {
      ...opts.extra,
      email,
      ...(opts.inviteCode === undefined ? {} : { inviteCode: opts.inviteCode }),
    },
  });
  expect(start.statusCode, start.body).toBe(202);
  return target.inject({
    method: 'POST',
    url: '/api/auth/email/verify',
    remoteAddress: ip,
    payload: { ...opts.extra, email, code: outboxOf(target)!.codeFor(email) },
  });
}

/** A refresh-cookie value (`pw_refresh=...`) from a response's Set-Cookie. */
const refreshCookieOf = (res: { headers: Record<string, unknown> }) =>
  (
    ([] as string[])
      .concat((res.headers['set-cookie'] as string | string[] | undefined) ?? [])
      .find((c) => c.startsWith('pw_refresh=')) ?? ''
  ).split(';')[0]!;

/** POST /auth/refresh with the HttpOnly cookie (CR-1.4). */
const cookieRefresh = (target: FastifyInstance, cookie: string) =>
  target.inject({
    method: 'POST',
    url: '/api/auth/refresh',
    remoteAddress: randomIp(),
    headers: { 'content-type': 'application/json', cookie },
  });

/** The password-era routes removed by CR-1.3 (ST-25): they must stay 404. */
const REMOVED_PASSWORD_ROUTES = ['/api/auth/register', '/api/auth/login'];

interface Block {
  exerciseId: string;
  sets: number;
  targetReps?: number;
  targetSeconds?: number;
}
interface Owner {
  token: string;
  user: { id: string; email: string };
  /** `pw_refresh=<token>` from the sign-in (CR-1.4). */
  cookie: string;
  h: { authorization: string };
  planId: string;
  sessionId: string;
  block: Block;
}

/** A set body that is valid for `block` (reps or hold exercise). */
function setFor(block: Block, over: Record<string, unknown> = {}) {
  const hold = block.targetSeconds !== undefined;
  return {
    exerciseId: block.exerciseId,
    setNumber: 1,
    ...(hold ? { targetSeconds: block.targetSeconds } : { targetReps: block.targetReps }),
    repsDone: hold ? 0 : 8,
    repsLeft: null,
    repsRight: null,
    partialReps: 0,
    holdSeconds: hold ? 20 : 0,
    avgRepMs: hold ? 0 : 2000,
    topFormIssue: null,
    reps: [],
    rpe: 5,
    pain: 'none',
    ...over,
  };
}

/** A user with profile, safety, an active plan, one in-progress session and one saved set. */
async function owner(opts: { set?: boolean } = {}): Promise<Owner> {
  const u = await createUser(app);
  const h = authHeader(u.token);
  expect(
    (await app.inject({ method: 'PUT', url: '/api/me/profile', headers: h, payload: profile })).statusCode,
  ).toBe(200);
  const s = await app.inject({
    method: 'POST',
    url: '/api/me/safety',
    headers: h,
    payload: { accepted: true, answers, clearanceAcknowledged: false },
  });
  expect(s.statusCode).toBe(200);
  const p = await app.inject({ method: 'POST', url: '/api/coach/plan', headers: h });
  expect(p.statusCode).toBe(201);
  const planId = (p.json() as { id: string }).id;
  const sess = await app.inject({
    method: 'POST',
    url: '/api/sessions',
    headers: h,
    payload: { planId, week: 1, sessionIndex: 0 },
  });
  expect(sess.statusCode).toBe(201);
  const body = sess.json() as { id: string; blocks: Block[] };
  const block = body.blocks[0]!;
  if (opts.set !== false) {
    const set = await app.inject({
      method: 'POST',
      url: `/api/sessions/${body.id}/sets`,
      headers: h,
      payload: setFor(block),
    });
    expect(set.statusCode).toBe(201);
  }
  return { ...u, h, planId, sessionId: body.id, block };
}

const expectError = (res: { statusCode: number; json: () => unknown }, status: number, code?: string) => {
  expect(res.statusCode).toBe(status);
  const body = res.json() as { error?: { code?: string; message?: string; details?: unknown } };
  expect(body.error).toBeDefined();
  expect(typeof body.error!.message).toBe('string');
  expect(Array.isArray(body.error!.details)).toBe(true);
  if (code) expect(body.error!.code).toBe(code);
};

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';
interface RouteDef {
  method: Method;
  url: (ids: { sessionId: string }) => string;
  body?: (ids: { sessionId: string; planId: string; block: Block }) => unknown;
}

/** Every route that needs a token (docs/API.md, SPEC.md §6 "Every authenticated route returns 401"). */
const PROTECTED: RouteDef[] = [
  { method: 'POST', url: () => '/api/auth/refresh' },
  { method: 'GET', url: () => '/api/me/profile' },
  { method: 'PUT', url: () => '/api/me/profile', body: () => profile },
  { method: 'DELETE', url: () => '/api/me', body: () => ({ code: '000000' }) },
  {
    method: 'POST',
    url: () => '/api/me/safety',
    body: () => ({ accepted: true, answers, clearanceAcknowledged: false }),
  },
  { method: 'GET', url: () => '/api/exercises' },
  { method: 'GET', url: () => '/api/coach/status' },
  { method: 'GET', url: () => '/api/plans/active' },
  { method: 'POST', url: () => '/api/coach/plan' },
  {
    method: 'POST',
    url: () => '/api/sessions',
    body: (i) => ({ planId: i.planId, week: 1, sessionIndex: 0 }),
  },
  { method: 'GET', url: () => '/api/sessions' },
  { method: 'GET', url: (i) => `/api/sessions/${i.sessionId}` },
  {
    method: 'POST',
    url: (i) => `/api/sessions/${i.sessionId}/sets`,
    body: (i) => setFor(i.block, { setNumber: 2 }),
  },
  { method: 'POST', url: (i) => `/api/sessions/${i.sessionId}/complete` },
  { method: 'DELETE', url: (i) => `/api/sessions/${i.sessionId}` },
  {
    method: 'POST',
    url: () => '/api/coach/next-set',
    body: (i) => ({ sessionId: i.sessionId, exerciseId: i.block.exerciseId, setNumber: 1 }),
  },
  { method: 'POST', url: () => '/api/coach/summary', body: (i) => ({ sessionId: i.sessionId }) },
];

/** Routes that take a JSON body. */
const BODY_ROUTES = PROTECTED.filter((r) => r.body);

// ---------- 1. Auth ----------

describe('authentication on every protected route (SPEC §6, security.md §Auth)', () => {
  let a: Owner;
  beforeAll(async () => {
    a = await owner();
  });

  const badTokens: [string, () => Record<string, string>][] = [
    ['no token', () => ({})],
    ['a garbage token', () => ({ authorization: 'Bearer not.a.jwt' })],
    ['a non-Bearer scheme', () => ({ authorization: `Basic ${a.token}` })],
    ['an empty Bearer', () => ({ authorization: 'Bearer ' })],
    [
      'a token signed with another secret',
      () =>
        authHeader(
          signJwt(
            { sub: a.user.id, authTime: nowSec(), iat: nowSec(), exp: nowSec() + 600 },
            'other-secret-xyz',
          ),
        ),
    ],
    [
      'an expired token (right secret)',
      () =>
        authHeader(
          signJwt({ sub: a.user.id, authTime: nowSec() - 7300, iat: nowSec() - 7200, exp: nowSec() - 3600 }),
        ),
    ],
    [
      'an alg:none token',
      () =>
        authHeader(
          `${b64url({ alg: 'none', typ: 'JWT' })}.${b64url({ sub: a.user.id, authTime: nowSec(), iat: nowSec(), exp: nowSec() + 600 })}.`,
        ),
    ],
    [
      'an HS512 token (algorithm not allowed)',
      () => {
        const header = { alg: 'HS512', typ: 'JWT' };
        const data = `${b64url(header)}.${b64url({ sub: a.user.id, authTime: nowSec(), iat: nowSec(), exp: nowSec() + 600 })}`;
        return authHeader(`${data}.${createHmac('sha512', SECRET).update(data).digest('base64url')}`);
      },
    ],
    ['a token without exp', () => authHeader(signJwt({ sub: a.user.id, authTime: nowSec(), iat: nowSec() }))],
    [
      'a tampered payload (sub swapped, old signature)',
      () => {
        const [h, , s] = a.token.split('.');
        return authHeader(
          `${h}.${b64url({ sub: randomUUID(), authTime: nowSec(), iat: nowSec(), exp: nowSec() + 600 })}.${s}`,
        );
      },
    ],
  ];

  for (const route of PROTECTED) {
    for (const [label, headers] of badTokens) {
      it(`${route.method} ${route.url({ sessionId: ':id' })} returns 401 UNAUTHENTICATED with ${label}`, async () => {
        const res = await app.inject({
          method: route.method,
          url: route.url(a),
          headers: headers(),
          ...(route.body ? { payload: route.body(a) as object } : {}),
        });
        expectError(res, 401, 'UNAUTHENTICATED');
      });
    }
  }

  it('auth runs before body validation: a bad body without a token is 401, not 400', async () => {
    for (const route of BODY_ROUTES) {
      const res = await app.inject({ method: route.method, url: route.url(a), payload: { junk: true } });
      expect(res.statusCode, `${route.method} ${route.url(a)}`).toBe(401);
    }
  });

  it('issued tokens are HS256 and expire within 1 hour (NFR-15, security.md §Auth)', async () => {
    const [h, p] = a.token.split('.');
    expect(JSON.parse(Buffer.from(h!, 'base64url').toString())).toMatchObject({ alg: 'HS256' });
    const payload = JSON.parse(Buffer.from(p!, 'base64url').toString()) as { iat: number; exp: number };
    expect(payload.exp - payload.iat).toBeLessThanOrEqual(3600);
  });

  it('a validly signed token for a user that does not exist never gets 500 on any route', async () => {
    const ghost = authHeader(
      signJwt({ sub: randomUUID(), authTime: nowSec(), iat: nowSec(), exp: nowSec() + 600 }),
    );
    for (const route of PROTECTED) {
      const res = await app.inject({
        method: route.method,
        url: route.url(a),
        headers: ghost,
        ...(route.body ? { payload: route.body(a) as object } : {}),
      });
      expect(res.statusCode, `${route.method} ${route.url(a)} -> ${res.body}`).toBeLessThan(500);
      if (route.method !== 'GET')
        expect(res.statusCode, `${route.method} ${route.url(a)} wrote for a ghost`).toBeGreaterThanOrEqual(
          400,
        );
    }
  });

  it('a validly signed token whose sub is not a UUID never gets 500 (security.md §Input limits)', async () => {
    const odd = authHeader(
      signJwt({ sub: INJECTION, authTime: nowSec(), iat: nowSec(), exp: nowSec() + 600 }),
    );
    for (const route of PROTECTED) {
      const res = await app.inject({
        method: route.method,
        url: route.url(a),
        headers: odd,
        ...(route.body ? { payload: route.body(a) as object } : {}),
      });
      expect(res.statusCode, `${route.method} ${route.url(a)} -> ${res.body}`).toBeLessThan(500);
    }
  });

  it('a token of a deleted account cannot write anything and never gets 500 (FR-49)', async () => {
    const gone = await owner();
    const del = await app.inject({
      method: 'DELETE',
      url: '/api/me',
      headers: gone.h,
      payload: { code: await emailCode(app, gone.user.email) },
    });
    expect(del.statusCode).toBe(204);
    // the deleted account's refresh cookie renews nothing either (CR-1.5: every refresh token revoked)
    expectError(await cookieRefresh(app, gone.cookie), 401, 'UNAUTHENTICATED');
    for (const route of PROTECTED) {
      const res = await app.inject({
        method: route.method,
        url: route.url(gone),
        headers: gone.h,
        ...(route.body ? { payload: route.body(gone) as object } : {}),
      });
      expect(res.statusCode, `${route.method} ${route.url(gone)} -> ${res.body}`).toBeLessThan(500);
      // reads may answer an empty result; no write may succeed for a deleted account
      if (route.method !== 'GET')
        expect(res.statusCode, `${route.method} ${route.url(gone)} must not succeed`).toBeGreaterThanOrEqual(
          400,
        );
    }
  });

  it('sign-in answers are identical for a known and an unknown email (FR-1, security.md §Auth, CR-1.1)', async () => {
    // was: login errors identical for unknown email and wrong password (POST /auth/login, removed by CR-1.3)
    const startKnown = await app.inject({
      method: 'POST',
      url: '/api/auth/email/start',
      remoteAddress: randomIp(),
      payload: { email: a.user.email },
    });
    const startUnknown = await app.inject({
      method: 'POST',
      url: '/api/auth/email/start',
      remoteAddress: randomIp(),
      payload: { email: uniqueEmail('nobody') },
    });
    expect(startKnown.statusCode).toBe(202);
    expect(startUnknown.statusCode).toBe(202);
    expect(startKnown.body).toBe(startUnknown.body);
    expect(startKnown.json()).toEqual({ sent: true });
    // a wrong code is one error whether or not the email has an account (or a live code)
    const wrongKnown = await app.inject({
      method: 'POST',
      url: '/api/auth/email/verify',
      remoteAddress: randomIp(),
      payload: {
        email: a.user.email,
        code: outboxOf(app)!.codeFor(a.user.email) === '000000' ? '000001' : '000000',
      },
    });
    const wrongUnknown = await app.inject({
      method: 'POST',
      url: '/api/auth/email/verify',
      remoteAddress: randomIp(),
      payload: { email: uniqueEmail('nobody'), code: '000000' },
    });
    expectError(wrongKnown, 401, 'CODE_INVALID');
    expectError(wrongUnknown, 401, 'CODE_INVALID');
    expect(wrongKnown.json()).toEqual(wrongUnknown.json());
    // an unknown link token gets the same body too
    const wrongLink = await app.inject({
      method: 'POST',
      url: '/api/auth/email/verify',
      remoteAddress: randomIp(),
      payload: { token: 'x'.repeat(43) },
    });
    expect(wrongLink.json()).toEqual(wrongKnown.json());
  });

  it('the removed password routes are 404 NOT_FOUND for any body, so they are no oracle (CR-1.3)', async () => {
    for (const url of REMOVED_PASSWORD_ROUTES) {
      for (const payload of [
        { email: a.user.email, password: 'WrongPassw0rd!' },
        { email: uniqueEmail('nobody'), password: 'WrongPassw0rd!' },
        {},
      ]) {
        const res = await app.inject({ method: 'POST', url, remoteAddress: randomIp(), payload });
        expectError(res, 404, 'NOT_FOUND');
      }
    }
  });

  it('a Bearer token alone cannot refresh, and a bad refresh cookie is 401 (CR-1.4)', async () => {
    const bearerOnly = await app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      headers: { ...a.h, 'content-type': 'application/json' },
    });
    expectError(bearerOnly, 401, 'UNAUTHENTICATED');
    for (const cookie of [
      'pw_refresh=',
      'pw_refresh=garbage',
      `pw_refresh=${'A'.repeat(43)}`,
      `pw_refresh=${a.token}`,
    ]) {
      expectError(await cookieRefresh(app, cookie), 401, 'UNAUTHENTICATED');
    }
  });

  it('no response ever contains a password hash (security.md §Leakage)', async () => {
    const signIn = await emailSignIn(app, a.user.email);
    expect(signIn.statusCode).toBe(200);
    const refreshed = await cookieRefresh(app, refreshCookieOf(signIn));
    expect(refreshed.statusCode).toBe(200);
    const bodies = [
      await app.inject({ method: 'GET', url: '/api/me/profile', headers: a.h }),
      await app.inject({ method: 'GET', url: `/api/sessions/${a.sessionId}`, headers: a.h }),
      await app.inject({ method: 'GET', url: '/api/sessions', headers: a.h }),
      signIn,
      refreshed,
    ].map((r) => r.body);
    for (const b of bodies) {
      expect(b).not.toMatch(/scrypt\$/);
      expect(b).not.toMatch(/password/i);
      expect(b).not.toMatch(/hash/i);
    }
  });
});

// ---------- 2. ID tampering ----------

describe('ID tampering: user B against user A resources (SPEC §6 "404 NOT_FOUND for another user\'s resource")', () => {
  let a: Owner;
  let b: Owner;
  beforeAll(async () => {
    a = await owner();
    b = await owner();
  });

  it('GET /sessions/:id of another user is 404 (API-11)', async () => {
    expectError(await app.inject({ method: 'GET', url: `/api/sessions/${a.sessionId}`, headers: b.h }), 404);
  });

  it('POST /sessions/:id/sets into another user session is 404 and stores nothing (API-12)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/sessions/${a.sessionId}/sets`,
      headers: b.h,
      payload: setFor(a.block, { setNumber: 2 }),
    });
    expectError(res, 404);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM set_logs WHERE session_id = $1', [
      a.sessionId,
    ]);
    expect(rows[0].n).toBe(1);
  });

  it('POST /sessions/:id/complete of another user is 404 and does not complete it (API-13)', async () => {
    expectError(
      await app.inject({ method: 'POST', url: `/api/sessions/${a.sessionId}/complete`, headers: b.h }),
      404,
    );
    const mine = await app.inject({ method: 'GET', url: `/api/sessions/${a.sessionId}`, headers: a.h });
    expect(mine.json()).toMatchObject({ status: 'in_progress', completedAt: null });
  });

  it('DELETE /sessions/:id of another user is 404 and the session survives (API-18)', async () => {
    expectError(
      await app.inject({ method: 'DELETE', url: `/api/sessions/${a.sessionId}`, headers: b.h }),
      404,
    );
    expect(
      (await app.inject({ method: 'GET', url: `/api/sessions/${a.sessionId}`, headers: a.h })).statusCode,
    ).toBe(200);
  });

  it('POST /sessions with another user planId is 404 (API-9)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/sessions',
      headers: b.h,
      payload: { planId: a.planId, week: 1, sessionIndex: 0 },
    });
    expectError(res, 404);
  });

  it('POST /coach/next-set with another user sessionId is 404 and never calls the coach (API-14)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/coach/next-set',
      headers: b.h,
      payload: { sessionId: a.sessionId, exerciseId: a.block.exerciseId, setNumber: 1 },
    });
    expectError(res, 404);
    const { rows } = await testPool().query(
      'SELECT recommendation FROM set_logs WHERE session_id = $1 AND set_number = 1',
      [a.sessionId],
    );
    expect(rows[0].recommendation).toBeNull();
  });

  it('POST /coach/summary with another user sessionId is 404 and stores nothing on it (API-15)', async () => {
    expectError(
      await app.inject({
        method: 'POST',
        url: '/api/coach/summary',
        headers: b.h,
        payload: { sessionId: a.sessionId },
      }),
      404,
    );
    const { rows } = await testPool().query('SELECT summary FROM sessions WHERE id = $1', [a.sessionId]);
    expect(rows[0].summary).toBeNull();
  });

  it('GET /sessions lists only the caller rows; total counts only the caller (API-10, AB-6)', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/sessions?limit=100', headers: b.h });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { items: { id: string }[]; total: number };
    expect(body.items.map((i) => i.id)).not.toContain(a.sessionId);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM sessions WHERE user_id = $1', [
      b.user.id,
    ]);
    expect(body.total).toBe(rows[0].n);
  });

  it('a random UUID is 404 like another user resource (same body: existence is not revealed)', async () => {
    const other = await app.inject({ method: 'GET', url: `/api/sessions/${a.sessionId}`, headers: b.h });
    const random = await app.inject({ method: 'GET', url: `/api/sessions/${randomUUID()}`, headers: b.h });
    expect(other.statusCode).toBe(404);
    expect(random.statusCode).toBe(404);
    expect(other.json()).toEqual(random.json());
  });

  it('userId / sessionId in a set body cannot move the write to another user (security.md §BOLA)', async () => {
    const res = await app.inject({
      method: 'POST',
      url: `/api/sessions/${b.sessionId}/sets`,
      headers: b.h,
      payload: {
        ...setFor(b.block, { setNumber: 2 }),
        userId: a.user.id,
        sessionId: a.sessionId,
        user_id: a.user.id,
      },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ sessionId: b.sessionId });
    const { rows } = await testPool().query('SELECT user_id, session_id FROM set_logs WHERE id = $1', [
      res.json().id,
    ]);
    expect(rows[0]).toEqual({ user_id: b.user.id, session_id: b.sessionId });
  });

  it('userId in a profile body cannot overwrite another user profile (security.md §Mass assignment)', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/me/profile',
      headers: b.h,
      payload: { ...profile, displayName: 'Mallory', userId: a.user.id, user_id: a.user.id, id: a.user.id },
    });
    expect(res.statusCode).toBe(200);
    const mine = await app.inject({ method: 'GET', url: '/api/me/profile', headers: a.h });
    expect(mine.json()).toMatchObject({ displayName: 'Ana' });
  });

  it('userId in a query string is ignored (GET /sessions?userId=A shows only B)', async () => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/sessions?userId=${a.user.id}&user_id=${a.user.id}`,
      headers: b.h,
    });
    expect(res.statusCode).toBeLessThan(500);
    if (res.statusCode === 200)
      expect((res.json() as { items: { id: string }[] }).items.map((i) => i.id)).not.toContain(a.sessionId);
  });
});

// ---------- 3. Mass assignment ----------

describe('mass assignment (security.md §Mass assignment)', () => {
  it('POST /auth/email/start and /verify ignore id, role, createdAt, userId, passwordHash (CR-1.1, CR-1.2)', async () => {
    // was: POST /auth/register ignores id, role, createdAt, userId (API-1, removed by CR-1.3)
    const fakeId = randomUUID();
    const email = uniqueEmail('mass');
    const res = await emailSignIn(app, email, {
      extra: {
        id: fakeId,
        userId: fakeId,
        role: 'admin',
        isAdmin: true,
        created: false,
        createdAt: '2000-01-01T00:00:00.000Z',
        passwordHash: 'scrypt$1$1$1$x$y',
        password: 'Passw0rd!',
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { token: string; user: Record<string, unknown>; created: boolean };
    expect(Object.keys(body).sort()).toEqual(['created', 'token', 'user']);
    expect(body.created).toBe(true);
    expect(Object.keys(body.user).sort()).toEqual(['createdAt', 'email', 'id']);
    expect(body.user.id).not.toBe(fakeId);
    expect(body.user.createdAt).not.toBe('2000-01-01T00:00:00.000Z');
    // the injected hash was not stored, and the account signs in again as itself
    const { rows } = await testPool().query('SELECT password_hash FROM users WHERE id = $1', [body.user.id]);
    expect(rows[0].password_hash).toBeNull();
    const again = await emailSignIn(app, email);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ created: false, user: { id: body.user.id } });
  });

  it('PUT /me/profile cannot set safetyAcceptedAt or onboardingComplete; unknown settings keys are stripped (API-4)', async () => {
    const u = await createUser(app);
    const res = await app.inject({
      method: 'PUT',
      url: '/api/me/profile',
      headers: authHeader(u.token),
      payload: {
        ...profile,
        safetyAcceptedAt: '2020-01-01T00:00:00.000Z',
        onboardingComplete: true,
        settings: { voice: { muted: true, evil: 'x' }, admin: true, role: 'admin' },
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as Record<string, unknown>;
    expect(body.safetyAcceptedAt).toBeNull();
    expect(body.onboardingComplete).toBe(false);
    expect(body.settings).toEqual({ voice: { muted: true } });
  });

  it('POST /me/safety cannot backdate acceptance (API-5)', async () => {
    const u = await createUser(app);
    const res = await app.inject({
      method: 'POST',
      url: '/api/me/safety',
      headers: authHeader(u.token),
      payload: {
        accepted: true,
        answers,
        clearanceAcknowledged: false,
        safetyAcceptedAt: '2000-01-01T00:00:00.000Z',
        acceptedAt: '2000-01-01T00:00:00.000Z',
        anyYes: true,
        userId: randomUUID(),
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as { safetyAcceptedAt: string; anyYes: boolean };
    expect(body.safetyAcceptedAt.startsWith('2000')).toBe(false);
    expect(body.anyYes).toBe(false);
  });

  it('POST /me/safety with any yes still needs clearance even if anyYes:false is sent (FR-3)', async () => {
    const u = await createUser(app);
    const res = await app.inject({
      method: 'POST',
      url: '/api/me/safety',
      headers: authHeader(u.token),
      payload: { accepted: true, answers: { ...answers, chestPain: true }, anyYes: false },
    });
    expectError(res, 422, 'CLEARANCE_REQUIRED');
  });

  it('POST /sessions ignores id, status, startedAt, blocks, userId (API-9)', async () => {
    const o = await owner({ set: false });
    const fakeId = randomUUID();
    const res = await app.inject({
      method: 'POST',
      url: '/api/sessions',
      headers: o.h,
      payload: {
        planId: o.planId,
        week: 1,
        sessionIndex: 0,
        id: fakeId,
        userId: randomUUID(),
        status: 'completed',
        completedAt: '2000-01-01T00:00:00.000Z',
        startedAt: '2000-01-01T00:00:00.000Z',
        blocks: [{ exerciseId: 'squat', sets: 99, targetReps: 999, restSeconds: 1 }],
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { id: string; status: string; startedAt: string; blocks: { sets: number }[] };
    expect(body.id).not.toBe(fakeId);
    expect(body.status).toBe('in_progress');
    expect(body.startedAt.startsWith('2000')).toBe(false);
    expect(body.blocks.every((b) => b.sets <= 5)).toBe(true);
  });

  it('POST /sessions/:id/sets ignores id, recommendation, createdAt (API-12)', async () => {
    const o = await owner({ set: false });
    const fakeId = randomUUID();
    const res = await app.inject({
      method: 'POST',
      url: `/api/sessions/${o.sessionId}/sets`,
      headers: o.h,
      payload: {
        ...setFor(o.block),
        id: fakeId,
        recommendation: { action: 'continue', targetReps: 999 },
        createdAt: '2000-01-01T00:00:00.000Z',
      },
    });
    expect(res.statusCode).toBe(201);
    const body = res.json() as { id: string; recommendation: unknown; createdAt: string };
    expect(body.id).not.toBe(fakeId);
    expect(body.recommendation).toBeNull();
    expect(body.createdAt.startsWith('2000')).toBe(false);
  });

  it('POST /coach/next-set cannot override targets, source or clamp flags (API-14, FR-31)', async () => {
    const o = await owner();
    const res = await app.inject({
      method: 'POST',
      url: '/api/coach/next-set',
      headers: o.h,
      payload: {
        sessionId: o.sessionId,
        exerciseId: o.block.exerciseId,
        setNumber: 1,
        targetReps: 999,
        targetSeconds: 999,
        restSeconds: 1,
        source: 'hosted',
        clamped: false,
        action: 'continue',
        pain: 'none',
        rpe: 1,
      },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json() as {
      targetReps?: number;
      targetSeconds?: number;
      restSeconds?: number;
      source: string;
    };
    if (body.targetReps !== undefined) expect(body.targetReps).toBeLessThanOrEqual(20);
    if (body.targetSeconds !== undefined) expect(body.targetSeconds).toBeLessThanOrEqual(90);
    if (body.restSeconds !== undefined) expect(body.restSeconds).toBeGreaterThanOrEqual(30);
    expect(body.source).toBe('rules');
  });

  it('prototype pollution keys in a JSON body are rejected or ignored, never 500', async () => {
    const u = await createUser(app);
    const res = await app.inject({
      method: 'PUT',
      url: '/api/me/profile',
      headers: { ...authHeader(u.token), 'content-type': 'application/json' },
      payload: `{"displayName":"P","experience":"beginner","goal":"strength","daysPerWeek":3,"sessionMinutes":30,"__proto__":{"isAdmin":true},"constructor":{"prototype":{"isAdmin":true}},"settings":{"__proto__":{"x":1}}}`,
    });
    expect(res.statusCode).toBeLessThan(500);
    expect(({} as Record<string, unknown>).isAdmin).toBeUndefined();
  });
});

// ---------- 4. Bad input ----------

describe('bad input is 400 with the error shape, never 500 (security.md §Input limits, api-contract.md)', () => {
  let a: Owner;
  beforeAll(async () => {
    a = await owner();
  });

  for (const route of BODY_ROUTES) {
    it(`${route.method} ${route.url({ sessionId: ':id' })} rejects malformed JSON with 400`, async () => {
      const res = await app.inject({
        method: route.method,
        url: route.url(a),
        headers: { ...a.h, 'content-type': 'application/json' },
        payload: '{"a": ',
      });
      expectError(res, 400, 'VALIDATION_ERROR');
    });
    it(`${route.method} ${route.url({ sessionId: ':id' })} rejects an empty body with 400`, async () => {
      const res = await app.inject({
        method: route.method,
        url: route.url(a),
        headers: { ...a.h, 'content-type': 'application/json' },
        payload: '',
      });
      expectError(res, 400, 'VALIDATION_ERROR');
    });
    it(`${route.method} ${route.url({ sessionId: ':id' })} rejects a JSON array / null / string body with 400`, async () => {
      for (const payload of ['[]', 'null', '"x"', '42']) {
        const res = await app.inject({
          method: route.method,
          url: route.url(a),
          headers: { ...a.h, 'content-type': 'application/json' },
          payload,
        });
        expect(res.statusCode, `${payload} -> ${res.body}`).toBe(400);
      }
    });
    it(`${route.method} ${route.url({ sessionId: ':id' })} rejects a non-JSON content type without 500`, async () => {
      const res = await app.inject({
        method: route.method,
        url: route.url(a),
        headers: { ...a.h, 'content-type': 'text/plain' },
        payload: 'hello',
      });
      expect(res.statusCode).toBeGreaterThanOrEqual(400);
      expect(res.statusCode).toBeLessThan(500);
    });
  }

  it('POST /auth/email/start and /auth/email/verify reject a malformed or empty body (public routes)', async () => {
    // was: /auth/register and /auth/login (removed by CR-1.3; they are 404 now, see below)
    for (const url of ['/api/auth/email/start', '/api/auth/email/verify']) {
      for (const payload of ['{"email":', '', '[]', 'null']) {
        const res = await app.inject({
          method: 'POST',
          url,
          remoteAddress: randomIp(),
          headers: { 'content-type': 'application/json' },
          payload,
        });
        expectError(res, 400, 'VALIDATION_ERROR');
      }
    }
    for (const url of REMOVED_PASSWORD_ROUTES) {
      const res = await app.inject({
        method: 'POST',
        url,
        remoteAddress: randomIp(),
        headers: { 'content-type': 'application/json' },
        payload: '{"email":',
      });
      expect(res.statusCode, `${url} -> ${res.body}`).toBeLessThan(500);
      expect([400, 404]).toContain(res.statusCode);
    }
  });

  const big = 'a'.repeat(10_000);
  // was: POST /auth/register cases (API-1). Email and invite limits move to /email/start; the password limits map to
  // the one secret the client now sends, the 6-digit code / link token on /email/verify.
  const startCases: [string, Record<string, unknown>][] = [
    ['email over 254 chars', { email: `${'a'.repeat(250)}@example.com` }],
    ['10 KB email', { email: `${big}@example.com` }],
    ['inviteCode over 64 chars', { email: uniqueEmail(), inviteCode: 'x'.repeat(65) }],
    ['inviteCode as a number', { email: uniqueEmail(), inviteCode: 123 }],
    ['email as a number', { email: 123 }],
    ['email as an object', { email: { $ne: null } }],
    ['missing email', {}],
    ['invalid email', { email: 'not-an-email' }],
  ];
  for (const [label, payload] of startCases) {
    it(`POST /auth/email/start: ${label} -> 400 (CR-1.1)`, async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/email/start',
        remoteAddress: randomIp(),
        payload,
      });
      expectError(res, 400, 'VALIDATION_ERROR');
    });
  }
  const verifyCases: [string, Record<string, unknown>][] = [
    ['code of 5 digits (was: password of 7 chars)', { email: uniqueEmail(), code: '12345' }],
    ['code of 7 digits (was: password over 128 chars)', { email: uniqueEmail(), code: '1234567' }],
    ['link token over 128 chars (was: password over 128 chars)', { token: 't'.repeat(129) }],
    ['code as boolean (was: password as boolean)', { email: uniqueEmail(), code: true }],
    ['code as array (was: password as array)', { email: uniqueEmail(), code: ['123456'] }],
    ['code as a number', { email: uniqueEmail(), code: 123456 }],
    ['code with letters', { email: uniqueEmail(), code: '12345a' }],
    ['missing code (was: missing password)', { email: uniqueEmail() }],
    ['code without email', { code: '123456' }],
    ['code and link token together', { email: uniqueEmail(), code: '123456', token: 'abc' }],
    ['empty link token', { token: '' }],
    ['email as an object', { email: { $ne: null }, code: '123456' }],
    ['invalid email', { email: 'not-an-email', code: '123456' }],
  ];
  for (const [label, payload] of verifyCases) {
    it(`POST /auth/email/verify: ${label} -> 400 (CR-1.2)`, async () => {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/email/verify',
        remoteAddress: randomIp(),
        payload,
      });
      expectError(res, 400, 'VALIDATION_ERROR');
    });
  }

  it('POST /auth/email/verify: wrong types and huge values -> 400 (was: POST /auth/login, API-2)', async () => {
    for (const payload of [
      { email: 1, code: '123456' },
      { email: uniqueEmail(), code: { $gt: '' } },
      { email: `${big}@example.com`, code: '123456' },
      { email: uniqueEmail(), code: big },
      { token: big },
      { token: { $ne: null } },
      {},
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/email/verify',
        remoteAddress: randomIp(),
        payload,
      });
      expectError(res, 400, 'VALIDATION_ERROR');
    }
  });

  const profileCases: [string, Record<string, unknown>][] = [
    ['displayName over 50', { ...profile, displayName: 'x'.repeat(51) }],
    ['displayName 10 KB', { ...profile, displayName: big }],
    ['displayName empty', { ...profile, displayName: '' }],
    ['displayName only spaces', { ...profile, displayName: '   ' }],
    ['displayName as number', { ...profile, displayName: 5 }],
    ['experience not in enum', { ...profile, experience: 'pro' }],
    ['goal not in enum', { ...profile, goal: INJECTION }],
    ['daysPerWeek negative', { ...profile, daysPerWeek: -1 }],
    ['daysPerWeek 6', { ...profile, daysPerWeek: 6 }],
    ['daysPerWeek string', { ...profile, daysPerWeek: '3' }],
    ['daysPerWeek fractional', { ...profile, daysPerWeek: 2.5 }],
    ['sessionMinutes huge', { ...profile, sessionMinutes: 1e308 }],
    ['heightCm 0', { ...profile, heightCm: 0 }],
    ['heightCm negative', { ...profile, heightCm: -170 }],
    ['weightKg 251', { ...profile, weightKg: 251 }],
    ['weightKg string', { ...profile, weightKg: '70' }],
    ['settings an array', { ...profile, settings: [1, 2] }],
    ['settings a string', { ...profile, settings: 'x' }],
    ['settings.voice.volume 2', { ...profile, settings: { voice: { volume: 2 } } }],
    [
      'settings.voice.voiceName 101 chars',
      { ...profile, settings: { voice: { voiceName: 'v'.repeat(101) } } },
    ],
    ['missing required fields', { displayName: 'A' }],
  ];
  for (const [label, payload] of profileCases) {
    it(`PUT /me/profile: ${label} -> 400 (FR-4, API-4)`, async () => {
      const res = await app.inject({ method: 'PUT', url: '/api/me/profile', headers: a.h, payload });
      expectError(res, 400, 'VALIDATION_ERROR');
    });
  }

  it('PUT /me/profile with a NUL byte in displayName is 400 or stored, never 500', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/me/profile',
      headers: a.h,
      payload: { ...profile, displayName: 'a\u0000b' },
    });
    expect(res.statusCode, res.body).toBeLessThan(500);
  });

  it('PUT /me/profile with a NUL byte inside settings (jsonb) is 400 or stored, never 500', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/me/profile',
      headers: a.h,
      payload: { ...profile, settings: { voice: { voiceName: 'x\u0000y' } } },
    });
    expect(res.statusCode, res.body).toBeLessThan(500);
  });

  it('PUT /me/profile with lone surrogates and emoji in displayName never 500s', async () => {
    for (const displayName of ['\ud800', 'Ana \u{1F600}', '‮evil', 'x'.repeat(49) + '\u{1F600}']) {
      const res = await app.inject({
        method: 'PUT',
        url: '/api/me/profile',
        headers: a.h,
        payload: { ...profile, displayName },
      });
      expect(res.statusCode, `${JSON.stringify(displayName)} -> ${res.body}`).toBeLessThan(500);
    }
    await app.inject({ method: 'PUT', url: '/api/me/profile', headers: a.h, payload: profile });
  });

  it('POST /me/safety: wrong types and missing answers -> 400 (API-5)', async () => {
    for (const payload of [
      { accepted: false, answers },
      { accepted: 'true', answers },
      { accepted: true, answers: { ...answers, chestPain: 'no' } },
      { accepted: true, answers: { heartCondition: false } },
      { accepted: true, answers, clearanceAcknowledged: 'yes' },
      { accepted: true },
    ]) {
      const res = await app.inject({ method: 'POST', url: '/api/me/safety', headers: a.h, payload });
      expectError(res, 400, 'VALIDATION_ERROR');
    }
  });

  it('POST /sessions: invalid planId, week and sessionIndex -> 400 (API-9)', async () => {
    for (const payload of [
      { planId: 'not-a-uuid', week: 1, sessionIndex: 0 },
      { planId: INJECTION, week: 1, sessionIndex: 0 },
      { planId: a.planId, week: 0, sessionIndex: 0 },
      { planId: a.planId, week: 5, sessionIndex: 0 },
      { planId: a.planId, week: 1.5, sessionIndex: 0 },
      { planId: a.planId, week: '1', sessionIndex: 0 },
      { planId: a.planId, week: 1, sessionIndex: -1 },
      { planId: a.planId, week: 1, sessionIndex: 1e20 },
      { planId: a.planId, week: 1 },
    ]) {
      const res = await app.inject({ method: 'POST', url: '/api/sessions', headers: a.h, payload });
      expectError(res, 400, 'VALIDATION_ERROR');
    }
  });

  it('POST /sessions/:id/sets: out-of-range and wrong-type fields -> 400 (API-12)', async () => {
    const base = setFor(a.block, { setNumber: 3 });
    for (const over of [
      { exerciseId: 'deadlift' },
      { exerciseId: INJECTION },
      { setNumber: 0 },
      { setNumber: 6 },
      { setNumber: -1 },
      { setNumber: '1' },
      { repsDone: -1 },
      { repsDone: 201 },
      { partialReps: -5 },
      { holdSeconds: 601 },
      { avgRepMs: 60001 },
      { rpe: 0 },
      { rpe: 11 },
      { rpe: 5.5 },
      { pain: 'agony' },
      { topFormIssue: INJECTION },
      { reps: 'many' },
      { reps: [{ durationMs: -1, minAngle: 0, maxAngle: 0, rules: [] }] },
      { reps: [{ durationMs: 1, minAngle: -1, maxAngle: 0, rules: [] }] },
      { reps: [{ durationMs: 1, minAngle: 0, maxAngle: 361, rules: [] }] },
      { reps: [{ durationMs: 1, minAngle: 0, maxAngle: 0, rules: [INJECTION] }] },
    ]) {
      const res = await app.inject({
        method: 'POST',
        url: `/api/sessions/${a.sessionId}/sets`,
        headers: a.h,
        payload: { ...base, ...over },
      });
      expect(res.statusCode, `${JSON.stringify(over)} -> ${res.body}`).toBe(400);
    }
  });

  it('POST /coach/next-set and /coach/summary: invalid ids and enums -> 400 (API-14, API-15)', async () => {
    for (const payload of [
      { sessionId: 'nope', exerciseId: 'squat', setNumber: 1 },
      { sessionId: a.sessionId, exerciseId: INJECTION, setNumber: 1 },
      { sessionId: a.sessionId, exerciseId: 'squat', setNumber: 0 },
      { sessionId: a.sessionId, exerciseId: 'squat', setNumber: 6 },
      { sessionId: a.sessionId, exerciseId: 'squat', setNumber: '1' },
    ]) {
      expectError(
        await app.inject({ method: 'POST', url: '/api/coach/next-set', headers: a.h, payload }),
        400,
      );
    }
    for (const payload of [{ sessionId: 'nope' }, { sessionId: INJECTION }, { sessionId: 1 }, {}]) {
      expectError(
        await app.inject({ method: 'POST', url: '/api/coach/summary', headers: a.h, payload }),
        400,
      );
    }
  });

  it('DELETE /me: missing, empty, wrong-type and oversized code, or the old password form -> 400 (API-19, CR-1.5)', async () => {
    for (const payload of [
      {},
      { code: '' },
      { code: 123456 },
      { code: '1'.repeat(129) },
      { code: '12345' },
      { code: '12345a' },
      { token: 'x'.repeat(43) },
      { password: 'Passw0rd!' },
    ]) {
      expectError(await app.inject({ method: 'DELETE', url: '/api/me', headers: a.h, payload }), 400);
    }
    // the account is still there
    expect((await app.inject({ method: 'GET', url: '/api/me/profile', headers: a.h })).statusCode).toBe(200);
  });

  const badIds = [
    'not-a-uuid',
    '123',
    encodeURIComponent(INJECTION),
    '..%2F..%2Fetc%2Fpasswd',
    '00000000-0000-0000-0000-00000000000g',
    `${randomUUID()}x`,
  ];
  for (const id of badIds) {
    it(`path id "${decodeURIComponent(id)}" -> 400 on every :id route`, async () => {
      for (const [method, url] of [
        ['GET', `/api/sessions/${id}`],
        ['DELETE', `/api/sessions/${id}`],
        ['POST', `/api/sessions/${id}/complete`],
        ['POST', `/api/sessions/${id}/sets`],
      ] as const) {
        const res = await app.inject({
          method,
          url,
          headers: a.h,
          ...(url.endsWith('/sets') ? { payload: setFor(a.block, { setNumber: 4 }) } : {}),
        });
        expect(res.statusCode, `${method} ${url} -> ${res.body}`).toBeLessThan(500);
        expect([400, 404]).toContain(res.statusCode);
        if (!id.includes('%2F')) expect(res.statusCode, `${method} ${url}`).toBe(400);
      }
    });
  }

  it('GET /sessions: bad limit / offset -> 400 (API-10, api-contract.md §Lists)', async () => {
    for (const q of [
      'limit=0',
      'limit=101',
      'limit=-1',
      'limit=abc',
      'limit=1.5',
      'offset=-1',
      'offset=abc',
      'offset=1e20',
      'offset=99999999999999999999999',
      `limit=${encodeURIComponent(INJECTION)}`,
      `offset=${encodeURIComponent('0; DROP TABLE users')}`,
    ]) {
      const res = await app.inject({ method: 'GET', url: `/api/sessions?${q}`, headers: a.h });
      expect(res.statusCode, `${q} -> ${res.body}`).toBe(400);
    }
  });

  it('GET /sessions: a deep but valid offset answers 200 with an empty page, not 500', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/sessions?offset=2147483647', headers: a.h });
    expect(res.statusCode, res.body).toBeLessThan(500);
    const res2 = await app.inject({
      method: 'GET',
      url: '/api/sessions?offset=9007199254740991',
      headers: a.h,
    });
    expect(res2.statusCode, res2.body).toBeLessThan(500);
  });

  it('a body over 100 KB is rejected with 413 PAYLOAD_TOO_LARGE, not 500 (security.md bodyLimit)', async () => {
    const res = await app.inject({
      method: 'PUT',
      url: '/api/me/profile',
      headers: a.h,
      payload: { ...profile, displayName: 'x'.repeat(120 * 1024) },
    });
    expectError(res, 413, 'PAYLOAD_TOO_LARGE');
    for (const [url, payload] of [
      ['/api/auth/email/start', { email: uniqueEmail(), inviteCode: 'x'.repeat(200 * 1024) }],
      ['/api/auth/email/verify', { token: 'x'.repeat(200 * 1024) }],
    ] as const) {
      const res = await app.inject({ method: 'POST', url, remoteAddress: randomIp(), payload });
      expect(res.statusCode, url).toBe(413);
    }
  });

  it('deeply nested JSON does not crash the server', async () => {
    const deep = '{"a":'.repeat(5000) + '1' + '}'.repeat(5000);
    const res = await app.inject({
      method: 'PUT',
      url: '/api/me/profile',
      headers: { ...a.h, 'content-type': 'application/json' },
      payload: `{"displayName":"A","experience":"beginner","goal":"strength","daysPerWeek":3,"sessionMinutes":30,"settings":${deep}}`,
    });
    expect(res.statusCode, res.body).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
  });

  it('an unknown route is 404 in the error shape and unknown methods never 500', async () => {
    expectError(await app.inject({ method: 'GET', url: '/api/admin' }), 404, 'NOT_FOUND');
    const res = await app.inject({ method: 'PATCH', url: '/api/me/profile', headers: a.h, payload: profile });
    expect(res.statusCode).toBeLessThan(500);
  });
});

// ---------- 5. Injection ----------

describe(`SQL injection: "${INJECTION}" is treated as data (AGENTS.md non-negotiables, security.md §Injection)`, () => {
  it('an injection code or link token for a real email is 400 or 401 CODE_INVALID, never a sign-in', async () => {
    // was: login with an injection password for a real email is 401 (POST /auth/login, removed by CR-1.3)
    const u = await createUser(app);
    await emailCode(app, u.user.email); // a live code exists, so a bypass would have something to match
    const asCode = await app.inject({
      method: 'POST',
      url: '/api/auth/email/verify',
      remoteAddress: randomIp(),
      payload: { email: u.user.email, code: `${INJECTION}xx` },
    });
    expectError(asCode, 400, 'VALIDATION_ERROR');
    for (const token of [
      INJECTION,
      `x' OR consumed_at IS NULL --`,
      "'; UPDATE email_login_codes SET attempts = 0; --",
    ]) {
      const asToken = await app.inject({
        method: 'POST',
        url: '/api/auth/email/verify',
        remoteAddress: randomIp(),
        payload: { token },
      });
      expectError(asToken, 401, 'CODE_INVALID');
    }
    const { rows } = await testPool().query(
      'SELECT count(*)::int AS n FROM email_login_codes WHERE email = $1 AND consumed_at IS NULL',
      [u.user.email],
    );
    expect(rows[0].n).toBe(1);
  });

  it('an email with a quote signs up and signs in as plain data', async () => {
    const email = `o'neil-${randomUUID().slice(0, 8)}@example.com`;
    const reg = await emailSignIn(app, email);
    expect(reg.statusCode).toBe(200);
    expect(reg.json()).toMatchObject({ created: true, user: { email } });
    const login = await emailSignIn(app, email);
    expect(login.statusCode).toBe(200);
    expect(login.json()).toMatchObject({ created: false, user: { email, id: reg.json().user.id } });
  });

  it('an injection email for sign-in is 400 or 401, never a sign-in', async () => {
    for (const email of [`${INJECTION}@example.com`, `admin'--@example.com`, `x@example.com' OR '1'='1`]) {
      const start = await app.inject({
        method: 'POST',
        url: '/api/auth/email/start',
        remoteAddress: randomIp(),
        payload: { email },
      });
      expect([202, 400]).toContain(start.statusCode);
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/email/verify',
        remoteAddress: randomIp(),
        payload: { email, code: '000000' },
      });
      expect([400, 401]).toContain(res.statusCode);
    }
  });

  it('displayName and settings.voiceName store the payload verbatim', async () => {
    const u = await createUser(app);
    const h = authHeader(u.token);
    const payload = {
      ...profile,
      displayName: `${INJECTION}`,
      settings: { voice: { voiceName: `x'); DROP TABLE users; --` } },
    };
    expect(
      (await app.inject({ method: 'PUT', url: '/api/me/profile', headers: h, payload })).statusCode,
    ).toBe(200);
    const got = (await app.inject({ method: 'GET', url: '/api/me/profile', headers: h })).json() as {
      displayName: string;
      settings: { voice: { voiceName: string } };
    };
    expect(got.displayName).toBe(INJECTION);
    expect(got.settings.voice.voiceName).toBe(`x'); DROP TABLE users; --`);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM users');
    expect(rows[0].n).toBeGreaterThan(1);
  });

  it('an injection invite code is INVITE_INVALID in invite mode', async () => {
    const inv = await makeApp({ REGISTRATION_MODE: 'invite', JWT_SECRET: SECRET });
    extraApps.push(inv);
    for (const inviteCode of [
      INJECTION,
      `x' OR uses < max_uses --`,
      "'; UPDATE invite_codes SET uses = 0; --",
    ]) {
      const res = await emailSignIn(inv, uniqueEmail(), { inviteCode });
      expectError(res, 422, 'INVITE_INVALID');
    }
  });

  it('an injection x-request-id header is not echoed back', async () => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/healthz',
      headers: { 'x-request-id': INJECTION },
    });
    expect(res.statusCode).toBe(200);
    expect(res.headers['x-request-id']).not.toBe(INJECTION);
  });

  it('injection in query params of GET /exercises and /plans/active is ignored or 400, never 500', async () => {
    const u = await createUser(app);
    for (const url of [
      `/api/exercises?id=${encodeURIComponent(INJECTION)}`,
      `/api/plans/active?id=${encodeURIComponent(INJECTION)}`,
      `/api/coach/status?provider=${encodeURIComponent(INJECTION)}`,
    ]) {
      const res = await app.inject({ method: 'GET', url, headers: authHeader(u.token) });
      expect(res.statusCode, url).toBeLessThan(500);
    }
  });
});

// ---------- 6. Feature-specific: user-presented tokens (invite codes, FR-43, AB-5) ----------

describe('invite codes (security.md §Tokens or codes users present, FR-43, AB-5, DM-7)', () => {
  let inv: FastifyInstance;
  beforeAll(async () => {
    inv = await makeApp({
      REGISTRATION_MODE: 'invite',
      JWT_SECRET: SECRET,
      EMAIL_START_IP_LIMIT_PER_HOUR: '1000',
      EMAIL_VERIFY_IP_LIMIT_PER_15MIN: '1000',
    });
    extraApps.push(inv);
  });
  /** Sign-up in invite mode (was: POST /auth/register): the invite goes with /email/start, redeemed at /verify. */
  const register = (inviteCode: string | undefined, email = uniqueEmail('inv')) =>
    emailSignIn(inv, email, { inviteCode });

  it('generated codes carry at least 128 bits (≥ 26 base32 chars) and do not repeat', () => {
    const codes = new Set(Array.from({ length: 2000 }, () => generateInviteCode()));
    expect(codes.size).toBe(2000);
    for (const c of codes) expect(c.length).toBeGreaterThanOrEqual(26);
  });

  it('codes are stored hashed: no column of invite_codes holds the plain code (DM-7)', async () => {
    const { code } = await createInvite(testPool(), { uses: 1, days: 14 });
    const { rows } = await testPool().query('SELECT row_to_json(i)::text AS r FROM invite_codes i');
    for (const r of rows) {
      expect(r.r).not.toContain(code);
      expect(r.r.toLowerCase()).not.toContain(code.toLowerCase());
    }
  });

  it('a 1-use code works once; the second use is INVITE_INVALID (single use)', async () => {
    const { code } = await createInvite(testPool(), { uses: 1, days: 14 });
    const first = await register(code);
    expect(first.statusCode).toBe(200);
    expect(first.json().created).toBe(true);
    expectError(await register(code), 422, 'INVITE_INVALID');
  });

  it('unknown, expired and used-up codes get one identical error (AB-5, FR-43)', async () => {
    const used = await createInvite(testPool(), { uses: 1, days: 14 });
    expect((await register(used.code)).statusCode).toBe(200);
    const expired = await createInvite(testPool(), {
      uses: 5,
      days: 1,
      now: new Date(Date.now() - 3 * 86_400_000),
    });
    const r1 = await register(generateInviteCode());
    const r2 = await register(expired.code);
    const r3 = await register(used.code);
    for (const r of [r1, r2, r3]) expectError(r, 422, 'INVITE_INVALID');
    expect(r1.json()).toEqual(r2.json());
    expect(r2.json()).toEqual(r3.json());
  });

  it('a taken email does not burn an invite use (EC-11 adjacent)', async () => {
    // was: register with a taken email is 409 EMAIL_TAKEN. In the email flow a taken email simply signs in
    // (created: false); the invite sent with it must not be redeemed.
    const { code } = await createInvite(testPool(), { uses: 1, days: 14 });
    const email = uniqueEmail('dup');
    const first = await createInvite(testPool(), { uses: 1, days: 14 });
    const created = await register(first.code, email);
    expect(created.statusCode).toBe(200);
    expect(created.json().created).toBe(true);
    const again = await register(code, email);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toMatchObject({ created: false, user: { id: created.json().user.id } });
    const other = await register(code);
    expect(other.statusCode).toBe(200);
    expect(other.json().created).toBe(true);
  });

  it('a 1-use code redeemed by 10 parallel registrations succeeds exactly once (EC-11, correctness.md)', async () => {
    const { code } = await createInvite(testPool(), { uses: 1, days: 14 });
    const emails = Array.from({ length: 10 }, () => uniqueEmail('par'));
    const results = await Promise.all(emails.map((e) => register(code, e)));
    expect(results.filter((r) => r.statusCode === 200)).toHaveLength(1);
    expect(results.filter((r) => r.statusCode === 422)).toHaveLength(9);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM users WHERE email = ANY($1)', [
      emails,
    ]);
    expect(rows[0].n).toBe(1);
  });

  it('missing / blank code is 400 INVITE_REQUIRED', async () => {
    expectError(await register(undefined), 400, 'INVITE_REQUIRED');
    expectError(await register('   '), 400, 'INVITE_REQUIRED');
  });

  it('the removed POST /auth/register is 404 in invite mode too, so no sign-up path skips the invite (CR-1.3)', async () => {
    const { code } = await createInvite(testPool(), { uses: 1, days: 14 });
    const res = await inv.inject({
      method: 'POST',
      url: '/api/auth/register',
      remoteAddress: randomIp(),
      payload: { email: uniqueEmail('inv'), password: 'Passw0rd!', inviteCode: code },
    });
    expectError(res, 404, 'NOT_FOUND');
    // the invite is still unused
    expect((await register(code)).statusCode).toBe(200);
  });
});

// ---------- 7. Headers, CORS, health, logs ----------

describe('headers and CORS (security.md §Abuse, §Headers per capability, NFR-8)', () => {
  it('API responses carry helmet headers and no x-powered-by', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/healthz' });
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it('CORS never allows a foreign origin and never answers *', async () => {
    const res = await app.inject({
      method: 'OPTIONS',
      url: '/api/auth/email/start',
      headers: { origin: 'https://evil.example', 'access-control-request-method': 'POST' },
    });
    expect(res.headers['access-control-allow-origin']).not.toBe('*');
    expect(res.headers['access-control-allow-origin']).not.toBe('https://evil.example');
    const get = await app.inject({
      method: 'GET',
      url: '/api/config',
      headers: { origin: 'https://evil.example' },
    });
    expect(get.headers['access-control-allow-origin']).not.toBe('*');
    expect(get.headers['access-control-allow-origin']).not.toBe('https://evil.example');
  });

  it('web CSP matches NFR-8 and forbids inline scripts, eval and wildcards', () => {
    const conf = readFileSync(join(__dirname, '..', 'web', 'security-headers.conf'), 'utf8');
    const csp = /Content-Security-Policy\s+"([^"]+)"/.exec(conf)?.[1] ?? '';
    const directive = (name: string) =>
      csp
        .split(';')
        .map((d) => d.trim())
        .find((d) => d.startsWith(`${name} `)) ?? '';
    expect(directive('script-src')).toBe("script-src 'self' 'wasm-unsafe-eval'");
    expect(directive('worker-src')).toBe("worker-src 'self' blob:");
    expect(directive('connect-src')).toBe("connect-src 'self'");
    expect(directive('media-src')).toBe("media-src 'self' blob:");
    expect(csp).not.toMatch(/'unsafe-eval'/);
    expect(directive('script-src')).not.toMatch(/'unsafe-inline'/);
    expect(csp).not.toMatch(/(^|\s)\*(\s|;|$)/);
    expect(directive('frame-ancestors')).toBe("frame-ancestors 'none'");
    const pp = /Permissions-Policy\s+"([^"]+)"/.exec(conf)?.[1] ?? '';
    expect(pp).toContain('camera=(self)');
    expect(pp).toContain('microphone=(self)');
    expect(pp).not.toMatch(/camera=\*|microphone=\*/);
  });

  it('HSTS is sent when PUBLIC_ORIGIN is https (FR-42)', async () => {
    const prod = await makeApp({ PUBLIC_ORIGIN: 'https://health.example.org', JWT_SECRET: SECRET });
    extraApps.push(prod);
    const res = await prod.inject({ method: 'GET', url: '/api/healthz' });
    expect(String(res.headers['strict-transport-security'])).toMatch(/max-age=\d{7,}/);
  });
});

describe('secrets never leave through logs or health (security.md §Logs, NFR-13, FR-46, AC-20)', () => {
  const PROVIDER_TOKEN = ['sk', 'provider', 'secret', 'token', 'abcdef123456'].join('-'); // built at runtime so the repo secret scan does not flag a fake value
  const PROVIDER_URL = 'https://llm-secret-host.example.org/v1';
  const hostedEnv = {
    COACH_PROVIDERS: 'hosted,rules',
    COACH_HOSTED_KIND: 'openai_compatible',
    COACH_HOSTED_BASE_URL: PROVIDER_URL,
    COACH_HOSTED_MODEL: 'secret-model-name',
    COACH_HOSTED_AUTH_TOKEN: PROVIDER_TOKEN,
  };
  const okFetch = (async () =>
    new Response(
      JSON.stringify({
        choices: [
          {
            message: {
              content: JSON.stringify({
                action: 'continue',
                targetReps: 9,
                restSeconds: 60,
                message: 'Good set.',
              }),
            },
          },
        ],
        usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    )) as typeof fetch;

  it('app logs at trace level contain no sign-in code, link token, refresh cookie, JWT, invite code or provider token', async () => {
    // was: "... no password, JWT, invite code or provider token" (passwords removed by CR-1.3; the email code, the
    // link token and the refresh cookie are the secrets that replaced them)
    const lines: string[] = [];
    const logged = await makeApp(
      {
        ...hostedEnv,
        REGISTRATION_MODE: 'invite',
        JWT_SECRET: SECRET,
        LOG_LEVEL: 'trace',
        COACH_USER_MINUTE_LIMIT: '1000',
        COACH_USER_HOURLY_LIMIT: '1000',
      },
      { coach: { fetch: okFetch }, logStream: { write: (m) => void lines.push(m) } },
    );
    extraApps.push(logged);
    const outbox = outboxOf(logged)!;
    const { code } = await createInvite(testPool(), { uses: 1, days: 14 });
    const email = uniqueEmail('logs');
    // sign-up with an invite and the emailed code
    const reg = await emailSignIn(logged, email, { inviteCode: code });
    expect(reg.statusCode).toBe(200);
    const code1 = outbox.codeFor(email);
    const link1 = outbox.tokenFor(email);
    const token = (reg.json() as { token: string }).token;
    const cookie1 = refreshCookieOf(reg);
    const h = authHeader(token);
    // sign-in again through the emailed link
    expect(
      (
        await logged.inject({
          method: 'POST',
          url: '/api/auth/email/start',
          remoteAddress: randomIp(),
          payload: { email },
        })
      ).statusCode,
    ).toBe(202);
    const code2 = outbox.codeFor(email);
    const link2 = outbox.tokenFor(email);
    const login = await logged.inject({
      method: 'POST',
      url: '/api/auth/email/verify',
      remoteAddress: randomIp(),
      payload: { token: link2 },
    });
    expect(login.statusCode).toBe(200);
    const token2 = (login.json() as { token: string }).token;
    const cookie2 = refreshCookieOf(login);
    const refresh = await cookieRefresh(logged, cookie1);
    expect(refresh.statusCode).toBe(200);
    const token3 = (refresh.json() as { token: string }).token;
    const cookie3 = refreshCookieOf(refresh);
    // a failed sign-in with a secret-looking link token, a wrong code, and a garbage-but-secret-looking bearer
    await logged.inject({
      method: 'POST',
      url: '/api/auth/email/verify',
      remoteAddress: randomIp(),
      payload: { token: 'Wrong-Secret-Link-Token-0123456789' },
    });
    const wrongCode = code2 === '000000' ? '000001' : '000000';
    await logged.inject({
      method: 'POST',
      url: '/api/auth/email/verify',
      remoteAddress: randomIp(),
      payload: { email, code: wrongCode },
    });
    await logged.inject({
      method: 'GET',
      url: '/api/me/profile',
      headers: { authorization: 'Bearer leaked-bearer-value-999' },
    });
    await logged.inject({
      method: 'GET',
      url: '/api/me/profile',
      headers: { ...h, cookie: 'session=cookie-secret-777' },
    });
    // validation failures that echo details must not carry the secrets either
    await logged.inject({
      method: 'POST',
      url: '/api/auth/email/start',
      remoteAddress: randomIp(),
      payload: { email: 'bad', inviteCode: code },
    });
    await logged.inject({
      method: 'POST',
      url: '/api/auth/email/verify',
      remoteAddress: randomIp(),
      payload: { email: 'bad', code: 'Echo-Secret-Code', token: 'Echo-Secret-Link-Token' },
    });
    // a coach call through the hosted provider
    await logged.inject({ method: 'PUT', url: '/api/me/profile', headers: h, payload: profile });
    await logged.inject({
      method: 'POST',
      url: '/api/me/safety',
      headers: h,
      payload: { accepted: true, answers, clearanceAcknowledged: false },
    });
    await logged.inject({ method: 'POST', url: '/api/coach/plan', headers: h });
    await logged.inject({ method: 'GET', url: '/api/health' });
    await logged.inject({ method: 'GET', url: '/api/coach/status', headers: h });
    // delete the account: a wrong code, then the right one
    const deleteCode = await emailCode(logged, email);
    const wrongDelete = deleteCode === '999999' ? '999998' : '999999';
    await logged.inject({ method: 'DELETE', url: '/api/me', headers: h, payload: { code: wrongDelete } });
    expect(
      (await logged.inject({ method: 'DELETE', url: '/api/me', headers: h, payload: { code: deleteCode } }))
        .statusCode,
    ).toBe(204);

    const logs = lines.join('');
    expect(logs.length).toBeGreaterThan(0);
    for (const secret of [
      'Wrong-Secret-Link-Token-0123456789',
      'Echo-Secret-Code',
      'Echo-Secret-Link-Token',
      link1,
      link2,
      cookie1.split('=')[1]!,
      cookie2.split('=')[1]!,
      cookie3.split('=')[1]!,
      token,
      token2,
      token3,
      token.split('.')[2]!,
      'leaked-bearer-value-999',
      'cookie-secret-777',
      code,
      PROVIDER_TOKEN,
      SECRET,
    ]) {
      expect(logs, `log output leaks ${secret.slice(0, 6)}…`).not.toContain(secret);
    }
    // 6-digit codes: match them as whole numbers, so digits inside timestamps do not count
    for (const digits of [code1, code2, wrongCode, deleteCode, wrongDelete]) {
      expect(logs, `log output leaks the code ${digits}`).not.toMatch(
        new RegExp(`(?<![\\d.])${digits}(?!\\d)`),
      );
    }
    // NFR-13: never the prompt
    expect(logs).not.toMatch(/"role"\s*:\s*"system"/);
  });

  it('GET /api/health and /api/coach/status never return the provider URL, token or model credentials (FR-46, AC-20)', async () => {
    const h = await makeApp({ ...hostedEnv, JWT_SECRET: SECRET }, { coach: { fetch: okFetch } });
    extraApps.push(h);
    const health = await h.inject({ method: 'GET', url: '/api/health' });
    expect(health.statusCode).toBe(200);
    const u = await createUser(h);
    const status = await h.inject({ method: 'GET', url: '/api/coach/status', headers: authHeader(u.token) });
    for (const body of [health.body, status.body]) {
      expect(body).not.toContain(PROVIDER_TOKEN);
      expect(body).not.toContain('llm-secret-host');
      expect(body).not.toContain('https://');
    }
  });

  it('a 500 never leaks a stack trace or SQL (security.md §Leakage)', async () => {
    // A pool that throws a SQL-looking error on every query
    const broken = await makeApp(
      { JWT_SECRET: SECRET },
      {
        pool: {
          query: async () => {
            throw Object.assign(new Error('relation "users" does not exist at SELECT * FROM users'), {
              code: '42P01',
            });
          },
          connect: async () => {
            throw new Error('connect ECONNREFUSED 10.0.0.5:5432 password=hunter2');
          },
          end: async () => undefined,
          on: () => undefined,
        } as never,
      },
    );
    extraApps.push(broken);
    const res = await broken.inject({
      method: 'POST',
      url: '/api/auth/email/start',
      remoteAddress: randomIp(),
      payload: { email: uniqueEmail() },
    });
    expect(res.statusCode).toBe(500);
    expect(res.json()).toEqual({ error: { code: 'INTERNAL', message: 'Something went wrong', details: [] } });
    expect(res.body).not.toMatch(/SELECT|relation|stack|ECONNREFUSED|hunter2|at \w+ \(/);
  });
});

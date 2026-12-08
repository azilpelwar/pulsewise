// @covers auth
import { createHmac } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { makeApp, outboxOf } from './helpers/app.js';
import { authHeader, createUser, decodeJwt, randomIp, uniqueEmail } from './helpers/auth.js';
import { closeTestPool, resetDb } from './helpers/db.js';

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

function refresh(app: FastifyInstance, token?: string) {
  return app.inject({
    method: 'POST',
    url: '/api/auth/refresh',
    remoteAddress: randomIp(),
    headers: token === undefined ? {} : authHeader(token),
  });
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
      expect(res.json()).toEqual({ appName: 'Pulsewise', registrationMode: mode });
    }
  });
});

describe('product name (CR-2.1)', () => {
  it('names the app Pulsewise by default in the sign-in email', async () => {
    const email = uniqueEmail('name');
    const res = await openApp.inject({
      method: 'POST',
      url: '/api/auth/email/start',
      remoteAddress: randomIp(),
      payload: { email },
    });
    expect(res.statusCode).toBe(202);
    const [mail] = outboxOf(openApp)!.to(email);
    expect(mail?.subject).toBe('Your Pulsewise sign-in code');
    expect(mail?.text).toContain('Your Pulsewise sign-in code is');
    expect(`${mail?.subject} ${mail?.text} ${mail?.html}`).not.toMatch(/Health|FormCoach/);
  });
});

describe('removed password routes (CR-1.3, ST-25 cut-over)', () => {
  it('returns 404 for the removed password routes', async () => {
    const { user, token } = await createUser(openApp);
    for (const url of ['/api/auth/register', '/api/auth/login']) {
      for (const app of [openApp, inviteApp, closedApp]) {
        const res = await app.inject({
          method: 'POST',
          url,
          remoteAddress: randomIp(),
          payload: { email: user.email, password: 'Passw0rd!' },
        });
        expect(res.statusCode, url).toBe(404);
        expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found', details: [] } });
      }
    }

    // The password-era Bearer refresh (D-6) is gone: a valid access token alone renews nothing.
    const bearer = await refresh(openApp, token);
    expect(bearer.statusCode).toBe(401);
    expect(bearer.json().error.code).toBe('UNAUTHENTICATED');

    // DELETE /me takes only { code }: the password form is a validation error, and the account stays.
    const del = await openApp.inject({
      method: 'DELETE',
      url: '/api/me',
      headers: authHeader(token),
      payload: { password: 'Passw0rd!' },
    });
    expect(del.statusCode).toBe(400);
    expect(del.json().error.code).toBe('VALIDATION_ERROR');
    const still = await openApp.inject({ method: 'GET', url: '/api/me/profile', headers: authHeader(token) });
    expect(still.statusCode).toBe(200);
  });

  it('signs in by email in every registration mode for an existing account', async () => {
    const { user } = await createUser(openApp);
    for (const app of [inviteApp, closedApp]) {
      const again = await createUser(app, { email: user.email });
      expect(again.user.id).toBe(user.id);
      expect(again.created).toBe(false);
      const p = decodeJwt(again.token);
      expect(p.sub).toBe(user.id);
      expect((p.exp as number) - (p.iat as number)).toBe(3600);
    }
  });
});

describe('POST /api/auth/refresh', () => {
  it('rejects a missing, malformed, wrongly signed or unsigned Bearer token with 401', async () => {
    const { token: good } = await createUser(openApp);
    const [h, payload] = good.split('.');
    const forged = `${h}.${payload}.${createHmac('sha256', 'another-secret').update(`${h}.${payload}`).digest('base64url')}`;
    const none = `${Buffer.from(JSON.stringify({ alg: 'none', typ: 'JWT' })).toString('base64url')}.${payload}.`;
    for (const bad of [undefined, 'garbage', forged, none, good]) {
      const r = await refresh(openApp, bad);
      expect(r.statusCode, String(bad)).toBe(401);
      expect(r.json()).toEqual({
        error: { code: 'UNAUTHENTICATED', message: expect.any(String), details: [] },
      });
    }
  });
});

describe('client address for per-IP limits', () => {
  it('derives the client IP from trusted proxy hops only', async () => {
    const clock = Date.parse('2026-12-07T12:10:00.000Z');
    // POST /auth/email/start allows 20 per IP per hour (CR-1.1).
    const start = (app: FastifyInstance, remoteAddress: string, xff: string) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/email/start',
        remoteAddress,
        headers: { 'x-forwarded-for': xff },
        payload: { email: uniqueEmail('xff') },
      });

    // Default (0 hops): X-Forwarded-For is ignored, so changing it does not dodge the per-IP limit.
    const direct = await makeApp({ REGISTRATION_MODE: 'open' }, { now: () => new Date(clock) });
    try {
      const ip = randomIp();
      for (let i = 0; i < 20; i++) expect((await start(direct, ip, randomIp())).statusCode).toBe(202);
      expect((await start(direct, ip, randomIp())).statusCode).toBe(429);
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
      for (let i = 0; i < 20; i++) {
        expect((await start(proxied, nginx, `${randomIp()}, ${client}`)).statusCode).toBe(202);
      }
      expect((await start(proxied, nginx, `${randomIp()}, ${client}`)).statusCode).toBe(429);
      expect((await start(proxied, nginx, `${randomIp()}, ${randomIp()}`)).statusCode).toBe(202);
    } finally {
      await proxied.close();
    }
  });
});

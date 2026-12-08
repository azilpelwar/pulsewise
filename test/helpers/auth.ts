import { randomInt, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { outboxOf } from './app.js';

export interface TestUser {
  id: string;
  email: string;
  createdAt: string;
}

/** A random client address in 198.18.0.0/15 (benchmarking range), so per-IP limits never collide across tests. */
export function randomIp(): string {
  return `198.${18 + randomInt(2)}.${randomInt(256)}.${1 + randomInt(254)}`;
}

/** A unique email for one test. */
export function uniqueEmail(prefix = 'user'): string {
  return `${prefix}-${randomUUID()}@example.com`;
}

/**
 * Signs a user in through the email flow (POST /api/auth/email/start, then /email/verify with the code from the app's
 * test outbox, CR-1.2) and returns it with its access token and its refresh cookie. A new email creates the account,
 * so the app must allow that (open mode, or `inviteCode` in invite mode). The app must come from `makeApp`.
 */
export async function createUser(
  app: FastifyInstance,
  opts: { email?: string; ip?: string; inviteCode?: string } = {},
): Promise<{ user: TestUser; token: string; cookie: string; created: boolean }> {
  const outbox = outboxOf(app);
  if (!outbox) throw new Error('createUser needs an app built by makeApp without MAIL_TRANSPORT');
  const email = opts.email ?? uniqueEmail();
  const ip = opts.ip ?? randomIp();
  const start = await app.inject({
    method: 'POST',
    url: '/api/auth/email/start',
    remoteAddress: ip,
    payload: { email, ...(opts.inviteCode !== undefined ? { inviteCode: opts.inviteCode } : {}) },
  });
  if (start.statusCode !== 202) throw new Error(`createUser start failed: ${start.statusCode} ${start.body}`);
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/email/verify',
    remoteAddress: ip,
    payload: { email, code: outbox.codeFor(email) },
  });
  if (res.statusCode !== 200) throw new Error(`createUser failed: ${res.statusCode} ${res.body}`);
  const body = res.json() as { token: string; user: TestUser; created: boolean };
  const setCookie = ([] as string[]).concat(res.headers['set-cookie'] ?? []);
  const cookie = (setCookie.find((c) => c.startsWith('pw_refresh=')) ?? '').split(';')[0]!;
  return { user: body.user, token: body.token, cookie, created: body.created };
}

/**
 * A fresh 6-digit email code for `email` (POST /api/auth/email/start, read from the outbox): what DELETE /me needs.
 */
export async function emailCode(app: FastifyInstance, email: string, ip = randomIp()): Promise<string> {
  const outbox = outboxOf(app);
  if (!outbox) throw new Error('emailCode needs an app built by makeApp without MAIL_TRANSPORT');
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/email/start',
    remoteAddress: ip,
    payload: { email },
  });
  if (res.statusCode !== 202) throw new Error(`emailCode failed: ${res.statusCode} ${res.body}`);
  return outbox.codeFor(email);
}

/** Headers for an authenticated inject call. */
export function authHeader(token: string): { authorization: string } {
  return { authorization: `Bearer ${token}` };
}

/** Decodes a JWT payload without verifying it (tests only). */
export function decodeJwt(token: string): Record<string, unknown> {
  const part = token.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8')) as Record<string, unknown>;
}

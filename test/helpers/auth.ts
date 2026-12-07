import { randomInt, randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';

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

/** Registers a user through POST /api/auth/register (app must be in open mode) and returns it with its token. */
export async function createUser(
  app: FastifyInstance,
  opts: { email?: string; password?: string; ip?: string } = {},
): Promise<{ user: TestUser; token: string; password: string }> {
  const password = opts.password ?? 'Passw0rd!';
  const res = await app.inject({
    method: 'POST',
    url: '/api/auth/register',
    remoteAddress: opts.ip ?? randomIp(),
    payload: { email: opts.email ?? uniqueEmail(), password },
  });
  if (res.statusCode !== 201) {
    throw new Error(`createUser failed: ${res.statusCode} ${res.body}`);
  }
  const body = res.json() as { token: string; user: TestUser };
  return { user: body.user, token: body.token, password };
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

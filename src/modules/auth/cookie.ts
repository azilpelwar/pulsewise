import type { FastifyReply, FastifyRequest } from 'fastify';
import type { Config } from '../../config.js';

/** The refresh cookie (CR-1.4, D-46): HttpOnly, SameSite=Strict, only sent to /api/auth. */
export const REFRESH_COOKIE = 'pw_refresh';
const COOKIE_PATH = '/api/auth';

type CookieConfig = Pick<Config, 'COOKIE_SECURE' | 'REFRESH_TTL_DAYS'>;

/**
 * Secure when COOKIE_SECURE=true, never when false, and for `auto` when the request is HTTPS. `request.protocol`
 * honours X-Forwarded-Proto only from the trusted proxy (TRUST_PROXY_HOPS), so a direct caller cannot fake it.
 */
export function cookieSecure(req: FastifyRequest, mode: CookieConfig['COOKIE_SECURE']): boolean {
  if (mode === 'true') return true;
  if (mode === 'false') return false;
  return req.protocol === 'https';
}

export function setRefreshCookie(
  req: FastifyRequest,
  reply: FastifyReply,
  token: string,
  config: CookieConfig,
): void {
  reply.setCookie(REFRESH_COOKIE, token, {
    httpOnly: true,
    sameSite: 'strict',
    path: COOKIE_PATH,
    maxAge: config.REFRESH_TTL_DAYS * 86_400,
    secure: cookieSecure(req, config.COOKIE_SECURE),
  });
}

export function clearRefreshCookie(req: FastifyRequest, reply: FastifyReply, config: CookieConfig): void {
  reply.setCookie(REFRESH_COOKIE, '', {
    httpOnly: true,
    sameSite: 'strict',
    path: COOKIE_PATH,
    maxAge: 0,
    expires: new Date(0),
    secure: cookieSecure(req, config.COOKIE_SECURE),
  });
}

/** The refresh token from the request's cookie, or null (missing, empty or absurdly long). */
export function readRefreshCookie(req: FastifyRequest): string | null {
  const v = req.cookies?.[REFRESH_COOKIE];
  return typeof v === 'string' && v.length > 0 && v.length <= 128 ? v : null;
}

/** Refresh and logout need a JSON content type (forces a CORS preflight; D-46 CSRF). */
export function isJsonRequest(req: FastifyRequest): boolean {
  return /^application\/json\b/i.test(req.headers['content-type'] ?? '');
}

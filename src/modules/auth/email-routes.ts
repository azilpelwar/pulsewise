import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { Config } from '../../config.js';
import { appError } from '../../lib/errors.js';
import { clearRefreshCookie, isJsonRequest, readRefreshCookie, setRefreshCookie } from './cookie.js';
import type { EmailLogin } from './email-service.js';
import type { RefreshService } from './refresh-service.js';
import {
  emailStartBody,
  emailStartResponse,
  emailVerifyBody,
  emailVerifyResponse,
  refreshResponse,
} from './schema.js';

export interface EmailRoutesOptions {
  emailLogin: EmailLogin;
  refresh: RefreshService;
  config: Pick<Config, 'COOKIE_SECURE' | 'REFRESH_TTL_DAYS'>;
}

const notJson = () => appError('VALIDATION_ERROR', 'Send content-type: application/json');

/**
 * POST /auth/email/start, /auth/email/verify, /auth/refresh (pw_refresh cookie only), /auth/logout
 * (docs/API.md §Public, CR-1). Mounted under /api.
 */
export const emailAuthRoutes: FastifyPluginAsync<EmailRoutesOptions> = async (app, opts) => {
  const { emailLogin, refresh, config } = opts;
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post(
    '/auth/email/start',
    { schema: { body: emailStartBody, response: { 202: emailStartResponse } } },
    async (req, reply) => {
      await emailLogin.start(req.body, req.ip);
      return reply.status(202).send({ sent: true });
    },
  );

  r.post(
    '/auth/email/verify',
    { schema: { body: emailVerifyBody, response: { 200: emailVerifyResponse } } },
    async (req, reply) => {
      const { user, created, refreshToken } = await emailLogin.verify(req.body, req.ip, (client, userId) =>
        refresh.issue(client, userId),
      );
      setRefreshCookie(req, reply, refreshToken, config);
      return { token: app.signToken(user.id), user, created };
    },
  );

  r.post('/auth/refresh', { schema: { response: { 200: refreshResponse } } }, async (req, reply) => {
    const cookie = readRefreshCookie(req);
    // No cookie (a guest, or the old Bearer-only form, which is gone since CR-1.3): 401 before any rate-limit count.
    if (cookie === null) throw appError('UNAUTHENTICATED', 'Authentication required');
    if (!isJsonRequest(req)) throw notJson();
    const out = await refresh.rotate(cookie, req.ip);
    setRefreshCookie(req, reply, out.refreshToken, config);
    return { token: out.accessToken, user: out.user };
  });

  r.post('/auth/logout', async (req, reply) => {
    if (!isJsonRequest(req)) throw notJson();
    await refresh.logout(readRefreshCookie(req));
    clearRefreshCookie(req, reply, config);
    return reply.status(204).send();
  });
};

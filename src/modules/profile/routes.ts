import { userExists } from '../auth/repo.js';
import { appError } from '../../lib/errors.js';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { deleteAccountBody, profileBody, profileResponse } from './schema.js';
import { clearRefreshCookie } from '../auth/cookie.js';
import type { EmailLogin } from '../auth/email-service.js';
import type { Config } from '../../config.js';
import { deleteAccountWithCode, getProfile, saveProfile } from './service.js';

export interface ProfileRoutesOptions {
  /** Checks a fresh email code for DELETE /me { code } (CR-1.5). */
  consumeLoginCode: EmailLogin['consumeLoginCode'];
  config: Pick<Config, 'COOKIE_SECURE' | 'REFRESH_TTL_DAYS'>;
}

/** GET/PUT /me/profile, DELETE /me (docs/API.md §Me). Mounted under /api. */
export const profileRoutes: FastifyPluginAsync<ProfileRoutesOptions> = async (app, opts) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const auth = { onRequest: [app.authenticate] };

  r.get('/me/profile', { ...auth, schema: { response: { 200: profileResponse } } }, async (req) => {
    // A token that outlives its deleted account gets 401, like the other /me routes.
    if (!(await userExists(app.db, req.user.id)))
      throw appError('UNAUTHENTICATED', 'Authentication required');
    return getProfile(app.db, req.user.id);
  });

  r.put(
    '/me/profile',
    { ...auth, schema: { body: profileBody, response: { 200: profileResponse } } },
    async (req) => saveProfile(app.db, req.user.id, req.body),
  );

  r.delete('/me', { ...auth, schema: { body: deleteAccountBody } }, async (req, reply) => {
    await deleteAccountWithCode(app.db, req.user.id, req.body.code, app.now(), opts.consumeLoginCode);
    clearRefreshCookie(req, reply, opts.config);
    return reply.status(204).send();
  });
};

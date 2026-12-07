import { userExists } from '../auth/repo.js';
import { appError } from '../../lib/errors.js';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { deleteAccountBody, profileBody, profileResponse } from './schema.js';
import { deleteAccount, getProfile, saveProfile } from './service.js';

/** GET/PUT /me/profile, DELETE /me (docs/API.md §Me). Mounted under /api. */
export const profileRoutes: FastifyPluginAsync = async (app) => {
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
    await deleteAccount(app.db, req.user.id, req.body.password, app.now());
    return reply.status(204).send();
  });
};

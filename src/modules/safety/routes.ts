import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { safetyBody, safetyResponse } from './schema.js';
import { acceptSafety } from './service.js';

/** POST /me/safety (docs/API.md §Me). Mounted under /api. */
export const safetyRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.post(
    '/me/safety',
    { onRequest: [app.authenticate], schema: { body: safetyBody, response: { 200: safetyResponse } } },
    async (req) => acceptSafety(app.db, req.user.id, req.body),
  );
};

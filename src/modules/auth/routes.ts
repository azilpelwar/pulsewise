import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import type { AuthService } from './service.js';
import { authResponse, loginBody, refreshResponse, registerBody } from './schema.js';

/** POST /auth/register, /auth/login, /auth/refresh (docs/API.md §Public). Mounted under /api. */
export const authRoutes: FastifyPluginAsync<{ service: AuthService }> = async (app, { service }) => {
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post(
    '/auth/register',
    { schema: { body: registerBody, response: { 201: authResponse } } },
    async (req, reply) => reply.status(201).send(await service.register(req.body, req.ip)),
  );

  r.post('/auth/login', { schema: { body: loginBody, response: { 200: authResponse } } }, async (req) =>
    service.login(req.body, req.ip),
  );

  r.post(
    '/auth/refresh',
    { onRequest: [app.authenticate], schema: { response: { 200: refreshResponse } } },
    async (req) => service.refresh(req.user),
  );
};

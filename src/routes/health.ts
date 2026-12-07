import type { FastifyPluginAsync } from 'fastify';

/** Liveness and detailed health. No database call in either (API-16, API-17). */
export const healthRoutes: FastifyPluginAsync<{ buildId: string }> = async (app, opts) => {
  app.get('/healthz', { config: { rateLimit: false } }, async (_req, reply) => {
    return reply.type('application/json').send({ status: 'ok' });
  });

  app.get('/health', { config: { rateLimit: false } }, async () => ({
    status: 'ok',
    version: opts.buildId,
    coach: [] as unknown[], // filled by the coach slice
  }));
};

import type { FastifyPluginAsync } from 'fastify';
import { coachHealth } from '../modules/coach/status.js';

/**
 * Liveness (API-17: no database or provider call) and detailed health (API-16, FR-46). `/health` reads today's
 * budgets from Postgres but only returns fixed fields: never URLs, tokens or keys (AC-20).
 */
export const healthRoutes: FastifyPluginAsync<{ buildId: string }> = async (app, opts) => {
  app.get('/healthz', { config: { rateLimit: false } }, async (_req, reply) => {
    return reply.type('application/json').send({ status: 'ok' });
  });

  app.get('/health', { config: { rateLimit: false } }, async () => ({
    status: 'ok',
    version: opts.buildId,
    coach: await coachHealth(app.coachStatus, app.coachConfig, app.db, app.now()),
  }));
};

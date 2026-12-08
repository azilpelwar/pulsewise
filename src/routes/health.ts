import type { FastifyPluginAsync } from 'fastify';
import { coachHealth } from '../modules/coach/status.js';

/**
 * Liveness (API-17: no database or provider call, exempt from the global limit for container healthchecks) and
 * detailed health (API-16, FR-46). `/health` reads today's budgets from Postgres, so it stays under the global
 * per-IP limit; it only returns fixed fields: never URLs, tokens or keys (AC-20).
 */
export const healthRoutes: FastifyPluginAsync<{ buildId: string }> = async (app, opts) => {
  app.get('/healthz', { config: { rateLimit: false } }, async (_req, reply) => {
    return reply.type('application/json').send({ status: 'ok' });
  });

  app.get('/health', async () => ({
    status: 'ok',
    version: opts.buildId,
    coach: await coachHealth(app.coachStatus, app.coachConfig, app.db, app.now()),
  }));
};

import type { FastifyInstance } from 'fastify';
import { buildApp, type AppDeps } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';

/**
 * Builds a ready app for `app.inject()`. The database is always the test database from process.env.DATABASE_URL
 * (set by vitest.config.ts), whatever `env` says otherwise. `deps.now` injects a clock for expiry tests.
 */
export async function makeApp(env: NodeJS.ProcessEnv = {}, deps: AppDeps = {}): Promise<FastifyInstance> {
  const app = await buildApp(
    loadConfig({ LOG_LEVEL: 'silent', ...env, DATABASE_URL: process.env.DATABASE_URL }),
    deps,
  );
  await app.ready();
  return app;
}

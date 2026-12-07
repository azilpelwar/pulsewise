import type { FastifyInstance } from 'fastify';
import { buildApp, type AppDeps } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import type { ProviderChain } from '../../src/modules/coach/chain.js';

const chains = new WeakMap<FastifyInstance, ProviderChain>();

/**
 * The app's raw coach chain, for tests only (routes must use `app.coachCall`; a static test enforces it).
 * It skips per-user limits but not budgets or slots.
 */
export function chainOf(app: FastifyInstance): ProviderChain {
  const chain = chains.get(app);
  if (!chain) throw new Error('app was not built with makeApp');
  return chain;
}

/**
 * Builds a ready app for `app.inject()`. The database is always the test database from process.env.DATABASE_URL
 * (set by vitest.config.ts), whatever `env` says otherwise. `deps.now` injects a clock for expiry tests.
 */
export async function makeApp(env: NodeJS.ProcessEnv = {}, deps: AppDeps = {}): Promise<FastifyInstance> {
  let chain: ProviderChain | undefined;
  const app = await buildApp(
    loadConfig({ LOG_LEVEL: 'silent', ...env, DATABASE_URL: process.env.DATABASE_URL }),
    {
      ...deps,
      coach: {
        ...deps.coach,
        exposeChain: (c) => {
          chain = c;
          deps.coach?.exposeChain?.(c);
        },
      },
    },
  );
  await app.ready();
  if (chain) chains.set(app, chain);
  return app;
}

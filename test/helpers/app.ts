import type { FastifyInstance } from 'fastify';
import { buildApp, type AppDeps } from '../../src/app.js';
import { loadConfig } from '../../src/config.js';
import type { ProviderChain } from '../../src/modules/coach/chain.js';
import { createOutbox, type Outbox } from './mail.js';

const chains = new WeakMap<FastifyInstance, ProviderChain>();
const outboxes = new WeakMap<FastifyInstance, Outbox>();

/**
 * Every email the app sent (sign-in codes and links), for `createUser` and tests. Apps built with an explicit
 * `MAIL_TRANSPORT` (mailer tests) have none.
 */
export function outboxOf(app: FastifyInstance): Outbox | undefined {
  return outboxes.get(app);
}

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
  // Mail goes to an in-process outbox (also when a test passes its own mailer: both see every message), unless the
  // test asks for a real transport.
  const outbox = env.MAIL_TRANSPORT === undefined || deps.mailer ? createOutbox() : undefined;
  const own = deps.mailer;
  const mailer =
    outbox && own
      ? {
          async send(msg: Parameters<Outbox['mailer']['send']>[0]) {
            await outbox.mailer.send(msg);
            await own.send(msg);
          },
        }
      : (outbox?.mailer ?? own);
  const app = await buildApp(
    loadConfig({ LOG_LEVEL: 'silent', ...env, DATABASE_URL: process.env.DATABASE_URL }),
    {
      ...deps,
      ...(mailer ? { mailer } : {}),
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
  if (outbox) outboxes.set(app, outbox);
  return app;
}

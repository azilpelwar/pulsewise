/**
 * Coach cost limits (FR-36, FR-44, FR-45, AB-1). Three layers, all applied around the provider chain:
 *
 * 1. Per user (`withCoachLimits`): fixed UTC windows in Postgres (`coach:user:<id>:minute|hour`), so a restart or a
 *    second instance cannot reset them. Over the limit -> 429 RATE_LIMITED before any provider is touched.
 * 2. Per provider and UTC day (`limitProvider`): requests and tokens in `coach_usage`. A call reserves its request
 *    in one atomic statement; when the request or the token cap is reached the provider is skipped (the chain moves
 *    on, `rules` is never capped) until the next UTC day. Caps apply to every model provider except a local one
 *    (a local model costs nothing per call, FR-44 says "hosted"); `fake` counts as capped so the chain tests can
 *    exercise a cap.
 * 3. Concurrency slots per provider (`Semaphore`): PROCESS-LOCAL, on purpose (docs/DECISIONS.md D-31). With N API instances a provider
 *    can see up to N x MAX_CONCURRENCY calls. A call waits at most COACH_SLOT_WAIT_MS for a slot, then the provider
 *    is skipped.
 *
 * For routes: the raw chain is private to this module (`installCoach` keeps it in a closure). Use
 * `app.coachCall(req.user.id, 'nextSet', (coach) => coach.nextSet(input))` (or the equivalent
 * `withCoachLimits(app, ...)`); it counts one call for the user, then hands you the limited chain's three methods.
 * test/coach-limits.test.ts fails if a file outside src/modules/coach/ touches the raw chain.
 */
import type { FastifyInstance } from 'fastify';
import type { CoachConfig, CoachProviderConfig } from '../../config.js';
import type { Queryable } from '../../db/pool.js';
import { checkRateLimit, ipKey } from '../../lib/rate-limit.js';
import type { CoachAdapter, CoachLogger, CoachProvider, CoachUse, ProviderReply } from './adapter.js';
import { buildChain, type BuildChainDeps, type ProviderChain } from './chain.js';
import { MAX_OUTPUT_TOKENS } from './providers/openai.js';
import { ProviderSkippedError } from './providers/errors.js';
import { InvalidOutputError } from './schemas.js';
import { chargeUsage, getUsage, reserveRequest } from './usage-repo.js';

/** True when FR-44 daily caps apply to this provider. */
export function isCapped(cfg: Pick<CoachProviderConfig, 'kind' | 'scope'>): boolean {
  return cfg.kind !== 'rules' && cfg.scope !== 'local';
}

/**
 * Requests left today (UTC) for a capped provider; 0 once the request cap or the token cap is reached; null for
 * providers without a cap (local, rules) and unknown names (D-18).
 */
export async function remainingBudget(
  db: Queryable,
  coach: Pick<CoachConfig, 'providers' | 'dailyRequestCap' | 'dailyTokenCap'>,
  provider: string,
  now: Date,
): Promise<number | null> {
  const cfg = coach.providers.find((p) => p.name === provider);
  if (!cfg || !isCapped(cfg)) return null;
  const u = (await getUsage(db, [provider], now)).get(provider)!;
  return budgetFrom(coach, u);
}

export function budgetFrom(
  coach: Pick<CoachConfig, 'dailyRequestCap' | 'dailyTokenCap'>,
  u: { requests: number; tokens: number },
): number {
  if (u.tokens >= coach.dailyTokenCap) return 0;
  return Math.max(0, coach.dailyRequestCap - u.requests);
}

/** Counting semaphore with a bounded, cancellable wait. Process-local. */
export class Semaphore {
  private inUse = 0;
  private readonly waiters: Array<(release: () => void) => void> = [];
  constructor(readonly max: number) {}

  /** A release function, or null when no slot freed within `waitMs` (or `signal` aborted). */
  acquire(waitMs: number, signal?: AbortSignal): Promise<(() => void) | null> {
    if (this.inUse < this.max) {
      this.inUse++;
      return Promise.resolve(this.releaser());
    }
    if (waitMs <= 0 || signal?.aborted) return Promise.resolve(null);
    return new Promise((resolve) => {
      const grant = (release: () => void) => {
        cleanup();
        resolve(release);
      };
      const done = () => {
        const i = this.waiters.indexOf(grant);
        if (i >= 0) this.waiters.splice(i, 1);
        cleanup();
        resolve(null);
      };
      const timer = setTimeout(done, waitMs);
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', done);
      };
      signal?.addEventListener('abort', done, { once: true });
      this.waiters.push(grant);
    });
  }

  private releaser(): () => void {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      const next = this.waiters.shift();
      if (next)
        next(this.releaser()); // hand the slot over: inUse stays the same
      else this.inUse--;
    };
  }
}

export interface LimitDeps {
  db: Queryable;
  now: () => Date;
  coach: Pick<CoachConfig, 'dailyRequestCap' | 'dailyTokenCap'>;
  slotWaitMs: number;
  logger?: CoachLogger;
}

/** Tokens to charge when a reply carries no `usage`: prompt chars / 4 plus the output ceiling (AB-2). */
export function estimateTokens(input: unknown): number {
  return Math.ceil(JSON.stringify(input ?? '').length / 4) + MAX_OUTPUT_TOKENS;
}

/**
 * Decorates a model provider with its slot and (when capped) its daily budget. Order: slot first (waiting is free),
 * then the atomic reservation, so a call that finds no slot is never charged. Tokens are added after the call,
 * including the tokens of invalid answers (they cost money too, ST-04).
 */
export function limitProvider(
  provider: CoachProvider,
  cfg: CoachProviderConfig,
  slots: Semaphore,
  deps: LimitDeps,
): CoachProvider {
  const capped = isCapped(cfg);
  const guard = async <T>(
    signal: AbortSignal,
    input: unknown,
    call: () => Promise<ProviderReply<T>>,
  ): Promise<ProviderReply<T>> => {
    const skip = (reason: string) => {
      deps.logger?.info({ provider: provider.name, reason }, 'coach provider skipped');
      return new ProviderSkippedError(reason);
    };
    const release = await slots.acquire(deps.slotWaitMs, signal);
    if (!release) throw skip('no free slot');
    try {
      // Granted just as the caller gave up: do not reserve a request for a call that will not be made.
      if (signal.aborted) throw skip('aborted');
      if (capped && !(await reserveRequest(deps.db, provider.name, deps.now(), deps.coach)))
        throw skip('daily cap reached');
      try {
        const reply = await call();
        if (capped) await charge(reply.usage?.totalTokens ?? estimateTokens(input));
        return reply;
      } catch (e) {
        if (capped && e instanceof InvalidOutputError && e.usage) await charge(e.usage.totalTokens);
        throw e;
      }
    } finally {
      release();
    }
  };
  const charge = (tokens: number) =>
    chargeUsage(deps.db, { provider: provider.name, now: deps.now(), tokens }).catch((e: unknown) => {
      deps.logger?.warn(
        {
          provider: provider.name,
          outcome: 'charge_failed',
          errorName: e instanceof Error ? e.name : 'unknown',
        },
        'coach usage charge failed',
      );
    });
  // Object.create keeps the provider's own getters (e.g. the fake's call counter) visible.
  return Object.create(provider, {
    generatePlan: {
      value: (i: never, o: { signal: AbortSignal }) => guard(o.signal, i, () => provider.generatePlan(i, o)),
    },
    nextSet: {
      value: (i: never, o: { signal: AbortSignal }) => guard(o.signal, i, () => provider.nextSet(i, o)),
    },
    summarise: {
      value: (i: never, o: { signal: AbortSignal }) => guard(o.signal, i, () => provider.summarise(i, o)),
    },
    understand: {
      value: (i: never, o: { signal: AbortSignal }) => guard(o.signal, i, () => provider.understand(i, o)),
    },
  }) as CoachProvider;
}

export interface LimitedChainDeps extends Omit<BuildChainDeps, 'wrap' | 'onInvalidUsage'> {
  db: Queryable;
  now: () => Date;
  slotWaitMs?: number;
  logger?: CoachLogger;
  /** Slots by provider name, shared between the coach chain and the voice-understanding chain (FR-45). */
  slots?: Map<string, Semaphore>;
}

/** Builds the one chain of the process, with budgets and slots applied to every model provider. */
export function buildLimitedChain(config: CoachConfig, deps: LimitedChainDeps): ProviderChain {
  const slots = deps.slots ?? new Map<string, Semaphore>();
  const limits: LimitDeps = {
    db: deps.db,
    now: deps.now,
    coach: config,
    slotWaitMs: deps.slotWaitMs ?? config.slotWaitMs,
    logger: deps.logger,
  };
  return buildChain(config, {
    logger: deps.logger,
    fakeScripts: deps.fakeScripts,
    fetch: deps.fetch,
    wrap: (provider, cfg) => {
      const s = slots.get(cfg.name) ?? new Semaphore(cfg.maxConcurrency);
      slots.set(cfg.name, s);
      return limitProvider(provider, cfg, s, limits);
    },
  });
}

/** What `withCoachLimits` needs from the app (a FastifyInstance satisfies it). */
export interface CoachHost {
  coachCall: CoachCall;
}

/** The entry point for coach routes; see `withCoachLimits`. */
export type CoachCall = <T>(
  userId: string,
  use: CoachUse,
  fn: (coach: CoachAdapter) => Promise<T>,
  /** Request context: `ip` feeds the per-IP limit of `understand`. */
  ctx?: { ip: string },
) => Promise<T>;

/** Test hook: receives the app's raw chain (tests only; routes must never hold it). */
export type ChainSink = (chain: ProviderChain) => void;

const MINUTE = 60;
const HOUR = 3600;

/** Counts one coach call for the user (minute, then hour) and throws 429 RATE_LIMITED when over a limit. */
export async function checkCoachUserLimits(
  db: Queryable,
  now: Date,
  limits: Pick<CoachConfig, 'userHourlyLimit' | 'userMinuteLimit'>,
  userId: string,
): Promise<void> {
  // Minute first: a call refused for the minute is not charged to the hour.
  await checkRateLimit(db, `coach:user:${userId}:minute`, limits.userMinuteLimit, MINUTE, now);
  await checkRateLimit(db, `coach:user:${userId}:hour`, limits.userHourlyLimit, HOUR, now);
}

const DAY = 86400;

/**
 * CR-3: voice understanding has its own per-user hour and day windows, so it never uses up the FR-36 coach limit
 * (a workout asks three questions per set), plus a per-IP minute window (several accounts behind one address).
 */
export async function checkUnderstandLimits(
  db: Queryable,
  now: Date,
  limits: Pick<CoachConfig['understand'], 'userHourlyLimit' | 'userDailyLimit' | 'ipMinuteLimit'>,
  userId: string,
  ip: string,
): Promise<void> {
  // User windows first: one account over its own limit must not use up the address's budget for others behind it.
  await checkRateLimit(db, `understand:user:${userId}:hour`, limits.userHourlyLimit, HOUR, now);
  await checkRateLimit(db, `understand:user:${userId}:day`, limits.userDailyLimit, DAY, now);
  await checkRateLimit(db, `understand:ip:${ipKey(ip)}:minute`, limits.ipMinuteLimit, MINUTE, now);
}

/**
 * Builds the app's one chain, keeps it private in a closure, and decorates the app with the only ways to reach it:
 * `coachCall` (per-user limits, then the chain's three methods), `coachStatus` (read-only provider state for
 * health) and `coachConfig`. Needs `app.db` and `app.now` to be decorated already.
 */
export function installCoach(
  app: FastifyInstance,
  config: CoachConfig,
  deps: Pick<BuildChainDeps, 'fakeScripts' | 'fetch'> & {
    exposeChain?: ChainSink;
    exposeUnderstandChain?: ChainSink;
  },
): void {
  const slots = new Map<string, Semaphore>();
  const chainDeps: LimitedChainDeps = {
    db: app.db,
    now: app.now,
    logger: app.log,
    fakeScripts: deps.fakeScripts,
    fetch: deps.fetch,
    slots,
  };
  const chain = buildLimitedChain(config, chainDeps);
  // CR-3: same provider definitions, budgets and slots; its own order (COACH_UNDERSTAND_PROVIDERS) and timeout.
  const understandChain = buildLimitedChain(
    { ...config, providers: config.understand.providers, timeoutMs: config.understand.timeoutMs },
    // A slot wait must fit inside the shorter understanding timeout.
    { ...chainDeps, slotWaitMs: Math.min(config.slotWaitMs, config.understand.timeoutMs - 1) },
  );
  deps.exposeChain?.(chain);
  deps.exposeUnderstandChain?.(understandChain);
  const adapter: CoachAdapter = {
    generatePlan: (i, o) => chain.generatePlan(i, o),
    nextSet: (i, o) => chain.nextSet(i, o),
    summarise: (i, o) => chain.summarise(i, o),
    understand: (i, o) => understandChain.understand(i, o),
  };
  const coachCall: CoachCall = async (userId, use, fn, ctx) => {
    if (use === 'understand') {
      await checkUnderstandLimits(app.db, app.now(), config.understand, userId, ctx?.ip ?? 'unknown');
    } else {
      await checkCoachUserLimits(app.db, app.now(), config, userId);
    }
    return await fn(adapter);
  };
  app.decorate('coachConfig', config);
  app.decorate('coachCall', coachCall);
  app.decorate('coachStatus', () => chain.getStatus());
  app.decorate(
    'coachUnderstands',
    () => config.understand.enabled && config.understand.providers.some((p) => p.kind !== 'rules'),
  );
}

/**
 * Same as `app.coachCall`: applies the per-user limits (FR-36 and the per-minute default, D-14), then runs `fn`
 * with the limited chain. Throws 429 RATE_LIMITED (with `retryAfterSeconds`) before `fn` runs. Call it once per
 * HTTP request, after auth and body validation. `use` names the call for logs and future per-use limits.
 */
export async function withCoachLimits<T>(
  host: CoachHost,
  userId: string,
  use: CoachUse,
  fn: (coach: CoachAdapter) => Promise<T>,
): Promise<T> {
  return await host.coachCall(userId, use, fn);
}

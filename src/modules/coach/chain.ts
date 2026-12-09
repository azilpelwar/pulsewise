/**
 * Provider chain (FR-33, FR-35). `buildChain(config)` turns COACH_* config into a CoachAdapter that tries the
 * providers in order and always ends with `rules`, so an answer always arrives.
 *
 * Per provider and call: timeout `timeoutMs` (the call is aborted and the chain moves on), invalid model output is
 * retried once (2 attempts in total), any other error moves on at once. Logs carry metadata only.
 * Budgets, concurrency and per-user limits (ST-05) wrap model providers via `deps.wrap`: a wrapper that throws
 * ProviderSkippedError makes the chain skip that provider without marking it unreachable.
 * A caller abort or the overall `deadlineMs` skips every remaining model provider and answers from rules.
 * If rules itself throws, the answer comes straight from the rules functions.
 */
import type {
  CoachAdapter,
  CoachAnswer,
  CoachCallOptions,
  CoachFailure,
  CoachLogger,
  CoachProvider,
  CoachUsage,
  CoachUse,
  ProviderReply,
  ProviderStatus,
} from './adapter.js';
import type { CoachConfig, CoachProviderConfig } from '../../config.js';
import { createFakeProvider, type FakeScript } from './providers/fake.js';
import { createOpenAiCompatibleProvider } from './providers/openai.js';
import { ProviderError, ProviderSkippedError } from './providers/errors.js';
import { createRulesProvider, rulesNextSet, rulesSummary, templatePlan } from './providers/rules.js';
import {
  InvalidOutputError,
  NextSetInput,
  NOTHING_UNDERSTOOD,
  PlanInput,
  SummaryInput,
  UnderstandInput,
} from './schemas.js';

export interface ChainOptions {
  timeoutMs: number;
  logger?: CoachLogger;
  /** Called for every invalid answer that still cost tokens, so ST-05 can charge them. Must not throw. */
  onInvalidUsage?: (info: { provider: string; use: CoachUse; usage: CoachUsage }) => void;
}

export interface BuildChainDeps {
  logger?: CoachLogger;
  /** Scripts for `fake` providers, by provider name. */
  fakeScripts?: Record<string, FakeScript>;
  fetch?: typeof fetch;
  /** Decorates every non-rules provider (ST-05 budget and slot wrappers). */
  wrap?: (provider: CoachProvider, cfg: CoachProviderConfig) => CoachProvider;
  onInvalidUsage?: ChainOptions['onInvalidUsage'];
}

const MAX_ATTEMPTS = 2; // FR-35: at most one retry

class TimeoutError extends Error {
  constructor() {
    super('timeout');
    this.name = 'TimeoutError';
  }
}
class CallerAbortError extends Error {
  constructor() {
    super('aborted by caller');
    this.name = 'CallerAbortError';
  }
}

export class ProviderChain implements CoachAdapter {
  private readonly status = new Map<string, ProviderStatus>();

  constructor(
    readonly providers: readonly CoachProvider[],
    private readonly opts: ChainOptions,
  ) {
    const list = providers.some((p) => p.kind === 'rules')
      ? [...providers]
      : [...providers, createRulesProvider()];
    this.providers = list;
    for (const p of list) {
      this.status.set(p.name, {
        name: p.name,
        kind: p.kind,
        scope: p.scope,
        model: p.model,
        reachable: null,
        lastLatencyMs: null,
      });
    }
  }

  /** Last known state per provider in this process (D-9), in chain order. */
  getStatus(): ProviderStatus[] {
    return this.providers.map((p) => ({ ...this.status.get(p.name)! }));
  }

  async generatePlan(rawInput: PlanInput, o?: CoachCallOptions) {
    const input = PlanInput.parse(rawInput);
    return await this.run(
      'generatePlan',
      o,
      (p, signal) => p.generatePlan(input, { signal }),
      () => templatePlan(input),
    );
  }
  async nextSet(rawInput: NextSetInput, o?: CoachCallOptions) {
    const input = NextSetInput.parse(rawInput);
    return await this.run(
      'nextSet',
      o,
      (p, signal) => p.nextSet(input, { signal }),
      () => rulesNextSet(input),
    );
  }
  async summarise(rawInput: SummaryInput, o?: CoachCallOptions) {
    const input = SummaryInput.parse(rawInput);
    return await this.run(
      'summarise',
      o,
      (p, signal) => p.summarise(input, { signal }),
      () => rulesSummary(input),
    );
  }

  async understand(rawInput: UnderstandInput, o?: CoachCallOptions) {
    const input = UnderstandInput.parse(rawInput);
    return await this.run(
      'understand',
      o,
      (p, signal) => p.understand(input, { signal }),
      () => ({ ...NOTHING_UNDERSTOOD }),
    );
  }

  private async run<T>(
    use: CoachUse,
    callOpts: CoachCallOptions | undefined,
    call: (p: CoachProvider, signal: AbortSignal) => Promise<ProviderReply<T>>,
    direct: () => T,
  ): Promise<CoachAnswer<T>> {
    // Caller abort and the overall deadline, combined. Never applied to rules, which must always answer.
    const outerSignals = [
      callOpts?.signal,
      callOpts?.deadlineMs === undefined ? undefined : AbortSignal.timeout(callOpts.deadlineMs),
    ].filter((s): s is AbortSignal => s !== undefined);
    const outer = outerSignals.length > 0 ? AbortSignal.any(outerSignals) : undefined;
    const rules = this.providers.filter((p) => p.kind === 'rules');
    // `rules` is always last, even if listed earlier.
    const ordered = [...this.providers.filter((p) => p.kind !== 'rules'), ...rules];
    const failed = new Map<string, CoachFailure>(); // last failure per model provider
    for (const p of ordered) {
      const isRules = p.kind === 'rules';
      for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        if (!isRules && outer?.aborted) break; // skip remaining model providers
        const started = Date.now();
        try {
          const reply = await this.withTimeout(isRules ? undefined : outer, (signal) => call(p, signal));
          const latencyMs = Date.now() - started;
          this.record(p, true, latencyMs);
          this.opts.logger?.info(
            {
              provider: p.name,
              model: p.model,
              use,
              attempt,
              latencyMs,
              tokens: reply.usage ?? null,
              source: p.name,
              outcome: 'ok',
            },
            'coach call',
          );
          return {
            result: reply.result,
            source: p.name,
            kind: p.kind,
            ...(isRules && failed.size > 0 ? { fallbackReasons: [...failed.values()] } : {}),
          };
        } catch (e) {
          const latencyMs = Date.now() - started;
          const outcome =
            e instanceof ProviderSkippedError
              ? 'skipped'
              : e instanceof CallerAbortError
                ? 'aborted'
                : e instanceof TimeoutError
                  ? 'timeout'
                  : e instanceof InvalidOutputError
                    ? 'invalid_output'
                    : 'error';
          if (!isRules) failed.set(p.name, outcome);
          // A skip made no call and an abort is the caller's doing: neither says anything about the provider.
          if (outcome !== 'skipped' && outcome !== 'aborted')
            this.record(p, outcome === 'invalid_output', latencyMs);
          const usage = e instanceof InvalidOutputError ? (e.usage ?? null) : null;
          if (usage) this.chargeInvalid(p, use, usage);
          // Metadata only: error class and HTTP status, never the message (it may carry provider text).
          this.opts.logger?.[outcome === 'skipped' ? 'info' : 'warn'](
            {
              provider: p.name,
              model: p.model,
              use,
              attempt,
              latencyMs,
              tokens: usage,
              source: null,
              outcome,
              errorName: e instanceof Error ? e.name : 'unknown',
              ...(e instanceof ProviderError && e.status !== undefined ? { status: e.status } : {}),
            },
            outcome === 'skipped' ? 'coach call skipped' : 'coach call failed',
          );
          if (outcome !== 'invalid_output') break; // timeouts, errors, skips move on; only invalid output is retried
        }
      }
    }
    // rules itself failed (a broken template): answer from the rules functions directly, never throw.
    this.opts.logger?.warn(
      { provider: 'rules', use, source: 'rules', outcome: 'direct' },
      'coach rules fallback',
    );
    return {
      result: direct(),
      source: rules[0]?.name ?? 'rules',
      kind: 'rules',
      ...(failed.size > 0 ? { fallbackReasons: [...failed.values()] } : {}),
    };
  }

  private chargeInvalid(p: CoachProvider, use: CoachUse, usage: CoachUsage) {
    try {
      this.opts.onInvalidUsage?.({ provider: p.name, use, usage });
    } catch {
      // a broken charging hook must not break the answer
    }
  }

  private record(p: CoachProvider, reachable: boolean, latencyMs: number) {
    const s = this.status.get(p.name);
    if (s) {
      s.reachable = reachable;
      s.lastLatencyMs = latencyMs;
    }
  }

  /** Per-attempt timeout combined with the caller's abort / overall deadline. */
  private async withTimeout<T>(
    outer: AbortSignal | undefined,
    fn: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    const timeoutController = new AbortController();
    const signal = outer ? AbortSignal.any([outer, timeoutController.signal]) : timeoutController.signal;
    let timer: NodeJS.Timeout | undefined;
    let onAbort: (() => void) | undefined;
    const aborted = new Promise<never>((_, reject) => {
      timer = setTimeout(() => timeoutController.abort(new TimeoutError()), this.opts.timeoutMs);
      onAbort = () => reject(outer?.aborted ? new CallerAbortError() : new TimeoutError());
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    });
    aborted.catch(() => undefined);
    try {
      return await Promise.race([fn(signal), aborted]);
    } finally {
      clearTimeout(timer);
      if (onAbort) signal.removeEventListener('abort', onAbort);
    }
  }
}

function buildProvider(c: CoachProviderConfig, deps: BuildChainDeps): CoachProvider {
  switch (c.kind) {
    case 'rules':
      return createRulesProvider(c.name);
    case 'fake':
      return createFakeProvider(c.name, deps.fakeScripts?.[c.name]);
    case 'openai_compatible':
      return createOpenAiCompatibleProvider({
        name: c.name,
        baseUrl: c.baseUrl,
        model: c.model,
        authToken: c.authToken,
        scope: c.scope,
        fetch: deps.fetch,
      });
  }
}

export function buildChain(config: CoachConfig, deps: BuildChainDeps = {}): ProviderChain {
  return new ProviderChain(
    config.providers.map((c) => {
      const p = buildProvider(c, deps);
      return c.kind === 'rules' || !deps.wrap ? p : deps.wrap(p, c);
    }),
    { timeoutMs: config.timeoutMs, logger: deps.logger, onInvalidUsage: deps.onInvalidUsage },
  );
}

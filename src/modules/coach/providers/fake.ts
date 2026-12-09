/**
 * `fake` provider (FR-33): replays a script, for tests of the adapter and the error paths. Each call consumes the
 * next step (the last step repeats). A `content` step is model text that goes through the same JSON parse and zod
 * validation as a real model's answer, so hostile or broken output is handled by the production code path.
 * Without a script it answers with the rules provider's output.
 */
import type { CallOptions, CoachProvider, ProviderReply } from '../adapter.js';
import { InvalidOutputError, outputParsers, parseModelJson } from '../schemas.js';
import { createRulesProvider } from './rules.js';
import { ProviderError } from './errors.js';

export type FakeStep =
  | { content: string; delayMs?: number; usage?: { promptTokens: number; completionTokens: number } }
  | { error: string }
  /** Never answers until aborted (simulates a model slower than COACH_TIMEOUT_MS). */
  | { hang: true };

export type FakeScript = readonly FakeStep[];

export interface FakeProvider extends CoachProvider {
  /** Number of calls received, for assertions. */
  readonly calls: number;
}

function wait(ms: number | null, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason ?? new Error('aborted'));
    const timer = ms === null ? null : setTimeout(done, ms);
    const onAbort = () => {
      if (timer) clearTimeout(timer);
      reject(signal.reason ?? new Error('aborted'));
    };
    function done() {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }
    signal.addEventListener('abort', onAbort, { once: true });
  });
}

export function createFakeProvider(name = 'fake', script?: FakeScript): FakeProvider {
  const fallback = createRulesProvider(name);
  let calls = 0;

  async function step<I, O>(
    use: 'generatePlan' | 'nextSet' | 'summarise' | 'understand',
    input: I,
    opts: CallOptions,
    parse: (raw: unknown, input: I) => O,
  ): Promise<ProviderReply<O>> {
    const n = calls++;
    if (!script || script.length === 0) {
      return (fallback[use] as unknown as (i: I, o: CallOptions) => Promise<ProviderReply<O>>)(input, opts);
    }
    const s = script[Math.min(n, script.length - 1)]!;
    if ('hang' in s) {
      await wait(null, opts.signal);
      throw new ProviderError('unreachable');
    }
    if ('error' in s) throw new ProviderError(s.error);
    await wait(s.delayMs ?? 0, opts.signal);
    const usage = s.usage
      ? { ...s.usage, totalTokens: s.usage.promptTokens + s.usage.completionTokens }
      : undefined;
    try {
      return { result: parse(parseModelJson(s.content), input), usage };
    } catch (e) {
      if (e instanceof InvalidOutputError && usage) e.usage = usage;
      throw e;
    }
  }

  return {
    name,
    kind: 'fake',
    scope: 'builtin',
    model: 'fake',
    get calls() {
      return calls;
    },
    generatePlan: (i, o) => step('generatePlan', i, o, outputParsers.generatePlan),
    nextSet: (i, o) => step('nextSet', i, o, outputParsers.nextSet),
    summarise: (i, o) => step('summarise', i, o, outputParsers.summarise),
    understand: (i, o) => step('understand', i, o, outputParsers.understand),
  };
}

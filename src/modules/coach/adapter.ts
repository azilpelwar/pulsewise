/**
 * Coach adapter interface (SPEC.md FR-33). Shared file: later slices (ST-05 budgets, ST-06 routes, ST-08 guardrails)
 * build on it, so keep it small.
 *
 * - `CoachAdapter` is what the rest of the backend calls. It always answers: the chain ends in `rules`.
 *   `source` is the NAME of the provider that answered (`local`, `hosted`, `fake`, `rules`). Mapping `rules` to the
 *   plan's `"template"` source is the caller's job (D-7).
 * - `CoachProvider` is one link of the chain. It either returns a validated output or throws. Providers never
 *   retry and never time out on their own: the chain does both (FR-35) and passes an AbortSignal.
 */
import type {
  CoachUsage,
  NextSetInput,
  NextSetOutput,
  PlanInput,
  PlanOutput,
  SummaryInput,
  SummaryOutput,
  UnderstandInput,
  UnderstandOutput,
} from './schemas.js';

import type { CoachKind, CoachScope } from '../../config.js';

export type { CoachKind, CoachScope };

export type CoachUse = 'generatePlan' | 'nextSet' | 'summarise' | 'understand';

export type { CoachUsage };

export interface CoachAnswer<T> {
  result: T;
  /** Name of the provider that answered. */
  source: string;
  /** Kind of that provider. Callers map by kind: `rules` is the plan source "template" (D-7). */
  kind: CoachKind;
  /** Why model providers did not answer, last failure per provider (set only when `rules` answered after failures). */
  fallbackReasons?: CoachFailure[];
}

export type CoachFailure = 'invalid_output' | 'timeout' | 'error' | 'skipped' | 'aborted';

/** Per-call options. `deadlineMs` is the overall budget across all providers; the per-attempt timeout still applies. */
export interface CoachCallOptions {
  signal?: AbortSignal;
  deadlineMs?: number;
}

export interface CoachAdapter {
  generatePlan(input: PlanInput, opts?: CoachCallOptions): Promise<CoachAnswer<PlanOutput>>;
  nextSet(input: NextSetInput, opts?: CoachCallOptions): Promise<CoachAnswer<NextSetOutput>>;
  summarise(input: SummaryInput, opts?: CoachCallOptions): Promise<CoachAnswer<SummaryOutput>>;
  /** CR-3: one spoken answer → enums. Runs on the separate understanding chain (COACH_UNDERSTAND_PROVIDERS). */
  understand(input: UnderstandInput, opts?: CoachCallOptions): Promise<CoachAnswer<UnderstandOutput>>;
}

export interface ProviderInfo {
  name: string;
  kind: CoachKind;
  scope: CoachScope;
  /** Model name, or null for rules. Never a URL or credential. */
  model: string | null;
}

export interface CallOptions {
  signal: AbortSignal;
}

export interface ProviderReply<T> {
  /** Already validated against the output schema. */
  result: T;
  usage?: CoachUsage;
}

export interface CoachProvider extends ProviderInfo {
  generatePlan(input: PlanInput, opts: CallOptions): Promise<ProviderReply<PlanOutput>>;
  nextSet(input: NextSetInput, opts: CallOptions): Promise<ProviderReply<NextSetOutput>>;
  summarise(input: SummaryInput, opts: CallOptions): Promise<ProviderReply<SummaryOutput>>;
  understand(input: UnderstandInput, opts: CallOptions): Promise<ProviderReply<UnderstandOutput>>;
}

/** Last known state of a provider in this process (D-9): feeds GET /api/health and /api/coach/status. */
export interface ProviderStatus extends ProviderInfo {
  /** null before any call. */
  reachable: boolean | null;
  lastLatencyMs: number | null;
}

/** Minimal logger (pino-compatible). Chain logs metadata only: never prompts, outputs or tokens. */
export interface CoachLogger {
  info(obj: Record<string, unknown>, msg: string): void;
  warn(obj: Record<string, unknown>, msg: string): void;
}

/**
 * Coach quality check (AC-10). Runs scripted set histories through the real coach chain and the FR-31 clamp, and
 * reports the schema-valid rate, the clamp rate and every message for human review. The histories are synthetic
 * INPUTS (evals/fixtures/coach-histories.json), not ground truth: the check judges the model's output shape and how
 * often the guardrails had to correct it, never whether the advice is "right" (that is the human's reading of the
 * messages).
 *
 * "Schema-valid after repair" = of the histories asked, the share NOT answered by `rules` after a model provider
 * returned invalid output (the chain retries invalid output once, then moves on). Fallbacks for other reasons
 * (timeout, daily cap or concurrency skip, provider error) say nothing about the output schema and are reported
 * separately (`timeouts`, `otherFallbacks`), not counted as schema failures.
 */
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import type { CoachAdapter } from '../../src/modules/coach/adapter.js';
import { clampRecommendation, type ClampRule } from '../../src/modules/coach/guardrails.js';
import { NextSetInput } from '../../src/modules/coach/schemas.js';

export interface History {
  id: string;
  note?: string;
  input: NextSetInput;
}

const HistoriesFile = z.object({
  kind: z.string(),
  histories: z
    .array(z.object({ id: z.string().min(1), note: z.string().optional(), input: NextSetInput }))
    .min(1),
});

export function loadHistories(file: string): History[] {
  return HistoriesFile.parse(JSON.parse(readFileSync(file, 'utf8'))).histories;
}

export interface CheckItem {
  id: string;
  note?: string;
  input: NextSetInput;
  source: string;
  /** A model provider answered with valid output (possibly after one retry). */
  modelAnswered: boolean;
  /** Why `rules` answered after model providers failed (last failure per provider); empty when a model answered. */
  fallbackReasons: string[];
  /** Pain answers never reach the coach (D-37): nothing was asked. */
  skipped?: 'pain';
  clamped: boolean;
  clampedBy: ClampRule[];
  action: string;
  targetReps?: number;
  targetSeconds?: number;
  restSeconds?: number;
  /** The message the user would see (after the clamp). */
  message: string;
  latencyMs: number;
}

export interface CheckReport {
  total: number;
  /** Histories asked of the chain (pain answers are not). */
  asked: number;
  providers: string[];
  modelConfigured: boolean;
  modelAnswered: number;
  /** Asked histories where a model provider returned invalid output twice and `rules` answered. */
  invalidOutputFallbacks: number;
  /** Histories where a provider timed out and rules answered (not a schema failure). */
  timeouts: number;
  /** Other fallbacks to rules (daily cap, concurrency, provider error, abort), not schema failures. */
  otherFallbacks: number;
  /** 1 - invalidOutputFallbacks / asked; null when no model provider is configured. Target 100% (AC-10). */
  schemaValidRate: number | null;
  /** Model answers the clamp changed / modelAnswered; null without model answers. */
  clampRate: number | null;
  clampedBy: Record<string, number>;
  bySource: Record<string, number>;
  items: CheckItem[];
}

export async function runCoachCheck(
  chain: CoachAdapter,
  histories: readonly History[],
  opts: { providers: string[] },
): Promise<CheckReport> {
  const items: CheckItem[] = [];
  for (const h of histories) {
    if (h.input.pain === 'pain') {
      // Same as the service: a pain answer stops the exercise without calling the coach.
      const c = clampRecommendation(h.input, { action: 'stop_exercise', message: 'x' });
      items.push({
        id: h.id,
        note: h.note,
        input: h.input,
        source: 'rules',
        modelAnswered: false,
        fallbackReasons: [],
        skipped: 'pain',
        clamped: c.clamped,
        clampedBy: c.clampedBy,
        action: c.recommendation.action,
        message: c.recommendation.message,
        latencyMs: 0,
      });
      continue;
    }
    const started = Date.now();
    const answer = await chain.nextSet(h.input);
    const latencyMs = Date.now() - started;
    const c = clampRecommendation(h.input, answer.result);
    const r = c.recommendation;
    items.push({
      id: h.id,
      note: h.note,
      input: h.input,
      source: answer.source,
      modelAnswered: answer.kind !== 'rules',
      fallbackReasons: answer.fallbackReasons ? [...answer.fallbackReasons] : [],
      clamped: c.clamped,
      clampedBy: c.clampedBy,
      action: r.action,
      targetReps: r.targetReps,
      targetSeconds: r.targetSeconds,
      restSeconds: r.restSeconds,
      message: r.message,
      latencyMs,
    });
  }
  const asked = items.filter((i) => !i.skipped);
  const model = asked.filter((i) => i.modelAnswered);
  const modelConfigured = opts.providers.some((p) => p !== 'rules');
  const fellBack = asked.filter((i) => !i.modelAnswered);
  const invalid = fellBack.filter((i) => i.fallbackReasons.includes('invalid_output')).length;
  const timeouts = fellBack.filter(
    (i) => !i.fallbackReasons.includes('invalid_output') && i.fallbackReasons.includes('timeout'),
  ).length;
  const clampedBy: Record<string, number> = {};
  for (const i of model) for (const r of i.clampedBy) clampedBy[r] = (clampedBy[r] ?? 0) + 1;
  const bySource: Record<string, number> = {};
  for (const i of asked) bySource[i.source] = (bySource[i.source] ?? 0) + 1;
  return {
    total: items.length,
    asked: asked.length,
    providers: opts.providers,
    modelConfigured,
    modelAnswered: model.length,
    invalidOutputFallbacks: invalid,
    timeouts,
    otherFallbacks: modelConfigured ? fellBack.length - invalid - timeouts : 0,
    schemaValidRate: modelConfigured && asked.length ? 1 - invalid / asked.length : null,
    clampRate: model.length ? model.filter((i) => i.clamped).length / model.length : null,
    clampedBy,
    bySource,
    items,
  };
}

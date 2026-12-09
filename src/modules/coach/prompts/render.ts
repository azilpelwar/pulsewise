/**
 * Prompt rendering. The only values that may be interpolated are finite numbers and short lowercase identifiers
 * (enums, exercise ids, rule ids). Anything else throws, so free text can never reach a prompt (AB-2).
 */
import { nextSetPrompt } from './next-set.js';
import { planPrompt } from './plan.js';
import { summaryPrompt } from './summary.js';
import { understandPrompt } from './understand.js';
import type { CoachUse } from '../adapter.js';
import {
  PAIN_LOCATIONS,
  type NextSetInput,
  type PlanInput,
  type SummaryInput,
  type UnderstandInput,
} from '../schemas.js';

export interface RenderedPrompt {
  system: string;
  user: string;
}

export const PROMPTS = {
  generatePlan: planPrompt,
  nextSet: nextSetPrompt,
  summarise: summaryPrompt,
  understand: understandPrompt,
} as const;

const SAFE_TOKEN = /^[a-z][a-z0-9_]{0,39}$/;

export function safeValue(v: unknown): string {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (v === null || v === undefined) return 'none';
  if (typeof v === 'string' && SAFE_TOKEN.test(v)) return v;
  throw new Error('prompt value must be a number or an identifier');
}

export function fill(template: string, vars: Record<string, unknown>): string {
  return template.replace(/\{\{(\w+)\}\}/g, (_m, key: string) => {
    if (!(key in vars)) throw new Error(`missing prompt variable ${key}`);
    return safeValue(vars[key]);
  });
}

export function renderPlanPrompt(input: PlanInput): RenderedPrompt {
  return { system: planPrompt.system, user: fill(planPrompt.user, { ...input }) };
}

export function renderNextSetPrompt(input: NextSetInput): RenderedPrompt {
  return {
    system: nextSetPrompt.system,
    user: fill(nextSetPrompt.user, { targetReps: null, targetSeconds: null, holdSeconds: null, ...input }),
  };
}

export function renderSummaryPrompt(input: SummaryInput): RenderedPrompt {
  const lines = input.sets
    .map((s) =>
      [
        s.exerciseId,
        s.setNumber,
        s.targetReps ?? s.targetSeconds,
        s.repsDone,
        s.partialReps,
        s.holdSeconds ?? 0,
        s.rpe,
        s.pain,
        s.topFormIssue,
      ]
        .map(safeValue)
        .join(' '),
    )
    .join('\n');
  return { system: summaryPrompt.system, user: summaryPrompt.user.replace('{{sets}}', () => lines) };
}

export const promptUses: readonly CoachUse[] = ['generatePlan', 'nextSet', 'summarise', 'understand'];

/**
 * CR-3. Numbers and enums go through `safeValue`; the transcript (already capped and stripped of control characters by
 * the UnderstandInput schema) is JSON-encoded with <, > and & escaped, so it cannot close the <transcript> tag.
 */
export function renderUnderstandPrompt(input: UnderstandInput): RenderedPrompt {
  const transcript = JSON.stringify(input.transcript)
    .replace(/</g, '\\u003c')
    .replace(/>/g, '\\u003e')
    .replace(/&/g, '\\u0026');
  return {
    system: understandPrompt.system.replace('{{locations}}', () => PAIN_LOCATIONS.join(', ')),
    user: understandPrompt.user
      .replace('{{question}}', () => safeValue(input.question.toLowerCase()))
      .replace('{{exercise}}', () => safeValue(input.exerciseId ?? null))
      .replace('{{transcript}}', () => transcript),
  };
}

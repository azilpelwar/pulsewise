/**
 * `rules` provider (FR-33): deterministic, no network, no model. Template plans per goal, guardrail-style maths for
 * the next set, template summary bullets. Always the last link of the chain, so a coach answer always arrives.
 * ST-08 applies the full FR-31 clamps on top of every provider's nextSet, this one included.
 */
import type { CallOptions, CoachProvider, ProviderReply } from '../adapter.js';
import {
  exerciseMode,
  type NextSetInput,
  type PlanInput,
  type PlanOutput,
  type SummaryInput,
  type UnderstandInput,
  NOTHING_UNDERSTOOD,
} from '../schemas.js';
import { rulesMessageFor, rulesNextSet, rulesSummary } from '../../../../shared/coach/rules.js';
import { PLAN_TEMPLATES, WEEK_FACTORS } from '../templates/plans.js';

// The next-set maths and summary live in shared/coach/rules.ts (CR-1.7) so guests get the same answers in the browser.
export { rulesMessageFor, rulesNextSet, rulesSummary };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

export function templatePlan(input: PlanInput): PlanOutput {
  const template = PLAN_TEMPLATES[input.goal];
  const perSession = clamp(Math.floor(input.sessionMinutes / 5), 1, template.length);
  const weeks = WEEK_FACTORS.map((factor, w) => ({
    week: w + 1,
    sessions: Array.from({ length: input.daysPerWeek }, (_s, day) => ({
      blocks: Array.from({ length: perSession }, (_b, i) => {
        const t = template[(day + i) % template.length]!;
        const hold = exerciseMode(t.exerciseId) === 'hold';
        const target = Math.round(t.base * factor);
        return hold
          ? {
              exerciseId: t.exerciseId,
              sets: t.sets,
              targetSeconds: clamp(target, 10, 90),
              restSeconds: t.restSeconds,
            }
          : {
              exerciseId: t.exerciseId,
              sets: t.sets,
              targetReps: clamp(target, 3, 20),
              restSeconds: t.restSeconds,
            };
      }),
    })),
  }));
  return { weeks };
}

export function createRulesProvider(name = 'rules'): CoachProvider {
  const reply = <T>(result: T): Promise<ProviderReply<T>> => Promise.resolve({ result });
  return {
    name,
    kind: 'rules',
    scope: 'builtin',
    model: null,
    generatePlan: (input: PlanInput, _o: CallOptions) => reply(templatePlan(input)),
    nextSet: (input: NextSetInput, _o: CallOptions) => reply(rulesNextSet(input)),
    summarise: (input: SummaryInput, _o: CallOptions) => reply(rulesSummary(input)),
    // CR-3: the phrase rules run in the browser (web/src/voice/grammar.ts); here nothing is understood.
    understand: (_input: UnderstandInput, _o: CallOptions) => reply({ ...NOTHING_UNDERSTOOD }),
  };
}

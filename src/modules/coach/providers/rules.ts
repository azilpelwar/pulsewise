/**
 * `rules` provider (FR-33): deterministic, no network, no model. Template plans per goal, guardrail-style maths for
 * the next set, template summary bullets. Always the last link of the chain, so a coach answer always arrives.
 * ST-08 applies the full FR-31 clamps on top of every provider's nextSet, this one included.
 */
import type { CallOptions, CoachProvider, ProviderReply } from '../adapter.js';
import {
  exerciseMode,
  type NextSetInput,
  type NextSetOutput,
  type PlanInput,
  type PlanOutput,
  type SummaryInput,
  type SummaryOutput,
} from '../schemas.js';
import {
  DECREASE_BY_ISSUE,
  FOCUS_BY_ISSUE,
  NEXT_SET_MESSAGES,
  PAIN_STOP_MESSAGE,
} from '../templates/messages.js';
import { PLAN_TEMPLATES, WEEK_FACTORS } from '../templates/plans.js';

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

/** Share of reps on which the top form rule fired (FR-31 thresholds: 1/3 and 1/2). Holds have no per-rep count. */
function ruleFrequency(input: NextSetInput): number {
  if (exerciseMode(input.exerciseId) === 'hold' || input.topFormIssue === null) return 0;
  const fired = input.ruleFiredReps ?? input.partialReps;
  return Math.min(1, fired / Math.max(1, input.repsDone));
}

/**
 * The coaching message for a FINAL next-set result: it follows what the target actually does compared with the
 * previous one, so ST-08 calls it after clamping and the text never promises an increase the guardrails removed.
 */
export function rulesMessageFor(
  result: { action: 'continue' | 'stop_exercise'; targetReps?: number; targetSeconds?: number } & Record<
    string,
    unknown
  >,
  input: NextSetInput,
): string {
  if (result.action === 'stop_exercise') return PAIN_STOP_MESSAGE;
  if (input.setNumber >= 5) return NEXT_SET_MESSAGES.last_set;
  const hold = exerciseMode(input.exerciseId) === 'hold';
  const prev = (hold ? input.targetSeconds : input.targetReps) ?? (hold ? 20 : 8);
  const next = (hold ? result.targetSeconds : result.targetReps) ?? prev;
  if (next > prev) return NEXT_SET_MESSAGES.increase;
  if (next < prev) {
    const issue = ruleFrequency(input) > 1 / 2 ? input.topFormIssue : null;
    return (issue && DECREASE_BY_ISSUE[issue]) || NEXT_SET_MESSAGES.decrease;
  }
  return input.pain === 'mild_discomfort' ? NEXT_SET_MESSAGES.discomfort : NEXT_SET_MESSAGES.hold;
}

export function rulesNextSet(input: NextSetInput): NextSetOutput {
  if (input.pain === 'pain') return { action: 'stop_exercise', message: PAIN_STOP_MESSAGE };
  const hold = exerciseMode(input.exerciseId) === 'hold';
  const prev = (hold ? input.targetSeconds : input.targetReps) ?? (hold ? 20 : 8);
  const [lo, hi] = hold ? [10, 90] : [3, 20];
  const step = hold ? 5 : Math.max(1, Math.round(prev * 0.1));
  const done = hold ? (input.holdSeconds ?? 0) : input.repsDone;
  const freq = ruleFrequency(input);
  let next = prev;
  if (input.rpe >= 9 || freq > 1 / 2) {
    next = prev - step;
  } else if (input.pain === 'mild_discomfort') {
    // no increase
  } else if (input.rpe <= 6 && freq <= 1 / 3 && done >= prev) {
    next = prev + step;
  }
  next = clamp(next, lo, hi);
  const restSeconds = input.rpe >= 9 ? 120 : input.rpe >= 7 ? 90 : 60;
  const target = hold ? { targetSeconds: next } : { targetReps: next };
  return {
    action: 'continue',
    ...target,
    restSeconds,
    message: rulesMessageFor({ action: 'continue', ...target }, input),
  };
}

export function rulesSummary(input: SummaryInput): SummaryOutput {
  const sets = input.sets;
  const totalReps = sets.reduce((n, s) => n + s.repsDone, 0);
  const exercises = new Set(sets.map((s) => s.exerciseId)).size;
  const avgRpe = Math.round((sets.reduce((n, s) => n + s.rpe, 0) / sets.length) * 10) / 10;
  const issues = new Map<string, number>();
  for (const s of sets) if (s.topFormIssue) issues.set(s.topFormIssue, (issues.get(s.topFormIssue) ?? 0) + 1);
  // Most frequent issue; ties broken by id so the output is deterministic.
  const top = [...issues.entries()].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1))[0]?.[0] ?? null;
  const bullets = [
    `You completed ${sets.length} ${sets.length === 1 ? 'set' : 'sets'} across ${exercises} ${exercises === 1 ? 'exercise' : 'exercises'}.`,
    `That is ${totalReps} reps in total with an average effort of ${avgRpe} out of 10.`,
    top
      ? `The form point that came up most was ${top.replaceAll('_', ' ')}.`
      : 'No form issue stood out. Nice and steady.',
  ];
  if (sets.some((s) => s.pain !== 'none'))
    bullets.push(
      'You reported some pain or discomfort. Rest up and check in with a professional if it lingers.',
    );
  bullets.push(FOCUS_BY_ISSUE[top ?? 'default'] ?? FOCUS_BY_ISSUE.default!);
  return { bullets: bullets.slice(0, 5) };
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
  };
}

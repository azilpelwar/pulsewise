/**
 * Rules next-set and summary logic (FR-33), pure and shared by the API's `rules` provider and the browser (CR-1.7).
 * No Node or DOM APIs; imports only from shared/.
 */
import { DECREASE_BY_ISSUE, FOCUS_BY_ISSUE, NEXT_SET_MESSAGES, PAIN_STOP_MESSAGE } from './messages.js';
import {
  exerciseMode,
  type NextSetInput,
  type NextSetOutput,
  type SummaryInput,
  type SummaryOutput,
} from './types.js';

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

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

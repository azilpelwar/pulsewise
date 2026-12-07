/**
 * FR-31 guardrails: the pure clamp that runs on every next-set answer, whichever provider produced it (D-8, D-30).
 * The model's numbers are advice: this code decides. It never throws and never trusts the model's action, numbers
 * or wording; the message is re-selected whenever any number changed, so it cannot contradict what the user sees.
 *
 * Order: pain -> stop. Otherwise the direction is decided from the INPUT (never from the model): a decrease is
 * required (RPE >= 9, or a form rule on more than half of the reps), an increase is allowed (RPE <= 6, no pain
 * answer, no rule on more than a third of the reps) or neither. The model's target is then pulled into the step
 * range for that direction, then into the absolute bounds. Each change adds its rule name once (docs/API.md).
 */
import { exerciseMode, type NextSetInput, type NextSetOutput } from './schemas.js';
import { rulesMessageFor } from './providers/rules.js';
import { PAIN_STOP_MESSAGE } from './templates/messages.js';

export const CLAMP_RULES = [
  'pain_stop',
  'mild_discomfort_no_increase',
  'max_step_reps',
  'max_step_hold',
  'bounds_reps',
  'bounds_hold',
  'bounds_rest',
  'bounds_sets',
  'no_increase_conditions',
  'required_decrease',
  'model_stop_ignored',
] as const;
export type ClampRule = (typeof CLAMP_RULES)[number];

export interface Recommendation {
  action: 'continue' | 'stop_exercise';
  /** Only on `continue`, and only the key that matches the exercise (reps or hold). */
  targetReps?: number;
  targetSeconds?: number;
  restSeconds?: number;
  message: string;
}

export interface ClampResult {
  recommendation: Recommendation;
  /** Always `clampedBy.length > 0`. */
  clamped: boolean;
  clampedBy: ClampRule[];
}

export const REPS_BOUNDS = { min: 3, max: 20 } as const;
export const HOLD_BOUNDS = { min: 10, max: 90 } as const;
export const REST_BOUNDS = { min: 30, max: 180 } as const;
const REPS_STEP_SHARE = 0.2;
const HOLD_STEP_SECONDS = 10;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** Share of reps (or one-second hold windows, D-8) on which the set's top form rule fired. */
function ruleShare(input: NextSetInput, hold: boolean): number {
  if (input.ruleFiredReps === undefined && input.topFormIssue === null) return 0;
  const fired = input.ruleFiredReps ?? (hold ? 0 : input.partialReps);
  const total = hold ? Math.round(input.holdSeconds ?? 0) : input.repsDone;
  return Math.min(1, fired / Math.max(1, total));
}

/** Server-side facts that replace what the client logged: the step reference and the form-rule share. */
export interface ClampReference {
  /** Target the step is measured from (plan block or the previous stored recommendation), never the logged one. */
  prevTarget?: number;
  /** Highest per-rule share of reps (or hold windows), computed from the logged reps array. */
  ruleShare?: number;
}

export function clampRecommendation(
  input: NextSetInput,
  model: NextSetOutput,
  ref: ClampReference = {},
): ClampResult {
  if (input.pain === 'pain') {
    return {
      recommendation: { action: 'stop_exercise', message: PAIN_STOP_MESSAGE },
      clamped: true,
      clampedBy: ['pain_stop'],
    };
  }

  const by: ClampRule[] = [];
  const flag = (r: ClampRule) => {
    if (!by.includes(r)) by.push(r);
  };

  const hold = exerciseMode(input.exerciseId) === 'hold';
  const prev = ref.prevTarget ?? (hold ? input.targetSeconds : input.targetReps) ?? (hold ? 30 : 10);
  const bounds = hold ? HOLD_BOUNDS : REPS_BOUNDS;
  const step = hold ? HOLD_STEP_SECONDS : Math.max(1, Math.round(REPS_STEP_SHARE * prev));
  const stepRule: ClampRule = hold ? 'max_step_hold' : 'max_step_reps';
  const boundsRule: ClampRule = hold ? 'bounds_hold' : 'bounds_reps';

  // A stop without pain is not the model's call (FR-31: only pain stops): treat it as "no change".
  const asked = model.action === 'continue' ? (hold ? model.targetSeconds : model.targetReps) : undefined;
  let target = asked ?? prev;
  if (model.action !== 'continue') flag('model_stop_ignored');

  const share = ref.ruleShare ?? ruleShare(input, hold);
  const mustDecrease = input.rpe >= 9 || share > 1 / 2;
  const mayIncrease = input.rpe <= 6 && input.pain === 'none' && share <= 1 / 3;

  if (mustDecrease) {
    // The model's value is kept when it is 1..step below the previous target (D-8).
    if (target >= prev) {
      target = prev - 1;
      flag('required_decrease');
    }
    if (target < prev - step) {
      target = prev - step;
      flag(stepRule);
    }
  } else if (!mayIncrease) {
    if (target > prev) {
      target = prev;
      flag(input.pain === 'mild_discomfort' ? 'mild_discomfort_no_increase' : 'no_increase_conditions');
    }
    if (target < prev - step) {
      target = prev - step;
      flag(stepRule);
    }
  } else {
    const stepped = clamp(target, prev - step, prev + step);
    if (stepped !== target) flag(stepRule);
    target = stepped;
  }

  const bounded = clamp(target, bounds.min, bounds.max);
  if (bounded !== target) flag(boundsRule);
  target = bounded;

  const askedRest = model.action === 'continue' ? model.restSeconds : undefined;
  const restSeconds = clamp(askedRest ?? 60, REST_BOUNDS.min, REST_BOUNDS.max);
  if (askedRest !== undefined && restSeconds !== askedRest) flag('bounds_rest');

  const numbers = hold ? { targetSeconds: target } : { targetReps: target };
  const changed = by.length > 0;
  const message =
    !changed && model.action === 'continue'
      ? model.message
      : rulesMessageFor({ action: 'continue', ...numbers }, input);

  return {
    recommendation: { action: 'continue', ...numbers, restSeconds, message },
    clamped: changed,
    clampedBy: by,
  };
}

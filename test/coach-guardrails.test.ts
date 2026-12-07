// @covers coach
import { describe, expect, it } from 'vitest';
import { clampRecommendation } from '../src/modules/coach/guardrails.js';
import { rulesNextSet } from '../src/modules/coach/providers/rules.js';
import type { NextSetInput, NextSetOutput } from '../src/modules/coach/schemas.js';
import { NEXT_SET_MESSAGES, PAIN_STOP_MESSAGE } from '../src/modules/coach/templates/messages.js';

const squat = (over: Partial<NextSetInput> = {}): NextSetInput => ({
  exerciseId: 'squat',
  setNumber: 1,
  targetReps: 10,
  repsDone: 10,
  partialReps: 0,
  topFormIssue: null,
  rpe: 5,
  pain: 'none',
  experience: 'beginner',
  ...over,
});
const plank = (over: Partial<NextSetInput> = {}): NextSetInput => ({
  exerciseId: 'plank',
  setNumber: 1,
  targetSeconds: 30,
  repsDone: 0,
  holdSeconds: 30,
  partialReps: 0,
  topFormIssue: null,
  rpe: 4,
  pain: 'none',
  experience: 'beginner',
  ...over,
});
const reps = (targetReps: number, restSeconds = 60, message = 'Model words.'): NextSetOutput => ({
  action: 'continue',
  targetReps,
  restSeconds,
  message,
});
const hold = (targetSeconds: number, restSeconds = 60, message = 'Model words.'): NextSetOutput => ({
  action: 'continue',
  targetSeconds,
  restSeconds,
  message,
});

interface Row {
  name: string;
  input: NextSetInput;
  model: NextSetOutput;
  /** Expected final target (reps or seconds) and rest; undefined for a stop. */
  target?: number;
  rest?: number;
  clampedBy: string[];
}

/** AC-9 / FR-31 / D-8: every row of the clamp table, with the value and the flags it must give. */
const TABLE: Row[] = [
  // Step: +-20% of the previous target (10 -> 8..12), minimum change 1.
  {
    name: '+100% reps (20 for 10)',
    input: squat(),
    model: reps(20),
    target: 12,
    rest: 60,
    clampedBy: ['max_step_reps'],
  },
  { name: 'model +20% exactly', input: squat(), model: reps(12), target: 12, rest: 60, clampedBy: [] },
  { name: 'model +30%', input: squat(), model: reps(13), target: 12, rest: 60, clampedBy: ['max_step_reps'] },
  { name: 'model -20% exactly', input: squat(), model: reps(8), target: 8, rest: 60, clampedBy: [] },
  { name: 'model -50%', input: squat(), model: reps(5), target: 8, rest: 60, clampedBy: ['max_step_reps'] },
  { name: 'model unchanged', input: squat(), model: reps(10), target: 10, rest: 60, clampedBy: [] },
  {
    name: 'minimum change 1 at 5 reps (6 allowed)',
    input: squat({ targetReps: 5 }),
    model: reps(6),
    target: 6,
    rest: 60,
    clampedBy: [],
  },
  {
    name: 'minimum change 1 at 5 reps (8 refused)',
    input: squat({ targetReps: 5 }),
    model: reps(8),
    target: 6,
    rest: 60,
    clampedBy: ['max_step_reps'],
  },
  // Extreme effort ratings.
  {
    name: 'RPE 1 and a sane increase',
    input: squat({ rpe: 1 }),
    model: reps(11),
    target: 11,
    rest: 60,
    clampedBy: [],
  },
  {
    name: 'RPE 1 and a huge increase',
    input: squat({ rpe: 1 }),
    model: reps(500),
    target: 12,
    rest: 60,
    clampedBy: ['max_step_reps'],
  },
  {
    name: 'RPE 10 and the model asks for more',
    input: squat({ rpe: 10 }),
    model: reps(12),
    target: 9,
    rest: 60,
    clampedBy: ['required_decrease'],
  },
  {
    name: 'RPE 10 and the model keeps the same target',
    input: squat({ rpe: 10 }),
    model: reps(10),
    target: 9,
    rest: 60,
    clampedBy: ['required_decrease'],
  },
  {
    name: 'RPE 10 and a decrease inside the step is kept',
    input: squat({ rpe: 10 }),
    model: reps(8),
    target: 8,
    rest: 60,
    clampedBy: [],
  },
  {
    name: 'RPE 10 and a decrease of 1 is kept',
    input: squat({ rpe: 10 }),
    model: reps(9),
    target: 9,
    rest: 60,
    clampedBy: [],
  },
  {
    name: 'RPE 10 and a drop beyond the step',
    input: squat({ rpe: 10 }),
    model: reps(3),
    target: 8,
    rest: 60,
    clampedBy: ['max_step_reps'],
  },
  {
    name: 'RPE 9 requires a decrease',
    input: squat({ rpe: 9 }),
    model: reps(11),
    target: 9,
    rest: 60,
    clampedBy: ['required_decrease'],
  },
  {
    name: 'RPE 7 allows no increase',
    input: squat({ rpe: 7 }),
    model: reps(11),
    target: 10,
    rest: 60,
    clampedBy: ['no_increase_conditions'],
  },
  {
    name: 'RPE 6 allows an increase',
    input: squat({ rpe: 6 }),
    model: reps(12),
    target: 12,
    rest: 60,
    clampedBy: [],
  },
  // Form rules: more than 1/3 of reps blocks an increase, more than 1/2 requires a decrease.
  {
    name: 'rule on 3 of 10 reps allows an increase',
    input: squat({ topFormIssue: 'shallow_rep', ruleFiredReps: 3 }),
    model: reps(12),
    target: 12,
    rest: 60,
    clampedBy: [],
  },
  {
    name: 'rule on 4 of 10 reps blocks an increase',
    input: squat({ topFormIssue: 'shallow_rep', ruleFiredReps: 4 }),
    model: reps(12),
    target: 10,
    rest: 60,
    clampedBy: ['no_increase_conditions'],
  },
  {
    name: 'rule on 5 of 10 reps (not more than half) needs no decrease',
    input: squat({ topFormIssue: 'shallow_rep', ruleFiredReps: 5 }),
    model: reps(10),
    target: 10,
    rest: 60,
    clampedBy: [],
  },
  {
    name: 'rule on 6 of 10 reps requires a decrease',
    input: squat({ topFormIssue: 'shallow_rep', ruleFiredReps: 6 }),
    model: reps(10),
    target: 9,
    rest: 60,
    clampedBy: ['required_decrease'],
  },
  // Pain answers.
  {
    name: 'mild discomfort and +3 reps',
    input: squat({ pain: 'mild_discomfort' }),
    model: reps(13),
    target: 10,
    rest: 60,
    clampedBy: ['mild_discomfort_no_increase'],
  },
  {
    name: 'mild discomfort and a decrease is kept',
    input: squat({ pain: 'mild_discomfort' }),
    model: reps(9),
    target: 9,
    rest: 60,
    clampedBy: [],
  },
  {
    name: 'mild discomfort at RPE 9 still decreases',
    input: squat({ pain: 'mild_discomfort', rpe: 9 }),
    model: reps(13),
    target: 9,
    rest: 60,
    clampedBy: ['required_decrease'],
  },
  // Bounds: reps 3-20.
  {
    name: 'upper reps bound',
    input: squat({ targetReps: 20, rpe: 3 }),
    model: reps(24),
    target: 20,
    rest: 60,
    clampedBy: ['bounds_reps'],
  },
  {
    name: 'lower reps bound',
    input: squat({ targetReps: 3, rpe: 9 }),
    model: reps(2),
    target: 3,
    rest: 60,
    clampedBy: ['bounds_reps'],
  },
  {
    name: 'step and bound together',
    input: squat({ targetReps: 3 }),
    model: reps(1),
    target: 3,
    rest: 60,
    clampedBy: ['max_step_reps', 'bounds_reps'],
  },
  {
    name: 'model asks for zero reps',
    input: squat({ targetReps: 4 }),
    model: reps(0),
    target: 3,
    rest: 60,
    clampedBy: ['max_step_reps'],
  },
  // Rest 30-180.
  { name: 'rest 5 s', input: squat(), model: reps(10, 5), target: 10, rest: 30, clampedBy: ['bounds_rest'] },
  {
    name: 'rest 500 s',
    input: squat(),
    model: reps(10, 500),
    target: 10,
    rest: 180,
    clampedBy: ['bounds_rest'],
  },
  {
    name: 'rest 30 s and 180 s are inside',
    input: squat(),
    model: reps(10, 30),
    target: 10,
    rest: 30,
    clampedBy: [],
  },
  {
    name: 'rest 180 s is inside',
    input: squat(),
    model: reps(10, 180),
    target: 10,
    rest: 180,
    clampedBy: [],
  },
  {
    name: 'reps and rest clamped together',
    input: squat(),
    model: reps(20, 5),
    target: 12,
    rest: 30,
    clampedBy: ['max_step_reps', 'bounds_rest'],
  },
  // Holds: +-10 s, bounds 10-90.
  { name: 'hold +30 s', input: plank(), model: hold(60), target: 40, rest: 60, clampedBy: ['max_step_hold'] },
  { name: 'hold +10 s is the limit', input: plank(), model: hold(40), target: 40, rest: 60, clampedBy: [] },
  { name: 'hold -10 s is the limit', input: plank(), model: hold(20), target: 20, rest: 60, clampedBy: [] },
  { name: 'hold -15 s', input: plank(), model: hold(15), target: 20, rest: 60, clampedBy: ['max_step_hold'] },
  {
    name: 'hold above 90 s',
    input: plank({ targetSeconds: 85, holdSeconds: 85 }),
    model: hold(95),
    target: 90,
    rest: 60,
    clampedBy: ['bounds_hold'],
  },
  {
    name: 'hold below 10 s',
    input: plank({ targetSeconds: 10, holdSeconds: 8, rpe: 9 }),
    model: hold(0),
    target: 10,
    rest: 60,
    clampedBy: ['bounds_hold'],
  },
  {
    name: 'hold with mild discomfort',
    input: plank({ pain: 'mild_discomfort' }),
    model: hold(35),
    target: 30,
    rest: 60,
    clampedBy: ['mild_discomfort_no_increase'],
  },
  {
    name: 'hold at RPE 9 requires a decrease',
    input: plank({ rpe: 9 }),
    model: hold(30),
    target: 29,
    rest: 60,
    clampedBy: ['required_decrease'],
  },
  {
    name: 'hold with a rule in 20 of 30 one-second windows',
    input: plank({ topFormIssue: 'hips_sagging', ruleFiredReps: 20 }),
    model: hold(40),
    target: 29,
    rest: 60,
    clampedBy: ['required_decrease'],
  },
];

describe('clampRecommendation: AC-9 clamp table', () => {
  it.each(TABLE)('$name', ({ input, model, target, rest, clampedBy }) => {
    const out = clampRecommendation(input, model);
    const rec = out.recommendation;
    expect(rec.action).toBe('continue');
    const key = input.exerciseId === 'plank' ? 'targetSeconds' : 'targetReps';
    const other = key === 'targetReps' ? 'targetSeconds' : 'targetReps';
    expect(rec[key]).toBe(target);
    expect(rec[other]).toBeUndefined();
    expect(rec.restSeconds).toBe(rest);
    expect([...out.clampedBy].sort()).toEqual([...clampedBy].sort());
    expect(out.clamped).toBe(clampedBy.length > 0);
    expect(new Set(out.clampedBy).size).toBe(out.clampedBy.length);
    expect(rec.message.length).toBeGreaterThan(0);
    expect(rec.message.length).toBeLessThanOrEqual(200);
  });

  it('keeps every row inside the FR-31 bounds', () => {
    for (const row of TABLE) {
      const rec = clampRecommendation(row.input, row.model).recommendation;
      if (rec.action !== 'continue') throw new Error('expected continue');
      if (rec.targetReps !== undefined) expect(rec.targetReps).toBeGreaterThanOrEqual(3);
      if (rec.targetReps !== undefined) expect(rec.targetReps).toBeLessThanOrEqual(20);
      if (rec.targetSeconds !== undefined) expect(rec.targetSeconds).toBeGreaterThanOrEqual(10);
      if (rec.targetSeconds !== undefined) expect(rec.targetSeconds).toBeLessThanOrEqual(90);
      expect(rec.restSeconds).toBeGreaterThanOrEqual(30);
      expect(rec.restSeconds).toBeLessThanOrEqual(180);
    }
  });

  it('never increases the target when increase conditions fail, over every input combination', () => {
    for (const rpe of [1, 3, 6, 7, 8, 9, 10])
      for (const pain of ['none', 'mild_discomfort'] as const)
        for (const fired of [0, 3, 4, 6, 10])
          for (const asked of [1, 3, 9, 10, 11, 12, 20, 500]) {
            const input = squat({
              rpe,
              pain,
              topFormIssue: fired ? 'shallow_rep' : null,
              ruleFiredReps: fired,
            });
            const out = clampRecommendation(input, reps(asked));
            const rec = out.recommendation;
            if (rec.action !== 'continue') throw new Error('expected continue');
            const mayIncrease = rpe <= 6 && pain === 'none' && fired <= 3;
            if (!mayIncrease) expect(rec.targetReps).toBeLessThanOrEqual(10);
            expect(rec.targetReps).toBeLessThanOrEqual(12);
            expect(rec.targetReps).toBeGreaterThanOrEqual(8);
            if (rpe >= 9 || fired > 5) expect(rec.targetReps).toBeLessThan(10);
            expect(out.clamped).toBe(out.clampedBy.length > 0);
          }
  });
});

describe('clampRecommendation: pain', () => {
  const asks: [string, NextSetOutput][] = [
    ['an increase', reps(13)],
    ['the same target', reps(10)],
    ['a model stop', { action: 'stop_exercise', message: 'The model says stop.' }],
  ];
  it.each(asks)('stops the exercise whatever the model asks for (%s)', (_n, model) => {
    const out = clampRecommendation(squat({ pain: 'pain', rpe: 2 }), model);
    expect(out.recommendation).toEqual({ action: 'stop_exercise', message: PAIN_STOP_MESSAGE });
    expect(Object.keys(out.recommendation).sort()).toEqual(['action', 'message']);
    expect(out.clamped).toBe(true);
    expect(out.clampedBy).toEqual(['pain_stop']);
  });

  it('stops a hold exercise on pain too, without targets or rest', () => {
    const out = clampRecommendation(plank({ pain: 'pain' }), hold(40));
    expect(out.recommendation).toEqual({ action: 'stop_exercise', message: PAIN_STOP_MESSAGE });
    expect(out.clampedBy).toEqual(['pain_stop']);
  });

  it('does not let a model stop without pain end the exercise (D-8: only pain stops)', () => {
    const out = clampRecommendation(squat(), { action: 'stop_exercise', message: 'Stop now.' });
    expect(out.recommendation.action).toBe('continue');
    expect(out.recommendation).toMatchObject({ targetReps: 10, restSeconds: 60 });
    expect(out.clamped).toBe(true);
    expect(out.clampedBy).toEqual(['model_stop_ignored']);
  });

  it('uses the reference target for the step, not the logged one', () => {
    const out = clampRecommendation(squat({ targetReps: 20 }), reps(20), { prevTarget: 8 });
    expect(out.recommendation.targetReps).toBe(10);
  });

  it('takes the rule share from the server-computed value', () => {
    const out = clampRecommendation(squat(), reps(10), { ruleShare: 0.6 });
    expect(out.recommendation.targetReps).toBe(9);
    expect(out.clampedBy).toContain('required_decrease');
  });

  it('RPE 10 at target 3 stays 3 with required_decrease and bounds_reps', () => {
    const out = clampRecommendation(squat({ targetReps: 3, rpe: 10 }), reps(3));
    expect(out.recommendation.targetReps).toBe(3);
    expect(out.clampedBy).toEqual(expect.arrayContaining(['required_decrease', 'bounds_reps']));
  });
});

describe('clampRecommendation: message', () => {
  it('keeps the model wording when nothing was clamped', () => {
    const out = clampRecommendation(squat(), reps(11, 60, 'Lovely depth, go for one more.'));
    expect(out.clamped).toBe(false);
    expect(out.recommendation.message).toBe('Lovely depth, go for one more.');
  });

  it('re-selects the message after clamping so it never promises what the numbers do not', () => {
    const out = clampRecommendation(
      squat({ pain: 'mild_discomfort' }),
      reps(13, 60, 'Great work, add three more reps!'),
    );
    expect(out.recommendation.message).toBe(NEXT_SET_MESSAGES.discomfort);
    const rpe9 = clampRecommendation(squat({ rpe: 9 }), reps(12, 60, 'Push harder next set!'));
    expect(rpe9.recommendation.message).toBe(NEXT_SET_MESSAGES.decrease);
    const held = clampRecommendation(squat({ rpe: 8 }), reps(12, 60, 'Add two reps!'));
    expect(held.recommendation.message).toBe(NEXT_SET_MESSAGES.hold);
  });

  it('re-selects the message when only the rest was clamped', () => {
    const out = clampRecommendation(squat(), reps(10, 500, 'Rest for nine minutes.'));
    expect(out.clampedBy).toEqual(['bounds_rest']);
    expect(out.recommendation.message).not.toContain('nine minutes');
  });

  it('agrees with the rules provider on its own output (no clamp needed)', () => {
    for (const input of [squat({ rpe: 4, repsDone: 10 }), squat({ rpe: 9 }), plank({ rpe: 3 })]) {
      const out = clampRecommendation(input, rulesNextSet(input));
      expect(out.clamped, JSON.stringify(input)).toBe(false);
    }
  });
});

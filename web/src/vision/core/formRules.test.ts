// @covers vision-core
import { describe, expect, it } from 'vitest';
import type { ExerciseId, FormRule, RuleId } from '@shared/exercises';
import { FormRuleEngine, ruleViolated } from './formRules';
import { SetSession } from './setFlow';
import { ofType, runSession } from './testing/harness';
import {
  bridgePose,
  framesFrom,
  lungePose,
  plankPose,
  profile,
  pushupPose,
  repSteps,
  squatPose,
  type Frame,
} from './testing/synth';

const squatFrames = (
  bottom: number,
  make: (knee: number) => ReturnType<typeof squatPose>,
  steps = repSteps(2, 175, bottom),
) => framesFrom(profile(175, steps), make);
const plank = (bodyLine: number, brokenMs: number): Frame[] =>
  framesFrom(profile(180, [{ hold: 2000 }, { hold: brokenMs }, { hold: 1500 }]), (_v, t) =>
    plankPose(t >= 2000 && t < 2000 + brokenMs ? bodyLine : 180),
  );

interface Case {
  exercise: ExerciseId;
  rule: RuleId;
  /** SPEC FR-6 literal, independent of the catalogue. */
  cue: string;
  severity: 'warn' | 'stop';
  frames: () => Frame[];
}

const cases: Case[] = [
  {
    exercise: 'squat',
    rule: 'forward_lean',
    cue: 'Chest up',
    severity: 'warn',
    frames: () => squatFrames(90, (k) => squatPose({ knee: k, torso: 5 + (55 * (175 - k)) / 85 })), // 60 at the bottom
  },
  {
    exercise: 'squat',
    rule: 'heels_lifting',
    cue: 'Keep your heels down',
    severity: 'warn',
    frames: () => squatFrames(90, (k) => squatPose({ knee: k, heelLift: k < 150 ? 0.04 : 0 })), // ~6% of body height
  },
  {
    exercise: 'squat',
    rule: 'shallow_rep',
    cue: 'A bit deeper if it feels okay',
    severity: 'warn',
    frames: () => squatFrames(115, (k) => squatPose({ knee: k })),
  },
  {
    exercise: 'pushup',
    rule: 'hips_sagging',
    cue: 'Squeeze your glutes, hips up',
    severity: 'warn',
    frames: () =>
      framesFrom(profile(170, repSteps(2, 170, 80)), (e) => pushupPose({ elbow: e, bodyLine: 150 })),
  },
  {
    exercise: 'pushup',
    rule: 'hips_piking',
    cue: 'Lower your hips',
    severity: 'warn',
    frames: () =>
      framesFrom(profile(170, repSteps(2, 170, 80)), (e) => pushupPose({ elbow: e, bodyLine: 205 })),
  },
  {
    exercise: 'pushup',
    rule: 'head_dropping',
    cue: 'Look slightly ahead',
    severity: 'warn',
    frames: () =>
      framesFrom(profile(170, repSteps(2, 170, 80)), (e) => pushupPose({ elbow: e, headDrop: 0.06 })),
  },
  {
    exercise: 'lunge',
    rule: 'torso_leaning',
    cue: 'Stay tall',
    severity: 'warn',
    frames: () => framesFrom(profile(0, repSteps(2, 0, 1)), (d) => lungePose({ depth: d, torso: 30 })),
  },
  {
    exercise: 'lunge',
    rule: 'knee_past_toes',
    cue: 'Step a little longer',
    severity: 'warn',
    frames: () =>
      framesFrom(profile(0, repSteps(2, 0, 1)), (d) =>
        lungePose({ depth: d, frontKnee: 175 - 100 * d, toeLength: 0.004 }),
      ),
  },
  {
    exercise: 'glute_bridge',
    rule: 'over_arching',
    cue: "Don't over-arch, ribs down",
    severity: 'warn',
    frames: () => framesFrom(profile(205, repSteps(2, 205, 120)), (h) => bridgePose({ hip: h })),
  },
  {
    exercise: 'plank',
    rule: 'hips_sagging',
    cue: 'Lift your hips',
    severity: 'warn',
    frames: () => plank(150, 1200),
  },
  {
    exercise: 'plank',
    rule: 'hips_too_high',
    cue: 'Lower your hips a little',
    severity: 'warn',
    frames: () => plank(205, 1200),
  },
  {
    exercise: 'plank',
    rule: 'jerky_movement',
    cue: 'Slow down and control the movement',
    severity: 'stop',
    // The body line swings 40 degrees in 120 ms (~330 deg/s): the hold metric's velocity is what counts.
    frames: () =>
      framesFrom(profile(180, [{ hold: 2000 }, { ramp: 120, to: 140 }, { hold: 1500 }]), (v) => plankPose(v)),
  },
  {
    exercise: 'squat',
    rule: 'jerky_movement',
    cue: 'Slow down and control the movement',
    severity: 'stop',
    // 85 degrees in 250 ms is far above 250 deg/s.
    frames: () => squatFrames(90, (k) => squatPose({ knee: k }), repSteps(2, 175, 90, { ramp: 250 })),
  },
];

describe('FormRuleEngine', () => {
  it('fires each FR-6 rule on its violation', () => {
    for (const c of cases) {
      const label = `${c.exercise}/${c.rule}`;
      const session = new SetSession({ exercise: c.exercise });
      const events = runSession(session, c.frames());
      const fired = ofType(events, 'rule');
      expect([...new Set(fired.map((f) => f.ruleId))], label).toEqual([c.rule]);
      expect(fired[0]!.cue, label).toBe(c.cue);
      expect(fired[0]!.severity, label).toBe(c.severity);
      const pauses = ofType(events, 'set-paused');
      if (c.severity === 'stop') {
        expect(pauses, label).toHaveLength(1);
        expect(pauses[0]).toMatchObject({ reason: 'stop-rule', ruleId: c.rule, cue: c.cue });
        expect(session.state.status).toBe('paused');
      } else {
        expect(pauses, label).toEqual([]);
      }
    }
  });

  it('only fires a hold rule after the form has been broken for more than 1 s', () => {
    const exact = runSession(new SetSession({ exercise: 'plank' }), plank(150, 1000));
    expect(ofType(exact, 'rule')).toEqual([]);
    const longer = runSession(new SetSession({ exercise: 'plank' }), plank(150, 1080));
    expect(ofType(longer, 'rule').map((r) => r.ruleId)).toEqual(['hips_sagging']);
  });

  it('applies thresholds, phases and re-arming from the catalogue rules', () => {
    const rule = (over: Partial<FormRule>): FormRule => ({
      id: 'forward_lean',
      name: 'x',
      metric: 'torso_from_vertical',
      op: '>',
      threshold: 50,
      phase: 'bottom',
      minDurationMs: 0,
      severity: 'warn',
      cue: 'c',
      ...over,
    });
    expect(ruleViolated(rule({}), 50)).toBe(false);
    expect(ruleViolated(rule({}), 50.1)).toBe(true);
    expect(ruleViolated(rule({ op: '<', threshold: 160 }), 159)).toBe(true);
    expect(ruleViolated(rule({ op: 'between', threshold: 100, thresholdMax: 130 }), 100)).toBe(true);
    expect(ruleViolated(rule({ op: 'between', threshold: 100, thresholdMax: 130 }), 130.5)).toBe(false);

    const engine = new FormRuleEngine([rule({})]);
    const sample = (tMs: number, phase: 'top' | 'bottom', v: number) => ({
      tMs,
      phase,
      holding: false,
      metrics: { torso_from_vertical: v },
    });
    expect(engine.update(sample(0, 'top', 60)).fired).toEqual([]); // wrong phase
    expect(engine.update(sample(40, 'bottom', 60)).fired).toHaveLength(1);
    expect(engine.update(sample(80, 'bottom', 60)).fired).toEqual([]); // still the same violation
    expect(engine.update(sample(120, 'bottom', 60)).active).toEqual(['forward_lean']);
    engine.update(sample(160, 'bottom', 40)); // back in range re-arms
    expect(engine.update(sample(200, 'bottom', 60)).fired).toHaveLength(1);
  });
});

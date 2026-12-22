// @covers vision-core
import { getExercise } from '@shared/exercises';
import { describe, expect, it } from 'vitest';
import { FrontViewRules, bodyView } from './frontView';
import { LM } from './pose';
import { frontSquatPose, squatPose } from './testing/synth';

const RULES = getExercise('squat')!.frontRules!;

describe('bodyView', () => {
  it('tells a side, a front and a back view apart', () => {
    expect(bodyView(squatPose({ knee: 175 }), 1)).toBe('side');
    expect(bodyView(frontSquatPose({ depth: 0 }), 1)).toBe('front');
    expect(bodyView(frontSquatPose({ depth: 1 }), 1)).toBe('front');
    expect(bodyView(frontSquatPose({ depth: 0, fromBehind: true }), 1)).toBe('back');
  });

  it('calls a half-turned person angled', () => {
    const pose = frontSquatPose({ depth: 0 });
    const narrow = pose.map((l) => ({ ...l, x: 0.5 + (l.x - 0.5) * 0.55 }));
    expect(bodyView(narrow, 1)).toBe('angled');
  });

  it('uses the picture shape: a portrait phone sees the same front view', () => {
    const portrait = frontSquatPose({ depth: 0 }).map((l) => ({ ...l, x: 0.5 + (l.x - 0.5) * (16 / 9) }));
    expect(bodyView(portrait, 9 / 16)).toBe('front');
  });

  it('says nothing without a person or a torso', () => {
    expect(bodyView(null, 1)).toBeNull();
    const hidden = frontSquatPose({ depth: 0 }).map((l) => ({ ...l, visibility: 0 }));
    expect(bodyView(hidden, 1)).toBeNull();
  });
});

describe('FrontViewRules', () => {
  const ready = (over = {}) => {
    const rules = new FrontViewRules(RULES, 1);
    for (let i = 0; i < 20; i++) rules.calibrate(frontSquatPose({ depth: 0, ...over }));
    return rules;
  };
  /** Feeds one pose for a while; returns the ids that fired. */
  const hold = (
    r: FrontViewRules,
    pose: ReturnType<typeof frontSquatPose>,
    ms: number,
    phase: 'top' | 'bottom' = 'bottom',
  ) => {
    const fired: string[] = [];
    for (let t = 0; t <= ms; t += 50) fired.push(...r.update(t, pose, phase).fired.map((f) => f.ruleId));
    return fired;
  };

  it('fires once when the knees cave in at the bottom, and not when they stay over the feet', () => {
    expect(hold(ready(), frontSquatPose({ depth: 1, kneeRatio: 0.6 }), 600)).toEqual(['knees_caving']);
    expect(hold(ready(), frontSquatPose({ depth: 1, kneeRatio: 1.1 }), 600)).toEqual([]);
  });

  it('judges the knees only at the bottom of the rep', () => {
    expect(hold(ready(), frontSquatPose({ depth: 0.2, kneeRatio: 0.6 }), 600, 'top')).toEqual([]);
  });

  it('fires on a sideways lean, measured against how the person stood in the picture', () => {
    expect(hold(ready(), frontSquatPose({ depth: 0, lean: 15 }), 600)).toEqual(['leaning_sideways']);
    // A phone propped up 8 degrees crooked: standing straight looks tilted, and is not a lean.
    expect(hold(ready({ lean: 8 }), frontSquatPose({ depth: 0, lean: 8 }), 600)).toEqual([]);
    expect(hold(ready({ lean: 8 }), frontSquatPose({ depth: 0, lean: -6 }), 600)).toEqual([
      'leaning_sideways',
    ]);
  });

  it('judges the knees but not leaning without a calibration, and nothing from behind or with the feet together', () => {
    const bad = { depth: 1, kneeRatio: 0.5, lean: 20 };
    expect(hold(new FrontViewRules(RULES, 1), frontSquatPose(bad), 600)).toEqual(['knees_caving']);
    expect(new FrontViewRules(getExercise('lunge')!.frontRules!, 1).ready).toBe(false);
    expect(hold(ready(), frontSquatPose({ ...bad, fromBehind: true }), 600)).toEqual([]);
    const together = [...frontSquatPose({ depth: 1, kneeRatio: 0.6 })];
    for (const i of [LM.leftAnkle, LM.rightAnkle]) together[i] = { ...together[i]!, x: 0.5 };
    expect(hold(ready(), together, 600)).toEqual([]);
  });
});

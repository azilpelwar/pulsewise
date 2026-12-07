// @covers Workout, vision-core
import { describe, expect, it } from 'vitest';
import { LM } from '@/vision/core';
import { squatPose } from '@/vision/core/testing/synth';
import { failingJoints } from './failingJoints';

describe('failingJoints', () => {
  it('puts each failing rule on its joints with the cue as the label', () => {
    const pose = squatPose({ knee: 90 });
    const out = failingJoints(pose, [
      { ruleId: 'forward_lean', cue: 'Chest up', severity: 'warn' },
      { ruleId: 'heels_lifting', cue: 'Heels down', severity: 'warn' },
    ]);
    const labels = out.map((o) => o.label);
    expect(labels).toContain('Chest up');
    expect(labels).toContain('Heels down');
    const lean = out.find((o) => o.label === 'Chest up')!;
    const shoulder = pose[LM.leftShoulder]!;
    expect(lean.point.x).toBeCloseTo(shoulder.x, 5);
    expect(lean.point.y).toBeCloseTo(shoulder.y, 5);
  });

  it('shows one label per cue, even when a rule has several joints', () => {
    const out = failingJoints(squatPose({ knee: 90 }), [
      { ruleId: 'jerky_movement', cue: 'Slow down', severity: 'stop' },
    ]);
    expect(out.filter((o) => o.label === 'Slow down')).toHaveLength(1);
    expect(out.length).toBeGreaterThanOrEqual(1);
  });

  it('uses the better visible side and skips joints that are not visible', () => {
    const pose = squatPose({ knee: 90 }).map((l, i) =>
      i === LM.leftShoulder ? { ...l, visibility: 0.1 } : l,
    );
    const out = failingJoints(pose, [{ ruleId: 'forward_lean', cue: 'Chest up', severity: 'warn' }]);
    expect(out[0]!.point.x).toBeCloseTo(pose[LM.rightShoulder]!.x, 5);
    const hidden = pose.map((l) => ({ ...l, visibility: 0.1 }));
    expect(failingJoints(hidden, [{ ruleId: 'forward_lean', cue: 'Chest up', severity: 'warn' }])).toEqual(
      [],
    );
    expect(failingJoints(null, [{ ruleId: 'forward_lean', cue: 'Chest up', severity: 'warn' }])).toEqual([]);
  });
});

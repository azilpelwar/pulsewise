// @covers vision-core
import { describe, expect, it } from 'vitest';
import { angles } from '../angles';
import { bridgePose, lungePose, plankPose, pushupPose, squatPose } from './synth';

describe('exercise pose synthesisers', () => {
  it('squat poses have the requested knee angle and torso lean', () => {
    for (const knee of [175, 130, 90]) {
      const a = angles(squatPose({ knee }));
      expect(a.leftKnee).toBeCloseTo(knee, 3);
      expect(a.rightKnee).toBeCloseTo(knee, 3);
    }
    expect(angles(squatPose({ knee: 90 })).torsoFromVertical).toBeCloseTo(40, 3);
    expect(angles(squatPose({ knee: 90, torso: 60 })).torsoFromVertical).toBeCloseTo(60, 3);
  });

  it('lunge poses bend the front leg only as far as the rear', () => {
    const a = angles(lungePose({ depth: 1, front: 'right' }));
    expect(a.rightKnee).toBeCloseTo(90, 3);
    expect(a.leftKnee).toBeCloseTo(90, 3);
    expect(angles(lungePose({ depth: 0 })).leftKnee).toBeCloseTo(175, 3);
  });

  it('push-up poses give the requested elbow and signed body line', () => {
    expect(angles(pushupPose({ elbow: 80 })).leftElbow).toBeCloseTo(80, 3);
    for (const bodyLine of [180, 150, 205]) {
      expect(angles(pushupPose({ elbow: 170, bodyLine })).bodyLine).toBeCloseTo(bodyLine, 3);
      expect(angles(plankPose(bodyLine)).bodyLine).toBeCloseTo(bodyLine, 3);
    }
  });

  it('bridge poses give the requested signed shoulder-hip-knee angle', () => {
    for (const hip of [120, 185, 205]) {
      expect(angles(bridgePose({ hip })).shoulderHipKnee).toBeCloseTo(hip, 3);
    }
  });
});

// @covers vision-core
import { describe, expect, it } from 'vitest';
import { angleAt, angles, signedAngleAt } from './angles';
import { LM } from './pose';
import { horizontalPose, poseFromPoints } from './testing/synth';

describe('angles', () => {
  it('computes joint and body angles', () => {
    const near = (v: number | null, expected: number) => {
      expect(v).not.toBeNull();
      expect(Math.abs((v as number) - expected)).toBeLessThanOrEqual(0.5);
    };
    expect(angleAt({ x: 0, y: -1 }, { x: 0, y: 0 }, { x: 1, y: 0 })).toBeCloseTo(90, 5);

    // Same coordinates for left and right (a side view): knee 90, hip 180, elbow 90, torso lean atan(0.1/0.2).
    const sym = (l: number, r: number, p: [number, number]): Record<number, [number, number]> => ({
      [l]: p,
      [r]: p,
    });
    const pose = poseFromPoints({
      ...sym(LM.leftShoulder, LM.rightShoulder, [0.6, 0.3]),
      ...sym(LM.leftElbow, LM.rightElbow, [0.6, 0.45]),
      ...sym(LM.leftWrist, LM.rightWrist, [0.75, 0.45]),
      ...sym(LM.leftHip, LM.rightHip, [0.5, 0.5]),
      ...sym(LM.leftKnee, LM.rightKnee, [0.5, 0.7]),
      ...sym(LM.leftAnkle, LM.rightAnkle, [0.7, 0.7]),
    });
    const a = angles(pose);
    near(a.leftKnee, 90);
    near(a.rightKnee, 90);
    near(a.leftElbow, 90);
    // Hip: shoulder-hip-knee. hip->shoulder (0.1,-0.2), hip->knee (0,0.2): 180 - 26.565
    near(a.leftHip, 180 - Math.atan(0.1 / 0.2) * (180 / Math.PI));
    // Shoulder: hip-shoulder-elbow: shoulder->hip (-0.1,0.2), shoulder->elbow (0,0.15): 26.565
    near(a.leftShoulder, Math.atan(0.1 / 0.2) * (180 / Math.PI));
    near(a.torsoFromVertical, Math.atan(0.1 / 0.2) * (180 / Math.PI)); // 26.565
    // Body line shoulder-hip-ankle: hip->shoulder (0.1,-0.2), hip->ankle (0.2,0.2)
    const expected =
      (Math.acos((0.1 * 0.2 + -0.2 * 0.2) / (Math.hypot(0.1, 0.2) * Math.hypot(0.2, 0.2))) * 180) / Math.PI;
    near(a.bodyLine, expected);
  });

  it('measures a straight horizontal body as a 180 degree line and 90 degrees from vertical', () => {
    const line = poseFromPoints({
      [LM.leftShoulder]: [0.2, 0.5],
      [LM.rightShoulder]: [0.2, 0.5],
      [LM.leftHip]: [0.5, 0.5],
      [LM.rightHip]: [0.5, 0.5],
      [LM.leftAnkle]: [0.8, 0.5],
      [LM.rightKnee]: [0.65, 0.5],
    });
    const a = angles(line);
    expect(a.bodyLine).toBeCloseTo(180, 3);
    expect(a.torsoFromVertical).toBeCloseTo(90, 3);
    // Knees as the lower end of the body line (knees-down push-up, D-19).
    expect(angles(line, { bodyLineEnd: 'knee' }).bodyLine).toBeCloseTo(180, 3);
    // aspect scales x before measuring: a 45 degree line in pixels of a 2:1 frame.
    const diag = poseFromPoints({
      [LM.leftHip]: [0, 0],
      [LM.leftShoulder]: [0.25, -0.5],
      [LM.rightHip]: [0, 0],
      [LM.rightShoulder]: [0.25, -0.5],
    });
    expect(angles(diag, { aspect: 2 }).torsoFromVertical).toBeCloseTo(45, 3);
  });

  it('measures signed 0-360 body lines: piking above 195, sagging below 160 (FR-6 thresholds)', () => {
    expect(angles(horizontalPose()).bodyLine).toBeCloseTo(180, 3);
    // Hips 0.12 of the frame height above the shoulder-ankle line.
    const piked = angles(horizontalPose({ hipOffset: -0.12 })).bodyLine!;
    expect(piked).toBeGreaterThan(195);
    expect(piked).toBeLessThan(360);
    const sagging = angles(horizontalPose({ hipOffset: 0.12 })).bodyLine!;
    expect(sagging).toBeLessThan(160);
    // Piked and sagging by the same amount are mirror images around 180.
    expect(piked + sagging).toBeCloseTo(360, 3);
    // Facing image-left gives the same answer: the sign is relative to the facing side.
    const left = horizontalPose({ hipOffset: -0.12 }).map((l) => ({ ...l, x: 1 - l.x }));
    expect(angles(left).bodyLine).toBeCloseTo(piked, 3);
    expect(angles(horizontalPose({ hipOffset: -0.12 }), { facing: 1 }).bodyLine).toBeCloseTo(piked, 3);
    // Knees-down push-up: the line ends at the knees.
    expect(angles(horizontalPose({ hipOffset: -0.12 }), { bodyLineEnd: 'knee' }).bodyLine).toBeGreaterThan(
      195,
    );
  });

  it('measures an over-arched bridge hip (shoulder-hip-knee) above 195 and a lowered one below 180', () => {
    const bridge = (hipY: number) =>
      angles(
        poseFromPoints({
          [LM.leftShoulder]: [0.7, 0.6],
          [LM.leftHip]: [0.5, hipY],
          [LM.leftKnee]: [0.3, 0.55],
        }),
      ).shoulderHipKnee!;
    expect(bridge(0.575)).toBeCloseTo(180, 3);
    expect(bridge(0.45)).toBeGreaterThan(195); // hips pushed above the shoulder-knee line
    expect(bridge(0.7)).toBeLessThan(165); // hips dropped
    expect(angles(poseFromPoints({ [LM.leftHip]: [0.5, 0.5] })).shoulderHipKnee).toBeNull();
  });

  it('signedAngleAt is 180 straight and the reflex of the interior angle on the up side', () => {
    const a = { x: 1, y: 0 };
    const b = { x: 0, y: 0 };
    expect(signedAngleAt(a, b, { x: -1, y: 0 }, 1)).toBeCloseTo(180, 5);
    expect(signedAngleAt(a, b, { x: -1, y: 1 }, 1)).toBeCloseTo(360 - 135, 5);
    expect(signedAngleAt(a, b, { x: -1, y: -1 }, 1)).toBeCloseTo(135, 5);
    expect(signedAngleAt(a, b, { x: -1, y: 1 }, -1)).toBeCloseTo(135, 5);
  });
});

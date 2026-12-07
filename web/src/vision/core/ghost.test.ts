// @covers vision-core
import { describe, expect, it } from 'vitest';
import { buildGhost } from './ghost';

const segments = { upperArm: 0.15, forearm: 0.12, torso: 0.3, thigh: 0.2, shin: 0.2 };
const rad = (d: number) => (d * Math.PI) / 180;

describe('buildGhost', () => {
  it('builds the ghost by forward kinematics', () => {
    // Squat bottom: knee 90, hip 80, torso lean 40, facing image-right, anchored at the live hip (0.5, 0.5).
    const g = buildGhost({
      segments,
      keyframe: { knee: 90, hip: 80, torsoLean: 40 },
      anchor: { x: 0.5, y: 0.5 },
      facing: 1,
    });
    expect(g.joints.hip).toEqual({ x: 0.5, y: 0.5 });
    expect(g.joints.shoulder.x).toBeCloseTo(0.5 + 0.3 * Math.sin(rad(40)), 6);
    expect(g.joints.shoulder.y).toBeCloseTo(0.5 - 0.3 * Math.cos(rad(40)), 6);
    expect(g.joints.knee.x).toBeCloseTo(0.5 + 0.2 * Math.sin(rad(120)), 6); // 0.67321
    expect(g.joints.knee.y).toBeCloseTo(0.5 + 0.1, 6);
    expect(g.joints.ankle.x).toBeCloseTo(0.57321, 4);
    expect(g.joints.ankle.y).toBeCloseTo(0.77321, 4);
    // Bone lengths are the user's own segments.
    const d = (a: string, b: string) => {
      const p = g.joints[a as keyof typeof g.joints];
      const q = g.joints[b as keyof typeof g.joints];
      return Math.hypot(p.x - q.x, p.y - q.y);
    };
    expect(d('hip', 'shoulder')).toBeCloseTo(0.3, 6);
    expect(d('hip', 'knee')).toBeCloseTo(0.2, 6);
    expect(d('knee', 'ankle')).toBeCloseTo(0.2, 6);
    expect(d('shoulder', 'elbow')).toBeCloseTo(0.15, 6);
    expect(d('elbow', 'wrist')).toBeCloseTo(0.12, 6);
    expect(g.bones.length).toBeGreaterThanOrEqual(5);
  });

  it('defaults to a standing pose and mirrors when facing left', () => {
    const g = buildGhost({ segments, keyframe: {}, anchor: { x: 0.5, y: 0.5 } });
    expect(g.joints.shoulder.x).toBeCloseTo(0.5, 6);
    expect(g.joints.shoulder.y).toBeCloseTo(0.2, 6);
    expect(g.joints.ankle.y).toBeCloseTo(0.9, 6);
    const r = buildGhost({
      segments,
      keyframe: { knee: 90, hip: 80, torsoLean: 40 },
      anchor: { x: 0.5, y: 0.5 },
      facing: 1,
    });
    const l = buildGhost({
      segments,
      keyframe: { knee: 90, hip: 80, torsoLean: 40 },
      anchor: { x: 0.5, y: 0.5 },
      facing: -1,
    });
    expect(l.joints.ankle.x).toBeCloseTo(1 - r.joints.ankle.x, 6);
    expect(l.joints.ankle.y).toBeCloseTo(r.joints.ankle.y, 6);
  });

  it('anchors on another joint and corrects for aspect ratio', () => {
    const g = buildGhost({
      segments,
      keyframe: { torsoLean: 90, hip: 180, knee: 180 }, // push-up plank
      anchor: { x: 0.2, y: 0.8 },
      anchorJoint: 'ankle',
      facing: 1,
    });
    expect(g.joints.ankle).toEqual({ x: 0.2, y: 0.8 });
    expect(g.joints.hip.y).toBeCloseTo(0.8, 6);
    const wide = buildGhost({
      segments,
      keyframe: { torsoLean: 90, hip: 180, knee: 180 },
      anchor: { x: 0.2, y: 0.8 },
      anchorJoint: 'ankle',
      aspect: 2,
    });
    // Horizontal distances are divided by aspect (lengths are in height-normalised units).
    expect(wide.joints.hip.x - 0.2).toBeCloseTo((g.joints.hip.x - 0.2) / 2, 6);
  });
});

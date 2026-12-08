// Ghost skeleton by forward kinematics (SPEC FR-15) in the sagittal plane (side view).
import type { AnchorJoint, JointName, Keyframe } from '@shared/exercises'; // types only: keeps the core pure
import type { Point } from './pose';
import type { SegmentLengths } from './calibration';

export type GhostJoint = JointName;

export interface GhostInput {
  /** From Calibrator, in height-normalised units (x scaled by aspect). */
  segments: SegmentLengths;
  /**
   * The catalogue's keyframe (one shared type). Every field optional; defaults describe standing with arms hanging.
   * - torsoLean: hip->shoulder away from vertical-up, toward the facing side (default 0; plank, push-up ~ 90).
   * - hip: shoulder-hip-knee angle (default 180). Thigh bearing = torso bearing + hip (> 180 swings it backwards).
   * - knee: hip-knee-ankle angle (default 180). Bends so the knee points toward the facing side (> 180: away).
   * - shoulder: hip-shoulder-elbow (default 0 arm down; 90 arm perpendicular to torso; 180 overhead).
   * - elbow: shoulder-elbow-wrist (default 180); forearm flexes toward the facing side.
   */
  keyframe: Keyframe;
  /** Live position of `anchorJoint` in normalised image coordinates (live hip centre by default). */
  anchor: Point;
  /** Joint pinned to `anchor`: the catalogue's `anchor` ('hip' | 'wrist' | 'ankle'). Default 'hip'. */
  anchorJoint?: AnchorJoint;
  /** +1: user faces image-right (default), -1: image-left. Head side for push-up, plank and bridge; toe side when upright. */
  facing?: 1 | -1;
  /** Frame width / height; must match the Calibrator's. Default 1. */
  aspect?: number;
}

export interface Ghost {
  joints: Record<GhostJoint, Point>;
  bones: ReadonlyArray<readonly [GhostJoint, GhostJoint]>;
}

export const GHOST_BONES: Ghost['bones'] = [
  ['shoulder', 'hip'],
  ['hip', 'knee'],
  ['knee', 'ankle'],
  ['shoulder', 'elbow'],
  ['elbow', 'wrist'],
];

const rad = (d: number) => (d * Math.PI) / 180;
// Bearing: degrees clockwise from straight up toward the facing side. Image y points down.
const dir = (bearing: number, facing: number): Point => ({
  x: facing * Math.sin(rad(bearing)),
  y: -Math.cos(rad(bearing)),
});
const along = (p: Point, d: Point, len: number): Point => ({ x: p.x + d.x * len, y: p.y + d.y * len });

export function buildGhost(input: GhostInput): Ghost {
  const { segments: s, keyframe: k } = input;
  const facing = input.facing ?? 1;
  const aspect = input.aspect ?? 1;
  const lean = k.torsoLean ?? 0;
  const hipA = k.hip ?? 180;
  const kneeA = k.knee ?? 180;
  const shoulderA = k.shoulder ?? 0;
  const elbowA = k.elbow ?? 180;

  const hip: Point = { x: 0, y: 0 };
  const shoulder = along(hip, dir(lean, facing), s.torso);
  const thighBearing = lean + hipA;
  const knee = along(hip, dir(thighBearing, facing), s.thigh);
  const ankle = along(knee, dir(thighBearing + 180 - kneeA, facing), s.shin);
  const armBearing = lean + 180 - shoulderA;
  const elbow = along(shoulder, dir(armBearing, facing), s.upperArm);
  const wrist = along(elbow, dir(armBearing + 180 + elbowA, facing), s.forearm);

  const local: Record<GhostJoint, Point> = { shoulder, elbow, wrist, hip, knee, ankle };
  const pin = local[input.anchorJoint ?? 'hip'];
  const joints = {} as Record<GhostJoint, Point>;
  for (const name of Object.keys(local) as GhostJoint[]) {
    const p = local[name];
    joints[name] = {
      x: input.anchor.x + (p.x - pin.x) / aspect,
      y: input.anchor.y + (p.y - pin.y),
    };
  }
  return { joints, bones: GHOST_BONES };
}

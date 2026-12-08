// Landmark types, visibility rule and per-landmark smoothing. No DOM, no React.
import type { LandmarkName } from '@shared/exercises'; // types only: keeps the core pure
import { OneEuroFilter, type OneEuroParams } from './oneEuro';

/** One MediaPipe landmark: x/y normalised to the frame (0..1, y down), z relative depth, visibility 0..1. */
export interface Landmark {
  x: number;
  y: number;
  z: number;
  visibility: number;
}

/** 33 landmarks in MediaPipe order. */
export type Pose = readonly Landmark[];

export interface Point {
  x: number;
  y: number;
}

export const LANDMARK_COUNT = 33;
/** SPEC FR-10: a landmark with visibility below this is missing. */
export const VISIBILITY_MIN = 0.5;

/** MediaPipe Pose landmark indices used by the core. */
export const LM = {
  nose: 0,
  leftEar: 7,
  rightEar: 8,
  leftShoulder: 11,
  rightShoulder: 12,
  leftElbow: 13,
  rightElbow: 14,
  leftWrist: 15,
  rightWrist: 16,
  leftHip: 23,
  rightHip: 24,
  leftKnee: 25,
  rightKnee: 26,
  leftAnkle: 27,
  rightAnkle: 28,
  leftHeel: 29,
  rightHeel: 30,
  leftFootIndex: 31,
  rightFootIndex: 32,
} as const;

/** Every MediaPipe Pose landmark by catalogue name (snake_case) -> index. */
export const LANDMARK_INDEX: Record<LandmarkName, number> = {
  nose: 0,
  left_eye_inner: 1,
  left_eye: 2,
  left_eye_outer: 3,
  right_eye_inner: 4,
  right_eye: 5,
  right_eye_outer: 6,
  left_ear: 7,
  right_ear: 8,
  mouth_left: 9,
  mouth_right: 10,
  left_shoulder: 11,
  right_shoulder: 12,
  left_elbow: 13,
  right_elbow: 14,
  left_wrist: 15,
  right_wrist: 16,
  left_pinky: 17,
  right_pinky: 18,
  left_index: 19,
  right_index: 20,
  left_thumb: 21,
  right_thumb: 22,
  left_hip: 23,
  right_hip: 24,
  left_knee: 25,
  right_knee: 26,
  left_ankle: 27,
  right_ankle: 28,
  left_heel: 29,
  right_heel: 30,
  left_foot_index: 31,
  right_foot_index: 32,
};

/** A landmark as the exercise catalogue names it, or as a raw MediaPipe index. */
export type LandmarkRef = LandmarkName | number;

/** Catalogue landmark names (or indices) -> MediaPipe indices, order kept. */
export function toLandmarkIndices(refs: readonly LandmarkRef[]): number[] {
  return refs.map((r) => (typeof r === 'number' ? r : LANDMARK_INDEX[r]));
}

export type Side = 'left' | 'right';

// index -> which side of the body it is on and which joint it is (left_knee / right_knee -> 'knee').
const SIDE_INFO = new Map<number, { side: Side; joint: string }>();
for (const [name, index] of Object.entries(LANDMARK_INDEX)) {
  const m = /^(left|right)_(.+)$/.exec(name) ?? /^(.+)_(left|right)$/.exec(name);
  if (!m) continue;
  const left = name.startsWith('left') || name.endsWith('left');
  const joint = name.replace(/^(left|right)_|_(left|right)$/g, '');
  SIDE_INFO.set(index, { side: left ? 'left' : 'right', joint });
}

/** All landmark indices on one side of the body. */
export function sideIndices(side: Side): number[] {
  return [...SIDE_INFO].filter(([, v]) => v.side === side).map(([i]) => i);
}

export function isVisible(l: Landmark | undefined): boolean {
  return l !== undefined && l.visibility >= VISIBILITY_MIN;
}

/** The landmark's (x, y), or null when it is missing or below the visibility threshold. */
export function visiblePoint(pose: Pose, index: number): Point | null {
  const l = pose[index];
  return l && isVisible(l) ? { x: l.x, y: l.y } : null;
}

/** Indices from `required` that are missing (absent or visibility < 0.5). */
export function missingLandmarks(pose: Pose, required: readonly number[]): number[] {
  return required.filter((i) => !isVisible(pose[i]));
}

/**
 * Side-agnostic required landmarks (side view: the far limbs are usually occluded, visibility < 0.5).
 * Left/right entries of `required` name joints, not sides: the pose has them when at least ONE full side
 * (every required joint on the left, or every required joint on the right) is visible, plus every
 * midline landmark (nose). Returns what is missing on the better side ([] = satisfied).
 */
export function missingRequired(pose: Pose, required: readonly LandmarkRef[]): number[] {
  const idx = toLandmarkIndices(required);
  const mid = idx.filter((i) => !SIDE_INFO.has(i));
  const joints = new Set(idx.flatMap((i) => (SIDE_INFO.has(i) ? [SIDE_INFO.get(i)!.joint] : [])));
  const missingMid = missingLandmarks(pose, mid);
  if (joints.size === 0) return missingMid;
  let best: number[] | null = null;
  for (const side of ['left', 'right'] as const) {
    const need = sideIndices(side).filter((i) => joints.has(SIDE_INFO.get(i)!.joint));
    const miss = missingLandmarks(pose, need);
    if (best === null || miss.length < best.length) best = miss;
  }
  return [...missingMid, ...best!];
}

/** Sides on which every landmark in `joints` (joint names such as 'knee') is visible. */
export function completeSides(pose: Pose, joints: readonly string[]): Side[] {
  return (['left', 'right'] as const).filter((side) => {
    const idx = sideIndices(side).filter((i) => joints.includes(SIDE_INFO.get(i)!.joint));
    return idx.length >= joints.length && missingLandmarks(pose, idx).length === 0;
  });
}

/** Drawing-only transform for a mirrored (front camera) display. Never feed its output to angle maths. */
export function mirrorPoint(p: Point): Point {
  return { x: 1 - p.x, y: p.y };
}

/** Holds one One Euro filter per landmark axis. */
export class PoseSmoother {
  private readonly params: Partial<OneEuroParams>;
  private filters: OneEuroFilter[][] = [];

  constructor(params: Partial<OneEuroParams> = {}) {
    this.params = params;
  }

  smooth(pose: Pose, tMs: number): Pose {
    return pose.map((l, i) => {
      let f = this.filters[i];
      if (!f) {
        f = [new OneEuroFilter(this.params), new OneEuroFilter(this.params), new OneEuroFilter(this.params)];
        this.filters[i] = f;
      }
      if (l.visibility < VISIBILITY_MIN) {
        // Missing: pass through untouched and forget history so stale data never leaks back in.
        f.forEach((x) => x.reset());
        return { ...l };
      }
      return {
        x: f[0]!.filter(l.x, tMs),
        y: f[1]!.filter(l.y, tMs),
        z: f[2]!.filter(l.z, tMs),
        visibility: l.visibility,
      };
    });
  }

  reset(): void {
    this.filters = [];
  }
}

/** Smooth one frame (timestamp in ms from the caller). Coordinates stay unmirrored. */
export function smoothPose(smoother: PoseSmoother, pose: Pose, tMs: number): Pose {
  return smoother.smooth(pose, tMs);
}

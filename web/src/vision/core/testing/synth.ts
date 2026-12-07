// Synthetic landmark generators for the vision-core tests (and, later, the injected-landmark e2e).
// Deterministic: randomness comes from a seeded generator, time from explicit timestamps.
import { LM, sideIndices, type Landmark, type Pose } from '../pose';

export type Rng = () => number;

/** Seeded PRNG (mulberry32): uniform in [0, 1). */
export function makeRng(seed: number): Rng {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Approximately normal noise with the given standard deviation (sum of 12 uniforms). */
export function gaussian(rng: Rng, sigma: number): number {
  let s = 0;
  for (let i = 0; i < 12; i++) s += rng();
  return (s - 6) * sigma;
}

/** Frame timestamps in ms: start, start + 1000/fps, ... up to and including start + durationMs. */
export function frameTimes(startMs: number, durationMs: number, fps = 30): number[] {
  const out: number[] = [];
  const step = 1000 / fps;
  for (let t = 0; t <= durationMs + 1e-6; t += step) out.push(Math.round(startMs + t));
  return out;
}

export interface StandingOptions {
  /** Horizontal centre of the body, normalised. Default 0.5. */
  cx?: number;
  /** Top of the body (head), normalised y. Default centres the body vertically. */
  top?: number;
  /** Body height as a fraction of frame height (head to toes). Default 0.7. */
  heightFrac?: number;
  /** `side` puts left/right landmarks almost on top of each other, `front` spreads them. Default side. */
  view?: 'side' | 'front';
  /** Visibility given to every landmark. Default 1. */
  visibility?: number;
  /** Visibility of the far-side limbs (side view: the arm and leg hidden behind the body). Default = `visibility`. */
  farSideVisibility?: number;
  /** Which side is far from the camera. Default 'right'. */
  farSide?: 'left' | 'right';
}

/** A person standing upright, arms hanging. 33 landmarks, y grows downward like in an image. */
export function standingPose(opts: StandingOptions = {}): Pose {
  const H = opts.heightFrac ?? 0.7;
  const cx = opts.cx ?? 0.5;
  const top = opts.top ?? (1 - H) / 2;
  const vis = opts.visibility ?? 1;
  const view = opts.view ?? 'side';
  const half = view === 'front' ? 0.13 * H : 0.01 * H; // half the shoulder width
  const hipHalf = view === 'front' ? 0.08 * H : 0.008 * H;
  const lm: Landmark[] = Array.from({ length: 33 }, () => ({ x: cx, y: top, z: 0, visibility: vis }));
  const put = (i: number, dx: number, frac: number) => {
    lm[i] = { x: cx + dx * H, y: top + frac * H, z: 0, visibility: vis };
  };
  const set = (left: number, right: number, dx: number, frac: number) => {
    put(left, -dx, frac);
    put(right, dx, frac);
  };
  put(LM.nose, 0, 0.03);
  for (let i = 1; i <= 10; i++) put(i, 0, (i % 3) * 0.01);
  put(LM.leftEar, -0.02, 0.03);
  put(LM.rightEar, 0.02, 0.03);
  lm[LM.leftShoulder] = { x: cx - half, y: top + 0.2 * H, z: 0, visibility: vis };
  lm[LM.rightShoulder] = { x: cx + half, y: top + 0.2 * H, z: 0, visibility: vis };
  const sw = half / H;
  set(LM.leftElbow, LM.rightElbow, sw, 0.35);
  set(LM.leftWrist, LM.rightWrist, sw, 0.48);
  for (const [i, f] of [
    [17, 0.5],
    [19, 0.5],
    [21, 0.5],
  ] as const) {
    put(i, -sw, f);
    put(i + 1, sw, f);
  }
  lm[LM.leftHip] = { x: cx - hipHalf, y: top + 0.5 * H, z: 0, visibility: vis };
  lm[LM.rightHip] = { x: cx + hipHalf, y: top + 0.5 * H, z: 0, visibility: vis };
  const hw = hipHalf / H;
  set(LM.leftKnee, LM.rightKnee, hw, 0.73);
  set(LM.leftAnkle, LM.rightAnkle, hw, 0.95);
  set(29, 30, hw, 0.97);
  set(31, 32, hw, 1);
  if (opts.farSideVisibility !== undefined) {
    for (const i of sideIndices(opts.farSide ?? 'right')) {
      lm[i] = { ...lm[i]!, visibility: opts.farSideVisibility };
    }
  }
  return lm;
}

export interface HorizontalOptions {
  /** x of the feet. Default 0.15. */
  footX?: number;
  /** Horizontal distance feet -> head, in frame widths. Default 0.7. */
  span?: number;
  /** y of the line feet -> shoulders (image y, down). Default 0.6. */
  y?: number;
  /** Hip height relative to the straight shoulder-ankle line, in frame heights: negative = hips up (pike), positive = down (sag). */
  hipOffset?: number;
  /** Visibility of the far-side (right) landmarks. Default 1. */
  farSideVisibility?: number;
}

/**
 * A prone body in a side view, head toward image-right: ankle, knee, hip, shoulder, elbow, wrist and ear on one
 * line (hip shifted by `hipOffset`). The near (left) side is always visible.
 */
export function horizontalPose(opts: HorizontalOptions = {}): Pose {
  const x0 = opts.footX ?? 0.15;
  const span = opts.span ?? 0.7;
  const y = opts.y ?? 0.6;
  const lift = opts.hipOffset ?? 0;
  const at = (f: number, dy = 0): [number, number] => [x0 + span * f, y + dy];
  const pts: Record<number, readonly [number, number]> = {};
  const both = (l: number, r: number, p: readonly [number, number]) => {
    pts[l] = p;
    pts[r] = p;
  };
  both(LM.leftAnkle, LM.rightAnkle, at(0));
  both(LM.leftKnee, LM.rightKnee, at(0.25, lift / 2));
  both(LM.leftHip, LM.rightHip, at(0.5, lift));
  both(LM.leftShoulder, LM.rightShoulder, at(0.85));
  both(LM.leftElbow, LM.rightElbow, at(0.85, 0.1));
  both(LM.leftWrist, LM.rightWrist, at(0.88, 0.2));
  both(LM.leftEar, LM.rightEar, at(1, -0.02));
  const pose = poseFromPoints(pts);
  if (opts.farSideVisibility === undefined) return pose;
  const far = new Set(sideIndices('right'));
  return pose.map((l, i) =>
    far.has(i) && l.visibility > 0 ? { ...l, visibility: opts.farSideVisibility! } : l,
  );
}

/** Build a pose from `{ landmarkIndex: [x, y] }`; every other landmark is hidden (visibility 0). */
export function poseFromPoints(points: Record<number, readonly [number, number]>, visibility = 1): Pose {
  return Array.from({ length: 33 }, (_, i) => {
    const p = points[i];
    return p ? { x: p[0], y: p[1], z: 0, visibility } : { x: 0, y: 0, z: 0, visibility: 0 };
  });
}

/** Copy of `pose` with the given landmarks set to `visibility`. */
export function withVisibility(pose: Pose, indices: readonly number[], visibility: number): Pose {
  return pose.map((l, i) => (indices.includes(i) ? { ...l, visibility } : l));
}

/** Copy of `pose` shifted by (dx, dy). */
export function shifted(pose: Pose, dx: number, dy: number): Pose {
  return pose.map((l) => ({ ...l, x: l.x + dx, y: l.y + dy }));
}

/** Copy of `pose` with gaussian jitter on x and y. */
export function jittered(pose: Pose, rng: Rng, sigma: number): Pose {
  return pose.map((l) => ({ ...l, x: l.x + gaussian(rng, sigma), y: l.y + gaussian(rng, sigma) }));
}

/** An RGBA buffer of one uniform grey level (0..255), for brightness checks. */
export function greyFrame(level: number, pixels = 16): Uint8ClampedArray {
  const buf = new Uint8ClampedArray(pixels * 4);
  for (let i = 0; i < pixels; i++) buf.set([level, level, level, 255], i * 4);
  return buf;
}

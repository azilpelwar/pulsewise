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

// ---------------------------------------------------------------------------------------------------------------
// Exercise poses and rep timelines (ST-10). Side view, image-right is the facing / head side. Angles in degrees.
// Headings are measured from straight up, positive toward image-right (clockwise on screen).
// ---------------------------------------------------------------------------------------------------------------

interface P {
  x: number;
  y: number;
}
const rad = (d: number) => (d * Math.PI) / 180;
const heading = (deg: number): P => ({ x: Math.sin(rad(deg)), y: -Math.cos(rad(deg)) });
const add = (p: P, dir: P, len: number): P => ({ x: p.x + dir.x * len, y: p.y + dir.y * len });
/** Rotation that looks clockwise on screen for positive angles (y is down). */
const rot = (v: P, deg: number): P => {
  const c = Math.cos(rad(deg));
  const s = Math.sin(rad(deg));
  return { x: v.x * c - v.y * s, y: v.x * s + v.y * c };
};
const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));

/** Segment lengths of the synthetic body, in frame heights. */
export const BODY = {
  torso: 0.21,
  thigh: 0.16,
  shin: 0.154,
  neck: 0.12,
  upperArm: 0.12,
  forearm: 0.11,
  toe: 0.056,
};

interface Leg {
  knee: P;
  ankle: P;
  heel: P;
  toe: P;
}
interface Upper {
  ear: P;
  shoulder: P;
  elbow: P;
  wrist: P;
  hip: P;
}

function leg(knee: P, ankle: P, toeLen: number = BODY.toe): Leg {
  return {
    knee,
    ankle,
    heel: { x: ankle.x - 0.014, y: ankle.y + 0.014 },
    toe: { x: ankle.x + toeLen, y: ankle.y + 0.02 },
  };
}

function assemble(u: Upper, left: Leg, right: Leg): Pose {
  const pts: Record<number, readonly [number, number]> = {};
  const put = (i: number, p: P) => {
    pts[i] = [p.x, p.y];
  };
  put(LM.nose, { x: u.ear.x + 0.01, y: u.ear.y + 0.01 });
  for (const [l, r, p] of [
    [LM.leftEar, LM.rightEar, u.ear],
    [LM.leftShoulder, LM.rightShoulder, u.shoulder],
    [LM.leftElbow, LM.rightElbow, u.elbow],
    [LM.leftWrist, LM.rightWrist, u.wrist],
    [LM.leftHip, LM.rightHip, u.hip],
  ] as const) {
    put(l, p);
    put(r, p);
  }
  put(LM.leftKnee, left.knee);
  put(LM.rightKnee, right.knee);
  put(LM.leftAnkle, left.ankle);
  put(LM.rightAnkle, right.ankle);
  put(LM.leftHeel, left.heel);
  put(LM.rightHeel, right.heel);
  put(LM.leftFootIndex, left.toe);
  put(LM.rightFootIndex, right.toe);
  return poseFromPoints(pts);
}

function hanging(shoulder: P): { elbow: P; wrist: P } {
  const elbow = add(shoulder, { x: 0, y: 1 }, BODY.upperArm);
  return { elbow, wrist: add(elbow, { x: 0, y: 1 }, BODY.forearm) };
}

export interface SquatOptions {
  /** Knee angle (hip-knee-ankle). */
  knee: number;
  /** Torso lean from vertical. Default follows the squat keyframes (5 standing -> 40 at the bottom). */
  torso?: number;
  /** Shoulder-hip-knee angle. Default follows the keyframes (175 -> 80). */
  hip?: number;
  /** Heels raised by this much, in frame heights. */
  heelLift?: number;
}

/** Side-view squat: ankle planted, knee/hip/torso follow `knee` along the catalogue's keyframes. */
export function squatPose(o: SquatOptions): Pose {
  const u = clamp((175 - o.knee) / 85, 0, 1.2);
  const T = o.torso ?? 5 + 35 * u;
  const h = o.hip ?? 175 - 95 * u;
  const ankle = { x: 0.45, y: 0.88 };
  const knee = add(ankle, heading(T + h - o.knee), BODY.shin);
  const hip = add(knee, heading(T + h + 180), BODY.thigh);
  const shoulder = add(hip, heading(T), BODY.torso);
  const ear = add(shoulder, heading(T), BODY.neck);
  const l = leg(knee, ankle);
  if (o.heelLift) l.heel = { x: l.heel.x, y: l.heel.y - o.heelLift };
  return assemble({ ear, shoulder, hip, ...hanging(shoulder) }, l, l);
}

export interface FrontSquatOptions {
  /** 0 standing, 1 bottom. */
  depth: number;
  /** Distance between the knees over distance between the ankles. Default 1.1 (knees over the feet). */
  kneeRatio?: number;
  /** Torso tipped to one side, degrees. */
  lean?: number;
  /** Seen from behind: left and right swap sides in the picture. */
  fromBehind?: boolean;
}

/** Squat seen from the front, facing the camera (left side on image-right), feet hip-width apart. */
export function frontSquatPose(o: FrontSquatOptions): Pose {
  const d = clamp(o.depth, 0, 1);
  const s = o.fromBehind ? -1 : 1;
  const cx = 0.5;
  const ankleHalf = 0.06;
  const kneeHalf = ankleHalf * (o.kneeRatio ?? 1.1);
  const hip = { x: cx, y: 0.88 - (BODY.shin + BODY.thigh) * (1 - 0.45 * d) };
  const up = heading(o.lean ?? 0);
  // Leaning forward shortens the torso in the picture.
  const shoulder = add(hip, up, BODY.torso * (1 - 0.25 * d));
  const ear = add(shoulder, up, BODY.neck);
  const pts: Record<number, readonly [number, number]> = { [LM.nose]: [ear.x, ear.y + 0.01] };
  const pair = (l: number, r: number, x: number, y: number, half: number) => {
    pts[l] = [x + s * half, y];
    pts[r] = [x - s * half, y];
  };
  pair(LM.leftEar, LM.rightEar, ear.x, ear.y, 0.02);
  pair(LM.leftShoulder, LM.rightShoulder, shoulder.x, shoulder.y, 0.085);
  pair(LM.leftElbow, LM.rightElbow, shoulder.x, shoulder.y + BODY.upperArm, 0.095);
  pair(LM.leftWrist, LM.rightWrist, shoulder.x, shoulder.y + BODY.upperArm + BODY.forearm, 0.095);
  pair(LM.leftHip, LM.rightHip, hip.x, hip.y, 0.05);
  pair(LM.leftKnee, LM.rightKnee, cx, 0.88 - BODY.shin * (1 - 0.1 * d), kneeHalf);
  pair(LM.leftAnkle, LM.rightAnkle, cx, 0.88, ankleHalf);
  pair(LM.leftHeel, LM.rightHeel, cx, 0.89, ankleHalf);
  pair(LM.leftFootIndex, LM.rightFootIndex, cx, 0.91, ankleHalf + 0.01);
  return poseFromPoints(pts);
}

export interface LungeOptions {
  /** 0 standing, 1 bottom (front knee 90). */
  depth: number;
  /** Which leg is in front. Default left. */
  front?: 'left' | 'right';
  /** Torso lean from vertical. Default 10. */
  torso?: number;
  /** Override the front knee angle. */
  frontKnee?: number;
  /** Front foot length (hip-to-toe direction), in frame heights. */
  toeLength?: number;
}

/** Side-view forward lunge, toes toward image-right; the hip stays put, the front leg steps forward. */
export function lungePose(o: LungeOptions): Pose {
  const d = clamp(o.depth, 0, 1);
  const hip = { x: 0.45, y: 0.45 };
  const T = o.torso ?? 10;
  const mk = (alpha: number, k: number, toe?: number): Leg => {
    const knee = add(hip, heading(alpha), BODY.thigh);
    return leg(knee, add(knee, heading(alpha + 180 - k), BODY.shin), toe);
  };
  const front = mk(180 - 80 * d, o.frontKnee ?? 175 - 85 * d, o.toeLength);
  const rear = mk(180 + 30 * d, 175 - 85 * d);
  const shoulder = add(hip, heading(T), BODY.torso);
  const ear = add(shoulder, heading(T), BODY.neck);
  const upper = { ear, shoulder, hip, ...hanging(shoulder) };
  return (o.front ?? 'left') === 'left' ? assemble(upper, front, rear) : assemble(upper, rear, front);
}

export interface PushupOptions {
  /** Elbow angle (shoulder-elbow-wrist). */
  elbow: number;
  /** Signed body line at the hip: 180 straight, < 180 sagging, > 180 piking. Default 180. */
  bodyLine?: number;
  /** Ear this far below the shoulder (frame heights); default: ear above the shoulder like a neutral head. */
  headDrop?: number;
}

/** Side-view prone body, head toward image-right, hands on the floor. Also used for the plank (any elbow). */
export function pushupPose(o: PushupOptions): Pose {
  const floorY = 0.78;
  const wrist = { x: 0.65, y: floorY };
  const elbow = add(wrist, { x: 0, y: -1 }, BODY.forearm);
  const shoulder = add(elbow, heading(180 - o.elbow), BODY.upperArm);
  const reach = BODY.torso + BODY.thigh + BODY.shin;
  const incline = Math.asin(clamp((floorY - shoulder.y) / reach, -0.5, 0.5));
  const dir = { x: -Math.cos(incline), y: Math.sin(incline) };
  const hip = add(shoulder, dir, BODY.torso);
  const legDir = rot(dir, 180 - (o.bodyLine ?? 180));
  const ankle = add(hip, legDir, BODY.thigh + BODY.shin);
  const knee = add(hip, legDir, BODY.thigh);
  const ear = add(shoulder, { x: -dir.x, y: -dir.y }, BODY.neck);
  if (o.headDrop !== undefined) ear.y = shoulder.y + o.headDrop;
  const l = leg(knee, ankle);
  return assemble({ ear, shoulder, elbow, wrist, hip }, l, l);
}

/** Plank: same prone body with forearms down; only the body line matters. */
export function plankPose(bodyLine = 180): Pose {
  return pushupPose({ elbow: 90, bodyLine });
}

/** Side-view glute bridge, head toward image-right. `hip` is the signed shoulder-hip-knee angle (180 straight). */
export function bridgePose(o: { hip: number }): Pose {
  const shoulder = { x: 0.8, y: 0.8 };
  const rho = clamp(((o.hip - 120) * 10) / 60, 0, 12);
  const u = { x: -Math.cos(rad(rho)), y: -Math.sin(rad(rho)) };
  const hip = add(shoulder, u, BODY.torso);
  const w = rot(u, 180 - o.hip);
  const knee = add(hip, w, BODY.thigh);
  const ankle = add(knee, rot(w, -90), BODY.shin);
  const ear = { x: shoulder.x + BODY.neck, y: shoulder.y - 0.02 };
  const elbow = { x: shoulder.x - 0.05, y: shoulder.y + 0.01 };
  const wrist = { x: shoulder.x - 0.15, y: shoulder.y + 0.01 };
  const l = leg(knee, ankle);
  return assemble({ ear, shoulder, hip, elbow, wrist }, l, l);
}

// ---- timelines ----

export type Step = { ramp: number; to: number } | { hold: number };
export interface TimedValue {
  tMs: number;
  value: number;
}

const smooth = (u: number) => u * u * (3 - 2 * u);

/** A value over time: starts at `start`, then ramps (smoothstep) or holds; sampled at `fps` (25 = exact 40 ms). */
export function profile(
  start: number,
  steps: Step[],
  opts: { fps?: number; startMs?: number } = {},
): TimedValue[] {
  const dt = 1000 / (opts.fps ?? 25);
  const t0 = opts.startMs ?? 0;
  const segs: { t0: number; t1: number; from: number; to: number }[] = [];
  let t = 0;
  let v = start;
  for (const s of steps) {
    const len = 'ramp' in s ? s.ramp : s.hold;
    const to = 'ramp' in s ? s.to : v;
    segs.push({ t0: t, t1: t + len, from: v, to });
    t += len;
    v = to;
  }
  const out: TimedValue[] = [];
  for (let k = 0; k * dt <= t + 1e-6; k++) {
    const tt = k * dt;
    const seg = segs.find((x) => tt <= x.t1 + 1e-6) ?? segs[segs.length - 1]!;
    const u = seg.t1 === seg.t0 ? 1 : clamp((tt - seg.t0) / (seg.t1 - seg.t0), 0, 1);
    out.push({ tMs: Math.round(t0 + tt), value: seg.from + (seg.to - seg.from) * smooth(u) });
  }
  return out;
}

export interface CycleOptions {
  /** Ramp time per direction, ms. Default 1200. */
  ramp?: number;
  /** Dwell at the top between reps, ms. Default 700. */
  top?: number;
  /** Dwell at the bottom, ms. Default 300. */
  bottom?: number;
}

/** Steps for `n` full reps top -> bottom -> top, starting after a 1 s settle at the top. */
export function repSteps(n: number, topValue: number, bottomValue: number, o: CycleOptions = {}): Step[] {
  const steps: Step[] = [{ hold: 1000 }];
  for (let i = 0; i < n; i++) {
    steps.push({ ramp: o.ramp ?? 1200, to: bottomValue }, { hold: o.bottom ?? 300 });
    steps.push({ ramp: o.ramp ?? 1200, to: topValue }, { hold: o.top ?? 700 });
  }
  return steps;
}

export interface Frame {
  tMs: number;
  pose: Pose | null;
  /** Counting must pause on this frame (tracking lost, second person). */
  paused?: boolean;
}

/** One frame per timeline sample, the pose built from the value. */
export function framesFrom(series: TimedValue[], make: (value: number, tMs: number) => Pose | null): Frame[] {
  return series.map((s) => ({ tMs: s.tMs, pose: make(s.value, s.tMs) }));
}

/** Shift a frame list so it starts `gapMs` after `prev` ends. */
export function after(prev: Frame[], next: Frame[], gapMs = 40): Frame[] {
  const base = (prev[prev.length - 1]?.tMs ?? 0) + gapMs - (next[0]?.tMs ?? 0);
  return next.map((f) => ({ ...f, tMs: f.tMs + base }));
}

/** Mark the frames with `fromMs <= tMs < toMs` as paused. */
export function pausedBetween(frames: readonly Frame[], fromMs: number, toMs: number): Frame[] {
  return frames.map((f) => (f.tMs >= fromMs && f.tMs < toMs ? { ...f, paused: true } : f));
}

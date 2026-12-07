// Joint and body angles in degrees, from unmirrored landmarks. Missing landmarks give null.
import { LM, visiblePoint, type Point, type Pose } from './pose';

const DEG = 180 / Math.PI;

/** Interior angle at `b` between rays b->a and b->c, in degrees (0..180). */
export function angleAt(a: Point, b: Point, c: Point): number {
  const v1x = a.x - b.x;
  const v1y = a.y - b.y;
  const v2x = c.x - b.x;
  const v2y = c.y - b.y;
  const n = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (n === 0) return 0;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / n));
  return Math.acos(cos) * DEG;
}

/**
 * Signed body angle at `b`, 0..360, relative to the facing side: 180 is a straight line, above 180 `b` bulges to the
 * up side of the line a-c (hips piking, back over-arching), below 180 it dips (hips sagging).
 * `a` must be the end on the facing side (shoulder: the head points to `facing`); `facing` +1 = image-right.
 */
export function signedAngleAt(a: Point, b: Point, c: Point, facing: 1 | -1): number {
  const interior = angleAt(a, b, c);
  const cross = (a.x - b.x) * (c.y - b.y) - (a.y - b.y) * (c.x - b.x);
  return cross * facing > 0 ? 360 - interior : interior;
}

export interface AngleOptions {
  /** Frame width / height. x is multiplied by it so angles are true on-screen angles. Default 1. */
  aspect?: number;
  /** Lower end of the body line: ankles (default) or knees (knees-down push-up, D-19). */
  bodyLineEnd?: 'ankle' | 'knee';
  /** Image side the head points to (+1 right, -1 left) for the signed angles. Default: from shoulders vs feet/knees. */
  facing?: 1 | -1;
}

export interface JointAngles {
  leftKnee: number | null;
  rightKnee: number | null;
  /** Shoulder-hip-knee. */
  leftHip: number | null;
  rightHip: number | null;
  leftElbow: number | null;
  rightElbow: number | null;
  /** Hip-shoulder-elbow: 0 arm along the torso, 180 arm overhead. */
  leftShoulder: number | null;
  rightShoulder: number | null;
  /** Angle between hip->shoulder (mid-points) and straight up: 0 upright, 90 horizontal. */
  torsoFromVertical: number | null;
  /**
   * Signed 0..360 angle at the hip between shoulder and ankle (or knee) mid-points, relative to the facing side:
   * 180 straight, > 180 piking, < 180 sagging.
   */
  bodyLine: number | null;
  /** Signed 0..360 shoulder-hip-knee at the hip (mid-points): 180 straight, > 180 over-arching, < 180 dropped. */
  shoulderHipKnee: number | null;
}

export function angles(pose: Pose, opts: AngleOptions = {}): JointAngles {
  const aspect = opts.aspect ?? 1;
  const pt = (i: number): Point | null => {
    const p = visiblePoint(pose, i);
    return p ? { x: p.x * aspect, y: p.y } : null;
  };
  const three = (a: number, b: number, c: number): number | null => {
    const pa = pt(a);
    const pb = pt(b);
    const pc = pt(c);
    return pa && pb && pc ? angleAt(pa, pb, pc) : null;
  };
  const mid = (l: number, r: number): Point | null => {
    const a = pt(l);
    const b = pt(r);
    if (a && b) return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    return a ?? b;
  };
  const shoulder = mid(LM.leftShoulder, LM.rightShoulder);
  const hip = mid(LM.leftHip, LM.rightHip);
  const end = opts.bodyLineEnd === 'knee' ? mid(LM.leftKnee, LM.rightKnee) : mid(LM.leftAnkle, LM.rightAnkle);

  const knee = mid(LM.leftKnee, LM.rightKnee);
  const headSide = (lower: Point | null): 1 | -1 =>
    opts.facing ?? (shoulder && lower && shoulder.x < lower.x ? -1 : 1);

  let torso: number | null = null;
  if (shoulder && hip) {
    const up = { x: hip.x, y: hip.y - 1 };
    torso = angleAt(shoulder, hip, up);
  }
  return {
    leftKnee: three(LM.leftHip, LM.leftKnee, LM.leftAnkle),
    rightKnee: three(LM.rightHip, LM.rightKnee, LM.rightAnkle),
    leftHip: three(LM.leftShoulder, LM.leftHip, LM.leftKnee),
    rightHip: three(LM.rightShoulder, LM.rightHip, LM.rightKnee),
    leftElbow: three(LM.leftShoulder, LM.leftElbow, LM.leftWrist),
    rightElbow: three(LM.rightShoulder, LM.rightElbow, LM.rightWrist),
    leftShoulder: three(LM.leftHip, LM.leftShoulder, LM.leftElbow),
    rightShoulder: three(LM.rightHip, LM.rightShoulder, LM.rightElbow),
    torsoFromVertical: torso,
    bodyLine: shoulder && hip && end ? signedAngleAt(shoulder, hip, end, headSide(end)) : null,
    shoulderHipKnee: shoulder && hip && knee ? signedAngleAt(shoulder, hip, knee, headSide(knee)) : null,
  };
}

// Per-frame measurements for an exercise: the primary (rep-driving) angle, the hold metric and every FR-6 rule metric,
// computed from one smoothed pose. Which joints and thresholds apply comes from the catalogue definition.
import type { ExerciseDefinition, RuleMetric } from '@shared/exercises';
import { angles, type JointAngles } from './angles';
import { LM, visiblePoint, type Point, type Pose, type Side } from './pose';

/** Alternating exercises: the rep belongs to the leg in front (EC-4). */
export const isAlternating = (def: ExerciseDefinition): boolean => def.alternating === true;
const HEEL_BASELINE_FRAMES = 10;
/** Velocity is measured over at least this long a window so one noisy frame is not a "jerk". */
const VELOCITY_WINDOW_MS = 100;
/** Front/rear legs closer than this (fraction of body height) in the facing direction are not told apart. */
const FRONT_LEG_MIN_GAP = 0.05;

export interface FrameMeasurement {
  /** The rep driver (null when its landmarks are missing, or the exercise is a hold). */
  primary: number | null;
  /** Active side for alternating exercises. */
  side?: Side;
  /** Body line for hold exercises. */
  holdValue: number | null;
  metrics: Partial<Record<RuleMetric, number | null>>;
}

export interface MetricOptions {
  /** Frame width / height. Default 1. */
  aspect?: number;
  /** Knees-down push-up (D-19): body line is shoulder-hip-knee. */
  kneesDown?: boolean;
}

const mean = (a: (number | null)[]): number | null => {
  const v = a.filter((x): x is number => x !== null);
  return v.length ? v.reduce((s, x) => s + x, 0) / v.length : null;
};

export class MetricExtractor {
  private readonly def: ExerciseDefinition;
  private readonly aspect: number;
  private readonly bodyLineEnd: 'ankle' | 'knee';
  private heelSum = 0;
  private heelN = 0;
  private lastHeight: number | null = null;
  private lastFront: Side | null = null;
  private history: { tMs: number; angle: number }[] = [];

  constructor(def: ExerciseDefinition, opts: MetricOptions = {}) {
    this.def = def;
    this.aspect = opts.aspect ?? 1;
    this.bodyLineEnd = opts.kneesDown && def.variants?.knees.bodyLineJoints[2] === 'knee' ? 'knee' : 'ankle';
  }

  /** Forget the velocity history (after a pause the old samples are stale). */
  resetHistory(): void {
    this.history = [];
  }

  extract(pose: Pose, tMs: number): FrameMeasurement {
    const a = angles(pose, { aspect: this.aspect, bodyLineEnd: this.bodyLineEnd });
    const pt = (i: number): Point | null => {
      const p = visiblePoint(pose, i);
      return p ? { x: p.x * this.aspect, y: p.y } : null;
    };
    const mid = (l: number, r: number): Point | null => {
      const x = pt(l);
      const y = pt(r);
      return x && y ? { x: (x.x + y.x) / 2, y: (x.y + y.y) / 2 } : (x ?? y);
    };
    const H = this.bodyHeight(mid, pt);

    let primary: number | null = null;
    let side: Side | undefined;
    const [j0, joint] = this.def.primaryAngle?.joints ?? [];
    let front: ReturnType<MetricExtractor['frontLeg']> | null = null;
    if (joint === 'knee') {
      if (isAlternating(this.def)) {
        front = this.frontLeg(a, pt, H);
        primary = front.angle;
        side = front.side ?? undefined;
      } else primary = mean([a.leftKnee, a.rightKnee]);
    } else if (joint === 'elbow') primary = mean([a.leftElbow, a.rightElbow]);
    else if (joint === 'hip') primary = j0 === 'shoulder' ? a.shoulderHipKnee : mean([a.leftHip, a.rightHip]);

    const metrics: FrameMeasurement['metrics'] = {
      torso_from_vertical: a.torsoFromVertical,
      body_line: a.bodyLine,
      shoulder_hip_knee_angle: a.shoulderHipKnee,
      heel_rise_pct_body_height: this.heelRise(pt, H),
      ear_below_shoulder_pct_body_height: this.earBelowShoulder(mid, H),
      front_knee_past_toe_pct_body_height: front && H ? this.kneePastToe(front, H) : null,
      // Hold exercises have no rep angle: the body line is what moves.
      primary_angle_velocity: this.velocity(this.def.mode === 'hold' ? a.bodyLine : primary, tMs),
    };
    return { primary, side, holdValue: a.bodyLine, metrics };
  }

  private velocity(angle: number | null, tMs: number): number | null {
    if (angle === null) return null;
    this.history.push({ tMs, angle });
    while (this.history.length > 1 && tMs - this.history[1]!.tMs >= 400) this.history.shift();
    for (let i = this.history.length - 2; i >= 0; i--) {
      const h = this.history[i]!;
      if (tMs - h.tMs >= VELOCITY_WINDOW_MS) return (Math.abs(angle - h.angle) / (tMs - h.tMs)) * 1000;
    }
    return null;
  }

  /** Path length ear -> shoulder -> hip -> knee -> ankle: it does not shrink when the person crouches or lies down. */
  private bodyHeight(
    mid: (l: number, r: number) => Point | null,
    pt: (i: number) => Point | null,
  ): number | null {
    const chain = [
      mid(LM.leftEar, LM.rightEar) ?? pt(LM.nose),
      mid(LM.leftShoulder, LM.rightShoulder),
      mid(LM.leftHip, LM.rightHip),
      mid(LM.leftKnee, LM.rightKnee),
      mid(LM.leftAnkle, LM.rightAnkle),
    ];
    let len = 0;
    for (let i = 1; i < chain.length; i++) {
      const p = chain[i - 1];
      const q = chain[i];
      if (!p || !q) {
        // A missing joint only breaks the chain where it matters; fall back to the last good value.
        return this.lastHeight;
      }
      len += Math.hypot(p.x - q.x, p.y - q.y);
    }
    this.lastHeight = len;
    return len;
  }

  /** Heel rise above its standing baseline (mean of the first frames), % of body height. */
  private heelRise(pt: (i: number) => Point | null, H: number | null): number | null {
    const ys = [pt(LM.leftHeel), pt(LM.rightHeel)].filter((p): p is Point => p !== null);
    if (!ys.length || !H) return null;
    const y = ys.reduce((s, p) => s + p.y, 0) / ys.length;
    if (this.heelN < HEEL_BASELINE_FRAMES) {
      this.heelSum += y;
      this.heelN++;
      return null;
    }
    return ((this.heelSum / this.heelN - y) / H) * 100;
  }

  private earBelowShoulder(mid: (l: number, r: number) => Point | null, H: number | null): number | null {
    const ear = mid(LM.leftEar, LM.rightEar);
    const sh = mid(LM.leftShoulder, LM.rightShoulder);
    return ear && sh && H ? ((ear.y - sh.y) / H) * 100 : null;
  }

  private legs(a: JointAngles, pt: (i: number) => Point | null) {
    const mk = (side: Side) => {
      const L = side === 'left';
      return {
        side,
        angle: L ? a.leftKnee : a.rightKnee,
        knee: pt(L ? LM.leftKnee : LM.rightKnee),
        ankle: pt(L ? LM.leftAnkle : LM.rightAnkle),
        heel: pt(L ? LM.leftHeel : LM.rightHeel),
        toe: pt(L ? LM.leftFootIndex : LM.rightFootIndex),
      };
    };
    return [mk('left'), mk('right')];
  }

  /** The leg in front: the ankle further toward the toes' direction; with no clear gap, the more bent knee. */
  private frontLeg(a: JointAngles, pt: (i: number) => Point | null, H: number | null) {
    const legs = this.legs(a, pt);
    const seen = legs.filter((l) => l.angle !== null);
    const facing =
      Math.sign(
        seen.reduce((s, l) => s + (l.toe && (l.heel ?? l.ankle) ? l.toe.x - (l.heel ?? l.ankle)!.x : 0), 0),
      ) || 1;
    if (seen.length === 0)
      return { angle: null, side: null as Side | null, facing, leg: null as (typeof legs)[number] | null };
    if (seen.length === 1)
      return { angle: seen[0]!.angle, side: seen[0]!.side as Side | null, facing, leg: seen[0]! };
    const [l, r] = legs as [(typeof legs)[number], (typeof legs)[number]];
    let pick: (typeof legs)[number];
    const gap = l.ankle && r.ankle ? (l.ankle.x - r.ankle.x) * facing : 0;
    if (H && Math.abs(gap) > FRONT_LEG_MIN_GAP * H) pick = gap > 0 ? l : r;
    else if (Math.abs(l.angle! - r.angle!) > 1e-6) pick = l.angle! < r.angle! ? l : r;
    else pick = legs.find((x) => x.side === this.lastFront) ?? l;
    this.lastFront = pick.side;
    return { angle: pick.angle, side: pick.side as Side | null, facing, leg: pick };
  }

  private kneePastToe(
    front: { facing: number; leg: { knee: Point | null; toe: Point | null } | null },
    H: number,
  ): number | null {
    const leg = front.leg;
    if (!leg?.knee || !leg.toe) return null;
    return (((leg.knee.x - leg.toe.x) * front.facing) / H) * 100;
  }
}

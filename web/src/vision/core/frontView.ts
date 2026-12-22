// What a second camera adds (CR-4): which side of the person a camera sees, and the form rules only a camera in front
// of them can judge (knees caving in, leaning to one side). Pure: poses and times in, rule results out.
import type { FormRule } from '@shared/exercises';
import { FormRuleEngine, type RuleResult } from './formRules';
import { LM, visiblePoint, type Point, type Pose } from './pose';
import type { RepPhase } from './repCounter';
import { FRONT_MIN_RATIO, SIDE_MAX_RATIO } from './setupCheck';

/** `angled`: between a side and a front view, good for neither. */
export type BodyView = 'side' | 'front' | 'back' | 'angled';

interface Torso {
  shoulders: [Point, Point];
  mid: Point;
  hip: Point;
  length: number;
}

function torsoOf(pose: Pose, aspect: number): Torso | null {
  const pt = (i: number): Point | null => {
    const p = visiblePoint(pose, i);
    return p && { x: p.x * aspect, y: p.y };
  };
  const [ls, rs, lh, rh] = [
    pt(LM.leftShoulder),
    pt(LM.rightShoulder),
    pt(LM.leftHip),
    pt(LM.rightHip),
  ] as const;
  if (!ls || !rs || !lh || !rh) return null;
  const mid = { x: (ls.x + rs.x) / 2, y: (ls.y + rs.y) / 2 };
  const hip = { x: (lh.x + rh.x) / 2, y: (lh.y + rh.y) / 2 };
  const length = Math.hypot(mid.x - hip.x, mid.y - hip.y);
  return length > 0 ? { shoulders: [ls, rs], mid, hip, length } : null;
}

/** Which way the person is turned, by the FR-12 shoulder ratio; null when the torso is not visible enough to say. */
export function bodyView(pose: Pose | null, aspect: number): BodyView | null {
  if (!pose) return null;
  const t = torsoOf(pose, aspect);
  if (!t) {
    // One full shoulder-hip side alone means the other is hidden behind it (same reading as the setup check).
    const near = (s: number, h: number) => visiblePoint(pose, s) && visiblePoint(pose, h);
    return near(LM.leftShoulder, LM.leftHip) || near(LM.rightShoulder, LM.rightHip) ? 'side' : null;
  }
  const [ls, rs] = t.shoulders;
  const ratio = Math.abs(ls.x - rs.x) / t.length;
  if (ratio < SIDE_MAX_RATIO) return 'side';
  if (ratio <= FRONT_MIN_RATIO) return 'angled';
  // Facing the camera, a person's left is on the picture's right (landmarks are never mirrored).
  return ls.x > rs.x ? 'front' : 'back';
}

/** Feet closer together than this (fraction of the torso) make the knee/ankle ratio meaningless. */
const MIN_ANKLE_GAP = 0.25;
/** Standing frames kept for the baseline, and how many are needed before leaning is judged. */
const BASELINE_FRAMES = 60;
const BASELINE_MIN = 5;

const median = (v: number[]) => [...v].sort((a, b) => a - b)[Math.floor(v.length / 2)]!;

/**
 * Runs an exercise's front-view rules on one camera. Leaning is measured against how the person stood during
 * calibration, so a phone propped up slightly crooked does not read as a lean. A camera that was not there for
 * calibration does not judge leaning until the next set; the knees need no baseline.
 */
export class FrontViewRules {
  private readonly engine: FormRuleEngine;
  private standing: { tilt: number; torso: number }[] = [];

  constructor(
    readonly rules: readonly FormRule[],
    private readonly aspect: number,
  ) {
    this.engine = new FormRuleEngine(rules);
  }

  /** At least one of the rules can be judged now. */
  get ready(): boolean {
    return this.hasBaseline || this.rules.some((r) => r.metric !== 'side_lean');
  }

  private get hasBaseline(): boolean {
    return this.standing.length >= BASELINE_MIN;
  }

  /** A frame of the person standing still before the set. */
  calibrate(pose: Pose): void {
    const t = torsoOf(pose, this.aspect);
    if (!t || bodyView(pose, this.aspect) !== 'front') return;
    this.standing.push({ tilt: tiltOf(t), torso: t.length });
    if (this.standing.length > BASELINE_FRAMES) this.standing.shift();
  }

  update(tMs: number, pose: Pose | null, phase: RepPhase): RuleResult {
    return this.engine.update({ tMs, phase, holding: false, metrics: pose ? this.metrics(pose) : {} });
  }

  private metrics(pose: Pose) {
    if (bodyView(pose, this.aspect) !== 'front') return {};
    const t = torsoOf(pose, this.aspect)!;
    const torso = this.hasBaseline ? median(this.standing.map((s) => s.torso)) : t.length;
    const gap = (l: number, r: number) => {
      const a = visiblePoint(pose, l);
      const b = visiblePoint(pose, r);
      // Signed: knees that cross over count as less than nothing.
      return a && b ? (a.x - b.x) * this.aspect : null;
    };
    const knees = gap(LM.leftKnee, LM.rightKnee);
    const ankles = gap(LM.leftAnkle, LM.rightAnkle);
    return {
      side_lean: this.hasBaseline ? Math.abs(tiltOf(t) - median(this.standing.map((s) => s.tilt))) : null,
      knee_ankle_width_ratio:
        knees !== null && ankles !== null && ankles >= MIN_ANKLE_GAP * torso ? knees / ankles : null,
    };
  }
}

/** Degrees the torso tips toward the picture's right (negative: left). */
const tiltOf = (t: Torso) => (Math.atan2(t.mid.x - t.hip.x, t.hip.y - t.mid.y) * 180) / Math.PI;

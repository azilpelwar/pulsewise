// Calibration (SPEC FR-14): 2 s of stillness measures the user's segment lengths and standing hip centre.
import { LM, completeSides, visiblePoint, type Point, type Pose, type Side } from './pose';

export interface SegmentLengths {
  upperArm: number;
  forearm: number;
  torso: number;
  thigh: number;
  shin: number;
}

export interface Calibration {
  /** In height-normalised units: x is multiplied by `aspect`, so 1.0 is one frame height. */
  segments: SegmentLengths;
  /** Standing hip centre in plain normalised image coordinates (0..1). */
  hipCenter: Point;
}

export interface CalibrationOptions {
  /** Required stillness, ms. Default 2000 (SPEC FR-14). */
  stillMs?: number;
  /** Max movement of any landmark from the window start, in height-normalised units. Default 0.02 (assumption). */
  tolerance?: number;
  /** Frame width / height. Default 1. */
  aspect?: number;
}

export interface CalibrationStatus {
  /** waiting: required landmarks not visible; holding: still, timer running; done: result ready. */
  state: 'waiting' | 'holding' | 'done';
  heldMs: number;
  result: Calibration | null;
}

/** Joints calibration measures; one full side of them must be visible (side view: the far side usually is not). */
const JOINTS = ['shoulder', 'elbow', 'wrist', 'hip', 'knee', 'ankle'] as const;
const SIDE_LM = {
  left: [LM.leftShoulder, LM.leftElbow, LM.leftWrist, LM.leftHip, LM.leftKnee, LM.leftAnkle],
  right: [LM.rightShoulder, LM.rightElbow, LM.rightWrist, LM.rightHip, LM.rightKnee, LM.rightAnkle],
} as const;

type Sample = { segments: SegmentLengths; hip: Point };

export class Calibrator {
  private readonly stillMs: number;
  private readonly tolerance: number;
  private readonly aspect: number;
  private startT: number | null = null;
  private ref: Map<number, Point> | null = null;
  private samples: Sample[] = [];
  private result: Calibration | null = null;

  constructor(opts: CalibrationOptions = {}) {
    this.stillMs = opts.stillMs ?? 2000;
    this.tolerance = opts.tolerance ?? 0.02;
    this.aspect = opts.aspect ?? 1;
  }

  update(tMs: number, pose: Pose | null): CalibrationStatus {
    if (this.result) return { state: 'done', heldMs: this.stillMs, result: this.result };
    const pts = pose ? this.points(pose) : null;
    if (!pts) {
      this.restart();
      return { state: 'waiting', heldMs: 0, result: null };
    }
    if (this.ref && this.startT !== null && this.moved(pts)) this.restart();
    if (this.startT === null) {
      this.startT = tMs;
      this.ref = pts;
    }
    this.samples.push(this.measure(pts));
    const heldMs = tMs - this.startT;
    if (heldMs >= this.stillMs) {
      this.result = this.average();
      return { state: 'done', heldMs, result: this.result };
    }
    return { state: 'holding', heldMs, result: null };
  }

  reset(): void {
    this.restart();
    this.result = null;
  }

  private restart() {
    this.startT = null;
    this.ref = null;
    this.samples = [];
  }

  /** Points of every fully visible side (both sides when both are visible), or null when none is. */
  private points(pose: Pose): Map<number, Point> | null {
    const sides = completeSides(pose, JOINTS);
    if (sides.length === 0) return null;
    const m = new Map<number, Point>();
    for (const side of sides) {
      for (const i of SIDE_LM[side]) {
        const p = visiblePoint(pose, i)!;
        m.set(i, { x: p.x * this.aspect, y: p.y });
      }
    }
    return m;
  }

  private moved(pts: Map<number, Point>): boolean {
    // A side dropping out or coming back changes what is measured: start over.
    if (pts.size !== this.ref!.size) return true;
    for (const [i, p] of pts) {
      const r = this.ref!.get(i)!;
      if (Math.hypot(p.x - r.x, p.y - r.y) > this.tolerance) return true;
    }
    return false;
  }

  private measure(p: Map<number, Point>): Sample {
    const g = (i: number) => p.get(i)!;
    const d = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
    const mid = (a: Point, b: Point): Point => ({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
    const sides = (['left', 'right'] as const).filter((s) => p.has(SIDE_LM[s][0]));
    const [sh, , , hp, kn, an] = [0, 1, 2, 3, 4, 5] as const;
    const each = (f: (s: Side) => number) => sides.reduce((a, s) => a + f(s), 0) / sides.length;
    const lm = (s: Side, k: number) => g(SIDE_LM[s][k]!);
    const shoulder = sides.length === 2 ? mid(lm('left', sh), lm('right', sh)) : lm(sides[0]!, sh);
    const hip = sides.length === 2 ? mid(lm('left', hp), lm('right', hp)) : lm(sides[0]!, hp);
    return {
      segments: {
        upperArm: each((s) => d(lm(s, 0), lm(s, 1))),
        forearm: each((s) => d(lm(s, 1), lm(s, 2))),
        torso: d(shoulder, hip),
        thigh: each((s) => d(lm(s, hp), lm(s, kn))),
        shin: each((s) => d(lm(s, kn), lm(s, an))),
      },
      hip: { x: hip.x / this.aspect, y: hip.y },
    };
  }

  private average(): Calibration {
    const n = this.samples.length;
    const sum = (f: (s: Sample) => number) => this.samples.reduce((a, s) => a + f(s), 0) / n;
    return {
      segments: {
        upperArm: sum((s) => s.segments.upperArm),
        forearm: sum((s) => s.segments.forearm),
        torso: sum((s) => s.segments.torso),
        thigh: sum((s) => s.segments.thigh),
        shin: sum((s) => s.segments.shin),
      },
      hipCenter: { x: sum((s) => s.hip.x), y: sum((s) => s.hip.y) },
    };
  }
}

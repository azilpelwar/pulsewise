// Pre-set setup check (SPEC FR-12): five items, pass after all hold for 1.5 continuous seconds.
import { LM, visiblePoint, missingRequired, toLandmarkIndices, type LandmarkRef, type Pose } from './pose';

export type SetupItemId = 'one-person' | 'landmarks' | 'distance' | 'orientation' | 'lighting';

export interface SetupItem {
  id: SetupItemId;
  ok: boolean;
  /** What to tell the user while the item fails; null when ok. */
  cue: string | null;
}

export interface SetupStatus {
  /** Always 5 items, in SPEC order. */
  items: SetupItem[];
  allOk: boolean;
  /** Continuous time all items have held, ms (0 when any fails). */
  holdMs: number;
  /** True once holdMs >= holdMs option (1500). */
  passed: boolean;
}

export interface SetupOptions {
  /**
   * Landmarks this exercise needs, as catalogue names or MediaPipe indices. Left/right entries name joints: the item
   * passes when at least one full side is visible (far-side limbs are usually occluded in a side view).
   */
  requiredLandmarks: readonly LandmarkRef[];
  /** Required view from the exercise definition. */
  orientation: 'side' | 'front';
  /** Minimum average brightness, 0..1. Default 0.2 (assumption). */
  minBrightness?: number;
  /** Frame width / height for orientation maths. Default 1. */
  aspect?: number;
  /** Continuous hold needed, ms. Default 1500 (SPEC FR-12). */
  holdMs?: number;
}

export interface SetupFrame {
  tMs: number;
  /** Every pose candidate the model returned this frame (primary first). */
  poses: readonly Pose[];
  /** Average frame brightness 0..1 (see averageBrightness); null/undefined = not measured, item passes. */
  brightness?: number | null;
}

export const CUES = {
  tooMany: 'Ask others to step out of frame',
  nobody: 'Step into view of the camera',
  missing: 'Make sure your whole body is in view',
  closer: 'Step closer',
  back: 'Step back',
  turnSide: 'Turn sideways to the camera',
  turnFront: 'Face the camera',
  dark: "It's too dark",
} as const;

// SPEC FR-12 thresholds.
const HEIGHT_MIN = 0.5;
const HEIGHT_MAX = 0.9;
export const SIDE_MAX_RATIO = 0.35;
export const FRONT_MIN_RATIO = 0.6;
export const DEFAULT_MIN_BRIGHTNESS = 0.2;
export const SETUP_HOLD_MS = 1500;

/** Average luma 0..1 of RGBA pixel data (e.g. ImageData.data of a downscaled frame). Pure, no DOM. */
export function averageBrightness(rgba: ArrayLike<number>): number {
  const n = Math.floor(rgba.length / 4);
  if (n === 0) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    sum += 0.2126 * rgba[i * 4]! + 0.7152 * rgba[i * 4 + 1]! + 0.0722 * rgba[i * 4 + 2]!;
  }
  return sum / n / 255;
}

const item = (id: SetupItemId, ok: boolean, cue: string): SetupItem => ({ id, ok, cue: ok ? null : cue });

export class SetupChecker {
  private readonly o: Required<Omit<SetupOptions, 'requiredLandmarks' | 'orientation'>> &
    Pick<SetupOptions, 'orientation'>;
  private readonly required: number[];
  private okSince: number | null = null;

  constructor(opts: SetupOptions) {
    this.required = toLandmarkIndices(opts.requiredLandmarks);
    this.o = {
      minBrightness: DEFAULT_MIN_BRIGHTNESS,
      aspect: 1,
      holdMs: SETUP_HOLD_MS,
      ...opts,
    };
  }

  update(frame: SetupFrame): SetupStatus {
    const pose = frame.poses[0];
    const items: SetupItem[] = [
      this.checkPeople(frame.poses.length),
      item('landmarks', !!pose && missingRequired(pose, this.required).length === 0, CUES.missing),
      this.checkDistance(pose),
      this.checkOrientation(pose),
      item('lighting', frame.brightness == null || frame.brightness >= this.o.minBrightness, CUES.dark),
    ];
    const allOk = items.every((i) => i.ok);
    if (!allOk) this.okSince = null;
    else this.okSince ??= frame.tMs;
    const holdMs = this.okSince === null ? 0 : frame.tMs - this.okSince;
    return { items, allOk, holdMs, passed: allOk && holdMs >= this.o.holdMs };
  }

  reset(): void {
    this.okSince = null;
  }

  private checkPeople(count: number): SetupItem {
    if (count === 0) return item('one-person', false, CUES.nobody);
    return item('one-person', count === 1, CUES.tooMany);
  }

  // Body size = the larger of the vertical extent (fraction of frame height) and the horizontal extent (fraction of
  // frame width) of all visible landmarks, so a horizontal exercise (plank, bridge) must fill 50–90% of the width
  // (D-28). Not scaled by aspect: on a 16:9 screen a plank filling 70% of the width is well framed.
  private checkDistance(pose: Pose | undefined): SetupItem {
    const seen = (pose ?? []).filter((l) => l.visibility >= 0.5);
    if (seen.length < 2) return item('distance', false, CUES.back);
    const ys = seen.map((l) => l.y);
    const xs = seen.map((l) => l.x);
    const h = Math.max(Math.max(...ys) - Math.min(...ys), Math.max(...xs) - Math.min(...xs));
    if (h < HEIGHT_MIN - 1e-9) return item('distance', false, CUES.closer);
    if (h > HEIGHT_MAX + 1e-9) return item('distance', false, CUES.back);
    return item('distance', true, '');
  }

  // Side: horizontal shoulder distance / torso length < 35%. Front: > 60%.
  private checkOrientation(pose: Pose | undefined): SetupItem {
    const cue = this.o.orientation === 'side' ? CUES.turnSide : CUES.turnFront;
    if (!pose) return item('orientation', false, cue);
    const ls = visiblePoint(pose, LM.leftShoulder);
    const rs = visiblePoint(pose, LM.rightShoulder);
    const lh = visiblePoint(pose, LM.leftHip);
    const rh = visiblePoint(pose, LM.rightHip);
    // Side view with the far side occluded: one full shoulder-hip side is itself proof of a side-on pose.
    if (this.o.orientation === 'side' && !(ls && rs && lh && rh)) {
      const near = ls && lh ? { s: ls, h: lh } : rs && rh ? { s: rs, h: rh } : null;
      const len = near ? Math.hypot((near.s.x - near.h.x) * this.o.aspect, near.s.y - near.h.y) : 0;
      return item('orientation', len > 0, cue);
    }
    if (!ls || !rs || !lh || !rh) return item('orientation', false, cue);
    const a = this.o.aspect;
    const shoulderDx = Math.abs(ls.x - rs.x) * a;
    const mid = (p: { x: number; y: number }, q: { x: number; y: number }) => ({
      x: ((p.x + q.x) / 2) * a,
      y: (p.y + q.y) / 2,
    });
    const s = mid(ls, rs);
    const h = mid(lh, rh);
    const torso = Math.hypot(s.x - h.x, s.y - h.y);
    if (torso === 0) return item('orientation', false, cue);
    const ratio = shoulderDx / torso;
    const ok = this.o.orientation === 'side' ? ratio < SIDE_MAX_RATIO : ratio > FRONT_MIN_RATIO;
    return item('orientation', ok, cue);
  }
}

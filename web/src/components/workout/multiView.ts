// CR-4: one set seen by up to three cameras (this computer's and two phones). It decides which camera leads (its poses
// drive the setup check, the rep count and the side-view rules), takes over when the lead loses the person, and runs
// the front-view rules on a camera that faces them. No React and no DOM; time is the host's clock.
import { getExercise, type ExerciseDefinition } from '@shared/exercises';
import type { PhoneSlot } from '@shared/camera-link';
import {
  FrontViewRules,
  SetupChecker,
  bodyView,
  type BodyView,
  type Pose,
  type SetupStatus,
} from '@/vision/core';
import { failingJoints } from './failingJoints';
import type { FrameInput, FrameResult, SetEngine } from './setEngine';

export type ViewId = 'main' | PhoneSlot;

export interface ViewFrame extends FrameInput {
  /** Frame width / height. */
  aspect: number;
}

export interface ViewState {
  id: ViewId;
  /** Which side of the person it sees; null when nobody is in view. */
  view: BodyView | null;
  /** Its poses drive the count. */
  lead: boolean;
  /** Its poses are used for the front-view rules. */
  front: boolean;
}

/** A camera without a frame for this long has nothing to say (a phone sends about 20 a second). */
export const STALE_MS = 700;
/**
 * The lead silent this long counts as nobody seen. Longer than STALE_MS: after a short stall its frames still arrive, in
 * order and with their own times, and the reps in them can be counted.
 */
const SILENT_MS = 1200;
/** While counting: the lead must lose the person this long, before the 1 s tracking pause (FR-13)... */
const LEAD_LOST_MS = 400;
/** ...and the other camera must have had a clear side view this long. */
const TAKEOVER_READY_MS = 300;
/** Before counting: how long another camera must have the better picture before the setup check moves to it. */
const SETUP_BETTER_MS = 500;
/** A view must be seen this long before the screen says so (labels do not flicker). */
const VIEW_SETTLE_MS = 400;

const NO_DRAW: FrameResult = { ghost: null, failing: [] };
const NO_RULES = { fired: [], active: [] };

interface View {
  aspect: number;
  lastT: number;
  rawView: BodyView | null;
  rawViewSince: number;
  shownView: BodyView | null;
  checker: SetupChecker | null;
  setup: SetupStatus | null;
  /** Since when this camera has a usable side view of one person, or null. */
  goodSince: number | null;
  /** Since when it has not. */
  badSince: number | null;
  rules: FrontViewRules | null;
}

/** How good a camera's picture is for counting. Orientation weighs most: where a camera stands is a choice. */
const score = (s: SetupStatus | null) =>
  s ? s.items.reduce((n, i) => n + (i.ok ? (i.id === 'orientation' ? 2 : 1) : 0), 0) : 0;

export class MultiView {
  private readonly views = new Map<ViewId, View>();
  private engine: SetEngine | null = null;
  private def: ExerciseDefinition | null = null;
  private kneesDown = false;
  private leadId: ViewId = 'main';
  private frontId: ViewId | null = null;
  private frontReported = false;
  private better: { id: ViewId; since: number } | null = null;
  private engineT = 0;

  /** Every camera heard from lately, main first. Read a few times a second by the screen. */
  states(nowMs: number): ViewState[] {
    return ([...this.views] as [ViewId, View][])
      .filter(([, v]) => nowMs - v.lastT <= STALE_MS)
      .map(([id, v]) => ({
        id,
        view: v.shownView,
        lead: this.engine !== null && id === this.leadId,
        front: this.engine !== null && id === this.frontId,
      }))
      .sort((a, b) => order(a.id) - order(b.id));
  }

  get lead(): ViewId {
    return this.leadId;
  }

  /** A set starts (`engine.begin()` was called) or, with null, none is running. */
  use(engine: SetEngine | null, set?: { exerciseId: ExerciseDefinition['id']; kneesDown: boolean }): void {
    this.engine = engine;
    this.def = (set && getExercise(set.exerciseId)) ?? null;
    this.kneesDown = set?.kneesDown ?? false;
    this.frontId = null;
    this.frontReported = false;
    this.better = null;
    this.engineT = 0;
    for (const v of this.views.values()) {
      v.checker = null;
      v.setup = null;
      v.rules = null;
      v.goodSince = null;
      v.badSince = null;
    }
    // The camera that led the last set is the likely one now: start with it if it is still there.
    const last = this.views.get(this.leadId);
    if (!last) this.leadId = 'main';
    else if (this.leadId !== 'main') engine?.switchView(last.aspect);
  }

  /** A phone left: forget it. */
  drop(id: PhoneSlot): void {
    this.views.delete(id);
  }

  /** One processed frame of any camera. Returns what to draw on that camera's picture. */
  frame(id: ViewId, f: ViewFrame): FrameResult {
    const v = this.see(id, f);
    const { engine, def } = this;
    if (!engine || !def) return NO_DRAW;
    const phase = engine.snapshot.phase;
    if (phase === 'idle' || phase === 'ended') return NO_DRAW;

    if (phase === 'counting') this.takeOver(f.tMs);
    else this.pickLead(f.tMs, phase === 'calibrating');

    if (id === this.leadId) {
      // Also here, so a front camera that is gone does not leave its last warning on.
      if (phase === 'counting') this.pickFront(f.tMs);
      return this.feed(f);
    }

    // The lead went silent (a phone's network or battery): the engine still has to notice that nobody is seen.
    if (this.stale(this.leadId, f.tMs, SILENT_MS)) this.feed({ tMs: f.tMs, pose: null, poses: [] });
    if (def.frontRules && f.pose) {
      v.rules ??= new FrontViewRules(def.frontRules, v.aspect);
      if (engine.snapshot.phase === 'calibrating') v.rules.calibrate(f.pose);
    }
    if (engine.snapshot.phase !== 'counting') return NO_DRAW;
    this.pickFront(f.tMs);
    if (id === this.frontId && v.rules) {
      const result = v.rules.update(f.tMs, f.pose, engine.repPhase);
      if (result.active.length || result.fired.length || this.frontReported) {
        engine.reportView(this.engineT, result, v.rules.rules);
        this.frontReported = result.active.length > 0;
      }
    }
    return { ghost: null, failing: failingJoints(f.pose, engine.snapshot.failing) };
  }

  /**
   * Gives the engine a frame of the lead. Only these move its clock. A frame older than the clock (a burst after a
   * network stall, or a new lead that is a little behind) is dropped: squeezing it into "now" would read as a sudden,
   * jerky movement.
   */
  private feed(f: FrameInput): FrameResult {
    if (f.tMs <= this.engineT) return NO_DRAW;
    this.engineT = f.tMs;
    return this.engine!.frame(f);
  }

  private see(id: ViewId, f: ViewFrame): View {
    let v = this.views.get(id);
    if (!v) {
      v = {
        aspect: f.aspect,
        lastT: f.tMs,
        rawView: null,
        rawViewSince: f.tMs,
        shownView: null,
        checker: null,
        setup: null,
        goodSince: null,
        badSince: null,
        rules: null,
      };
      this.views.set(id, v);
    }
    // Back after a gap: what it saw before the gap proves nothing now.
    if (f.tMs - v.lastT > STALE_MS) v.goodSince = v.badSince = null;
    v.lastT = f.tMs;
    if (Math.abs(f.aspect - v.aspect) > 0.01) {
      // A phone was turned: its picture is a new one.
      v.aspect = f.aspect;
      v.checker = null;
      v.rules = null;
      if (id === this.leadId) this.engine?.switchView(f.aspect);
    }
    const view = bodyView(f.pose, f.aspect);
    if (view !== v.rawView) {
      v.rawView = view;
      v.rawViewSince = f.tMs;
    }
    if (f.tMs - v.rawViewSince >= VIEW_SETTLE_MS) v.shownView = view;

    if (this.def) {
      v.checker ??= new SetupChecker({
        requiredLandmarks:
          (this.kneesDown && this.def.variants?.knees.requiredLandmarks) || this.def.requiredLandmarks,
        orientation: this.def.view,
        aspect: v.aspect,
      });
      const poses = f.poses ?? (f.pose ? [f.pose] : ([] as Pose[]));
      v.setup = v.checker.update({ tMs: f.tMs, poses, brightness: f.brightness });
      const ok = (item: string) => v.setup!.items.find((i) => i.id === item)!.ok;
      if (ok('one-person') && ok('landmarks') && ok('orientation')) {
        v.goodSince ??= f.tMs;
        v.badSince = null;
      } else {
        v.goodSince = null;
        // A turned or second person is the lead's own pause to make (EC-1); only losing the body hands over.
        v.badSince = ok('landmarks') ? null : (v.badSince ?? f.tMs);
      }
    }
    return v;
  }

  private stale(id: ViewId, tMs: number, limit = STALE_MS): boolean {
    const v = this.views.get(id);
    return !v || tMs - v.lastT > limit;
  }

  private others(tMs: number): [ViewId, View][] {
    return [...this.views]
      .filter(([id]) => id !== this.leadId && !this.stale(id, tMs))
      .sort(([a], [b]) => order(a) - order(b));
  }

  private makeLead(id: ViewId) {
    this.leadId = id;
    this.better = null;
    if (this.frontId === id) this.frontId = null;
    this.engine!.switchView(this.views.get(id)!.aspect);
  }

  /** Setup: the camera with the best side view leads. A calibration under way is only given up for a lost lead. */
  private pickLead(tMs: number, calibrating: boolean) {
    const gone = this.stale(this.leadId, tMs);
    if (calibrating && !gone) return;
    const mine = gone ? -1 : score(this.views.get(this.leadId)!.setup);
    let best: ViewId | null = null;
    let top = mine;
    for (const [id, v] of this.others(tMs)) {
      const s = score(v.setup);
      if (s > top) {
        top = s;
        best = id;
      }
    }
    if (best === null) {
      this.better = null;
      return;
    }
    if (this.better?.id !== best) this.better = { id: best, since: tMs };
    if (gone || tMs - this.better.since >= SETUP_BETTER_MS) this.makeLead(best);
  }

  /** Counting: the lead lost the person and another camera has a clear side view of them. */
  private takeOver(tMs: number) {
    const lead = this.views.get(this.leadId);
    const lost =
      this.stale(this.leadId, tMs) || (lead?.badSince != null && tMs - lead.badSince >= LEAD_LOST_MS);
    if (!lost) return;
    const next = this.others(tMs).find(
      ([, v]) => v.goodSince !== null && tMs - v.goodSince >= TAKEOVER_READY_MS,
    );
    if (next) this.makeLead(next[0]);
  }

  /** One camera at a time judges the front view: the first that faces the person and can judge, until it no longer does. */
  private pickFront(tMs: number) {
    const facing = this.others(tMs).filter(([, v]) => v.shownView === 'front' && v.rules?.ready);
    if (this.frontId !== null && facing.some(([id]) => id === this.frontId)) return;
    const next = facing[0]?.[0] ?? null;
    if (next === this.frontId) return;
    this.frontId = next;
    if (this.frontReported) {
      this.engine!.reportView(this.engineT, NO_RULES, []);
      this.frontReported = false;
    }
  }
}

const order = (id: ViewId) => (id === 'main' ? 0 : id);

// One set, start to finish, without React: setup check -> calibration -> counting -> ended. It owns the vision core's
// pieces (pose smoothing, SetupChecker, Calibrator, TrackingMonitor, SetSession) and runs inside the frame loop, so
// it never touches React state. The screen reads `snapshot` a few times per second; the object only changes (and
// `version` only goes up) when something the screen shows changes, never once per frame.
import { getExercise, type ExerciseDefinition, type ExerciseId, type Keyframe } from '@shared/exercises';
import {
  Calibrator,
  LM,
  PoseSmoother,
  SetSession,
  SetupChecker,
  TrackingMonitor,
  buildGhost,
  toLandmarkIndices,
  type Calibration,
  type Ghost,
  type Pose,
  type SessionEvent,
  type SessionUpdate,
  type SetEndReason,
  type SetSummary,
  type SetupStatus,
  type SpokenCue,
} from '@/vision/core';
import { failingJoints, type ActiveRule, type FailingJoint } from './failingJoints';

export type EnginePhase = 'idle' | 'setup' | 'calibrating' | 'counting' | 'ended';
export type PauseReason = 'manual' | 'tracking-lost' | 'multiple-people' | 'stop-rule';

export interface EngineOptions {
  exerciseId: ExerciseId;
  /** Knees-down push-up (D-19). */
  kneesDown?: boolean;
  targetReps?: number;
  /** Hold exercises: the set ends at this many seconds. */
  targetSeconds?: number;
  /** Frame width / height. */
  aspect: number;
  repVoice: boolean;
  /** Called from inside the frame loop for every cue the policy lets through (the screen speaks it). */
  speak: (cue: SpokenCue) => void;
}

export interface EngineSnapshot {
  version: number;
  phase: EnginePhase;
  /** `paused`: manual pause, tracking lost, a second person, or a stop rule (see pauseReason). */
  status: 'running' | 'paused';
  pauseReason: PauseReason | null;
  /** The cue of the stop rule that paused the set. */
  stopCue: string | null;
  /** Last frame's setup check, until counting starts. */
  setup: SetupStatus | null;
  /** How long the person has held still for calibration, ms. */
  calibrationMs: number;
  reps: number;
  partialReps: number;
  sides: { left: number; right: number } | null;
  holdMs: number;
  holdState: string | null;
  autoEndPending: boolean;
  /** Counts the auto-end prompts of this set, so a dismissed prompt stays dismissed until the next one. */
  autoEndId: number;
  endReason: SetEndReason | null;
  summary: SetSummary | null;
  /** The last spoken cue, as text (mirrored in an aria-live region). */
  cue: string | null;
  /** Rules in force right now. */
  failing: ActiveRule[];
}

export interface FrameInput {
  tMs: number;
  /** Raw, unmirrored landmarks; null when nobody is in view. */
  pose: Pose | null;
  /** Every pose in view, primary first (EC-1). Defaults to just `pose`. */
  poses?: Pose[];
  /** Average frame brightness 0..1, when measured. */
  brightness?: number | null;
}

export interface FrameResult {
  /** The target pose to draw (FR-15, FR-16), only while counting. */
  ghost: Ghost | null;
  /** Joints of failing rules, with their labels. */
  failing: FailingJoint[];
}

const NO_DRAW: FrameResult = { ghost: null, failing: [] };
const GHOST_EASE_MS = 150;
/** Out of the picture this long: the smoothing filters forget the person. */
const FORGET_MS = 500;

const INITIAL: EngineSnapshot = {
  version: 0,
  phase: 'idle',
  status: 'running',
  pauseReason: null,
  stopCue: null,
  setup: null,
  calibrationMs: 0,
  reps: 0,
  partialReps: 0,
  sides: null,
  holdMs: 0,
  holdState: null,
  autoEndPending: false,
  autoEndId: 0,
  endReason: null,
  summary: null,
  cue: null,
  failing: [],
};

const KF_KEYS = ['torsoLean', 'hip', 'knee', 'shoulder', 'elbow'] as const;

function lerpKeyframe(from: Keyframe, to: Keyframe, k: number): Keyframe {
  const out: Keyframe = {};
  for (const key of KF_KEYS) {
    const a = from[key];
    const b = to[key];
    if (a === undefined && b === undefined) continue;
    out[key] = (a ?? b!) + ((b ?? a!) - (a ?? b!)) * k;
  }
  return out;
}

/** Mean of the visible points of a joint (both sides when both are seen). */
function jointPoint(pose: Pose, left: number, right: number): { x: number; y: number } | null {
  const pts = [pose[left], pose[right]].filter((l) => l && l.visibility >= 0.5) as { x: number; y: number }[];
  if (pts.length === 0) return null;
  return {
    x: pts.reduce((s, p) => s + p.x, 0) / pts.length,
    y: pts.reduce((s, p) => s + p.y, 0) / pts.length,
  };
}

const ANCHOR_LM = {
  hip: [LM.leftHip, LM.rightHip],
  wrist: [LM.leftWrist, LM.rightWrist],
  ankle: [LM.leftAnkle, LM.rightAnkle],
} as const;

/** Which way the person faces: toes for upright exercises, head for horizontal ones (+1 = image right). */
function facingOf(pose: Pose, horizontal: boolean): 1 | -1 {
  const dx = (a: number, b: number) => {
    const p = pose[a];
    const q = pose[b];
    return p && q && p.visibility >= 0.5 && q.visibility >= 0.5 ? p.x - q.x : null;
  };
  const toe = dx(LM.leftFootIndex, LM.leftHeel) ?? dx(LM.rightFootIndex, LM.rightHeel);
  const head = dx(LM.leftShoulder, LM.leftHip) ?? dx(LM.rightShoulder, LM.rightHip);
  const v = horizontal ? (head ?? toe) : (toe ?? head);
  return v !== null && v < 0 ? -1 : 1;
}

export class SetEngine {
  private snap: EngineSnapshot = INITIAL;
  private readonly def: ExerciseDefinition;
  private readonly required: number[];
  private readonly horizontal: boolean;
  private readonly primaryJoint;
  private smoother = new PoseSmoother();
  private checker!: SetupChecker;
  private calibrator!: Calibrator;
  private monitor!: TrackingMonitor;
  private session: SetSession | null = null;
  private calibration: Calibration | null = null;
  private facing: 1 | -1 = 1;
  private manualPause = false;
  private repVoice: boolean;
  private lastUpdate: SessionUpdate | null = null;
  private cue: string | null = null;
  private stopCue: string | null = null;
  private setup: SetupStatus | null = null;
  private calibrationMs = 0;
  private absentSince: number | null = null;
  private ghostKf: Keyframe | null = null;
  private lastT = 0;
  private autoEndCount = 0;
  private angleNow: number | null = null;
  private visibilityNow: number | null = null;

  constructor(private readonly opts: EngineOptions) {
    const def = getExercise(opts.exerciseId);
    if (!def) throw new Error(`Unknown exercise ${opts.exerciseId}`);
    this.def = def;
    this.repVoice = opts.repVoice;
    const reqs = (opts.kneesDown && def.variants?.knees.requiredLandmarks) || def.requiredLandmarks;
    this.required = toLandmarkIndices(reqs);
    this.horizontal = (def.keyframes.top.torsoLean ?? 0) >= 45;
    this.primaryJoint = def.primaryAngle?.joints[1];
    this.resetParts();
  }

  get snapshot(): EngineSnapshot {
    return this.snap;
  }

  /** Last frame's primary angle, degrees (developer overlay). */
  get angle(): number | null {
    return this.angleNow;
  }

  /** Last frame's mean visibility of the landmarks the exercise needs, 0..1. */
  get visibility(): number | null {
    return this.visibilityNow;
  }

  /** The label for the developer overlay: the rep state machine while counting, else the phase. */
  get stateLabel(): string {
    return this.snap.phase === 'counting' ? (this.lastUpdate?.state.phase ?? 'unknown') : this.snap.phase;
  }

  /** Start the setup check (the user pressed Start set). */
  begin(): void {
    this.resetParts();
    this.set('setup');
  }

  /** Back to idle (the user gave up before counting started). */
  cancel(): void {
    this.resetParts();
    this.set('idle');
  }

  pause(): void {
    if (this.snap.phase !== 'counting') return;
    this.manualPause = true;
    this.refresh();
  }

  /** Resume after Pause, or continue after a stop rule. */
  resume(tMs: number = this.lastT): void {
    this.manualPause = false;
    if (this.session && this.lastUpdate?.state.status === 'paused') {
      this.lastUpdate = this.session.continueSet(tMs);
      this.stopCue = null;
    }
    this.refresh();
  }

  continueSet(tMs?: number): void {
    this.resume(tMs);
  }

  endSet(tMs: number = this.lastT, reason: SetEndReason = 'user'): void {
    if (this.snap.phase === 'ended' || this.snap.phase === 'idle') return;
    this.session ??= this.makeSession();
    this.apply(this.session.endSet(tMs, reason));
  }

  confirmAutoEnd(tMs: number = this.lastT): void {
    if (!this.session) return;
    this.apply(this.session.confirmAutoEnd(tMs));
  }

  setRepVoice(on: boolean): void {
    this.repVoice = on;
    this.session?.setRepVoice(on);
  }

  /** One frame. Returns what to draw on top of the skeleton. */
  frame(f: FrameInput): FrameResult {
    const phase = this.snap.phase;
    if (phase === 'idle' || phase === 'ended') return NO_DRAW;
    const dt = this.lastT ? Math.max(0, f.tMs - this.lastT) : 0;
    this.lastT = f.tMs;

    let pose: Pose | null = null;
    if (f.pose) {
      this.absentSince = null;
      pose = this.smoother.smooth(f.pose, f.tMs);
      this.visibilityNow =
        this.required.reduce((s, i) => s + (f.pose![i]?.visibility ?? 0), 0) / this.required.length;
    } else {
      this.absentSince ??= f.tMs;
      if (f.tMs - this.absentSince > FORGET_MS) this.smoother.reset();
      this.visibilityNow = 0;
    }

    const status = this.checker.update({
      tMs: f.tMs,
      poses: pose ? [pose, ...(f.poses?.slice(1) ?? [])] : (f.poses ?? []),
      brightness: f.brightness,
    });

    if (phase === 'setup') {
      this.setup = status;
      if (status.passed) {
        this.calibrator.reset();
        this.calibrationMs = 0;
        this.set('calibrating');
      } else this.refresh();
      return NO_DRAW;
    }

    if (phase === 'calibrating') {
      this.setup = status;
      const c = this.calibrator.update(f.tMs, pose);
      this.calibrationMs = c.heldMs;
      if (c.state === 'done' && c.result && pose) {
        this.calibration = c.result;
        this.facing = facingOf(pose, this.horizontal);
        this.session = this.makeSession();
        this.setup = null;
        this.set('counting');
      } else this.refresh();
      return NO_DRAW;
    }

    // counting
    const tracking = this.monitor.update({ tMs: f.tMs, pose, setup: status });
    const update = this.session!.update({
      tMs: f.tMs,
      pose,
      paused: tracking.paused || this.manualPause,
    });
    this.trackingReason = tracking.reason;
    this.apply(update);
    this.angleNow = update.state.angle;
    if (this.snap.phase !== 'counting' || !pose) return NO_DRAW;
    return {
      ghost: this.ghostFor(pose, update.state.phase, dt),
      failing: failingJoints(pose, update.state.active, { primaryJoint: this.primaryJoint }),
    };
  }

  private trackingReason: 'tracking-lost' | 'multiple-people' | null = null;

  private makeSession(): SetSession {
    return new SetSession({
      exercise: this.def,
      kneesDown: this.opts.kneesDown,
      targetReps: this.opts.targetReps,
      targetHoldMs: this.opts.targetSeconds !== undefined ? this.opts.targetSeconds * 1000 : undefined,
      aspect: this.opts.aspect,
      repVoice: this.repVoice,
    });
  }

  private resetParts(): void {
    const o = this.opts;
    this.smoother = new PoseSmoother();
    this.checker = new SetupChecker({
      requiredLandmarks:
        (o.kneesDown && this.def.variants?.knees.requiredLandmarks) || this.def.requiredLandmarks,
      orientation: this.def.view,
      aspect: o.aspect,
    });
    this.calibrator = new Calibrator({ aspect: o.aspect });
    this.monitor = new TrackingMonitor({
      requiredLandmarks:
        (o.kneesDown && this.def.variants?.knees.requiredLandmarks) || this.def.requiredLandmarks,
    });
    this.session = null;
    this.calibration = null;
    this.manualPause = false;
    this.lastUpdate = null;
    this.cue = null;
    this.stopCue = null;
    this.setup = null;
    this.calibrationMs = 0;
    this.absentSince = null;
    this.ghostKf = null;
    this.trackingReason = null;
    this.angleNow = null;
    this.visibilityNow = null;
    this.lastT = 0;
    this.autoEndCount = 0;
  }

  /** Feed a session update's events to the screen and refresh the snapshot. */
  private apply(update: SessionUpdate): void {
    this.lastUpdate = update;
    for (const ev of update.events) this.onEvent(ev);
    if (update.state.status === 'ended') {
      const end = update.events.find((e) => e.type === 'set-end');
      if (end && end.type === 'set-end') this.endSummary = end.summary;
      this.endReason = update.state.endReason;
      this.set('ended');
    } else this.refresh();
  }

  private endSummary: SetSummary | null = null;
  private endReason: SetEndReason | null = null;

  private onEvent(ev: SessionEvent): void {
    if (ev.type === 'speak') {
      const { type: _type, ...cue } = ev;
      this.opts.speak(cue);
      if (cue.kind === 'cue') this.cue = cue.text;
    } else if (ev.type === 'set-paused') {
      this.stopCue = ev.cue;
    } else if (ev.type === 'auto-end-prompt') {
      this.autoEndCount++;
    }
  }

  private ghostFor(pose: Pose, phase: 'unknown' | 'top' | 'bottom', dt: number): Ghost | null {
    const cal = this.calibration;
    const def = this.def;
    if (!cal) return null;
    const [a, b] = ANCHOR_LM[def.anchor];
    const anchor = jointPoint(pose, a, b);
    if (!anchor) return null;
    // The phase the user is moving toward (FR-16): from the top they go down, from the bottom they come up.
    const towardBottom =
      phase === 'bottom'
        ? false
        : phase === 'top'
          ? true
          : def.mode === 'hold'
            ? false
            : def.startsAt !== 'bottom';
    const target = towardBottom ? def.keyframes.bottom : def.keyframes.top;
    const k = dt === 0 || !this.ghostKf ? 1 : 1 - Math.exp(-dt / GHOST_EASE_MS);
    this.ghostKf = lerpKeyframe(this.ghostKf ?? target, target, k);
    return buildGhost({
      segments: cal.segments,
      keyframe: this.ghostKf,
      anchor,
      anchorJoint: def.anchor,
      facing: this.facing,
      aspect: this.opts.aspect,
    });
  }

  private set(phase: EnginePhase): void {
    this.build(phase);
  }

  private refresh(): void {
    this.build(this.snap.phase);
  }

  private build(phase: EnginePhase): void {
    const st = this.lastUpdate?.state;
    const sessionPaused = st?.status === 'paused';
    const reason: PauseReason | null =
      phase !== 'counting'
        ? null
        : sessionPaused
          ? 'stop-rule'
          : this.manualPause
            ? 'manual'
            : this.trackingReason;
    const next: EngineSnapshot = {
      version: this.snap.version,
      phase,
      status: reason ? 'paused' : 'running',
      pauseReason: reason,
      stopCue: sessionPaused ? this.stopCue : null,
      setup: phase === 'setup' || phase === 'calibrating' ? this.setup : null,
      calibrationMs: phase === 'calibrating' ? this.calibrationMs : 0,
      reps: st?.reps ?? 0,
      partialReps: st?.partialReps ?? 0,
      sides: st?.sides ?? null,
      holdMs: st?.holdMs ?? 0,
      holdState: st?.holdState ?? null,
      autoEndPending: phase === 'counting' && (st?.autoEndPending ?? false),
      autoEndId: this.autoEndCount,
      endReason: phase === 'ended' ? this.endReason : null,
      summary: phase === 'ended' ? this.endSummary : null,
      cue: this.cue,
      failing: st?.active ?? [],
    };
    if (keyOf(next) === keyOf(this.snap)) return;
    next.version = this.snap.version + 1;
    this.snap = next;
  }
}

/** What makes two snapshots different to a person looking at the screen (progress is shown in 100 ms steps). */
function keyOf(s: EngineSnapshot): string {
  return JSON.stringify([
    s.phase,
    s.status,
    s.pauseReason,
    s.stopCue,
    s.setup?.items.map((i) => (i.ok ? 1 : i.cue)),
    s.setup ? Math.floor(s.setup.holdMs / 100) : null,
    Math.floor(s.calibrationMs / 100),
    s.reps,
    s.partialReps,
    s.sides,
    Math.floor(s.holdMs / 100),
    s.holdState,
    s.autoEndPending,
    s.autoEndId,
    s.endReason,
    s.summary !== null,
    s.cue,
    s.failing.map((f) => f.ruleId),
  ]);
}

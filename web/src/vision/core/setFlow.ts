// SetSession: one set, per frame. Pose in, events out. Orchestrates the rep counter or hold timer, the FR-6 rule
// engine, cue pacing, tracking pauses, stop rules, set end (target / End set / 10 s absence) and the summary.
// Pure: no DOM, no timers; time is the caller's tMs. Smooth the pose (One Euro) before feeding it.
import {
  getExercise,
  type ExerciseDefinition,
  type ExerciseId,
  type FormRule,
  type RuleId,
  type RuleSeverity,
} from '@shared/exercises';
import { CuePolicy, type SpokenCue } from './cuePolicy';
import { FormRuleEngine, type RuleResult } from './formRules';
import { HoldTimer, type HoldEvent, type HoldState } from './holdTimer';
import { isAlternating, MetricExtractor } from './metrics';
import { missingRequired, type LandmarkRef, type Pose, type Side } from './pose';
import { PARTIAL_REP_CUE, RepCounter, type RepPhase } from './repCounter';
import { summariseSet, type RepRecord, type SetSummary } from './setSummary';

/** FR-23: out of frame this long asks to end the set. */
export const ABSENT_MS = 10_000;

export type SetEndReason = 'target-reps' | 'hold-target' | 'user' | 'out-of-frame';

export interface SetSessionOptions {
  exercise: ExerciseId | ExerciseDefinition;
  /** Knees-down push-up (D-19). */
  kneesDown?: boolean;
  /** Reps exercises: the set ends when this many reps are counted. */
  targetReps?: number;
  /** Hold exercises: the set ends when the timer reaches this. */
  targetHoldMs?: number;
  /** Frame width / height. Default 1. */
  aspect?: number;
  /** Speak rep numbers (FR-24). Default true. */
  repVoice?: boolean;
  /** Out-of-frame time that asks to end the set. Default 10 000 (FR-23). */
  absentMs?: number;
}

export interface SessionFrame {
  tMs: number;
  /** Smoothed primary pose, null when nobody was detected. */
  pose: Pose | null;
  /** Counting must pause (TrackingMonitor.update().paused: tracking lost, second person). */
  paused?: boolean;
}

export type SessionEvent =
  | { type: 'rep'; tMs: number; count: number; rep: RepRecord }
  | {
      type: 'partial-rep';
      tMs: number;
      minAngle: number;
      /** Text on the first partial of the set, else null. */ cue: string | null;
    }
  | { type: 'rule'; tMs: number; ruleId: RuleId; severity: RuleSeverity; cue: string; value: number }
  | { type: 'set-paused'; tMs: number; reason: 'stop-rule'; ruleId: RuleId; cue: string }
  | HoldEvent
  | { type: 'auto-end-prompt'; tMs: number }
  | { type: 'auto-end-cancelled'; tMs: number }
  | { type: 'set-end'; tMs: number; reason: SetEndReason; summary: SetSummary }
  | ({ type: 'speak' } & SpokenCue);

export interface SessionState {
  /** `paused` = a stop rule fired: call continueSet() or endSet(). */
  status: 'running' | 'paused' | 'ended';
  endReason: SetEndReason | null;
  /** Out of frame for the limit: show the confirmation, then confirmAutoEnd(); coming back cancels it. */
  autoEndPending: boolean;
  phase: RepPhase;
  reps: number;
  partialReps: number;
  /** Lunge only. */
  sides: { left: number; right: number } | null;
  holdMs: number;
  holdState: HoldState | null;
  /** Primary angle of the last processed frame. */
  angle: number | null;
  /** Rules in force right now: overlay joints and labels. */
  active: { ruleId: RuleId; cue: string; severity: RuleSeverity }[];
}

export interface SessionUpdate {
  events: SessionEvent[];
  state: SessionState;
}

export class SetSession {
  readonly def: ExerciseDefinition;
  private readonly opts: SetSessionOptions;
  private readonly required: readonly LandmarkRef[];
  private extractor: MetricExtractor;
  private readonly engine: FormRuleEngine;
  private readonly policy: CuePolicy;
  private readonly counter: RepCounter | null;
  private readonly timer: HoldTimer | null;
  private readonly absentMs: number;

  private status: SessionState['status'] = 'running';
  private endReason: SetEndReason | null = null;
  private absentSince: number | null = null;
  private autoEndPending = false;
  private angle: number | null = null;
  private active: SessionState['active'] = [];
  /** Rules in force that another camera reports (CR-4). */
  private otherActive: SessionState['active'] = [];
  private repRules = new Set<RuleId>();
  private records: RepRecord[] = [];
  private lastRep: RepRecord | null = null;
  private firings: { ruleId: RuleId; tMs: number }[] = [];
  private sides = { left: 0, right: 0 };
  private partialCueUsed = false;
  private partials = 0;
  private holdMs = 0;
  private holdState: HoldState | null = null;

  constructor(opts: SetSessionOptions) {
    const def = typeof opts.exercise === 'string' ? getExercise(opts.exercise) : opts.exercise;
    if (!def) throw new Error(`Unknown exercise ${String(opts.exercise)}`);
    this.def = def;
    this.opts = opts;
    this.required = (opts.kneesDown && def.variants?.knees.requiredLandmarks) || def.requiredLandmarks;
    this.extractor = new MetricExtractor(def, { aspect: opts.aspect, kneesDown: opts.kneesDown });
    this.engine = new FormRuleEngine(def.rules);
    this.policy = new CuePolicy({ repVoice: opts.repVoice });
    this.absentMs = opts.absentMs ?? ABSENT_MS;
    this.counter =
      def.mode === 'reps' && def.primaryAngle
        ? new RepCounter({ ...def.primaryAngle, startsAt: def.startsAt })
        : null;
    this.timer = def.mode === 'hold' && def.hold ? new HoldTimer(def.hold) : null;
    if (this.timer) this.holdState = 'idle';
  }

  get state(): SessionState {
    return {
      status: this.status,
      endReason: this.endReason,
      autoEndPending: this.autoEndPending,
      phase: this.counter?.phase ?? 'unknown',
      reps: this.records.length,
      partialReps: this.partials,
      sides: isAlternating(this.def) ? { ...this.sides } : null,
      holdMs: this.holdMs,
      holdState: this.holdState,
      angle: this.angle,
      active: this.otherActive.length ? [...this.active, ...this.otherActive] : this.active,
    };
  }

  /** Turn rep-number speech on or off (FR-24). */
  setRepVoice(on: boolean): void {
    this.policy.setRepVoice(on);
  }

  /** The summary so far (the set-end event carries the final one). */
  summary(): SetSummary {
    return summariseSet({
      exerciseId: this.def.id,
      mode: this.def.mode,
      reps: this.records,
      partialReps: this.partials,
      ruleFirings: this.firings,
      sides: isAlternating(this.def) ? this.sides : null,
      holdMs: this.holdMs,
    });
  }

  update(frame: SessionFrame): SessionUpdate {
    const events: SessionEvent[] = [];
    const { tMs, pose } = frame;
    if (this.status === 'ended') return this.result(events);

    const present = pose !== null && missingRequired(pose, this.required).length === 0;
    this.trackAbsence(present, tMs, events);
    if (this.status === 'paused') return this.result(events);

    const usable = present && !frame.paused;
    if (this.timer) this.holdFrame(frame, usable ? pose : null, events);
    else if (this.counter) this.repFrame(tMs, usable ? pose : null, events);
    return this.result(events);
  }

  /**
   * The poses now come from another camera (CR-4). Reps, partial reps, held time and the rep phase carry on: joint
   * angles read the same from either side. What was measured in the old picture (heel baseline, body height, velocity)
   * starts again.
   */
  switchView(aspect: number): void {
    this.extractor = new MetricExtractor(this.def, { aspect, kneesDown: this.opts.kneesDown });
    this.counter?.interrupt();
    this.engine.reset();
    this.active = [];
  }

  /**
   * Rules judged on another camera's picture (CR-4): they are cued, logged and summarised like this camera's own.
   * `result` is that camera's whole state for this frame; an empty one clears what it reported before.
   */
  reportView(tMs: number, result: RuleResult, rules: readonly FormRule[]): SessionUpdate {
    const events: SessionEvent[] = [];
    if (this.status === 'running') this.otherActive = this.applyRules(tMs, result, rules, events).active;
    else if (result.active.length === 0) this.otherActive = [];
    return this.result(events);
  }

  /** The user pressed Continue after a stop rule. */
  continueSet(_tMs?: number): SessionUpdate {
    if (this.status === 'paused') {
      this.status = 'running';
      this.counter?.interrupt();
      this.extractor.resetHistory();
      this.engine.reset();
      this.active = [];
      this.otherActive = [];
    }
    return this.result([]);
  }

  /** The user pressed End set (or confirmed the stop-rule dialog's End set). */
  endSet(tMs: number, reason: SetEndReason = 'user'): SessionUpdate {
    const events: SessionEvent[] = [];
    this.end(reason, tMs, events);
    return this.result(events);
  }

  /** The user confirmed the out-of-frame auto-end. */
  confirmAutoEnd(tMs: number): SessionUpdate {
    const events: SessionEvent[] = [];
    if (this.autoEndPending) this.end('out-of-frame', tMs, events);
    return this.result(events);
  }

  private result(events: SessionEvent[]): SessionUpdate {
    return { events, state: this.state };
  }

  private trackAbsence(present: boolean, tMs: number, events: SessionEvent[]) {
    if (present) {
      this.absentSince = null;
      if (this.autoEndPending) {
        this.autoEndPending = false;
        events.push({ type: 'auto-end-cancelled', tMs });
      }
      return;
    }
    this.absentSince ??= tMs;
    if (!this.autoEndPending && tMs - this.absentSince >= this.absentMs) {
      this.autoEndPending = true;
      events.push({ type: 'auto-end-prompt', tMs });
    }
  }

  private repFrame(tMs: number, pose: Pose | null, events: SessionEvent[]) {
    const counter = this.counter!;
    const m = pose ? this.extractor.extract(pose, tMs) : null;
    if (!m || m.primary === null) {
      // Frames are skipped: pending threshold runs no longer count as consecutive, old velocity samples are stale.
      counter.interrupt();
      this.extractor.resetHistory();
      this.angle = null;
      this.runRules(tMs, counter.phase, false, {}, events);
      return;
    }
    this.angle = m.primary;
    let repMetric: number | null = null;
    let partialFrame = false;
    for (const ev of counter.update(m.primary, tMs, m.side)) {
      if (ev.type === 'rep') {
        const rep: RepRecord = {
          durationMs: Math.round(ev.durationMs),
          minAngle: round1(ev.minAngle),
          maxAngle: round1(ev.maxAngle),
          rules: [...this.repRules],
          ...(ev.side ? { side: ev.side as Side } : {}),
        };
        this.records.push(rep);
        this.lastRep = rep;
        this.repRules.clear();
        if (rep.side) this.sides[rep.side]++;
        repMetric = ev.minAngle;
        events.push({ type: 'rep', tMs, count: this.records.length, rep });
        const spoken = this.policy.repCompleted(this.records.length, tMs);
        if (spoken) events.push({ type: 'speak', ...spoken });
      } else if (ev.type === 'partial') {
        this.partials++;
        repMetric = ev.minAngle;
        partialFrame = true;
        this.repRules.clear();
        this.lastRep = null;
        const cue = this.partialCueUsed ? null : PARTIAL_REP_CUE;
        events.push({ type: 'partial-rep', tMs, minAngle: round1(ev.minAngle), cue });
      }
    }
    // FR-19: the partial-rep cue is spoken once per set. On that frame it is the one cue: it is offered first and the
    // shallow_rep speech (same dip) is skipped. It counts as used only when the policy actually let it through.
    const offerPartial = partialFrame && !this.partialCueUsed;
    if (
      offerPartial &&
      this.speak({ id: 'partial_rep', text: PARTIAL_REP_CUE, severity: 'warn' }, tMs, events)
    )
      this.partialCueUsed = true;
    const stopped = this.runRules(
      tMs,
      counter.phase,
      false,
      { ...m.metrics, min_knee_angle: repMetric },
      events,
      offerPartial ? new Set<RuleId>(['shallow_rep']) : undefined,
    );
    // A partial rep's rules belong to no rep: they must not leak into the next full one.
    if (partialFrame) this.repRules.clear();
    const target = this.opts.targetReps;
    if (!stopped && target !== undefined && this.records.length >= target)
      this.end('target-reps', tMs, events);
  }

  private holdFrame(frame: SessionFrame, pose: Pose | null, events: SessionEvent[]) {
    const { tMs } = frame;
    const m = pose ? this.extractor.extract(pose, tMs) : null;
    const u = this.timer!.update({ tMs, value: m?.holdValue ?? null, paused: frame.paused });
    this.holdMs = u.holdMs;
    this.holdState = u.state;
    events.push(...u.events);
    // Hold rules apply once the hold has started (the timer left idle), not while the person is still getting into position.
    const stopped = this.runRules(tMs, 'unknown', m !== null && u.state !== 'idle', m?.metrics ?? {}, events);
    const target = this.opts.targetHoldMs;
    if (!stopped && target !== undefined && u.holdMs >= target) this.end('hold-target', tMs, events);
  }

  /** Evaluate the rules on this frame; returns true when a stop rule paused the set. */
  private runRules(
    tMs: number,
    phase: RepPhase,
    holding: boolean,
    metrics: Parameters<FormRuleEngine['update']>[0]['metrics'],
    events: SessionEvent[],
    /** Rules whose cue is not spoken on this frame (the event is still emitted). */
    muted?: ReadonlySet<RuleId>,
  ): boolean {
    const res = this.engine.update({ tMs, phase, holding, metrics });
    const { active, stopped } = this.applyRules(tMs, res, this.def.rules, events, muted);
    this.active = active;
    return stopped;
  }

  /** Books a camera's rule result: which rep it belongs to, the set's firings, the cue, a stop. */
  private applyRules(
    tMs: number,
    res: RuleResult,
    rules: readonly FormRule[],
    events: SessionEvent[],
    muted?: ReadonlySet<RuleId>,
  ): { active: SessionState['active']; stopped: boolean } {
    const phase = this.counter?.phase ?? 'unknown';
    const active = res.active.map((id) => {
      const r = rules.find((x) => x.id === id)!;
      return { ruleId: id, cue: r.cue, severity: r.severity };
    });
    // A rule in force while back at the top belongs to the rep just finished (e.g. over-arching at the top of a bridge).
    const afterRep =
      this.counter !== null && phase === 'top' && !this.counter.excursionActive && this.lastRep !== null;
    for (const id of res.active) {
      if (afterRep && !this.lastRep!.rules.includes(id)) this.lastRep!.rules.push(id);
      else if (!afterRep) this.repRules.add(id);
    }
    let stopped = false;
    for (const f of res.fired) {
      this.firings.push({ ruleId: f.ruleId, tMs });
      events.push({ type: 'rule', tMs, ruleId: f.ruleId, severity: f.severity, cue: f.cue, value: f.value });
      if (!muted?.has(f.ruleId)) this.speak({ id: f.ruleId, text: f.cue, severity: f.severity }, tMs, events);
      if (f.severity === 'stop' && !stopped) {
        stopped = true;
        this.status = 'paused';
        events.push({ type: 'set-paused', tMs, reason: 'stop-rule', ruleId: f.ruleId, cue: f.cue });
      }
    }
    return { active, stopped };
  }

  /** Offer a cue to the policy; true when it was spoken. */
  private speak(cue: Parameters<CuePolicy['offer']>[0], tMs: number, events: SessionEvent[]): boolean {
    const spoken = this.policy.offer(cue, tMs);
    if (spoken) events.push({ type: 'speak', ...spoken });
    return spoken !== null;
  }

  private end(reason: SetEndReason, tMs: number, events: SessionEvent[]) {
    if (this.status === 'ended') return;
    this.status = 'ended';
    this.endReason = reason;
    this.autoEndPending = false;
    events.push({ type: 'set-end', tMs, reason, summary: this.summary() });
  }
}

const round1 = (v: number) => Math.round(v * 10) / 10;

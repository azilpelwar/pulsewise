// Rep-counting state machine on the primary angle (SPEC FR-18, FR-19, FR-22; EC-3, EC-4). Pure: time comes from tMs.
// top --(angle < down for 3 frames)--> bottom --(angle > up for 3 frames)--> top = one rep.
import type { Side } from './pose';

/** FR-19 cue for a partial rep; the set session says it at most once per set. */
export const PARTIAL_REP_CUE = 'Not quite deep enough';
/** FR-18: consecutive processed frames past a threshold before the state changes. */
export const DEBOUNCE_FRAMES = 3;
/** FR-19: a dip within this many degrees of the down threshold counts as a partial rep. */
export const PARTIAL_MARGIN_DEG = 30;

/** `unknown` until the first threshold zone is confirmed (the set may start at the top or, for a bridge, the bottom). */
export type RepPhase = 'unknown' | 'top' | 'bottom';

export interface RepCounterOptions {
  /** Rep is "down" below this angle. */
  down: number;
  /** Rep is "up" above this angle. */
  up: number;
  /** Where the set begins. A start at the bottom is only a rep when `bottom` (glute bridge); default `top`. */
  startsAt?: 'top' | 'bottom';
  debounceFrames?: number;
  partialMarginDeg?: number;
}

export type RepCounterEvent =
  | { type: 'phase'; phase: 'top' | 'bottom'; tMs: number }
  | {
      type: 'rep';
      tMs: number;
      /** Last frame at the top before the rep began, and the frame the angle crossed back above `up`. */
      startMs: number;
      durationMs: number;
      minAngle: number;
      maxAngle: number;
      side?: Side;
    }
  | { type: 'partial'; tMs: number; minAngle: number };

interface Cycle {
  startMs: number;
  min: number;
  max: number;
}

export class RepCounter {
  private readonly down: number;
  private readonly up: number;
  private readonly n: number;
  private readonly margin: number;
  private readonly bottomStart: boolean;
  private _phase: RepPhase = 'unknown';
  private _reps = 0;
  private _partials = 0;
  private lowRun = 0;
  private highRun = 0;
  private belowRun = 0;
  private highStartMs = 0;
  private excursion = false;
  private cycle: Cycle | null = null;
  private cycleSide: Side | undefined;

  constructor(opts: RepCounterOptions) {
    this.down = opts.down;
    this.up = opts.up;
    this.n = opts.debounceFrames ?? DEBOUNCE_FRAMES;
    this.margin = opts.partialMarginDeg ?? PARTIAL_MARGIN_DEG;
    this.bottomStart = opts.startsAt === 'bottom';
  }

  get phase(): RepPhase {
    return this._phase;
  }
  get reps(): number {
    return this._reps;
  }
  get partials(): number {
    return this._partials;
  }
  /** True while the angle is away from the top and the rep or partial rep is still open. */
  get excursionActive(): boolean {
    return this.excursion || this._phase === 'bottom';
  }

  /** One processed frame. `side` is the active side (lunge front leg); it is read when the bottom is confirmed. */
  update(angle: number, tMs: number, side?: Side): RepCounterEvent[] {
    const events: RepCounterEvent[] = [];
    const low = angle < this.down;
    const high = angle > this.up;
    this.lowRun = low ? this.lowRun + 1 : 0;
    this.highRun = high ? this.highRun + 1 : 0;
    this.belowRun = high ? 0 : this.belowRun + 1;
    if (high && this.highRun === 1) this.highStartMs = tMs;

    if (this._phase === 'unknown') {
      // A set that starts low is not a rep (no phantom rep): wait for the top, unless the exercise starts at the bottom.
      if (low && this.bottomStart) this.extend(angle, tMs);
      else this.cycle = null;
      if (this.lowRun >= this.n && this.bottomStart) this.enterBottom(tMs, side, events);
      else if (this.highRun >= this.n) this.enterTop(angle, tMs, events);
    } else if (this._phase === 'top') {
      if (!this.excursion) {
        if (high) this.cycle = { startMs: tMs, min: angle, max: angle };
        else this.extend(angle, tMs);
        if (this.belowRun >= this.n) this.excursion = true;
      } else {
        this.extend(angle, tMs);
      }
      if (this.excursion) {
        if (this.lowRun >= this.n) {
          this.excursion = false;
          this.enterBottom(tMs, side, events);
        } else if (this.highRun >= this.n) {
          // Left the top, came back without reaching the bottom.
          const min = this.cycle?.min ?? angle;
          if (min <= this.down + this.margin) {
            this._partials++;
            events.push({ type: 'partial', tMs, minAngle: min });
          }
          this.excursion = false;
          this.cycle = { startMs: tMs, min: angle, max: angle };
        }
      }
    } else {
      this.extend(angle, tMs);
      if (this.highRun >= this.n) {
        const c = this.cycle ?? { startMs: this.highStartMs, min: angle, max: angle };
        this._reps++;
        events.push({
          type: 'rep',
          tMs,
          startMs: c.startMs,
          durationMs: Math.max(0, this.highStartMs - c.startMs),
          minAngle: c.min,
          maxAngle: c.max,
          ...(this.cycleSide ? { side: this.cycleSide } : {}),
        });
        this.cycleSide = undefined;
        this.enterTop(angle, tMs, events);
      }
    }
    return events;
  }

  /** Frames were skipped (tracking lost, paused): pending threshold runs no longer count as consecutive. */
  interrupt(): void {
    this.lowRun = 0;
    this.highRun = 0;
    this.belowRun = 0;
  }

  reset(): void {
    this.interrupt();
    this._phase = 'unknown';
    this._reps = 0;
    this._partials = 0;
    this.excursion = false;
    this.cycle = null;
    this.cycleSide = undefined;
  }

  private extend(angle: number, tMs: number) {
    if (!this.cycle) this.cycle = { startMs: tMs, min: angle, max: angle };
    else {
      this.cycle.min = Math.min(this.cycle.min, angle);
      this.cycle.max = Math.max(this.cycle.max, angle);
    }
  }

  private enterBottom(tMs: number, side: Side | undefined, events: RepCounterEvent[]) {
    this._phase = 'bottom';
    this.cycleSide = side;
    events.push({ type: 'phase', phase: 'bottom', tMs });
  }

  private enterTop(angle: number, tMs: number, events: RepCounterEvent[]) {
    this._phase = 'top';
    this.excursion = false;
    this.cycle = { startMs: tMs, min: angle, max: angle };
    events.push({ type: 'phase', phase: 'top', tMs });
  }
}

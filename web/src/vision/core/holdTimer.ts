// Hold timer for isometric exercises (SPEC FR-21, EC-5; D-21 strict "> 1 s"). Pure: time comes from tMs.
// Runs while the metric is inside [min, max]. A break (out of range or metric missing) of more than `graceMs` pauses it;
// shorter breaks keep it running and are counted. It resumes after `resumeFrames` consecutive good frames.

export type HoldState = 'idle' | 'running' | 'paused';

export interface HoldTimerOptions {
  /** Inclusive range that counts as holding (the catalogue's hold.min / hold.max). */
  min: number;
  max: number;
  /** A break longer than this pauses the timer. Default 1000 (FR-21). */
  graceMs?: number;
  /** Consecutive good frames to start or resume. Default 3 (same debounce as FR-18). */
  resumeFrames?: number;
}

export interface HoldFrame {
  tMs: number;
  /** The hold metric (body line), null when it cannot be measured. */
  value: number | null;
  /** Tracking lost / paused from outside: pause at once. */
  paused?: boolean;
}

export type HoldEvent =
  | { type: 'hold-started'; tMs: number }
  | { type: 'hold-paused'; tMs: number; reason: 'form' | 'tracking' }
  | { type: 'hold-resumed'; tMs: number };

export interface HoldUpdate {
  state: HoldState;
  /** Time held so far, ms. */
  holdMs: number;
  events: HoldEvent[];
}

export class HoldTimer {
  private readonly min: number;
  private readonly max: number;
  private readonly graceMs: number;
  private readonly resumeFrames: number;
  private _state: HoldState = 'idle';
  private holdMs = 0;
  private lastT = 0;
  private goodRun = 0;
  /** Time of the first bad frame of the current break. */
  private breakStart: number | null = null;
  private started = false;

  constructor(opts: HoldTimerOptions) {
    this.min = opts.min;
    this.max = opts.max;
    this.graceMs = opts.graceMs ?? 1000;
    this.resumeFrames = opts.resumeFrames ?? 3;
  }

  get state(): HoldState {
    return this._state;
  }
  get heldMs(): number {
    return this.holdMs;
  }

  update(frame: HoldFrame): HoldUpdate {
    const { tMs } = frame;
    const events: HoldEvent[] = [];
    const good = frame.value !== null && frame.value >= this.min && frame.value <= this.max;

    if (frame.paused) {
      if (this._state === 'running') this.pause(tMs, 'tracking', tMs, events);
      this.goodRun = 0;
      this.breakStart = null;
    } else if (this._state === 'running') {
      if (good) {
        if (this.breakStart !== null && tMs - this.breakStart > this.graceMs) {
          // The break was already over the limit before this frame arrived (a gap in frames).
          this.pause(tMs, 'form', this.breakStart + this.graceMs, events);
          this.goodRun = 1;
        } else {
          this.holdMs += tMs - this.lastT;
          this.lastT = tMs;
          this.breakStart = null;
        }
      } else {
        this.breakStart ??= tMs;
        if (tMs - this.breakStart > this.graceMs) {
          this.pause(tMs, 'form', this.breakStart + this.graceMs, events);
        } else {
          this.holdMs += tMs - this.lastT;
          this.lastT = tMs;
        }
      }
    } else if (good) {
      this.goodRun++;
      if (this.goodRun >= this.resumeFrames) {
        this.goodRun = 0;
        this.breakStart = null;
        this._state = 'running';
        this.lastT = tMs;
        events.push(this.started ? { type: 'hold-resumed', tMs } : { type: 'hold-started', tMs });
        this.started = true;
      }
    } else {
      this.goodRun = 0;
    }
    return { state: this._state, holdMs: this.holdMs, events };
  }

  reset(): void {
    this._state = 'idle';
    this.holdMs = 0;
    this.goodRun = 0;
    this.breakStart = null;
    this.started = false;
  }

  /** Stop counting at `creditUntil` (time already credited up to the break limit), emit the pause. */
  private pause(tMs: number, reason: 'form' | 'tracking', creditUntil: number, events: HoldEvent[]) {
    this.holdMs += Math.max(0, creditUntil - this.lastT);
    this._state = 'paused';
    this.breakStart = null;
    events.push({ type: 'hold-paused', tMs, reason });
  }
}

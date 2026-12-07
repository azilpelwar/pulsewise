// The per-video-frame loop (FR-9, ST-16.7). No React, no state container: it calls `process` for a frame and keeps
// its own counters, which a dev overlay can read a few times per second.
// - requestVideoFrameCallback when the video has it, else requestAnimationFrame (new frames only).
// - A frame that arrives while the previous inference is still running is dropped, never queued.

/** What the loop needs from a <video>. */
export interface LoopVideo {
  readyState: number;
  currentTime: number;
  requestVideoFrameCallback?: (cb: (now: number, metadata: { mediaTime: number }) => void) => number;
  cancelVideoFrameCallback?: (handle: number) => void;
}

export interface RafLike {
  request(cb: (now: number) => void): number;
  cancel(handle: number): void;
}

const defaultRaf: RafLike = {
  request: (cb) => requestAnimationFrame(cb),
  cancel: (h) => cancelAnimationFrame(h),
};

export interface LoopStats {
  /** Frames handed to `process` and finished. */
  processed: number;
  /** Frames dropped because inference was still running. */
  skipped: number;
  /** Processed frames per second over the last ~1 s. */
  fps: number;
  /** Smoothed time `process` takes, in ms. */
  inferenceMs: number;
}

export interface FrameLoopOptions {
  video: LoopVideo;
  /** Runs inference and drawing for one frame. May return a promise; frames arriving meanwhile are skipped. */
  process: (frame: { timeMs: number; video: LoopVideo }) => void | Promise<void>;
  onError?: (err: unknown) => void;
  raf?: RafLike;
  /** Monotonic clock in ms (default performance.now). */
  now?: () => number;
}

const HAVE_CURRENT_DATA = 2;
const FPS_WINDOW_MS = 1000;
const SMOOTHING = 0.2;

export class FrameLoop {
  readonly stats: LoopStats = { processed: 0, skipped: 0, fps: 0, inferenceMs: 0 };
  private handle: number | null = null;
  private busy = false;
  private on = false;
  private lastVideoTime = -1;
  private readonly done: number[] = [];
  private readonly raf: RafLike;
  private readonly now: () => number;

  constructor(private readonly options: FrameLoopOptions) {
    this.raf = options.raf ?? defaultRaf;
    this.now = options.now ?? (() => performance.now());
  }

  get running(): boolean {
    return this.on;
  }

  start(): void {
    if (this.on) return;
    this.on = true;
    this.schedule();
  }

  /** Cancels the pending callback. A running inference finishes but its result schedules nothing. */
  stop(): void {
    this.on = false;
    const v = this.options.video;
    if (this.handle !== null) {
      if (v.requestVideoFrameCallback && v.cancelVideoFrameCallback) v.cancelVideoFrameCallback(this.handle);
      else this.raf.cancel(this.handle);
    }
    this.handle = null;
  }

  private schedule(): void {
    const v = this.options.video;
    if (v.requestVideoFrameCallback) {
      this.handle = v.requestVideoFrameCallback((_now, meta) => this.onFrame(meta.mediaTime));
    } else {
      this.handle = this.raf.request(() => this.onFrame(v.currentTime));
    }
  }

  private onFrame(videoTime: number): void {
    if (!this.on) return;
    this.handle = null;
    this.schedule();
    const v = this.options.video;
    if (v.readyState < HAVE_CURRENT_DATA || videoTime === this.lastVideoTime) return; // nothing new to look at
    this.lastVideoTime = videoTime;
    if (this.busy) {
      this.stats.skipped++;
      return;
    }
    this.busy = true;
    const started = this.now();
    const finish = () => {
      const ended = this.now();
      this.busy = false;
      this.record(started, ended);
    };
    try {
      const result = this.options.process({ timeMs: started, video: v });
      if (result && typeof (result as Promise<void>).then === 'function') {
        (result as Promise<void>).then(finish, (err) => {
          finish();
          this.options.onError?.(err);
        });
      } else {
        finish();
      }
    } catch (err) {
      finish();
      this.options.onError?.(err);
    }
  }

  private record(started: number, ended: number): void {
    const s = this.stats;
    const took = ended - started;
    s.processed++;
    s.inferenceMs = s.processed === 1 ? took : s.inferenceMs + (took - s.inferenceMs) * SMOOTHING;
    this.done.push(ended);
    while (this.done.length > 1 && ended - this.done[0]! > FPS_WINDOW_MS) this.done.shift();
    const span = ended - this.done[0]!;
    s.fps = this.done.length > 1 && span > 0 ? ((this.done.length - 1) * 1000) / span : 0;
  }
}

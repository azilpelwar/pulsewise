// Tracking-loss monitor (SPEC FR-13, EC-1, EC-2; D-21: strictly > 1 s). Time is passed in.
import { missingRequired, toLandmarkIndices, type LandmarkRef, type Pose } from './pose';
import type { SetupStatus } from './setupCheck';

export type PauseReason = 'tracking-lost' | 'multiple-people';

export type TrackingEvent =
  | { type: 'tracking-lost'; tMs: number }
  | { type: 'multiple-people'; tMs: number }
  | { type: 'tracking-resumed'; tMs: number };

export interface TrackingOptions {
  /** Catalogue names or indices; at least one full side must be visible (see SetupOptions). */
  requiredLandmarks: readonly LandmarkRef[];
  /** Pause when required landmarks have been missing for strictly longer than this. Default 1000 (FR-13). */
  lostAfterMs?: number;
}

export interface TrackingFrame {
  tMs: number;
  /** Primary pose this frame, null when none detected. */
  pose: Pose | null;
  /** Result of SetupChecker.update for the same frame. */
  setup: SetupStatus;
}

export interface TrackingUpdate {
  /** True while counting must be paused. */
  paused: boolean;
  reason: PauseReason | null;
  /** Events raised by this frame (edge-triggered, never repeated). */
  events: TrackingEvent[];
}

export class TrackingMonitor {
  private readonly requiredLandmarks: readonly number[];
  private readonly lostAfterMs: number;
  private missingSince: number | null = null;
  private reason: PauseReason | null = null;

  constructor(opts: TrackingOptions) {
    this.requiredLandmarks = toLandmarkIndices(opts.requiredLandmarks);
    this.lostAfterMs = opts.lostAfterMs ?? 1000;
  }

  update(frame: TrackingFrame): TrackingUpdate {
    const { tMs, pose, setup } = frame;
    const events: TrackingEvent[] = [];
    const onePerson = setup.items[0]?.ok ?? false;
    const presentNow = pose !== null && missingRequired(pose, this.requiredLandmarks).length === 0;

    if (presentNow) this.missingSince = null;
    else this.missingSince ??= tMs;

    // Setup items 2-4: landmarks, distance, orientation.
    const items24 = setup.items.slice(1, 4).every((i) => i.ok);

    if (this.reason === null) {
      if (!onePerson && pose !== null) {
        // A second pose candidate pauses at once (EC-1).
        this.reason = 'multiple-people';
        events.push({ type: 'multiple-people', tMs });
      } else if (this.missingSince !== null && tMs - this.missingSince > this.lostAfterMs) {
        this.reason = 'tracking-lost';
        events.push({ type: 'tracking-lost', tMs });
      }
    } else if (this.reason === 'multiple-people') {
      if (onePerson && items24) {
        this.reason = null;
        events.push({ type: 'tracking-resumed', tMs });
      }
    } else if (onePerson && items24) {
      this.reason = null;
      events.push({ type: 'tracking-resumed', tMs });
    }
    return { paused: this.reason !== null, reason: this.reason, events };
  }

  reset(): void {
    this.missingSince = null;
    this.reason = null;
  }
}

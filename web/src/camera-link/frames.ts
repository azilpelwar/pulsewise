// CR-4: a pose as it travels from a phone to the workout screen, and the phone's clock turned into this computer's.
import {
  FRAME_COORD_MAX,
  FRAME_COORD_MIN,
  FRAME_LANDMARKS,
  FRAME_SCALE,
  FRAME_VALUES,
  type LinkFrame,
} from '@shared/camera-link';
import type { Pose } from '@/vision/core';

const int = (v: number, lo: number, hi: number) =>
  Math.min(hi, Math.max(lo, Math.round((Number.isFinite(v) ? v : 0) * FRAME_SCALE)));

export function encodeFrame(f: {
  tMs: number;
  aspect: number;
  people: number;
  brightness: number | null;
  pose: Pose | null;
}): LinkFrame {
  return {
    ts: Math.max(0, Math.round(f.tMs)),
    a: Math.round(f.aspect * 10_000) / 10_000,
    n: Math.min(2, f.people),
    b: f.brightness === null ? null : int(f.brightness, 0, FRAME_SCALE),
    p:
      f.pose && f.pose.length === FRAME_LANDMARKS
        ? f.pose.flatMap((l) => [
            int(l.x, FRAME_COORD_MIN, FRAME_COORD_MAX),
            int(l.y, FRAME_COORD_MIN, FRAME_COORD_MAX),
            int(l.visibility, 0, FRAME_SCALE),
          ])
        : null,
  };
}

export interface DecodedFrame {
  aspect: number;
  brightness: number | null;
  pose: Pose | null;
  /** As many poses as people were seen: only the first person's points travel, the count is what matters (EC-1). */
  poses: Pose[];
}

export function decodeFrame(f: LinkFrame): DecodedFrame {
  const pose =
    f.p && f.p.length === FRAME_VALUES
      ? Array.from({ length: FRAME_LANDMARKS }, (_, i) => ({
          x: f.p![i * 3]! / FRAME_SCALE,
          y: f.p![i * 3 + 1]! / FRAME_SCALE,
          z: 0,
          visibility: f.p![i * 3 + 2]! / FRAME_SCALE,
        }))
      : null;
  return {
    aspect: f.a,
    brightness: f.b === null ? null : f.b / FRAME_SCALE,
    pose,
    poses: pose ? Array.from({ length: Math.max(1, f.n) }, () => pose) : [],
  };
}

/** Clocks drift apart by far less than this per frame; it lets the offset recover after a faster network turned slow. */
const DRIFT_MS = 0.05;

/**
 * Turns a phone's frame times into this computer's clock. Frames arrive unevenly over Wi-Fi, but their spacing on the
 * phone is what rep timing and the jerky-movement rule need: the smallest delay seen is taken as the real one.
 */
export class PhoneClock {
  private offset: number | null = null;
  private last = -Infinity;

  toLocal(ts: number, arrivedMs: number): number {
    const offset = arrivedMs - ts;
    // A phone page that was reloaded starts its clock again.
    const restarted = this.offset !== null && Math.abs(offset - this.offset) > 5000;
    this.offset = this.offset === null || restarted ? offset : Math.min(this.offset + DRIFT_MS, offset);
    this.last = Math.max(this.last, ts + this.offset);
    return this.last;
  }
}

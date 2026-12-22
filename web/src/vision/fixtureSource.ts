// Test-only landmark source (D-16, AC-5). `?landmarkSource=fixture` makes the Workout screen take its landmarks from
// here instead of the pose model: a person who stands still (setup check, calibration), then does N reps, then
// stands still again. The camera, the frame loop, the vision core and everything after them are the real ones, so an
// e2e run in a headless browser without a person or a GPU can complete a set. The synthetic poses come from the
// vision core's own test generators, which are loaded only when this source is asked for (never in a production build).
import type { ExerciseId } from '@shared/exercises';
import type { Pose } from './core';
import type { PoseDetector } from './landmarker';

type Synth = typeof import('./core/testing/synth');

interface BuildEnv {
  dev?: boolean;
  e2e?: string;
}

/** On only for `?landmarkSource=fixture` in a dev server or a build made with VITE_E2E=1 (D-16). */
export function fixtureEnabled(
  search: string,
  env: BuildEnv = { dev: import.meta.env.DEV, e2e: import.meta.env.VITE_E2E as string | undefined },
): boolean {
  if (!(env.dev || env.e2e === '1')) return false;
  return new URLSearchParams(search).get('landmarkSource') === 'fixture';
}

/** Reps the fixture person performs: `?fixtureReps=n`, 1..20, default 3. */
export function fixtureReps(search: string): number {
  const n = Number(new URLSearchParams(search).get('fixtureReps'));
  return Number.isInteger(n) && n >= 1 && n <= 20 ? n : 3;
}

/** `?fixtureView=front`: the person faces this camera and their knees cave in (CR-4). Squat only. */
export function fixtureView(search: string): 'side' | 'front' {
  return new URLSearchParams(search).get('fixtureView') === 'front' ? 'front' : 'side';
}

/** Timing of one rep, ms. Slow enough to stay under the jerky-movement limit (250 deg/s), quick enough for e2e. */
const SETTLE_MS = 500;
const RAMP_MS = 700;
const TOP_MS = 200;
const BOTTOM_MS = 150;
const PERIOD_MS = 2 * RAMP_MS + TOP_MS + BOTTOM_MS;

const smooth = (u: number) => u * u * (3 - 2 * u);

/** How far into a rep the person is, 0 = start position, 1 = deepest; and which rep (0-based); null when still. */
function repPhase(sinceMs: number, reps: number): { depth: number; rep: number } {
  const t = sinceMs - SETTLE_MS;
  if (t < 0) return { depth: 0, rep: 0 };
  const rep = Math.floor(t / PERIOD_MS);
  if (rep >= reps) return { depth: 0, rep: reps - 1 };
  const u = t - rep * PERIOD_MS;
  if (u < RAMP_MS) return { depth: smooth(u / RAMP_MS), rep };
  if (u < RAMP_MS + BOTTOM_MS) return { depth: 1, rep };
  if (u < 2 * RAMP_MS + BOTTOM_MS) return { depth: smooth(1 - (u - RAMP_MS - BOTTOM_MS) / RAMP_MS), rep };
  return { depth: 0, rep };
}

export class FixtureSource {
  private motionStart: number | null = null;
  private absent = false;

  private constructor(
    private readonly id: ExerciseId,
    private readonly reps: number,
    private readonly synth: Synth,
    private readonly view: 'side' | 'front',
  ) {}

  /** Loads the pose generators (a separate chunk, fetched only here). */
  static async create(
    id: ExerciseId,
    opts: { reps?: number; view?: 'side' | 'front' } = {},
  ): Promise<FixtureSource> {
    return new FixtureSource(id, opts.reps ?? 3, await import('./core/testing/synth'), opts.view ?? 'side');
  }

  /** The person starts moving at `tMs`; a second call restarts the motion (the next set). */
  startMotion(tMs: number): void {
    this.motionStart = tMs;
  }

  /** Back to standing still. */
  stopMotion(): void {
    this.motionStart = null;
  }

  /** Nobody in view (for the out-of-frame prompt). */
  setAbsent(absent: boolean): void {
    this.absent = absent;
  }

  poseAt(tMs: number): Pose | null {
    if (this.absent) return null;
    const { depth, rep } =
      this.motionStart === null ? { depth: 0, rep: 0 } : repPhase(tMs - this.motionStart, this.reps);
    const s = this.synth;
    if (this.view === 'front') return s.frontSquatPose({ depth, kneeRatio: 1.1 - 0.6 * depth });
    switch (this.id) {
      case 'squat':
        return s.squatPose({ knee: 175 - 85 * depth });
      case 'pushup':
        return s.pushupPose({ elbow: 170 - 90 * depth });
      case 'lunge':
        return s.lungePose({ depth, front: rep % 2 === 0 ? 'left' : 'right' });
      case 'glute_bridge':
        // Starts at the bottom (D-32): each rep is up and back down.
        return s.bridgePose({ hip: 120 + 65 * depth });
      case 'plank':
        return s.plankPose(180);
    }
  }

  /** A stand-in for the pose model: the frame loop and the rest of the screen cannot tell the difference. */
  asDetector(): PoseDetector {
    return {
      delegate: 'CPU',
      detect: (_video, timeMs) => this.poseAt(timeMs),
      detectAll: (_video, timeMs) => {
        const p = this.poseAt(timeMs);
        return p ? [p] : [];
      },
      close: () => undefined,
    };
  }
}

// @covers vision-core
import { describe, expect, it } from 'vitest';
import { getExercise } from '@shared/exercises';
import { HoldTimer, type HoldUpdate } from './holdTimer';
import { SetSession } from './setFlow';
import { ofType, runSession } from './testing/harness';
import { framesFrom, plankPose, profile } from './testing/synth';

const { min, max } = getExercise('plank')!.hold!;

/** Frames every 40 ms. `broken` lists [fromMs, toMsInclusive] spans of out-of-range form. */
function run(timer: HoldTimer, endMs: number, broken: [number, number][]) {
  const log: { tMs: number; u: HoldUpdate }[] = [];
  for (let t = 0; t <= endMs; t += 40) {
    const bad = broken.some(([a, b]) => t >= a && t <= b);
    log.push({ tMs: t, u: timer.update({ tMs: t, value: bad ? 150 : 180 }) });
  }
  return log;
}
const at = (log: ReturnType<typeof run>, tMs: number) => log.find((l) => l.tMs === tMs)!.u;

describe('HoldTimer', () => {
  it('pauses holds after more than 1 s of broken form', () => {
    const timer = new HoldTimer({ min, max });
    // 1.0 s break (25 frames, 2000..2960, form back at 3000), then a 1.2 s break (30 frames from 6000).
    const log = run(timer, 9000, [
      [2000, 2960],
      [6000, 7160],
    ]);

    expect(at(log, 40).state).toBe('idle'); // 3 good frames needed to start
    expect(at(log, 80).state).toBe('running');
    // Through the 1.0 s break the timer keeps running and counts that time.
    expect(at(log, 2960).state).toBe('running');
    expect(at(log, 3000).state).toBe('running');
    expect(at(log, 3000).holdMs).toBe(3000 - 80);
    // Second break: still running at 1.0 s, paused as soon as it is longer than 1 s.
    expect(at(log, 6960).state).toBe('running');
    expect(at(log, 7040).state).toBe('paused');
    expect(at(log, 7040).holdMs).toBe(7000 - 80);
    // Frozen while paused, including the frames of good form until the 3rd one.
    expect(at(log, 7200).holdMs).toBe(7000 - 80);
    expect(at(log, 7240).state).toBe('paused');
    expect(at(log, 7280).state).toBe('running');
    expect(at(log, 7320).holdMs).toBe(7000 - 80 + 40);

    const events = log.flatMap((l) => l.u.events.map((e) => e.type));
    expect(events).toEqual(['hold-started', 'hold-paused', 'hold-resumed']);
  });

  it('pauses at once when tracking is paused or lost', () => {
    const timer = new HoldTimer({ min, max });
    for (let t = 0; t <= 400; t += 40) timer.update({ tMs: t, value: 180 });
    expect(timer.update({ tMs: 440, value: 180, paused: true }).state).toBe('paused');
    // Missing value (landmarks not visible) is a break: grace of 1 s, then paused.
    const t2 = new HoldTimer({ min, max });
    for (let t = 0; t <= 400; t += 40) t2.update({ tMs: t, value: 180 });
    expect(t2.update({ tMs: 440, value: null }).state).toBe('running');
    expect(t2.update({ tMs: 1440, value: null }).state).toBe('running');
    expect(t2.update({ tMs: 1480, value: null }).state).toBe('paused');
  });

  it('runs through the set session on a synthetic plank', () => {
    const frames = framesFrom(profile(180, [{ hold: 1000 }]), () => plankPose(160.5));
    const session = new SetSession({ exercise: 'plank' });
    const out = runSession(session, frames);
    expect(ofType(out, 'hold-started')).toHaveLength(1);
    expect(session.state.holdState).toBe('running');
    expect(session.state.holdMs).toBeGreaterThan(800);
  });
});

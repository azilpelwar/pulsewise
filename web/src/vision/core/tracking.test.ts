// @covers vision-core
import { describe, expect, it } from 'vitest';
import { LM, type Pose } from './pose';
import { SetupChecker } from './setupCheck';
import { TrackingMonitor, type TrackingUpdate } from './tracking';
import { standingPose, withVisibility } from './testing/synth';

const REQUIRED = [LM.leftShoulder, LM.rightShoulder, LM.leftHip, LM.rightHip, LM.leftKnee, LM.leftAnkle];

function rig() {
  const checker = new SetupChecker({ requiredLandmarks: REQUIRED, orientation: 'side' });
  const monitor = new TrackingMonitor({ requiredLandmarks: REQUIRED });
  const good = standingPose({ view: 'side' });
  const lost = withVisibility(good, [LM.leftKnee, LM.rightKnee], 0.1);
  const step = (tMs: number, poses: Pose[]): TrackingUpdate => {
    const setup = checker.update({ tMs, poses, brightness: 0.5 });
    return monitor.update({ tMs, pose: poses[0] ?? null, setup });
  };
  return { good, lost, step };
}

describe('TrackingMonitor', () => {
  it('pauses after 1 s of lost tracking and resumes', () => {
    // 0.9 s missing, then back: no pause.
    let r = rig();
    r.step(0, [r.good]);
    expect(r.step(100, [r.lost]).paused).toBe(false);
    expect(r.step(1000, [r.lost]).paused).toBe(false); // 0.9 s
    const back = r.step(1050, [r.good]);
    expect(back.paused).toBe(false);
    expect(back.events).toEqual([]);

    // Exactly 1.0 s missing, then back: still no pause (D-21: strictly > 1 s).
    r = rig();
    r.step(0, [r.good]);
    r.step(100, [r.lost]);
    const exact = r.step(1100, [r.lost]);
    expect(exact.paused).toBe(false);
    expect(r.step(1133, [r.good]).events).toEqual([]);

    // 1.1 s missing: tracking-lost event, paused; resumes once items 2-4 pass again.
    r = rig();
    r.step(0, [r.good]);
    r.step(100, [r.lost]);
    const lost = r.step(1200, [r.lost]);
    expect(lost.paused).toBe(true);
    expect(lost.reason).toBe('tracking-lost');
    expect(lost.events).toEqual([{ type: 'tracking-lost', tMs: 1200 }]);
    // Still paused while frames stay bad; the event is not repeated.
    const still = r.step(1300, [r.lost]);
    expect(still.paused).toBe(true);
    expect(still.events).toEqual([]);
    const resumed = r.step(1400, [r.good]);
    expect(resumed.paused).toBe(false);
    expect(resumed.events).toEqual([{ type: 'tracking-resumed', tMs: 1400 }]);
  });

  it('pauses at once when a second person appears and resumes when they leave', () => {
    const r = rig();
    r.step(0, [r.good]);
    const two = r.step(100, [r.good, standingPose({ cx: 0.2 })]);
    expect(two.paused).toBe(true);
    expect(two.reason).toBe('multiple-people');
    expect(two.events).toEqual([{ type: 'multiple-people', tMs: 100 }]);
    const gone = r.step(200, [r.good]);
    expect(gone.paused).toBe(false);
    expect(gone.events).toEqual([{ type: 'tracking-resumed', tMs: 200 }]);
  });

  it('does not count a hidden far side as lost tracking in a side view', () => {
    const checker = new SetupChecker({ requiredLandmarks: REQUIRED, orientation: 'side' });
    const monitor = new TrackingMonitor({ requiredLandmarks: REQUIRED });
    const far = standingPose({ view: 'side', farSideVisibility: 0.2 });
    for (let t = 0; t <= 3000; t += 100) {
      const setup = checker.update({ tMs: t, poses: [far], brightness: 0.5 });
      const u = monitor.update({ tMs: t, pose: far, setup });
      expect(u.paused, `t=${t}`).toBe(false);
    }
  });
});

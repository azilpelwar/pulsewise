// @covers vision-core
import { describe, expect, it } from 'vitest';
import { Calibrator } from './calibration';
import { LM, type Pose } from './pose';
import { frameTimes, jittered, makeRng, shifted, standingPose, withVisibility } from './testing/synth';

const H = 0.8;
const base = standingPose({ view: 'front', heightFrac: H, cx: 0.4 });

describe('Calibrator', () => {
  it('calibrates after 2 s of stillness', () => {
    const c = new Calibrator();
    const rng = makeRng(3);
    let s = c.update(0, base);
    expect(s.state).toBe('holding');
    for (const t of frameTimes(0, 1900, 30).slice(1)) s = c.update(t, jittered(base, rng, 0.0005));
    expect(s.state).toBe('holding');
    expect(s.result).toBeNull();
    s = c.update(2000, base);
    expect(s.state).toBe('done');
    const r = s.result!;
    expect(r.segments.upperArm).toBeCloseTo(0.15 * H, 2);
    expect(r.segments.forearm).toBeCloseTo(0.13 * H, 2);
    expect(r.segments.torso).toBeCloseTo(0.3 * H, 2);
    expect(r.segments.thigh).toBeCloseTo(0.23 * H, 2);
    expect(r.segments.shin).toBeCloseTo(0.22 * H, 2);
    expect(r.hipCenter.x).toBeCloseTo(0.4, 2);
    expect(r.hipCenter.y).toBeCloseTo((1 - H) / 2 + 0.5 * H, 2);
  });

  it('resets the timer on movement and when landmarks go missing', () => {
    const c = new Calibrator();
    c.update(0, base);
    c.update(1500, base);
    expect(c.update(1600, shifted(base, 0.05, 0)).state).toBe('holding'); // moved: window restarts at 1600
    expect(c.update(3500, shifted(base, 0.05, 0)).state).toBe('holding'); // 1.9 s since restart
    expect(c.update(3600, shifted(base, 0.05, 0)).state).toBe('done');

    const d = new Calibrator();
    d.update(0, base);
    const hidden: Pose = withVisibility(base, [LM.leftKnee, LM.rightKnee], 0.1);
    expect(d.update(1000, hidden).state).toBe('waiting');
    expect(d.update(1100, null).state).toBe('waiting');
    expect(d.update(2500, base).state).toBe('holding');
  });

  it('reset starts over', () => {
    const c = new Calibrator();
    c.update(0, base);
    expect(c.update(2000, base).state).toBe('done');
    c.reset();
    expect(c.update(2100, base).state).toBe('holding');
  });

  it('calibrates from the visible side when the far side is at visibility 0.2', () => {
    const side = standingPose({ view: 'side', heightFrac: H, cx: 0.4, farSideVisibility: 0.2 });
    const c = new Calibrator();
    expect(c.update(0, side).state).toBe('holding');
    expect(c.update(1000, side).state).toBe('holding');
    const s = c.update(2000, side);
    expect(s.state).toBe('done');
    const r = s.result!;
    expect(r.segments.upperArm).toBeCloseTo(0.15 * H, 2);
    expect(r.segments.forearm).toBeCloseTo(0.13 * H, 2);
    expect(r.segments.torso).toBeCloseTo(0.3 * H, 2);
    expect(r.segments.thigh).toBeCloseTo(0.23 * H, 2);
    expect(r.segments.shin).toBeCloseTo(0.22 * H, 2);
    expect(r.hipCenter.x).toBeCloseTo(0.4, 1); // the near hip, a hair left of the body centre
    // A joint missing on both sides still blocks calibration.
    const d = new Calibrator();
    expect(d.update(0, withVisibility(side, [LM.leftWrist], 0.1)).state).toBe('waiting');
  });
});

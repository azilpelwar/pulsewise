// @covers Workout, PhoneCamera, camera-link
import { FRAME_COORD_MAX, FRAME_VALUES } from '@shared/camera-link';
import { describe, expect, it } from 'vitest';
import { squatPose } from '@/vision/core/testing/synth';
import { PhoneClock, decodeFrame, encodeFrame } from './frames';

const base = { tMs: 12.6, aspect: 9 / 16, people: 1, brightness: 0.4567, pose: squatPose({ knee: 120 }) };

describe('frames', () => {
  it('carries a pose there and back within a thousandth', () => {
    const wire = encodeFrame(base);
    expect(wire.p).toHaveLength(FRAME_VALUES);
    expect(wire.p!.every(Number.isInteger)).toBe(true);
    const back = decodeFrame(JSON.parse(JSON.stringify(wire)) as typeof wire);
    expect(back.aspect).toBeCloseTo(9 / 16, 3);
    expect(back.brightness).toBeCloseTo(0.457, 3);
    expect(back.poses).toHaveLength(1);
    back.pose!.forEach((l, i) => {
      expect(l.x).toBeCloseTo(base.pose[i]!.x, 2);
      expect(l.y).toBeCloseTo(base.pose[i]!.y, 2);
      expect(l.visibility).toBeCloseTo(base.pose[i]!.visibility, 2);
    });
  });

  it('says that nobody, or more than one person, is in view', () => {
    const none = decodeFrame(encodeFrame({ ...base, pose: null, people: 0, brightness: null }));
    expect(none).toMatchObject({ pose: null, poses: [], brightness: null });
    expect(decodeFrame(encodeFrame({ ...base, people: 5 })).poses).toHaveLength(2);
  });

  it('keeps values the server would refuse out of the message', () => {
    const pose = [...squatPose({ knee: 120 })];
    pose[0] = { ...pose[0]!, x: 99, y: NaN };
    const { p } = encodeFrame({ ...base, pose });
    expect(p!.slice(0, 2)).toEqual([FRAME_COORD_MAX, 0]);
  });
});

describe('PhoneClock', () => {
  it('keeps the phone’s own frame spacing when the network delivers unevenly', () => {
    const clock = new PhoneClock();
    const delays = [20, 90, 20, 60, 150, 20];
    const out = delays.map((d, i) => clock.toLocal(i * 50, 5000 + i * 50 + d));
    const steps = out.slice(1).map((t, i) => t - out[i]!);
    for (const s of steps) expect(s).toBeCloseTo(50, 0);
  });

  it('never runs backwards, and follows a phone page that started again', () => {
    const clock = new PhoneClock();
    const a = clock.toLocal(100_000, 1000);
    const b = clock.toLocal(100_050, 1010);
    expect(b).toBeGreaterThanOrEqual(a);
    expect(clock.toLocal(0, 9000)).toBe(9000);
    expect(clock.toLocal(50, 9050)).toBeCloseTo(9050, 0);
  });
});

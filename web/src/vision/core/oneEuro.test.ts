// @covers vision-core
import { describe, expect, it } from 'vitest';
import { OneEuroFilter } from './oneEuro';
import { frameTimes, gaussian, makeRng } from './testing/synth';

const variance = (xs: number[]) => {
  const m = xs.reduce((a, b) => a + b, 0) / xs.length;
  return xs.reduce((a, b) => a + (b - m) ** 2, 0) / xs.length;
};

describe('OneEuroFilter', () => {
  it('smooths jitter and follows steps', () => {
    const rng = makeRng(7);
    const f = new OneEuroFilter();
    const times = frameTimes(0, 10_000, 30);
    const raw: number[] = [];
    const out: number[] = [];
    for (const t of times) {
      const x = 0.5 + gaussian(rng, 0.005);
      raw.push(x);
      out.push(f.filter(x, t));
    }
    // Ignore the first second while the filter settles.
    const reduction = 1 - variance(out.slice(30)) / variance(raw.slice(30));
    expect(reduction).toBeGreaterThanOrEqual(0.8);

    // Step from 0.5 to 0.7 on noiseless data: within 3 frames the output is within 10% of the step.
    const g = new OneEuroFilter();
    const stepTimes = frameTimes(0, 2000, 30);
    let last = 0;
    let k = 0;
    for (const t of stepTimes) {
      const x = t < 1000 ? 0.5 : 0.7;
      last = g.filter(x, t);
      if (t >= 1000) {
        k += 1;
        if (k === 3) break;
      }
    }
    expect(Math.abs(0.7 - last)).toBeLessThanOrEqual(0.02);
  });

  it('is deterministic for the same timestamps and ignores non-increasing time', () => {
    const a = new OneEuroFilter();
    const b = new OneEuroFilter();
    expect(a.filter(1, 0)).toBe(1);
    expect(a.filter(2, 0)).toBe(1); // same timestamp: previous output
    expect(b.filter(1, 0)).toBe(1);
    expect(a.filter(2, 33)).toBe(b.filter(2, 33));
  });

  it('reset forgets history', () => {
    const f = new OneEuroFilter();
    f.filter(1, 0);
    f.filter(1, 33);
    f.reset();
    expect(f.filter(9, 100)).toBe(9);
  });
});

// @covers vision-core
import { describe, expect, it } from 'vitest';
import { CuePolicy, type SpokenCue } from './cuePolicy';

const warn = (id: string) => ({ id, text: `cue ${id}`, severity: 'warn' as const });
const stop = (id: string) => ({ id, text: `stop ${id}`, severity: 'stop' as const });

describe('CuePolicy', () => {
  it('paces cues per FR-24', () => {
    const policy = new CuePolicy();
    const spoken: SpokenCue[] = [];
    // Three different warn cues offered on every frame (25 fps) for a minute.
    for (let t = 0; t <= 60_000; t += 40) {
      for (const id of ['a', 'b', 'c']) {
        const s = policy.offer(warn(id), t);
        if (s) spoken.push(s);
      }
    }
    expect(spoken.length).toBeGreaterThan(10);
    for (let i = 1; i < spoken.length; i++) {
      expect(spoken[i]!.tMs - spoken[i - 1]!.tMs, `gap ${i}`).toBeGreaterThanOrEqual(3000);
    }
    for (const id of ['a', 'b', 'c']) {
      const times = spoken.filter((s) => s.id === id).map((s) => s.tMs);
      for (let i = 1; i < times.length; i++) expect(times[i]! - times[i - 1]!).toBeGreaterThanOrEqual(10_000);
    }
    expect(spoken.every((s) => !s.interrupt && s.kind === 'cue')).toBe(true);

    // The same cue alone: once per 10 s (boundary included).
    const p2 = new CuePolicy();
    expect(p2.offer(warn('x'), 0)?.text).toBe('cue x');
    expect(p2.offer(warn('x'), 9_999)).toBeNull();
    expect(p2.offer(warn('x'), 10_000)?.text).toBe('cue x');

    // A different cue 2.9 s after one is dropped, at 3.0 s it is spoken.
    const p3 = new CuePolicy();
    p3.offer(warn('x'), 0);
    expect(p3.offer(warn('y'), 2_900)).toBeNull();
    expect(p3.offer(warn('y'), 3_000)).not.toBeNull();

    // Stop cues interrupt whatever is playing and ignore both limits.
    const p4 = new CuePolicy();
    p4.offer(warn('x'), 0);
    const s = p4.offer(stop('jerky'), 500);
    expect(s).toMatchObject({ text: 'stop jerky', interrupt: true, kind: 'cue' });
    expect(p4.offer(stop('jerky'), 600)?.interrupt).toBe(true);
    // ...and they use up the 3 s slot for warnings.
    expect(p4.offer(warn('z'), 1_000)).toBeNull();
  });

  it('speaks rep numbers on every completed rep unless turned off', () => {
    const policy = new CuePolicy();
    policy.offer(warn('x'), 0);
    expect(policy.repCompleted(1, 100)).toMatchObject({ kind: 'rep', text: '1', interrupt: false });
    expect(policy.repCompleted(2, 200)?.text).toBe('2'); // not held back by the cue pacing
    expect(policy.offer(warn('y'), 3_000)).not.toBeNull(); // and does not use up the cue slot
    policy.setRepVoice(false);
    expect(policy.repCompleted(3, 5_000)).toBeNull();
    expect(new CuePolicy({ repVoice: false }).repCompleted(1, 0)).toBeNull();
  });
});

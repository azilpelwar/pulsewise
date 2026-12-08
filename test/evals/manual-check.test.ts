// @covers evals
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

describe('manual performance check', () => {
  it('documents the manual performance check', () => {
    const readme = readFileSync(new URL('../../README.md', import.meta.url), 'utf8');
    const start = readme.indexOf('Manual FPS and latency check');
    expect(start).toBeGreaterThan(-1);
    const next = readme.slice(start).search(/\n#{1,6} /);
    const section = next < 0 ? readme.slice(start) : readme.slice(start, start + next);
    const steps = section.match(/^[1-5]\. /gm) ?? [];
    expect(steps).toHaveLength(5);
    // the numbers to record and their targets (NFR-2, NFR-3)
    for (const needle of [
      'NFR-2',
      'NFR-3',
      'median FPS',
      '24 FPS',
      'inference',
      '40 ms',
      '100 ms',
      '1 s',
      'lite',
      'docs/SPEC-AUDIT.md',
    ]) {
      expect(section).toContain(needle);
    }
  });
});

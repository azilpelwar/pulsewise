// @covers vision-core
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { angles } from './angles';
import {
  LM,
  VISIBILITY_MIN,
  isVisible,
  missingLandmarks,
  mirrorPoint,
  smoothPose,
  PoseSmoother,
  visiblePoint,
} from './pose';
import { horizontalPose, jittered, makeRng, standingPose, withVisibility } from './testing/synth';

describe('pose helpers', () => {
  it('treats low-visibility landmarks as missing', () => {
    expect(VISIBILITY_MIN).toBe(0.5);
    const base = standingPose({ view: 'front' });
    const pose = withVisibility(base, [LM.leftKnee], 0.49);
    expect(isVisible(pose[LM.leftKnee])).toBe(false);
    expect(visiblePoint(pose, LM.leftKnee)).toBeNull();
    expect(visiblePoint(withVisibility(base, [LM.leftKnee], 0.5), LM.leftKnee)).not.toBeNull();
    expect(missingLandmarks(pose, [LM.leftHip, LM.leftKnee, LM.leftAnkle])).toEqual([LM.leftKnee]);
    // Angles that need the missing landmark are null, the others still work.
    const a = angles(pose);
    expect(a.leftKnee).toBeNull();
    expect(a.leftHip).toBeNull();
    expect(a.rightKnee).not.toBeNull();
    // The smoother passes a missing landmark through untouched (no filtering of invisible data).
    const s = new PoseSmoother();
    const out = smoothPose(s, pose, 0);
    expect(out[LM.leftKnee]?.visibility).toBe(0.49);
  });

  it('keeps maths unmirrored', () => {
    const raw = standingPose({ view: 'front', cx: 0.3 });
    const before = JSON.stringify(raw);
    // The pipeline: smooth over several frames of the same (jittered) raw pose, then measure angles.
    const rng = makeRng(11);
    const smoother = new PoseSmoother();
    let smoothed = smoothPose(smoother, raw, 0);
    for (let i = 1; i <= 8; i++) smoothed = smoothPose(smoother, jittered(raw, rng, 0.0005), i * 33);
    // Smoothed x stays at the raw x (cx = 0.3), never at the mirrored 1 - x (0.7).
    for (const i of [LM.leftShoulder, LM.rightShoulder, LM.leftHip, LM.rightKnee, LM.leftAnkle]) {
      expect(Math.abs(smoothed[i]!.x - raw[i]!.x)).toBeLessThan(0.003);
      expect(Math.abs(smoothed[i]!.x - (1 - raw[i]!.x))).toBeGreaterThan(0.1);
    }
    // Angles from the pipeline equal angles from the raw landmarks; angles from a mirrored copy of x are
    // measured on a different (flipped) pose, so a signed body line would differ: prove the pipeline is the raw one.
    const fromPipeline = angles(smoothed);
    const fromRaw = angles(raw);
    for (const k of ['leftKnee', 'rightKnee', 'leftHip', 'leftElbow', 'torsoFromVertical'] as const) {
      expect(Math.abs(fromPipeline[k]! - fromRaw[k]!)).toBeLessThan(1);
    }
    // A side-on pose leaning right keeps its handedness through the pipeline: signed bodyLine is not flipped.
    const lean = horizontalPose({ hipOffset: -0.1 });
    const leanSmoothed = smoothPose(new PoseSmoother(), lean, 0);
    expect(angles(leanSmoothed).bodyLine).toBeCloseTo(angles(lean).bodyLine!, 6);
    expect(angles(lean).bodyLine).toBeGreaterThan(195);
    // mirrorPoint is a draw-only transform: pure, never mutates, and its output is not what the maths consume.
    const m = mirrorPoint({ x: 0.3, y: 0.4 });
    expect(m).toEqual({ x: 0.7, y: 0.4 });
    expect(mirrorPoint(m).x).toBeCloseTo(0.3, 12);
    expect(JSON.stringify(raw)).toBe(before);
    for (const file of ['angles', 'calibration', 'setupCheck', 'tracking', 'ghost']) {
      const src = readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), `${file}.ts`), 'utf8');
      expect(src, `${file}.ts must not mirror`).not.toMatch(/mirrorPoint|1\s*-\s*\w+\.x\b/);
    }
  });
});

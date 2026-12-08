import { describe, expect, it } from 'vitest';
import {
  EXERCISES,
  getExercise,
  type AnchorJoint,
  type ExerciseDefinition,
  type LandmarkName,
} from '@shared/exercises';
import { LANDMARK_COUNT, LANDMARK_INDEX, LM, buildGhost, toLandmarkIndices, type Ghost } from './core';
import apiResponse from './fixtures/exercises-response.json';

const segments = { upperArm: 0.15, forearm: 0.12, torso: 0.3, thigh: 0.2, shin: 0.2 };
const PHASES = ['top', 'bottom'] as const;

const ghostOf = (e: ExerciseDefinition, phase: (typeof PHASES)[number], facing: 1 | -1 = 1): Ghost =>
  buildGhost({
    segments,
    keyframe: e.keyframes[phase],
    anchor: { x: 0.5, y: 0.6 },
    anchorJoint: e.anchor,
    facing,
  });

/** Degrees between hip->shoulder and straight up. */
const torsoFromVertical = (g: Ghost) =>
  (Math.atan2(Math.abs(g.joints.shoulder.x - g.joints.hip.x), g.joints.hip.y - g.joints.shoulder.y) * 180) /
  Math.PI;

describe('exercise catalogue', () => {
  it('uses the same catalogue as the API', () => {
    expect(JSON.parse(JSON.stringify({ items: EXERCISES }))).toEqual(apiResponse);
    expect(getExercise('plank')?.mode).toBe('hold');
    expect(EXERCISES.map((e) => e.id)).toEqual(['squat', 'pushup', 'lunge', 'glute_bridge', 'plank']);
  });

  it('flags alternating and bottom-start exercises in the catalogue', () => {
    expect(EXERCISES.filter((e) => e.alternating).map((e) => e.id)).toEqual(['lunge']);
    expect(EXERCISES.filter((e) => e.startsAt === 'bottom').map((e) => e.id)).toEqual(['glute_bridge']);
    expect(EXERCISES.filter((e) => e.startsAt !== undefined && e.startsAt !== 'bottom')).toEqual([]);
  });

  it('keeps the SPEC FR-15 squat keyframe values exactly', () => {
    expect(getExercise('squat')?.keyframes.bottom).toMatchObject({ knee: 90, hip: 80, torsoLean: 40 });
  });
});

describe('catalogue keyframes drive the ghost', () => {
  it('builds a finite ghost for every exercise and both phases, with the anchor joint pinned', () => {
    for (const e of EXERCISES) {
      for (const phase of PHASES) {
        const g = ghostOf(e, phase);
        for (const p of Object.values(g.joints)) {
          expect(Number.isFinite(p.x) && Number.isFinite(p.y), `${e.id} ${phase}`).toBe(true);
        }
        expect(g.joints[e.anchor], `${e.id} ${phase} anchor`).toEqual({ x: 0.5, y: 0.6 });
      }
    }
  });

  it('draws plank and push-up near horizontal, squat and lunge tops upright', () => {
    for (const id of ['plank', 'pushup', 'glute_bridge'] as const) {
      for (const phase of PHASES) {
        const t = torsoFromVertical(ghostOf(getExercise(id)!, phase));
        expect(t, `${id} ${phase}`).toBeGreaterThan(75);
        expect(t, `${id} ${phase}`).toBeLessThan(115);
      }
    }
    for (const id of ['squat', 'lunge'] as const) {
      expect(torsoFromVertical(ghostOf(getExercise(id)!, 'top')), id).toBeLessThan(15);
    }
    expect(torsoFromVertical(ghostOf(getExercise('squat')!, 'bottom'))).toBeCloseTo(40, 3);
  });

  it('lays plank and push-up legs out behind the hips, level with the torso', () => {
    for (const id of ['plank', 'pushup'] as const) {
      const g = ghostOf(getExercise(id)!, 'top');
      expect(g.joints.ankle.x).toBeLessThan(g.joints.hip.x);
      expect(Math.abs(g.joints.ankle.y - g.joints.hip.y)).toBeLessThan(0.02);
      expect(Math.abs(g.joints.shoulder.y - g.joints.hip.y)).toBeLessThan(0.02);
    }
  });

  it('lifts the glute bridge hips toward the shoulder-knee line at the top, knees above the hips', () => {
    const e = getExercise('glute_bridge')!;
    const top = ghostOf(e, 'top');
    const bottom = ghostOf(e, 'bottom');
    expect(top.joints.knee.y).toBeLessThan(top.joints.hip.y);
    expect(bottom.joints.knee.y).toBeLessThan(bottom.joints.hip.y);
    // Feet stay on the floor under the knees.
    expect(Math.abs(top.joints.ankle.x - top.joints.knee.x)).toBeLessThan(0.02);
    expect(top.joints.ankle.y).toBeGreaterThan(top.joints.knee.y);
    // Hips (anchor = ankle) are higher at the top than at the bottom.
    expect(top.joints.hip.y).toBeLessThan(bottom.joints.hip.y);
  });

  it('mirrors for a user facing image-left', () => {
    for (const e of EXERCISES) {
      const r = ghostOf(e, 'bottom', 1);
      const l = ghostOf(e, 'bottom', -1);
      expect(l.joints.shoulder.x - 0.5).toBeCloseTo(-(r.joints.shoulder.x - 0.5), 6);
      expect(l.joints.shoulder.y).toBeCloseTo(r.joints.shoulder.y, 6);
    }
  });

  it('accepts every anchor the catalogue uses', () => {
    const anchors = new Set<AnchorJoint>(EXERCISES.map((e) => e.anchor));
    expect([...anchors].sort()).toEqual(['ankle', 'hip', 'wrist']);
    for (const anchor of anchors) {
      const g = buildGhost({ segments, keyframe: {}, anchor: { x: 0.3, y: 0.4 }, anchorJoint: anchor });
      expect(g.joints[anchor]).toEqual({ x: 0.3, y: 0.4 });
    }
  });
});

describe('catalogue landmarks map to core indices', () => {
  it('has an index for each of the 33 MediaPipe landmarks', () => {
    const idx = Object.values(LANDMARK_INDEX);
    expect(idx).toHaveLength(LANDMARK_COUNT);
    expect([...idx].sort((a, b) => a - b)).toEqual(Array.from({ length: 33 }, (_, i) => i));
    expect(LANDMARK_INDEX.left_heel).toBe(29);
    expect(LANDMARK_INDEX.right_heel).toBe(30);
    expect(LANDMARK_INDEX.left_foot_index).toBe(31);
    expect(LANDMARK_INDEX.right_foot_index).toBe(32);
    expect(LANDMARK_INDEX.left_shoulder).toBe(LM.leftShoulder);
    expect(LANDMARK_INDEX.right_ankle).toBe(LM.rightAnkle);
    expect(LM.leftHeel).toBe(29);
    expect(LM.rightFootIndex).toBe(32);
  });

  it('converts every requiredLandmarks entry, including the knees-down variant', () => {
    for (const e of EXERCISES) {
      const lists: LandmarkName[][] = [e.requiredLandmarks];
      if (e.variants) lists.push(e.variants.knees.requiredLandmarks);
      for (const names of lists) {
        const out = toLandmarkIndices(names);
        expect(out).toHaveLength(names.length);
        names.forEach((n, i) => {
          expect(LANDMARK_INDEX[n], `${e.id} ${n}`).toBeTypeOf('number');
          expect(out[i]).toBe(LANDMARK_INDEX[n]);
        });
      }
    }
  });
});

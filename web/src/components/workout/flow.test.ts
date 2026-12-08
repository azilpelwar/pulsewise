// @covers Workout, sessions, coach
import { describe, expect, it } from 'vitest';
import type { PlanBlock, Recommendation } from '@/api/types';
import { afterSet, locateProgress } from './flow';

const blocks: PlanBlock[] = [
  { exerciseId: 'squat', sets: 3, targetReps: 10, restSeconds: 60 },
  { exerciseId: 'plank', sets: 2, targetSeconds: 30, restSeconds: 45 },
];
const rec = (over: Partial<Recommendation> = {}): Recommendation => ({
  action: 'continue',
  targetReps: 11,
  restSeconds: 70,
  message: 'ok',
  clamped: false,
  clampedBy: [],
  source: 'rules',
  ...over,
});

describe('locateProgress', () => {
  it('starts at the first set of the first block', () => {
    expect(locateProgress(blocks, [], [])).toEqual({
      blockIndex: 0,
      setNumber: 1,
      target: { reps: 10 },
    });
  });

  it('resumes after the sets already saved, with the last recommended target', () => {
    const sets = [
      { exerciseId: 'squat', setNumber: 1, pain: 'none' as const, recommendation: rec({ targetReps: 12 }) },
      { exerciseId: 'squat', setNumber: 2, pain: 'none' as const, recommendation: rec({ targetReps: 13 }) },
    ];
    expect(locateProgress(blocks, sets, [])).toEqual({ blockIndex: 0, setNumber: 3, target: { reps: 13 } });
  });

  it('counts sets waiting in the offline queue, and moves to the next block when one is complete', () => {
    const sets = [1, 2, 3].map((n) => ({ exerciseId: 'squat', setNumber: n }));
    expect(locateProgress(blocks, sets, [])).toEqual({
      blockIndex: 1,
      setNumber: 1,
      target: { seconds: 30 },
    });
    expect(
      locateProgress(
        blocks,
        [{ exerciseId: 'squat', setNumber: 1 }],
        [
          { exerciseId: 'squat', setNumber: 2 },
          { exerciseId: 'squat', setNumber: 3 },
        ],
      ),
    ).toMatchObject({ blockIndex: 1, setNumber: 1 });
  });

  it('skips an exercise that was stopped for pain', () => {
    const sets = [{ exerciseId: 'squat', setNumber: 1, pain: 'pain' as const }];
    expect(locateProgress(blocks, sets, [])).toMatchObject({ blockIndex: 1, setNumber: 1 });
    const stopped = [{ exerciseId: 'squat', setNumber: 1, recommendation: rec({ action: 'stop_exercise' }) }];
    expect(locateProgress(blocks, stopped, [])).toMatchObject({ blockIndex: 1, setNumber: 1 });
  });

  it('skips an exercise whose queued (not yet saved) set was answered with pain', () => {
    const pending = [{ exerciseId: 'squat', setNumber: 1, pain: 'pain' }];
    expect(locateProgress(blocks, [], pending)).toMatchObject({ blockIndex: 1, setNumber: 1 });
    const mild = [{ exerciseId: 'squat', setNumber: 1, pain: 'mild_discomfort' }];
    expect(locateProgress(blocks, [], mild)).toMatchObject({ blockIndex: 0, setNumber: 2 });
  });

  it('returns null when everything is done', () => {
    const sets = [
      ...[1, 2, 3].map((n) => ({ exerciseId: 'squat', setNumber: n })),
      ...[1, 2].map((n) => ({ exerciseId: 'plank', setNumber: n })),
    ];
    expect(locateProgress(blocks, sets, [])).toBeNull();
  });
});

describe('afterSet', () => {
  it('goes to the next set with the recommended target and rest', () => {
    expect(afterSet(blocks, 0, 1, rec(), 'none')).toEqual({
      blockIndex: 0,
      setNumber: 2,
      target: { reps: 11 },
      restSeconds: 70,
      newExercise: false,
    });
  });

  it('falls back to the plan block when there is no recommendation', () => {
    expect(afterSet(blocks, 0, 1, null, 'none')).toEqual({
      blockIndex: 0,
      setNumber: 2,
      target: { reps: 10 },
      restSeconds: 60,
      newExercise: false,
    });
  });

  it('uses seconds for a hold', () => {
    expect(afterSet(blocks, 1, 1, rec({ targetReps: undefined, targetSeconds: 35 }), 'none')).toMatchObject({
      blockIndex: 1,
      setNumber: 2,
      target: { seconds: 35 },
    });
  });

  it('moves to the next exercise after the last set, and ends after the last block', () => {
    expect(afterSet(blocks, 0, 3, null, 'none')).toEqual({
      blockIndex: 1,
      setNumber: 1,
      target: { seconds: 30 },
      restSeconds: 60,
      newExercise: true,
    });
    expect(afterSet(blocks, 1, 2, null, 'none')).toBeNull();
  });

  it('skips the rest of an exercise after pain or a stop recommendation (FR-31)', () => {
    expect(afterSet(blocks, 0, 1, null, 'pain')).toMatchObject({
      blockIndex: 1,
      setNumber: 1,
      newExercise: true,
    });
    expect(
      afterSet(blocks, 0, 2, rec({ action: 'stop_exercise', targetReps: undefined }), 'none'),
    ).toMatchObject({
      blockIndex: 1,
      setNumber: 1,
      newExercise: true,
    });
    expect(afterSet(blocks, 1, 1, null, 'pain')).toBeNull();
  });
});

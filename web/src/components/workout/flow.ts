// Where the user is in the plan: which block and set comes next, with what target and rest (FR-27, FR-30, FR-31).
// Pure, so it is tested without the screen.
import type { Pain, PlanBlock, Recommendation } from '@/api/types';

export interface Target {
  reps?: number;
  seconds?: number;
}

export interface Position {
  blockIndex: number;
  setNumber: number;
  target: Target;
}

export interface Advance extends Position {
  restSeconds: number;
  /** The next set belongs to another exercise: show its intro first (FR-39). */
  newExercise: boolean;
}

/** A recommendation as stored on a set log (the screen reads only these fields from it). */
interface StoredRecommendation {
  action: string;
  targetReps?: number;
  targetSeconds?: number;
}

interface LoggedSet {
  exerciseId: string;
  setNumber: number;
  pain?: string;
  recommendation?: StoredRecommendation | null;
}

const blockTarget = (b: PlanBlock): Target =>
  b.targetSeconds !== undefined ? { seconds: b.targetSeconds } : { reps: b.targetReps };

const recTarget = (
  r: Pick<StoredRecommendation, 'targetReps' | 'targetSeconds'> | null | undefined,
): Target | null =>
  r?.targetSeconds !== undefined
    ? { seconds: r.targetSeconds }
    : r?.targetReps !== undefined
      ? { reps: r.targetReps }
      : null;

const stopped = (pain: string | undefined, r: { action: string } | null | undefined) =>
  pain === 'pain' || r?.action === 'stop_exercise';

/**
 * The first set not yet done: sets saved on the server and sets waiting in the offline queue both count, and an
 * exercise stopped for pain is skipped. Null when the whole session is done.
 */
export function locateProgress(
  blocks: readonly PlanBlock[],
  saved: readonly LoggedSet[],
  pending: readonly { exerciseId: string; setNumber: number; pain?: string }[],
): Position | null {
  for (let i = 0; i < blocks.length; i++) {
    const block = blocks[i]!;
    const mine = saved.filter((s) => s.exerciseId === block.exerciseId);
    if (mine.some((s) => stopped(s.pain, s.recommendation))) continue;
    // A queued set answered with pain stops the exercise too, though the server has not heard of it yet.
    if (pending.some((p) => p.exerciseId === block.exerciseId && stopped(p.pain, null))) continue;
    const numbers = [...mine, ...pending.filter((p) => p.exerciseId === block.exerciseId)].map(
      (s) => s.setNumber,
    );
    const last = numbers.length ? Math.max(...numbers) : 0;
    if (last >= block.sets) continue;
    const previous = mine.find((s) => s.setNumber === last);
    return {
      blockIndex: i,
      setNumber: last + 1,
      target: recTarget(previous?.recommendation) ?? blockTarget(block),
    };
  }
  return null;
}

/** What comes after set `setNumber` of block `blockIndex`: null when that was the last set of the session. */
export function afterSet(
  blocks: readonly PlanBlock[],
  blockIndex: number,
  setNumber: number,
  recommendation: Recommendation | null,
  pain: Pain,
): Advance | null {
  const block = blocks[blockIndex]!;
  if (!stopped(pain, recommendation) && setNumber < block.sets) {
    return {
      blockIndex,
      setNumber: setNumber + 1,
      target: recTarget(recommendation) ?? blockTarget(block),
      restSeconds: recommendation?.restSeconds ?? block.restSeconds,
      newExercise: false,
    };
  }
  const next = blocks[blockIndex + 1];
  if (!next) return null;
  return {
    blockIndex: blockIndex + 1,
    setNumber: 1,
    target: blockTarget(next),
    restSeconds: block.restSeconds,
    newExercise: true,
  };
}

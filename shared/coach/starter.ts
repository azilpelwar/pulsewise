import type { ExerciseId } from '../exercises/types.js';

export interface StarterBlock {
  exerciseId: ExerciseId;
  sets: number;
  targetReps?: number;
  targetSeconds?: number;
  restSeconds: number;
}

/** Built-in guest session (CR-1.7): FR-5 exercises only, every target and rest inside the FR-31 bounds. */
export const STARTER_SESSION: readonly StarterBlock[] = [
  { exerciseId: 'squat', sets: 3, targetReps: 8, restSeconds: 60 },
  { exerciseId: 'glute_bridge', sets: 3, targetReps: 10, restSeconds: 60 },
  { exerciseId: 'pushup', sets: 2, targetReps: 6, restSeconds: 60 },
  { exerciseId: 'plank', sets: 2, targetSeconds: 20, restSeconds: 60 },
];

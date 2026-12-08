// Plain types for the shared coach logic (CR-1.7). No runtime imports: read by the API (src/) and by web/ (@shared).
import type { ExerciseId } from '../exercises/types.js';

export type Pain = 'none' | 'mild_discomfort' | 'pain';
export type Experience = 'beginner' | 'returning';

/** FR-5: plank is a hold (seconds), the rest are reps. */
export const exerciseMode = (id: ExerciseId): 'reps' | 'hold' => (id === 'plank' ? 'hold' : 'reps');

export interface NextSetInput {
  exerciseId: ExerciseId;
  setNumber: number;
  targetReps?: number | undefined;
  targetSeconds?: number | undefined;
  repsDone: number;
  holdSeconds?: number | undefined;
  partialReps: number;
  topFormIssue: string | null;
  /** Reps on which the top form rule fired, when known. */
  ruleFiredReps?: number | undefined;
  rpe: number;
  pain: Pain;
  experience: Experience;
}

export interface NextSetOutput {
  action: 'continue' | 'stop_exercise';
  targetReps?: number | undefined;
  targetSeconds?: number | undefined;
  restSeconds?: number | undefined;
  message: string;
}

export interface SummarySet {
  exerciseId: ExerciseId;
  setNumber: number;
  targetReps?: number | undefined;
  targetSeconds?: number | undefined;
  repsDone: number;
  holdSeconds?: number | undefined;
  partialReps: number;
  topFormIssue: string | null;
  rpe: number;
  pain: Pain;
}
export interface SummaryInput {
  sets: SummarySet[];
}
export interface SummaryOutput {
  bullets: string[];
}

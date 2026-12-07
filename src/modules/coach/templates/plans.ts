/**
 * Built-in template plans per goal (FR-28 fallback, D-7). Pure data: the rules provider turns these into a 4-week
 * plan for any daysPerWeek / sessionMinutes. Volumes are beginner level and grow at most 20% week over week.
 */
import type { ExerciseId, Goal } from '../schemas.js';

export interface TemplateBlock {
  exerciseId: ExerciseId;
  sets: number;
  /** Week 1 target: reps, or seconds for plank. */
  base: number;
  restSeconds: number;
}

export const PLAN_TEMPLATES: Record<Goal, readonly TemplateBlock[]> = {
  general_fitness: [
    { exerciseId: 'squat', sets: 2, base: 8, restSeconds: 60 },
    { exerciseId: 'pushup', sets: 2, base: 6, restSeconds: 60 },
    { exerciseId: 'glute_bridge', sets: 2, base: 10, restSeconds: 45 },
    { exerciseId: 'plank', sets: 2, base: 20, restSeconds: 60 },
    { exerciseId: 'lunge', sets: 2, base: 6, restSeconds: 60 },
  ],
  strength: [
    { exerciseId: 'squat', sets: 3, base: 8, restSeconds: 90 },
    { exerciseId: 'pushup', sets: 3, base: 6, restSeconds: 90 },
    { exerciseId: 'lunge', sets: 3, base: 6, restSeconds: 90 },
    { exerciseId: 'glute_bridge', sets: 3, base: 10, restSeconds: 60 },
    { exerciseId: 'plank', sets: 3, base: 20, restSeconds: 60 },
  ],
  mobility: [
    { exerciseId: 'glute_bridge', sets: 2, base: 8, restSeconds: 45 },
    { exerciseId: 'squat', sets: 2, base: 6, restSeconds: 45 },
    { exerciseId: 'plank', sets: 2, base: 15, restSeconds: 45 },
    { exerciseId: 'lunge', sets: 2, base: 5, restSeconds: 45 },
    { exerciseId: 'pushup', sets: 2, base: 5, restSeconds: 60 },
  ],
};

/** Week multipliers (each step at most +20%). */
export const WEEK_FACTORS = [1, 1.1, 1.2, 1.2] as const;

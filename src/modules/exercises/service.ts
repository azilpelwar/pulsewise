import { EXERCISES } from '../../../shared/exercises/index.js';
import type { ExerciseDefinition } from '../../../shared/exercises/index.js';

/** The catalogue in FR-5 order: the same module object the web build imports (FR-41). */
export function listExercises(): { items: ExerciseDefinition[] } {
  return { items: EXERCISES };
}

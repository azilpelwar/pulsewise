import { z } from 'zod';
import type { ExerciseDefinition } from '../../../shared/exercises/index.js';

/** Response of GET /api/exercises. The catalogue is served as-is (FR-41), so the definitions pass through untouched. */
export const exercisesResponse = z.object({ items: z.array(z.custom<ExerciseDefinition>()) });

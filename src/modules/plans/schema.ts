import { z } from 'zod';
import { ExerciseId, Goal } from '../coach/schemas.js';

export const planBlock = z.object({
  exerciseId: ExerciseId,
  sets: z.number().int(),
  targetReps: z.number().int().optional(),
  targetSeconds: z.number().int().optional(),
  restSeconds: z.number().int(),
});
export type PlanBlock = z.infer<typeof planBlock>;

export const planWeeks = z.array(
  z.object({
    week: z.number().int(),
    sessions: z.array(z.object({ index: z.number().int(), blocks: z.array(planBlock) })),
  }),
);
export type PlanWeeks = z.infer<typeof planWeeks>;

export const planResponse = z.object({
  id: z.uuid(),
  source: z.string(),
  goal: Goal,
  createdAt: z.string(),
  progress: z.object({
    currentWeek: z.number().int(),
    todaySessionIndex: z.number().int().nullable(),
  }),
  weeks: planWeeks,
});
export type Plan = z.infer<typeof planResponse>;
export type PlanProgress = Plan['progress'];

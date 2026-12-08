import { z } from 'zod';

/** The 7 readiness questions of FR-3, in the order the notice asks them. */
export const ANSWER_KEYS = [
  'heartCondition',
  'chestPain',
  'dizziness',
  'boneJointProblem',
  'bloodPressureMedication',
  'otherReason',
  'pregnant',
] as const;

export const answersSchema = z.object({
  heartCondition: z.boolean(),
  chestPain: z.boolean(),
  dizziness: z.boolean(),
  boneJointProblem: z.boolean(),
  bloodPressureMedication: z.boolean(),
  otherReason: z.boolean(),
  pregnant: z.boolean(),
});
export type Answers = z.infer<typeof answersSchema>;

export const safetyBody = z.object({
  accepted: z.literal(true),
  answers: answersSchema,
  clearanceAcknowledged: z.boolean().optional().default(false),
});
export type SafetyBody = z.infer<typeof safetyBody>;

export const safetyResponse = z.object({
  safetyAcceptedAt: z.string(),
  anyYes: z.boolean(),
  clearanceAcknowledged: z.boolean(),
});
export type SafetyResult = z.infer<typeof safetyResponse>;

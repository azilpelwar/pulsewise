import { z } from 'zod';
import { allRules, EXERCISES } from '../../../shared/exercises/index.js';
import { planBlock } from '../plans/schema.js';

const EXERCISE_IDS = EXERCISES.map((e) => e.id) as [string, ...string[]];
const RULE_IDS = [...new Set(EXERCISES.flatMap((e) => allRules(e).map((r) => r.id)))] as [
  string,
  ...string[],
];
const rulesOf = (exerciseId: string) =>
  new Set(EXERCISES.filter((e) => e.id === exerciseId).flatMap((e) => allRules(e).map((r) => r.id)));
const modeOf = (exerciseId: string) => EXERCISES.find((e) => e.id === exerciseId)?.mode;

export const exerciseIdSchema = z.enum(EXERCISE_IDS);
const ruleId = z.enum(RULE_IDS);
const count200 = z.number().int().min(0).max(200);

/** Limits of docs/API.md POST /api/sessions/:id/sets (API-12, AB-7). Unknown fields are stripped. */
export const setLogBody = z
  .object({
    exerciseId: exerciseIdSchema,
    setNumber: z.number().int().min(1).max(5),
    targetReps: z.number().int().min(3).max(20).optional(),
    targetSeconds: z.number().int().min(10).max(90).optional(),
    repsDone: count200,
    repsLeft: count200.nullable().optional(),
    repsRight: count200.nullable().optional(),
    partialReps: count200,
    holdSeconds: z.number().int().min(0).max(600),
    avgRepMs: z.number().int().min(0).max(60000),
    topFormIssue: ruleId.nullable(),
    reps: z
      .array(
        z.object({
          durationMs: z.number().min(0).max(600_000),
          minAngle: z.number().min(0).max(360),
          maxAngle: z.number().min(0).max(360),
          rules: z.array(ruleId).max(12),
        }),
      )
      .max(200),
    rpe: z.number().int().min(1).max(10),
    pain: z.enum(['none', 'mild_discomfort', 'pain']),
  })
  .superRefine((b, ctx) => {
    const mode = modeOf(b.exerciseId);
    const wanted = mode === 'hold' ? 'targetSeconds' : 'targetReps';
    const other = mode === 'hold' ? 'targetReps' : 'targetSeconds';
    if (b[wanted] === undefined)
      ctx.addIssue({ code: 'custom', path: [wanted], message: `${wanted} is required` });
    if (b[other] !== undefined)
      ctx.addIssue({ code: 'custom', path: [other], message: `${other} does not apply` });
    const rules = rulesOf(b.exerciseId);
    if (b.topFormIssue !== null && !rules.has(b.topFormIssue as never))
      ctx.addIssue({ code: 'custom', path: ['topFormIssue'], message: 'Not a rule of this exercise' });
    b.reps.forEach((rep, i) =>
      rep.rules.forEach((r, j) => {
        if (!rules.has(r as never))
          ctx.addIssue({
            code: 'custom',
            path: ['reps', i, 'rules', j],
            message: 'Not a rule of this exercise',
          });
      }),
    );
  });
export type SetLogBody = z.infer<typeof setLogBody>;

export const startBody = z.object({
  planId: z.uuid(),
  week: z.number().int().min(1).max(4),
  sessionIndex: z.number().int().min(0).max(1000),
});
export const idParams = z.object({ id: z.uuid() });
/** Plain decimal digits only: no signs, spaces, hex, exponents or decimals (`0x10`, `1e2`, ` 2` are 400, not 16/100/2). */
const digits = (fallback: number) =>
  z
    .string()
    .regex(/^\d{1,16}$/)
    .optional()
    .transform((v) => (v === undefined ? fallback : Number(v)));
export const listQuery = z.object({
  limit: digits(20).pipe(z.number().int().min(1).max(100)),
  offset: digits(0).pipe(z.number().int().min(0).max(Number.MAX_SAFE_INTEGER)),
});

const iso = z.string();
export const setLogResponse = z.object({
  id: z.uuid(),
  sessionId: z.uuid(),
  exerciseId: z.string(),
  setNumber: z.number().int(),
  targetReps: z.number().int().optional(),
  targetSeconds: z.number().int().optional(),
  repsDone: z.number().int(),
  repsLeft: z.number().int().nullable(),
  repsRight: z.number().int().nullable(),
  partialReps: z.number().int(),
  holdSeconds: z.number().int(),
  avgRepMs: z.number().int(),
  topFormIssue: z.string().nullable(),
  reps: z.array(
    z.object({
      durationMs: z.number(),
      minAngle: z.number(),
      maxAngle: z.number(),
      rules: z.array(z.string()),
    }),
  ),
  rpe: z.number().int(),
  pain: z.enum(['none', 'mild_discomfort', 'pain']),
  /** Set by POST /coach/next-set (ST-08); null until then. */
  recommendation: z.record(z.string(), z.unknown()).nullable(),
  createdAt: iso,
});
export type SetLog = z.infer<typeof setLogResponse>;

export const summarySchema = z.object({ bullets: z.array(z.string()), source: z.string() });
export type SessionSummary = z.infer<typeof summarySchema>;

export const sessionResponse = z.object({
  id: z.uuid(),
  /** Null for a workout moved from guest mode (CR-1.9): it was not started from a plan. All three or none. */
  planId: z.uuid().nullable(),
  week: z.number().int().nullable(),
  sessionIndex: z.number().int().nullable(),
  status: z.enum(['in_progress', 'completed']),
  blocks: z.array(planBlock),
  startedAt: iso,
  completedAt: iso.nullable(),
});
export type Session = z.infer<typeof sessionResponse>;

export const sessionDetailResponse = sessionResponse.extend({
  sets: z.array(setLogResponse),
  summary: summarySchema.nullable(),
});
export type SessionDetail = z.infer<typeof sessionDetailResponse>;

export const sessionListItem = z.object({
  id: z.uuid(),
  week: z.number().int().nullable(),
  sessionIndex: z.number().int().nullable(),
  status: z.enum(['in_progress', 'completed']),
  startedAt: iso,
  completedAt: iso.nullable(),
  exerciseIds: z.array(z.string()),
  setCount: z.number().int(),
  totalReps: z.number().int(),
  totalHoldSeconds: z.number().int(),
});
export type SessionListItem = z.infer<typeof sessionListItem>;
export const sessionListResponse = z.object({
  items: z.array(sessionListItem),
  total: z.number().int(),
  limit: z.number().int(),
  offset: z.number().int(),
});

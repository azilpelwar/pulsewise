import { z } from 'zod';
import { EXERCISES } from '../../../shared/exercises/index.js';
import { HOLD_BOUNDS, REPS_BOUNDS, REST_BOUNDS } from '../../../shared/coach/index.js';
import { profileBody, settingsInput } from '../profile/schema.js';
import { safetyBody } from '../safety/schema.js';
import { exerciseIdSchema, setLogBody } from '../sessions/schema.js';

/** Sessions per import call (CR-1.9): the web app sends guest data in batches of at most this many. */
export const IMPORT_MAX_SESSIONS = 5;
/** Sets per imported session (5 exercises × 5 sets). */
export const IMPORT_MAX_SETS = 25;
/** Imported (guest) sessions one account can hold in total: the guest store keeps at most this many (MAX_SESSIONS). */
export const IMPORT_MAX_LIFETIME_SESSIONS = 50;
/**
 * Body limit of POST /me/import: 5 sessions × 50 KB (the per-set body limit, AB-7) plus room for the profile, the
 * safety answers and 8 KB of settings. The web app splits batches by size as well as by count.
 */
export const IMPORT_BODY_LIMIT = IMPORT_MAX_SESSIONS * 50 * 1024 + 12 * 1024;

const modeOf = (id: string) => EXERCISES.find((e) => e.id === id)?.mode;

/** A block of an imported session: FR-5 exercise, FR-31 bounds, the target kind that fits the exercise. */
const importBlock = z
  .object({
    exerciseId: exerciseIdSchema,
    sets: z.number().int().min(1).max(5),
    targetReps: z.number().int().min(REPS_BOUNDS.min).max(REPS_BOUNDS.max).optional(),
    targetSeconds: z.number().int().min(HOLD_BOUNDS.min).max(HOLD_BOUNDS.max).optional(),
    restSeconds: z.number().int().min(REST_BOUNDS.min).max(REST_BOUNDS.max),
  })
  .superRefine((b, ctx) => {
    const hold = modeOf(b.exerciseId) === 'hold';
    const wanted = hold ? 'targetSeconds' : 'targetReps';
    const other = hold ? 'targetReps' : 'targetSeconds';
    if (b[wanted] === undefined)
      ctx.addIssue({ code: 'custom', path: [wanted], message: `${wanted} is required` });
    if (b[other] !== undefined)
      ctx.addIssue({ code: 'custom', path: [other], message: `${other} does not apply` });
  });

/** One set: the POST /sessions/:id/sets body (same limits, API-12) plus the browser's id for it. */
const importSet = z.object({ clientId: z.uuid() }).and(setLogBody);

const iso = z.iso.datetime({ offset: true });

const importSession = z
  .object({
    clientId: z.uuid(),
    status: z.enum(['in_progress', 'completed']),
    startedAt: iso,
    completedAt: iso.nullish(),
    blocks: z.array(importBlock).min(1).max(12),
    summary: z.object({ bullets: z.array(z.string().trim().min(1).max(300)).min(1).max(6) }).nullish(),
    sets: z.array(importSet).max(IMPORT_MAX_SETS),
  })
  .superRefine((s, ctx) => {
    if (s.status === 'completed' && !s.completedAt)
      ctx.addIssue({
        code: 'custom',
        path: ['completedAt'],
        message: 'completedAt is required when completed',
      });
    if (s.status === 'in_progress' && s.completedAt)
      ctx.addIssue({
        code: 'custom',
        path: ['completedAt'],
        message: 'completedAt only applies when completed',
      });
    if (s.completedAt && Date.parse(s.completedAt) < Date.parse(s.startedAt))
      ctx.addIssue({ code: 'custom', path: ['completedAt'], message: 'completedAt is before startedAt' });
    const exercises = new Set(s.blocks.map((b) => b.exerciseId));
    s.sets.forEach((set, i) => {
      if (!exercises.has(set.exerciseId))
        ctx.addIssue({
          code: 'custom',
          path: ['sets', i, 'exerciseId'],
          message: 'Not an exercise of this session',
        });
    });
  });
export type ImportSession = z.infer<typeof importSession>;

export const importBody = z.object({
  profile: profileBody.optional(),
  safety: safetyBody.optional(),
  /** Guest settings (≤ 8 KB, PUT /me/profile keys): merged into the account's profile when it has one. */
  settings: settingsInput.optional(),
  sessions: z
    .array(importSession)
    .max(IMPORT_MAX_SESSIONS, `At most ${IMPORT_MAX_SESSIONS} sessions per import`)
    .default([]),
});
export type ImportBody = z.infer<typeof importBody>;

export const importResponse = z.object({
  sessions: z.array(z.object({ clientId: z.uuid(), id: z.uuid(), imported: z.boolean() })),
  profileFieldsFilled: z.array(z.string()),
  safetyImported: z.boolean(),
});
export type ImportResult = z.infer<typeof importResponse>;

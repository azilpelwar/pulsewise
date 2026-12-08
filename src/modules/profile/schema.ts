import { z } from 'zod';

export const SETTINGS_MAX_BYTES = 8192;

/** Known settings keys (docs/API.md §PUT /me/profile); unknown keys are stripped at every level. */
export const settingsSchema = z.object({
  voice: z
    .object({
      muted: z.boolean().optional(),
      volume: z.number().min(0).max(1).optional(),
      voiceName: z.string().max(100).nullable().optional(),
      speakReps: z.boolean().optional(),
    })
    .optional(),
  camera: z.object({ mirror: z.boolean().optional() }).optional(),
  voiceInput: z.object({ enabled: z.boolean().optional() }).optional(),
  developer: z
    .object({
      modelVariant: z.enum(['lite', 'full']).optional(),
      showOverlay: z.boolean().optional(),
    })
    .optional(),
  exercise: z.object({ pushupVariant: z.enum(['full', 'knees']).optional() }).optional(),
});
export type Settings = z.infer<typeof settingsSchema>;

/** The size cap applies to what the client sent (before stripping), so junk cannot hide behind unknown keys. */
export const settingsInput = z
  .record(z.string(), z.unknown())
  .refine((s) => Buffer.byteLength(JSON.stringify(s)) <= SETTINGS_MAX_BYTES, {
    message: 'settings must be at most 8 KB',
  })
  .pipe(settingsSchema);

export const profileBody = z.object({
  displayName: z.string().trim().min(1).max(50),
  experience: z.enum(['beginner', 'returning']),
  goal: z.enum(['general_fitness', 'strength', 'mobility']),
  daysPerWeek: z.number().int().min(2).max(5),
  sessionMinutes: z.number().int().min(15).max(60),
  heightCm: z.number().int().min(120).max(220).nullish(),
  weightKg: z.number().min(35).max(250).nullish(),
  settings: settingsInput.optional(),
});
export type ProfileBody = z.infer<typeof profileBody>;

export const profileResponse = z.object({
  displayName: z.string().nullable(),
  experience: z.enum(['beginner', 'returning']).nullable(),
  goal: z.enum(['general_fitness', 'strength', 'mobility']).nullable(),
  daysPerWeek: z.number().nullable(),
  sessionMinutes: z.number().nullable(),
  heightCm: z.number().nullable(),
  weightKg: z.number().nullable(),
  settings: z.record(z.string(), z.unknown()),
  safetyAcceptedAt: z.string().nullable(),
  onboardingComplete: z.boolean(),
});
export type Profile = z.infer<typeof profileResponse>;

/**
 * `{ code }`: a fresh email code from POST /api/auth/email/start for the user's own email (CR-1.5). The password form
 * is gone since the ST-25 cut-over (CR-1.3): `{ password }` alone is 400. A link token is not accepted (D-46).
 */
export const deleteAccountBody = z.object({
  code: z.string().regex(/^\d{6}$/, 'The code is 6 digits'),
});
export type DeleteAccountBody = z.infer<typeof deleteAccountBody>;

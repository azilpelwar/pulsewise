import { z } from 'zod';

/** Email: trimmed, lower-cased, ≤ 254 chars, valid format (FR-1). */
export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
export const publicUser = z.object({
  id: z.string(),
  email: z.string(),
  createdAt: z.string(),
});
export type PublicUser = z.infer<typeof publicUser>;

// ---------- Passwordless sign-in (CR-1.1, CR-1.2, CR-1.4) ----------

export const emailStartBody = z.object({
  email: emailSchema,
  // Empty or whitespace-only counts as missing.
  inviteCode: z.string().max(64).nullish(),
});
export type EmailStartBody = z.infer<typeof emailStartBody>;
export const emailStartResponse = z.object({ sent: z.literal(true) });

/** `{ email, code }` or `{ token }` (from the emailed link), exactly one form. */
export const emailVerifyBody = z
  .object({
    email: emailSchema.optional(),
    code: z
      .string()
      .regex(/^\d{6}$/, 'The code is 6 digits')
      .optional(),
    token: z.string().min(1).max(128).optional(),
  })
  .superRefine((b, ctx) => {
    const byCode = b.email !== undefined && b.code !== undefined;
    const partialCode = b.email !== undefined || b.code !== undefined;
    const ok = b.token !== undefined ? !partialCode : byCode;
    if (!ok) ctx.addIssue({ code: 'custom', message: 'Send { email, code } or { token }', path: [] });
  });
export type EmailVerifyBody = z.infer<typeof emailVerifyBody>;

export const emailVerifyResponse = z.object({ token: z.string(), user: publicUser, created: z.boolean() });

/** POST /auth/refresh (cookie only, CR-1.4): a new access token and the signed-in user. */
export const refreshResponse = z.object({ token: z.string(), user: publicUser });

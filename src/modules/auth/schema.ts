import { z } from 'zod';

/** Email: trimmed, lower-cased, ≤ 254 chars, valid format (FR-1). */
export const emailSchema = z.string().trim().toLowerCase().max(254).pipe(z.email());
/** Password: 8–128 characters (FR-1). */
export const passwordSchema = z.string().min(8).max(128);

export const registerBody = z.object({
  email: emailSchema,
  password: passwordSchema,
  // Empty or whitespace-only counts as missing (docs/API.md); the service normalises it.
  inviteCode: z.string().max(64).nullish(),
});
export type RegisterBody = z.infer<typeof registerBody>;

export const loginBody = z.object({
  email: emailSchema,
  password: passwordSchema,
});
export type LoginBody = z.infer<typeof loginBody>;

export const publicUser = z.object({
  id: z.string(),
  email: z.string(),
  createdAt: z.string(),
});
export type PublicUser = z.infer<typeof publicUser>;

export const authResponse = z.object({ token: z.string(), user: publicUser });
export const refreshResponse = z.object({ token: z.string() });

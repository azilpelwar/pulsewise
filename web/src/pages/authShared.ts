import { z } from 'zod';
import { ApiError } from '@/api/client';

// Same limits as the API (docs/API.md, UI-1).
export const emailSchema = z
  .string()
  .trim()
  .min(1, 'Enter your email')
  .max(254, 'Email must be 254 characters or fewer')
  .pipe(z.email('Enter a valid email address'));
export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .max(128, 'Password must be 128 characters or fewer');
export const inviteSchema = z
  .string()
  .trim()
  .min(1, 'Enter your invite code')
  .max(64, 'Invite code must be 64 characters or fewer');

export type FieldErrors = Partial<Record<'email' | 'password' | 'inviteCode', string>>;

/** Runs the zod schemas and returns the first message per field. */
export function validate(values: { email: string; password: string; inviteCode?: string }): FieldErrors {
  const errors: FieldErrors = {};
  const e = emailSchema.safeParse(values.email);
  if (!e.success) errors.email = e.error.issues[0]?.message;
  const p = passwordSchema.safeParse(values.password);
  if (!p.success) errors.password = p.error.issues[0]?.message;
  if (values.inviteCode !== undefined) {
    const i = inviteSchema.safeParse(values.inviteCode);
    if (!i.success) errors.inviteCode = i.error.issues[0]?.message;
  }
  return errors;
}

const MESSAGES: Record<string, string> = {
  INVALID_CREDENTIALS: 'Email or password is incorrect',
  INVITE_REQUIRED: 'An invite code is required',
  INVITE_INVALID: "This invite code isn't valid",
  REGISTRATION_CLOSED: 'Registration is closed',
  EMAIL_TAKEN: 'An account with this email already exists',
};

const FIELD_FOR_PATH: Record<string, keyof FieldErrors> = {
  '/email': 'email',
  '/password': 'password',
  '/inviteCode': 'inviteCode',
};

/** Maps an API failure to a banner message and, for VALIDATION_ERROR, per-field messages. */
export function describeAuthError(err: unknown): { banner?: string; fields: FieldErrors } {
  if (!(err instanceof ApiError)) return { banner: 'Something went wrong. Try again.', fields: {} };
  if (err.code === 'VALIDATION_ERROR') {
    const fields: FieldErrors = {};
    for (const d of err.details as { path?: string; message?: string }[]) {
      const field = d.path ? FIELD_FOR_PATH[d.path] : undefined;
      if (field && d.message && !fields[field]) fields[field] = d.message;
    }
    return Object.keys(fields).length ? { fields } : { banner: err.message, fields };
  }
  if (err.code === 'RATE_LIMITED') {
    const first = err.details[0] as { retryAfterSeconds?: unknown } | undefined;
    const seconds = typeof first?.retryAfterSeconds === 'number' ? first.retryAfterSeconds : undefined;
    if (seconds === undefined) return { banner: 'Too many attempts. Try again later', fields: {} };
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return {
      banner: `Too many attempts. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`,
      fields: {},
    };
  }
  return { banner: MESSAGES[err.code] ?? err.message, fields: {} };
}

/** Moves focus to the first field (in form order) that failed validation. */
export function focusFirstInvalid(form: HTMLFormElement, errors: FieldErrors): void {
  const first = (['email', 'password', 'inviteCode'] as const).find((k) => errors[k]);
  if (!first) return;
  const el = form.elements.namedItem(first);
  if (el instanceof HTMLElement) el.focus();
}

/** A same-origin path to return to after sign-in; anything else (or /login, /register) falls back to '/'. */
export function safeReturnPath(from: unknown): string {
  if (typeof from !== 'string' || !/^\/(?![/\\])/.test(from)) return '/';
  const path = from.split(/[?#]/)[0];
  return path === '/login' || path === '/register' ? '/' : from;
}

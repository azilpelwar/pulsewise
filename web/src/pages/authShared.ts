import { z } from 'zod';
import { ApiError } from '@/api/client';

// Same limits as the API (docs/API.md, UI-1, CR-1.1).
export const emailSchema = z
  .string()
  .trim()
  .min(1, 'Enter your email')
  .max(254, 'Email must be 254 characters or fewer')
  .pipe(z.email('Enter a valid email address'));
export const inviteSchema = z
  .string()
  .trim()
  .min(1, 'Enter your invite code')
  .max(64, 'Invite code must be 64 characters or fewer');

export type FieldErrors = Partial<Record<'email' | 'inviteCode', string>>;

const MESSAGES: Record<string, string> = {
  INVITE_REQUIRED: 'An invite code is required',
  INVITE_INVALID: "This invite code isn't valid",
  REGISTRATION_CLOSED: 'New accounts are closed',
  CODE_INVALID: 'That code is not right',
};

const FIELD_FOR_PATH: Record<string, keyof FieldErrors> = {
  '/email': 'email',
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

/** A same-origin path to return to after sign-in; anything else (or /login, /register) falls back to '/'. */
export function safeReturnPath(from: unknown): string {
  if (typeof from !== 'string' || !/^\/(?![/\\])/.test(from)) return '/';
  const path = from.split(/[?#]/)[0];
  return path === '/login' || path === '/register' || path === '/login/link' ? '/' : from;
}

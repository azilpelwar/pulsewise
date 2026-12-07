import { ApiError } from './client';

/** Plain-language message for a failed plan request (429 says how long to wait). */
export function planErrorMessage(err: unknown): string {
  if (err instanceof ApiError && err.code === 'RATE_LIMITED') {
    const first = err.details[0] as { retryAfterSeconds?: unknown } | undefined;
    const seconds = typeof first?.retryAfterSeconds === 'number' ? first.retryAfterSeconds : undefined;
    if (seconds === undefined) return 'Too many plan requests. Try again later';
    const minutes = Math.max(1, Math.ceil(seconds / 60));
    return `Too many plan requests. Try again in ${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`;
  }
  return err instanceof ApiError ? err.message : 'Something went wrong. Try again.';
}

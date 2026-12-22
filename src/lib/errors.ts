/**
 * Error catalogue (docs/API.md §Error codes). Every error the API returns uses one shape:
 * `{ "error": { "code", "message", "details": [] } }`, produced by the error handler in src/app.ts.
 */
export const ERROR_STATUS = {
  VALIDATION_ERROR: 400,
  INVITE_REQUIRED: 400,
  UNAUTHENTICATED: 401,
  INVALID_CREDENTIALS: 401,
  CODE_INVALID: 401,
  REGISTRATION_CLOSED: 403,
  NOT_FOUND: 404,
  NO_ACTIVE_PLAN: 404,
  EMAIL_TAKEN: 409,
  SET_EXISTS: 409,
  CAMERA_LINK_FULL: 409,
  PAYLOAD_TOO_LARGE: 413,
  INVITE_INVALID: 422,
  CLEARANCE_REQUIRED: 422,
  PROFILE_REQUIRED: 422,
  SAFETY_NOT_ACCEPTED: 422,
  PLAN_NOT_ACTIVE: 422,
  SESSION_COMPLETED: 422,
  EXERCISE_STOPPED: 422,
  NO_SETS: 422,
  IMPORT_LIMIT_REACHED: 422,
  RATE_LIMITED: 429,
  INTERNAL: 500,
} as const;

export type ErrorCode = keyof typeof ERROR_STATUS;

export class AppError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details: unknown[] = [],
  ) {
    super(message);
    this.name = 'AppError';
  }
}

/** Builds an AppError whose HTTP status comes from the catalogue: `throw appError('EMAIL_TAKEN', '...')`. */
export function appError(code: ErrorCode, message: string, details: unknown[] = []): AppError {
  return new AppError(ERROR_STATUS[code], code, message, details);
}

/** 429 RATE_LIMITED; the error handler also sets the `Retry-After` header from `retryAfterSeconds`. */
export function rateLimitedError(retryAfterSeconds: number): AppError {
  return appError('RATE_LIMITED', 'Too many requests, try again later', [{ retryAfterSeconds }]);
}

/** Reads `retryAfterSeconds` from a RATE_LIMITED AppError, or undefined. */
export function retryAfterOf(err: AppError): number | undefined {
  if (err.code !== 'RATE_LIMITED') return undefined;
  const first = err.details[0] as { retryAfterSeconds?: unknown } | undefined;
  return typeof first?.retryAfterSeconds === 'number' ? first.retryAfterSeconds : undefined;
}

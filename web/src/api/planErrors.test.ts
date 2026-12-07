import { describe, expect, it } from 'vitest';
import { ApiError } from './client';
import { planErrorMessage } from './planErrors';

describe('planErrorMessage', () => {
  it('names the request kind in a 429', () => {
    const e = new ApiError(429, 'RATE_LIMITED', 'x', [{ retryAfterSeconds: 60 }]);
    expect(planErrorMessage(e, 'summary')).toBe('Too many summary requests. Try again in 1 minute');
  });

  it('says how long to wait on a rate limit', () => {
    const e = new ApiError(429, 'RATE_LIMITED', 'Too many', [{ retryAfterSeconds: 600 }]);
    expect(planErrorMessage(e)).toBe('Too many plan requests. Try again in 10 minutes');
    expect(planErrorMessage(new ApiError(429, 'RATE_LIMITED', 'x', [{ retryAfterSeconds: 30 }]))).toBe(
      'Too many plan requests. Try again in 1 minute',
    );
  });
  it('handles a missing wait time, other API errors and unknown errors', () => {
    expect(planErrorMessage(new ApiError(429, 'RATE_LIMITED', 'x'))).toBe(
      'Too many plan requests. Try again later',
    );
    expect(planErrorMessage(new ApiError(500, 'INTERNAL', 'Boom'))).toBe('Boom');
    expect(planErrorMessage(new Error('x'))).toBe('Something went wrong. Try again.');
  });
});

// @covers coach
import { describe, expect, it } from 'vitest';
import { clampRecommendation, PAIN_STOP_MESSAGE, rulesNextSet } from '@shared/coach';

describe('shared coach in the browser build', () => {
  it('runs the shared rules and guardrails in the browser build', () => {
    const input = {
      exerciseId: 'squat' as const,
      setNumber: 1,
      targetReps: 10,
      repsDone: 10,
      partialReps: 0,
      topFormIssue: null,
      rpe: 5,
      pain: 'none' as const,
      experience: 'beginner' as const,
    };
    const next = rulesNextSet(input);
    expect(next.action).toBe('continue');
    expect(clampRecommendation(input, next).recommendation.targetReps).toBe(11);

    const pain = { ...input, pain: 'pain' as const };
    const stop = clampRecommendation(pain, rulesNextSet(pain));
    expect(stop.recommendation).toEqual({ action: 'stop_exercise', message: PAIN_STOP_MESSAGE });
  });
});

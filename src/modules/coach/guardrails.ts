/**
 * FR-31 guardrails now live in shared/coach/guardrails.ts (CR-1.7, ST-23) so the browser runs the same clamp for
 * guests. Re-exported here so the API's imports and behaviour are unchanged.
 */
export {
  clampRecommendation,
  CLAMP_RULES,
  REPS_BOUNDS,
  HOLD_BOUNDS,
  REST_BOUNDS,
  type ClampReference,
  type ClampResult,
  type ClampRule,
  type Recommendation,
} from '../../../shared/coach/guardrails.js';

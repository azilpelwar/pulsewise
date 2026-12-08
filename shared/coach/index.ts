// Shared coach logic (CR-1.7): the rules next-set maths and the FR-31 guardrails, used by the API and the browser.
export { rulesNextSet, rulesMessageFor, rulesSummary } from './rules.js';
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
} from './guardrails.js';
export { STARTER_SESSION, type StarterBlock } from './starter.js';
export { NEXT_SET_MESSAGES, PAIN_STOP_MESSAGE, DECREASE_BY_ISSUE, FOCUS_BY_ISSUE } from './messages.js';
export { exerciseMode } from './types.js';
export type {
  Experience,
  NextSetInput,
  NextSetOutput,
  Pain,
  SummaryInput,
  SummaryOutput,
  SummarySet,
} from './types.js';

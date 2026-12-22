// Public surface of the framework-free vision core (no DOM, no React). Landmark arrays in, events out.
export { OneEuroFilter, DEFAULT_ONE_EURO, type OneEuroParams } from './oneEuro';
export {
  LM,
  LANDMARK_COUNT,
  LANDMARK_INDEX,
  toLandmarkIndices,
  sideIndices,
  completeSides,
  missingRequired,
  VISIBILITY_MIN,
  PoseSmoother,
  smoothPose,
  isVisible,
  visiblePoint,
  missingLandmarks,
  mirrorPoint,
  type Landmark,
  type Pose,
  type Point,
  type LandmarkRef,
  type Side,
} from './pose';
export { angles, angleAt, signedAngleAt, type AngleOptions, type JointAngles } from './angles';
export {
  SetupChecker,
  averageBrightness,
  CUES as SETUP_CUES,
  SETUP_HOLD_MS,
  DEFAULT_MIN_BRIGHTNESS,
  type SetupStatus,
  type SetupItem,
  type SetupItemId,
  type SetupOptions,
  type SetupFrame,
} from './setupCheck';
export {
  TrackingMonitor,
  type TrackingOptions,
  type TrackingFrame,
  type TrackingUpdate,
  type TrackingEvent,
  type PauseReason,
} from './tracking';
export {
  Calibrator,
  type Calibration,
  type CalibrationOptions,
  type CalibrationStatus,
  type SegmentLengths,
} from './calibration';
export { buildGhost, GHOST_BONES, type Ghost, type GhostInput, type GhostJoint } from './ghost';
export type { Keyframe, AnchorJoint } from '@shared/exercises';
export { RepCounter, PARTIAL_REP_CUE, DEBOUNCE_FRAMES, PARTIAL_MARGIN_DEG } from './repCounter';
export type { RepCounterOptions, RepCounterEvent, RepPhase } from './repCounter';
export {
  HoldTimer,
  type HoldTimerOptions,
  type HoldFrame,
  type HoldUpdate,
  type HoldEvent,
  type HoldState,
} from './holdTimer';
export {
  FormRuleEngine,
  ruleViolated,
  type RuleSample,
  type RuleFiring,
  type RuleResult,
  type MetricValues,
} from './formRules';
export { bodyView, FrontViewRules, type BodyView } from './frontView';
export { MetricExtractor, isAlternating, type FrameMeasurement, type MetricOptions } from './metrics';
export {
  summariseSet,
  toSetLogBody,
  type RepRecord,
  type SetSummary,
  type SetSummaryInput,
  type SetLogBody,
  type SetLogMeta,
} from './setSummary';
export { CuePolicy, type Cue, type SpokenCue, type CuePolicyOptions } from './cuePolicy';
export {
  SetSession,
  ABSENT_MS,
  type SetSessionOptions,
  type SessionFrame,
  type SessionEvent,
  type SessionState,
  type SessionUpdate,
  type SetEndReason,
} from './setFlow';

// Exercise catalogue types (FR-5, FR-6, FR-15, D-19). Pure types: no runtime imports, read by the API and by web/.

export type ExerciseId = 'squat' | 'pushup' | 'lunge' | 'glute_bridge' | 'plank';

export type RuleId =
  | 'forward_lean'
  | 'heels_lifting'
  | 'shallow_rep'
  | 'hips_sagging'
  | 'hips_piking'
  | 'head_dropping'
  | 'torso_leaning'
  | 'knee_past_toes'
  | 'over_arching'
  | 'hips_too_high'
  | 'jerky_movement'
  | 'knees_caving'
  | 'leaning_sideways';

/** All 33 MediaPipe Pose Landmarker landmark names (snake_case). Indices live in web/src/vision/core (LANDMARK_INDEX). */
export type LandmarkName =
  | 'nose'
  | 'left_eye_inner'
  | 'left_eye'
  | 'left_eye_outer'
  | 'right_eye_inner'
  | 'right_eye'
  | 'right_eye_outer'
  | 'left_ear'
  | 'right_ear'
  | 'mouth_left'
  | 'mouth_right'
  | 'left_shoulder'
  | 'right_shoulder'
  | 'left_elbow'
  | 'right_elbow'
  | 'left_wrist'
  | 'right_wrist'
  | 'left_pinky'
  | 'right_pinky'
  | 'left_index'
  | 'right_index'
  | 'left_thumb'
  | 'right_thumb'
  | 'left_hip'
  | 'right_hip'
  | 'left_knee'
  | 'right_knee'
  | 'left_ankle'
  | 'right_ankle'
  | 'left_heel'
  | 'right_heel'
  | 'left_foot_index'
  | 'right_foot_index';

export type JointName = 'shoulder' | 'elbow' | 'wrist' | 'hip' | 'knee' | 'ankle';

export type RuleSeverity = 'warn' | 'stop';
export type RulePhase = 'top' | 'bottom' | 'any' | 'hold';
export type RuleOp = '>' | '<' | 'between';

export type RuleMetric =
  | 'torso_from_vertical' // degrees
  | 'heel_rise_pct_body_height' // % of body height above the standing baseline
  | 'min_knee_angle' // lowest knee angle in the rep, degrees
  | 'body_line' // shoulder-hip-ankle angle, degrees
  | 'ear_below_shoulder_pct_body_height'
  | 'front_knee_past_toe_pct_body_height'
  | 'shoulder_hip_knee_angle' // degrees
  | 'primary_angle_velocity' // degrees per second
  // From a camera in front of the user (CR-4):
  | 'knee_ankle_width_ratio' // distance between the knees / distance between the ankles
  | 'side_lean'; // degrees the torso tips left or right of where it was during calibration

export interface FormRule {
  id: RuleId;
  name: string;
  metric: RuleMetric;
  /** `between` means threshold <= value <= thresholdMax. */
  op: RuleOp;
  threshold: number;
  /** Only with op `between`. */
  thresholdMax?: number;
  phase: RulePhase;
  /** The condition must hold this long (ms) before the rule fires; 0 = immediately. */
  minDurationMs: number;
  severity: RuleSeverity;
  cue: string;
}

/** Joint the ghost skeleton is pinned to the user's live position of (FR-15). One vocabulary for catalogue and ghost. */
export type AnchorJoint = 'hip' | 'wrist' | 'ankle';

/**
 * Target pose for the ghost overlay (FR-15), joint angles in degrees. The same type feeds forward kinematics
 * (web/src/vision/core/ghost.ts), which defines the zero points: standing, arms hanging.
 * Facing is the image side the head points to for horizontal exercises (push-up, plank, glute bridge) and the side
 * the toes point to for upright ones.
 */
export interface Keyframe {
  /** hip->shoulder away from vertical-up toward the facing side: ~0 upright, ~90 horizontal (>90: shoulder below hip). */
  torsoLean?: number;
  /** Interior angle shoulder-hip-knee, swept from the torso toward the facing side (180 straight). Above 180 the thigh swings the other way (glute bridge). */
  hip?: number;
  /** Interior angle hip-knee-ankle (180 straight). Above 180 the knee bends away from the facing side (glute bridge). */
  knee?: number;
  /** Interior angle hip-shoulder-elbow: 0 arm along the torso, 90 arm perpendicular to it, 180 overhead. */
  shoulder?: number;
  /** Interior angle shoulder-elbow-wrist (180 straight). */
  elbow?: number;
}

export interface PrimaryAngle {
  joints: [JointName, JointName, JointName];
  /** Rep counted as "down" below this angle. */
  down: number;
  /** Rep counted as "up" above this angle. */
  up: number;
}

export interface HoldRange {
  metric: 'body_line';
  min: number;
  max: number;
}

/** Knees-down push-up (D-19). */
export interface PushupKneesVariant {
  /** Body-line joints used by hips_sagging / hips_piking instead of shoulder-hip-ankle. */
  bodyLineJoints: [JointName, JointName, JointName];
  requiredLandmarks: LandmarkName[];
}

export interface ExerciseDefinition {
  id: ExerciseId;
  name: string;
  view: 'side';
  mode: 'reps' | 'hold';
  /** Rep driver; present for mode `reps`. */
  primaryAngle?: PrimaryAngle;
  /** Hold range; present for mode `hold`. */
  hold?: HoldRange;
  requiredLandmarks: LandmarkName[];
  anchor: AnchorJoint;
  keyframes: { top: Keyframe; bottom: Keyframe };
  /** 2-3 key form points. */
  formPoints: string[];
  rules: FormRule[];
  /** Rules only a camera in front of the user can judge (CR-4). They run while a second camera has that view. */
  frontRules?: FormRule[];
  /** Alternating legs (lunge): each rep belongs to the leg in front, counted per side (EC-4). */
  alternating?: true;
  /** Where a set begins. `bottom` (glute bridge) lets the first rep start at the bottom; default `top`. */
  startsAt?: 'top' | 'bottom';
  /** Only on pushup (D-19). */
  variants?: { knees: PushupKneesVariant };
}

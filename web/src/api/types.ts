// Copied from docs/API.md. Field names must match exactly.

/** GET /api/healthz */
export interface Healthz {
  status: 'ok';
}

/** Error shape used by every route. */
export interface ApiErrorBody {
  error: { code: string; message: string; details: unknown[] };
}

/** GET /api/config */
export type RegistrationMode = 'open' | 'invite' | 'closed';
export interface AppConfig {
  appName: string;
  registrationMode: RegistrationMode;
}

/** The signed-in user (verify and refresh answers). */
export interface AuthUser {
  id: string;
  email: string;
  createdAt: string;
}

/** POST /api/auth/email/start [CR-1.1]: always 202 `{ sent: true }`. */
export interface EmailStartRequest {
  email: string;
  inviteCode?: string | null;
}

/** POST /api/auth/email/verify [CR-1.2]: `{ email, code }` or `{ token }` (from the emailed link). */
export type EmailVerifyRequest = { email: string; code: string } | { token: string };
export interface EmailVerifyResponse {
  token: string;
  user: AuthUser;
  created: boolean;
}

/** POST /api/auth/refresh [CR-1.4] (pw_refresh cookie): a new access token and the user. */
export interface RefreshResponse {
  token: string;
  user: AuthUser;
}

/** GET /api/me/profile (the fields the auth flow needs; the rest are in docs/API.md). */
export interface Profile {
  displayName: string | null;
  experience: string | null;
  goal: string | null;
  daysPerWeek: number | null;
  sessionMinutes: number | null;
  heightCm: number | null;
  weightKg: number | null;
  settings: Record<string, unknown>;
  safetyAcceptedAt: string | null;
  onboardingComplete: boolean;
}

/** GET /api/me/profile `settings` (docs/API.md API-4; every key optional, D-19 for exercise). */
export interface ProfileSettings {
  voice?: { muted?: boolean; volume?: number; voiceName?: string | null; speakReps?: boolean };
  camera?: { mirror?: boolean };
  voiceInput?: { enabled?: boolean };
  developer?: { modelVariant?: 'lite' | 'full'; showOverlay?: boolean };
  exercise?: { pushupVariant?: 'full' | 'knees' };
}

/** PUT /api/me/profile (API-4). */
export interface ProfileUpdate {
  displayName: string;
  experience: 'beginner' | 'returning';
  goal: 'general_fitness' | 'strength' | 'mobility';
  daysPerWeek: number;
  sessionMinutes: number;
  heightCm?: number | null;
  weightKg?: number | null;
  settings?: ProfileSettings;
}

/** GET /api/coach/status (FR-47, D-11). */
export interface CoachStatus {
  runsOn: 'local' | 'hosted' | 'rules';
  label: string;
  sendsDataToProvider: boolean;
  /** CR-3: spoken answers are read by the coach model (signed-in users only). */
  understandsSpeech?: boolean;
  /** CR-3: the text of spoken answers (never audio or video) goes to a hosted provider. */
  sendsTranscriptToProvider?: boolean;
}

/** POST /api/coach/understand (CR-3). */
export interface UnderstandRequest {
  question: 'rpe' | 'pain' | 'painDetail' | 'next';
  /** At most 200 characters. */
  transcript: string;
  exerciseId?: string;
}
export interface UnderstandResponse {
  effort: number | null;
  pain: 'none' | 'mild_discomfort' | 'pain' | null;
  painLocation: string | null;
  side: 'left' | 'right' | 'both' | null;
  next: 'nextSet' | 'nextExercise' | 'finish' | null;
  command: 'repeat' | 'stop' | 'skip' | null;
  confidence: number;
  source: string;
}

/** POST /api/me/safety (API-5, FR-2, FR-3). Keys are the seven readiness questions (D-29). */
export const SAFETY_KEYS = [
  'heartCondition',
  'chestPain',
  'dizziness',
  'boneJointProblem',
  'bloodPressureMedication',
  'otherReason',
  'pregnant',
] as const;
export type SafetyAnswers = Record<(typeof SAFETY_KEYS)[number], boolean>;
export interface SafetyRequest {
  accepted: true;
  answers: SafetyAnswers;
  clearanceAcknowledged?: boolean;
}
export interface SafetyResponse {
  safetyAcceptedAt: string;
  anyYes: boolean;
  clearanceAcknowledged: boolean;
}

/** DELETE /api/me (API-19) [CR-1.5]: a fresh email code from POST /api/auth/email/start. */
export interface DeleteAccountRequest {
  code: string;
}

/** POST /api/me/import [CR-1.9]: guest data moved to the account, at most 5 sessions per call. */
export interface ImportSet extends SetLogRequest {
  clientId: string;
}
export interface ImportSession {
  clientId: string;
  status: 'in_progress' | 'completed';
  startedAt: string;
  completedAt?: string | null;
  blocks: PlanBlock[];
  summary?: { bullets: string[] } | null;
  sets: ImportSet[];
}
export interface ImportRequest {
  profile?: ProfileUpdate;
  safety?: SafetyRequest;
  /** Guest settings: merged into the account's profile when it has one (≤ 8 KB). */
  settings?: ProfileSettings;
  sessions: ImportSession[];
}
export interface ImportResponse {
  sessions: { clientId: string; id: string; imported: boolean }[];
  profileFieldsFilled: string[];
  safetyImported: boolean;
}

/** GET /api/exercises (API-6); definitions are typed by the shared catalogue. */
export interface ExerciseList {
  items: import('@shared/exercises/types').ExerciseDefinition[];
}

/** One block of a plan session (API-7): exactly one of targetReps / targetSeconds. */
export interface PlanBlock {
  exerciseId: string;
  sets: number;
  targetReps?: number;
  targetSeconds?: number;
  restSeconds: number;
}

/** GET /api/plans/active and 201 POST /api/coach/plan (API-7, API-8, D-20). */
export interface Plan {
  id: string;
  /** The model provider that answered, or "template" (D-7). */
  source: string;
  goal: string;
  createdAt: string;
  progress: { currentWeek: number; todaySessionIndex: number | null };
  weeks: { week: number; sessions: { index: number; blocks: PlanBlock[] }[] }[];
}

/** POST /api/sessions (API-9). */
export interface StartSessionRequest {
  planId: string;
  week: number;
  sessionIndex: number;
}
export interface Session {
  id: string;
  /** Null for a guest workout (CR-1.7) and one moved to the account (CR-1.9): all three or none. */
  planId: string | null;
  week: number | null;
  sessionIndex: number | null;
  status: 'in_progress' | 'completed';
  blocks: PlanBlock[];
  startedAt: string;
  completedAt: string | null;
}

/** One logged set (API-12) as GET /api/sessions/:id returns it; the Workout screen only reads `setNumber`. */
export interface SetLog {
  id: string;
  sessionId: string;
  exerciseId: string;
  setNumber: number;
  repsDone: number;
  holdSeconds: number;
  createdAt: string;
  /** Present on every set the API returns; optional here so other screens' fixtures stay minimal. */
  partialReps?: number;
  rpe?: number;
  pain?: string;
  topFormIssue?: string | null;
  targetReps?: number;
  targetSeconds?: number;
  recommendation?: SetRecommendation | null;
}

/** The stored next-set recommendation on a set log (API-14 body). */
export interface SetRecommendation {
  action: string;
  targetReps?: number;
  targetSeconds?: number;
  restSeconds?: number;
  message: string;
  source?: string;
}

/** POST /api/coach/summary (API-15). */
export interface CoachSummary {
  bullets: string[];
  source: string;
}

/** GET /api/sessions/:id (API-11): the session plus its sets and stored summary. */
export interface SessionDetail extends Session {
  sets: SetLog[];
  summary: CoachSummary | null;
}

/** GET /api/sessions (API-10). */
export interface SessionListItem {
  id: string;
  /** Null for a workout that was not started from a plan (CR-1.9). */
  week: number | null;
  sessionIndex: number | null;
  status: 'in_progress' | 'completed';
  startedAt: string;
  completedAt: string | null;
  exerciseIds: string[];
  setCount: number;
  totalReps: number;
  totalHoldSeconds: number;
}
export interface SessionList {
  items: SessionListItem[];
  total: number;
  limit: number;
  offset: number;
}

/** `pain` answer of a set (FR-29). */
export type Pain = 'none' | 'mild_discomfort' | 'pain';

/** POST /api/sessions/:id/sets request body (API-12): built by `toSetLogBody` in the vision core. */
export type SetLogRequest = import('@/vision/core').SetLogBody;

/** POST /api/coach/next-set request and answer (API-14, FR-30, FR-31). */
export interface NextSetRequest {
  sessionId: string;
  exerciseId: string;
  setNumber: number;
}
export interface Recommendation {
  action: 'continue' | 'stop_exercise';
  /** Absent on `stop_exercise`; plank answers `targetSeconds` instead of `targetReps`. */
  targetReps?: number;
  targetSeconds?: number;
  restSeconds?: number;
  message: string;
  clamped: boolean;
  clampedBy: string[];
  /** The model provider that answered, or "rules". */
  source: string;
}

/** POST /api/camera-links (CR-4). */
export interface CameraLink {
  hostToken: string;
  joinToken: string;
  maxPhones: number;
  expiresAt: string;
}

/** POST /api/camera-links/join (CR-4). */
export interface CameraLinkJoined {
  phoneToken: string;
  slot: 1 | 2;
  expiresAt: string;
}

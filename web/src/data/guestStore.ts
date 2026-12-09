// WorkoutDataPort for a guest (CR-1.7): everything stays in this browser, under ONE versioned localStorage key. Nothing
// here calls the API. Answers use the API's shapes (docs/API.md), so the screens do not know which store they use. The
// next-set recommendation and the summary come from the same shared rules and FR-31 guardrails as the server.
import {
  clampRecommendation,
  exerciseMode,
  rulesNextSet,
  rulesSummary,
  STARTER_SESSION,
  type NextSetInput,
} from '@shared/coach';
import { EXERCISES } from '@shared/exercises';
import type { ExerciseId } from '@shared/exercises/types';
import { ApiError } from '@/api/client';
import type {
  CoachStatus,
  CoachSummary,
  ImportRequest,
  NextSetRequest,
  PlanBlock,
  Profile,
  ProfileSettings,
  ProfileUpdate,
  Recommendation,
  SafetyAnswers,
  SafetyRequest,
  SafetyResponse,
  Session,
  SessionDetail,
  SessionList,
  SetLog,
  SetLogRequest,
  SetRecommendation,
} from '@/api/types';
import type { WorkoutDataPort } from './port';

/** The one localStorage key that holds every piece of guest data. The number is the data format version. */
export const GUEST_KEY = 'pulsewise.guest.v1';
const VERSION = 1;
/** More would not fit the 5 MB a browser gives one origin comfortably; the oldest give way. */
export const MAX_SESSIONS = 50;
/** After an import, a guest session without sets that started longer ago than this is removed (abandoned). */
const STALE_EMPTY_SESSION_MS = 12 * 60 * 60_000;
/** One POST /me/import body stays under this size (the API takes 5 × 50 KB + 12 KB); 16 KB to spare. */
export const IMPORT_BATCH_MAX_BYTES = 5 * 50 * 1024 - 4 * 1024;

interface GuestSet extends SetLogRequest {
  id: string;
  createdAt: string;
  recommendation: SetRecommendation | null;
}

interface GuestSession {
  id: string;
  status: 'in_progress' | 'completed';
  blocks: PlanBlock[];
  startedAt: string;
  completedAt: string | null;
  summary: CoachSummary | null;
  sets: GuestSet[];
}

export interface GuestData {
  version: typeof VERSION;
  safety: { answers: SafetyAnswers; clearanceAcknowledged: boolean; acceptedAt: string } | null;
  profile: ProfileUpdate | null;
  settings: ProfileSettings;
  sessions: GuestSession[];
  /** Older sessions removed so far to keep the latest MAX_SESSIONS (absent in data written before it existed). */
  dropped?: number;
}

const empty = (): GuestData => ({
  version: VERSION,
  safety: null,
  profile: null,
  settings: {},
  sessions: [],
});

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // storage blocked: guest data lives in memory for this page only
  }
}

function isData(v: unknown): v is GuestData {
  const d = v as Partial<GuestData> | null;
  return (
    typeof d === 'object' &&
    d !== null &&
    d.version === VERSION &&
    Array.isArray(d.sessions) &&
    typeof d.settings === 'object' &&
    d.settings !== null
  );
}

const notFound = () => new ApiError(404, 'NOT_FOUND', 'Session not found');
const uuid = () => crypto.randomUUID();

/** Default sets and target for a chosen exercise (CR-1.18): the starter session's block, or 2 × 8 for the rest. */
export function defaultBlock(exerciseId: ExerciseId): PlanBlock {
  const starter = STARTER_SESSION.find((b) => b.exerciseId === exerciseId);
  if (starter) return { ...starter };
  return exerciseMode(exerciseId) === 'hold'
    ? { exerciseId, sets: 2, targetSeconds: 20, restSeconds: 60 }
    : { exerciseId, sets: 2, targetReps: 8, restSeconds: 60 };
}

/** The guest store. Reads storage on every call, so two tabs and a reload always see the same data. */
export class GuestStore implements WorkoutDataPort {
  readonly kind = 'guest' as const;
  private memory: GuestData | null = null;
  private readonly listeners = new Set<() => void>();

  constructor(private readonly storage: StorageLike | null = browserStorage()) {
    // The screens pass port methods around on their own (`saveSet(queue, port.logSet, …)`), like apiStore's arrow
    // functions: bound here so `this` still points at the store.
    this.getSession = this.getSession.bind(this);
    this.logSet = this.logSet.bind(this);
    this.nextSet = this.nextSet.bind(this);
    this.complete = this.complete.bind(this);
    this.summarise = this.summarise.bind(this);
  }

  read(): GuestData {
    if (!this.storage) return this.memory ?? empty();
    try {
      const raw = this.storage.getItem(GUEST_KEY);
      if (!raw) return empty();
      const parsed: unknown = JSON.parse(raw);
      // An unknown version or a damaged value starts fresh rather than breaking the app.
      return isData(parsed) ? parsed : empty();
    } catch {
      return empty();
    }
  }

  private write(d: GuestData): void {
    const over = d.sessions.length - MAX_SESSIONS;
    if (over > 0) {
      d.sessions = d.sessions.slice(-MAX_SESSIONS);
      d.dropped = (d.dropped ?? 0) + over;
    }
    if (!this.storage) this.memory = d;
    else {
      try {
        this.storage.setItem(GUEST_KEY, JSON.stringify(d));
      } catch {
        this.memory = d; // quota: keep this page working
      }
    }
    this.listeners.forEach((l) => l());
  }

  private update<T>(fn: (d: GuestData) => T): T {
    const d = this.read();
    const out = fn(d);
    this.write(d);
    return out;
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** True when there is anything worth moving to an account (CR-1.9): settings count too. */
  hasData(): boolean {
    const d = this.read();
    return (
      d.safety !== null ||
      d.profile !== null ||
      Object.keys(d.settings).length > 0 ||
      d.sessions.some((s) => s.sets.length > 0)
    );
  }

  /** How many older sessions this browser removed to keep the latest MAX_SESSIONS (shown on guest Today/History). */
  droppedCount(): number {
    return this.read().dropped ?? 0;
  }

  clear(): void {
    this.memory = null;
    try {
      this.storage?.removeItem(GUEST_KEY);
    } catch {
      // storage blocked
    }
    this.listeners.forEach((l) => l());
  }

  // ---------- Profile and safety (GET /me/profile, POST /me/safety shapes) ----------

  getProfile(): Profile {
    const d = this.read();
    const p = d.profile;
    return {
      displayName: p?.displayName ?? null,
      experience: p?.experience ?? null,
      goal: p?.goal ?? null,
      daysPerWeek: p?.daysPerWeek ?? null,
      sessionMinutes: p?.sessionMinutes ?? null,
      heightCm: p?.heightCm ?? null,
      weightKg: p?.weightKg ?? null,
      settings: { ...d.settings, ...(p?.settings ?? {}) },
      safetyAcceptedAt: d.safety?.acceptedAt ?? null,
      // A guest needs only the safety notice (CR-1.18): no profile step.
      onboardingComplete: d.safety !== null,
    };
  }

  saveProfile(body: ProfileUpdate): Profile {
    this.update((d) => {
      d.profile = body;
      if (body.settings) d.settings = body.settings;
    });
    return this.getProfile();
  }

  saveSettings(settings: ProfileSettings): Profile {
    this.update((d) => {
      d.settings = settings;
      if (d.profile) d.profile = { ...d.profile, settings };
    });
    return this.getProfile();
  }

  /** Same rule as POST /me/safety (FR-3): any yes needs the clearance acknowledgement. */
  acceptSafety(body: SafetyRequest): SafetyResponse {
    const anyYes = Object.values(body.answers).some(Boolean);
    const clearance = body.clearanceAcknowledged ?? false;
    if (anyYes && !clearance)
      throw new ApiError(
        422,
        'CLEARANCE_REQUIRED',
        'Please get clearance from a doctor first and acknowledge it',
      );
    const acceptedAt = new Date().toISOString();
    this.update((d) => {
      d.safety = { answers: body.answers, clearanceAcknowledged: clearance, acceptedAt };
    });
    return { safetyAcceptedAt: acceptedAt, anyYes, clearanceAcknowledged: clearance };
  }

  /** Guests never call the coach API (CR-1.7): the rules run in this browser. */
  coachStatus(): CoachStatus {
    return {
      runsOn: 'rules',
      label: 'Built-in rules',
      sendsDataToProvider: false,
      understandsSpeech: false,
      sendsTranscriptToProvider: false,
    };
  }

  // ---------- Sessions ----------

  /** Starts a workout for one chosen exercise (CR-1.18). Refused until the safety notice is accepted (FR-2). */
  startSession(block: PlanBlock): Session {
    if (!this.read().safety)
      throw new ApiError(403, 'SAFETY_NOT_ACCEPTED', 'Accept the safety check before starting a workout');
    const s: GuestSession = {
      id: uuid(),
      status: 'in_progress',
      blocks: [block],
      startedAt: new Date().toISOString(),
      completedAt: null,
      summary: null,
      sets: [],
    };
    this.update((d) => d.sessions.push(s));
    return toSession(s);
  }

  /** Like startSession but before the safety notice: the screen sends the guest through it first. */
  createPendingSession(block: PlanBlock): Session {
    const s: GuestSession = {
      id: uuid(),
      status: 'in_progress',
      blocks: [block],
      startedAt: new Date().toISOString(),
      completedAt: null,
      summary: null,
      sets: [],
    };
    this.update((d) => d.sessions.push(s));
    return toSession(s);
  }

  private find(d: GuestData, id: string): GuestSession {
    const s = d.sessions.find((x) => x.id === id);
    if (!s) throw notFound();
    return s;
  }

  getSession(id: string): Promise<SessionDetail> {
    try {
      return Promise.resolve(toDetail(this.find(this.read(), id)));
    } catch (e) {
      return Promise.reject(e as Error);
    }
  }

  listSessions(limit = 20, offset = 0): SessionList {
    const all = [...this.read().sessions].sort(
      (a, b) => b.startedAt.localeCompare(a.startedAt) || b.id.localeCompare(a.id),
    );
    return {
      total: all.length,
      limit,
      offset,
      items: all.slice(offset, offset + limit).map((s) => ({
        id: s.id,
        week: null,
        sessionIndex: null,
        status: s.status,
        startedAt: s.startedAt,
        completedAt: s.completedAt,
        exerciseIds: [...new Set(s.blocks.map((b) => b.exerciseId))],
        setCount: s.sets.length,
        totalReps: s.sets.reduce((n, x) => n + x.repsDone, 0),
        totalHoldSeconds: s.sets.reduce((n, x) => n + x.holdSeconds, 0),
      })),
    };
  }

  deleteSession(id: string): void {
    this.update((d) => {
      this.find(d, id);
      d.sessions = d.sessions.filter((s) => s.id !== id);
    });
  }

  logSet(sessionId: string, body: SetLogRequest): Promise<SetLog> {
    try {
      return Promise.resolve(
        this.update((d) => {
          const s = this.find(d, sessionId);
          if (s.status === 'completed')
            throw new ApiError(422, 'SESSION_COMPLETED', 'This session is already completed');
          if (s.sets.some((x) => x.exerciseId === body.exerciseId && x.setNumber === body.setNumber))
            throw new ApiError(409, 'SET_EXISTS', 'This set was already saved');
          const set: GuestSet = {
            ...body,
            id: uuid(),
            createdAt: new Date().toISOString(),
            recommendation: null,
          };
          s.sets.push(set);
          return toSetLog(s.id, set);
        }),
      );
    } catch (e) {
      return Promise.reject(e as Error);
    }
  }

  /**
   * The rules next-set answer, clamped by the FR-31 guardrails, with the server's step reference: set 1 steps from the
   * block's target, later sets from the previous set's stored recommendation (src/modules/coach/service.ts).
   */
  nextSet(req: NextSetRequest): Promise<Recommendation> {
    try {
      return Promise.resolve(
        this.update((d) => {
          const s = this.find(d, req.sessionId);
          const set = s.sets.find((x) => x.exerciseId === req.exerciseId && x.setNumber === req.setNumber);
          if (!set) throw new ApiError(404, 'NOT_FOUND', 'Set not found');
          const earlier = s.sets.filter(
            (x) => x.exerciseId === req.exerciseId && x.setNumber < req.setNumber,
          );
          if (earlier.some((x) => x.pain === 'pain' || x.recommendation?.action === 'stop_exercise'))
            throw new ApiError(422, 'EXERCISE_STOPPED', 'This exercise was stopped for today');

          const exerciseId = set.exerciseId;
          const hold = exerciseMode(exerciseId) === 'hold';
          const block = s.blocks.find((b) => b.exerciseId === exerciseId);
          const prevRec = earlier.find((x) => x.setNumber === req.setNumber - 1)?.recommendation;
          const stored =
            prevRec?.action === 'continue' ? prevRec[hold ? 'targetSeconds' : 'targetReps'] : undefined;
          const prevTarget =
            (req.setNumber > 1 && typeof stored === 'number' ? stored : undefined) ??
            (hold ? block?.targetSeconds : block?.targetReps);
          const input: NextSetInput = {
            exerciseId,
            setNumber: set.setNumber,
            ...(hold
              ? { targetSeconds: prevTarget ?? set.targetSeconds, holdSeconds: set.holdSeconds }
              : { targetReps: prevTarget ?? set.targetReps }),
            repsDone: set.repsDone,
            partialReps: set.partialReps,
            topFormIssue: set.topFormIssue,
            ruleFiredReps: firedCount(set),
            rpe: set.rpe,
            pain: set.pain,
            experience: d.profile?.experience ?? 'beginner',
          };
          const total = hold ? Math.round(set.holdSeconds) : set.reps.length;
          const { recommendation, clamped, clampedBy } = clampRecommendation(input, rulesNextSet(input), {
            ...(prevTarget === undefined ? {} : { prevTarget }),
            ruleShare: Math.min(1, firedCount(set) / Math.max(1, total)),
          });
          const answer: Recommendation = { ...recommendation, clamped, clampedBy, source: 'rules' };
          set.recommendation = answer;
          return answer;
        }),
      );
    } catch (e) {
      return Promise.reject(e as Error);
    }
  }

  complete(sessionId: string): Promise<Session> {
    try {
      return Promise.resolve(
        this.update((d) => {
          const s = this.find(d, sessionId);
          if (s.status !== 'completed') {
            s.status = 'completed';
            s.completedAt = new Date().toISOString();
          }
          return toSession(s);
        }),
      );
    } catch (e) {
      return Promise.reject(e as Error);
    }
  }

  summarise(sessionId: string): Promise<CoachSummary> {
    try {
      return Promise.resolve(
        this.update((d) => {
          const s = this.find(d, sessionId);
          if (s.status === 'completed' && s.summary) return s.summary;
          if (s.sets.length === 0)
            throw new ApiError(422, 'NO_SETS', 'Log at least one set before asking for a summary');
          const { bullets } = rulesSummary({
            sets: s.sets.map((x) => ({
              exerciseId: x.exerciseId,
              setNumber: x.setNumber,
              ...(x.targetReps === undefined ? {} : { targetReps: x.targetReps }),
              ...(x.targetSeconds === undefined ? {} : { targetSeconds: x.targetSeconds }),
              repsDone: x.repsDone,
              holdSeconds: x.holdSeconds,
              partialReps: x.partialReps,
              topFormIssue: x.topFormIssue,
              rpe: x.rpe,
              pain: x.pain,
            })),
          });
          s.summary = { bullets, source: 'rules' };
          return s.summary;
        }),
      );
    } catch (e) {
      return Promise.reject(e as Error);
    }
  }

  // ---------- Moving guest data to an account (CR-1.9) ----------

  /**
   * The guest data as POST /me/import bodies: at most `size` sessions each (sessions without sets are left out) and at
   * most `maxBytes` of JSON. The first body carries the profile, the safety answers and the settings. A session too
   * large for one body on its own is sent without its per-rep detail (`reps: []`). Pass `d` to batch a snapshot.
   */
  importBatches(size = 5, maxBytes = IMPORT_BATCH_MAX_BYTES, d: GuestData = this.read()): ImportRequest[] {
    const sessions = d.sessions
      .filter((s) => s.sets.length > 0)
      .map((s) => toImportSession(s))
      .map((s) => (bytes({ sessions: [s] }) > maxBytes ? withoutRepDetail(s) : s));
    const first: ImportRequest = {
      ...(d.profile ? { profile: d.profile } : {}),
      ...(d.safety
        ? {
            safety: {
              accepted: true,
              answers: d.safety.answers,
              clearanceAcknowledged: d.safety.clearanceAcknowledged,
            },
          }
        : {}),
      ...(Object.keys(d.settings).length > 0 ? { settings: d.settings } : {}),
      sessions: [],
    };
    const batches: ImportRequest[] = [first];
    for (const s of sessions) {
      const last = batches[batches.length - 1]!;
      if (last.sessions.length < size && bytes({ ...last, sessions: [...last.sessions, s] }) <= maxBytes)
        last.sessions.push(s);
      else batches.push({ sessions: [s] });
    }
    return batches;
  }

  /**
   * After a successful import of `sent` (a snapshot read before uploading): re-reads the storage and removes only what
   * was moved, so writes another tab made meanwhile survive. A session goes only when it still has exactly the sets and
   * status that were sent (one still running in a guest tab stays and is merged on a later import); the profile, the
   * safety answers and the settings go only when unchanged; a session without sets goes only when it is over 12 hours
   * old (a recent one may be a workout another tab just opened). Returns how many sessions were removed.
   */
  removeImported(sent: GuestData): number {
    const sentSessions = new Map(
      sent.sessions.filter((s) => s.sets.length > 0).map((s) => [s.id, s] as const),
    );
    let removed = 0;
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const d = this.read();
    const staleBefore = Date.now() - STALE_EMPTY_SESSION_MS;
    d.sessions = d.sessions.filter((s) => {
      // A session never used (no sets) is kept unless it is old: another tab may be about to log its first set.
      if (s.sets.length === 0) return Date.parse(s.startedAt) >= staleBefore;
      const was = sentSessions.get(s.id);
      const gone =
        !!was &&
        was.status === s.status &&
        same(
          was.sets.map((x) => x.id),
          s.sets.map((x) => x.id),
        );
      if (gone) removed++;
      return !gone;
    });
    if (sent.profile !== null && same(d.profile, sent.profile)) d.profile = null;
    if (sent.safety !== null && same(d.safety, sent.safety)) d.safety = null;
    if (Object.keys(sent.settings).length > 0 && same(d.settings, sent.settings)) d.settings = {};
    const empty =
      d.profile === null &&
      d.safety === null &&
      Object.keys(d.settings).length === 0 &&
      d.sessions.length === 0;
    if (empty) this.clear();
    else this.write(d);
    return removed;
  }
}

const bytes = (v: unknown) => new TextEncoder().encode(JSON.stringify(v)).length;

function toImportSession(s: GuestSession): ImportRequest['sessions'][number] {
  return {
    clientId: s.id,
    status: s.status,
    startedAt: s.startedAt,
    completedAt: s.completedAt,
    blocks: s.blocks,
    summary: s.summary ? { bullets: s.summary.bullets.slice(0, 6) } : null,
    sets: s.sets.slice(0, 25).map(({ id, createdAt: _c, recommendation: _r, ...body }) => ({
      ...body,
      clientId: id,
    })),
  };
}

function withoutRepDetail(s: ImportRequest['sessions'][number]): ImportRequest['sessions'][number] {
  return { ...s, sets: s.sets.map((x) => ({ ...x, reps: [] })) };
}

function firedCount(set: SetLogRequest): number {
  const counts = new Map<string, number>();
  for (const r of set.reps) for (const id of new Set(r.rules)) counts.set(id, (counts.get(id) ?? 0) + 1);
  return Math.max(0, ...counts.values());
}

function toSession(s: GuestSession): Session {
  return {
    id: s.id,
    planId: null,
    week: null,
    sessionIndex: null,
    status: s.status,
    blocks: s.blocks,
    startedAt: s.startedAt,
    completedAt: s.completedAt,
  };
}

function toSetLog(sessionId: string, x: GuestSet): SetLog {
  const { id, createdAt, recommendation, reps: _reps, ...rest } = x;
  return { ...rest, id, sessionId, createdAt, recommendation };
}

function toDetail(s: GuestSession): SessionDetail {
  return { ...toSession(s), sets: s.sets.map((x) => toSetLog(s.id, x)), summary: s.summary };
}

/** Exercise ids in catalogue order (FR-5), for the home picker. */
export const GUEST_EXERCISES = EXERCISES.map((e) => ({ id: e.id, name: e.name, mode: exerciseMode(e.id) }));

/** The app's one guest store. */
export const guestStore = new GuestStore();

// The storage-agnostic workout data interface (CR-1.7, CR-1.9). The Workout and Session summary screens talk to this
// port only; `apiStore` implements it against the API for a signed-in user and `guestStore` against the browser for a
// guest. Both answer with the API's shapes (docs/API.md), so the screens do not know which one they use.
import type {
  CoachSummary,
  NextSetRequest,
  Session,
  Recommendation,
  SessionDetail,
  SetLog,
  SetLogRequest,
  UnderstandRequest,
  UnderstandResponse,
} from '@/api/types';

export interface WorkoutDataPort {
  /** 'api' for a signed-in user, 'guest' when everything stays in this browser. */
  readonly kind: 'api' | 'guest';
  getSession(id: string): Promise<SessionDetail>;
  /** Saves one set. Rejects with an `ApiError` whose code is `SET_EXISTS` when that set was already saved. */
  logSet(sessionId: string, body: SetLogRequest): Promise<SetLog>;
  /** The next-set recommendation: the coach API when signed in, the shared rules + FR-31 guardrails for a guest. */
  nextSet(body: NextSetRequest): Promise<Recommendation>;
  complete(sessionId: string): Promise<Session>;
  summarise(sessionId: string): Promise<CoachSummary>;
  /** CR-3: the coach model's reading of a spoken answer. Signed-in users only; a guest has none (phrase rules). */
  understand?(body: UnderstandRequest, signal?: AbortSignal): Promise<UnderstandResponse>;
}

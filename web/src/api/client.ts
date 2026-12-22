import type {
  ApiErrorBody,
  AppConfig,
  CameraLink,
  CameraLinkJoined,
  CoachStatus,
  CoachSummary,
  DeleteAccountRequest,
  ExerciseList,
  Healthz,
  NextSetRequest,
  Recommendation,
  Plan,
  Profile,
  ProfileUpdate,
  RefreshResponse,
  SafetyRequest,
  SafetyResponse,
  Session,
  SessionDetail,
  SessionList,
  UnderstandRequest,
  UnderstandResponse,
  SetLog,
  SetLogRequest,
  StartSessionRequest,
  EmailStartRequest,
  EmailVerifyRequest,
  EmailVerifyResponse,
  ImportRequest,
  ImportResponse,
} from './types';

/** An API failure with the server's error code and message (never a raw stack or SQL). */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details: unknown[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

const BASE = '/api';

let authToken: string | null = null;
export function setAuthToken(token: string | null): void {
  authToken = token;
}
/** The token held in memory now (null when signed out). */
export function getAuthToken(): string | null {
  return authToken;
}

let onUnauthenticated: (() => void) | null = null;
/** Registers the one callback that runs when a call with a token answers 401 UNAUTHENTICATED (D-22). */
export function setUnauthenticatedHandler(handler: (() => void) | null): void {
  onUnauthenticated = handler;
}

/** The only place in the app that calls fetch. */
export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  headers.set('accept', 'application/json');
  if (init.body !== undefined && !headers.has('content-type'))
    headers.set('content-type', 'application/json');
  // The token this call is sent with: a late 401 must not end a newer session.
  const sentToken = authToken;
  if (sentToken) headers.set('authorization', `Bearer ${sentToken}`);

  let res: Response;
  try {
    res = await fetch(`${BASE}${path}`, { ...init, headers });
  } catch {
    throw new ApiError(0, 'NETWORK', 'Could not reach the server. Check your connection and try again.');
  }

  if (res.status === 204) return undefined as T;
  let body: unknown = null;
  try {
    body = await res.json();
  } catch {
    // non-JSON body
  }
  if (!res.ok) {
    const err = (body as ApiErrorBody | null)?.error;
    // D-22: only UNAUTHENTICATED ends the session (CODE_INVALID from verify or DELETE /me does not).
    if (res.status === 401 && err?.code === 'UNAUTHENTICATED' && sentToken && sentToken === authToken)
      onUnauthenticated?.();
    throw new ApiError(
      res.status,
      err?.code ?? 'INTERNAL',
      err?.message ?? 'Something went wrong',
      err?.details ?? [],
    );
  }
  return body as T;
}

export const api = {
  healthz: () => request<Healthz>('/healthz'),
  config: () => request<AppConfig>('/config'),
  emailStart: (body: EmailStartRequest) =>
    request<{ sent: true }>('/auth/email/start', { method: 'POST', body: JSON.stringify(body) }),
  emailVerify: (body: EmailVerifyRequest) =>
    request<EmailVerifyResponse>('/auth/email/verify', { method: 'POST', body: JSON.stringify(body) }),
  /** Cookie refresh (CR-1.4): no token is sent; an empty JSON body forces the CORS preflight (D-46 CSRF). */
  refresh: () => request<RefreshResponse>('/auth/refresh', { method: 'POST', body: '' }),
  logout: () => request<void>('/auth/logout', { method: 'POST', body: '' }),
  importGuest: (body: ImportRequest) =>
    request<ImportResponse>('/me/import', { method: 'POST', body: JSON.stringify(body) }),
  getProfile: () => request<Profile>('/me/profile'),
  saveProfile: (body: ProfileUpdate) =>
    request<Profile>('/me/profile', { method: 'PUT', body: JSON.stringify(body) }),
  deleteAccount: (body: DeleteAccountRequest) =>
    request<void>('/me', { method: 'DELETE', body: JSON.stringify(body) }),
  acceptSafety: (body: SafetyRequest) =>
    request<SafetyResponse>('/me/safety', { method: 'POST', body: JSON.stringify(body) }),
  coachStatus: () => request<CoachStatus>('/coach/status'),
  getExercises: () => request<ExerciseList>('/exercises'),
  getActivePlan: () => request<Plan>('/plans/active'),
  generatePlan: () => request<Plan>('/coach/plan', { method: 'POST' }),
  startSession: (body: StartSessionRequest) =>
    request<Session>('/sessions', { method: 'POST', body: JSON.stringify(body) }),
  getSession: (id: string) => request<SessionDetail>(`/sessions/${encodeURIComponent(id)}`),
  deleteSession: (id: string) => request<void>(`/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' }),
  summariseSession: (sessionId: string) =>
    request<CoachSummary>('/coach/summary', { method: 'POST', body: JSON.stringify({ sessionId }) }),
  logSet: (sessionId: string, body: SetLogRequest) =>
    request<SetLog>(`/sessions/${encodeURIComponent(sessionId)}/sets`, {
      method: 'POST',
      body: JSON.stringify(body),
    }),
  completeSession: (sessionId: string) =>
    request<Session>(`/sessions/${encodeURIComponent(sessionId)}/complete`, { method: 'POST' }),
  nextSet: (body: NextSetRequest) =>
    request<Recommendation>('/coach/next-set', { method: 'POST', body: JSON.stringify(body) }),
  /** CR-3: the coach model's reading of one spoken answer. `signal` lets the caller give up quickly. */
  understand: (body: UnderstandRequest, signal?: AbortSignal) =>
    request<UnderstandResponse>('/coach/understand', { method: 'POST', body: JSON.stringify(body), signal }),
  /** CR-4: opens a link that phones can join as extra cameras. Works without an account. */
  createCameraLink: () => request<CameraLink>('/camera-links', { method: 'POST', body: '' }),
  joinCameraLink: (joinToken: string) =>
    request<CameraLinkJoined>('/camera-links/join', { method: 'POST', body: JSON.stringify({ joinToken }) }),
  listSessions: (limit = 20, offset = 0) => request<SessionList>(`/sessions?limit=${limit}&offset=${offset}`),
};

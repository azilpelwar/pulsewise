import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { ApiError, api, setAuthToken, setUnauthenticatedHandler } from '@/api/client';
import type { AuthUser, LoginRequest, RegisterRequest } from '@/api/types';
import { setLastCoachSource } from './lastCoachSource';

/** The web app renews its token every 30 minutes while open (D-6, NFR-15). */
export const REFRESH_INTERVAL_MS = 30 * 60_000;
/** The API refuses refresh 12 h after the first login (D-6); the web app stops trying at the same point. */
export const REFRESH_MAX_AGE_MS = 12 * 60 * 60_000;
/** sessionStorage key. Holds the token so a reload keeps the session; cleared on logout. */
export const SESSION_KEY = 'pulsewise.session';
/** BroadcastChannel that tells the other tabs of this browser about a logout. */
export const AUTH_CHANNEL = 'pulsewise-auth';

interface Session {
  token: string;
  /** When the user first signed in (ms). Refresh keeps this: it is the start of the 12 h cap. */
  signedInAt: number;
  /** When the token was last issued (ms). */
  refreshedAt: number;
}

function readSession(): Session | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Partial<Session>;
    if (typeof s.token !== 'string' || typeof s.signedInAt !== 'number' || typeof s.refreshedAt !== 'number')
      return null;
    return { token: s.token, signedInAt: s.signedInAt, refreshedAt: s.refreshedAt };
  } catch {
    return null;
  }
}

function writeSession(s: Session | null): void {
  try {
    if (s) sessionStorage.setItem(SESSION_KEY, JSON.stringify(s));
    else sessionStorage.removeItem(SESSION_KEY);
  } catch {
    // storage unavailable (private mode): the session lives in memory only
  }
}

export interface AuthContextValue {
  /** True while a token is held. */
  isAuthenticated: boolean;
  /** POST /api/auth/login, then holds the token. Rejects with the ApiError; the caller shows it. */
  login: (body: LoginRequest) => Promise<AuthUser>;
  /** POST /api/auth/register, then holds the token. */
  register: (body: RegisterRequest) => Promise<AuthUser>;
  /** Clears the token and the cached data. Navigating to /login is the caller's job (RequireAuth does it). */
  logout: () => void;
  /** POST /api/auth/refresh now (e.g. before starting a workout). No-op past the 12 h cap. */
  refreshNow: () => Promise<void>;
}

/** signedInAt of the session in force; lets a late refresh answer detect a logout or a new sign-in. */
let activeSignedInAt: number | null = null;

/** True while a refresh call is in flight, so focus and visibility events do not stack requests. */
let refreshing = false;
/** The open BroadcastChannel, if this browser has one. */
let authChannel: BroadcastChannel | null = null;

const AuthContext = createContext<AuthContextValue | null>(null);

/** Holds the session for the whole app. Mount once, inside QueryClientProvider. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [session, setSession] = useState<Session | null>(() => {
    const stored = readSession();
    activeSignedInAt = stored?.signedInAt ?? null;
    // Set before children render, so their first requests already carry the token.
    setAuthToken(stored?.token ?? null);
    return stored;
  });

  const apply = useCallback((s: Session | null) => {
    activeSignedInAt = s?.signedInAt ?? null;
    setAuthToken(s?.token ?? null);
    writeSession(s);
    setSession(s);
  }, []);

  const logout = useCallback(() => {
    apply(null);
    queryClient.clear();
    setLastCoachSource(null);
    authChannel?.postMessage('logout');
  }, [apply, queryClient]);

  // Multi-tab: a logout in another tab ends this session too (no echo back).
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(AUTH_CHANNEL);
    ch.onmessage = (e: MessageEvent) => {
      if (e.data !== 'logout') return;
      apply(null);
      queryClient.clear();
      setLastCoachSource(null);
    };
    authChannel = ch;
    return () => {
      ch.close();
      authChannel = null;
    };
  }, [apply, queryClient]);

  const refreshNow = useCallback(async () => {
    const current = session;
    if (!current || refreshing || Date.now() - current.signedInAt >= REFRESH_MAX_AGE_MS) return;
    refreshing = true;
    try {
      const { token } = await api.refresh();
      // Ignore a late answer if the user logged out or signed in again meanwhile.
      if (activeSignedInAt !== current.signedInAt) return;
      apply({ ...current, token, refreshedAt: Date.now() });
    } catch (err) {
      // Only UNAUTHENTICATED ends the session (D-22). Anything else (offline, 5xx) keeps the token and
      // tries again at the next tick.
      if (err instanceof ApiError && err.code === 'UNAUTHENTICATED') logout();
    } finally {
      refreshing = false;
    }
  }, [session, apply, logout]);

  useEffect(() => {
    setUnauthenticatedHandler(logout);
    return () => setUnauthenticatedHandler(null);
  }, [logout]);

  useEffect(() => {
    if (!session) return;
    // A token restored after a reload may already be old: renew it right away.
    const stale = Date.now() - session.refreshedAt >= REFRESH_INTERVAL_MS;
    const now = stale ? setTimeout(() => void refreshNow(), 0) : undefined;
    const id = setInterval(() => void refreshNow(), REFRESH_INTERVAL_MS);
    // Timers are throttled or frozen in a hidden tab or a sleeping laptop: catch up when the user returns.
    const onReturn = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - session.refreshedAt >= REFRESH_INTERVAL_MS) void refreshNow();
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    return () => {
      clearTimeout(now);
      clearInterval(id);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
    // Re-armed whenever a new token arrives, so the next renewal is 30 minutes after the last one.
  }, [session, refreshNow]);

  const start = useCallback(
    (token: string) => {
      const now = Date.now();
      apply({ token, signedInAt: now, refreshedAt: now });
    },
    [apply],
  );

  const login = useCallback(
    async (body: LoginRequest) => {
      const res = await api.login(body);
      start(res.token);
      return res.user;
    },
    [start],
  );

  const register = useCallback(
    async (body: RegisterRequest) => {
      const res = await api.register(body);
      start(res.token);
      return res.user;
    },
    [start],
  );

  const value = useMemo<AuthContextValue>(
    () => ({ isAuthenticated: session !== null, login, register, logout, refreshNow }),
    [session, login, register, logout, refreshNow],
  );
  return createElement(AuthContext.Provider, { value }, children);
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

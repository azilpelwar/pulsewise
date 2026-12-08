import { useQueryClient } from '@tanstack/react-query';
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { ApiError, api, setAuthToken, setUnauthenticatedHandler } from '@/api/client';
import type { AuthUser, EmailStartRequest, EmailVerifyRequest, EmailVerifyResponse } from '@/api/types';
import { guestStore } from '@/data/guestStore';
import { clearImportBlock, importGuestData, isPermanentImportError } from '@/data/importGuest';
import { setLastCoachSource } from './lastCoachSource';

/**
 * Sign-in state (CR-1.2, CR-1.4, D-46). The access token lives in memory only, never in localStorage or
 * sessionStorage: every page load asks POST /api/auth/refresh, which renews it from the HttpOnly `pw_refresh` cookie.
 * Only a 401 means guest mode. Any other failure of the first refresh (offline, 5xx, 429) is 'retrying': the session
 * is unknown, so nothing is routed to the guest store; the refresh is tried again with growing waits (and at once when
 * the browser comes back online or the user presses Try again). While open, the token is renewed every 30 minutes.
 */
export const REFRESH_INTERVAL_MS = 30 * 60_000;
/** First-load retries: 2 s, doubling, at most 60 s apart (a 429's Retry-After, up to 5 minutes, wins when longer). */
export const RETRY_MIN_MS = 2_000;
export const RETRY_MAX_MS = 60_000;
const RETRY_AFTER_CAP_MS = 5 * 60_000;
/** BroadcastChannel that tells the other tabs of this browser about a sign-in or sign-out. */
export const AUTH_CHANNEL = 'pulsewise-auth';
/** Web Lock name: one refresh at a time across every tab of this browser (the cookie rotates on each refresh). */
export const REFRESH_LOCK = 'pulsewise-refresh';

export type AuthStatus = 'loading' | 'retrying' | 'guest' | 'signed-in';

/** Guest data the account refused for good (a 4xx other than 429): the user retries or discards it. */
export interface ImportProblem {
  message: string;
}

export interface AuthContextValue {
  status: AuthStatus;
  /** True while a token is held. */
  isAuthenticated: boolean;
  /** True when nobody is signed in: data stays in this browser (CR-1.7). */
  isGuest: boolean;
  user: AuthUser | null;
  /** POST /api/auth/email/start. Rejects with the ApiError; the caller shows it. */
  startEmail: (body: EmailStartRequest) => Promise<void>;
  /** POST /api/auth/email/verify (code or link token), then holds the token and moves guest data (CR-1.9). */
  verify: (body: EmailVerifyRequest) => Promise<EmailVerifyResponse>;
  /** POST /api/auth/logout, then guest mode in every tab. */
  logout: () => Promise<void>;
  /** Forgets the session in this browser without calling the API (after the account was deleted). */
  endSession: () => void;
  /** POST /api/auth/refresh now (e.g. before starting a workout, or Try again while retrying). */
  refreshNow: () => Promise<void>;
  /** Why the first refresh is being retried (status 'retrying'), for the screen to show. */
  retryMessage: string | null;
  /** Set when the account refused the guest data for good; cleared by retryImport or discardGuestData. */
  importProblem: ImportProblem | null;
  /** Sends the refused guest data again. */
  retryImport: () => Promise<void>;
  /** Deletes the refused guest data from this browser. */
  discardGuestData: () => void;
}

interface State {
  status: AuthStatus;
  token: string | null;
  user: AuthUser | null;
  refreshedAt: number;
  retryMessage: string | null;
}

/** The open BroadcastChannel of this tab, if the browser has one. */
let authChannel: BroadcastChannel | null = null;
/** Bumped on every sign-in and sign-out, so a late refresh answer cannot bring back an ended session. */
let generation = 0;

/** The refresh in flight in this tab: callers share it (single flight within a tab). */
let inFlight: Promise<{ token: string; user: AuthUser } | null> | null = null;

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * One cookie refresh, single-flight across tabs: the Web Locks API runs one at a time per browser, so a second tab
 * waits and then refreshes with the already rotated cookie. Without Web Locks, a 401 is retried once shortly after
 * (another tab may have rotated the cookie a moment earlier; the API answers that race with 401, D-46).
 * Resolves null when there is no valid session (401); rejects on other failures (offline, 5xx).
 */
export function refreshSession(): Promise<{ token: string; user: AuthUser } | null> {
  if (inFlight) return inFlight;
  const once = async () => {
    try {
      const r = await api.refresh();
      return { token: r.token, user: r.user };
    } catch (err) {
      if (err instanceof ApiError && err.status === 401) return null;
      throw err;
    }
  };
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  const run = locks
    ? () => locks.request(REFRESH_LOCK, once)
    : async () => (await once()) ?? (await sleep(400), await once());
  inFlight = run().finally(() => {
    inFlight = null;
  });
  return inFlight;
}

const AuthContext = createContext<AuthContextValue | null>(null);

/** Holds the session for the whole app. Mount once, inside QueryClientProvider. */
export function AuthProvider({ children }: { children: ReactNode }) {
  const queryClient = useQueryClient();
  const [state, setState] = useState<State>({
    status: 'loading',
    token: null,
    user: null,
    refreshedAt: 0,
    retryMessage: null,
  });
  const [importProblem, setImportProblem] = useState<ImportProblem | null>(null);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  /** The status as of the last render, for callbacks (a setState updater may run later than the call). */
  const statusRef = useRef<AuthStatus>('loading');
  useEffect(() => {
    statusRef.current = state.status;
  }, [state.status]);
  const retryDelay = useRef(RETRY_MIN_MS);

  const signedIn = useCallback(
    (token: string, user: AuthUser) => {
      setAuthToken(token);
      setState((prev) => {
        // A different account (or guest before): cached data belongs to someone else.
        if (prev.user?.id !== user.id) queryClient.clear();
        return { status: 'signed-in', token, user, refreshedAt: Date.now(), retryMessage: null };
      });
    },
    [queryClient],
  );

  const toGuest = useCallback(() => {
    generation++;
    setAuthToken(null);
    setLastCoachSource(null);
    setState((prev) => {
      // Only an ended session leaves someone's data in the cache; the first answer (loading → guest) keeps public
      // data such as GET /config, so a screen already on show does not flash back to its skeleton.
      if (prev.status !== 'loading' && prev.status !== 'retrying') queryClient.clear();
      return { status: 'guest', token: null, user: null, refreshedAt: 0, retryMessage: null };
    });
  }, [queryClient]);

  const clearRetry = useCallback(() => {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
  }, []);

  const refreshNow = useCallback(async () => {
    const gen = generation;
    clearRetry();
    try {
      const r = await refreshSession();
      if (gen !== generation) return;
      retryDelay.current = RETRY_MIN_MS;
      if (r) signedIn(r.token, r.user);
      else toGuest();
    } catch (err) {
      if (gen !== generation) return;
      // Offline, a server error or 429: not an answer about the session. A signed-in tab keeps its session and tries
      // again at the next tick (D-22). Before the first answer the session is unknown: never fall back to guest mode
      // (a reload mid-workout would read a server session from the guest store); retry with growing waits.
      if (statusRef.current !== 'loading' && statusRef.current !== 'retrying') return;
      statusRef.current = 'retrying';
      setState((prev) => {
        if (prev.status !== 'loading' && prev.status !== 'retrying') return prev;
        const message =
          err instanceof ApiError && err.status === 429
            ? 'The server is busy. Trying again shortly.'
            : err instanceof ApiError && err.status === 0
              ? 'You seem to be offline. Trying again when the connection is back.'
              : 'The server did not answer. Trying again shortly.';
        return { ...prev, status: 'retrying', retryMessage: message };
      });
      const retryAfter =
        err instanceof ApiError && err.status === 429
          ? Number((err.details[0] as { retryAfterSeconds?: unknown } | undefined)?.retryAfterSeconds) * 1000
          : 0;
      const wait = Math.max(
        retryDelay.current,
        Number.isFinite(retryAfter) ? Math.min(retryAfter, RETRY_AFTER_CAP_MS) : 0,
      );
      retryDelay.current = Math.min(retryDelay.current * 2, RETRY_MAX_MS);
      retryTimer.current = setTimeout(() => void refreshNowRef.current(), wait);
    }
  }, [signedIn, toGuest, clearRetry]);
  const refreshNowRef = useRef(refreshNow);
  useEffect(() => {
    refreshNowRef.current = refreshNow;
  }, [refreshNow]);
  useEffect(() => clearRetry, [clearRetry]);

  // While retrying: the browser coming back online is worth a try at once.
  useEffect(() => {
    if (state.status !== 'retrying') return;
    const online = () => void refreshNow();
    window.addEventListener('online', online);
    return () => window.removeEventListener('online', online);
  }, [state.status, refreshNow]);

  // First load: is there a session behind the cookie?
  useEffect(() => {
    const t = setTimeout(() => void refreshNow(), 0);
    return () => clearTimeout(t);
  }, [refreshNow]);

  // Multi-tab: a sign-out elsewhere ends this tab's session; a sign-in elsewhere picks up the new cookie.
  useEffect(() => {
    if (typeof BroadcastChannel === 'undefined') return;
    const ch = new BroadcastChannel(AUTH_CHANNEL);
    ch.onmessage = (e: MessageEvent) => {
      if (e.data === 'logout') toGuest();
      if (e.data === 'signin') void refreshNow();
    };
    authChannel = ch;
    return () => {
      ch.close();
      authChannel = null;
    };
  }, [toGuest, refreshNow]);

  useEffect(() => {
    setUnauthenticatedHandler(toGuest);
    return () => setUnauthenticatedHandler(null);
  }, [toGuest]);

  // Renew every 30 minutes while signed in; catch up when a hidden tab or a sleeping laptop comes back.
  useEffect(() => {
    if (state.status !== 'signed-in') return;
    const id = setInterval(() => void refreshNow(), REFRESH_INTERVAL_MS);
    const onReturn = () => {
      if (document.visibilityState === 'hidden') return;
      if (Date.now() - state.refreshedAt >= REFRESH_INTERVAL_MS) void refreshNow();
    };
    document.addEventListener('visibilitychange', onReturn);
    window.addEventListener('focus', onReturn);
    return () => {
      clearInterval(id);
      document.removeEventListener('visibilitychange', onReturn);
      window.removeEventListener('focus', onReturn);
    };
  }, [state.status, state.refreshedAt, refreshNow]);

  // Guest data moves to the account once, on the first signed-in load of this browser (CR-1.9). importGuestData is
  // single-flight, so this and verify() share one upload. A permanent refusal (4xx other than 429) is shown with
  // Try again / Discard and not sent again on its own; anything else stays in the browser for the next load.
  const runImport = useCallback(
    async (opts: { force?: boolean } = {}) => {
      try {
        const out = await importGuestData(guestStore, opts);
        setImportProblem(null);
        if (out.moved) void queryClient.invalidateQueries();
      } catch (err) {
        if (isPermanentImportError(err)) setImportProblem({ message: err.message });
      }
    },
    [queryClient],
  );
  useEffect(() => {
    if (state.status !== 'signed-in') return;
    void runImport();
  }, [state.status, state.user?.id, runImport]);

  const retryImport = useCallback(async () => {
    clearImportBlock();
    await runImport({ force: true });
  }, [runImport]);

  const discardGuestData = useCallback(() => {
    guestStore.clear();
    clearImportBlock();
    setImportProblem(null);
  }, []);

  const startEmail = useCallback(async (body: EmailStartRequest) => {
    await api.emailStart(body);
  }, []);

  const verify = useCallback(
    async (body: EmailVerifyRequest) => {
      const res = await api.emailVerify(body);
      generation++;
      signedIn(res.token, res.user);
      authChannel?.postMessage('signin');
      // Guest data first, so the caller's next read (onboarding needed?) already sees the imported safety notice.
      await runImport();
      return res;
    },
    [signedIn, runImport],
  );

  const logout = useCallback(async () => {
    try {
      await api.logout();
    } catch {
      // The cookie is cleared server-side when reachable; locally the session ends either way.
    }
    toGuest();
    authChannel?.postMessage('logout');
  }, [toGuest]);

  const endSession = useCallback(() => {
    toGuest();
    authChannel?.postMessage('logout');
  }, [toGuest]);

  const value = useMemo<AuthContextValue>(
    () => ({
      status: state.status,
      isAuthenticated: state.status === 'signed-in',
      isGuest: state.status === 'guest',
      user: state.user,
      startEmail,
      verify,
      logout,
      endSession,
      refreshNow,
      retryMessage: state.retryMessage,
      importProblem,
      retryImport,
      discardGuestData,
    }),
    [
      state.status,
      state.user,
      state.retryMessage,
      startEmail,
      verify,
      logout,
      endSession,
      refreshNow,
      importProblem,
      retryImport,
      discardGuestData,
    ],
  );
  return createElement(AuthContext.Provider, { value }, children);
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside <AuthProvider>');
  return ctx;
}

/**
 * True for a guest. Outside an AuthProvider (component tests of one screen) the app is treated as signed in, so
 * those tests keep exercising the API path they mock.
 */
export function useIsGuest(): boolean {
  return useContext(AuthContext)?.status === 'guest';
}

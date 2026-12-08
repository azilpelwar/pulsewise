// @covers auth, import
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, request } from '@/api/client';
import { SAFETY_KEYS, type SafetyAnswers } from '@/api/types';
import { setLastCoachSource, useLastCoachSource } from './lastCoachSource';
import {
  AuthProvider,
  REFRESH_INTERVAL_MS,
  REFRESH_LOCK,
  RETRY_MIN_MS,
  refreshSession,
  useAuth,
} from './useAuth';

vi.mock('@/api/client', async (orig) => {
  const real = await orig<typeof import('@/api/client')>();
  return {
    ...real,
    api: {
      config: vi.fn(),
      emailStart: vi.fn(),
      emailVerify: vi.fn(),
      refresh: vi.fn(),
      logout: vi.fn(),
      importGuest: vi.fn(),
      getProfile: vi.fn(),
    },
  };
});

const user = { id: 'u1', email: 'a@b.com', createdAt: '2026-12-07T10:00:00.000Z' };
const unauth = () => new ApiError(401, 'UNAUTHENTICATED', 'Sign in again');

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <AuthProvider>{children}</AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

class FakeChannel {
  static all: FakeChannel[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  posted: unknown[] = [];
  closed = false;
  constructor(public name: string) {
    FakeChannel.all.push(this);
  }
  postMessage(m: unknown) {
    this.posted.push(m);
  }
  close() {
    this.closed = true;
  }
}

function expectNoStoredToken(token: string) {
  for (const store of [localStorage, sessionStorage])
    for (let i = 0; i < store.length; i++) expect(store.getItem(store.key(i)!) ?? '').not.toContain(token);
}

describe('useAuth', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    FakeChannel.all = [];
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    for (const fn of Object.values(api)) vi.mocked(fn).mockReset();
    vi.mocked(api.logout).mockResolvedValue(undefined);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('is a guest when the refresh probe answers 401', async () => {
    vi.mocked(api.refresh).mockRejectedValue(unauth());
    const { result } = renderHook(() => useAuth(), { wrapper });
    expect(result.current.status).toBe('loading');
    await waitFor(() => expect(result.current.status).toBe('guest'));
    expect(result.current.isGuest).toBe(true);
    expect(result.current.isAuthenticated).toBe(false);
  });

  it('signs in from the refresh cookie on load and keeps the token in memory only', async () => {
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-secret-1', user });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    expect(result.current.user).toEqual(user);
    expectNoStoredToken('tok-secret-1');
  });

  it('never turns into a guest when the first refresh cannot reach the server: it retries until an answer', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.mocked(api.refresh)
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'))
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'))
      .mockResolvedValue({ token: 'tok-1', user });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.status).toBe('retrying');
    expect(result.current.isGuest).toBe(false);
    expect(result.current.isAuthenticated).toBe(false);
    expect(result.current.retryMessage).toMatch(/offline/i);
    // Growing waits: 2 s, then 4 s.
    await act(() => vi.advanceTimersByTimeAsync(RETRY_MIN_MS));
    expect(api.refresh).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('retrying');
    await act(() => vi.advanceTimersByTimeAsync(RETRY_MIN_MS));
    expect(api.refresh).toHaveBeenCalledTimes(2);
    await act(() => vi.advanceTimersByTimeAsync(RETRY_MIN_MS));
    expect(api.refresh).toHaveBeenCalledTimes(3);
    expect(result.current.status).toBe('signed-in');
    expect(result.current.user).toEqual(user);
  });

  it.each([
    ['503', new ApiError(503, 'INTERNAL', 'Something went wrong')],
    ['429', new ApiError(429, 'RATE_LIMITED', 'Too many requests', [{ retryAfterSeconds: 3 }])],
  ])('ends signed in when the first refresh answers %s and the next one 200', async (_code, err) => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'Date'] });
    vi.mocked(api.refresh).mockRejectedValueOnce(err).mockResolvedValue({ token: 'tok-1', user });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.status).toBe('retrying');
    await act(() => vi.advanceTimersByTimeAsync(3000));
    expect(result.current.status).toBe('signed-in');
    expect(api.refresh).toHaveBeenCalledTimes(2);
  });

  it('retries at once when the browser comes back online or the user asks', async () => {
    vi.mocked(api.refresh)
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'))
      .mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'))
      .mockResolvedValue({ token: 'tok-1', user });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('retrying'));
    await act(async () => void window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(api.refresh).toHaveBeenCalledTimes(2));
    expect(result.current.status).toBe('retrying');
    await act(() => result.current.refreshNow());
    expect(result.current.status).toBe('signed-in');
  });

  it('still becomes a guest after retrying when the server answers 401', async () => {
    vi.mocked(api.refresh)
      .mockRejectedValueOnce(new ApiError(503, 'INTERNAL', 'down'))
      .mockRejectedValue(unauth());
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('retrying'));
    await act(() => result.current.refreshNow());
    expect(result.current.status).toBe('guest');
  });

  it('refreshes on tab return when the interval passed without a tick', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-12-07T08:00:00Z'));
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-1', user });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.status).toBe('signed-in');
    expect(api.refresh).toHaveBeenCalledTimes(1);
    // A fresh token: coming back to the tab does not refresh.
    await act(async () => void window.dispatchEvent(new Event('focus')));
    expect(api.refresh).toHaveBeenCalledTimes(1);
    // A sleeping laptop: the clock moves 40 min but no timer fires.
    vi.setSystemTime(Date.now() + 40 * 60_000);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(api.refresh).toHaveBeenCalledTimes(2);
    expect(result.current.status).toBe('signed-in');
  });

  it('keeps the user signed in when a late 401 belongs to an earlier token', async () => {
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-A', user });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    let answer!: (r: Response) => void;
    vi.stubGlobal(
      'fetch',
      vi.fn(() => new Promise<Response>((r) => (answer = r))),
    );
    // A call sent with tok-A is still out when a new sign-in replaces the token with tok-B.
    const late = request('/me/profile').catch(() => undefined);
    vi.mocked(api.emailVerify).mockResolvedValue({ token: 'tok-B', user, created: false });
    vi.mocked(api.importGuest).mockResolvedValue({
      sessions: [],
      profileFieldsFilled: [],
      safetyImported: false,
    });
    await act(() => result.current.verify({ email: 'a@b.com', code: '123456' }));
    await act(async () => {
      answer(
        new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'x', details: [] } }), {
          status: 401,
        }),
      );
      await late;
    });
    expect(result.current.status).toBe('signed-in');
    expect(result.current.isAuthenticated).toBe(true);
  });

  it('verifies the emailed code, tells other tabs and keeps no token in storage', async () => {
    vi.mocked(api.refresh).mockRejectedValue(unauth());
    vi.mocked(api.emailVerify).mockResolvedValue({ token: 'tok-secret-2', user, created: true });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('guest'));
    await act(() => result.current.verify({ email: 'a@b.com', code: '123456' }));
    expect(result.current.status).toBe('signed-in');
    expect(FakeChannel.all[0]!.posted).toContain('signin');
    expectNoStoredToken('tok-secret-2');
  });

  it('signs out through POST /auth/logout and announces it to other tabs', async () => {
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-1', user });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    await act(() => result.current.logout());
    expect(api.logout).toHaveBeenCalledTimes(1);
    expect(result.current.status).toBe('guest');
    expect(FakeChannel.all[0]!.posted).toEqual(['logout']);
  });

  it('signs out locally even when the logout call fails', async () => {
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-1', user });
    vi.mocked(api.logout).mockRejectedValue(new ApiError(0, 'NETWORK', 'offline'));
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    await act(() => result.current.logout());
    expect(result.current.status).toBe('guest');
  });

  it('follows a sign-out and a sign-in from another tab', async () => {
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-1', user });
    const { result, unmount } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    expect(FakeChannel.all[0]!.name).toBe('pulsewise-auth');

    act(() => FakeChannel.all[0]!.onmessage?.({ data: 'logout' }));
    expect(result.current.status).toBe('guest');
    expect(FakeChannel.all[0]!.posted).toEqual([]);

    act(() => FakeChannel.all[0]!.onmessage?.({ data: 'signin' }));
    await waitFor(() => expect(result.current.status).toBe('signed-in'));
    unmount();
    expect(FakeChannel.all[0]!.closed).toBe(true);
  });

  it('renews the token every 30 minutes while signed in', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-1', user });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(result.current.status).toBe('signed-in');
    expect(api.refresh).toHaveBeenCalledTimes(1);
    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS));
    expect(api.refresh).toHaveBeenCalledTimes(2);
  });

  it('goes to guest mode on UNAUTHENTICATED from a call made with the token, but not on CODE_INVALID', async () => {
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-1', user });
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const reply = (status: number, code: string) =>
      new Response(JSON.stringify({ error: { code, message: 'x', details: [] } }), { status });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('signed-in'));

    fetchMock.mockResolvedValueOnce(reply(401, 'CODE_INVALID'));
    await act(() => request('/me', { method: 'DELETE' }).catch(() => undefined));
    expect(result.current.status).toBe('signed-in');

    fetchMock.mockResolvedValueOnce(reply(401, 'UNAUTHENTICATED'));
    await act(() => request('/me/profile').catch(() => undefined));
    expect(result.current.status).toBe('guest');
  });

  it('clears the last coach source on sign-out', async () => {
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-1', user });
    const { result } = renderHook(() => ({ auth: useAuth(), source: useLastCoachSource() }), { wrapper });
    await waitFor(() => expect(result.current.auth.status).toBe('signed-in'));
    act(() => setLastCoachSource('hosted'));
    expect(result.current.source).toBe('hosted');
    await act(() => result.current.auth.logout());
    expect(result.current.source).toBeNull();
  });

  it('refreshes once across tabs', async () => {
    // Web Locks: one holder at a time per browser; the second tab runs after the first finishes.
    let queue = Promise.resolve();
    const lockNames: string[] = [];
    vi.stubGlobal('navigator', {
      ...navigator,
      locks: {
        request: (name: string, fn: () => Promise<unknown>) => {
          lockNames.push(name);
          const run = queue.then(fn);
          queue = run.then(
            () => undefined,
            () => undefined,
          );
          return run;
        },
      },
    });
    let calls = 0;
    let active = 0;
    let maxActive = 0;
    vi.mocked(api.refresh).mockImplementation(async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      calls++;
      await new Promise((r) => setTimeout(r, 5));
      active--;
      return { token: `tok-${calls}`, user };
    });

    // Within one tab, callers share the one request in flight.
    const [a, b] = await Promise.all([refreshSession(), refreshSession()]);
    expect(calls).toBe(1);
    expect(a).toEqual(b);

    // Two tabs (two providers) at once: each refreshes, but never at the same time, so the rotated cookie is
    // never presented twice; both end up signed in.
    const tab1 = renderHook(() => useAuth(), { wrapper });
    const tab2 = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(tab1.result.current.status).toBe('signed-in'));
    await waitFor(() => expect(tab2.result.current.status).toBe('signed-in'));
    expect(maxActive).toBe(1);
    expect(lockNames.every((n) => n === REFRESH_LOCK)).toBe(true);
  });

  it('retries a 401 once without Web Locks, since another tab may have just rotated the cookie', async () => {
    vi.stubGlobal('navigator', { ...navigator, locks: undefined });
    vi.mocked(api.refresh).mockRejectedValueOnce(unauth()).mockResolvedValueOnce({ token: 'tok-2', user });
    await expect(refreshSession()).resolves.toEqual({ token: 'tok-2', user });
    expect(api.refresh).toHaveBeenCalledTimes(2);
  });

  it('moves guest data to the account after sign-in, then clears it', async () => {
    const { guestStore } = await import('@/data/guestStore');
    guestStore.clear();
    guestStore.acceptSafety({
      accepted: true,
      answers: Object.fromEntries(SAFETY_KEYS.map((k) => [k, false])) as SafetyAnswers,
    });
    vi.mocked(api.refresh).mockRejectedValue(unauth());
    vi.mocked(api.emailVerify).mockResolvedValue({ token: 'tok-1', user, created: true });
    vi.mocked(api.importGuest).mockResolvedValue({
      sessions: [],
      profileFieldsFilled: [],
      safetyImported: true,
    });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(result.current.status).toBe('guest'));
    await act(() => result.current.verify({ email: 'a@b.com', code: '123456' }));
    expect(api.importGuest).toHaveBeenCalledTimes(1);
    expect(guestStore.hasData()).toBe(false);
  });

  it('shows a permanent import refusal with Try again and Discard, and does not send it again on its own', async () => {
    const { guestStore } = await import('@/data/guestStore');
    const { clearImportBlock } = await import('@/data/importGuest');
    guestStore.clear();
    clearImportBlock();
    guestStore.saveSettings({ camera: { mirror: false } });
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-1', user });
    vi.mocked(api.importGuest).mockRejectedValue(new ApiError(400, 'VALIDATION_ERROR', 'Bad guest data'));
    const first = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(first.result.current.importProblem).toEqual({ message: 'Bad guest data' }));
    expect(api.importGuest).toHaveBeenCalledTimes(1);
    first.unmount();

    // The next page load: the same data is not sent again; the problem is shown at once.
    const second = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(second.result.current.importProblem).toEqual({ message: 'Bad guest data' }));
    expect(api.importGuest).toHaveBeenCalledTimes(1);

    // Try again sends it; when it works the problem goes and the data moves.
    vi.mocked(api.importGuest).mockResolvedValue({
      sessions: [],
      profileFieldsFilled: [],
      safetyImported: false,
    });
    await act(() => second.result.current.retryImport());
    expect(api.importGuest).toHaveBeenCalledTimes(2);
    expect(second.result.current.importProblem).toBeNull();
    expect(guestStore.hasData()).toBe(false);
  });

  it('discards refused guest data on request, and keeps retrying quietly after a 429', async () => {
    const { guestStore } = await import('@/data/guestStore');
    const { clearImportBlock } = await import('@/data/importGuest');
    guestStore.clear();
    clearImportBlock();
    guestStore.saveSettings({ camera: { mirror: false } });
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-1', user });
    vi.mocked(api.importGuest).mockRejectedValue(new ApiError(429, 'RATE_LIMITED', 'Later'));
    const a = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(api.importGuest).toHaveBeenCalledTimes(1));
    expect(a.result.current.importProblem).toBeNull();
    a.unmount();
    const b = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(api.importGuest).toHaveBeenCalledTimes(2));

    vi.mocked(api.importGuest).mockRejectedValue(new ApiError(422, 'IMPORT_LIMIT_REACHED', 'Too many'));
    b.unmount();
    const c = renderHook(() => useAuth(), { wrapper });
    await waitFor(() => expect(c.result.current.importProblem).toEqual({ message: 'Too many' }));
    act(() => c.result.current.discardGuestData());
    expect(c.result.current.importProblem).toBeNull();
    expect(guestStore.hasData()).toBe(false);
  });

  it('throws a clear error outside the provider', () => {
    const Probe = () => {
      useAuth();
      return null;
    };
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<Probe />)).toThrow(/AuthProvider/);
    expect(screen).toBeDefined();
  });
});

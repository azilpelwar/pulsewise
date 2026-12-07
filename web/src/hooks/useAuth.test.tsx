// @covers auth
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, renderHook, screen } from '@testing-library/react';
import type { ReactNode } from 'react';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, request } from '@/api/client';
import { setLastCoachSource, useLastCoachSource } from './lastCoachSource';
import { AuthProvider, REFRESH_INTERVAL_MS, REFRESH_MAX_AGE_MS, SESSION_KEY, useAuth } from './useAuth';

vi.mock('@/api/client', async (orig) => {
  const real = await orig<typeof import('@/api/client')>();
  return {
    ...real,
    api: { config: vi.fn(), login: vi.fn(), register: vi.fn(), refresh: vi.fn(), getProfile: vi.fn() },
  };
});

const user = { id: 'u1', email: 'a@b.com', createdAt: '2026-12-07T10:00:00.000Z' };

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <AuthProvider>{children}</AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>
  );
}

function seed(token: string, signedInAt: number, refreshedAt = signedInAt) {
  sessionStorage.setItem(SESSION_KEY, JSON.stringify({ token, signedInAt, refreshedAt }));
}

describe('useAuth', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'Date'] });
    vi.setSystemTime(new Date('2026-12-07T08:00:00Z'));
    sessionStorage.clear();
    for (const fn of Object.values(api)) vi.mocked(fn).mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('keeps the token in memory and sessionStorage after login and clears both on logout', async () => {
    vi.mocked(api.login).mockResolvedValue({ token: 'tok-1', user });
    const { result } = renderHook(() => useAuth(), { wrapper });
    expect(result.current.isAuthenticated).toBe(false);
    await act(() => result.current.login({ email: 'a@b.com', password: 'Passw0rd!' }));
    expect(result.current.isAuthenticated).toBe(true);
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY)!).token).toBe('tok-1');
    act(() => result.current.logout());
    expect(result.current.isAuthenticated).toBe(false);
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });

  it('restores a session after a reload', () => {
    seed('tok-old', Date.now());
    const { result } = renderHook(() => useAuth(), { wrapper });
    expect(result.current.isAuthenticated).toBe(true);
  });

  it('refreshes every 30 minutes and stores the new token', async () => {
    seed('tok-1', Date.now());
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-2' });
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS));
    expect(api.refresh).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY)!).token).toBe('tok-2');
    expect(result.current.isAuthenticated).toBe(true);
  });

  it('refreshes at once when the stored token is older than the interval', async () => {
    seed('tok-1', Date.now() - 31 * 60_000);
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-2' });
    renderHook(() => useAuth(), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(0));
    expect(api.refresh).toHaveBeenCalledTimes(1);
  });

  it('does not refresh once the 12 h cap since sign-in is reached (D-6)', async () => {
    seed('tok-1', Date.now() - REFRESH_MAX_AGE_MS + 10 * 60_000, Date.now());
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-2' });
    renderHook(() => useAuth(), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS));
    expect(api.refresh).not.toHaveBeenCalled();
  });

  it('refreshes on tab return when the interval passed without a tick', async () => {
    seed('tok-1', Date.now());
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-2' });
    renderHook(() => useAuth(), { wrapper });
    // A sleeping laptop: the clock moves 40 min but no timer fires.
    vi.setSystemTime(Date.now() + 40 * 60_000);
    await act(async () => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(api.refresh).toHaveBeenCalledTimes(1);
    expect(JSON.parse(sessionStorage.getItem(SESSION_KEY)!).token).toBe('tok-2');
  });

  it('does not refresh on tab return when the token is fresh or the 12 h cap is reached', async () => {
    seed('tok-1', Date.now());
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-2' });
    renderHook(() => useAuth(), { wrapper });
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(api.refresh).not.toHaveBeenCalled();
    vi.setSystemTime(Date.now() + REFRESH_MAX_AGE_MS);
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
    });
    expect(api.refresh).not.toHaveBeenCalled();
  });

  it('logs out when refresh answers UNAUTHENTICATED', async () => {
    seed('tok-1', Date.now());
    vi.mocked(api.refresh).mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'Sign in again'));
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS));
    expect(result.current.isAuthenticated).toBe(false);
  });

  it('stays signed in when refresh fails for another reason (D-22)', async () => {
    seed('tok-1', Date.now());
    vi.mocked(api.refresh).mockRejectedValue(new ApiError(0, 'NETWORK', 'offline'));
    const { result } = renderHook(() => useAuth(), { wrapper });
    await act(() => vi.advanceTimersByTimeAsync(REFRESH_INTERVAL_MS));
    expect(result.current.isAuthenticated).toBe(true);
  });

  it('logs out on UNAUTHENTICATED from any call but not on INVALID_CREDENTIALS', async () => {
    seed('tok-1', Date.now());
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const reply = (status: number, code: string) =>
      new Response(JSON.stringify({ error: { code, message: 'x', details: [] } }), { status });
    const { result } = renderHook(() => useAuth(), { wrapper });

    fetchMock.mockResolvedValueOnce(reply(401, 'INVALID_CREDENTIALS'));
    await act(() => request('/me', { method: 'DELETE' }).catch(() => undefined));
    expect(result.current.isAuthenticated).toBe(true);

    fetchMock.mockResolvedValueOnce(reply(401, 'UNAUTHENTICATED'));
    await act(() => request('/me/profile').catch(() => undefined));
    expect(result.current.isAuthenticated).toBe(false);
    vi.unstubAllGlobals();
  });

  it('tells other tabs about a logout and follows a logout from another tab', async () => {
    const channels: FakeChannel[] = [];
    class FakeChannel {
      onmessage: ((e: { data: unknown }) => void) | null = null;
      posted: unknown[] = [];
      closed = false;
      constructor(public name: string) {
        channels.push(this);
      }
      postMessage(m: unknown) {
        this.posted.push(m);
      }
      close() {
        this.closed = true;
      }
    }
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    seed('tok-1', Date.now());
    const { result, unmount } = renderHook(() => useAuth(), { wrapper });
    expect(channels[0]?.name).toBe('pulsewise-auth');

    // Another tab logs out: this one follows, without echoing the message back.
    act(() => channels[0]!.onmessage?.({ data: 'logout' }));
    expect(result.current.isAuthenticated).toBe(false);
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
    expect(channels[0]!.posted).toEqual([]);

    // A logout here is announced.
    vi.mocked(api.login).mockResolvedValue({ token: 'tok-2', user });
    await act(() => result.current.login({ email: 'a@b.com', password: 'Passw0rd!' }));
    act(() => result.current.logout());
    expect(channels[0]!.posted).toEqual(['logout']);

    unmount();
    expect(channels[0]!.closed).toBe(true);
    vi.unstubAllGlobals();
  });

  it('clears the last coach source on every kind of logout', async () => {
    class FakeChannel {
      static all: FakeChannel[] = [];
      onmessage: ((e: { data: unknown }) => void) | null = null;
      constructor() {
        FakeChannel.all.push(this);
      }
      postMessage() {}
      close() {}
    }
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    seed('tok-1', Date.now());
    const { result } = renderHook(() => ({ auth: useAuth(), source: useLastCoachSource() }), { wrapper });

    // explicit logout
    act(() => setLastCoachSource('hosted'));
    expect(result.current.source).toBe('hosted');
    act(() => result.current.auth.logout());
    expect(result.current.source).toBeNull();

    // logout broadcast from another tab
    vi.mocked(api.login).mockResolvedValue({ token: 'tok-2', user });
    await act(() => result.current.auth.login({ email: 'a@b.com', password: 'Passw0rd!' }));
    act(() => setLastCoachSource('local'));
    act(() => FakeChannel.all.at(-1)!.onmessage?.({ data: 'logout' }));
    expect(result.current.source).toBeNull();

    // a 401 on a call with the token
    await act(() => result.current.auth.login({ email: 'a@b.com', password: 'Passw0rd!' }));
    act(() => setLastCoachSource('rules'));
    fetchMock.mockResolvedValueOnce(
      new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'x', details: [] } }), {
        status: 401,
      }),
    );
    await act(() => request('/me/profile').catch(() => undefined));
    expect(result.current.auth.isAuthenticated).toBe(false);
    expect(result.current.source).toBeNull();
    vi.unstubAllGlobals();
  });

  it('works where BroadcastChannel does not exist', () => {
    vi.stubGlobal('BroadcastChannel', undefined);
    seed('tok-1', Date.now());
    const { result } = renderHook(() => useAuth(), { wrapper });
    act(() => result.current.logout());
    expect(result.current.isAuthenticated).toBe(false);
    vi.unstubAllGlobals();
  });

  it('keeps the user signed in when a late 401 belongs to an earlier token', async () => {
    seed('tok-A', Date.now());
    const reply = vi.fn();
    let answer!: (r: Response) => void;
    reply.mockReturnValue(new Promise<Response>((r) => (answer = r)));
    vi.stubGlobal('fetch', reply);
    vi.mocked(api.login).mockResolvedValue({ token: 'tok-B', user });
    const { result } = renderHook(() => useAuth(), { wrapper });
    const late = request('/me/profile').catch(() => undefined);
    await act(() => result.current.login({ email: 'a@b.com', password: 'Passw0rd!' }));
    await act(async () => {
      answer(
        new Response(JSON.stringify({ error: { code: 'UNAUTHENTICATED', message: 'x', details: [] } }), {
          status: 401,
        }),
      );
      await late;
    });
    expect(result.current.isAuthenticated).toBe(true);
    vi.unstubAllGlobals();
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

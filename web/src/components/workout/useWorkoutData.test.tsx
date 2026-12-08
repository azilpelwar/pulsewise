// @covers Workout, auth, import
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, waitFor } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import { apiStore } from '@/data/apiStore';
import { guestStore } from '@/data/guestStore';
import { AuthProvider, useAuth } from '@/hooks/useAuth';
import { useWorkoutData } from './useWorkoutData';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { refresh: vi.fn(), importGuest: vi.fn(), logout: vi.fn() },
}));

class FakeChannel {
  static all: FakeChannel[] = [];
  onmessage: ((e: { data: unknown }) => void) | null = null;
  constructor(public name: string) {
    FakeChannel.all.push(this);
  }
  postMessage() {}
  close() {}
}

const user = { id: 'u1', email: 'a@b.com', createdAt: '2026-12-07T10:00:00.000Z' };

function wrapper({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider client={new QueryClient()}>
      <AuthProvider>{children}</AuthProvider>
    </QueryClientProvider>
  );
}

describe('useWorkoutData', () => {
  beforeEach(() => {
    localStorage.clear();
    FakeChannel.all = [];
    vi.stubGlobal('BroadcastChannel', FakeChannel);
    vi.mocked(api.refresh).mockReset();
    vi.mocked(api.importGuest).mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('keeps a running guest workout on the guest store when another tab signs in', async () => {
    vi.mocked(api.refresh).mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'x'));
    const seen: { status: string; port: unknown }[] = [];
    let auth: ReturnType<typeof useAuth> | null = null;
    function Workout() {
      const port = useWorkoutData();
      seen.push({ status: auth!.status, port });
      return null;
    }
    // Like AuthRoot: the screen mounts once the first refresh has answered.
    function Root() {
      auth = useAuth();
      return auth.status === 'loading' ? null : <Workout />;
    }
    render(<Root />, { wrapper });
    await waitFor(() => expect(auth?.status).toBe('guest'));
    expect(seen.at(-1)!.port).toBe(guestStore);

    // Another tab signs in: this tab picks up the session, but the running workout keeps its port until it ends.
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-1', user });
    vi.mocked(api.importGuest).mockResolvedValue({
      sessions: [],
      profileFieldsFilled: [],
      safetyImported: false,
    });
    act(() => FakeChannel.all[0]!.onmessage?.({ data: 'signin' }));
    await waitFor(() => expect(seen.at(-1)!.status).toBe('signed-in'));
    expect(seen.at(-1)!.port).toBe(guestStore);
    expect(seen.every((x) => x.port !== apiStore)).toBe(true);
  });
});

// @covers Workout, camera-link
import { LINK_CLOSE } from '@shared/camera-link';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import { squatPose } from '@/vision/core/testing/synth';
import { encodeFrame } from './frames';
import { TestSocket } from './testSocket';
import { useHostLink } from './useHostLink';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { createCameraLink: vi.fn() },
}));
const create = vi.mocked(api.createCameraLink);
const link = {
  hostToken: 'host-token',
  joinToken: 'join-token',
  maxPhones: 2,
  expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
};

beforeEach(() => {
  sessionStorage.clear();
  create.mockReset().mockResolvedValue(link);
  TestSocket.install();
});
afterEach(() => vi.unstubAllGlobals());

const setup = (onFrame = vi.fn()) => ({ onFrame, ...renderHook(() => useHostLink('s-1', onFrame)) });
async function opened() {
  const h = setup();
  await act(() => h.result.current.open());
  TestSocket.last.open({ role: 'host', phones: [] });
  return h;
}

describe('useHostLink', () => {
  it('connects only once a code was asked for, and puts the token after # in the phone address', async () => {
    const { result } = setup();
    expect(result.current.status).toBe('off');
    expect(TestSocket.all).toHaveLength(0);
    await act(() => result.current.open());
    expect(result.current.status).toBe('reconnecting');
    expect(result.current.url).toBe(`${window.location.origin}/camera#join-token`);
    TestSocket.last.open({ role: 'host', phones: [] });
    expect(result.current.status).toBe('on');
    expect(TestSocket.last.sent[0]).toEqual({ t: 'hello', role: 'host', token: 'host-token' });
    await act(() => result.current.open());
    expect(create).toHaveBeenCalledTimes(1);
  });

  it('hands over each phone’s poses on this computer’s clock', async () => {
    const { result, onFrame } = await opened();
    TestSocket.last.receive({ t: 'phones', phones: [{ slot: 2, online: true }] });
    expect(result.current.phones).toEqual([{ slot: 2, online: true }]);
    const pose = squatPose({ knee: 170 });
    const wire = encodeFrame({ tMs: 9e6, aspect: 0.5, people: 1, brightness: null, pose });
    TestSocket.last.receive({ t: 'frame', slot: 2, ...wire });
    expect(onFrame).toHaveBeenCalledWith(2, expect.objectContaining({ aspect: 0.5 }));
    const { tMs } = onFrame.mock.calls[0]![1] as { tMs: number };
    expect(Math.abs(tMs - performance.now())).toBeLessThan(1000);
  });

  it('tells phones the phase, also after a reconnect', async () => {
    const { result } = await opened();
    act(() => result.current.setPhase('counting'));
    act(() => result.current.setPhase('counting'));
    expect(TestSocket.last.sent.filter((m) => m.phase === 'counting')).toHaveLength(1);
    vi.useFakeTimers();
    TestSocket.last.drop();
    act(() => void vi.advanceTimersByTime(600));
    vi.useRealTimers();
    TestSocket.last.open({ role: 'host', phones: [] });
    expect(TestSocket.last.sent.at(-1)).toEqual({ t: 'status', phase: 'counting' });
  });

  it('keeps its link over a reload, and forgets it when the workout ends', async () => {
    const first = await opened();
    first.unmount();
    const { result } = setup();
    expect(result.current.url).toContain('#join-token');
    TestSocket.last.open({ role: 'host', phones: [] });
    const ws = TestSocket.last;
    act(() => result.current.end());
    expect(ws.sent.at(-1)).toEqual({ t: 'end' });
    expect(result.current.status).toBe('off');
    expect(sessionStorage).toHaveLength(0);
  });

  it('delivers the end of the workout after a reconnect when the connection is down', async () => {
    const { result, unmount } = await opened();
    vi.useFakeTimers();
    TestSocket.last.drop();
    act(() => result.current.end());
    unmount();
    vi.advanceTimersByTime(600);
    vi.useRealTimers();
    TestSocket.last.open({ role: 'host', phones: [] });
    expect(TestSocket.last.sent.at(-1)).toEqual({ t: 'end' });
  });

  it('removes a phone', async () => {
    const { result } = await opened();
    act(() => result.current.remove(1));
    expect(TestSocket.last.sent.at(-1)).toEqual({ t: 'remove', slot: 1 });
  });

  it('says why a code could not be made, and what to do when the link is over', async () => {
    create.mockRejectedValueOnce(new ApiError(429, 'RATE_LIMITED', 'Too many requests'));
    const { result } = setup();
    await act(() => result.current.open());
    expect(result.current).toMatchObject({ status: 'off', error: 'Too many requests' });
    await act(() => result.current.open());
    TestSocket.last.open({ role: 'host', phones: [] });
    expect(result.current.error).toBeNull();
    TestSocket.last.drop(LINK_CLOSE.ended);
    expect(result.current).toMatchObject({ status: 'off', url: null });
    expect(result.current.error).toMatch(/ran out/);
  });
});

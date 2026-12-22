// @covers PhoneCamera, camera-link
import { LINK_CLOSE } from '@shared/camera-link';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import { HOST_GONE_MS } from '@/camera-link/usePhoneCamera';
import { TestSocket } from '@/camera-link/testSocket';
import type { Pose } from '@/vision/core';
import { frontSquatPose, squatPose } from '@/vision/core/testing/synth';
import PhoneCamera from './PhoneCamera';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { joinCameraLink: vi.fn() },
}));
const seen = vi.hoisted(() => ({ pose: null as unknown, closed: 0, fail: false }));
vi.mock('@/vision/landmarker', () => ({
  createPoseDetector: vi.fn(async () => {
    if (seen.fail) throw new Error('no model');
    return {
      delegate: 'CPU',
      detect: () => seen.pose,
      detectAll: () => (seen.pose ? [seen.pose] : []),
      close: () => void seen.closed++,
    };
  }),
}));
const join = vi.mocked(api.joinCameraLink);
const TOKEN = 'a'.repeat(43);
const PHONE = 'p'.repeat(43);

class Track extends EventTarget {
  stopped = false;
  stop() {
    this.stopped = true;
  }
}
let tracks: Track[];
const getUserMedia = vi.fn();
/** One video frame: jsdom plays no video, so the test calls the callbacks the loop registered. */
let frames: ((now: number, meta: { mediaTime: number }) => void)[];
let time = 0;
const frame = (n = 1) => {
  for (let i = 0; i < n; i++) {
    time += 50;
    vi.spyOn(performance, 'now').mockReturnValue(time);
    act(() => frames.splice(0).forEach((f) => f(time, { mediaTime: time / 1000 })));
  }
};

beforeEach(() => {
  localStorage.clear();
  TestSocket.install();
  tracks = [];
  frames = [];
  time = 1000;
  Object.assign(seen, { pose: squatPose({ knee: 175 }), closed: 0, fail: false });
  join.mockReset().mockResolvedValue({
    phoneToken: PHONE,
    slot: 1,
    expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
  });
  getUserMedia.mockReset().mockImplementation(async () => {
    const t = new Track();
    tracks.push(t);
    return { getTracks: () => [t], getVideoTracks: () => [t] };
  });
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  const proto = HTMLVideoElement.prototype;
  Object.assign(proto, {
    requestVideoFrameCallback: (f: (typeof frames)[number]) => frames.push(f),
    cancelVideoFrameCallback: () => undefined,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  vi.spyOn(HTMLMediaElement.prototype, 'readyState', 'get').mockReturnValue(4);
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  Object.defineProperty(HTMLMediaElement.prototype, 'srcObject', {
    value: null,
    writable: true,
    configurable: true,
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const open = (path = `/camera#${TOKEN}`) =>
  render(
    <MemoryRouter initialEntries={[path]}>
      <PhoneCamera />
    </MemoryRouter>,
  );
const startButton = () => screen.getByRole('button', { name: 'Start camera' });
async function live({ hostOnline = true } = {}) {
  const view = open();
  await userEvent.click(startButton());
  await screen.findByRole('button', { name: 'Stop camera' });
  const ws = TestSocket.last;
  ws.open({ role: 'phone', slot: 1, hostOnline, phase: 'idle' });
  await waitFor(() => expect(frames).toHaveLength(1));
  return { ...view, ws };
}
const sentFrames = (ws: TestSocket) => ws.sent.filter((m) => m.t === 'frame');

describe('PhoneCamera', () => {
  it('without a code, says where to find one and asks for no camera', () => {
    open('/camera');
    expect(screen.getByText('Scan the code on your computer')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start camera' })).toBeNull();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('asks for the camera only after a tap: the back one, never the microphone', async () => {
    open();
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(screen.getByText(/video stays on this phone/)).toBeInTheDocument();
    await userEvent.click(startButton());
    expect(getUserMedia).toHaveBeenCalledExactlyOnceWith({
      audio: false,
      video: expect.objectContaining({ facingMode: 'environment' }) as unknown,
    });
    expect(join).toHaveBeenCalledExactlyOnceWith(TOKEN);
  });

  it('sends body points at most 20 times a second, and only while the computer listens', async () => {
    const { ws } = await live();
    frame(4);
    expect(sentFrames(ws)).toHaveLength(4);
    expect(sentFrames(ws)[0]).toMatchObject({ n: 1, a: 1 });
    ws.receive({ t: 'host', online: false });
    frame(4);
    expect(sentFrames(ws)).toHaveLength(4);
    expect(screen.getByText('Waiting for your computer')).toBeInTheDocument();
  });

  it('says what it sees and what the workout is doing', async () => {
    const { ws } = await live();
    expect(screen.getByText('Connected as phone 1')).toBeInTheDocument();
    frame();
    expect(await screen.findByText(/Side view/)).toBeInTheDocument();
    seen.pose = frontSquatPose({ depth: 0 }) satisfies Pose;
    frame();
    expect(await screen.findByText(/Front view/)).toBeInTheDocument();
    seen.pose = null;
    frame();
    expect(await screen.findByText(/Nobody in view/)).toBeInTheDocument();
    ws.receive({ t: 'status', phase: 'counting' });
    expect(screen.getByText('Set running')).toBeInTheDocument();
  });

  it('Stop gives the place back and turns everything off', async () => {
    const { ws } = await live();
    await userEvent.click(screen.getByRole('button', { name: 'Stop camera' }));
    expect(ws.sent.at(-1)).toEqual({ t: 'leave' });
    expect(tracks[0]!.stopped).toBe(true);
    expect(seen.closed).toBe(1);
    expect(screen.getByRole('heading', { name: 'Camera off' })).toBeInTheDocument();
    await userEvent.click(startButton());
    await waitFor(() => expect(join).toHaveBeenCalledTimes(2));
  });

  it('switches to the front camera without taking a second place', async () => {
    await live();
    await userEvent.click(screen.getByRole('button', { name: 'Switch camera' }));
    await waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    expect(getUserMedia.mock.lastCall![0]).toMatchObject({ video: { facingMode: 'user' } });
    expect(tracks[0]!.stopped).toBe(true);
    await screen.findByRole('button', { name: 'Stop camera' });
    expect(tracks[1]!.stopped).toBe(false);
    expect(join).toHaveBeenCalledTimes(1);
    expect(TestSocket.all[0]!.sent).not.toContainEqual({ t: 'leave' });
  });

  it('a reload comes back to the same place', async () => {
    const first = await live();
    first.unmount();
    expect(tracks[0]!.stopped).toBe(true);
    open();
    await userEvent.click(startButton());
    await waitFor(() => expect(TestSocket.all).toHaveLength(2));
    TestSocket.last.open();
    expect(TestSocket.last.sent[0]).toMatchObject({ token: PHONE });
    expect(join).toHaveBeenCalledTimes(1);
  });

  it.each([
    [LINK_CLOSE.ended, 'Workout finished', false],
    [LINK_CLOSE.removed, 'This phone was removed', false],
    [LINK_CLOSE.unauthorized, 'This code is no longer valid', false],
    [LINK_CLOSE.replaced, 'Opened in another tab', true],
  ])('turns the camera off on close code %i: %s', async (code, title, again) => {
    const { ws } = await live();
    ws.drop(code);
    expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    expect(tracks[0]!.stopped).toBe(true);
    expect(screen.queryByRole('button', { name: 'Start camera' }) !== null).toBe(again);
  });

  it('stops filming when its own connection stays away', async () => {
    const { ws } = await live();
    vi.useFakeTimers();
    ws.drop();
    for (let i = 0; i < 60; i++) {
      act(() => void vi.advanceTimersByTime(HOST_GONE_MS / 50));
      if (TestSocket.last.readyState === 0) TestSocket.last.drop();
    }
    expect(tracks[0]!.stopped).toBe(true);
    expect(screen.getByRole('heading', { name: 'No contact with your computer' })).toBeInTheDocument();
  });

  it('joins again with the scanned code when its old place was taken away', async () => {
    const first = await live();
    first.unmount();
    open();
    await userEvent.click(startButton());
    await waitFor(() => expect(TestSocket.all).toHaveLength(2));
    TestSocket.last.open();
    TestSocket.last.drop(LINK_CLOSE.unauthorized);
    await waitFor(() => expect(TestSocket.all).toHaveLength(3));
    expect(join).toHaveBeenCalledTimes(2);
    expect(screen.queryByText('This code is no longer valid')).toBeNull();
  });

  it('stops filming when the computer stays away', async () => {
    const { ws } = await live();
    vi.useFakeTimers();
    ws.receive({ t: 'host', online: false });
    act(() => void vi.advanceTimersByTime(HOST_GONE_MS + 10));
    expect(tracks[0]!.stopped).toBe(true);
    expect(screen.getByRole('heading', { name: 'No contact with your computer' })).toBeInTheDocument();
  });

  it('shows the server’s reason when the workout is full, and frees the camera', async () => {
    join.mockRejectedValueOnce(new ApiError(409, 'CAMERA_LINK_FULL', 'This workout already has 2 phones.'));
    open();
    await userEvent.click(startButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('This workout already has 2 phones.');
    expect(tracks[0]!.stopped).toBe(true);
    expect(startButton()).toBeEnabled();
  });

  it('explains a refused camera in phone words, without taking a place', async () => {
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'NotAllowedError' }));
    open();
    await userEvent.click(startButton());
    expect(await screen.findByRole('alert')).toHaveTextContent(/Allow the camera for this site/);
    expect(join).not.toHaveBeenCalled();
  });

  it('turns the camera off when the pose model does not load', async () => {
    seen.fail = true;
    open();
    await userEvent.click(startButton());
    expect(await screen.findByRole('button', { name: 'Start camera' })).toBeInTheDocument();
    await waitFor(() => expect(tracks[0]!.stopped).toBe(true));
  });
});

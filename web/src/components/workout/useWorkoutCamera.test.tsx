// @covers Workout, vision-core
/* eslint-disable react-hooks/refs -- the harness hands the hook's refs to real elements, as the page does */
import { act, render, screen, waitFor } from '@testing-library/react';
import { Profiler, useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PoseDetector } from '@/vision/landmarker';
import { createPoseDetector } from '@/vision/landmarker';
import { FRAME_ERROR_LIMIT, useWorkoutCamera } from './useWorkoutCamera';

vi.mock('@/vision/landmarker', () => ({ createPoseDetector: vi.fn() }));

type Track = {
  readyState: string;
  stop: () => void;
  addEventListener: () => void;
  removeEventListener: () => void;
};
let track: Track;
const getUserMedia = vi.fn();

let renders = 0;
let api: ReturnType<typeof useWorkoutCamera>;
type Camera = ReturnType<typeof useWorkoutCamera>;
function Stage({ camera }: { camera: Camera }) {
  return (
    <>
      <video ref={camera.videoRef} data-testid="video" />
      <canvas ref={camera.canvasRef} />
      <p data-testid="state">{camera.state}</p>
      <p data-testid="model">{camera.model}</p>
      <p data-testid="mic">{camera.mic}</p>
    </>
  );
}
function Harness({ audio }: { audio?: boolean }) {
  const camera = useWorkoutCamera({ showSkeleton: true, audio });
  useEffect(() => {
    api = camera;
  });
  return <Stage camera={camera} />;
}
const renderHarness = (audio?: boolean) =>
  render(
    <Profiler id="hook" onRender={() => void renders++}>
      <Harness audio={audio} />
    </Profiler>,
  );

/** A video whose frame callbacks the test fires by hand. */
function fakeFrames(video: HTMLVideoElement) {
  let pending: ((now: number, meta: { mediaTime: number }) => void) | null = null;
  Object.defineProperty(video, 'readyState', { value: 4, configurable: true });
  Object.defineProperty(video, 'videoWidth', { value: 1280, configurable: true });
  Object.defineProperty(video, 'videoHeight', { value: 720, configurable: true });
  (video as unknown as Record<string, unknown>).requestVideoFrameCallback = (
    cb: (now: number, meta: { mediaTime: number }) => void,
  ) => {
    pending = cb;
    return 1;
  };
  (video as unknown as Record<string, unknown>).cancelVideoFrameCallback = () => {
    pending = null;
  };
  let t = 0;
  return () => {
    const cb = pending;
    pending = null;
    t += 1 / 30;
    cb?.(t * 1000, { mediaTime: t });
  };
}

beforeEach(() => {
  renders = 0;
  track = {
    readyState: 'live',
    stop: vi.fn(() => void (track.readyState = 'ended')),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  getUserMedia.mockReset().mockResolvedValue({ getTracks: () => [track] });
  Object.defineProperty(window, 'isSecureContext', { value: true, configurable: true });
  Object.defineProperty(navigator, 'mediaDevices', { value: { getUserMedia }, configurable: true });
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  // jsdom has no 2D canvas: any method is accepted.
  const ctx = new Proxy({}, { get: () => vi.fn(), set: () => true });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  vi.mocked(createPoseDetector).mockReset();
});
afterEach(() => vi.restoreAllMocks());

const detector = (detect: PoseDetector['detect']): PoseDetector => ({
  delegate: 'CPU',
  detect,
  detectAll: (video, t) => {
    const p = detect(video, t);
    return p ? [p] : [];
  },
  close: vi.fn(),
});

async function startCamera() {
  renderHarness();
  const video = screen.getByTestId('video') as HTMLVideoElement;
  const fire = fakeFrames(video);
  await act(async () => {
    await api.start();
  });
  return { fire };
}

describe('useWorkoutCamera', () => {
  it('asks for camera and microphone together', async () => {
    vi.mocked(createPoseDetector).mockReturnValue(new Promise(() => undefined));
    const mic = { ...track, kind: 'audio', readyState: 'live', stop: vi.fn() };
    getUserMedia.mockResolvedValue({ getTracks: () => [track, mic] });
    const voice = renderHarness(true);
    await act(async () => {
      await api.start();
    });
    // One request with video and audio together (CR-1.10, CR-1.14).
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith(
      expect.objectContaining({ audio: true, video: expect.anything() }),
    );
    expect(screen.getByTestId('mic')).toHaveTextContent('on');
    // Leaving ends both tracks.
    voice.unmount();
    expect(track.stop).toHaveBeenCalled();
    expect(mic.stop).toHaveBeenCalled();

    // Voice input off: video only.
    getUserMedia.mockClear().mockResolvedValue({ getTracks: () => [track] });
    const plain = renderHarness(false);
    await act(async () => {
      await api.start();
    });
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
    expect(screen.getByTestId('mic')).toHaveTextContent('off');
    plain.unmount();

    // Microphone refused: the camera alone, and the screen is told (captions and buttons take over).
    getUserMedia
      .mockReset()
      .mockRejectedValueOnce(Object.assign(new Error('denied'), { name: 'NotAllowedError' }))
      .mockResolvedValueOnce({ getTracks: () => [track] });
    renderHarness(true);
    await act(async () => {
      await api.start();
    });
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia).toHaveBeenLastCalledWith(expect.objectContaining({ audio: false }));
    expect(screen.getByTestId('state')).toHaveTextContent('live');
    expect(screen.getByTestId('mic')).toHaveTextContent('denied');
  });

  it('releases the camera when the pose model fails to load', async () => {
    vi.mocked(createPoseDetector).mockRejectedValue(new Error('model 404'));
    await startCamera();
    await waitFor(() => expect(screen.getByTestId('state')).toHaveTextContent('model-failed'));
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(track.readyState).toBe('ended');
    expect(screen.getByTestId('model')).toHaveTextContent('failed');
    expect((screen.getByTestId('video') as HTMLVideoElement).srcObject).toBeNull();
  });

  it('releases the camera after consecutive frame errors, but not for scattered ones', async () => {
    let calls = 0;
    const det = detector(() => {
      calls++;
      if (calls % 2 === 0 && calls < 20) return null; // a good frame in between resets the count
      throw new Error('cpu inference failed');
    });
    vi.mocked(createPoseDetector).mockResolvedValue(det);
    const { fire } = await startCamera();
    await waitFor(() => expect(screen.getByTestId('model')).toHaveTextContent('ready'));
    for (let i = 0; i < 19; i++) act(() => fire());
    expect(track.stop).not.toHaveBeenCalled();
    for (let i = 0; i < FRAME_ERROR_LIMIT + 2; i++) act(() => fire());
    expect(screen.getByTestId('state')).toHaveTextContent('model-failed');
    expect(track.readyState).toBe('ended');
    expect(det.close).toHaveBeenCalledTimes(1);
  });

  it('does not re-render while frames are processed', async () => {
    const det = detector(vi.fn(() => null));
    vi.mocked(createPoseDetector).mockResolvedValue(det);
    const { fire } = await startCamera();
    await waitFor(() => expect(screen.getByTestId('model')).toHaveTextContent('ready'));
    const before = renders;
    for (let i = 0; i < 30; i++) act(() => fire());
    expect(vi.mocked(det.detect).mock.calls.length).toBe(30);
    expect(renders).toBe(before);
  });
});

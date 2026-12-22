// @covers vision-core
import { describe, expect, it, vi } from 'vitest';
import {
  CameraError,
  CameraSession,
  HIDDEN_RELEASE_MS,
  classifyCameraError,
  openCamera,
  openPhoneCamera,
  type Clock,
  type VisibilityDoc,
} from './camera';

/** A manual clock: timers fire only when `advance` moves time past them. */
function fakeClock(): Clock & { advance(ms: number): void } {
  let t = 1_000;
  let next = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  return {
    now: () => t,
    setTimeout(fn, ms) {
      const id = next++;
      timers.set(id, { at: t + ms, fn });
      return id;
    },
    clearTimeout(id) {
      timers.delete(id as number);
    },
    advance(ms) {
      const target = t + ms;
      for (;;) {
        const due = [...timers.entries()]
          .filter(([, x]) => x.at <= target)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!due) break;
        timers.delete(due[0]);
        t = due[1].at;
        due[1].fn();
      }
      t = target;
    },
  };
}

function fakeDoc(): VisibilityDoc & { setHidden(hidden: boolean): void } {
  const listeners = new Set<() => void>();
  const doc = {
    visibilityState: 'visible' as DocumentVisibilityState,
    addEventListener: (_: 'visibilitychange', fn: () => void) => void listeners.add(fn),
    removeEventListener: (_: 'visibilitychange', fn: () => void) => void listeners.delete(fn),
    setHidden(hidden: boolean) {
      doc.visibilityState = hidden ? 'hidden' : 'visible';
      listeners.forEach((fn) => fn());
    },
  };
  return doc;
}

function fakeStream(trackCount = 1) {
  const tracks = Array.from({ length: trackCount }, () => {
    const track = {
      readyState: 'live' as 'live' | 'ended',
      stop: vi.fn(() => {
        track.readyState = 'ended';
      }),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    return track;
  });
  return { stream: { getTracks: () => tracks } as unknown as MediaStream, tracks };
}

describe('camera session', () => {
  it('releases the camera after 60 s hidden', () => {
    const clock = fakeClock();
    const doc = fakeDoc();
    const { stream, tracks } = fakeStream(2);
    const closeModel = vi.fn();
    const cancelLoop = vi.fn();
    const onRelease = vi.fn();
    const session = new CameraSession(stream, { doc, clock, onRelease });
    session.addCleanup(cancelLoop);
    session.addCleanup(closeModel);

    // 59 s hidden: everything keeps running.
    doc.setHidden(true);
    clock.advance(HIDDEN_RELEASE_MS - 1_000);
    expect(tracks.every((t) => t.readyState === 'live')).toBe(true);
    expect(closeModel).not.toHaveBeenCalled();
    expect(session.active).toBe(true);

    // Back before the deadline: the timer is cancelled, so a later 59 s hidden stretch still keeps running.
    doc.setHidden(false);
    clock.advance(HIDDEN_RELEASE_MS);
    expect(session.active).toBe(true);
    doc.setHidden(true);
    clock.advance(HIDDEN_RELEASE_MS - 1_000);
    expect(session.active).toBe(true);

    // 61 s hidden in one stretch: tracks end, the loop is cancelled and the model released (D-24).
    clock.advance(2_000);
    expect(tracks.every((t) => t.readyState === 'ended')).toBe(true);
    expect(cancelLoop).toHaveBeenCalledTimes(1);
    expect(closeModel).toHaveBeenCalledTimes(1);
    expect(onRelease).toHaveBeenCalledWith('hidden');
    expect(session.active).toBe(false);
  });

  it('releases on return when timers were throttled while hidden', () => {
    let t = 5_000;
    const clock: Clock = { now: () => t, setTimeout: () => 0, clearTimeout: () => undefined };
    const doc = fakeDoc();
    const { stream, tracks } = fakeStream();
    const onRelease = vi.fn();
    const session = new CameraSession(stream, { doc, clock, onRelease });
    doc.setHidden(true);
    t += HIDDEN_RELEASE_MS + 5; // the browser never ran our timer
    doc.setHidden(false);
    expect(tracks[0]!.readyState).toBe('ended');
    expect(onRelease).toHaveBeenCalledWith('hidden');
    expect(session.active).toBe(false);
  });

  it('stops every track once and runs cleanups once, whatever the reason', () => {
    const { stream, tracks } = fakeStream(3);
    const cleanup = vi.fn();
    const onRelease = vi.fn();
    const session = new CameraSession(stream, { doc: fakeDoc(), clock: fakeClock(), onRelease });
    session.addCleanup(cleanup);
    session.stop('leave');
    session.stop('user');
    expect(tracks.every((t) => t.stop.mock.calls.length === 1 && t.readyState === 'ended')).toBe(true);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(onRelease).toHaveBeenCalledTimes(1);
    expect(onRelease).toHaveBeenCalledWith('leave');
    // A cleanup added after stop runs at once (a model that finished loading late must not leak).
    const late = vi.fn();
    session.addCleanup(late);
    expect(late).toHaveBeenCalledTimes(1);
  });

  it('stops when the camera is unplugged (a track ends by itself)', () => {
    const { stream, tracks } = fakeStream();
    const onRelease = vi.fn();
    new CameraSession(stream, { doc: fakeDoc(), clock: fakeClock(), onRelease });
    const ended = tracks[0]!.addEventListener.mock.calls.find(
      ([name]) => name === 'ended',
    )?.[1] as () => void;
    expect(ended).toBeTypeOf('function');
    ended();
    expect(onRelease).toHaveBeenCalledWith('disconnected');
  });
});

describe('openCamera', () => {
  const env = (over: Partial<Parameters<typeof openCamera>[0]> = {}) => ({
    isSecureContext: true,
    mediaDevices: { getUserMedia: vi.fn() } as unknown as MediaDevices,
    ...over,
  });

  it('never calls getUserMedia in an insecure context', async () => {
    const e = env({ isSecureContext: false });
    await expect(openCamera(e)).rejects.toMatchObject({ kind: 'insecure' });
    expect(e.mediaDevices!.getUserMedia).not.toHaveBeenCalled();
  });

  it('reports unsupported when there is no mediaDevices', async () => {
    await expect(openCamera({ isSecureContext: true, mediaDevices: undefined })).rejects.toMatchObject({
      kind: 'unsupported',
    });
  });

  it('asks for video only, then retries with looser constraints on OverconstrainedError', async () => {
    const { stream } = fakeStream();
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'OverconstrainedError' }))
      .mockResolvedValueOnce(stream);
    const got = await openCamera({
      isSecureContext: true,
      mediaDevices: { getUserMedia } as unknown as MediaDevices,
    });
    expect(got).toBe(stream);
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(getUserMedia.mock.calls[0]![0]).toMatchObject({ audio: false, video: { width: { ideal: 1280 } } });
    expect(getUserMedia.mock.calls[1]![0]).toEqual({ audio: false, video: true });
  });

  it.each([
    ['NotAllowedError', 'denied'],
    ['PermissionDeniedError', 'denied'],
    ['NotFoundError', 'no-camera'],
    ['DevicesNotFoundError', 'no-camera'],
    ['NotReadableError', 'in-use'],
    ['TrackStartError', 'in-use'],
    ['SecurityError', 'insecure'],
    ['TypeError', 'unsupported'],
    ['WeirdError', 'unknown'],
  ] as const)('classifies %s as %s', (name, kind) => {
    expect(classifyCameraError(Object.assign(new Error('x'), { name }))).toBe(kind);
    expect(new CameraError(kind).kind).toBe(kind);
  });
});

describe('openPhoneCamera (CR-4)', () => {
  it('asks for the chosen camera without the microphone, and takes any camera when that one is missing', async () => {
    const stream = fakeStream();
    const getUserMedia = vi
      .fn()
      .mockRejectedValueOnce(Object.assign(new Error('x'), { name: 'OverconstrainedError' }))
      .mockResolvedValue(stream);
    const env = { isSecureContext: true, mediaDevices: { getUserMedia } } as never;
    await expect(openPhoneCamera('environment', env)).resolves.toBe(stream);
    expect(getUserMedia.mock.calls[0]![0]).toMatchObject({
      audio: false,
      video: { facingMode: 'environment' },
    });
    expect(getUserMedia.mock.calls[1]![0]).toEqual({ audio: false, video: true });
  });
});

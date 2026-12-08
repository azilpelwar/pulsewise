// @covers vision-core
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { FrameLoop, type LoopVideo } from './loop';

function fakeVideo(withRvfc = true) {
  const callbacks = new Map<number, (now: number, meta: { mediaTime: number }) => void>();
  let id = 0;
  const video = {
    readyState: 4,
    videoWidth: 1280,
    videoHeight: 720,
    currentTime: 0,
    ...(withRvfc
      ? {
          requestVideoFrameCallback: vi.fn((cb: (now: number, meta: { mediaTime: number }) => void) => {
            callbacks.set(++id, cb);
            return id;
          }),
          cancelVideoFrameCallback: vi.fn((h: number) => void callbacks.delete(h)),
        }
      : {}),
  };
  let now = 0;
  return {
    video: video as unknown as LoopVideo & typeof video,
    pending: () => callbacks.size,
    /** Delivers the next video frame to whoever is waiting for one. */
    frame(dtMs = 33) {
      now += dtMs;
      video.currentTime += dtMs / 1000;
      const [h, cb] = [...callbacks.entries()][0] ?? [];
      if (h === undefined || !cb) throw new Error('no frame callback registered');
      callbacks.delete(h);
      cb(now, { mediaTime: video.currentTime });
    },
  };
}

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((r) => (resolve = r));
  return { promise, resolve };
}

describe('frame loop', () => {
  it('skips frames while inference runs', async () => {
    const f = fakeVideo();
    const gate = deferred();
    const process = vi.fn(() => gate.promise);
    const loop = new FrameLoop({ video: f.video, process });
    loop.start();
    expect(f.video.requestVideoFrameCallback).toHaveBeenCalled();

    f.frame();
    f.frame();
    f.frame();
    // Three frames arrived, inference for the first is still running: the others are dropped, not queued.
    expect(process).toHaveBeenCalledTimes(1);
    expect(loop.stats.skipped).toBe(2);

    gate.resolve();
    await gate.promise;
    await Promise.resolve();
    f.frame();
    expect(process).toHaveBeenCalledTimes(2);
    expect(loop.stats.processed).toBe(1); // the second call has not finished yet
    loop.stop();
  });

  it('uses requestVideoFrameCallback when present and cancels it on stop', () => {
    const f = fakeVideo();
    const raf = vi.fn();
    const loop = new FrameLoop({ video: f.video, process: vi.fn(), raf: { request: raf, cancel: vi.fn() } });
    loop.start();
    expect(raf).not.toHaveBeenCalled();
    expect(f.pending()).toBe(1);
    loop.stop();
    expect(f.video.cancelVideoFrameCallback).toHaveBeenCalledTimes(1);
    expect(f.pending()).toBe(0);
    expect(loop.running).toBe(false);
  });

  it('falls back to requestAnimationFrame and only processes new video frames', () => {
    const f = fakeVideo(false);
    let rafCb: ((t: number) => void) | null = null;
    const cancel = vi.fn();
    const process = vi.fn();
    const loop = new FrameLoop({
      video: f.video,
      process,
      raf: {
        request: (cb) => {
          rafCb = cb;
          return 7;
        },
        cancel,
      },
    });
    loop.start();
    f.video.currentTime = 1;
    rafCb!(100);
    rafCb!(116); // same currentTime: not a new frame
    f.video.currentTime = 1.033;
    rafCb!(133);
    expect(process).toHaveBeenCalledTimes(2);
    loop.stop();
    expect(cancel).toHaveBeenCalledWith(7);
  });

  it('measures processed FPS and inference time without any React state', async () => {
    const f = fakeVideo();
    const clock = { t: 0 };
    const loop = new FrameLoop({
      video: f.video,
      process: () => {
        clock.t += 12; // 12 ms of inference
      },
      now: () => clock.t,
    });
    loop.start();
    for (let i = 0; i < 20; i++) {
      f.frame(33.3);
      clock.t += 21.3; // frames arrive every ~33 ms of wall time
      await Promise.resolve();
    }
    expect(loop.stats.inferenceMs).toBeCloseTo(12, 0);
    expect(loop.stats.fps).toBeGreaterThan(25);
    expect(loop.stats.fps).toBeLessThan(35);
    const source = readFileSync('src/vision/loop.ts', 'utf8');
    expect(source).not.toMatch(/from ['"]react/);
    expect(source).not.toMatch(/useState|setState/);
    loop.stop();
  });

  it('keeps running when inference throws, and reports the error', async () => {
    const f = fakeVideo();
    const onError = vi.fn();
    const process = vi.fn().mockRejectedValueOnce(new Error('boom')).mockResolvedValue(undefined);
    const loop = new FrameLoop({ video: f.video, process, onError });
    loop.start();
    f.frame();
    await Promise.resolve();
    await Promise.resolve();
    f.frame();
    expect(onError).toHaveBeenCalledTimes(1);
    expect(process).toHaveBeenCalledTimes(2);
    loop.stop();
  });
});

// @covers vision-core
import { describe, expect, it, vi } from 'vitest';
import {
  createPoseDetector,
  mediapipeAssets,
  type LandmarkerFactory,
  type LandmarkerLike,
} from './landmarker';
import manifest from './mediapipe.manifest.json';

const video = {} as HTMLVideoElement;
const point = { x: 0.5, y: 0.4, z: 0, visibility: 0.9 };
const fake = (over: Partial<LandmarkerLike> = {}): LandmarkerLike => ({
  detectForVideo: vi.fn(() => ({ landmarks: [Array.from({ length: 33 }, () => point)] })),
  close: vi.fn(),
  ...over,
});

describe('pose detector', () => {
  it('uses the GPU delegate when it starts and returns 33 landmarks', async () => {
    const lm = fake();
    const factory = vi.fn<LandmarkerFactory>().mockResolvedValue(lm);
    const d = await createPoseDetector({ factory });
    expect(d.delegate).toBe('GPU');
    expect(factory).toHaveBeenCalledTimes(1);
    expect(factory.mock.calls[0]![1]).toBe('GPU');
    expect(d.detect(video, 10)).toHaveLength(33);
  });

  it('exposes every pose in view, primary first, and detect() stays the first one', async () => {
    const second = { ...point, x: 0.2 };
    const lm = fake({
      detectForVideo: vi.fn(() => ({
        landmarks: [Array.from({ length: 33 }, () => point), Array.from({ length: 33 }, () => second)],
      })),
    });
    const d = await createPoseDetector({ factory: async () => lm });
    const all = d.detectAll(video, 1);
    expect(all).toHaveLength(2);
    expect(all[0]![0]!.x).toBe(0.5);
    expect(all[1]![0]!.x).toBe(0.2);
    expect(d.detect(video, 2)![0]!.x).toBe(0.5);
    expect(d.detectAll(video, 3)).toHaveLength(2);
  });

  it('asks the model for two poses', async () => {
    vi.resetModules();
    const create = vi.fn(async (..._args: unknown[]) => fake());
    vi.doMock('@mediapipe/tasks-vision', () => ({ PoseLandmarker: { createFromOptions: create } }));
    const mod = await import('./landmarker');
    await mod.createPoseDetector();
    expect(create.mock.calls[0]![1]).toMatchObject({ numPoses: 2 });
    vi.doUnmock('@mediapipe/tasks-vision');
  });

  it('falls back to the CPU delegate when the GPU cannot start', async () => {
    const factory = vi
      .fn<LandmarkerFactory>()
      .mockRejectedValueOnce(new Error('no webgl'))
      .mockResolvedValueOnce(fake());
    const d = await createPoseDetector({ factory });
    expect(d.delegate).toBe('CPU');
    expect(factory.mock.calls.map((c) => c[1])).toEqual(['GPU', 'CPU']);
  });

  it('switches to the CPU when GPU frames keep failing', async () => {
    const bad = fake({
      detectForVideo: vi.fn(() => {
        throw new Error('gpu lost');
      }),
    });
    const cpu = fake();
    const factory = vi.fn<LandmarkerFactory>().mockResolvedValueOnce(bad).mockResolvedValueOnce(cpu);
    const d = await createPoseDetector({ factory, gpuErrorLimit: 2 });
    expect(d.detect(video, 1)).toBeNull();
    expect(d.detect(video, 2)).toBeNull();
    await vi.waitFor(() => expect(d.delegate).toBe('CPU'));
    expect(bad.close).toHaveBeenCalled();
    expect(d.detect(video, 3)).toHaveLength(33);
  });

  it('returns null with nobody in view, keeps timestamps increasing, and releases the model once', async () => {
    const lm = fake({ detectForVideo: vi.fn(() => ({ landmarks: [] })) });
    const d = await createPoseDetector({ factory: async () => lm });
    expect(d.detect(video, 5)).toBeNull();
    d.detect(video, 5);
    const times = vi.mocked(lm.detectForVideo).mock.calls.map((c) => c[1]);
    expect(times[1]).toBeGreaterThan(times[0]!);
    d.close();
    d.close();
    expect(lm.close).toHaveBeenCalledTimes(1);
    expect(d.detect(video, 9)).toBeNull();
  });

  describe('close() during the GPU to CPU switch', () => {
    const failing = () =>
      fake({
        detectForVideo: vi.fn(() => {
          throw new Error('gpu lost');
        }),
      });
    const deferred = () => {
      let resolve!: (l: LandmarkerLike) => void;
      let reject!: (e: unknown) => void;
      const promise = new Promise<LandmarkerLike>((res, rej) => ((resolve = res), (reject = rej)));
      return { promise, resolve, reject };
    };

    it('closes the old and the new landmarker exactly once each', async () => {
      const bad = failing();
      const cpu = fake();
      const pending = deferred();
      const factory = vi
        .fn<LandmarkerFactory>()
        .mockResolvedValueOnce(bad)
        .mockReturnValueOnce(pending.promise);
      const d = await createPoseDetector({ factory, gpuErrorLimit: 1 });
      d.detect(video, 1); // starts the switch
      d.close(); // closed while the CPU landmarker is still being created
      expect(bad.close).toHaveBeenCalledTimes(1);
      pending.resolve(cpu);
      await vi.waitFor(() => expect(cpu.close).toHaveBeenCalledTimes(1));
      expect(bad.close).toHaveBeenCalledTimes(1);
      expect(d.delegate).toBe('GPU');
      expect(d.detect(video, 2)).toBeNull();
    });

    it('does not get stuck when the CPU landmarker cannot be created, with or without a close', async () => {
      const bad = failing();
      const pending = deferred();
      const factory = vi
        .fn<LandmarkerFactory>()
        .mockResolvedValueOnce(bad)
        .mockReturnValueOnce(pending.promise);
      const d = await createPoseDetector({ factory, gpuErrorLimit: 1 });
      d.detect(video, 1);
      pending.reject(new Error('no cpu'));
      await vi.waitFor(() => expect(factory).toHaveBeenCalledTimes(2));
      await Promise.resolve();
      await Promise.resolve();
      // No longer switching: the next failing frame asks for a new CPU landmarker.
      const cpu = fake();
      factory.mockResolvedValueOnce(cpu);
      d.detect(video, 2);
      await vi.waitFor(() => expect(d.delegate).toBe('CPU'));
      expect(bad.close).toHaveBeenCalledTimes(1);
      d.close();
      expect(cpu.close).toHaveBeenCalledTimes(1);
    });

    it('survives a factory that throws synchronously and reports the delegate change', async () => {
      const bad = failing();
      const onDelegateChange = vi.fn();
      const factory = vi
        .fn<LandmarkerFactory>()
        .mockResolvedValueOnce(bad)
        .mockImplementationOnce(() => {
          throw new Error('sync');
        });
      const d = await createPoseDetector({ factory, gpuErrorLimit: 1, onDelegateChange });
      expect(d.detect(video, 1)).toBeNull();
      await vi.waitFor(() => expect(factory).toHaveBeenCalledTimes(2));
      await new Promise((r) => setTimeout(r, 0));
      const cpu = fake();
      factory.mockResolvedValueOnce(cpu);
      d.detect(video, 2);
      await vi.waitFor(() => expect(onDelegateChange).toHaveBeenCalledWith('CPU'));
    });
  });

  it('points every asset at the app origin with hashed names (NFR-12)', () => {
    const a = mediapipeAssets();
    for (const url of Object.values(a)) {
      expect(url).toMatch(/^\/mediapipe\/[\w]+\.[0-9a-f]{10}\.(js|wasm|task)$/);
      expect(url).not.toMatch(/^[a-z]+:/);
    }
    expect(a.modelAssetPath).toContain(manifest.files.poseLandmarkerLite);
  });
});

// MediaPipe Pose Landmarker wrapper (FR-8, ML-1, NFR-12). The model and WASM come from this app's own origin
// (/mediapipe/, hashed names from the generated manifest), never from a CDN. GPU delegate first, CPU as the fallback.
import type { Pose } from './core';
import manifest from './mediapipe.manifest.json';

export type Delegate = 'GPU' | 'CPU';

export interface PoseDetector {
  /** The delegate in use now (it can change from GPU to CPU if the first GPU frames fail). */
  readonly delegate: Delegate;
  /** The primary (first) 33-landmark pose, or null when nobody is in view (or while the CPU fallback is being created). */
  detect(video: HTMLVideoElement, timeMs: number): Pose | null;
  /** Every pose in view (up to two), primary first, so a second person can be noticed (EC-1). One inference. */
  detectAll(video: HTMLVideoElement, timeMs: number): Pose[];
  /** Releases the model (D-24, NFR-7). Safe to call twice. */
  close(): void;
}

/** The slice of PoseLandmarker this wrapper uses, so tests can fake it. */
export interface LandmarkerLike {
  detectForVideo(
    video: HTMLVideoElement,
    timeMs: number,
  ): { landmarks: ReadonlyArray<ReadonlyArray<{ x: number; y: number; z: number; visibility?: number }>> };
  close(): void;
}

export interface LandmarkerAssets {
  wasmLoaderPath: string;
  wasmBinaryPath: string;
  modelAssetPath: string;
}

export type LandmarkerFactory = (assets: LandmarkerAssets, delegate: Delegate) => Promise<LandmarkerLike>;

export function mediapipeAssets(base: string = manifest.baseUrl): LandmarkerAssets {
  return {
    wasmLoaderPath: `${base}${manifest.files.wasmLoader}`,
    wasmBinaryPath: `${base}${manifest.files.wasmBinary}`,
    modelAssetPath: `${base}${manifest.files.poseLandmarkerLite}`,
  };
}

const realFactory: LandmarkerFactory = async (assets, delegate) => {
  // Loaded on demand: the MediaPipe bundle is only needed once the camera is on.
  const { PoseLandmarker } = await import('@mediapipe/tasks-vision');
  return PoseLandmarker.createFromOptions(
    { wasmLoaderPath: assets.wasmLoaderPath, wasmBinaryPath: assets.wasmBinaryPath },
    {
      baseOptions: { modelAssetPath: assets.modelAssetPath, delegate },
      runningMode: 'VIDEO',
      numPoses: 2,
    },
  );
};

export interface CreateDetectorOptions {
  assets?: LandmarkerAssets;
  factory?: LandmarkerFactory;
  /** Frames with a GPU error before giving up on the GPU (default 3). */
  gpuErrorLimit?: number;
  /** Called when the delegate changes after creation (GPU to CPU), so a UI can show it from state. */
  onDelegateChange?: (delegate: Delegate) => void;
}

/** Prefers the GPU delegate; if it cannot start, or keeps failing on frames, continues on the CPU. */
export async function createPoseDetector(options: CreateDetectorOptions = {}): Promise<PoseDetector> {
  const assets = options.assets ?? mediapipeAssets();
  const factory = options.factory ?? realFactory;
  const gpuErrorLimit = options.gpuErrorLimit ?? 3;

  let delegate: Delegate = 'GPU';
  let landmarker: LandmarkerLike;
  try {
    landmarker = await factory(assets, 'GPU');
  } catch {
    delegate = 'CPU';
    landmarker = await factory(assets, 'CPU');
  }

  let closed = false;
  let switching = false;
  let gpuErrors = 0;
  let lastTime = -1;

  // While `switching`, `landmarker` is still the old one and close() releases it; the new one is released by
  // the switch itself if the detector was closed meanwhile. Each landmarker is closed exactly once.
  const switchToCpu = () => {
    if (switching || closed) return;
    switching = true;
    // `Promise.resolve().then` also turns a synchronous throw from the factory into a rejection.
    void Promise.resolve()
      .then(() => factory(assets, 'CPU'))
      .then(
        (next) => {
          if (closed) {
            next.close();
            return;
          }
          const old = landmarker;
          landmarker = next;
          delegate = 'CPU';
          old.close();
          options.onDelegateChange?.('CPU');
        },
        () => undefined, // stay on the GPU delegate; a later failing frame tries again
      )
      .catch(() => undefined) // a throwing close() must not leave the detector stuck
      .finally(() => {
        switching = false;
      });
  };

  const detectAll = (video: HTMLVideoElement, timeMs: number): Pose[] => {
    if (closed || switching) return [];
    // MediaPipe wants strictly increasing timestamps.
    const t = timeMs > lastTime ? timeMs : lastTime + 1;
    lastTime = t;
    try {
      const result = landmarker.detectForVideo(video, t);
      gpuErrors = 0;
      return result.landmarks.map((p) =>
        p.map((l) => ({ x: l.x, y: l.y, z: l.z, visibility: l.visibility ?? 0 })),
      );
    } catch (err) {
      if (delegate === 'GPU' && ++gpuErrors >= gpuErrorLimit) switchToCpu();
      else if (delegate === 'CPU') throw err;
      return [];
    }
  };

  return {
    get delegate() {
      return delegate;
    },
    detect(video, timeMs) {
      return detectAll(video, timeMs)[0] ?? null;
    },
    detectAll,
    close() {
      if (closed) return;
      closed = true;
      landmarker.close();
    },
  };
}

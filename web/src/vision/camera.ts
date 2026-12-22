// Camera access and release (FR-7, MED-1, NFR-7, D-24). Framework-free: the page wires it to React.
// Rules: ask only when the caller asks (a button), video only, and every exit path (leave, stop, error, device
// unplugged, tab hidden for 60 s) ends every track and runs the registered cleanups exactly once.

export type CameraErrorKind = 'denied' | 'no-camera' | 'in-use' | 'unsupported' | 'insecure' | 'unknown';

export class CameraError extends Error {
  constructor(
    public readonly kind: CameraErrorKind,
    options?: { cause?: unknown },
  ) {
    super(`camera: ${kind}`, options);
    this.name = 'CameraError';
  }
}

/** Maps a getUserMedia rejection to one message kind (harness/rules/media.md). */
export function classifyCameraError(err: unknown): CameraErrorKind {
  const name = (err as { name?: string } | null)?.name ?? '';
  switch (name) {
    case 'NotAllowedError':
    case 'PermissionDeniedError':
      return 'denied';
    case 'NotFoundError':
    case 'DevicesNotFoundError':
      return 'no-camera';
    case 'NotReadableError':
    case 'TrackStartError':
    case 'AbortError':
      return 'in-use';
    case 'SecurityError':
      return 'insecure';
    case 'TypeError': // getUserMedia missing or called with nothing usable
      return 'unsupported';
    default:
      return 'unknown';
  }
}

export interface CameraEnv {
  isSecureContext: boolean;
  mediaDevices: Pick<MediaDevices, 'getUserMedia'> | undefined;
}

/** The real browser environment (read at call time, so tests can change it). */
export function browserCameraEnv(): CameraEnv {
  return {
    isSecureContext: typeof window !== 'undefined' && window.isSecureContext === true,
    mediaDevices: typeof navigator !== 'undefined' ? navigator.mediaDevices : undefined,
  };
}

/** Why the camera cannot be used here at all, before anyone asks for it. */
export function cameraSupport(env: CameraEnv = browserCameraEnv()): 'ok' | 'insecure' | 'unsupported' {
  if (!env.isSecureContext) return 'insecure';
  if (!env.mediaDevices?.getUserMedia) return 'unsupported';
  return 'ok';
}

/** FR-8 target: 1280x720 at the camera's own rate. Video only: the microphone is a separate toggle (MED-2). */
const IDEAL_CONSTRAINTS: MediaStreamConstraints = {
  audio: false,
  video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
};
const LOOSE_CONSTRAINTS: MediaStreamConstraints = { audio: false, video: true };

/**
 * Asks for the camera. Checks the secure context first, and calls getUserMedia only when it is usable.
 * An OverconstrainedError retries once with any video. Rejects with a `CameraError`.
 */
export async function openCamera(env: CameraEnv = browserCameraEnv()): Promise<MediaStream> {
  return openWith(IDEAL_CONSTRAINTS, env);
}

async function openWith(constraints: MediaStreamConstraints, env: CameraEnv): Promise<MediaStream> {
  const support = cameraSupport(env);
  if (support !== 'ok') throw new CameraError(support);
  const devices = env.mediaDevices!;
  try {
    return await devices.getUserMedia(constraints);
  } catch (err) {
    if ((err as { name?: string } | null)?.name === 'OverconstrainedError') {
      try {
        return await devices.getUserMedia(LOOSE_CONSTRAINTS);
      } catch (retryErr) {
        throw new CameraError(classifyCameraError(retryErr), { cause: retryErr });
      }
    }
    throw new CameraError(classifyCameraError(err), { cause: err });
  }
}

/**
 * CR-4: a phone as an extra camera. The back camera by default (better, and the screen faces the person holding it);
 * portrait or landscape as the phone stands. Never the microphone.
 */
export async function openPhoneCamera(
  facing: 'environment' | 'user',
  env: CameraEnv = browserCameraEnv(),
): Promise<MediaStream> {
  return openWith(
    { audio: false, video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: facing } },
    env,
  );
}

export interface CameraAndMic {
  stream: MediaStream;
  /** `on`: the stream has a microphone track. `denied`: the microphone was refused or missing; video only. */
  mic: 'on' | 'denied';
}

/**
 * The voice-first workout's one request (CR-1.10, CR-1.14, MED-2): camera and microphone together, from one tap.
 * When that fails for a reason other than the camera itself, it asks again for the camera alone, so a refused or
 * missing microphone keeps the camera (captions and buttons take over). Rejects with a `CameraError` like
 * `openCamera` when the camera cannot be had.
 */
export async function openCameraAndMic(env: CameraEnv = browserCameraEnv()): Promise<CameraAndMic> {
  const support = cameraSupport(env);
  if (support !== 'ok') throw new CameraError(support);
  const devices = env.mediaDevices!;
  try {
    const stream = await devices.getUserMedia({ ...IDEAL_CONSTRAINTS, audio: true });
    return { stream, mic: 'on' };
  } catch (err) {
    const name = (err as { name?: string } | null)?.name;
    if (name === 'OverconstrainedError') {
      try {
        return { stream: await devices.getUserMedia({ ...LOOSE_CONSTRAINTS, audio: true }), mic: 'on' };
      } catch {
        // fall through to the camera alone
      }
    }
    // Denied, no microphone, or the microphone is busy: the camera alone (it may still be refused on its own).
    return { stream: await openCamera(env), mic: 'denied' };
  }
}

/** Time source, injectable so the 60 s rule is testable without waiting (D-24). */
export interface Clock {
  now(): number;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}
export const systemClock: Clock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};

/** The part of `document` the session watches. */
export interface VisibilityDoc {
  visibilityState: DocumentVisibilityState;
  addEventListener(type: 'visibilitychange', listener: () => void): void;
  removeEventListener(type: 'visibilitychange', listener: () => void): void;
}

/** MED-1 / D-24: a tab hidden longer than this gives the camera back. */
export const HIDDEN_RELEASE_MS = 60_000;

export type ReleaseReason = 'user' | 'leave' | 'hidden' | 'disconnected' | 'error';

export interface CameraSessionOptions {
  doc?: VisibilityDoc;
  clock?: Clock;
  hiddenMs?: number;
  onRelease?: (reason: ReleaseReason) => void;
}

/**
 * One open camera stream and everything that must end with it (frame loop, model). `stop` is idempotent: it ends
 * every track, runs the cleanups once (newest first), removes its listeners and tells `onRelease` why.
 */
export class CameraSession {
  private cleanups: Array<() => void> = [];
  private stopped = false;
  private hiddenAt: number | null = null;
  private timer: unknown = null;
  private readonly doc: VisibilityDoc | undefined;
  private readonly clock: Clock;
  private readonly hiddenMs: number;
  private readonly onTrackEnded = () => this.stop('disconnected');
  private readonly onVisibility = () => this.visibilityChanged();

  constructor(
    readonly stream: MediaStream,
    private readonly options: CameraSessionOptions = {},
  ) {
    this.doc = options.doc ?? (typeof document !== 'undefined' ? document : undefined);
    this.clock = options.clock ?? systemClock;
    this.hiddenMs = options.hiddenMs ?? HIDDEN_RELEASE_MS;
    for (const track of stream.getTracks()) track.addEventListener('ended', this.onTrackEnded);
    this.doc?.addEventListener('visibilitychange', this.onVisibility);
    if (this.doc?.visibilityState === 'hidden') this.startHiddenTimer();
  }

  get active(): boolean {
    return !this.stopped;
  }

  /** Registers work to undo when the camera is released. Runs at once if the session already ended. */
  addCleanup(fn: () => void): void {
    if (this.stopped) fn();
    else this.cleanups.push(fn);
  }

  stop(reason: ReleaseReason): void {
    if (this.stopped) return;
    this.stopped = true;
    this.clearHiddenTimer();
    this.doc?.removeEventListener('visibilitychange', this.onVisibility);
    for (const track of this.stream.getTracks()) {
      track.removeEventListener('ended', this.onTrackEnded);
      track.stop();
    }
    const cleanups = this.cleanups.reverse();
    this.cleanups = [];
    for (const fn of cleanups) {
      try {
        fn();
      } catch {
        // A failing cleanup must not keep the camera on or skip the others.
      }
    }
    this.options.onRelease?.(reason);
  }

  private visibilityChanged(): void {
    if (this.stopped) return;
    if (this.doc?.visibilityState === 'hidden') {
      this.startHiddenTimer();
      return;
    }
    // Visible again. Background timers can be late: trust the clock, not only the timer.
    const hiddenFor = this.hiddenAt === null ? 0 : this.clock.now() - this.hiddenAt;
    this.clearHiddenTimer();
    if (hiddenFor >= this.hiddenMs) this.stop('hidden');
  }

  private startHiddenTimer(): void {
    if (this.hiddenAt !== null) return;
    this.hiddenAt = this.clock.now();
    this.timer = this.clock.setTimeout(() => this.stop('hidden'), this.hiddenMs);
  }

  private clearHiddenTimer(): void {
    if (this.timer !== null) this.clock.clearTimeout(this.timer);
    this.timer = null;
    this.hiddenAt = null;
  }
}

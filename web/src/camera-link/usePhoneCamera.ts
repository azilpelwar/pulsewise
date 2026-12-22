import { useCallback, useEffect, useRef, useState } from 'react';
import type { LinkPhase, PhoneMessage, PhoneSlot, ServerToPhone } from '@shared/camera-link';
import { ApiError, api } from '@/api/client';
import { createBrightnessSampler } from '@/components/workout/brightness';
import { getPalette } from '@/design/tokens';
import {
  CameraError,
  CameraSession,
  openPhoneCamera,
  type CameraErrorKind,
  type ReleaseReason,
} from '@/vision/camera';
import { bodyView, type BodyView } from '@/vision/core';
import { clearCanvas, containRect, drawPose } from '@/vision/draw';
import { createPoseDetector, type PoseDetector } from '@/vision/landmarker';
import { FrameLoop, type LoopVideo } from '@/vision/loop';
import { encodeFrame } from './frames';
import { LinkSocket, type LinkEnd } from './socket';

/** Twenty poses a second are enough to count reps, and leave the phone some battery. */
const SEND_EVERY_MS = 50;
/** The computer or the connection went away and did not come back: do not keep filming for nobody. */
export const HOST_GONE_MS = 5 * 60_000;
const FRAME_ERROR_LIMIT = 30;
const STORE_KEY = 'camera-phone';

export type PhoneStop = LinkEnd | 'stopped' | 'host-gone' | Exclude<ReleaseReason, 'user' | 'leave'>;

export type PhoneCameraState =
  | { step: 'idle' }
  | { step: 'starting' }
  | { step: 'live' }
  | { step: 'camera-error'; kind: CameraErrorKind }
  | { step: 'join-error'; message: string }
  | { step: 'stopped'; why: PhoneStop };

interface Joined {
  joinToken: string;
  phoneToken: string;
  expiresAt: string;
}

/** Scanning the same code again on the same phone takes its old place back instead of the second one. */
function remembered(joinToken: string | null): Joined | null {
  try {
    const j = JSON.parse(localStorage.getItem(STORE_KEY) ?? 'null') as Joined | null;
    if (!j || Date.parse(j.expiresAt) <= Date.now()) return null;
    return joinToken === null || j.joinToken === joinToken ? j : null;
  } catch {
    return null;
  }
}
function remember(j: Joined | null) {
  try {
    if (j) localStorage.setItem(STORE_KEY, JSON.stringify(j));
    else localStorage.removeItem(STORE_KEY);
  } catch {
    // storage blocked: a reload then has to scan again
  }
}

/** Keeps the phone's screen on while it films; the browser drops the lock whenever the page is hidden. */
function keepAwake(): () => void {
  let lock: WakeLockSentinel | null = null;
  let over = false;
  const ask = () => {
    if (over || document.visibilityState !== 'visible' || !('wakeLock' in navigator)) return;
    navigator.wakeLock.request('screen').then(
      (l) => {
        if (over) void l.release();
        else lock = l;
      },
      () => undefined, // refused (low battery): the phone's own screen timeout applies
    );
  };
  ask();
  document.addEventListener('visibilitychange', ask);
  return () => {
    over = true;
    document.removeEventListener('visibilitychange', ask);
    void lock?.release();
  };
}

export interface UsePhoneCameraOptions {
  /** From the scanned code; null when the page was opened without one. */
  joinToken: string | null;
  /** Replaces the pose model (the `?landmarkSource=fixture` test source, D-16). */
  createDetector?: () => Promise<PoseDetector>;
  onPhase?: (phase: LinkPhase) => void;
}

/**
 * CR-4: a phone as an extra camera. The pose model runs here, on the phone; only body points go out. Everything (camera,
 * model, socket, wake lock) hangs on one CameraSession and ends with it.
 */
export function usePhoneCamera({ joinToken, createDetector, onPhase }: UsePhoneCameraOptions) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [state, setState] = useState<PhoneCameraState>({ step: 'idle' });
  const [facing, setFacing] = useState<'environment' | 'user'>('environment');
  const [slot, setSlot] = useState<PhoneSlot | null>(null);
  const [online, setOnline] = useState(false);
  const [hostOnline, setHostOnline] = useState(false);
  const [modelReady, setModelReady] = useState(false);
  const [phase, setPhase] = useState<LinkPhase>('idle');
  const [view, setView] = useState<BodyView | null>(null);
  const sessionRef = useRef<CameraSession | null>(null);
  const whyRef = useRef<PhoneStop | 'flip' | null>(null);
  const attempt = useRef(0);
  const viewRef = useRef<BodyView | null>(null);
  const startRef = useRef<((face: 'environment' | 'user') => Promise<void>) | null>(null);
  const optionsRef = useRef({ createDetector, onPhase });
  useEffect(() => {
    optionsRef.current = { createDetector, onPhase };
  });

  // The screen reads what the camera sees a few times a second, never per frame.
  const live = state.step === 'live';
  useEffect(() => {
    if (!live) return;
    const id = setInterval(() => setView(viewRef.current), 400);
    return () => clearInterval(id);
  }, [live]);

  const watched = online && hostOnline;
  useEffect(() => {
    if (!live || watched) return;
    const id = setTimeout(() => {
      whyRef.current = 'host-gone';
      sessionRef.current?.stop('user');
    }, HOST_GONE_MS);
    return () => clearTimeout(id);
  }, [live, watched]);

  const start = useCallback(
    async (face: 'environment' | 'user' = 'environment') => {
      const mine = ++attempt.current;
      const current = () => mine === attempt.current;
      if (sessionRef.current) {
        whyRef.current = 'flip';
        sessionRef.current.stop('user');
      }
      setState({ step: 'starting' });
      setFacing(face);
      let stream: MediaStream;
      try {
        stream = await openPhoneCamera(face);
      } catch (err) {
        if (current())
          setState({ step: 'camera-error', kind: err instanceof CameraError ? err.kind : 'unknown' });
        return;
      }
      const drop = () => stream.getTracks().forEach((t) => t.stop());
      if (!current()) return drop();

      let joined = remembered(joinToken);
      const comingBack = joined !== null;
      if (!joined && joinToken) {
        try {
          const j = await api.joinCameraLink(joinToken);
          joined = { joinToken, phoneToken: j.phoneToken, expiresAt: j.expiresAt };
          remember(joined);
        } catch (err) {
          drop();
          if (current())
            setState({
              step: 'join-error',
              message: err instanceof ApiError ? err.message : 'This phone could not join.',
            });
          return;
        }
      }
      const video = videoRef.current;
      if (!current() || !joined || !video) return drop();

      whyRef.current = null;
      const session = new CameraSession(stream, {
        onRelease: (reason) => {
          if (sessionRef.current === session) sessionRef.current = null;
          video.srcObject = null;
          viewRef.current = null;
          const why = whyRef.current;
          if (!current() || why === 'flip' || reason === 'leave') return;
          setOnline(false);
          setHostOnline(false);
          setModelReady(false);
          setState({ step: 'stopped', why: why ?? (reason === 'user' ? 'stopped' : reason) });
        },
      });
      sessionRef.current = session;
      session.addCleanup(keepAwake());

      let hostHere = false;
      const socket = new LinkSocket<ServerToPhone, PhoneMessage>({
        hello: { t: 'hello', role: 'phone', token: joined.phoneToken },
        onOnline: setOnline,
        onMessage: (msg) => {
          if (msg.t === 'ready') setSlot(msg.slot);
          if (msg.t !== 'status') {
            hostHere = msg.t === 'ready' ? msg.hostOnline : msg.online;
            setHostOnline(hostHere);
          }
          if (msg.t !== 'host') {
            setPhase(msg.phase);
            optionsRef.current.onPhase?.(msg.phase);
          }
        },
        onEnd: (why) => {
          if (why !== 'replaced') remember(null);
          // Its old place was taken away while it was gone, but the scanned code may still be good: join again.
          const again = why === 'unauthorized' && comingBack && joinToken !== null;
          whyRef.current = again ? 'flip' : why;
          session.stop('user');
          if (again) void startRef.current?.(face);
        },
      });
      session.addCleanup(() => {
        // Stopped by the person holding the phone: give the place back, so another phone can have it.
        if (whyRef.current === 'stopped' && socket.send({ t: 'leave' })) remember(null);
        socket.close();
      });

      video.srcObject = stream;
      await Promise.resolve(video.play()).catch(() => undefined);
      if (!session.active) return;
      setState({ step: 'live' });

      let detector: PoseDetector;
      try {
        detector = await (optionsRef.current.createDetector?.() ?? createPoseDetector());
      } catch {
        session.stop('error');
        return;
      }
      session.addCleanup(() => detector.close());
      if (!session.active) return;
      setModelReady(true);

      const brightness = createBrightnessSampler();
      let sentAt = -Infinity;
      let errors = 0;
      const loop = new FrameLoop({
        video: video as unknown as LoopVideo,
        process: ({ timeMs }) => {
          const poses = detector.detectAll(video, timeMs);
          const pose = poses[0] ?? null;
          errors = 0;
          const aspect = video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 1;
          viewRef.current = bodyView(pose, aspect);
          drawPreview(canvasRef.current, video, pose, face === 'user');
          if (!hostHere || timeMs - sentAt < SEND_EVERY_MS) return;
          sentAt = timeMs;
          socket.send({
            t: 'frame',
            ...encodeFrame({
              tMs: timeMs,
              aspect,
              people: poses.length,
              brightness: optionsRef.current.createDetector ? null : brightness(video, timeMs),
              pose,
            }),
          });
        },
        onError: () => {
          if (++errors >= FRAME_ERROR_LIMIT) session.stop('error');
        },
      });
      session.addCleanup(() => loop.stop());
      loop.start();
    },
    [joinToken],
  );

  useEffect(() => {
    startRef.current = start;
  });

  const stop = useCallback(() => {
    attempt.current += sessionRef.current ? 0 : 1;
    whyRef.current = 'stopped';
    sessionRef.current?.stop('user');
  }, []);

  useEffect(
    () => () => {
      attempt.current++;
      sessionRef.current?.stop('leave');
    },
    [],
  );

  return {
    videoRef,
    canvasRef,
    state,
    facing,
    slot,
    online,
    hostOnline,
    modelReady,
    phase,
    view,
    /** The page has a code, or this phone joined earlier and can come back. */
    canJoin: joinToken !== null || remembered(null) !== null,
    start,
    stop,
  };
}

function drawPreview(
  canvas: HTMLCanvasElement | null,
  video: HTMLVideoElement,
  pose: Parameters<typeof drawPose>[1] | null,
  mirror: boolean,
) {
  const ctx = canvas?.getContext('2d');
  if (!canvas || !ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  clearCanvas(ctx);
  if (!pose) return;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const rect = containRect(video.videoWidth, video.videoHeight, canvas.clientWidth, canvas.clientHeight);
  const dark = document.documentElement.getAttribute('data-theme') === 'dark';
  drawPose(ctx, pose, { rect, mirror, palette: getPalette(dark ? 'dark' : 'light') });
}

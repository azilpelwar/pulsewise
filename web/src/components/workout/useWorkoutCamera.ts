import { useCallback, useEffect, useRef, useState } from 'react';
import { getPalette, type ThemeName } from '@/design/tokens';
import type { Pose } from '@/vision/core';
import {
  CameraError,
  CameraSession,
  browserCameraEnv,
  cameraSupport,
  openCamera,
  openCameraAndMic,
  type CameraErrorKind,
} from '@/vision/camera';
import { clearCanvas, containRect, drawPose, type Rect } from '@/vision/draw';
import { FrameLoop, type LoopVideo } from '@/vision/loop';
import { createPoseDetector, type Delegate, type PoseDetector } from '@/vision/landmarker';
import { EMPTY_METRICS, type DevMetrics } from './DevOverlay';

export type CameraState =
  | 'idle'
  | 'requesting'
  | 'live'
  | CameraErrorKind
  | 'model-failed' // the pose model could not load, or kept failing on frames: the camera was released
  | 'released' // tab hidden for over 60 s (D-24)
  | 'disconnected'; // the device went away (EC-7)

export type ModelStatus = 'off' | 'loading' | 'ready' | 'failed';

/** What a set flow gets on every processed frame (ST-17). Runs inside the frame loop: never set React state here. */
export interface WorkoutFrame {
  /** Raw, unmirrored landmarks, or null when nobody is in view. */
  pose: Pose | null;
  /** Every pose in view, primary first (EC-1: a second person pauses counting). Empty when nobody is in view. */
  poses: Pose[];
  timeMs: number;
  video: HTMLVideoElement;
  ctx: CanvasRenderingContext2D;
  /** Where the picture sits inside the canvas, and whether drawing is mirrored (D-28: drawing only). */
  rect: Rect;
  mirror: boolean;
  palette: ReturnType<typeof getPalette>;
}

export interface UseWorkoutCameraOptions {
  /** Called for every processed frame, after the skeleton is drawn. Held in a ref: changing it never restarts anything. */
  onFrame?: (frame: WorkoutFrame) => void;
  /** Skeleton overlay on or off (read each frame). */
  showSkeleton: boolean;
  mirror?: boolean;
  /** Replaces the pose model (the `?landmarkSource=fixture` test source, D-16). Default: MediaPipe. */
  createDetector?: () => Promise<PoseDetector>;
  /**
   * Ask for the microphone in the same request as the camera (voice input on, CR-1.14). Read when `start` runs.
   * The microphone track is never read or recorded: it only holds the permission, and it ends with the camera.
   */
  audio?: boolean;
}

/** `off`: not asked (voice input off, or no camera yet). `denied`: refused or missing, the camera works alone. */
export type MicState = 'off' | 'on' | 'denied';

/** Consecutive frames that throw (only the CPU delegate throws) before the camera is given back. */
export const FRAME_ERROR_LIMIT = 30;

function theme(): ThemeName {
  return document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
}

/**
 * Owns the camera, the pose model and the frame loop for the Workout screen. Frame data lives in refs and the
 * canvas; React state changes only for camera and model status. Everything is released on unmount.
 */
export function useWorkoutCamera({
  onFrame,
  showSkeleton,
  mirror = true,
  createDetector,
  audio = false,
}: UseWorkoutCameraOptions) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const [state, setState] = useState<CameraState>(() => {
    const support = cameraSupport(browserCameraEnv());
    return support === 'insecure' ? 'insecure' : 'idle';
  });
  const [model, setModel] = useState<ModelStatus>('off');
  const [mic, setMic] = useState<MicState>('off');
  const audioRef = useRef(audio);
  /** The delegate in use, kept in state (set when the model loads and if it switches) so render never reads refs. */
  const [delegate, setDelegate] = useState<Delegate | null>(null);

  const sessionRef = useRef<CameraSession | null>(null);
  const detectorRef = useRef<PoseDetector | null>(null);
  const loopRef = useRef<FrameLoop | null>(null);
  const mounted = useRef(true);
  const frameErrors = useRef(0);
  const attempt = useRef(0);
  const onFrameRef = useRef(onFrame);
  const showSkeletonRef = useRef(showSkeleton);
  const mirrorRef = useRef(mirror);
  const createDetectorRef = useRef(createDetector);
  /** Values only the set flow knows (angle, state, visibility): it writes here, the overlay reads. */
  const extraMetrics = useRef<Pick<DevMetrics, 'angle' | 'state' | 'visibility'>>({
    angle: null,
    state: null,
    visibility: null,
  });
  useEffect(() => {
    onFrameRef.current = onFrame;
    showSkeletonRef.current = showSkeleton;
    mirrorRef.current = mirror;
    createDetectorRef.current = createDetector;
    audioRef.current = audio;
  });

  const readMetrics = useCallback((): DevMetrics => {
    const loop = loopRef.current;
    const detector = detectorRef.current;
    if (!loop || !detector) return EMPTY_METRICS;
    return {
      fps: loop.running ? loop.stats.fps : null,
      inferenceMs: loop.stats.processed > 0 ? loop.stats.inferenceMs : null,
      delegate: detector.delegate,
      ...extraMetrics.current,
    };
  }, []);

  const processFrame = useCallback(({ timeMs, video }: { timeMs: number; video: LoopVideo }) => {
    const el = video as unknown as HTMLVideoElement;
    const canvas = canvasRef.current;
    const detector = detectorRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx || !detector) return;
    const dpr = window.devicePixelRatio || 1;
    const w = Math.round(canvas.clientWidth * dpr);
    const h = Math.round(canvas.clientHeight * dpr);
    if (canvas.width !== w || canvas.height !== h) {
      canvas.width = w;
      canvas.height = h;
    }
    const poses = detector.detectAll(el, timeMs);
    const pose = poses[0] ?? null;
    clearCanvas(ctx);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const rect = containRect(el.videoWidth, el.videoHeight, canvas.clientWidth, canvas.clientHeight);
    const palette = getPalette(theme());
    const m = mirrorRef.current;
    if (pose && showSkeletonRef.current) drawPose(ctx, pose, { rect, mirror: m, palette });
    onFrameRef.current?.({ pose, poses, timeMs, video: el, ctx, rect, mirror: m, palette });
    frameErrors.current = 0;
  }, []);

  const loadModel = useCallback(
    (session: CameraSession) => {
      setModel('loading');
      frameErrors.current = 0;
      (
        createDetectorRef.current?.() ??
        createPoseDetector({
          onDelegateChange: (d) => {
            if (mounted.current && session.active) setDelegate(d);
          },
        })
      ).then(
        (detector) => {
          // The camera may have been released while the model loaded: give it back at once.
          session.addCleanup(() => detector.close());
          if (!session.active) return;
          detectorRef.current = detector;
          const video = videoRef.current;
          if (!video) return;
          const loop = new FrameLoop({
            video: video as unknown as LoopVideo,
            process: processFrame,
            // A bad frame is skipped and the next one gets a chance; a model that keeps failing gives the camera back.
            onError: () => {
              if (++frameErrors.current >= FRAME_ERROR_LIMIT) session.stop('error');
            },
          });
          loopRef.current = loop;
          session.addCleanup(() => {
            loop.stop();
            if (loopRef.current === loop) loopRef.current = null;
            if (detectorRef.current === detector) detectorRef.current = null;
          });
          loop.start();
          if (mounted.current) {
            setDelegate(detector.delegate);
            setModel('ready');
          }
        },
        () => {
          // No model, no skeleton: do not keep the camera on for nothing (NFR-7).
          if (session.active) session.stop('error');
        },
      );
    },
    [processFrame],
  );

  const stop = useCallback((reason: 'user' | 'leave' = 'user') => {
    attempt.current++; // a camera request still pending is ignored when it answers
    sessionRef.current?.stop(reason);
  }, []);

  /** Opens the camera. Resolves true when it is live (the pose model may still be loading). */
  const start = useCallback(async (): Promise<boolean> => {
    if (sessionRef.current?.active) return true;
    const mine = ++attempt.current;
    setState('requesting');
    let stream: MediaStream;
    let micState: MicState = 'off';
    try {
      if (audioRef.current) {
        const got = await openCameraAndMic();
        stream = got.stream;
        micState = got.mic;
      } else stream = await openCamera();
    } catch (err) {
      if (mine === attempt.current && mounted.current)
        setState(err instanceof CameraError ? err.kind : 'unknown');
      return false;
    }
    if (mine !== attempt.current || !mounted.current) {
      stream.getTracks().forEach((t) => t.stop()); // left or stopped while the browser prompt was open
      return false;
    }
    const video = videoRef.current;
    const session = new CameraSession(stream, {
      onRelease: (reason) => {
        if (sessionRef.current === session) sessionRef.current = null;
        if (video) video.srcObject = null;
        setDelegate(null);
        setMic('off');
        setModel(reason === 'error' ? 'failed' : 'off');
        if (!mounted.current) return;
        if (reason === 'error') setState('model-failed');
        else if (reason === 'hidden') setState('released');
        else if (reason === 'disconnected') setState('disconnected');
        else setState('idle');
      },
    });
    sessionRef.current = session;
    if (video) {
      video.srcObject = stream;
      try {
        await Promise.resolve(video.play());
      } catch {
        // autoplay is allowed for a muted stream the user just asked for; ignore a refused play()
      }
    }
    if (!session.active) return false;
    setMic(micState);
    setState('live');
    loadModel(session);
    return true;
  }, [loadModel]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      sessionRef.current?.stop('leave');
    };
  }, []);

  return { videoRef, canvasRef, state, model, delegate, mic, start, stop, readMetrics, extraMetrics };
}

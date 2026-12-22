import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import type { PhoneSlot } from '@shared/camera-link';
import { NEXT_SET_MESSAGES } from '@shared/coach';
import { allRules, getExercise, type ExerciseDefinition } from '@shared/exercises';
import { ApiError } from '@/api/client';
import type { Pain, Recommendation, SessionDetail } from '@/api/types';
import { importGuestData } from '@/data/importGuest';
import { useHomePath } from '@/hooks/useHomePath';
import type { WorkoutDataPort } from '@/data/port';
import { Alert, Button, Dialog, SkeletonCard } from '@/components/ui';
import { createBrightnessSampler } from '@/components/workout/brightness';
import { useHostLink, type PhoneFrame } from '@/camera-link/useHostLink';
import { CameraStage } from '@/components/workout/CameraStage';
import { SMALL_SCREEN_MESSAGE } from '@/components/workout/cameraMessages';
import { PostSetConversation, type CaptionState } from '@/components/workout/conversation';
import { DialogCaption } from '@/components/workout/DialogCaption';
import { DevOverlay, type DevMetrics } from '@/components/workout/DevOverlay';
import { ExerciseIntro } from '@/components/workout/ExerciseIntro';
import { afterSet, locateProgress, type Position } from '@/components/workout/flow';
import { MultiView, type ViewState } from '@/components/workout/multiView';
import { PhoneCameras, frontChecksText } from '@/components/workout/PhoneCameras';
import { PhoneInsets, drawInset } from '@/components/workout/PhoneInsets';
import { RestTimer } from '@/components/workout/RestTimer';
import { SetCommands } from '@/components/workout/SetCommands';
import { SetEngine, type EngineSnapshot } from '@/components/workout/setEngine';
import { SetFeedback, type FeedbackSummary } from '@/components/workout/SetFeedback';
import { SetPanel } from '@/components/workout/SetPanel';
import { SidePanel } from '@/components/workout/SidePanel';
import { useMinWidth } from '@/components/workout/useMinWidth';
import { useWorkoutCamera, type WorkoutFrame } from '@/components/workout/useWorkoutCamera';
import { useWorkoutData, useWorkoutSession } from '@/components/workout/useWorkoutData';
import { VoiceControls } from '@/components/workout/VoiceControls';
import {
  VoiceInput,
  VoiceNote,
  acknowledgeVoiceNote,
  voiceNoteAcknowledged,
} from '@/components/workout/VoiceInput';
import { WorkoutTopBar } from '@/components/workout/WorkoutTopBar';
import { setLastCoachSource } from '@/hooks/lastCoachSource';
import { useIsGuest } from '@/hooks/useAuth';
import { useCoachStatus, useExercises } from '@/hooks/useProfile';
import { useWorkoutSettings } from '@/hooks/useWorkoutSettings';
import type { ReadAloudState } from '@/pages/SessionSummary';
import { toSetLogBody, type SetSummary } from '@/vision/core';
import { drawFailingJoints, drawGhost } from '@/vision/draw';
import { FixtureSource, fixtureEnabled, fixtureReps, fixtureView } from '@/vision/fixtureSource';
import type { PoseDetector } from '@/vision/landmarker';
import { flushPending, pendingSets, saveSet } from '@/vision/pendingSets';
import {
  Speaker,
  VoiceSession,
  browserRecognition,
  parseSetCommand,
  type VoiceCommand,
} from '@/vision/voice';
import type { AnswerKind, ModelReading, NextStep } from '@/voice';

/** Narrower windows get only the laptop message (FR-38). */
const MIN_WIDTH = 768;
/** Voice-first workout: a later exercise's intro stays this long before its set starts by itself. */
const INTRO_MS = 6000;
/** How often silent listening time is counted for the post-set dialog (CR-1.13: 8 s of silence re-prompts). */
const TICK_MS = 500;
/** Words that skip the rest or a later exercise's intro in the voice-first workout. */
const GO_WORDS = /\b(skip|start|go|ready|next|continue)\b/;
const MIC_DENIED =
  'The microphone is blocked or missing, so the coach cannot hear you. It still speaks and shows each question: answer with the buttons. To answer out loud, allow the microphone for this site and start again.';
const MIC_BLOCKED =
  'The microphone is blocked. The coach still speaks and shows each question: answer with the buttons.';
const VENDOR_DOWN =
  'Voice input needs a connection to the browser vendor and could not reach it. Answer with the buttons.';
const NO_MIC = 'No microphone was found. Answer with the buttons.';
const QUEUED_NOTE =
  'This set could not be saved yet. It is kept on this device and sent when you are back online.';
const QUEUED_REC = 'Your set is kept on this device for now. Rest as planned and carry on.';
const REC_FAILED = 'No recommendation right now. Rest as planned and carry on.';
/** Effort recorded when it was not answered but the set must be kept (pain, or stop mid-dialog): the most cautious. */
const UNKNOWN_EFFORT_RPE = 10;
const NOT_SAVED =
  'This set was not saved: it needs how hard it was and whether anything hurt. Use the buttons next time to answer.';
/** "Next exercise" skips the rest of this exercise, like a coach's stop (afterSet's stop path). */
const SKIP_EXERCISE: Recommendation = {
  action: 'stop_exercise',
  message: '',
  clamped: false,
  clampedBy: [],
  source: 'rules',
};

/**
 * UI-5 Workout, immersive: no app shell. The set flow (ST-17): exercise intro, camera, setup check, calibration,
 * counted set with ghost and cues, feedback and recommendation, rest, next set or exercise, finish. The camera
 * and frame loop are `useWorkoutCamera`; the vision per frame is `SetEngine`, which the screen reads a few times a
 * second (never per frame).
 */
export default function Workout() {
  const wide = useMinWidth(MIN_WIDTH);
  if (!wide) return <SmallScreen />;
  return <WorkoutScreen />;
}

function SmallScreen() {
  const navigate = useNavigate();
  const home = useHomePath();
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-4 bg-ds-canvas p-6 text-center">
      <h1 className="sr-only">Workout</h1>
      <p className="max-w-xs text-lg font-medium tracking-tight text-ds-text">{SMALL_SCREEN_MESSAGE}</p>
      <Button variant="secondary" onClick={() => navigate(home)}>
        Back to Today
      </Button>
    </div>
  );
}

function WorkoutScreen() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const port = useWorkoutData();
  const session = useWorkoutSession(port, sessionId);
  const home = useHomePath();
  const leave = () => navigate(home);
  // Kept while a cache reset reads it again (useWorkoutSession); never another session's data.
  const data = session.data?.id === sessionId ? session.data : undefined;

  if (!data && !session.isError) {
    return (
      <Frame>
        <WorkoutTopBar onLeave={leave} />
        <div className="flex-1 p-6">
          <div className="mx-auto max-w-md">
            <SkeletonCard label="Loading workout" />
          </div>
        </div>
      </Frame>
    );
  }
  if (!data) {
    const message =
      session.error instanceof ApiError ? session.error.message : 'The workout could not be loaded.';
    return (
      <Frame>
        <WorkoutTopBar onLeave={leave} />
        <div className="flex-1 p-6">
          <div className="mx-auto max-w-md space-y-4">
            <Alert
              title="Could not open this workout"
              action={
                <Button variant="secondary" size="sm" onClick={() => void session.refetch()}>
                  Try again
                </Button>
              }
            >
              {message}
            </Alert>
          </div>
        </div>
      </Frame>
    );
  }
  if (data.status === 'completed') return <Navigate to={`/sessions/${data.id}`} replace />;
  return <WorkoutFlow session={data} port={port} />;
}

type Stage = 'intro' | 'ready' | 'running' | 'rest' | 'done';
interface Flow {
  stage: Stage;
  pos: Position;
  rest?: { seconds: number; newExercise: boolean };
}

/** CR-3: the longest the conversation waits for the coach model before the phrase rules answer alone. */
const UNDERSTAND_WAIT_MS = 2500;

/** The model's reading, or null when it is off, slow, refused (429) or answered from rules. Never rejects. */
async function understandAnswer(
  port: WorkoutDataPort,
  body: { question: AnswerKind; transcript: string; exerciseId: string },
): Promise<ModelReading | null> {
  if (!port.understand) return null;
  try {
    const r = await port.understand(
      { ...body, transcript: body.transcript.slice(0, 200) },
      AbortSignal.timeout(UNDERSTAND_WAIT_MS),
    );
    if (r.source === 'rules') return null;
    const { source: _source, ...reading } = r;
    return reading;
  } catch {
    return null;
  }
}

function initialFlow(session: SessionDetail): Flow {
  const pos = locateProgress(
    session.blocks,
    session.sets,
    pendingSets
      .list(session.id)
      .map((p) => ({ exerciseId: p.body.exerciseId, setNumber: p.body.setNumber, pain: p.body.pain })),
  );
  if (!pos) {
    const last = session.blocks.length - 1;
    return {
      stage: 'done',
      pos: { blockIndex: last, setNumber: session.blocks[last]?.sets ?? 1, target: {} },
    };
  }
  // A reload in the middle of an exercise does not show its intro again (FR-39: before the first set).
  return { stage: pos.setNumber === 1 ? 'intro' : 'ready', pos };
}

const noop = () => undefined;
const aspectOf = (video: HTMLVideoElement | null) =>
  video && video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 16 / 9;
const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;

function WorkoutFlow({ session, port }: { session: SessionDetail; port: WorkoutDataPort }) {
  const navigate = useNavigate();
  const home = useHomePath();
  // A guest workout that kept running while this browser signed in (the port is pinned): moved to the account at the end.
  const guestNow = useIsGuest();
  const signedInMeanwhile = port.kind === 'guest' && !guestNow;
  const { search } = useLocation();
  const exercises = useExercises();
  const coachStatus = useCoachStatus();
  const { settings, update, ready: settingsReady } = useWorkoutSettings();
  const [flow, setFlow] = useState<Flow>(() => initialFlow(session));
  const [snap, setSnap] = useState<EngineSnapshot | null>(null);
  const [showGhost, setShowGhost] = useState(true);
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [overlayChoice, setOverlayChoice] = useState<boolean | null>(null);
  const devOverlay = overlayChoice ?? settings.showOverlay;
  const [prefill, setPrefill] = useState<{ rpe?: number; pain?: Pain } | null>(null);
  const [dismissedAutoEnd, setDismissedAutoEnd] = useState<number | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [finishError, setFinishError] = useState<string | null>(null);
  const [finishing, setFinishing] = useState(false);

  const { pos, stage } = flow;
  const block = session.blocks[pos.blockIndex]!;
  const def = getExercise(block.exerciseId as ExerciseDefinition['id']);
  const apiName = exercises.data?.items.find((e) => e.id === block.exerciseId)?.name;
  const exerciseName = apiName ?? def?.name ?? block.exerciseId;
  const setLabel = `Set ${pos.setNumber} of ${block.sets}`;

  // ---- refs the frame loop reads (never React state inside the loop) ----
  const engineRef = useRef<SetEngine | null>(null);
  /** CR-4: every camera's frames go through here; it picks the one the engine watches. */
  const [cameras] = useState(() => new MultiView());
  const [views, setViews] = useState<ViewState[]>([]);
  const fixtureRef = useRef<FixtureSource | null>(null);
  const metricsRef = useRef<{ current: Pick<DevMetrics, 'angle' | 'state' | 'visibility'> } | null>(null);
  const showGhostRef = useRef(showGhost);
  const showSkeletonRef = useRef(showSkeleton);
  const sampler = useMemo(() => createBrightnessSampler(), []);
  useEffect(() => {
    showGhostRef.current = showGhost;
    showSkeletonRef.current = showSkeleton;
  });

  const fixtureOn = fixtureEnabled(search);
  const createDetector = useMemo<(() => Promise<PoseDetector>) | undefined>(
    () =>
      fixtureOn
        ? async () => ({
            delegate: 'CPU' as const,
            detect: (_video: HTMLVideoElement, t: number) => fixtureRef.current?.poseAt(t) ?? null,
            detectAll: (_video: HTMLVideoElement, t: number) => {
              const p = fixtureRef.current?.poseAt(t);
              return p ? [p] : [];
            },
            close: noop,
          })
        : undefined,
    [fixtureOn],
  );
  const exerciseId = block.exerciseId;
  useEffect(() => {
    if (!fixtureOn) return;
    let alive = true;
    void FixtureSource.create(exerciseId as ExerciseDefinition['id'], {
      reps: fixtureReps(search),
      view: fixtureView(search),
    }).then((src) => {
      if (alive) fixtureRef.current = src;
    });
    return () => {
      alive = false;
    };
  }, [fixtureOn, exerciseId, search]);

  const onFrame = useCallback(
    (f: WorkoutFrame) => {
      const engine = engineRef.current;
      const brightness = fixtureRef.current || !engine ? null : sampler(f.video, f.timeMs);
      const r = cameras.frame('main', {
        tMs: f.timeMs,
        pose: f.pose,
        poses: f.poses,
        brightness,
        aspect: aspectOf(f.video),
      });
      if (!engine) return;
      if (metricsRef.current)
        metricsRef.current.current = {
          angle: engine.angle,
          state: engine.stateLabel,
          visibility: engine.visibility,
        };
      const draw = { rect: f.rect, mirror: f.mirror, palette: f.palette };
      if (showGhostRef.current && r.ghost) drawGhost(f.ctx, r.ghost, draw);
      if (showSkeletonRef.current && r.failing.length) drawFailingJoints(f.ctx, r.failing, draw);
    },
    [sampler, cameras],
  );
  // CR-4: phones as extra cameras. Their poses arrive here; their video never does.
  const insets = useRef(new Map<PhoneSlot, HTMLCanvasElement>());
  const onPhoneFrame = (slot: PhoneSlot, f: PhoneFrame) => {
    const r = cameras.frame(slot, f);
    const canvas = insets.current.get(slot);
    if (canvas) drawInset(canvas, f, r, { skeleton: showSkeletonRef.current, ghost: showGhostRef.current });
  };
  const phoneLink = useHostLink(session.id, onPhoneFrame);
  const { phones } = phoneLink;
  useEffect(() => {
    for (const slot of [1, 2] as const) if (!phones.some((p) => p.slot === slot)) cameras.drop(slot);
  }, [phones, cameras]);
  const setInset = useCallback((slot: PhoneSlot, el: HTMLCanvasElement | null) => {
    if (el) insets.current.set(slot, el);
    else insets.current.delete(slot);
  }, []);
  // Voice input on (the default, CR-1.14): the voice-first workout. Off: the click flow (D-42).
  const voiceOn = settings.voiceInput;
  const camera = useWorkoutCamera({
    onFrame,
    showSkeleton,
    mirror: settings.mirror,
    createDetector,
    audio: voiceOn,
  });
  const voiceRef = useRef<VoiceSession | null>(null);
  // Release the camera and the microphone before navigating: the route change can render the next screen before
  // this one unmounts, and neither must stay live in between (MED-1, MED-2, media.md track cleanup).
  const leaveWorkout = () => {
    voiceRef.current?.stop();
    camera.stop();
    phoneLink.end();
    navigate(home);
  };
  useEffect(() => {
    metricsRef.current = camera.extraMetrics;
  }, [camera.extraMetrics]);

  // The screen reads the engine's snapshot a few times a second. It is a new object only when something shown changed.
  useEffect(() => {
    const id = setInterval(() => {
      const s = engineRef.current?.snapshot ?? null;
      setSnap((prev) => (prev === s ? prev : s));
      const v = cameras.states(performance.now());
      setViews((prev) => (JSON.stringify(prev) === JSON.stringify(v) ? prev : v));
    }, 100);
    return () => clearInterval(id);
  }, [cameras]);
  // The fixture person starts moving when counting begins (D-16).
  const phase = snap?.phase;
  useEffect(() => {
    if (phase === 'counting') fixtureRef.current?.startMotion(performance.now());
  }, [phase]);
  const { setPhase: tellPhones } = phoneLink;
  useEffect(() => tellPhones(phase ?? 'idle'), [phase, tellPhones]);

  // ---- voice ----
  const speaker = useMemo(() => new Speaker(), []);
  const [voices, setVoices] = useState<string[]>(() => speaker.voices().map((v) => v.name));
  useEffect(() => {
    speaker.configure(settings.voice);
    engineRef.current?.setRepVoice(settings.voice.speakReps);
  }, [speaker, settings.voice]);
  useEffect(() => {
    const synth =
      typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
    if (!synth?.addEventListener) return;
    const on = () => setVoices(speaker.voices().map((v) => v.name));
    synth.addEventListener('voiceschanged', on);
    return () => {
      synth.removeEventListener('voiceschanged', on);
      speaker.cancel();
    };
  }, [speaker]);

  // ---- voice-first workout: one microphone, paused while the coach speaks (CR-1.10–1.15, D-46) ----
  const live = camera.state === 'live';
  const recognitionCtor = useMemo(() => browserRecognition(), []);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [noteSeen, setNoteSeen] = useState(voiceNoteAcknowledged);
  const [caption, setCaption] = useState<CaptionState | null>(null);
  const [hearing, setHearing] = useState(false);
  const convRef = useRef<PostSetConversation | null>(null);
  const canHear = voiceOn && live && camera.mic !== 'denied' && !!recognitionCtor && !voiceError;
  const micMessage = !voiceOn || !live ? null : camera.mic === 'denied' ? MIC_DENIED : voiceError;
  // Silent listening time drives the dialog's re-prompts; it counts only while the microphone hears.
  const talking = caption !== null;
  useEffect(() => {
    if (!talking) return;
    const id = setInterval(() => {
      const listening = !!voiceRef.current?.listening;
      setHearing(listening);
      if (listening) convRef.current?.tick(TICK_MS);
    }, TICK_MS);
    return () => clearInterval(id);
  }, [talking]);
  useEffect(() => () => convRef.current?.close(), []);

  // ---- sets waiting to be saved (NFR-6, EC-8, D-17) ----
  const pendingCount = useSyncExternalStore(
    (cb) => pendingSets.subscribe(cb),
    () => pendingSets.count,
  );
  const showDropped = useCallback((r: Awaited<ReturnType<typeof flushPending>>) => {
    if (r.dropped.length > 0) setNotice(r.dropped[0]!.message);
  }, []);
  // One flush at a time: the screen opening, the browser coming online, the retry timer and Finish all share it.
  const inflight = useRef<Promise<Awaited<ReturnType<typeof flushPending>>> | null>(null);
  const flushAll = useCallback(() => {
    if (inflight.current) return inflight.current;
    const p = flushPending(pendingSets, port.logSet)
      .then((r) => {
        showDropped(r);
        return r;
      })
      .finally(() => {
        inflight.current = null;
      });
    inflight.current = p;
    return p;
  }, [showDropped, port]);
  useEffect(() => {
    // Opening the screen retries what an earlier visit left; so does the browser coming back online.
    void flushAll();
    const onOnline = () => void flushAll();
    window.addEventListener('online', onOnline);
    return () => window.removeEventListener('online', onOnline);
  }, [flushAll]);
  // While sets wait and the browser says it is online, try again on a timer: 5 s, doubling to 5 min, reset on success.
  const retryDelay = useRef(RETRY_MIN_MS);
  useEffect(() => {
    if (pendingCount === 0) {
      retryDelay.current = RETRY_MIN_MS;
      return;
    }
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const schedule = () => {
      timer = setTimeout(() => {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) return schedule();
        void flushAll().then((r) => {
          if (cancelled) return;
          if (r.saved > 0) retryDelay.current = RETRY_MIN_MS;
          else retryDelay.current = Math.min(retryDelay.current * 2, RETRY_MAX_MS);
          if (pendingSets.count > 0) schedule();
        });
      }, retryDelay.current);
    };
    schedule();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pendingCount, flushAll]);

  // ---- actions ----
  const cameraStarting = useRef(false);
  const startCamera = async () => {
    // Starting with the vendor note on screen acknowledges it (CR-1.14).
    if (voiceOn) acknowledgeVoiceNote();
    cameraStarting.current = true;
    const ok = await camera.start();
    if (ok) {
      setNoteSeen(voiceNoteAcknowledged());
      setFlow((f) => (f.stage === 'intro' ? { ...f, stage: 'ready' } : f));
    }
    cameraStarting.current = false;
  };

  function startSet() {
    if (!def) return;
    const aspect = aspectOf(camera.videoRef.current);
    fixtureRef.current?.stopMotion();
    const engine = new SetEngine({
      exerciseId: def.id,
      kneesDown: def.id === 'pushup' && settings.pushupVariant === 'knees',
      targetReps: def.mode === 'reps' ? pos.target.reps : undefined,
      targetSeconds: def.mode === 'hold' ? pos.target.seconds : undefined,
      aspect,
      repVoice: settings.voice.speakReps,
      speak: (c) => void speaker.speak({ text: c.text, interrupt: c.interrupt, kind: c.kind }),
      countdown: voiceOn,
      autoEndStill: voiceOn,
    });
    engineRef.current = engine;
    engine.begin();
    cameras.use(engine, {
      exerciseId: def.id,
      kneesDown: def.id === 'pushup' && settings.pushupVariant === 'knees',
    });
    setSnap(engine.snapshot);
    setPrefill(null);
    setFlow((f) => ({ ...f, stage: 'running' }));
  }

  function cancelSet() {
    engineRef.current?.cancel();
    engineRef.current = null;
    cameras.use(null);
    setSnap(null);
    setFlow((f) => ({ ...f, stage: 'ready' }));
  }

  function command(c: VoiceCommand, byVoice = false) {
    const engine = engineRef.current;
    if (!engine || engine.snapshot.phase !== 'counting') return;
    const now = performance.now();
    // In the voice-first workout the dialog asks for effort and pain after every set: these just end it.
    if (voiceOn && (c === 'too-easy' || c === 'too-hard' || c === 'pain')) c = 'end-set';
    switch (c) {
      case 'pause':
        engine.pause();
        break;
      case 'resume':
        engine.resume(now);
        break;
      case 'end-set':
        engine.endSet(now, 'user', byVoice ? 'voice' : undefined);
        break;
      // These end the set and start the feedback form with that answer; the user still confirms it.
      case 'too-easy':
        setPrefill({ rpe: 3 });
        engine.endSet(now);
        break;
      case 'too-hard':
        setPrefill({ rpe: 9 });
        engine.endSet(now);
        break;
      case 'pain':
        setPrefill({ pain: 'pain' });
        engine.endSet(now);
        break;
    }
    setSnap(engine.snapshot);
  }

  const summary: SetSummary | null = stage === 'running' && snap?.phase === 'ended' ? snap.summary : null;
  const feedbackSummary: FeedbackSummary | null =
    summary && def
      ? {
          mode: def.mode,
          repsDone: summary.repsDone,
          partialReps: summary.partialReps,
          avgRepMs: summary.avgRepMs,
          holdSeconds: summary.holdSeconds,
          repsLeft: summary.repsLeft,
          repsRight: summary.repsRight,
          topIssue: allRules(def).find((r) => r.id === summary.topFormIssue)?.cue ?? null,
        }
      : null;

  const saveFeedback = (rpe: number, pain: Pain) => {
    const body = toSetLogBody(summary!, {
      setNumber: pos.setNumber,
      ...(def!.mode === 'hold'
        ? { targetSeconds: pos.target.seconds ?? block.targetSeconds }
        : { targetReps: pos.target.reps ?? block.targetReps }),
      rpe,
      pain,
    });
    return saveSet(pendingSets, port.logSet, session.id, body);
  };

  const recommend = async (_rpe: number, pain: Pain): Promise<Recommendation | null> => {
    // The last set of an exercise has no next set to plan; a pain answer is always answered (by rules, free).
    if (pain !== 'pain' && pos.setNumber >= block.sets) return null;
    try {
      const rec = await port.nextSet({
        sessionId: session.id,
        exerciseId: block.exerciseId,
        setNumber: pos.setNumber,
      });
      setLastCoachSource(rec.source);
      return rec;
    } catch (err) {
      // The exercise was stopped earlier in this session: that is the answer, not a failure.
      if (err instanceof ApiError && err.code === 'EXERCISE_STOPPED')
        return {
          action: 'stop_exercise',
          message: err.message,
          clamped: true,
          clampedBy: [],
          source: 'rules',
        };
      throw err;
    }
  };

  function feedbackDone(result: { pain: Pain; recommendation: Recommendation | null }) {
    const adv = afterSet(session.blocks, pos.blockIndex, pos.setNumber, result.recommendation, result.pain);
    engineRef.current = null;
    cameras.use(null);
    setSnap(null);
    setPrefill(null);
    setFlow(
      adv
        ? { stage: 'rest', pos: adv, rest: { seconds: adv.restSeconds, newExercise: adv.newExercise } }
        : { stage: 'done', pos },
    );
  }
  const doneLabel = (r: { pain: Pain; recommendation: Recommendation | null }) =>
    afterSet(session.blocks, pos.blockIndex, pos.setNumber, r.recommendation, r.pain)
      ? 'Start rest'
      : 'Finish workout';

  async function finish(readAloud = false) {
    setFinishing(true);
    setFinishError(null);
    try {
      await inflight.current; // a flush already running finishes first; it shows its own drop messages
      const r = await flushPending(pendingSets, port.logSet, session.id);
      showDropped(r);
      if (r.dropped.length > 0) {
        // The message is on screen; finishing now would leave the screen before it is read. A second press finishes.
        setFinishError('A set could not be saved (see the message above). Finish again to end the workout.');
        return;
      }
      if (pendingSets.list(session.id).length > 0) {
        setFinishError(
          'Some sets are not saved yet. Check your connection and try again, so nothing is lost.',
        );
        return;
      }
      await port.complete(session.id);
      voiceRef.current?.stop();
      camera.stop();
      phoneLink.end();
      // CR-1.15: the summary reads its bullets aloud after a voice workout.
      const state: ReadAloudState = { readAloud: true, voice: settings.voice };
      let summaryId: string | null = session.id;
      if (signedInMeanwhile) {
        // Signed in from another tab during this guest workout: move it now and open its summary in the account.
        summaryId = await importGuestData(undefined, { fresh: true })
          .then((out) => out.ids[session.id] ?? null)
          .catch(() => null);
      }
      if (summaryId) navigate(`/sessions/${summaryId}`, readAloud ? { state } : undefined);
      else navigate('/history');
    } catch (err) {
      setFinishError(err instanceof ApiError ? err.message : 'The workout could not be finished.');
    } finally {
      setFinishing(false);
    }
  }

  // ---- voice-first flow: auto start, spoken setup, post-set conversation (CR-1.10–1.12) ----
  function startConversation(done: SetSummary) {
    if (!def) return;
    const at = pos;
    const blk = block;
    const exercise = def;
    let saved: Promise<Awaited<ReturnType<typeof saveFeedback>>> | null = null;
    let rec: Recommendation | null = null;
    const save = (rpe: number, pain: Pain) => {
      saved ??= saveSet(
        pendingSets,
        port.logSet,
        session.id,
        toSetLogBody(done, {
          setNumber: at.setNumber,
          ...(exercise.mode === 'hold'
            ? { targetSeconds: at.target.seconds ?? blk.targetSeconds }
            : { targetReps: at.target.reps ?? blk.targetReps }),
          rpe,
          pain,
        }),
      ).then((verdict) => {
        if (verdict.kind === 'queued') setNotice(QUEUED_NOTE);
        else if (verdict.kind === 'dropped') setNotice(verdict.message);
        return verdict;
      });
      return saved;
    };
    // CR-3: signed in and a model configured → free answers are read by the coach model; otherwise phrase rules.
    const understand =
      port.kind === 'api' && port.understand && coachStatus.data?.understandsSpeech
        ? (kind: AnswerKind, transcript: string) =>
            understandAnswer(port, { question: kind, transcript, exerciseId: exercise.id })
        : undefined;
    const conv = new PostSetConversation({
      say: (text) => speaker.say({ text }),
      ...(understand ? { understand } : {}),
      onCaption: setCaption,
      recommend: async (rpe, pain) => {
        if (rpe === null || pain === null) return { message: REC_FAILED };
        const verdict = await save(rpe, pain);
        if (pain !== 'pain' && at.setNumber >= blk.sets) return { message: NEXT_SET_MESSAGES.last_set };
        if (verdict.kind !== 'saved') return { message: QUEUED_REC };
        try {
          const r = await recommend(rpe, pain);
          if (!r) return { message: NEXT_SET_MESSAGES.last_set };
          rec = r;
          return { message: r.message, stop: r.action === 'stop_exercise' };
        } catch (err) {
          return { message: err instanceof ApiError ? `${err.message} ${REC_FAILED}` : REC_FAILED };
        }
      },
      // FR-31: a pain answer is saved at once, before the next-step question is answered. Pain is never dropped:
      // without an effort answer ("it hurts" at the effort question) the set is saved with the most cautious RPE.
      onPainStop: (rpe) => {
        void save(rpe ?? UNKNOWN_EFFORT_RPE, 'pain');
      },
      onResult: (r) =>
        void (async () => {
          if (r.pain === 'pain') await save(r.rpe ?? UNKNOWN_EFFORT_RPE, 'pain');
          else if (r.rpe !== null && r.pain !== null) await save(r.rpe, r.pain);
          else if (!saved && r.next === 'finish')
            // "Stop" or "finish" in the middle of the questions: the counted reps are kept, with what was answered
            // and the cautious defaults for the rest.
            await save(r.rpe ?? UNKNOWN_EFFORT_RPE, r.pain ?? 'none');
          else if (!saved) setNotice(NOT_SAVED);
          advanceAfterTalk(at, r.next, r.pain ?? 'none', rec);
        })(),
    });
    convRef.current = conv;
    conv.start(exercise.mode === 'hold' ? { holdSeconds: done.holdSeconds } : { reps: done.repsDone });
  }

  function advanceAfterTalk(at: Position, next: NextStep, pain: Pain, rec: Recommendation | null) {
    convRef.current = null;
    setCaption(null);
    engineRef.current = null;
    cameras.use(null);
    setSnap(null);
    const adv =
      next === 'finish'
        ? null
        : afterSet(
            session.blocks,
            at.blockIndex,
            at.setNumber,
            next === 'nextExercise' ? SKIP_EXERCISE : rec,
            pain,
          );
    if (!adv) {
      setFlow({ stage: 'done', pos: at });
      void finish(true);
      return;
    }
    setFlow({ stage: 'rest', pos: adv, rest: { seconds: adv.restSeconds, newExercise: adv.newExercise } });
  }

  const restDone = () =>
    setFlow((f) =>
      f.stage === 'rest' ? { ...f, stage: f.rest?.newExercise ? 'intro' : 'ready', rest: undefined } : f,
    );

  // What a transcript means depends on where the flow is (read at the moment it is heard).
  const onHeard = useEffectEvent((transcript: string) => {
    if (convRef.current) return convRef.current.hear(transcript);
    const text = transcript.toLowerCase();
    if (stage === 'running' && engineRef.current?.snapshot.phase === 'counting') {
      const c = parseSetCommand(transcript);
      if (c) command(c, true);
      return;
    }
    if (stage === 'rest' && GO_WORDS.test(text)) return restDone();
    if (stage === 'intro' && live && GO_WORDS.test(text))
      setFlow((f) => (f.stage === 'intro' ? { ...f, stage: 'ready' } : f));
  });
  useEffect(() => {
    if (!canHear) return;
    const vs = new VoiceSession({
      speaker,
      ctor: recognitionCtor,
      onTranscript: (t) => onHeard(t),
      onError: (kind) =>
        setVoiceError(kind === 'denied' ? MIC_BLOCKED : kind === 'network' ? VENDOR_DOWN : NO_MIC),
    });
    if (!vs.start()) return;
    voiceRef.current = vs;
    return () => {
      vs.stop();
      if (voiceRef.current === vs) voiceRef.current = null;
    };
  }, [canHear, speaker, recognitionCtor]);
  const autoStartSet = useEffectEvent(() => startSet());
  const beginConversation = useEffectEvent((done: SetSummary) => startConversation(done));

  // A set that ended starts the spoken conversation (voice on) instead of the feedback form.
  useEffect(() => {
    if (voiceOn && summary && !convRef.current) beginConversation(summary);
  }, [voiceOn, summary]);

  // The set starts by itself once the camera is live (CR-1.10): setup check, then a spoken 3-2-1.
  useEffect(() => {
    if (voiceOn && live && stage === 'ready' && !engineRef.current) autoStartSet();
  }, [voiceOn, live, stage]);

  // The setup checklist, spoken: what to do first, then whichever item fails (not the same one within 4 s).
  const setupPhase = stage === 'running' && snap?.phase === 'setup';
  const setupCue = setupPhase ? (snap?.setup?.items.find((i) => !i.ok)?.cue ?? null) : null;
  const lastSetupCue = useRef<{ text: string; at: number } | null>(null);
  useEffect(() => {
    if (voiceOn && setupPhase)
      speaker.speak({ text: `${exerciseName}, ${setLabel.toLowerCase()}. Get into position.` });
  }, [voiceOn, setupPhase, speaker, exerciseName, setLabel]);
  useEffect(() => {
    if (!voiceOn || !setupCue) return;
    const now = Date.now();
    const last = lastSetupCue.current;
    if (last && last.text === setupCue && now - last.at < 4000) return;
    lastSetupCue.current = { text: setupCue, at: now };
    speaker.speak({ text: setupCue });
  }, [voiceOn, setupCue, speaker]);

  // Rest, spoken; a later exercise's intro, spoken, then its set starts by itself.
  const restSeconds = stage === 'rest' ? (flow.rest?.seconds ?? null) : null;
  const restKey = restSeconds === null ? null : `${pos.blockIndex}-${pos.setNumber}`;
  useEffect(() => {
    if (voiceOn && restKey && restSeconds !== null)
      speaker.speak({ text: `Rest ${restSeconds} seconds. Say skip to start sooner.` });
  }, [voiceOn, restKey, restSeconds, speaker]);
  const introLive = voiceOn && live && stage === 'intro';
  useEffect(() => {
    if (!introLive || cameraStarting.current) return;
    speaker.speak({ text: `Next exercise: ${exerciseName}.` });
    const id = setTimeout(
      () => setFlow((f) => (f.stage === 'intro' ? { ...f, stage: 'ready' } : f)),
      INTRO_MS,
    );
    return () => clearTimeout(id);
  }, [introLive, speaker, exerciseName]);

  const leadPhone = views.find((v) => v.lead && v.id !== 'main');
  const cmdStatus =
    stage === 'running' && snap?.phase === 'counting'
      ? snap.status === 'paused'
        ? 'paused'
        : 'running'
      : 'inactive';
  const introNode = def ? (
    <ExerciseIntro exercise={{ ...def, name: exerciseName }}>
      {live && (
        <Button size="lg" onClick={() => setFlow((f) => ({ ...f, stage: 'ready' }))}>
          Start exercise
        </Button>
      )}
    </ExerciseIntro>
  ) : null;
  const nextExercise = flow.rest?.newExercise
    ? (exercises.data?.items.find((e) => e.id === block.exerciseId)?.name ??
      getExercise(block.exerciseId as ExerciseDefinition['id'])?.name ??
      block.exerciseId)
    : null;

  // The start button depends on voice input (on by default): wait for the saved setting before offering it.
  if (!settingsReady) {
    return (
      <Frame>
        <WorkoutTopBar onLeave={leaveWorkout} />
        <div className="flex-1 p-6">
          <div className="mx-auto max-w-md">
            <SkeletonCard label="Loading workout" />
          </div>
        </div>
      </Frame>
    );
  }
  return (
    <Frame>
      <WorkoutTopBar onLeave={leaveWorkout} exerciseName={exerciseName} setLabel={setLabel} />
      {(pendingCount > 0 || notice) && (
        <div className="shrink-0 space-y-2 border-b border-ds-border bg-ds-card px-4 py-2">
          {pendingCount > 0 && (
            <Alert
              tone="info"
              action={
                <Button variant="secondary" size="sm" onClick={() => void flushAll()}>
                  Retry now
                </Button>
              }
            >
              {pendingCount} {pendingCount === 1 ? 'set' : 'sets'} waiting to be saved. They are kept on this
              device and sent when you are back online.
            </Alert>
          )}
          {notice && (
            <Alert
              action={
                <Button variant="secondary" size="sm" onClick={() => setNotice(null)}>
                  Dismiss
                </Button>
              }
            >
              {notice}
            </Alert>
          )}
        </div>
      )}
      <div className="flex min-h-0 flex-1">
        <CameraStage
          state={camera.state}
          videoRef={camera.videoRef}
          canvasRef={camera.canvasRef}
          onStart={() => void startCamera()}
          startLabel={voiceOn ? 'Start workout' : 'Start camera'}
          note={voiceOn && !noteSeen ? <VoiceNote /> : undefined}
          mirror={settings.mirror}
          overlay={devOverlay ? <DevOverlay read={camera.readMetrics} /> : null}
          intro={stage === 'intro' ? introNode : undefined}
          showPrompt={stage === 'intro' || stage === 'ready' || stage === 'running'}
        >
          {stage !== 'done' && <PhoneInsets phones={phoneLink.phones} views={views} canvasRef={setInset} />}
          {stage === 'intro' && live && <Overlay>{introNode}</Overlay>}
          {stage === 'rest' && flow.rest && (
            <Overlay>
              <RestTimer
                key={`${pos.blockIndex}-${pos.setNumber}`}
                seconds={flow.rest.seconds}
                nextLabel={nextExercise ?? `Set ${pos.setNumber} of ${block.sets}`}
                onDone={restDone}
                autoContinue={voiceOn}
              />
            </Overlay>
          )}
          {stage === 'done' && (
            <Overlay>
              <div className="space-y-4">
                <h2 className="text-lg font-medium tracking-tight text-ds-text">All sets done</h2>
                <p className="text-sm text-ds-muted">Finish to see your summary.</p>
                {finishError && <Alert>{finishError}</Alert>}
                <Button size="lg" loading={finishing} onClick={() => void finish(voiceOn)}>
                  Finish workout
                </Button>
              </div>
            </Overlay>
          )}
          {stage === 'running' &&
            snap?.phase === 'counting' &&
            snap.pauseReason &&
            snap.pauseReason !== 'stop-rule' && (
              <div className="pointer-events-none absolute inset-x-0 top-3 z-10 mx-auto w-full max-w-md px-3">
                <PauseNotice reason={snap.pauseReason} />
              </div>
            )}
          {caption && (
            <div className="absolute inset-x-0 bottom-3 z-20 mx-auto w-full max-w-2xl px-3">
              <DialogCaption
                caption={caption}
                listening={hearing}
                onChoose={(id) => convRef.current?.tap(id)}
              />
            </div>
          )}
          {stage === 'running' && !live && snap && snap.phase !== 'ended' && (
            <div className="pointer-events-none absolute inset-x-0 bottom-3 z-10 mx-auto w-full max-w-md px-3">
              <Alert tone="info">The camera stopped. You can still end this set and save it.</Alert>
            </div>
          )}
        </CameraStage>
        <SidePanel
          camera={camera.state}
          model={camera.model}
          delegate={camera.delegate}
          onStop={() => camera.stop('user')}
          showSkeleton={showSkeleton}
          onSkeleton={setShowSkeleton}
          showGhost={showGhost}
          onGhost={setShowGhost}
          devOverlay={devOverlay}
          onDevOverlay={setOverlayChoice}
        >
          {def && (
            <SetPanel
              stage={stage}
              snap={snap}
              def={def}
              target={pos.target}
              cameraLive={live}
              onStartSet={startSet}
              onCancel={cancelSet}
              watchedBy={leadPhone ? `Phone ${leadPhone.id}` : null}
            />
          )}
          <PhoneCameras
            status={phoneLink.status}
            url={phoneLink.url}
            phones={phoneLink.phones}
            error={phoneLink.error}
            views={views}
            frontChecks={frontChecksText(def?.frontRules)}
            onOpen={() => void phoneLink.open()}
            onRemove={phoneLink.remove}
          />
          <SetCommands status={cmdStatus} onCommand={(c) => command(c)} />
          <VoiceControls
            settings={settings.voice}
            voices={voices}
            cue={snap?.cue ?? null}
            supported={speaker.supported}
            onChange={(patch) => update({ voice: patch })}
          />
          <VoiceInput
            enabled={voiceOn}
            onEnabledChange={(on) => {
              setVoiceError(null);
              update({ voiceInput: on });
            }}
            supported={!!recognitionCtor}
            message={micMessage}
          />
        </SidePanel>
      </div>

      {feedbackSummary && !voiceOn && !caption && (
        <SetFeedback
          key={`${pos.blockIndex}-${pos.setNumber}`}
          open
          exerciseName={exerciseName}
          summary={feedbackSummary}
          initial={prefill ?? undefined}
          save={saveFeedback}
          recommend={recommend}
          onClose={feedbackDone}
          doneLabel={doneLabel}
        />
      )}
      <Dialog
        open={stage === 'running' && snap?.pauseReason === 'stop-rule'}
        onClose={noop}
        dismissible={false}
        title="Check your form"
        footer={
          <>
            <Button variant="secondary" onClick={() => command('end-set')}>
              End set
            </Button>
            <Button onClick={() => command('resume')}>Continue</Button>
          </>
        }
      >
        <p className="text-[15px] text-ds-text">{snap?.stopCue ?? 'Stop and check your form.'}</p>
        <p className="mt-2 text-sm text-ds-muted">
          Counting is paused. Continue when you are ready, or end the set.
        </p>
      </Dialog>
      <Dialog
        open={stage === 'running' && !!snap?.autoEndPending && dismissedAutoEnd !== snap.autoEndId}
        onClose={noop}
        dismissible={false}
        title="Still there?"
        footer={
          <>
            <Button variant="secondary" onClick={() => setDismissedAutoEnd(snap?.autoEndId ?? null)}>
              Keep going
            </Button>
            <Button
              onClick={() => {
                engineRef.current?.confirmAutoEnd(performance.now());
                if (engineRef.current) setSnap(engineRef.current.snapshot);
              }}
            >
              End set
            </Button>
          </>
        }
      >
        <p className="text-[15px] text-ds-text">You have been out of view for 10 seconds. End this set?</p>
        <p className="mt-2 text-sm text-ds-muted">Step back into view to carry on counting.</p>
      </Dialog>
    </Frame>
  );
}

function PauseNotice({ reason }: { reason: 'manual' | 'tracking-lost' | 'multiple-people' | 'stop-rule' }) {
  const text =
    reason === 'manual'
      ? { title: 'Paused', body: 'Press Resume to carry on counting.' }
      : reason === 'multiple-people'
        ? {
            title: 'More than one person in view',
            body: 'Ask others to step out of frame. Counting resumes then.',
          }
        : {
            title: 'Can’t see you clearly',
            body: 'Step back into view. Counting resumes when you are back.',
          };
  return (
    <div className="pointer-events-auto">
      <Alert tone="info" title={text.title}>
        {text.body}
      </Alert>
    </div>
  );
}

/** A card centred over the camera area (rest, intro, finish). */
function Overlay({ children }: { children: ReactNode }) {
  return (
    <div className="absolute inset-0 z-10 flex items-center justify-center overflow-y-auto bg-ds-canvas/90 p-6">
      <div className="w-full max-w-md rounded-ds-md border border-ds-border bg-ds-card p-6">{children}</div>
    </div>
  );
}

/** Full viewport, nothing scrolls the page. */
function Frame({ children }: { children: ReactNode }) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-ds-canvas">
      <h1 className="sr-only">Workout</h1>
      {children}
    </div>
  );
}

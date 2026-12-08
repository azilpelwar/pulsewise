import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react';
import { Navigate, useLocation, useNavigate, useParams } from 'react-router-dom';
import { getExercise, type ExerciseDefinition } from '@shared/exercises';
import { ApiError, api } from '@/api/client';
import type { Pain, Recommendation, SessionDetail } from '@/api/types';
import { Alert, Button, Dialog, SkeletonCard } from '@/components/ui';
import { createBrightnessSampler } from '@/components/workout/brightness';
import { CameraStage } from '@/components/workout/CameraStage';
import { SMALL_SCREEN_MESSAGE } from '@/components/workout/cameraMessages';
import { DevOverlay, type DevMetrics } from '@/components/workout/DevOverlay';
import { ExerciseIntro } from '@/components/workout/ExerciseIntro';
import { afterSet, locateProgress, type Position } from '@/components/workout/flow';
import { RestTimer } from '@/components/workout/RestTimer';
import { SetCommands } from '@/components/workout/SetCommands';
import { SetEngine, type EngineSnapshot } from '@/components/workout/setEngine';
import { SetFeedback, type FeedbackSummary } from '@/components/workout/SetFeedback';
import { SetPanel } from '@/components/workout/SetPanel';
import { SidePanel } from '@/components/workout/SidePanel';
import { useMinWidth } from '@/components/workout/useMinWidth';
import { useWorkoutCamera, type WorkoutFrame } from '@/components/workout/useWorkoutCamera';
import { VoiceControls } from '@/components/workout/VoiceControls';
import { VoiceInput } from '@/components/workout/VoiceInput';
import { WorkoutTopBar } from '@/components/workout/WorkoutTopBar';
import { setLastCoachSource } from '@/hooks/lastCoachSource';
import { useExercises } from '@/hooks/useProfile';
import { useSession } from '@/hooks/useSession';
import { useWorkoutSettings } from '@/hooks/useWorkoutSettings';
import { toSetLogBody, type SetSummary } from '@/vision/core';
import { drawFailingJoints, drawGhost } from '@/vision/draw';
import { FixtureSource, fixtureEnabled, fixtureReps } from '@/vision/fixtureSource';
import type { PoseDetector } from '@/vision/landmarker';
import { flushPending, pendingSets, saveSet } from '@/vision/pendingSets';
import { Speaker, type VoiceCommand } from '@/vision/voice';

/** Narrower windows get only the laptop message (FR-38). */
const MIN_WIDTH = 768;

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
  return (
    <div className="flex h-dvh flex-col items-center justify-center gap-4 bg-ds-canvas p-6 text-center">
      <h1 className="sr-only">Workout</h1>
      <p className="max-w-xs text-lg font-medium tracking-tight text-ds-text">{SMALL_SCREEN_MESSAGE}</p>
      <Button variant="secondary" onClick={() => navigate('/')}>
        Back to Today
      </Button>
    </div>
  );
}

function WorkoutScreen() {
  const { sessionId } = useParams();
  const navigate = useNavigate();
  const session = useSession(sessionId);
  const leave = () => navigate('/');

  if (session.isPending) {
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
  if (session.isError) {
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
  if (session.data.status === 'completed') return <Navigate to={`/sessions/${session.data.id}`} replace />;
  return <WorkoutFlow session={session.data} />;
}

type Stage = 'intro' | 'ready' | 'running' | 'rest' | 'done';
interface Flow {
  stage: Stage;
  pos: Position;
  rest?: { seconds: number; newExercise: boolean };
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
const RETRY_MIN_MS = 5_000;
const RETRY_MAX_MS = 5 * 60_000;

function WorkoutFlow({ session }: { session: SessionDetail }) {
  const navigate = useNavigate();
  const { search } = useLocation();
  const exercises = useExercises();
  const { settings, update } = useWorkoutSettings();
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
    void FixtureSource.create(exerciseId as ExerciseDefinition['id'], { reps: fixtureReps(search) }).then(
      (src) => {
        if (alive) fixtureRef.current = src;
      },
    );
    return () => {
      alive = false;
    };
  }, [fixtureOn, exerciseId, search]);

  const onFrame = useCallback(
    (f: WorkoutFrame) => {
      const engine = engineRef.current;
      if (!engine) return;
      const brightness = fixtureRef.current ? null : sampler(f.video, f.timeMs);
      const r = engine.frame({ tMs: f.timeMs, pose: f.pose, poses: f.poses, brightness });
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
    [sampler],
  );
  const camera = useWorkoutCamera({ onFrame, showSkeleton, mirror: settings.mirror, createDetector });
  // Release the camera before navigating: the route change can render the next screen before this one unmounts,
  // and the camera must not stay live in between (MED-1, media.md track cleanup).
  const leaveWorkout = () => {
    camera.stop();
    navigate('/');
  };
  useEffect(() => {
    metricsRef.current = camera.extraMetrics;
  }, [camera.extraMetrics]);

  // The screen reads the engine's snapshot a few times a second. It is a new object only when something shown changed.
  useEffect(() => {
    const id = setInterval(() => {
      const s = engineRef.current?.snapshot ?? null;
      setSnap((prev) => (prev === s ? prev : s));
    }, 100);
    return () => clearInterval(id);
  }, []);
  // The fixture person starts moving when counting begins (D-16).
  const phase = snap?.phase;
  useEffect(() => {
    if (phase === 'counting') fixtureRef.current?.startMotion(performance.now());
  }, [phase]);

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
    const p = flushPending(pendingSets, api.logSet)
      .then((r) => {
        showDropped(r);
        return r;
      })
      .finally(() => {
        inflight.current = null;
      });
    inflight.current = p;
    return p;
  }, [showDropped]);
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
  const live = camera.state === 'live';
  const startCamera = async () => {
    const ok = await camera.start();
    if (ok) setFlow((f) => (f.stage === 'intro' ? { ...f, stage: 'ready' } : f));
  };

  function startSet() {
    if (!def) return;
    const video = camera.videoRef.current;
    const aspect =
      video && video.videoWidth > 0 && video.videoHeight > 0 ? video.videoWidth / video.videoHeight : 16 / 9;
    fixtureRef.current?.stopMotion();
    const engine = new SetEngine({
      exerciseId: def.id,
      kneesDown: def.id === 'pushup' && settings.pushupVariant === 'knees',
      targetReps: def.mode === 'reps' ? pos.target.reps : undefined,
      targetSeconds: def.mode === 'hold' ? pos.target.seconds : undefined,
      aspect,
      repVoice: settings.voice.speakReps,
      speak: (c) => void speaker.speak({ text: c.text, interrupt: c.interrupt, kind: c.kind }),
    });
    engineRef.current = engine;
    engine.begin();
    setSnap(engine.snapshot);
    setPrefill(null);
    setFlow((f) => ({ ...f, stage: 'running' }));
  }

  function cancelSet() {
    engineRef.current?.cancel();
    engineRef.current = null;
    setSnap(null);
    setFlow((f) => ({ ...f, stage: 'ready' }));
  }

  function command(c: VoiceCommand) {
    const engine = engineRef.current;
    if (!engine || engine.snapshot.phase !== 'counting') return;
    const now = performance.now();
    switch (c) {
      case 'pause':
        engine.pause();
        break;
      case 'resume':
        engine.resume(now);
        break;
      case 'end-set':
        engine.endSet(now);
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
          topIssue: def.rules.find((r) => r.id === summary.topFormIssue)?.cue ?? null,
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
    return saveSet(pendingSets, api.logSet, session.id, body);
  };

  const recommend = async (_rpe: number, pain: Pain): Promise<Recommendation | null> => {
    // The last set of an exercise has no next set to plan; a pain answer is always answered (by rules, free).
    if (pain !== 'pain' && pos.setNumber >= block.sets) return null;
    try {
      const rec = await api.nextSet({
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

  async function finish() {
    setFinishing(true);
    setFinishError(null);
    try {
      await inflight.current; // a flush already running finishes first; it shows its own drop messages
      const r = await flushPending(pendingSets, api.logSet, session.id);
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
      await api.completeSession(session.id);
      navigate(`/sessions/${session.id}`);
    } catch (err) {
      setFinishError(err instanceof ApiError ? err.message : 'The workout could not be finished.');
    } finally {
      setFinishing(false);
    }
  }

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
          mirror={settings.mirror}
          overlay={devOverlay ? <DevOverlay read={camera.readMetrics} /> : null}
          intro={stage === 'intro' ? introNode : undefined}
          showPrompt={stage === 'intro' || stage === 'ready' || stage === 'running'}
        >
          {stage === 'intro' && live && <Overlay>{introNode}</Overlay>}
          {stage === 'rest' && flow.rest && (
            <Overlay>
              <RestTimer
                key={`${pos.blockIndex}-${pos.setNumber}`}
                seconds={flow.rest.seconds}
                nextLabel={nextExercise ?? `Set ${pos.setNumber} of ${block.sets}`}
                onDone={() =>
                  setFlow((f) => ({ ...f, stage: f.rest?.newExercise ? 'intro' : 'ready', rest: undefined }))
                }
              />
            </Overlay>
          )}
          {stage === 'done' && (
            <Overlay>
              <div className="space-y-4">
                <h2 className="text-lg font-medium tracking-tight text-ds-text">All sets done</h2>
                <p className="text-sm text-ds-muted">Finish to see your summary.</p>
                {finishError && <Alert>{finishError}</Alert>}
                <Button size="lg" loading={finishing} onClick={() => void finish()}>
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
            />
          )}
          <SetCommands status={cmdStatus} onCommand={command} />
          <VoiceControls
            settings={settings.voice}
            voices={voices}
            cue={snap?.cue ?? null}
            supported={speaker.supported}
            onChange={(patch) => update({ voice: patch })}
          />
          <VoiceInput
            enabled={settings.voiceInput}
            onEnabledChange={(on) => update({ voiceInput: on })}
            onCommand={command}
            suspended={!live}
          />
        </SidePanel>
      </div>

      {feedbackSummary && (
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

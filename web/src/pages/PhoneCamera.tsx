import { useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import type { LinkPhase } from '@shared/camera-link';
import { getExercise, type ExerciseId } from '@shared/exercises';
import { usePhoneCamera, type PhoneStop } from '@/camera-link/usePhoneCamera';
import { Alert, Button, EmptyState, StatusDot } from '@/components/ui';
import { CAMERA_MESSAGES, INSECURE_TITLE } from '@/components/workout/cameraMessages';
import type { BodyView } from '@/vision/core';
import { FixtureSource, fixtureEnabled, fixtureReps, fixtureView } from '@/vision/fixtureSource';

const VIEW_TEXT: Record<BodyView, string> = {
  side: 'Side view. Good for counting reps.',
  front: 'Front view. Most useful for squats and lunges.',
  back: 'This phone sees their back. Move it to the front or the side.',
  angled: 'Move this phone so it is straight in front or straight to the side.',
};

const PHASE_TEXT: Record<LinkPhase, string> = {
  idle: 'Waiting for the next set',
  setup: 'Getting into position',
  calibrating: 'Hold still',
  counting: 'Set running',
  ended: 'Set finished',
};

const STOP_TEXT: Record<PhoneStop, { title: string; body: string; again: boolean }> = {
  ended: { title: 'Workout finished', body: 'The camera is off. You can close this page.', again: false },
  removed: {
    title: 'This phone was removed',
    body: 'The camera is off. To use it again, scan the code on your computer.',
    again: false,
  },
  unauthorized: {
    title: 'This code is no longer valid',
    body: 'Show a new code on your computer and scan it.',
    again: false,
  },
  refused: {
    title: 'The connection was closed',
    body: 'Reload this page, then scan a new code on your computer.',
    again: false,
  },
  replaced: {
    title: 'Opened in another tab',
    body: 'This phone’s camera is running in the other tab. Start it here to move it back.',
    again: true,
  },
  stopped: { title: 'Camera off', body: 'This phone has stopped filming.', again: true },
  'host-gone': {
    title: 'No contact with your computer',
    body: 'There was no connection for 5 minutes, so the camera was turned off.',
    again: true,
  },
  hidden: {
    title: 'Camera turned off',
    body: 'This page was hidden for over a minute, so the camera was released.',
    again: true,
  },
  disconnected: { title: 'Camera disconnected', body: 'The camera stopped sending video.', again: true },
  error: CAMERA_ERROR('model-failed'),
};

function CAMERA_ERROR(kind: keyof typeof CAMERA_MESSAGES) {
  return { ...CAMERA_MESSAGES[kind], again: true };
}

/** What to do on a phone; the shared texts speak of webcams and laptops. */
const PHONE_CAMERA_MESSAGES: typeof CAMERA_MESSAGES = {
  ...CAMERA_MESSAGES,
  denied: {
    title: 'Camera access is blocked',
    body: 'Allow the camera for this site in the browser’s site settings, then tap Start camera again.',
  },
  'no-camera': { title: 'No camera found', body: 'This device has no camera the browser can use.' },
  unsupported: {
    title: 'This browser can’t use the camera here',
    body: 'Open the link in Chrome (Android) or Safari (iPhone), not inside another app.',
  },
};

/** The token sits after `#`, so it is never sent to a server or written to its log. */
const tokenFrom = (hash: string) => /^#([\w-]{43})$/.exec(hash)?.[1] ?? null;

/**
 * CR-4 `/camera`, immersive: opened on a phone by scanning the code on the Workout screen. The phone films, finds the
 * body points itself and sends only those to the computer.
 */
export default function PhoneCamera() {
  const { hash, search } = useLocation();
  const joinToken = tokenFrom(hash);
  const fixtureRef = useRef<FixtureSource | null>(null);
  const createDetector = useMemo(() => {
    if (!fixtureEnabled(search)) return undefined;
    const id = (new URLSearchParams(search).get('fixtureExercise') ?? 'squat') as ExerciseId;
    return async () => {
      const source = await FixtureSource.create(getExercise(id) ? id : 'squat', {
        reps: fixtureReps(search),
        view: fixtureView(search),
      });
      fixtureRef.current = source;
      return source.asDetector();
    };
  }, [search]);
  const {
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
    canJoin,
    start,
    stop,
  } = usePhoneCamera({
    joinToken,
    createDetector,
    onPhase: (next) => {
      if (next === 'counting') fixtureRef.current?.startMotion(performance.now());
      else fixtureRef.current?.stopMotion();
    },
  });
  const live = state.step === 'live';
  const other = facing === 'environment' ? 'user' : 'environment';

  return (
    <main className="flex h-dvh flex-col overflow-hidden bg-ds-canvas">
      <h1 className="sr-only">Phone camera</h1>
      <div className={`relative min-h-0 flex-1 ${live ? '' : 'hidden'}`}>
        <video
          ref={videoRef}
          autoPlay
          muted
          playsInline
          aria-hidden="true"
          className={`absolute inset-0 h-full w-full object-contain ${facing === 'user' ? '-scale-x-100' : ''}`}
        />
        <canvas ref={canvasRef} aria-hidden="true" className="absolute inset-0 h-full w-full" />
      </div>
      {live ? (
        <div className="shrink-0 space-y-3 border-t border-ds-border bg-ds-card p-4">
          <div role="status" className="space-y-1">
            <StatusDot
              tone={online && hostOnline ? 'success' : 'muted'}
              label={
                !online
                  ? 'Connecting'
                  : hostOnline
                    ? `Connected as phone ${slot}`
                    : 'Waiting for your computer'
              }
            />
            <p className="text-[15px] text-ds-text">
              {!modelReady
                ? 'Loading the pose model…'
                : view
                  ? VIEW_TEXT[view]
                  : 'Nobody in view. The whole body should fit in the picture.'}
            </p>
            {hostOnline && <p className="text-sm text-ds-muted">{PHASE_TEXT[phase]}</p>}
          </div>
          <div className="flex gap-3">
            <Button variant="secondary" className="flex-1" onClick={() => void start(other)}>
              Switch camera
            </Button>
            <Button variant="secondary" className="flex-1" onClick={stop}>
              Stop camera
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-1 items-center justify-center overflow-y-auto p-6">
          <div className="w-full max-w-md rounded-ds-md border border-ds-border bg-ds-card p-6">
            {!canJoin && state.step !== 'stopped' ? (
              <EmptyState
                icon="link"
                title="Scan the code on your computer"
                description="Start a workout there, choose Add phone camera, and point this phone’s camera at the code."
              />
            ) : (
              <Prompt state={state} onStart={() => void start(facing)} />
            )}
          </div>
        </div>
      )}
    </main>
  );
}

function Prompt({
  state,
  onStart,
}: {
  state: ReturnType<typeof usePhoneCamera>['state'];
  onStart: () => void;
}) {
  if (state.step === 'stopped') {
    const t = STOP_TEXT[state.why];
    return (
      <div role="status" className="space-y-4">
        <h2 className="text-lg font-medium tracking-tight text-ds-text">{t.title}</h2>
        <p className="text-sm text-ds-muted">{t.body}</p>
        {t.again && (
          <Button size="lg" onClick={onStart}>
            Start camera
          </Button>
        )}
      </div>
    );
  }
  const insecure = state.step === 'camera-error' && state.kind === 'insecure';
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-medium tracking-tight text-ds-text">Use this phone as another camera</h2>
      <p className="text-sm text-ds-muted">
        Stand the phone up so the whole body is in view, from the front or the side. The video stays on this
        phone: only the positions of body points are sent to your computer. Nothing is recorded.
      </p>
      {state.step === 'camera-error' &&
        (insecure ? (
          <Alert title={INSECURE_TITLE}>
            Open this app at its HTTPS address on your computer and scan again.
          </Alert>
        ) : (
          <Alert title={PHONE_CAMERA_MESSAGES[state.kind as keyof typeof CAMERA_MESSAGES].title}>
            {PHONE_CAMERA_MESSAGES[state.kind as keyof typeof CAMERA_MESSAGES].body}
          </Alert>
        ))}
      {state.step === 'join-error' && <Alert title="This phone could not join">{state.message}</Alert>}
      <Button size="lg" loading={state.step === 'starting'} onClick={onStart}>
        Start camera
      </Button>
    </div>
  );
}

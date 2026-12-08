import type { RefObject } from 'react';
import { Alert, Button, Spinner } from '@/components/ui';
import { CAMERA_MESSAGES, INSECURE_TITLE } from './cameraMessages';
import type { CameraState } from './useWorkoutCamera';

interface Props {
  state: CameraState;
  videoRef: RefObject<HTMLVideoElement | null>;
  canvasRef: RefObject<HTMLCanvasElement | null>;
  onStart: () => void;
  /** Rendered over the picture (the developer overlay). */
  overlay?: React.ReactNode;
  mirror?: boolean;
  /** The exercise intro (FR-39): shown in the camera prompt, in place of the plain heading. */
  intro?: React.ReactNode;
  /** Show the camera prompt (Start camera, failures) while the camera is off. Default true. */
  showPrompt?: boolean;
  /** Set-flow content over the whole stage (prompts, rest, finish). Children take their own pointer events. */
  children?: React.ReactNode;
  /** The start button's label: "Start workout" in the voice-first workout (camera and microphone together). */
  startLabel?: string;
  /** Shown above the start button (the voice input vendor note before the first start, CR-1.14). */
  note?: React.ReactNode;
}

const FAILURES = ['denied', 'no-camera', 'in-use', 'unsupported', 'model-failed', 'unknown'] as const;

/**
 * The area where the camera picture and the skeleton canvas fill the available space. The video is only ever
 * mirrored in drawing (D-28): the canvas flips x itself, and the video element is flipped with CSS to match.
 */
export function CameraStage({
  state,
  videoRef,
  canvasRef,
  onStart,
  overlay,
  mirror = true,
  intro,
  showPrompt = true,
  children,
  startLabel = 'Start camera',
  note,
}: Props) {
  const live = state === 'live';
  return (
    <main
      data-testid="workout-stage"
      className="relative min-h-0 min-w-0 flex-1 overflow-hidden bg-ds-canvas"
    >
      <video
        ref={videoRef}
        muted
        playsInline
        aria-hidden="true"
        className={`absolute inset-0 h-full w-full object-contain ${mirror ? '-scale-x-100' : ''} ${live ? '' : 'hidden'}`}
      />
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className={`absolute inset-0 h-full w-full ${live ? '' : 'hidden'}`}
      />
      {live && overlay}
      {!live && showPrompt && (
        <div className="absolute inset-0 flex items-center justify-center overflow-y-auto p-6">
          <div className="w-full max-w-md space-y-4 rounded-ds-md border border-ds-border bg-ds-card p-6">
            <Intro state={state} onStart={onStart} intro={intro} startLabel={startLabel} note={note} />
          </div>
        </div>
      )}
      {children}
    </main>
  );
}

function Intro({
  state,
  onStart,
  intro,
  startLabel,
  note,
}: {
  state: CameraState;
  onStart: () => void;
  intro?: React.ReactNode;
  startLabel: string;
  note?: React.ReactNode;
}) {
  if (state === 'insecure') {
    return (
      <Alert title={INSECURE_TITLE}>
        <p>
          The camera only works on a secure connection. Open this app over HTTPS (or on localhost). Current
          address:
        </p>
        <p className="mt-2 break-all font-medium">{window.location.href}</p>
      </Alert>
    );
  }
  const failure = (FAILURES as readonly string[]).includes(state)
    ? CAMERA_MESSAGES[state as (typeof FAILURES)[number]]
    : null;
  const requesting = state === 'requesting';
  return (
    <>
      {intro ?? (
        <div>
          <h2 className="text-lg font-medium tracking-tight text-ds-text">Ready when you are</h2>
        </div>
      )}
      <p className="text-sm text-ds-muted">
        Your camera shows your movement and a skeleton on top. Video stays in your browser: nothing is
        recorded or sent anywhere.
      </p>
      {failure && <Alert title={failure.title}>{failure.body}</Alert>}
      {state === 'released' && (
        <Alert tone="info" title="Camera turned off">
          This tab was hidden for over a minute, so the camera was released. Press {startLabel} to continue.
        </Alert>
      )}
      {state === 'disconnected' && (
        <Alert title="Camera disconnected">
          The camera stopped sending video. Reconnect it, then press {startLabel}.
        </Alert>
      )}
      {requesting && (
        <p role="status" className="flex items-center gap-3 text-sm text-ds-muted">
          <Spinner label="Waiting for camera" />
          Waiting for camera permission…
        </p>
      )}
      {note}
      <Button onClick={onStart} loading={requesting} size="lg">
        {startLabel}
      </Button>
    </>
  );
}

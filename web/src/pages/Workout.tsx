import { useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { ApiError } from '@/api/client';
import { Alert, Button, SkeletonCard } from '@/components/ui';
import { CameraStage } from '@/components/workout/CameraStage';
import { SMALL_SCREEN_MESSAGE } from '@/components/workout/cameraMessages';
import { DevOverlay } from '@/components/workout/DevOverlay';
import { SidePanel } from '@/components/workout/SidePanel';
import { useMinWidth } from '@/components/workout/useMinWidth';
import { useWorkoutCamera } from '@/components/workout/useWorkoutCamera';
import { WorkoutTopBar } from '@/components/workout/WorkoutTopBar';
import { useExercises } from '@/hooks/useProfile';
import { useSession } from '@/hooks/useSession';

/** Narrower windows get only the laptop message (FR-38). */
const MIN_WIDTH = 768;

/**
 * UI-5 Workout, immersive: no app shell. This slice is the shell and the camera (ST-16); the set flow, voice and
 * feedback plug in through `useWorkoutCamera({ onFrame })` and the side panel's children (ST-17).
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
  const exercises = useExercises();
  const [showSkeleton, setShowSkeleton] = useState(true);
  const [devOverlay, setDevOverlay] = useState(false);
  const camera = useWorkoutCamera({ showSkeleton });

  const leave = () => navigate('/');
  const block = session.data?.blocks[0];
  const exerciseName = block
    ? (exercises.data?.items.find((e) => e.id === block.exerciseId)?.name ?? block.exerciseId)
    : undefined;
  const setLabel = block ? `Set 1 of ${block.sets}` : undefined;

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

  return (
    <Frame>
      <WorkoutTopBar onLeave={leave} exerciseName={exerciseName} setLabel={setLabel} />
      <div className="flex min-h-0 flex-1">
        <CameraStage
          state={camera.state}
          videoRef={camera.videoRef}
          canvasRef={camera.canvasRef}
          onStart={() => void camera.start()}
          overlay={devOverlay ? <DevOverlay read={camera.readMetrics} /> : null}
        />
        <SidePanel
          camera={camera.state}
          model={camera.model}
          delegate={camera.delegate}
          onStop={() => camera.stop('user')}
          showSkeleton={showSkeleton}
          onSkeleton={setShowSkeleton}
          devOverlay={devOverlay}
          onDevOverlay={setDevOverlay}
        />
      </div>
    </Frame>
  );
}

/** Full viewport, nothing scrolls the page. */
function Frame({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-ds-canvas">
      <h1 className="sr-only">Workout</h1>
      {children}
    </div>
  );
}

import type { ExerciseDefinition } from '@shared/exercises';
import { Button, ProgressBar } from '@/components/ui';
import type { Target } from './flow';
import { SetupChecklist } from './SetupChecklist';
import type { EngineSnapshot } from './setEngine';

const CALIBRATION_MS = 2000;

const clock = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
};

interface Props {
  stage: 'intro' | 'ready' | 'running' | 'rest' | 'done';
  snap: EngineSnapshot | null;
  def: ExerciseDefinition;
  target: Target;
  cameraLive: boolean;
  onStartSet: () => void;
  onCancel: () => void;
  /** The phone that is watching, when it is not this computer's camera (CR-4). */
  watchedBy?: string | null;
}

const targetText = (t: Target, def: ExerciseDefinition) =>
  def.mode === 'hold' ? `${t.seconds ?? ''} s hold` : `${t.reps ?? ''} reps`;

/** The set part of the side panel (UI-5): Start set, the setup check, calibration, then the live count. */
export function SetPanel({ stage, snap, def, target, cameraLive, onStartSet, onCancel, watchedBy }: Props) {
  if (stage === 'ready') {
    return (
      <section aria-label="Set" className="space-y-3">
        <p className="text-[11px] font-medium uppercase tracking-wider text-ds-muted">Set</p>
        <p className="text-sm text-ds-muted">Target: {targetText(target, def)}</p>
        <Button size="lg" className="w-full" disabled={!cameraLive} onClick={onStartSet}>
          Start set
        </Button>
        {!cameraLive && <p className="text-sm text-ds-muted">Start the camera first.</p>}
      </section>
    );
  }
  if (stage !== 'running' || !snap) return null;

  if (snap.phase === 'setup') {
    return (
      <section aria-label="Set" className="space-y-3">
        <p className="text-[11px] font-medium uppercase tracking-wider text-ds-muted">Get in position</p>
        {watchedBy && <p className="text-sm text-ds-muted">{watchedBy} is watching.</p>}
        <SetupChecklist status={snap.setup} />
        <Button variant="secondary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </section>
    );
  }
  if (snap.phase === 'calibrating') {
    const pct = Math.min(100, Math.round((snap.calibrationMs / CALIBRATION_MS) * 100));
    return (
      <section aria-label="Set" className="space-y-3">
        <p className="text-[11px] font-medium uppercase tracking-wider text-ds-muted">Calibrating</p>
        <p role="status" className="text-[15px] text-ds-text">
          Stand still for two seconds while we measure you.
        </p>
        <ProgressBar value={pct} label="Calibration" valueText={`${pct}%`} />
        <Button variant="secondary" size="sm" onClick={onCancel}>
          Cancel
        </Button>
      </section>
    );
  }

  const hold = def.mode === 'hold';
  return (
    <section aria-label="Set" className="space-y-2">
      <p className="text-[11px] font-medium uppercase tracking-wider text-ds-muted">
        {hold ? 'Hold' : 'Reps'}
      </p>
      <p className="text-6xl font-medium tracking-tight tabular-nums text-ds-text">
        {hold ? clock(snap.holdMs) : snap.reps}
      </p>
      <p className="text-sm tabular-nums text-ds-muted">
        Target: {targetText(target, def)}
        {hold && snap.holdState === 'paused' ? ' · paused' : ''}
      </p>
      {snap.sides && (
        <p className="text-sm tabular-nums text-ds-text">
          Left {snap.sides.left} · Right {snap.sides.right}
        </p>
      )}
      {!hold && snap.partialReps > 0 && (
        <p className="text-[13px] tabular-nums text-ds-muted">Partial reps: {snap.partialReps}</p>
      )}
      {snap.phase === 'ended' && <p className="text-sm text-ds-muted">Set finished.</p>}
    </section>
  );
}

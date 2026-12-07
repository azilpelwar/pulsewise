import { useEffect, useRef, type ReactNode } from 'react';
import { Button, Toggle } from '@/components/ui';
import type { CameraState, ModelStatus } from './useWorkoutCamera';
import type { Delegate } from '@/vision/landmarker';

interface Props {
  camera: CameraState;
  model: ModelStatus;
  delegate: Delegate | null;
  onStop: () => void;
  showSkeleton: boolean;
  onSkeleton: (on: boolean) => void;
  devOverlay: boolean;
  onDevOverlay: (on: boolean) => void;
  /** Ghost overlay on or off (FR-17). Both are given or neither. */
  showGhost?: boolean;
  onGhost?: (on: boolean) => void;
  /** The set flow's panel content (rep count, cue, commands): ST-17. */
  children?: ReactNode;
}

/** The 320 px panel on the right (SCREENS.md UI-5). */
export function SidePanel(p: Props) {
  const stopRef = useRef<HTMLDivElement>(null);
  const live = p.camera === 'live';
  // Start camera disappears when the camera goes live: put keyboard focus on the control that replaces it.
  useEffect(() => {
    if (live) stopRef.current?.querySelector('button')?.focus();
  }, [live]);
  return (
    <aside
      aria-label="Workout controls"
      className="flex w-80 shrink-0 flex-col gap-5 overflow-y-auto border-l border-ds-border bg-ds-card p-5"
    >
      <section aria-label="Camera" className="space-y-3">
        <p className="text-[11px] font-medium uppercase tracking-wider text-ds-muted">Camera</p>
        {p.camera === 'live' ? (
          <>
            <div ref={stopRef}>
              <Button variant="secondary" onClick={p.onStop} className="w-full">
                Stop camera
              </Button>
            </div>
            {p.model === 'loading' && (
              <p role="status" className="text-sm text-ds-muted">
                Loading pose model…
              </p>
            )}
            {p.model === 'ready' && (
              <p role="status" className="text-sm text-ds-muted">
                Pose model ready{p.delegate ? ` (${p.delegate})` : ''}
              </p>
            )}
          </>
        ) : (
          <p className="text-sm text-ds-muted">Camera is off.</p>
        )}
      </section>
      {p.children}
      <section aria-label="Display" className="mt-auto space-y-3">
        <p className="text-[11px] font-medium uppercase tracking-wider text-ds-muted">Display</p>
        {p.onGhost && (
          <div>
            <Toggle label="Show ghost" checked={p.showGhost ?? true} onChange={p.onGhost} />
          </div>
        )}
        <div>
          <Toggle label="Show skeleton" checked={p.showSkeleton} onChange={p.onSkeleton} />
        </div>
        <div>
          <Toggle label="Developer overlay" checked={p.devOverlay} onChange={p.onDevOverlay} />
        </div>
      </section>
    </aside>
  );
}

import { useEffect, useState } from 'react';
import { useLastCoachSource } from '@/hooks/lastCoachSource';

/** FR-40 values. Everything is nullable: nothing is known before the camera and model are running. */
export interface DevMetrics {
  fps: number | null;
  inferenceMs: number | null;
  delegate: 'GPU' | 'CPU' | null;
  /** The exercise's primary angle, degrees. */
  angle: number | null;
  state: string | null;
  /** Smoothed mean visibility of the landmarks in use, 0..1. */
  visibility: number | null;
}

export const EMPTY_METRICS: DevMetrics = {
  fps: null,
  inferenceMs: null,
  delegate: null,
  angle: null,
  state: null,
  visibility: null,
};

const DASH = '—';

/**
 * Developer overlay (FR-40). It never takes per-frame data as props: `read` returns the latest numbers from the
 * frame loop's own counters, and this component samples it a few times per second.
 */
export function DevOverlay({ read, intervalMs = 250 }: { read: () => DevMetrics; intervalMs?: number }) {
  const [m, setM] = useState<DevMetrics>(read);
  const coachSource = useLastCoachSource();
  useEffect(() => {
    const id = setInterval(() => setM(read()), intervalMs);
    return () => clearInterval(id);
  }, [read, intervalMs]);

  const rows: [string, string, string][] = [
    ['fps', 'FPS', m.fps === null ? DASH : `${Math.round(m.fps)} FPS`],
    ['inference', 'Inference', m.inferenceMs === null ? DASH : `${m.inferenceMs.toFixed(1)} ms`],
    ['delegate', 'Delegate', m.delegate ?? DASH],
    ['angle', 'Angle', m.angle === null ? DASH : `${Math.round(m.angle)}°`],
    ['state', 'State', m.state ?? DASH],
    ['visibility', 'Visibility', m.visibility === null ? DASH : m.visibility.toFixed(2)],
    ['coach-source', 'Coach source', coachSource ?? DASH],
  ];
  return (
    <section
      aria-label="Developer overlay"
      className="pointer-events-none absolute left-3 top-3 z-10 rounded-ds-md border border-ds-border bg-ds-card px-3 py-2 text-xs"
    >
      <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5">
        {rows.map(([key, label, value]) => (
          <div key={key} className="contents">
            <dt className="text-ds-muted">{label}</dt>
            <dd data-metric={key} className="text-right font-medium tabular-nums text-ds-text">
              {value}
            </dd>
          </div>
        ))}
      </dl>
    </section>
  );
}

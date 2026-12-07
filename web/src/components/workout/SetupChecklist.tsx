import { ProgressBar } from '@/components/ui';
import { SETUP_HOLD_MS, type SetupItemId, type SetupStatus } from '@/vision/core';

const LABELS: Record<SetupItemId, string> = {
  'one-person': 'One person in view',
  landmarks: 'Whole body visible',
  distance: 'Distance from the camera',
  orientation: 'Angle to the camera',
  lighting: 'Lighting',
};

/** FR-12: the five checks, each with a word (OK / Fix) and, when it fails, what to do. Colour is never the only signal. */
export function SetupChecklist({ status }: { status: SetupStatus | null }) {
  if (!status) {
    return (
      <p role="status" className="text-sm text-ds-muted">
        Looking for you…
      </p>
    );
  }
  const pct = status.allOk ? Math.min(100, Math.round((status.holdMs / SETUP_HOLD_MS) * 100)) : 0;
  return (
    <div className="space-y-3">
      <ul
        aria-label="Setup check"
        className="divide-y divide-ds-border rounded-ds-md border border-ds-border"
      >
        {status.items.map((item) => (
          <li key={item.id} className="flex items-start justify-between gap-3 px-3 py-2 text-sm">
            <div className="min-w-0">
              <p className="text-ds-text">{LABELS[item.id]}</p>
              {item.cue && <p className="text-[13px] text-ds-muted">{item.cue}</p>}
            </div>
            <span
              className={`shrink-0 text-[11px] font-medium uppercase tracking-wider ${
                item.ok ? 'text-ds-success' : 'text-ds-danger'
              }`}
            >
              {item.ok ? 'OK' : 'Fix'}
            </span>
          </li>
        ))}
      </ul>
      {status.allOk && (
        <div className="space-y-1">
          <p className="text-[13px] text-ds-muted">Hold still…</p>
          <ProgressBar value={pct} label="Setup check hold" valueText={`${pct}%`} />
        </div>
      )}
    </div>
  );
}

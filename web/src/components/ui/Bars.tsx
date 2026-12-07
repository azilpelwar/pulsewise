/* Simple bar displays that need no chart library. Values are always printed: never colour alone. */

type BarTone = 'accent' | 'success' | 'danger' | 'muted';

const fills: Record<BarTone, string> = {
  accent: 'bg-ds-accent',
  success: 'bg-ds-success',
  danger: 'bg-ds-danger',
  muted: 'bg-ds-border-strong',
};

function pct(value: number, max: number): number {
  if (!(max > 0) || !Number.isFinite(value)) return 0;
  return Math.min(100, Math.max(0, (value / max) * 100));
}

/**
 * One horizontal bar for a value out of a maximum: progress, a quota, or a position within a range (`marker`
 * draws a dot at the value, e.g. "better than 72% of areas"). `label` is the accessible name; `valueText` is what
 * the bar means in words and is read out instead of the raw number.
 */
export function ProgressBar({
  value,
  max = 100,
  label,
  valueText,
  showValue = false,
  marker = false,
  tone = 'accent',
}: {
  value: number;
  max?: number;
  label: string;
  valueText?: string;
  /** Print `valueText` (or the percent) to the right of the bar. */
  showValue?: boolean;
  marker?: boolean;
  tone?: BarTone;
}) {
  const p = pct(value, max);
  const text = valueText ?? `${Math.round(p)}%`;
  return (
    <div className="flex items-center gap-2">
      <div
        role="meter"
        aria-label={label}
        aria-valuemin={0}
        aria-valuemax={max}
        aria-valuenow={value}
        aria-valuetext={text}
        className="relative h-1.5 flex-1 rounded-full bg-ds-canvas"
      >
        <div
          className={`absolute inset-y-0 left-0 rounded-full ${marker ? 'bg-ds-accent-border' : fills[tone]}`}
          style={{ width: `${p}%` }}
        />
        {marker && (
          <div
            className={`absolute top-1/2 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-ds-card ${fills[tone]}`}
            style={{ left: `${p}%` }}
          />
        )}
      </div>
      {showValue && <span className="shrink-0 text-[13px] tabular-nums text-ds-muted">{text}</span>}
    </div>
  );
}

export interface BarItem {
  label: string;
  value: number;
  /** Printed value; defaults to the number. */
  valueText?: string;
  /** Default accent. Success / danger only when the bar carries that meaning (e.g. the best option). */
  tone?: BarTone;
}

/**
 * A short list of labelled horizontal bars: a breakdown ("age groups"), a ranking, or two approaches compared.
 * One series, accent by default; labels left, value printed right. Over ~10 items, use a real chart or a table.
 */
export function BarList({
  title,
  unit,
  items,
  max,
  sort = false,
  limit,
}: {
  title: string;
  /** Muted note on the right of the title, e.g. "% of residents". */
  unit?: string;
  items: BarItem[];
  /** Scale; defaults to the largest value. */
  max?: number;
  /** Largest first. Leave off for ordered categories (age bands, steps). */
  sort?: boolean;
  limit?: number;
}) {
  const ordered = (sort ? [...items].sort((a, b) => b.value - a.value) : items).slice(0, limit);
  const scale = max ?? Math.max(0, ...ordered.map((i) => i.value));
  return (
    <figure>
      <figcaption className="mb-2 flex items-baseline justify-between gap-4 text-[13px]">
        <span className="font-medium text-ds-text">{title}</span>
        {unit && <span className="text-ds-muted">{unit}</span>}
      </figcaption>
      <ul className="space-y-1.5">
        {ordered.map((i) => (
          <li
            key={i.label}
            className="grid grid-cols-[minmax(0,1fr)_minmax(64px,40%)_auto] items-center gap-3 text-[13px]"
          >
            <span className="truncate text-ds-muted" title={i.label}>
              {i.label}
            </span>
            <span className="h-2 rounded-full bg-ds-canvas" aria-hidden="true">
              <span
                className={`block h-2 rounded-full ${fills[i.tone ?? 'accent']}`}
                style={{ width: `${pct(i.value, scale)}%` }}
              />
            </span>
            <span className="text-right tabular-nums text-ds-text">
              {i.valueText ?? i.value.toLocaleString()}
            </span>
          </li>
        ))}
      </ul>
    </figure>
  );
}

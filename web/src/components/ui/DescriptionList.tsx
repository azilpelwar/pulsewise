import type { ReactNode } from 'react';

export interface DescriptionItem {
  /** Stable key; defaults to the term when it is a string. */
  id?: string;
  term: ReactNode;
  value: ReactNode;
  /** Muted line under the term (source, year, unit). */
  hint?: ReactNode;
  /** Extra content under the row, e.g. a ProgressBar. */
  extra?: ReactNode;
  /** The value just changed (live state, a recalculation): accent text, a dot, and "(changed)" for screen readers. */
  changed?: boolean;
  /** Full value as a tooltip when the visible one is shortened. */
  title?: string;
}

/**
 * Label / value rows (`<dl>`): settings summaries, record details, metrics, live variables. Term muted on the
 * left, value `font-medium` and tabular on the right, hairline dividers. Long values truncate; pass `title`.
 */
export function DescriptionList({
  items,
  dense = false,
  mono = false,
}: {
  items: DescriptionItem[];
  /** Tighter rows for panels and side bars. */
  dense?: boolean;
  /** Monospace values (code, ids, variables). */
  mono?: boolean;
}) {
  return (
    <dl className="divide-y divide-ds-border">
      {items.map((item, i) => (
        <div
          key={item.id ?? (typeof item.term === 'string' ? item.term : i)}
          className={`flex flex-wrap items-baseline justify-between gap-x-4 ${dense ? 'py-2' : 'py-3'}`}
        >
          <dt className="min-w-0 text-[14px] leading-snug text-ds-muted">
            {item.term}
            {item.hint && <span className="block text-[12px] text-ds-muted">{item.hint}</span>}
          </dt>
          <dd
            title={item.title}
            className={`flex min-w-0 items-center gap-1.5 overflow-hidden text-right text-[15px] font-medium tabular-nums ${
              mono ? 'font-mono text-[14px]' : ''
            } ${item.changed ? 'text-ds-accent-text' : 'text-ds-text'}`}
          >
            {item.changed && (
              <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ds-accent" aria-hidden="true" />
            )}
            <span className="truncate">{item.value}</span>
            {item.changed && <span className="sr-only"> (changed)</span>}
          </dd>
          {item.extra && <dd className="mt-2 basis-full">{item.extra}</dd>}
        </div>
      ))}
    </dl>
  );
}

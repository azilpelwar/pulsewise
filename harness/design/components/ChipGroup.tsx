import { useId } from 'react';
import { Icon, type IconName } from './Icon';

export interface ChipOption<T extends string> {
  value: T;
  label: string;
  icon?: IconName;
  /** Set when the option cannot be picked right now; shown as a hint and read by screen readers. */
  disabledReason?: string;
}

interface Common<T extends string> {
  /** Visible label above the chips, like every form control. */
  label: string;
  /** Keep the label for screen readers only (e.g. a toolbar where the context is obvious). */
  hideLabel?: boolean;
  options: ChipOption<T>[];
  /** Scroll sideways in one row instead of wrapping (toolbars on small screens). */
  scroll?: boolean;
}

interface Single<T extends string> extends Common<T> {
  multiple?: false;
  value: T;
  onChange: (next: T) => void;
}

interface Multiple<T extends string> extends Common<T> {
  multiple: true;
  value: T[];
  onChange: (next: T[]) => void;
}

/**
 * Filter / toggle chips (pill shape). Single choice by default; `multiple` turns each chip into an independent
 * on/off toggle. Each chip is a button with `aria-pressed`, so the state is never conveyed by colour alone.
 * Selected: accent-soft fill + accent border. An option with `disabledReason` stays focusable and explains why.
 */
export function ChipGroup<T extends string>(props: Single<T> | Multiple<T>) {
  const { label, hideLabel = false, options, scroll = false } = props;
  const id = useId();
  const isOn = (v: T) => (props.multiple ? props.value.includes(v) : props.value === v);
  const toggle = (v: T) => {
    if (props.multiple) {
      props.onChange(props.value.includes(v) ? props.value.filter((x) => x !== v) : [...props.value, v]);
    } else {
      props.onChange(v);
    }
  };

  return (
    <div className="space-y-2">
      <span id={id} className={hideLabel ? 'sr-only' : 'block text-[13px] font-medium text-ds-muted'}>
        {label}
      </span>
      <div
        role="group"
        aria-labelledby={id}
        className={scroll ? 'flex gap-2 overflow-x-auto pb-1' : 'flex flex-wrap gap-2'}
      >
        {options.map((o) => {
          const on = isOn(o.value);
          const blocked = !!o.disabledReason && !on;
          const hintId = o.disabledReason ? `${id}-${o.value}-hint` : undefined;
          return (
            <button
              key={o.value}
              type="button"
              aria-pressed={on}
              aria-disabled={blocked || undefined}
              aria-describedby={hintId}
              title={o.disabledReason}
              onClick={() => (blocked ? undefined : toggle(o.value))}
              className={`inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-[13px] font-medium transition-colors duration-200 ${
                on
                  ? 'border-ds-accent-border bg-ds-accent-soft text-ds-accent-text'
                  : blocked
                    ? 'cursor-not-allowed border-ds-border bg-ds-canvas text-ds-muted opacity-60'
                    : 'border-ds-border bg-ds-canvas text-ds-muted hover:border-ds-border-strong hover:text-ds-text'
              }`}
            >
              {o.icon && <Icon name={o.icon} size={16} />}
              {o.label}
              {hintId && (
                <span id={hintId} className="sr-only">
                  {o.disabledReason}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </div>
  );
}

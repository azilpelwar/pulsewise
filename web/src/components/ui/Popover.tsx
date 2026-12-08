import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

interface PopoverProps {
  /** Visible trigger text. */
  label: string;
  icon?: IconName;
  /** Small count after the label, e.g. how many filters are on. */
  count?: number;
  /** Panel edge that lines up with the trigger. */
  align?: 'start' | 'end';
  /** Panel content. A function receives `close` so an item can close the panel after acting. */
  children: ReactNode | ((close: () => void) => ReactNode);
  /** Accessible name for the panel; defaults to the label. */
  panelLabel?: string;
}

const trigger =
  'inline-flex items-center gap-2 rounded-ds border border-ds-border bg-ds-card px-3 py-2 text-sm font-medium ' +
  'text-ds-text transition-colors duration-200 hover:border-ds-border-strong';

/**
 * A button that opens a small floating panel (filters, layer toggles, view options). Disclosure pattern:
 * `aria-expanded` on the trigger; Esc or a click outside closes it and Esc returns focus to the trigger.
 * For a list of commands use `Menu`.
 */
export function Popover({ label, icon, count, align = 'start', children, panelLabel }: PopoverProps) {
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const close = () => setOpen(false);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  return (
    <div ref={rootRef} className="relative inline-block">
      <button
        ref={triggerRef}
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className={`${trigger} ${open ? 'border-ds-accent-border' : ''}`}
      >
        {icon && <Icon name={icon} size={18} className="text-ds-muted" />}
        <span>{label}</span>
        {count !== undefined && count > 0 && (
          <span className="rounded-full bg-ds-accent-soft px-1.5 text-[12px] tabular-nums text-ds-accent-text">
            {count}
          </span>
        )}
        <Icon name="chevron-down" size={16} className="text-ds-muted" />
      </button>
      <div
        id={panelId}
        role="region"
        aria-label={panelLabel ?? label}
        hidden={!open}
        className={`absolute top-full z-50 mt-2 min-w-[14rem] rounded-ds-md border border-ds-border bg-ds-card p-2 animate-fade-in ${
          align === 'end' ? 'right-0' : 'left-0'
        }`}
      >
        {open && (typeof children === 'function' ? children(close) : children)}
      </div>
    </div>
  );
}

export interface MenuItem {
  label: string;
  icon?: IconName;
  onSelect: () => void;
  /** Destructive: danger text. Confirm with a Dialog before acting. */
  danger?: boolean;
  disabled?: boolean;
}

/**
 * A button with a short list of commands ("More", row actions). Built on `Popover`; each item is a plain button
 * and the panel closes after one is chosen.
 */
export function Menu({
  label,
  icon,
  items,
  align = 'end',
}: {
  label: string;
  icon?: IconName;
  items: MenuItem[];
  align?: 'start' | 'end';
}) {
  return (
    <Popover label={label} icon={icon} align={align}>
      {(close) => (
        <ul className="space-y-0.5">
          {items.map((item) => (
            <li key={item.label}>
              <button
                type="button"
                disabled={item.disabled}
                onClick={() => {
                  close();
                  item.onSelect();
                }}
                className={`flex w-full items-center gap-2.5 rounded-ds px-3 py-2 text-left text-sm font-medium transition-colors duration-200 hover:bg-ds-canvas disabled:cursor-not-allowed disabled:opacity-50 ${
                  item.danger ? 'text-ds-danger' : 'text-ds-text'
                }`}
              >
                {item.icon && (
                  <Icon name={item.icon} size={18} className={item.danger ? '' : 'text-ds-muted'} />
                )}
                {item.label}
              </button>
            </li>
          ))}
        </ul>
      )}
    </Popover>
  );
}

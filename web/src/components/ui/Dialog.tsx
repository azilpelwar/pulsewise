import { useEffect, useId, useRef, type ReactNode } from 'react';
import { Icon } from './Icon';

/**
 * Modal dialog on the native <dialog> element: showModal() traps focus, Esc closes, and focus returns
 * to the opener. Card surface, radius 16, hairline border, no shadow.
 */
export function Dialog({
  open,
  onClose,
  title,
  children,
  footer,
  dismissible = true,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  children: ReactNode;
  /** Buttons, right-aligned: secondary (Cancel) then primary. */
  footer?: ReactNode;
  /** False while a request runs: Esc and the close button do nothing, so the open state stays consistent. */
  dismissible?: boolean;
}) {
  const titleId = useId();
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) el.showModal?.();
    if (!open && el.open) el.close?.();
  }, [open]);

  return (
    <dialog
      ref={ref}
      onClose={onClose}
      onCancel={dismissible ? undefined : (e) => e.preventDefault()}
      aria-labelledby={titleId}
      className="m-auto w-[calc(100%-2rem)] max-w-lg rounded-ds-lg border border-ds-border bg-ds-card p-0 text-ds-text backdrop:bg-black/50 open:animate-scale-in"
    >
      <div className="flex items-center justify-between border-b border-ds-border px-6 py-4">
        <h2 id={titleId} className="text-lg font-medium tracking-tight">
          {title}
        </h2>
        <button
          type="button"
          onClick={onClose}
          disabled={!dismissible}
          aria-label="Close"
          className="rounded-ds p-1.5 text-ds-muted hover:bg-ds-canvas hover:text-ds-text disabled:opacity-50"
        >
          <Icon name="close" size={18} />
        </button>
      </div>
      <div className="px-6 py-5">{children}</div>
      {footer && <div className="flex justify-end gap-2 border-t border-ds-border px-6 py-4">{footer}</div>}
    </dialog>
  );
}

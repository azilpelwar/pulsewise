import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from 'react';
import { Icon, type IconName } from './Icon';

type ToastTone = 'info' | 'success' | 'error';

export interface ToastOptions {
  tone?: ToastTone;
  /** One inline action, e.g. Undo. */
  action?: { label: string; run: () => void };
  /** Milliseconds before it disappears. Default 6000; 10000 when there is an action. */
  duration?: number;
}

interface ToastItem extends ToastOptions {
  id: number;
  text: string;
}

type Push = (text: string, options?: ToastOptions) => void;

const ToastContext = createContext<Push | null>(null);

const tones: Record<ToastTone, { icon: IconName; text: string }> = {
  info: { icon: 'info', text: 'text-ds-muted' },
  success: { icon: 'check', text: 'text-ds-success' },
  error: { icon: 'error', text: 'text-ds-danger' },
};

/** At most this many toasts show at once; the oldest goes first. */
const MAX_VISIBLE = 3;

/**
 * Short, non-blocking confirmations ("Saved", "Link copied", "Removed · Undo"). Wrap the app once in
 * `<ToastProvider>` and call `useToast()(text, options)`. For errors that need attention, or anything the user must
 * read, use an inline `Alert` instead: a toast disappears.
 */
export function ToastProvider({ children }: { children: ReactNode }) {
  const [items, setItems] = useState<ToastItem[]>([]);
  const nextId = useRef(1);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());

  const dismiss = useCallback((id: number) => {
    setItems((xs) => xs.filter((x) => x.id !== id));
    const t = timers.current.get(id);
    if (t) clearTimeout(t);
    timers.current.delete(id);
  }, []);

  const push = useCallback<Push>(
    (text, options = {}) => {
      const id = nextId.current++;
      setItems((xs) => [...xs.slice(-(MAX_VISIBLE - 1)), { id, text, ...options }]);
      const ms = options.duration ?? (options.action ? 10000 : 6000);
      timers.current.set(
        id,
        setTimeout(() => dismiss(id), ms),
      );
    },
    [dismiss],
  );

  useEffect(() => {
    const all = timers.current;
    return () => all.forEach((t) => clearTimeout(t));
  }, []);

  return (
    <ToastContext.Provider value={push}>
      {children}
      {/* The live region is always mounted so screen readers announce toasts added later. */}
      <div
        aria-live="polite"
        className="pointer-events-none fixed inset-x-0 top-20 z-[60] flex flex-col items-center gap-2 px-3"
      >
        {items.map((t) => {
          const tone = tones[t.tone ?? 'info'];
          return (
            <div
              key={t.id}
              role={t.tone === 'error' ? 'alert' : 'status'}
              className="pointer-events-auto flex max-w-md items-center gap-3 rounded-ds-md border border-ds-border bg-ds-card px-4 py-2.5 text-sm text-ds-text animate-fade-in"
            >
              <Icon name={tone.icon} size={18} className={`shrink-0 ${tone.text}`} />
              <span className="min-w-0 flex-1">{t.text}</span>
              {t.action && (
                <button
                  type="button"
                  onClick={() => {
                    t.action?.run();
                    dismiss(t.id);
                  }}
                  className="shrink-0 font-medium text-ds-accent-text hover:underline"
                >
                  {t.action.label}
                </button>
              )}
              <button
                type="button"
                aria-label="Dismiss"
                onClick={() => dismiss(t.id)}
                className="shrink-0 rounded-ds-sm p-0.5 text-ds-muted hover:text-ds-text"
              >
                <Icon name="close" size={16} />
              </button>
            </div>
          );
        })}
      </div>
    </ToastContext.Provider>
  );
}

/** Returns `toast(text, options?)`. Must be used inside `<ToastProvider>`. */
export function useToast(): Push {
  const push = useContext(ToastContext);
  if (!push) throw new Error('useToast() must be used inside <ToastProvider>');
  return push;
}

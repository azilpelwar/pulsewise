import type { ReactNode } from 'react';

/** One keyboard key in shortcut hints and lists: canvas fill, hairline border, small radius, monospace. */
export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex min-w-[26px] items-center justify-center rounded-ds-sm border border-ds-border bg-ds-canvas px-1.5 py-0.5 font-mono text-[12.5px] text-ds-text">
      {children}
    </kbd>
  );
}

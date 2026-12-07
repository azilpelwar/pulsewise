import { useSyncExternalStore } from 'react';

/**
 * The `source` of the last coach response this tab received (FR-40 developer panel). Client memory only
 * (SCREENS.md UI-9): screens that call the coach (Today, Workout, Summary) call `setLastCoachSource`.
 */
let last: string | null = null;
const listeners = new Set<() => void>();

export function setLastCoachSource(source: string | null): void {
  last = source;
  listeners.forEach((l) => l());
}

export function useLastCoachSource(): string | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => last,
  );
}

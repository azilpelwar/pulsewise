import { MAX_SESSIONS, guestStore } from '@/data/guestStore';

/**
 * Guest Today and History: a muted line when this browser removed older workouts to keep the latest MAX_SESSIONS
 * (CR-1.7). Nothing when none were removed.
 */
export function GuestDroppedNote() {
  const dropped = guestStore.droppedCount();
  if (dropped === 0) return null;
  return (
    <p className="text-sm text-ds-muted">
      This browser keeps your latest {MAX_SESSIONS} workouts: {dropped} older{' '}
      {dropped === 1 ? 'one was' : 'ones were'} removed. Sign in to keep every workout.
    </p>
  );
}

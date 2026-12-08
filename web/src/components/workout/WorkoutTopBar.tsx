import { Button } from '@/components/ui';

/** Thin bar on the card surface: the way back (top-left), the exercise and the set (SCREENS.md UI-5). */
export function WorkoutTopBar({
  onLeave,
  exerciseName,
  setLabel,
}: {
  onLeave: () => void;
  exerciseName?: string;
  setLabel?: string;
}) {
  return (
    <header className="flex h-14 shrink-0 items-center gap-4 border-b border-ds-border bg-ds-card px-4">
      <Button variant="ghost" size="sm" onClick={onLeave}>
        Leave workout
      </Button>
      {exerciseName && (
        <p className="min-w-0 flex-1 truncate text-[15px] font-medium text-ds-text">{exerciseName}</p>
      )}
      {setLabel && <p className="shrink-0 text-sm tabular-nums text-ds-muted">{setLabel}</p>}
    </header>
  );
}

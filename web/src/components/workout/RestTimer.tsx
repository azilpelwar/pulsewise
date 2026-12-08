import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui';

const fmt = (s: number) => `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;

interface Props {
  seconds: number;
  /** What comes next ("Set 2 of 3", an exercise name). */
  nextLabel: string;
  /** The coach's message for the next set, when there is one. */
  message?: string;
  /** Rest is skipped or over and the user wants the next set. */
  onDone: () => void;
  /** Voice-first workout (CR-1.10): call `onDone` by itself when the rest is over. Otherwise the button decides. */
  autoContinue?: boolean;
}

/**
 * Rest between sets. It counts down and says when it is over; the next set starts on the user's button, or by itself
 * in the voice-first workout.
 */
export function RestTimer({ seconds, nextLabel, message, onDone, autoContinue = false }: Props) {
  const [left, setLeft] = useState(seconds);
  const [endAt, setEndAt] = useState(() => Date.now() + seconds * 1000);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  });

  useEffect(() => {
    const tick = () => setLeft(Math.max(0, Math.ceil((endAt - Date.now()) / 1000)));
    tick();
    const id = setInterval(tick, 250);
    return () => clearInterval(id);
  }, [endAt]);

  const over = left === 0;
  useEffect(() => {
    if (over && autoContinue) onDoneRef.current();
  }, [over, autoContinue]);
  // Read out 30 s, 10 s and the end only: not every second.
  const announce = over
    ? 'Rest finished'
    : left <= 10
      ? '10 seconds left'
      : left <= 30
        ? '30 seconds left'
        : '';
  return (
    <section aria-label="Rest" className="space-y-4">
      <div>
        <p className="text-[11px] font-medium uppercase tracking-wider text-ds-muted">Rest</p>
        <p
          role="timer"
          aria-label="Rest time left"
          className="text-5xl font-medium tracking-tight tabular-nums text-ds-text"
        >
          {fmt(left)}
        </p>
        {over && <p className="mt-1 text-sm font-medium text-ds-text">Rest is over</p>}
      </div>
      <p className="text-sm text-ds-muted">Next: {nextLabel}</p>
      {message && <p className="text-[15px] text-ds-text">{message}</p>}
      <p data-testid="rest-announcement" aria-live="polite" className="sr-only">
        {announce}
      </p>
      <div className="flex gap-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setEndAt((t) => Math.max(Date.now(), t) + 15_000)}
        >
          Add 15 s
        </Button>
        <Button size="sm" onClick={onDone}>
          {over ? 'Start next set' : 'Skip rest'}
        </Button>
      </div>
    </section>
  );
}

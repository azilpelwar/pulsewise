// @covers Workout
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RestTimer } from './RestTimer';

beforeEach(() => vi.useFakeTimers({ shouldAdvanceTime: true }));
afterEach(() => vi.useRealTimers());

describe('RestTimer', () => {
  it('counts down from the rest seconds and lets the user skip', async () => {
    const onDone = vi.fn();
    render(<RestTimer seconds={60} nextLabel="Set 2 of 3" onDone={onDone} />);
    expect(screen.getByRole('timer')).toHaveTextContent('1:00');
    expect(screen.getByText('Next: Set 2 of 3')).toBeInTheDocument();
    act(() => void vi.advanceTimersByTime(15_000));
    expect(screen.getByRole('timer')).toHaveTextContent('0:45');
    await userEvent.click(screen.getByRole('button', { name: 'Skip rest' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('says when rest is over and keeps the next set a user choice', async () => {
    const onDone = vi.fn();
    render(<RestTimer seconds={30} nextLabel="Squat" onDone={onDone} />);
    act(() => void vi.advanceTimersByTime(31_000));
    expect(screen.getByRole('timer')).toHaveTextContent('0:00');
    expect(screen.getByText('Rest is over')).toBeInTheDocument();
    expect(onDone).not.toHaveBeenCalled();
    await userEvent.click(screen.getByRole('button', { name: 'Start next set' }));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('starts the next set by itself when the rest is over in the voice workout', () => {
    const onDone = vi.fn();
    render(<RestTimer seconds={30} nextLabel="Squat" onDone={onDone} autoContinue />);
    act(() => void vi.advanceTimersByTime(29_000));
    expect(onDone).not.toHaveBeenCalled();
    act(() => void vi.advanceTimersByTime(2_000));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('adds time, and shows the coach message when there is one', async () => {
    render(<RestTimer seconds={30} nextLabel="Set 2 of 3" message="Nice control." onDone={vi.fn()} />);
    expect(screen.getByText('Nice control.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Add 15 s' }));
    expect(screen.getByRole('timer')).toHaveTextContent('0:45');
  });

  it('announces only the milestones, not every second', () => {
    render(<RestTimer seconds={40} nextLabel="x" onDone={vi.fn()} />);
    const live = screen.getByTestId('rest-announcement');
    expect(live).toHaveAttribute('aria-live', 'polite');
    act(() => void vi.advanceTimersByTime(2000));
    const before = live.textContent;
    act(() => void vi.advanceTimersByTime(1000));
    expect(live.textContent).toBe(before);
  });
});

// @covers Workout, vision-core
import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { setLastCoachSource } from '@/hooks/lastCoachSource';
import { DevOverlay, type DevMetrics } from './DevOverlay';

const metrics: DevMetrics = {
  fps: 27.4,
  inferenceMs: 18.2,
  delegate: 'GPU',
  angle: 96.4,
  state: 'counting',
  visibility: 0.93,
};

afterEach(() => {
  vi.useRealTimers();
  setLastCoachSource(null);
});

describe('DevOverlay', () => {
  it('shows developer metrics', () => {
    setLastCoachSource('template');
    render(<DevOverlay read={() => metrics} />);
    const panel = screen.getByRole('region', { name: 'Developer overlay' });
    const row = (label: string) => panel.querySelector(`[data-metric="${label}"]`)?.textContent;
    expect(row('fps')).toBe('27 FPS');
    expect(row('inference')).toBe('18.2 ms');
    expect(row('delegate')).toBe('GPU');
    expect(row('angle')).toBe('96°');
    expect(row('state')).toBe('counting');
    expect(row('visibility')).toBe('0.93');
    expect(row('coach-source')).toBe('template');
    // Labels are readable text, not only numbers.
    for (const label of ['FPS', 'Inference', 'Delegate', 'Angle', 'State', 'Visibility', 'Coach source']) {
      expect(screen.getByText(label)).toBeInTheDocument();
    }
  });

  it('shows dashes for values that are not available yet', () => {
    render(
      <DevOverlay
        read={() => ({
          fps: null,
          inferenceMs: null,
          delegate: null,
          angle: null,
          state: null,
          visibility: null,
        })}
      />,
    );
    const panel = screen.getByRole('region', { name: 'Developer overlay' });
    expect(panel.querySelector('[data-metric="delegate"]')?.textContent).toBe('—');
    expect(panel.querySelector('[data-metric="coach-source"]')?.textContent).toBe('—');
  });

  it('refreshes a few times per second from the reader, not per frame', () => {
    vi.useFakeTimers();
    let current = metrics;
    const read = vi.fn(() => current);
    render(<DevOverlay read={read} intervalMs={250} />);
    const calls = read.mock.calls.length;
    current = { ...metrics, fps: 30 };
    act(() => void vi.advanceTimersByTime(1000));
    expect(
      screen.getByRole('region', { name: 'Developer overlay' }).querySelector('[data-metric="fps"]')
        ?.textContent,
    ).toBe('30 FPS');
    expect(read.mock.calls.length - calls).toBeLessThanOrEqual(5);
  });
});

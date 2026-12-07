// @covers Workout, vision-core
import { render, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SetupStatus } from '@/vision/core';
import { SetupChecklist } from './SetupChecklist';

const ids = ['one-person', 'landmarks', 'distance', 'orientation', 'lighting'] as const;
function status(failing: Partial<Record<(typeof ids)[number], string>>, holdMs = 0): SetupStatus {
  const items = ids.map((id) => ({ id, ok: !(id in failing), cue: failing[id] ?? null }));
  const allOk = items.every((i) => i.ok);
  return { items, allOk, holdMs, passed: allOk && holdMs >= 1500 };
}

describe('SetupChecklist', () => {
  it('lists the five checks with a text state for each, and the cue for what fails', () => {
    render(<SetupChecklist status={status({ distance: 'Step closer' })} />);
    const list = screen.getByRole('list', { name: 'Setup check' });
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(5);
    expect(rows[2]).toHaveTextContent('Distance');
    expect(rows[2]).toHaveTextContent('Step closer');
    expect(rows[2]).toHaveTextContent(/Fix/);
    expect(rows[0]).toHaveTextContent(/OK/);
  });

  it('shows the hold progress once everything passes', () => {
    render(<SetupChecklist status={status({}, 900)} />);
    expect(screen.getByText(/Hold still/)).toBeInTheDocument();
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '60');
  });

  it('says it is waiting before the first frame', () => {
    render(<SetupChecklist status={null} />);
    expect(screen.getByText(/Looking for you/)).toBeInTheDocument();
  });
});

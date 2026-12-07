// @covers Plan, plans
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import type { Plan } from '@/api/types';
import { ToastProvider } from '@/components/ui';
import PlanPage from './Plan';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: {
    getActivePlan: vi.fn(),
    generatePlan: vi.fn(),
  },
}));

function makePlan(over: Partial<Plan> = {}): Plan {
  const weeks = [1, 2, 3, 4].map((week) => ({
    week,
    sessions: [0, 1].map((index) => ({
      index,
      blocks: [
        { exerciseId: 'squat', sets: 2, targetReps: 8 + week, restSeconds: 60 },
        { exerciseId: 'plank', sets: 2, targetSeconds: 20 + week, restSeconds: 45 },
      ],
    })),
  }));
  return {
    id: 'plan-1',
    source: 'template',
    goal: 'general_fitness',
    createdAt: '2026-12-01T10:00:00.000Z',
    progress: { currentWeek: 2, todaySessionIndex: 1 },
    weeks,
    ...over,
  };
}

const noPlan = () => new ApiError(404, 'NO_ACTIVE_PLAN', 'No active plan');

function renderPlan() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter>
          <PlanPage />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('Plan', () => {
  beforeEach(() => {
    for (const fn of Object.values(api)) vi.mocked(fn).mockReset();
    // jsdom has no modal <dialog>: a minimal stand-in.
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
  });

  it('shows the weeks and source', async () => {
    const u = userEvent.setup();
    vi.mocked(api.getActivePlan).mockResolvedValue(makePlan());
    renderPlan();

    expect(await screen.findByRole('heading', { level: 2, name: /Week 2/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Plan' })).toBeInTheDocument();
    expect(screen.getByText('Template', { exact: true })).toBeInTheDocument();

    // Opens on the current week; the tab says so and is pressed.
    const week2 = screen.getByRole('button', { name: /Week 2.*current/i });
    expect(week2).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByRole('button', { name: /^Week [134]$/ })).toHaveLength(3);
    expect(screen.getByRole('heading', { level: 2, name: /Week 2/ })).toBeInTheDocument();

    // Both sessions with their blocks; today's session is marked in words.
    expect(screen.getByRole('heading', { level: 3, name: /Session 1/ })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 3, name: /Session 2.*Today/ })).toBeInTheDocument();
    const table = screen.getAllByRole('table', { name: /Week 2, session 1/i })[0]!;
    expect(within(table).getByText('Bodyweight squat')).toBeInTheDocument();
    expect(within(table).getByText('2 × 10 reps')).toBeInTheDocument();
    expect(within(table).getByText('2 × 22 s')).toBeInTheDocument();
    expect(within(table).getAllByText('45 s').length).toBeGreaterThan(0);

    // Another week shows its own targets and no Today marker.
    await u.click(screen.getByRole('button', { name: 'Week 3' }));
    expect(screen.getByRole('heading', { level: 2, name: /Week 3/ })).toBeInTheDocument();
    expect(screen.getAllByText('2 × 11 reps').length).toBeGreaterThan(0);
    expect(screen.queryByText('Today', { exact: true })).not.toBeInTheDocument();
  });

  it('labels a model plan as Coach model', async () => {
    vi.mocked(api.getActivePlan).mockResolvedValue(makePlan({ source: 'local' }));
    renderPlan();
    expect(await screen.findByText('Coach model', { exact: true })).toBeInTheDocument();
  });

  it('handles empty and error', async () => {
    vi.mocked(api.getActivePlan).mockRejectedValueOnce(noPlan());
    const first = renderPlan();
    expect(await screen.findByRole('heading', { name: 'No plan yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Today' })).toHaveAttribute('href', '/');
    first.unmount();

    const u = userEvent.setup();
    vi.mocked(api.getActivePlan).mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Boom happened'));
    vi.mocked(api.getActivePlan).mockResolvedValueOnce(makePlan());
    renderPlan();
    expect(await screen.findByRole('alert')).toHaveTextContent('Boom happened');
    await u.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('heading', { level: 2, name: /Week 2/ })).toBeInTheDocument();
  });

  it('confirms before regenerating and replaces the plan', async () => {
    const u = userEvent.setup();
    vi.mocked(api.getActivePlan).mockResolvedValue(makePlan());
    vi.mocked(api.generatePlan).mockResolvedValue(
      makePlan({ id: 'plan-2', source: 'local', progress: { currentWeek: 1, todaySessionIndex: 0 } }),
    );
    renderPlan();
    await u.click(await screen.findByRole('button', { name: 'Regenerate plan' }));
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(/replaces your current plan/i);
    expect(api.generatePlan).not.toHaveBeenCalled();

    // Cancel keeps the plan.
    await u.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.generatePlan).not.toHaveBeenCalled();

    await u.click(screen.getByRole('button', { name: 'Regenerate plan' }));
    // Two clicks in the same tick: only one request.
    const replace = within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace plan' });
    fireEvent.click(replace);
    fireEvent.click(replace);
    await waitFor(() => expect(screen.getByText('Coach model', { exact: true })).toBeInTheDocument());
    expect(api.generatePlan).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: /Week 1.*current/i })).toHaveAttribute('aria-pressed', 'true');
    expect(await screen.findByText('New plan created')).toBeInTheDocument();
  });

  it('makes Regenerate the primary action and has no key warnings for a repeated exercise', async () => {
    const err = vi.spyOn(console, 'error').mockImplementation(() => {});
    const base = makePlan();
    const dup = makePlan({
      weeks: base.weeks.map((w) => ({
        ...w,
        sessions: w.sessions.map((s) => ({ ...s, blocks: [s.blocks[0]!, s.blocks[0]!] })),
      })),
    });
    vi.mocked(api.getActivePlan).mockResolvedValue(dup);
    renderPlan();
    const btn = await screen.findByRole('button', { name: 'Regenerate plan' });
    expect(btn.className).toContain('bg-ds-accent');
    expect(err.mock.calls.flat().join(' ')).not.toMatch(/same key/i);
    err.mockRestore();
  });

  it('uses text-lg for section titles', async () => {
    vi.mocked(api.getActivePlan).mockResolvedValue(makePlan());
    renderPlan();
    const h2 = await screen.findByRole('heading', { level: 2, name: /Week 2/ });
    expect(h2).toHaveClass('text-lg');
  });

  it('keeps the old plan and shows the error when regenerating fails', async () => {
    const u = userEvent.setup();
    vi.mocked(api.getActivePlan).mockResolvedValue(makePlan());
    vi.mocked(api.generatePlan).mockRejectedValue(
      new ApiError(429, 'RATE_LIMITED', 'Too many', [{ retryAfterSeconds: 600 }]),
    );
    renderPlan();
    await u.click(await screen.findByRole('button', { name: 'Regenerate plan' }));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace plan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 10 minutes');
    expect(screen.getByRole('heading', { level: 2, name: /Week 2/ })).toBeInTheDocument();
  });

  it('links to setup when regenerating needs a profile', async () => {
    const u = userEvent.setup();
    vi.mocked(api.getActivePlan).mockResolvedValue(makePlan());
    vi.mocked(api.generatePlan).mockRejectedValue(
      new ApiError(422, 'PROFILE_REQUIRED', 'Save a profile first'),
    );
    renderPlan();
    await u.click(await screen.findByRole('button', { name: 'Regenerate plan' }));
    await u.click(within(await screen.findByRole('dialog')).getByRole('button', { name: 'Replace plan' }));
    expect(await screen.findByRole('link', { name: 'Finish setup' })).toHaveAttribute('href', '/onboarding');
  });
});

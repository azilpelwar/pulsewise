// @covers Today, plans, sessions, profile, auth
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import type { Plan, Profile } from '@/api/types';
import { useLastCoachSource } from '@/hooks/lastCoachSource';
import { GUEST_KEY } from '@/data/guestStore';
import { AuthProvider, useAuth } from '@/hooks/useAuth';
import Today from './Today';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: {
    getProfile: vi.fn(),
    getActivePlan: vi.fn(),
    generatePlan: vi.fn(),
    startSession: vi.fn(),
    listSessions: vi.fn(),
    refresh: vi.fn(),
  },
}));

const profile: Profile = {
  displayName: 'Ana',
  experience: 'beginner',
  goal: 'general_fitness',
  daysPerWeek: 3,
  sessionMinutes: 30,
  heightCm: null,
  weightKg: null,
  settings: {},
  safetyAcceptedAt: '2026-12-01T10:00:00.000Z',
  onboardingComplete: true,
};

function makePlan(over: Partial<Plan> = {}): Plan {
  const weeks = [1, 2, 3, 4].map((week) => ({
    week,
    sessions: [0, 1, 2].map((index) => ({
      index,
      blocks: [
        { exerciseId: 'squat', sets: 2, targetReps: 8 + week, restSeconds: 60 },
        { exerciseId: 'plank', sets: 2, targetSeconds: 20, restSeconds: 60 },
      ],
    })),
  }));
  return {
    id: 'plan-1',
    source: 'template',
    goal: 'general_fitness',
    createdAt: '2026-12-01T10:00:00.000Z',
    progress: { currentWeek: 1, todaySessionIndex: 0 },
    weeks,
    ...over,
  };
}

const noPlan = () => new ApiError(404, 'NO_ACTIVE_PLAN', 'No active plan');

/** Like AuthRoot: screens render once the first refresh has answered. */
function Ready({ children }: { children: ReactNode }) {
  return useAuth().status === 'loading' ? null : children;
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}
function Source() {
  return <p data-testid="source">{useLastCoachSource() ?? 'none'}</p>;
}

function renderToday() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/']}>
        <Source />
        <Routes>
          <Route path="/" element={<Today />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Today', () => {
  beforeEach(() => {
    for (const fn of Object.values(api)) vi.mocked(fn).mockReset();
    vi.mocked(api.getProfile).mockResolvedValue(profile);
  });

  it('creates a plan from the empty state', async () => {
    const u = userEvent.setup();
    vi.mocked(api.getActivePlan).mockRejectedValue(noPlan());
    renderToday();

    expect(screen.getByRole('status', { name: /loading/i })).toBeInTheDocument();
    expect(await screen.findByRole('heading', { name: 'No plan yet' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();

    // rate limited: message with the wait, button usable again
    vi.mocked(api.generatePlan).mockRejectedValueOnce(
      new ApiError(429, 'RATE_LIMITED', 'Too many requests', [{ retryAfterSeconds: 600 }]),
    );
    await u.click(screen.getByRole('button', { name: 'Create my plan' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 10 minutes');
    expect(screen.getByRole('button', { name: 'Create my plan' })).toBeEnabled();

    // profile missing: points at onboarding
    vi.mocked(api.generatePlan).mockRejectedValueOnce(
      new ApiError(422, 'PROFILE_REQUIRED', 'Save your profile first'),
    );
    await u.click(screen.getByRole('button', { name: 'Create my plan' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('Save your profile first'));
    expect(screen.getByRole('link', { name: /onboarding|finish setup/i })).toHaveAttribute(
      'href',
      '/onboarding',
    );

    // success: loading while the coach works, then the session card
    let finish!: (p: Plan) => void;
    vi.mocked(api.generatePlan).mockReturnValueOnce(new Promise<Plan>((r) => (finish = r)));
    await u.click(screen.getByRole('button', { name: 'Create my plan' }));
    const busy = screen.getByRole('button', { name: 'Create my plan' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('status', { name: /creating your plan/i })).toBeInTheDocument();
    finish(makePlan());
    expect(await screen.findByRole('button', { name: 'Start workout' })).toBeInTheDocument();
    expect(screen.getByText('Week 1 · Session 1')).toBeInTheDocument();
    expect(screen.getByTestId('source')).toHaveTextContent('template');
    expect(api.generatePlan).toHaveBeenCalledTimes(3);
  });

  it('shows today and errors', async () => {
    const u = userEvent.setup();
    // load error with retry
    vi.mocked(api.getActivePlan).mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Something went wrong'));
    vi.mocked(api.getActivePlan).mockResolvedValue(
      makePlan({ progress: { currentWeek: 2, todaySessionIndex: 1 } }),
    );
    renderToday();
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    await u.click(screen.getByRole('button', { name: 'Try again' }));

    // today's session: blocks with sets x reps / seconds, badge, note
    expect(await screen.findByText('Week 2 · Session 2')).toBeInTheDocument();
    const blocks = screen.getByRole('list', { name: /exercises/i });
    const items = within(blocks).getAllByRole('listitem');
    expect(items).toHaveLength(2);
    expect(items[0]).toHaveTextContent('Bodyweight squat');
    expect(items[0]).toHaveTextContent('2 × 10 reps');
    expect(items[0]).toHaveTextContent('60 s rest');
    expect(items[1]).toHaveTextContent('Forearm plank');
    expect(items[1]).toHaveTextContent('2 × 20 s');
    expect(screen.getByText('Template')).toBeInTheDocument();
    expect(screen.getByText(/built-in template/i)).toBeInTheDocument();

    // start fails: alert, stays on Today
    vi.mocked(api.startSession).mockRejectedValueOnce(
      new ApiError(422, 'PLAN_NOT_ACTIVE', 'This plan was replaced'),
    );
    await u.click(screen.getByRole('button', { name: 'Start workout' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This plan was replaced');
    expect(screen.queryByTestId('where')).not.toBeInTheDocument();

    // start works: POST with the plan day, then the workout route
    vi.mocked(api.startSession).mockResolvedValueOnce({
      id: 'sess-9',
      planId: 'plan-1',
      week: 2,
      sessionIndex: 1,
      status: 'in_progress',
      blocks: [],
      startedAt: '2026-12-08T10:00:00.000Z',
      completedAt: null,
    });
    await u.click(screen.getByRole('button', { name: 'Start workout' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/workout/sess-9'));
    expect(api.startSession).toHaveBeenLastCalledWith({ planId: 'plan-1', week: 2, sessionIndex: 1 });
  });

  it('gates on safety and handles finished weeks', async () => {
    const u = userEvent.setup();
    // safety not accepted: link to onboarding, no Start
    vi.mocked(api.getProfile).mockResolvedValue({ ...profile, safetyAcceptedAt: null });
    vi.mocked(api.getActivePlan).mockResolvedValue(makePlan());
    const first = renderToday();
    expect(await screen.findByText('Week 1 · Session 1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start workout' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: /finish setup/i })).toHaveAttribute('href', '/onboarding');
    first.unmount();

    // week done (1-3): next week's start date
    vi.mocked(api.getProfile).mockResolvedValue(profile);
    vi.mocked(api.getActivePlan).mockResolvedValue(
      makePlan({
        createdAt: '2026-12-01T12:00:00.000Z',
        progress: { currentWeek: 1, todaySessionIndex: null },
      }),
    );
    const second = renderToday();
    expect(await screen.findByRole('heading', { name: "This week's sessions are done" })).toBeInTheDocument();
    // createdAt + 7 days = 2026-12-08T12:00Z; the zone decides the calendar day, so derive it here.
    const nextStart = new Date(Date.UTC(2026, 11, 8, 12)).toLocaleDateString('en-US', {
      month: 'long',
      day: 'numeric',
    });
    expect(screen.getByText(new RegExp(`starts on .*${nextStart}`))).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start workout' })).not.toBeInTheDocument();
    second.unmount();

    // week 4 done: plan complete, create a new one
    vi.mocked(api.getActivePlan).mockResolvedValue(
      makePlan({ progress: { currentWeek: 4, todaySessionIndex: null } }),
    );
    vi.mocked(api.generatePlan).mockResolvedValue(makePlan({ id: 'plan-2' }));
    renderToday();
    expect(await screen.findByRole('heading', { name: 'Plan complete' })).toBeInTheDocument();
    await u.click(screen.getByRole('button', { name: 'Create a new plan' }));
    expect(await screen.findByRole('button', { name: 'Start workout' })).toBeInTheDocument();
    expect(api.generatePlan).toHaveBeenCalledTimes(1);
  });

  it('refetches the plan when the start fails because the plan is gone', async () => {
    const u = userEvent.setup();
    vi.mocked(api.getActivePlan).mockResolvedValue(makePlan());
    vi.mocked(api.startSession).mockRejectedValueOnce(
      new ApiError(422, 'PLAN_NOT_ACTIVE', 'This plan was replaced'),
    );
    renderToday();
    await u.click(await screen.findByRole('button', { name: 'Start workout' }));
    await screen.findByRole('alert');
    await waitFor(() => expect(api.getActivePlan).toHaveBeenCalledTimes(2));
  });

  it('refetches the plan when the start answers 404', async () => {
    const u = userEvent.setup();
    vi.mocked(api.getActivePlan).mockResolvedValue(makePlan());
    vi.mocked(api.startSession).mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'Not found'));
    renderToday();
    await u.click(await screen.findByRole('button', { name: 'Start workout' }));
    await screen.findByRole('alert');
    await waitFor(() => expect(api.getActivePlan).toHaveBeenCalledTimes(2));
  });

  it('refetches the profile and links to setup when the start needs the safety notice', async () => {
    const u = userEvent.setup();
    vi.mocked(api.getActivePlan).mockResolvedValue(makePlan());
    vi.mocked(api.startSession).mockRejectedValueOnce(
      new ApiError(422, 'SAFETY_NOT_ACCEPTED', 'Accept the safety notice first'),
    );
    renderToday();
    await u.click(await screen.findByRole('button', { name: 'Start workout' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Accept the safety notice first');
    expect(screen.getByRole('link', { name: /finish setup/i })).toHaveAttribute('href', '/onboarding');
    await waitFor(() => expect(api.getProfile).toHaveBeenCalledTimes(2));
  });

  it('starts only once on a double click', async () => {
    const u = userEvent.setup();
    vi.mocked(api.getActivePlan).mockResolvedValue(makePlan());
    vi.mocked(api.startSession).mockReturnValue(new Promise(() => {}));
    renderToday();
    await u.dblClick(await screen.findByRole('button', { name: 'Start workout' }));
    expect(api.startSession).toHaveBeenCalledTimes(1);
    const busy = screen.getByRole('button', { name: 'Start workout' });
    expect(busy).toBeDisabled();
    expect(busy).toHaveAttribute('aria-busy', 'true');
  });

  it('creates only one plan on a double click', async () => {
    const u = userEvent.setup();
    vi.mocked(api.getActivePlan).mockRejectedValue(noPlan());
    vi.mocked(api.generatePlan).mockReturnValue(new Promise(() => {}));
    renderToday();
    await u.dblClick(await screen.findByRole('button', { name: 'Create my plan' }));
    expect(api.generatePlan).toHaveBeenCalledTimes(1);
  });

  it('shows the starter session to a guest', async () => {
    localStorage.clear();
    vi.mocked(api.refresh).mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'Sign in'));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/']}>
          <AuthProvider>
            <Routes>
              <Route
                path="/"
                element={
                  <Ready>
                    <Today />
                  </Ready>
                }
              />
              <Route path="*" element={<Where />} />
            </Routes>
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    // The exercise picker opens on the starter session's first block, with its defaults editable.
    expect(await screen.findByRole('heading', { name: 'Pick an exercise' })).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: 'Bodyweight squat' })).toBeChecked();
    expect(screen.getByLabelText('Sets')).toHaveValue(3);
    expect(screen.getByLabelText('Reps per set')).toHaveValue(8);
    expect(screen.getByRole('button', { name: 'Start workout' })).toBeInTheDocument();
    // No plan or resume card, and no API call for a guest.
    expect(screen.queryByText(/plan/i, { selector: 'h2' })).not.toBeInTheDocument();
    expect(screen.queryByText(/resume/i)).not.toBeInTheDocument();
    expect(api.getActivePlan).not.toHaveBeenCalled();
    expect(api.getProfile).not.toHaveBeenCalled();

    // The plank switches the target to seconds; out-of-range values are caught before anything starts.
    const u = userEvent.setup();
    await u.click(screen.getByRole('radio', { name: 'Forearm plank' }));
    expect(screen.getByLabelText('Hold time in seconds')).toHaveValue(20);
    await u.clear(screen.getByLabelText('Sets'));
    await u.type(screen.getByLabelText('Sets'), '9');
    await u.click(screen.getByRole('button', { name: 'Start workout' }));
    expect(await screen.findByText('Sets must be between 1 and 5')).toBeInTheDocument();

    // Start: the safety notice first (not accepted yet), with the workout to open after it.
    await u.clear(screen.getByLabelText('Sets'));
    await u.type(screen.getByLabelText('Sets'), '2');
    await u.click(screen.getByRole('button', { name: 'Start workout' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/onboarding'));
    const stored = JSON.parse(localStorage.getItem(GUEST_KEY)!) as {
      sessions: { blocks: { exerciseId: string; sets: number; targetSeconds?: number }[] }[];
    };
    expect(stored.sessions.at(-1)!.blocks).toEqual([
      expect.objectContaining({ exerciseId: 'plank', sets: 2, targetSeconds: 20 }),
    ]);
  });
});

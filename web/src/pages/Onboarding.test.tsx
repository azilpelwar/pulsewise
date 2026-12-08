// @covers Onboarding, profile, safety, coach
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import type { CoachStatus, Profile } from '@/api/types';
import Onboarding from './Onboarding';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: {
    getProfile: vi.fn(),
    saveProfile: vi.fn(),
    acceptSafety: vi.fn(),
    coachStatus: vi.fn(),
  },
}));

const fresh: Profile = {
  displayName: null,
  experience: null,
  goal: null,
  daysPerWeek: null,
  sessionMinutes: null,
  heightCm: null,
  weightKg: null,
  settings: {},
  safetyAcceptedAt: null,
  onboardingComplete: false,
};
const accepted: Profile = { ...fresh, safetyAcceptedAt: '2026-12-07T10:00:00.000Z' };
const complete: Profile = {
  ...accepted,
  displayName: 'Ana',
  experience: 'beginner',
  goal: 'general_fitness',
  daysPerWeek: 3,
  sessionMinutes: 30,
  onboardingComplete: true,
};
const local: CoachStatus = { runsOn: 'rules', label: 'Built-in rules', sendsDataToProvider: false };
const hosted: CoachStatus = {
  runsOn: 'hosted',
  label: 'Hosted model (Acme)',
  sendsDataToProvider: true,
};

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderPage(profile: Profile, status: CoachStatus = local) {
  vi.mocked(api.getProfile).mockResolvedValue(profile);
  vi.mocked(api.coachStatus).mockResolvedValue(status);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/onboarding']}>
        <Routes>
          <Route path="/onboarding" element={<Onboarding />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const stepHeading = (name: RegExp | string) => screen.findByRole('heading', { level: 2, name });
const group = (name: RegExp) => screen.getByRole('group', { name });

async function acceptNotice(u: ReturnType<typeof userEvent.setup>) {
  await stepHeading(/safety notice/i);
  await u.click(screen.getByRole('checkbox', { name: 'I understand and accept' }));
  await u.click(screen.getByRole('button', { name: 'Continue' }));
  await stepHeading(/readiness/i);
}

async function answerAllNo(u: ReturnType<typeof userEvent.setup>) {
  for (const g of screen.getAllByRole('group')) {
    await u.click(within(g).getByRole('radio', { name: 'No' }));
  }
}

describe('Onboarding', () => {
  beforeEach(() => {
    for (const fn of Object.values(api)) vi.mocked(fn).mockReset();
  });

  it('gates the safety notice', async () => {
    const u = userEvent.setup();
    const first = renderPage(fresh);
    // loading: a skeleton, then step 1 with progress and focus on its heading
    expect(screen.getByRole('status', { name: /loading/i })).toBeInTheDocument();
    const heading = await stepHeading(/safety notice/i);
    expect(screen.getByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.getByText('Step 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('meter', { name: /progress/i })).toHaveAttribute('aria-valuenow', '1');
    await waitFor(() => expect(heading).toHaveFocus());
    expect(screen.getByText(/not medical advice/i)).toBeInTheDocument();
    expect(screen.queryByText(/is sent to/i)).not.toBeInTheDocument();

    const next = screen.getByRole('button', { name: 'Continue' });
    expect(next).toBeDisabled();
    const box = screen.getByRole('checkbox', { name: 'I understand and accept' });
    await u.click(box);
    expect(next).toBeEnabled();
    await u.click(box);
    expect(next).toBeDisabled();
    first.unmount();

    // hosted coach: the data-sharing line names the provider
    renderPage(fresh, hosted);
    await stepHeading(/safety notice/i);
    expect(
      await screen.findByText(
        'Your numeric set data (reps, effort, pain answer) is sent to Hosted model (Acme) to plan your next set.',
      ),
    ).toBeInTheDocument();
    await u.click(screen.getByRole('checkbox', { name: 'I understand and accept' }));
    await u.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await stepHeading(/readiness/i)).toHaveFocus();
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument();
    // back returns to step 1
    await u.click(screen.getByRole('button', { name: 'Back' }));
    expect(await stepHeading(/safety notice/i)).toBeInTheDocument();
  });

  it('blocks the notice with a retry when the coach status cannot be read', async () => {
    const u = userEvent.setup();
    vi.mocked(api.getProfile).mockResolvedValue(fresh);
    vi.mocked(api.coachStatus).mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Something went wrong'));
    vi.mocked(api.coachStatus).mockResolvedValue(local);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/onboarding']}>
          <Onboarding />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await u.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    await u.click(screen.getByRole('checkbox', { name: 'I understand and accept' }));
    expect(screen.getByRole('button', { name: 'Continue' })).toBeEnabled();
  });

  it('requires clearance acknowledgment on any yes', async () => {
    const u = userEvent.setup();
    renderPage(fresh);
    await acceptNotice(u);
    expect(screen.getAllByRole('group')).toHaveLength(7);
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument();
    expect(screen.queryByText('Get clearance from a doctor first')).not.toBeInTheDocument();

    // unanswered questions are named and focus goes to the first
    await u.click(screen.getByRole('button', { name: 'Continue' }));
    // one summary alert; the per-group texts are plain, linked by aria-describedby
    expect(screen.getAllByRole('alert')).toHaveLength(1);
    expect(screen.getByRole('alert')).toHaveTextContent('Answer all 7 questions');
    expect(screen.getAllByText('Answer yes or no')).toHaveLength(7);
    for (const el of screen.getAllByText('Answer yes or no')) expect(el).not.toHaveAttribute('role');
    expect(group(/heart condition/i)).toHaveAccessibleDescription('Answer yes or no');
    expect(within(group(/heart condition/i)).getAllByRole('radio')[0]).toHaveFocus();
    expect(api.acceptSafety).not.toHaveBeenCalled();

    await answerAllNo(u);
    await u.click(within(group(/dizzy/i)).getByRole('radio', { name: 'Yes' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Get clearance from a doctor first');
    const ack = screen.getByRole('checkbox', { name: 'I have clearance or accept the risk' });

    // not acknowledged: nothing is sent
    await u.click(screen.getByRole('button', { name: 'Continue' }));
    expect(
      screen.getByText('Confirm that you have clearance or accept the risk to continue'),
    ).toBeInTheDocument();
    expect(ack).toHaveFocus();
    expect(api.acceptSafety).not.toHaveBeenCalled();

    // acknowledged: the answers and the acknowledgment are sent; step 3 follows
    vi.mocked(api.acceptSafety).mockResolvedValue({
      safetyAcceptedAt: '2026-12-07T10:00:00.000Z',
      anyYes: true,
      clearanceAcknowledged: true,
    });
    await u.click(ack);
    await u.click(screen.getByRole('button', { name: 'Continue' }));
    expect(api.acceptSafety).toHaveBeenCalledWith({
      accepted: true,
      answers: {
        heartCondition: false,
        chestPain: false,
        dizziness: true,
        boneJointProblem: false,
        bloodPressureMedication: false,
        otherReason: false,
        pregnant: false,
      },
      clearanceAcknowledged: true,
    });
    expect(await stepHeading(/your profile/i)).toHaveFocus();
    expect(screen.getByText('Step 3 of 3')).toBeInTheDocument();
  });

  it('sends no acknowledgment when every answer is no, and shows API errors with a retry', async () => {
    const u = userEvent.setup();
    renderPage(fresh);
    await acceptNotice(u);
    await answerAllNo(u);
    expect(screen.queryByRole('checkbox', { name: /clearance/i })).not.toBeInTheDocument();
    vi.mocked(api.acceptSafety).mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Something went wrong'));
    await u.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    vi.mocked(api.acceptSafety).mockResolvedValueOnce({
      safetyAcceptedAt: '2026-12-07T10:00:00.000Z',
      anyYes: false,
      clearanceAcknowledged: false,
    });
    await u.click(screen.getByRole('button', { name: 'Continue' }));
    expect(await stepHeading(/your profile/i)).toBeInTheDocument();
    expect(vi.mocked(api.acceptSafety).mock.calls[1]![0]).toMatchObject({
      accepted: true,
      clearanceAcknowledged: false,
    });
  });

  it('validates profile limits', async () => {
    const u = userEvent.setup();
    // safety already accepted: onboarding resumes at step 3
    renderPage(accepted);
    expect(await stepHeading(/your profile/i)).toBeInTheDocument();
    expect(screen.getByText('Step 3 of 3')).toBeInTheDocument();

    const name = screen.getByLabelText('Display name');
    const days = screen.getByLabelText('Days per week');
    const minutes = screen.getByLabelText('Session length in minutes');
    const height = screen.getByLabelText('Height in cm (optional)');
    const weight = screen.getByLabelText('Weight in kg (optional)');
    await u.type(name, ' ');
    await u.clear(days);
    await u.type(days, '9');
    await u.clear(minutes);
    await u.type(minutes, '10');
    await u.type(height, '100');
    await u.type(weight, '300');
    await u.click(screen.getByRole('button', { name: 'Finish' }));

    expect(screen.getByText('Enter a display name')).toBeInTheDocument();
    expect(screen.getByText('Days per week must be between 2 and 5')).toBeInTheDocument();
    expect(screen.getByText('Session length must be between 15 and 60 minutes')).toBeInTheDocument();
    expect(screen.getByText('Height must be between 120 and 220 cm')).toBeInTheDocument();
    expect(screen.getByText('Weight must be between 35 and 250 kg')).toBeInTheDocument();
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveFocus();
    expect(api.saveProfile).not.toHaveBeenCalled();

    await u.clear(name);
    await u.type(name, 'x'.repeat(51));
    await u.click(screen.getByRole('button', { name: 'Finish' }));
    expect(screen.getByText('Display name must be 50 characters or fewer')).toBeInTheDocument();

    // valid values (height and weight may be left empty) are saved, then Today
    vi.mocked(api.saveProfile).mockResolvedValue(complete);
    await u.clear(name);
    await u.type(name, '  Ana ');
    await u.clear(days);
    await u.type(days, '4');
    await u.clear(minutes);
    await u.type(minutes, '45');
    await u.clear(height);
    await u.clear(weight);
    await u.click(screen.getByRole('button', { name: 'Finish' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/'));
    expect(api.saveProfile).toHaveBeenCalledWith({
      displayName: 'Ana',
      experience: 'beginner',
      goal: 'general_fitness',
      daysPerWeek: 4,
      sessionMinutes: 45,
      heightCm: null,
      weightKg: null,
    });
  });

  it('shows step 1 unticked when going back from a resumed step 3', async () => {
    const u = userEvent.setup();
    renderPage(accepted);
    await stepHeading(/your profile/i);
    await u.click(screen.getByRole('button', { name: 'Back' }));
    await stepHeading(/readiness/i);
    await u.click(screen.getByRole('button', { name: 'Back' }));
    await stepHeading(/safety notice/i);
    expect(screen.getByRole('checkbox', { name: 'I understand and accept' })).not.toBeChecked();
    expect(screen.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  it('shows server validation errors next to their fields', async () => {
    const u = userEvent.setup();
    renderPage(accepted);
    await u.type(await screen.findByLabelText('Display name'), 'Ana');
    vi.mocked(api.saveProfile).mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_ERROR', 'Invalid request', [
        { path: '/displayName', message: 'Name is not allowed' },
      ]),
    );
    await u.click(screen.getByRole('button', { name: 'Finish' }));
    expect(await screen.findByText('Name is not allowed')).toBeInTheDocument();
    expect(screen.getByLabelText('Display name')).toHaveFocus();
  });

  it('sends users who already finished to Today', async () => {
    renderPage(complete);
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/'));
    expect(screen.getByTestId('where').textContent).toBe('/');
  });

  it('shows an error with retry when the profile cannot be loaded', async () => {
    const u = userEvent.setup();
    vi.mocked(api.getProfile).mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Something went wrong'));
    vi.mocked(api.getProfile).mockResolvedValue(fresh);
    vi.mocked(api.coachStatus).mockResolvedValue(local);
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/onboarding']}>
          <Onboarding />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    await u.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await stepHeading(/safety notice/i)).toBeInTheDocument();
  });
});

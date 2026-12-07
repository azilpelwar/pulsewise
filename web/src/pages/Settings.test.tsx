// @covers Settings, profile, coach, exercises, auth
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import type { CoachStatus, Profile } from '@/api/types';
import { AuthProvider, SESSION_KEY } from '@/hooks/useAuth';
import { setLastCoachSource } from '@/hooks/lastCoachSource';
import Settings from './Settings';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: {
    config: vi.fn(),
    login: vi.fn(),
    register: vi.fn(),
    refresh: vi.fn(),
    getProfile: vi.fn(),
    saveProfile: vi.fn(),
    deleteAccount: vi.fn(),
    coachStatus: vi.fn(),
    getExercises: vi.fn(),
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
  settings: { voice: { muted: false, volume: 0.8, voiceName: null, speakReps: true } },
  safetyAcceptedAt: '2026-12-07T10:00:00.000Z',
  onboardingComplete: true,
};
const rules: CoachStatus = { runsOn: 'rules', label: 'Built-in rules', sendsDataToProvider: false };
const exercises = {
  items: [
    {
      id: 'squat',
      name: 'Bodyweight squat',
      rules: [
        {
          id: 'forward_lean',
          name: 'Excessive forward lean',
          metric: 'torso_from_vertical',
          op: '>',
          threshold: 50,
          phase: 'bottom',
          minDurationMs: 0,
          severity: 'warn',
          cue: 'Chest up',
        },
      ],
    },
  ],
} as unknown as Awaited<ReturnType<typeof api.getExercises>>;

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderSettings() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/settings']}>
        <AuthProvider>
          <Routes>
            <Route path="/settings" element={<Settings />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  sessionStorage.clear();
  sessionStorage.setItem(
    SESSION_KEY,
    JSON.stringify({ token: 't', signedInAt: Date.now(), refreshedAt: Date.now() }),
  );
  for (const fn of Object.values(api)) vi.mocked(fn).mockReset();
  vi.mocked(api.getProfile).mockResolvedValue(profile);
  vi.mocked(api.coachStatus).mockResolvedValue(rules);
  vi.mocked(api.getExercises).mockResolvedValue(exercises);
  setLastCoachSource(null);
  // jsdom has no modal <dialog>: a minimal stand-in.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

describe('Settings', () => {
  it('saves profile and settings', async () => {
    vi.mocked(api.saveProfile).mockResolvedValue(profile);
    renderSettings();
    const u = userEvent.setup();
    const name = await screen.findByLabelText('Display name');
    expect(name).toHaveValue('Ana');

    // invalid values show field errors and nothing is sent
    await u.clear(name);
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter your name')).toBeInTheDocument();
    expect(api.saveProfile).not.toHaveBeenCalled();

    await u.type(name, 'Ana B');
    await u.click(screen.getByRole('switch', { name: 'Mute coach voice' }));
    await u.selectOptions(screen.getByLabelText('Push-up variant'), 'knees');
    await u.click(screen.getByRole('switch', { name: 'Mirror front camera' }));
    await u.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.saveProfile).toHaveBeenCalledTimes(1));
    const sent = vi.mocked(api.saveProfile).mock.calls[0]![0];
    expect(sent).toMatchObject({
      displayName: 'Ana B',
      experience: 'beginner',
      goal: 'general_fitness',
      daysPerWeek: 3,
      sessionMinutes: 30,
      heightCm: null,
      weightKg: null,
    });
    expect(sent.settings?.voice).toMatchObject({ muted: true, speakReps: true });
    expect(sent.settings?.exercise).toEqual({ pushupVariant: 'knees' });
    expect(sent.settings?.camera).toEqual({ mirror: false });
    expect(screen.getByText('Settings saved')).toBeInTheDocument();
  });

  it('disables the header Save button and shows it busy while saving', async () => {
    let finish!: (p: Profile) => void;
    vi.mocked(api.saveProfile).mockReturnValue(new Promise<Profile>((r) => (finish = r)));
    renderSettings();
    const u = userEvent.setup();
    const save = await screen.findByRole('button', { name: 'Save' });
    expect(save).toBeEnabled();
    await u.click(save);
    await waitFor(() => expect(save).toBeDisabled());
    expect(save).toHaveAttribute('aria-busy', 'true');
    await u.click(save);
    expect(api.saveProfile).toHaveBeenCalledTimes(1);
    finish(profile);
    await waitFor(() => expect(save).toBeEnabled());
    expect(save).not.toHaveAttribute('aria-busy');
  });

  it('shows API field errors on save', async () => {
    vi.mocked(api.saveProfile).mockRejectedValue(
      new ApiError(400, 'VALIDATION_ERROR', 'Invalid', [
        { path: '/heightCm', message: 'Must be between 120 and 220' },
      ]),
    );
    renderSettings();
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Height (cm)'), '150');
    await u.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Must be between 120 and 220')).toBeInTheDocument();
  });

  it('handles loading and error', async () => {
    vi.mocked(api.getProfile).mockReturnValueOnce(new Promise(() => undefined));
    const first = renderSettings();
    expect(screen.getByRole('status', { name: /loading settings/i })).toBeInTheDocument();
    first.unmount();

    vi.mocked(api.getProfile).mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Boom'));
    renderSettings();
    expect(await screen.findByRole('alert')).toHaveTextContent('Boom');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByLabelText('Display name')).toBeInTheDocument();
  });

  it('shows where the coach runs', async () => {
    const cases: [CoachStatus, string][] = [
      [rules, 'Built-in rules'],
      [{ runsOn: 'local', label: 'Local model', sendsDataToProvider: false }, 'Local model'],
      [
        { runsOn: 'hosted', label: 'Hosted model (Acme AI)', sendsDataToProvider: true },
        'Hosted model (Acme AI)',
      ],
    ];
    for (const [status, text] of cases) {
      vi.mocked(api.coachStatus).mockResolvedValue(status);
      const view = renderSettings();
      const section = (await screen.findByRole('heading', { name: 'Where the coach runs' })).closest(
        'section',
      )!;
      expect(await within(section).findByText(text)).toBeInTheDocument();
      const note = within(section).queryByText(/sent to/i);
      if (status.sendsDataToProvider) expect(note).toHaveTextContent('Acme AI');
      else expect(note).not.toBeInTheDocument();
      view.unmount();
    }
  });

  it('shows the speech recognition notice', async () => {
    renderSettings();
    expect(await screen.findByRole('switch', { name: 'Voice commands' })).toBeInTheDocument();
    expect(
      screen.getByText(
        "In some browsers speech recognition audio is processed by the browser vendor's servers.",
      ),
    ).toBeVisible();
  });

  it('shows the developer panel', async () => {
    setLastCoachSource('local');
    renderSettings();
    const section = (await screen.findByRole('heading', { name: 'Developer' })).closest('section')!;
    expect(within(section).getByLabelText('Model variant')).toHaveValue('lite');
    expect(within(section).getByRole('switch', { name: 'Show overlay' })).toBeInTheDocument();
    const table = await within(section).findByRole('table', { name: /thresholds/i });
    expect(within(table).getByText('Bodyweight squat')).toBeInTheDocument();
    expect(within(table).getByText('Excessive forward lean')).toBeInTheDocument();
    expect(within(table).getByText('> 50')).toBeInTheDocument();
    expect(within(section).getByText('Last coach source')).toBeInTheDocument();
    expect(within(section).getByText('local')).toBeInTheDocument();
    expect(within(section).getByText(/frames per second/i)).toBeInTheDocument();
  });

  it('keeps the delete dialog open on Esc while the request runs', async () => {
    vi.mocked(api.deleteAccount).mockReturnValue(new Promise(() => undefined));
    renderSettings();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete account' });
    await u.type(within(dialog).getByLabelText('Password'), 'Passw0rd!');
    await u.click(within(dialog).getByRole('button', { name: 'Delete my account' }));
    await waitFor(() => expect(api.deleteAccount).toHaveBeenCalled());

    const esc = new Event('cancel', { cancelable: true });
    fireEvent(dialog, esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(dialog).toHaveAttribute('open');
    expect(within(dialog).getByLabelText('Password')).toHaveValue('Passw0rd!');
  });

  it('deletes the account', async () => {
    vi.mocked(api.deleteAccount).mockRejectedValueOnce(
      new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid password'),
    );
    renderSettings();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Delete account' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete account' });
    const confirm = within(dialog).getByRole('button', { name: 'Delete my account' });
    await u.click(confirm);
    expect(await within(dialog).findByText('Enter your password')).toBeInTheDocument();
    expect(api.deleteAccount).not.toHaveBeenCalled();

    // wrong password: field error, session kept
    await u.type(within(dialog).getByLabelText('Password'), 'wrongpass1');
    await u.click(confirm);
    expect(await within(dialog).findByText('Password is incorrect')).toBeInTheDocument();
    expect(sessionStorage.getItem(SESSION_KEY)).not.toBeNull();
    expect(screen.queryByTestId('where')).not.toBeInTheDocument();

    // rate limited
    vi.mocked(api.deleteAccount).mockRejectedValueOnce(
      new ApiError(429, 'RATE_LIMITED', 'Slow down', [{ retryAfterSeconds: 600 }]),
    );
    await u.click(confirm);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(
      'Too many attempts. Try again in 10 minutes',
    );

    // success: logged out, sent to /login
    vi.mocked(api.deleteAccount).mockResolvedValueOnce(undefined);
    await u.clear(within(dialog).getByLabelText('Password'));
    await u.type(within(dialog).getByLabelText('Password'), 'Passw0rd!');
    await u.click(confirm);
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/login'));
    expect(api.deleteAccount).toHaveBeenLastCalledWith({ password: 'Passw0rd!' });
    expect(sessionStorage.getItem(SESSION_KEY)).toBeNull();
  });
});

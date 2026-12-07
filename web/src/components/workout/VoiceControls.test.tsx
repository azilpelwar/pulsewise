// @covers Workout, profile
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { Profile } from '@/api/types';
import { useWorkoutSettings } from '@/hooks/useWorkoutSettings';
import { VoiceControls } from './VoiceControls';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { getProfile: vi.fn(), saveProfile: vi.fn() },
}));

const profile: Profile = {
  displayName: 'Sam',
  experience: 'beginner',
  goal: 'general_fitness',
  daysPerWeek: 3,
  sessionMinutes: 30,
  heightCm: null,
  weightKg: null,
  settings: {
    voice: { muted: false, volume: 0.8, voiceName: null, speakReps: true },
    camera: { mirror: false },
  },
  safetyAcceptedAt: '2026-12-01T00:00:00.000Z',
  onboardingComplete: true,
};

function Host({ cue }: { cue: string | null }) {
  const { settings, update, ready } = useWorkoutSettings();
  if (!ready) return <p>loading</p>;
  return (
    <VoiceControls
      settings={settings.voice}
      voices={['Alex', 'Samantha']}
      cue={cue}
      supported
      onChange={(patch) => update({ voice: patch })}
    />
  );
}
function renderHost(cue: string | null = null) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const ui = (c: string | null) => (
    <QueryClientProvider client={qc}>
      <Host cue={c} />
    </QueryClientProvider>
  );
  const view = render(ui(cue));
  return { ...view, setCue: (c: string | null) => view.rerender(ui(c)) };
}

beforeEach(() => {
  vi.mocked(api.getProfile).mockResolvedValue(profile);
  vi.mocked(api.saveProfile).mockImplementation(async (body) => ({ ...profile, ...body }) as Profile);
});
afterEach(() => vi.clearAllMocks());

describe('VoiceControls', () => {
  it('persists voice settings and mirrors cues as text', async () => {
    const { setCue } = renderHost();
    const mute = await screen.findByRole('switch', { name: 'Mute voice' });
    expect(mute).toHaveAttribute('aria-checked', 'false');
    expect(screen.getByRole('slider', { name: 'Volume' })).toHaveValue('0.8');

    await userEvent.click(mute);
    fireEvent.change(screen.getByRole('slider', { name: 'Volume' }), { target: { value: '0.5' } });
    await userEvent.selectOptions(screen.getByRole('combobox', { name: 'Voice' }), 'Samantha');
    await userEvent.click(screen.getByRole('switch', { name: 'Speak rep numbers' }));
    expect(screen.getByRole('switch', { name: 'Mute voice' })).toHaveAttribute('aria-checked', 'true');

    // One PUT carries the whole profile with the changed voice settings, and keeps the other settings.
    await waitFor(() => expect(api.saveProfile).toHaveBeenCalled(), { timeout: 3000 });
    await waitFor(
      () => {
        const last = vi.mocked(api.saveProfile).mock.calls.at(-1)![0];
        expect(last.settings?.voice).toEqual({
          muted: true,
          volume: 0.5,
          voiceName: 'Samantha',
          speakReps: false,
        });
      },
      { timeout: 3000 },
    );
    const body = vi.mocked(api.saveProfile).mock.calls.at(-1)![0];
    expect(body.displayName).toBe('Sam');
    expect(body.settings?.camera).toEqual({ mirror: false });

    // Every spoken cue also appears as text in a polite live region (muted or not).
    setCue('Chest up');
    const region = screen.getByRole('status', { name: 'Coach cue' });
    expect(region).toHaveAttribute('aria-live', 'polite');
    expect(region).toHaveTextContent('Chest up');
  });

  it('explains when the browser has no speech and keeps the cue text', () => {
    render(
      <VoiceControls
        settings={{ muted: false, volume: 1, voiceName: null, speakReps: true }}
        voices={[]}
        cue="Knees out"
        supported={false}
        onChange={vi.fn()}
      />,
    );
    expect(screen.getByText(/does not speak/i)).toBeInTheDocument();
    expect(screen.getByRole('status', { name: 'Coach cue' })).toHaveTextContent('Knees out');
  });
});

// @covers Workout, profile
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '@/api/client';
import type { Profile } from '@/api/types';
import { useWorkoutSettings } from '@/hooks/useWorkoutSettings';
import { parseSetCommand } from '@/vision/voice';
import { SetCommands } from './SetCommands';
import { VoiceInput, VoiceNote, acknowledgeVoiceNote, voiceNoteAcknowledged } from './VoiceInput';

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
  settings: {},
  safetyAcceptedAt: '2026-12-01T00:00:00.000Z',
  onboardingComplete: true,
};

/** The Workout screen's pieces: the switch from the profile settings, and the note beside "Start workout". */
function Host() {
  const { settings, update, ready } = useWorkoutSettings();
  const [seen, setSeen] = useState(voiceNoteAcknowledged);
  if (!ready) return <p>Loading</p>;
  return (
    <>
      {settings.voiceInput && !seen && <VoiceNote />}
      <button
        onClick={() => {
          acknowledgeVoiceNote();
          setSeen(voiceNoteAcknowledged());
        }}
      >
        Start workout
      </button>
      <VoiceInput
        enabled={settings.voiceInput}
        onEnabledChange={(on) => update({ voiceInput: on })}
        supported
      />
    </>
  );
}
function renderHost() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <Host />
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  localStorage.clear();
  vi.mocked(api.getProfile).mockResolvedValue(profile);
  vi.mocked(api.saveProfile).mockResolvedValue(profile);
});
afterEach(() => vi.clearAllMocks());

describe('VoiceInput', () => {
  it('is on by default and shows the vendor note before the first start', async () => {
    const first = renderHost();
    const toggle = await screen.findByRole('switch', { name: 'Voice input' });
    // A new profile (no saved setting): on (CR-1.14).
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    const note = screen.getByRole('note', { name: 'Voice input' });
    expect(note).toHaveTextContent(/processed by the browser vendor.s servers/i);
    expect(note).toHaveTextContent(/camera and the microphone/i);

    // Starting with the note on screen acknowledges it; it is not shown again, also after a reload.
    await userEvent.click(screen.getByRole('button', { name: 'Start workout' }));
    expect(screen.queryByRole('note', { name: 'Voice input' })).not.toBeInTheDocument();
    first.unmount();
    renderHost();
    await screen.findByRole('switch', { name: 'Voice input' });
    expect(screen.queryByRole('note', { name: 'Voice input' })).not.toBeInTheDocument();

    // It can be turned off on the Workout screen: the profile is saved with voice input off.
    await userEvent.click(screen.getByRole('switch', { name: 'Voice input' }));
    expect(screen.getByRole('switch', { name: 'Voice input' })).toHaveAttribute('aria-checked', 'false');
    await waitFor(() =>
      expect(api.saveProfile).toHaveBeenCalledWith(
        expect.objectContaining({ settings: expect.objectContaining({ voiceInput: { enabled: false } }) }),
      ),
    );
  });

  it('keeps a saved "off" setting', async () => {
    vi.mocked(api.getProfile).mockResolvedValue({ ...profile, settings: { voiceInput: { enabled: false } } });
    renderHost();
    const toggle = await screen.findByRole('switch', { name: 'Voice input' });
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByRole('note', { name: 'Voice input' })).not.toBeInTheDocument();
  });

  it('says why the coach cannot listen, and when the browser has no recognition', () => {
    const { rerender } = render(
      <VoiceInput enabled onEnabledChange={vi.fn()} supported message="The microphone is blocked." />,
    );
    expect(screen.getByRole('status')).toHaveTextContent('The microphone is blocked.');
    rerender(<VoiceInput enabled onEnabledChange={vi.fn()} supported={false} />);
    expect(screen.getByText(/This browser cannot listen.*answer with the buttons/i)).toBeInTheDocument();
  });

  it('maps the spoken set commands to the same actions as the buttons', async () => {
    const onCommand = vi.fn();
    render(<SetCommands status="running" onCommand={onCommand} />);
    const pairs: [string, string][] = [
      ['pause', 'Pause'],
      ['end set', 'End set'],
      ['too easy', 'Too easy'],
      ['too hard', 'Too hard'],
      ['pain', 'Pain'],
    ];
    for (const [said, button] of pairs) {
      onCommand.mockClear();
      await userEvent.click(screen.getByRole('button', { name: button }));
      expect(onCommand).toHaveBeenCalledWith(parseSetCommand(said));
    }
    // CR-1.11: "stop" and "done" end the set like End set.
    expect(parseSetCommand('stop')).toBe('end-set');
    expect(parseSetCommand("okay I'm done")).toBe('end-set');
    expect(parseSetCommand('seven')).toBeNull();
  });

  it('disables the buttons that do not fit the state', () => {
    const { rerender } = render(<SetCommands status="inactive" onCommand={vi.fn()} />);
    for (const name of ['Pause', 'Resume', 'End set', 'Too easy', 'Too hard', 'Pain'])
      expect(screen.getByRole('button', { name })).toBeDisabled();
    rerender(<SetCommands status="paused" onCommand={vi.fn()} />);
    expect(screen.getByRole('button', { name: 'Resume' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Pause' })).toBeDisabled();
  });
});

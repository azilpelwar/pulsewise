// @covers Workout
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { RecognitionCtor, VoiceCommand } from '@/vision/voice';
import { SetCommands } from './SetCommands';
import { VoiceInput } from './VoiceInput';

class FakeRecognition {
  static last: FakeRecognition | null = null;
  static started = 0;
  continuous = false;
  interimResults = false;
  lang = '';
  onresult: ((e: unknown) => void) | null = null;
  onerror: ((e: { error: string }) => void) | null = null;
  onend: (() => void) | null = null;
  start = vi.fn(() => void FakeRecognition.started++);
  stop = vi.fn();
  abort = vi.fn();
  constructor() {
    FakeRecognition.last = this;
  }
  say(text: string) {
    this.onresult?.({ resultIndex: 0, results: [[{ transcript: text }]] });
  }
}
const ctor = FakeRecognition as unknown as RecognitionCtor;

function Host({ onCommand, initial = false }: { onCommand: (c: VoiceCommand) => void; initial?: boolean }) {
  const [enabled, setEnabled] = useState(initial);
  return (
    <>
      <VoiceInput enabled={enabled} onEnabledChange={setEnabled} onCommand={onCommand} ctor={ctor} />
      <SetCommands status="running" onCommand={onCommand} />
    </>
  );
}

describe('VoiceInput', () => {
  it('maps voice commands to buttons', async () => {
    FakeRecognition.last = null;
    FakeRecognition.started = 0;
    const onCommand = vi.fn();
    render(<Host onCommand={onCommand} />);

    // Off by default: nothing listens, nothing asked of the microphone.
    expect(screen.getByRole('switch', { name: 'Voice input' })).toHaveAttribute('aria-checked', 'false');
    expect(FakeRecognition.started).toBe(0);
    // The vendor-processing note is shown next to the switch.
    expect(screen.getByText(/processed by the browser vendor.s servers/i)).toBeInTheDocument();

    // The microphone is requested on the toggle.
    await userEvent.click(screen.getByRole('switch', { name: 'Voice input' }));
    expect(FakeRecognition.started).toBe(1);
    expect(screen.getByRole('switch', { name: 'Voice input' })).toHaveAttribute('aria-checked', 'true');

    const pairs: [string, string, VoiceCommand][] = [
      ['pause', 'Pause', 'pause'],
      ['end set', 'End set', 'end-set'],
      ['too easy', 'Too easy', 'too-easy'],
      ['too hard', 'Too hard', 'too-hard'],
      ['pain', 'Pain', 'pain'],
    ];
    for (const [said, button, command] of pairs) {
      onCommand.mockClear();
      FakeRecognition.last!.say(said);
      expect(onCommand).toHaveBeenCalledWith(command);
      onCommand.mockClear();
      await userEvent.click(screen.getByRole('button', { name: button }));
      expect(onCommand).toHaveBeenCalledWith(command); // the same action as the spoken command
    }

    // Switching off stops listening.
    await userEvent.click(screen.getByRole('switch', { name: 'Voice input' }));
    expect(FakeRecognition.last!.stop).toHaveBeenCalled();
  });

  it('does not start listening from a saved "on" setting until the switch is clicked', async () => {
    FakeRecognition.last = null;
    FakeRecognition.started = 0;
    const { rerender } = render(
      <VoiceInput enabled suspended onEnabledChange={vi.fn()} onCommand={vi.fn()} ctor={ctor} />,
    );
    // The camera goes live (suspended -> false): still no recognition, so no microphone prompt.
    rerender(<VoiceInput enabled onEnabledChange={vi.fn()} onCommand={vi.fn()} ctor={ctor} />);
    expect(FakeRecognition.started).toBe(0);
    expect(screen.getByRole('switch', { name: 'Voice input' })).toHaveAttribute('aria-checked', 'false');
    await userEvent.click(screen.getByRole('switch', { name: 'Voice input' }));
    expect(FakeRecognition.started).toBe(1);
  });

  it('stops listening when suspended (camera off) and when unmounted', async () => {
    FakeRecognition.last = null;
    const { rerender, unmount } = render(
      <VoiceInput enabled onEnabledChange={vi.fn()} onCommand={vi.fn()} ctor={ctor} />,
    );
    await userEvent.click(screen.getByRole('switch', { name: 'Voice input' }));
    const first = FakeRecognition.last!;
    expect(first.start).toHaveBeenCalled();
    rerender(<VoiceInput enabled suspended onEnabledChange={vi.fn()} onCommand={vi.fn()} ctor={ctor} />);
    expect(first.stop).toHaveBeenCalled();
    rerender(<VoiceInput enabled onEnabledChange={vi.fn()} onCommand={vi.fn()} ctor={ctor} />);
    const second = FakeRecognition.last!;
    unmount();
    expect(second.stop).toHaveBeenCalled();
  });

  it('tells the user when the microphone is blocked or the browser cannot listen', async () => {
    FakeRecognition.last = null;
    const { unmount } = render(<Host onCommand={vi.fn()} initial />);
    await userEvent.click(screen.getByRole('switch', { name: 'Voice input' })); // saved "on" shows off: click to listen
    FakeRecognition.last!.onerror?.({ error: 'not-allowed' });
    expect(await screen.findByRole('alert')).toHaveTextContent(/microphone is blocked/i);
    unmount();
    render(<VoiceInput enabled={false} onEnabledChange={vi.fn()} onCommand={vi.fn()} ctor={null} />);
    expect(screen.getByRole('switch', { name: 'Voice input' })).toBeDisabled();
    expect(screen.getByText(/does not support voice input/i)).toBeInTheDocument();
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

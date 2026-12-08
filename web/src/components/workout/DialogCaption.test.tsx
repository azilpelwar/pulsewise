// @covers Workout
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import { messages, render as renderMessage, type MessageId } from '@/voice';
import type { CaptionState } from './conversation';
import { DialogCaption } from './DialogCaption';

const base: CaptionState = {
  note: null,
  prompt: null,
  choices: [],
  waitingForTap: false,
  tapHint: 'Tap an answer below.',
};

describe('DialogCaption', () => {
  it('shows each prompt with its choices as buttons', async () => {
    const questions = (Object.keys(messages) as MessageId[]).filter(
      (k) => renderMessage(k, { n: 8 }).choices.length > 0,
    );
    expect(questions.length).toBeGreaterThanOrEqual(5);
    for (const key of questions) {
      const m = renderMessage(key, { n: 8 });
      const onChoose = vi.fn();
      const { unmount } = render(
        <DialogCaption
          caption={{ ...base, prompt: m.caption, choices: m.choices }}
          listening
          onChoose={onChoose}
        />,
      );
      const live = screen.getByRole('status', { name: 'Coach says' });
      expect(live).toHaveAttribute('aria-live', 'polite');
      expect(live).toHaveTextContent(m.caption);
      const group = screen.getByRole('group', { name: 'Answers' });
      expect(within(group).getAllByRole('button')).toHaveLength(m.choices.length);
      for (const c of m.choices) {
        await userEvent.click(within(group).getByRole('button', { name: c.label }));
        expect(onChoose).toHaveBeenLastCalledWith(c.id);
      }
      expect(screen.getByText(/Listening/)).toBeInTheDocument();
      unmount();
    }
  });

  it('shows a statement above the question and the tap hint after two misses', () => {
    const pain = renderMessage('painStop');
    const next = renderMessage('nextAfterStopQuestion');
    render(
      <DialogCaption
        caption={{
          ...base,
          note: pain.caption,
          prompt: next.caption,
          choices: next.choices,
          waitingForTap: true,
        }}
        listening={false}
        onChoose={vi.fn()}
      />,
    );
    const live = screen.getByRole('status', { name: 'Coach says' });
    expect(live).toHaveTextContent(pain.caption);
    expect(live).toHaveTextContent(next.caption);
    expect(screen.getByText('Tap an answer below.')).toBeInTheDocument();
  });
});

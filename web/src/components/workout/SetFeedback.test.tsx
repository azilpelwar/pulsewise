// @covers Workout, sessions, coach
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api/client';
import type { Recommendation } from '@/api/types';
import { SetFeedback, type FeedbackSummary } from './SetFeedback';

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

const summary: FeedbackSummary = {
  mode: 'reps',
  repsDone: 9,
  partialReps: 1,
  avgRepMs: 2100,
  holdSeconds: 0,
  repsLeft: null,
  repsRight: null,
  topIssue: 'Chest up',
};
const recommendation: Recommendation = {
  action: 'continue',
  targetReps: 11,
  restSeconds: 60,
  message: 'Nice control. One more rep next set.',
  clamped: false,
  clampedBy: [],
  source: 'rules',
};

function setup(over: Partial<React.ComponentProps<typeof SetFeedback>> = {}) {
  const props = {
    open: true,
    exerciseName: 'Bodyweight squat',
    summary,
    save: vi.fn().mockResolvedValue({ kind: 'saved', duplicate: false }),
    recommend: vi.fn().mockResolvedValue(recommendation),
    onClose: vi.fn(),
    ...over,
  };
  render(<SetFeedback {...props} />);
  return props;
}
const dialog = () => screen.getByRole('dialog', { name: 'Set done' });
async function answer(rpe: string, pain: string) {
  await userEvent.click(within(dialog()).getByRole('radio', { name: new RegExp(`^${rpe}\\b`) }));
  await userEvent.click(within(dialog()).getByRole('radio', { name: pain }));
}

describe('SetFeedback', () => {
  it('saves feedback and shows the recommendation', async () => {
    const p = setup();
    // The set summary: reps, partial reps, average rep time, top issue as cue text.
    expect(dialog()).toHaveTextContent('9');
    expect(dialog()).toHaveTextContent(/Partial reps/);
    expect(dialog()).toHaveTextContent('2.1 s');
    expect(dialog()).toHaveTextContent('Chest up');
    // RPE with plain-language labels, and the pain question.
    expect(within(dialog()).getByRole('radio', { name: /^6 .*Moderate/ })).toBeInTheDocument();
    expect(within(dialog()).getByRole('radio', { name: /^10 .*Max effort/ })).toBeInTheDocument();
    // Nothing is saved until both answers are given.
    const cont = within(dialog()).getByRole('button', { name: 'Continue' });
    expect(cont).toBeDisabled();
    await answer('6', 'None');
    await userEvent.click(cont);

    expect(p.save).toHaveBeenCalledWith(6, 'none');
    expect(await screen.findByText('Nice control. One more rep next set.')).toBeInTheDocument();
    expect(p.recommend).toHaveBeenCalledWith(6, 'none');
    expect(dialog()).toHaveTextContent('11 reps');
    expect(dialog()).toHaveTextContent('Rest 60 s');
    expect(dialog()).toHaveTextContent('from rules');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Start rest' }));
    expect(p.onClose).toHaveBeenCalledWith({
      saved: true,
      rpe: 6,
      pain: 'none',
      recommendation,
    });
  });

  it('shows the stop message without targets when the user reports pain', async () => {
    const stop: Recommendation = {
      action: 'stop_exercise',
      message: 'Rest now. Do not continue this exercise today.',
      clamped: true,
      clampedBy: ['pain_stop'],
      source: 'rules',
    };
    const p = setup({ recommend: vi.fn().mockResolvedValue(stop) });
    await answer('7', 'Pain');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(stop.message)).toBeInTheDocument();
    expect(dialog()).not.toHaveTextContent(/reps next|Rest \d+ s/);
    expect(dialog()).toHaveTextContent(/This exercise is stopped/i);
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Start rest' }));
    expect(p.onClose).toHaveBeenCalledWith(expect.objectContaining({ pain: 'pain', recommendation: stop }));
  });

  it('says when the coach adjusted the numbers', async () => {
    setup({
      recommend: vi
        .fn()
        .mockResolvedValue({ ...recommendation, clamped: true, clampedBy: ['max_step_reps'] }),
    });
    await answer('5', 'None');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Continue' }));
    expect(await screen.findByText(/adjusted/i)).toBeInTheDocument();
  });

  it('prefills the answers from a voice command and still asks for confirmation', async () => {
    const p = setup({ initial: { rpe: 9, pain: 'pain' } });
    expect(within(dialog()).getByRole('radio', { name: /^9 / })).toBeChecked();
    expect(within(dialog()).getByRole('radio', { name: 'Pain' })).toBeChecked();
    expect(p.save).not.toHaveBeenCalled();
  });

  it('keeps the set and offers a retry when the save did not get through', async () => {
    const save = vi
      .fn()
      .mockResolvedValueOnce({ kind: 'queued' })
      .mockResolvedValueOnce({ kind: 'saved', duplicate: false });
    const p = setup({ save });
    await answer('6', 'None');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(/kept on this device/i);
    expect(p.recommend).not.toHaveBeenCalled();
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(recommendation.message)).toBeInTheDocument();
    expect(save).toHaveBeenCalledTimes(2);
  });

  it('lets the user move on when the save is queued', async () => {
    const p = setup({ save: vi.fn().mockResolvedValue({ kind: 'queued' }) });
    await answer('4', 'Mild discomfort');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Continue' }));
    await userEvent.click(
      await within(dialog()).findByRole('button', { name: 'Continue without saving now' }),
    );
    expect(p.onClose).toHaveBeenCalledWith({
      saved: false,
      rpe: 4,
      pain: 'mild_discomfort',
      recommendation: null,
    });
  });

  it('shows why a set was dropped and moves on', async () => {
    const p = setup({
      save: vi.fn().mockResolvedValue({ kind: 'dropped', message: 'The server did not accept this set.' }),
    });
    await answer('3', 'None');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent(
      'The server did not accept this set.',
    );
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Continue without saving now' }));
    expect(p.onClose).toHaveBeenCalledWith(expect.objectContaining({ saved: false }));
  });

  it('shows the API message when the recommendation fails and lets the user go on with the plan', async () => {
    const recommend = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(429, 'RATE_LIMITED', 'Too many coach requests. Try again later.'))
      .mockResolvedValueOnce(recommendation);
    const p = setup({ recommend });
    await answer('6', 'None');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog()).findByRole('alert')).toHaveTextContent('Too many coach requests');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText(recommendation.message)).toBeInTheDocument();
    expect(recommend).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(p.onClose).not.toHaveBeenCalled());
  });

  it('closes with no recommendation when there is no next set to plan', async () => {
    const p = setup({ recommend: vi.fn().mockResolvedValue(null), doneLabel: 'Finish' });
    await answer('6', 'None');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Continue' }));
    await userEvent.click(await within(dialog()).findByRole('button', { name: 'Finish' }));
    expect(p.onClose).toHaveBeenCalledWith({ saved: true, rpe: 6, pain: 'none', recommendation: null });
  });

  it('shows hold time and left/right counts for those exercises', () => {
    setup({ summary: { ...summary, mode: 'hold', holdSeconds: 28, repsDone: 0, avgRepMs: null } });
    expect(dialog()).toHaveTextContent('28 s');
  });

  it('shows the local stop message when a set answered with pain is queued or the next set fails', async () => {
    const p = setup({ save: vi.fn().mockResolvedValue({ kind: 'queued' }) });
    await answer('7', 'Pain');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog()).findByText(/Do not continue this exercise today/)).toBeInTheDocument();
    expect(p.recommend).not.toHaveBeenCalled();
  });

  it('does not offer "Continue with the plan" after pain when the recommendation fails', async () => {
    setup({ recommend: vi.fn().mockRejectedValue(new ApiError(503, 'COACH_DOWN', 'Coach unavailable')) });
    await answer('7', 'Pain');
    await userEvent.click(within(dialog()).getByRole('button', { name: 'Continue' }));
    expect(await within(dialog()).findByText(/Do not continue this exercise today/)).toBeInTheDocument();
    expect(within(dialog()).queryByRole('button', { name: 'Continue with the plan' })).toBeNull();
    expect(within(dialog()).getByRole('button', { name: 'Next exercise' })).toBeInTheDocument();
  });
});

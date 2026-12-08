// @covers SessionSummary, sessions, coach
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import type { SessionDetail, SetLog } from '@/api/types';
import { ToastProvider } from '@/components/ui';
import { useLastCoachSource } from '@/hooks/lastCoachSource';
import SessionSummary from './SessionSummary';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: {
    getSession: vi.fn(),
    summariseSession: vi.fn(),
    deleteSession: vi.fn(),
  },
}));

function set(over: Partial<SetLog>): SetLog {
  return {
    id: 's',
    sessionId: 'sess-1',
    exerciseId: 'squat',
    setNumber: 1,
    repsDone: 10,
    holdSeconds: 0,
    createdAt: '2026-12-01T10:00:00.000Z',
    partialReps: 0,
    rpe: 6,
    pain: 'none',
    topFormIssue: null,
    recommendation: null,
    ...over,
  };
}

function makeSession(over: Partial<SessionDetail> = {}): SessionDetail {
  return {
    id: 'sess-1',
    planId: 'plan-1',
    week: 1,
    sessionIndex: 0,
    status: 'completed',
    blocks: [],
    startedAt: '2026-12-01T10:00:00.000Z',
    completedAt: '2026-12-01T10:30:00.000Z',
    sets: [
      set({
        id: 'a',
        repsDone: 10,
        partialReps: 2,
        rpe: 7,
        topFormIssue: 'shallow_rep',
        recommendation: { action: 'continue', targetReps: 11, message: 'Nice control.' },
      }),
      set({ id: 'b', setNumber: 2, repsDone: 8, pain: 'mild_discomfort' }),
      set({ id: 'c', exerciseId: 'plank', repsDone: 0, holdSeconds: 40, rpe: 5 }),
    ],
    summary: { bullets: ['Solid squats.', 'Plank held 40 s.', 'Rest well.'], source: 'rules' },
    ...over,
  };
}

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}
function Source() {
  return <p data-testid="source">{useLastCoachSource() ?? 'none'}</p>;
}

function renderPage(state?: unknown) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter initialEntries={[{ pathname: '/sessions/sess-1', state }]}>
          <Source />
          <Routes>
            <Route path="/sessions/:sessionId" element={<SessionSummary />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.mocked(api.getSession).mockReset();
  vi.mocked(api.summariseSession).mockReset();
  vi.mocked(api.deleteSession).mockReset();
  // jsdom has no modal <dialog>: a minimal stand-in.
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
});

describe('SessionSummary', () => {
  it('shows totals and coach bullets', async () => {
    vi.mocked(api.getSession).mockResolvedValue(makeSession());
    renderPage();

    expect(screen.getByRole('status', { name: /loading/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Session summary' })).toBeInTheDocument();
    // Hero: total reps, with sets and hold seconds.
    expect(await screen.findByText('Total reps')).toBeInTheDocument();
    expect(screen.getAllByText('18').length).toBeGreaterThan(0);
    expect(screen.getByText(/3 sets/)).toBeInTheDocument();
    expect(screen.getByText(/40 s hold/)).toBeInTheDocument();

    // Per-exercise table: one row per exercise, summed over its sets.
    const table = screen.getByRole('table', { name: 'Exercises in this session' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    const squat = within(rows[1]!);
    expect(squat.getByText('Bodyweight squat')).toBeInTheDocument();
    const cells = within(rows[1]!).getAllByRole('cell');
    expect(cells[1]).toHaveTextContent('2'); // sets
    expect(cells[2]).toHaveTextContent('18'); // 10 + 8 reps
    expect(squat.getByText('Shallow rep')).toBeInTheDocument();
    expect(squat.getByText('Mild discomfort')).toBeInTheDocument();
    const plank = within(rows[2]!);
    expect(plank.getByText('40 s')).toBeInTheDocument();
    expect(plank.getByText('Completed')).toBeInTheDocument();

    // Coach bullets with the source note.
    const bullets = screen.getByRole('list', { name: 'Coach summary' });
    expect(within(bullets).getAllByRole('listitem')).toHaveLength(3);
    expect(screen.getByText('Built-in rules')).toBeInTheDocument();
    // A stored summary is shown without a new coach call.
    expect(api.summariseSession).not.toHaveBeenCalled();
    expect(screen.getByRole('link', { name: 'Back to Today' })).toHaveAttribute('href', '/');
  });

  it('names the model when the model wrote the summary', async () => {
    vi.mocked(api.getSession).mockResolvedValue(
      makeSession({ summary: { bullets: ['a', 'b', 'c'], source: 'ollama' } }),
    );
    renderPage();
    expect(await screen.findByText('Coach model')).toBeInTheDocument();
  });

  it('generates once', async () => {
    // No stored summary: one POST on open, bullets shown, source remembered.
    vi.mocked(api.getSession).mockResolvedValue(makeSession({ summary: null }));
    let resolve!: (v: { bullets: string[]; source: string }) => void;
    vi.mocked(api.summariseSession).mockReturnValue(new Promise((r) => (resolve = r)));
    renderPage();
    expect(await screen.findByRole('status', { name: /summary/i })).toBeInTheDocument();
    resolve({ bullets: ['One.', 'Two.', 'Three.'], source: 'rules' });
    expect(await screen.findByText('One.')).toBeInTheDocument();
    expect(api.summariseSession).toHaveBeenCalledTimes(1);
    expect(api.summariseSession).toHaveBeenCalledWith('sess-1');
    expect(screen.getByTestId('source')).toHaveTextContent('rules');
  });

  it('shows an error with retry when the summary fails, and the 429 wait', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getSession).mockResolvedValue(makeSession({ summary: null }));
    vi.mocked(api.summariseSession)
      .mockRejectedValueOnce(
        new ApiError(429, 'RATE_LIMITED', 'Too many requests', [{ retryAfterSeconds: 600 }]),
      )
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Something went wrong'))
      .mockResolvedValueOnce({ bullets: ['A.', 'B.', 'C.'], source: 'rules' });
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Try again in 10 minutes');
    // The totals and the table still show.
    expect(screen.getByText('Total reps')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('A.')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(api.summariseSession).toHaveBeenCalledTimes(3);
  });

  it('shows a stopped exercise in its row', async () => {
    vi.mocked(api.getSession).mockResolvedValue(
      makeSession({
        sets: [set({ id: 'a', pain: 'pain', recommendation: { action: 'stop_exercise', message: 'Stop.' } })],
      }),
    );
    renderPage();
    const table = await screen.findByRole('table', { name: 'Exercises in this session' });
    expect(within(table).getByText('Stopped')).toBeInTheDocument();
  });

  it('says so when a session has no sets and does not call the coach', async () => {
    vi.mocked(api.getSession).mockResolvedValue(makeSession({ sets: [], summary: null }));
    renderPage();
    expect(await screen.findByText('No sets were logged in this session.')).toBeInTheDocument();
    expect(screen.getByText('A summary needs at least one logged set.')).toBeInTheDocument();
    expect(api.summariseSession).not.toHaveBeenCalled();
  });

  it('shows a not-found view for an unknown session and an error with retry otherwise', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getSession).mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'Not found'));
    const { unmount } = renderPage();
    expect(await screen.findByRole('heading', { name: 'Session not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Back to Today' })).toHaveAttribute('href', '/');
    unmount();

    vi.mocked(api.getSession)
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Something went wrong'))
      .mockResolvedValueOnce(makeSession());
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Total reps')).toBeInTheDocument();
  });

  it('deletes the session behind a confirm dialog and returns to History', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getSession).mockResolvedValue(makeSession());
    let finish!: () => void;
    vi.mocked(api.deleteSession).mockReturnValue(new Promise<void>((r) => (finish = r)));
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Delete session' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this session?' });
    expect(api.deleteSession).not.toHaveBeenCalled();

    // Cancel does nothing.
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.deleteSession).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: 'Delete session' }));
    const confirm = within(await screen.findByRole('dialog', { name: 'Delete this session?' })).getByRole(
      'button',
      { name: 'Delete' },
    );
    await user.dblClick(confirm);
    expect(api.deleteSession).toHaveBeenCalledTimes(1);
    expect(api.deleteSession).toHaveBeenCalledWith('sess-1');
    finish();
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/history'));
    expect(await screen.findByText('Session deleted')).toBeInTheDocument();
  });

  it('keeps the dialog open and shows the API message when delete fails', async () => {
    const user = userEvent.setup();
    vi.mocked(api.getSession).mockResolvedValue(makeSession());
    vi.mocked(api.deleteSession).mockRejectedValue(new ApiError(500, 'INTERNAL', 'Could not delete'));
    renderPage();
    await user.click(await screen.findByRole('button', { name: 'Delete session' }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this session?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not delete');
    expect(within(dialog).getByRole('button', { name: 'Delete' })).toBeEnabled();
  });
});

describe('SessionSummary read aloud', () => {
  const spoken: string[] = [];
  beforeEach(() => {
    spoken.length = 0;
    class Utterance extends EventTarget {
      volume = 1;
      voice: unknown = null;
      constructor(public text: string) {
        super();
      }
    }
    vi.stubGlobal('SpeechSynthesisUtterance', Utterance);
    Object.defineProperty(window, 'speechSynthesis', {
      configurable: true,
      value: {
        speaking: false,
        pending: false,
        // Each utterance ends a moment later, so the next one waits for it.
        speak: (u: Utterance) => {
          spoken.push(u.text);
          setTimeout(() => u.dispatchEvent(new Event('end')), 5);
        },
        cancel: vi.fn(),
        getVoices: () => [],
      },
    });
  });
  afterEach(() => {
    Reflect.deleteProperty(window, 'speechSynthesis');
    vi.unstubAllGlobals();
  });

  it('reads the bullets aloud after the last set', async () => {
    vi.mocked(api.getSession).mockResolvedValue(makeSession());
    const first = renderPage({ readAloud: true });
    expect(await screen.findByText('Solid squats.')).toBeInTheDocument();
    await waitFor(() => expect(spoken).toEqual(['Solid squats.', 'Plank held 40 s.', 'Rest well.']));
    first.unmount();

    // Opened any other way (History, a reload): shown, not spoken.
    spoken.length = 0;
    renderPage();
    expect(await screen.findByText('Solid squats.')).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 30));
    expect(spoken).toEqual([]);
  });
});

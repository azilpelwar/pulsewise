// @covers History, sessions, auth
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { ReactNode } from 'react';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import type { SessionList, SessionListItem } from '@/api/types';
import { ToastProvider } from '@/components/ui';
import { AuthProvider, useAuth } from '@/hooks/useAuth';
import History from './History';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: {
    listSessions: vi.fn(),
    deleteSession: vi.fn(),
    refresh: vi.fn(),
  },
}));

function item(n: number, over: Partial<SessionListItem> = {}): SessionListItem {
  return {
    id: `sess-${n}`,
    week: 1,
    sessionIndex: 0,
    status: 'completed',
    startedAt: '2026-12-01T10:00:00.000Z',
    completedAt: '2026-12-01T10:30:00.000Z',
    exerciseIds: ['squat', 'plank'],
    setCount: 4,
    totalReps: 36,
    totalHoldSeconds: 40,
    ...over,
  };
}

function page(items: SessionListItem[], total = items.length, offset = 0): SessionList {
  return { items, total, limit: 20, offset };
}

function renderPage() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ToastProvider>
        <MemoryRouter>
          <History />
        </MemoryRouter>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

/** Like AuthRoot: screens render once the first refresh has answered. */
function Ready({ children }: { children: ReactNode }) {
  return useAuth().status === 'loading' ? null : children;
}

beforeEach(() => {
  vi.mocked(api.listSessions).mockReset();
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

describe('History', () => {
  it('lists sessions with a link to each summary', async () => {
    vi.mocked(api.listSessions).mockResolvedValue(
      page([
        item(1, { week: 2, sessionIndex: 1 }),
        item(2, { status: 'in_progress', completedAt: null, exerciseIds: ['pushup'], setCount: 1 }),
      ]),
    );
    renderPage();
    expect(screen.getByRole('status', { name: /loading/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'History' })).toBeInTheDocument();

    const table = await screen.findByRole('table', { name: 'Past sessions' });
    const rows = within(table).getAllByRole('row');
    expect(rows).toHaveLength(3);
    expect(within(rows[1]!).getByText('Week 2, session 2')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Bodyweight squat, Forearm plank')).toBeInTheDocument();
    expect(within(rows[1]!).getByText('Completed')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('In progress')).toBeInTheDocument();
    expect(within(rows[2]!).getByText('Push-up (knees allowed)')).toBeInTheDocument();
    expect(within(rows[1]!).getByRole('link', { name: /Dec 1, 2026/ })).toHaveAttribute(
      'href',
      '/sessions/sess-1',
    );
    expect(api.listSessions).toHaveBeenCalledWith(20, 0);
    // One page only: no pager.
    expect(screen.queryByRole('button', { name: 'Next' })).not.toBeInTheDocument();
  });

  it('pages with Previous and Next', async () => {
    const user = userEvent.setup();
    const first = Array.from({ length: 20 }, (_, i) => item(i));
    vi.mocked(api.listSessions).mockImplementation(async (_l, offset) =>
      offset === 0
        ? page(first, 25, 0)
        : page(
            Array.from({ length: 5 }, (_, i) => item(100 + i)),
            25,
            20,
          ),
    );
    renderPage();
    await screen.findByRole('table', { name: 'Past sessions' });
    expect(screen.getByText('1–20 of 25')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Previous' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('21–25 of 25')).toBeInTheDocument();
    expect(api.listSessions).toHaveBeenLastCalledWith(20, 20);
    expect(screen.getByRole('button', { name: 'Next' })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: 'Previous' }));
    expect(await screen.findByText('1–20 of 25')).toBeInTheDocument();
  });

  it('handles empty and error', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listSessions).mockResolvedValueOnce(page([]));
    const { unmount } = renderPage();
    expect(await screen.findByRole('heading', { name: 'No workouts yet' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Go to Today' })).toHaveAttribute('href', '/');
    unmount();

    vi.mocked(api.listSessions)
      .mockRejectedValueOnce(new ApiError(500, 'INTERNAL', 'Something went wrong'))
      .mockResolvedValueOnce(page([item(1)]));
    renderPage();
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('table', { name: 'Past sessions' })).toBeInTheDocument();
  });

  it('deletes a session after confirming, once', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listSessions)
      .mockResolvedValueOnce(page([item(1), item(2)]))
      .mockResolvedValue(page([item(2)]));
    let finish!: () => void;
    vi.mocked(api.deleteSession).mockReturnValue(new Promise<void>((r) => (finish = r)));
    renderPage();
    const table = await screen.findByRole('table', { name: 'Past sessions' });
    await user.click(within(table).getAllByRole('button', { name: /^Delete session/ })[0]!);
    const dialog = await screen.findByRole('dialog', { name: 'Delete this session?' });

    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(api.deleteSession).not.toHaveBeenCalled();

    await user.click(within(table).getAllByRole('button', { name: /^Delete session/ })[0]!);
    const confirm = within(await screen.findByRole('dialog', { name: 'Delete this session?' })).getByRole(
      'button',
      { name: 'Delete' },
    );
    await user.dblClick(confirm);
    expect(api.deleteSession).toHaveBeenCalledTimes(1);
    expect(api.deleteSession).toHaveBeenCalledWith('sess-1');
    finish();
    expect(await screen.findByText('Session deleted')).toBeInTheDocument();
    expect(await screen.findAllByRole('row')).toHaveLength(2);
  });

  it('keeps the dialog open and shows the API message when delete fails', async () => {
    const user = userEvent.setup();
    vi.mocked(api.listSessions).mockResolvedValue(page([item(1)]));
    vi.mocked(api.deleteSession).mockRejectedValue(new ApiError(500, 'INTERNAL', 'Could not delete'));
    renderPage();
    await user.click(await screen.findByRole('button', { name: /^Delete session/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this session?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Could not delete');
  });

  it('steps back when deleting the only row of the last page', async () => {
    const user = userEvent.setup();
    let deleted = false;
    vi.mocked(api.listSessions).mockImplementation(async (_l, offset) => {
      if (!deleted) {
        return offset === 0
          ? page(
              Array.from({ length: 20 }, (_, i) => item(i)),
              21,
              0,
            )
          : page([item(100)], 21, 20);
      }
      return offset === 0
        ? page(
            Array.from({ length: 20 }, (_, i) => item(i)),
            20,
            0,
          )
        : page([], 20, 20);
    });
    vi.mocked(api.deleteSession).mockImplementation(async () => {
      deleted = true;
    });
    renderPage();
    await screen.findByRole('table', { name: 'Past sessions' });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    expect(await screen.findByText('21–21 of 21')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /^Delete session/ }));
    const dialog = await screen.findByRole('dialog', { name: 'Delete this session?' });
    await user.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(await screen.findByText('Session deleted')).toBeInTheDocument();
    await waitFor(() => expect(api.listSessions).toHaveBeenLastCalledWith(20, 0));
    // 20 rows + header; total 20 fits one page, so the pager is gone.
    expect(await screen.findAllByRole('row')).toHaveLength(21);
    expect(screen.queryByRole('status', { name: /loading/i })).not.toBeInTheDocument();
  });

  it('keeps the table and pager visible while the next page loads', async () => {
    const user = userEvent.setup();
    let release!: () => void;
    vi.mocked(api.listSessions).mockImplementation(async (_l, offset) => {
      if (offset === 0)
        return page(
          Array.from({ length: 20 }, (_, i) => item(i)),
          25,
          0,
        );
      await new Promise<void>((r) => (release = r));
      return page(
        Array.from({ length: 5 }, (_, i) => item(100 + i)),
        25,
        20,
      );
    });
    renderPage();
    await screen.findByRole('table', { name: 'Past sessions' });
    await user.click(screen.getByRole('button', { name: 'Next' }));
    await waitFor(() => expect(api.listSessions).toHaveBeenLastCalledWith(20, 20));
    expect(screen.getByRole('table', { name: 'Past sessions' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Next' })).toBeInTheDocument();
    expect(screen.queryByRole('status', { name: /loading/i })).not.toBeInTheDocument();
    release();
    expect(await screen.findByText('21–25 of 25')).toBeInTheDocument();
  });

  it('offers sign-in to a guest', async () => {
    vi.mocked(api.refresh).mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'Sign in'));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <ToastProvider>
          <MemoryRouter>
            <AuthProvider>
              <Ready>
                <History />
              </Ready>
            </AuthProvider>
          </MemoryRouter>
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('heading', { level: 2, name: 'Sign in with email' })).toBeInTheDocument();
    const links = screen.getAllByRole('link', { name: 'Sign in with email' });
    expect(links).toHaveLength(1);
    expect(links[0]).toHaveAttribute('href', '/login');
    expect(screen.queryByRole('table')).not.toBeInTheDocument();
    expect(api.listSessions).not.toHaveBeenCalled();
  });
});

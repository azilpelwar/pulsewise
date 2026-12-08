// @covers auth, import
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import { guestStore } from '@/data/guestStore';
import { clearImportBlock } from '@/data/importGuest';
import AuthRoot from './AuthRoot';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { refresh: vi.fn(), importGuest: vi.fn(), logout: vi.fn() },
}));

const user = { id: 'u1', email: 'a@b.com', createdAt: '2026-12-07T10:00:00.000Z' };

function renderRoot() {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter initialEntries={['/']}>
        <Routes>
          <Route element={<AuthRoot />}>
            <Route path="/" element={<p>Today page</p>} />
          </Route>
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('AuthRoot', () => {
  beforeEach(() => {
    localStorage.clear();
    clearImportBlock();
    vi.mocked(api.refresh).mockReset();
    vi.mocked(api.importGuest).mockReset();
  });
  afterEach(() => vi.useRealTimers());

  it('shows Reconnecting, not the guest screens, while the first refresh fails, and Try again signs in', async () => {
    vi.mocked(api.refresh).mockRejectedValue(new ApiError(503, 'INTERNAL', 'down'));
    renderRoot();
    expect(await screen.findByRole('heading', { name: 'Reconnecting' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(/did not answer/);
    expect(screen.queryByText('Today page')).not.toBeInTheDocument();
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-1', user });
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByText('Today page')).toBeInTheDocument();
  });

  it('shows a refused guest import with Try again and a confirmed Discard', async () => {
    HTMLDialogElement.prototype.showModal = function () {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close = function () {
      this.removeAttribute('open');
      this.dispatchEvent(new Event('close'));
    };
    guestStore.saveSettings({ camera: { mirror: false } });
    vi.mocked(api.refresh).mockResolvedValue({ token: 'tok-1', user });
    vi.mocked(api.importGuest).mockRejectedValue(
      new ApiError(422, 'IMPORT_LIMIT_REACHED', 'An account can take at most 50 sessions from guest mode'),
    );
    renderRoot();
    expect(await screen.findByText('Today page')).toBeInTheDocument();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(/at most 50 sessions/);
    await userEvent.click(screen.getByRole('button', { name: 'Discard them' }));
    await userEvent.click(await screen.findByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    expect(guestStore.hasData()).toBe(false);
  });
});

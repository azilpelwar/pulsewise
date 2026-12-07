// @covers Register, auth
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import type { RegistrationMode } from '@/api/types';
import { AuthProvider } from '@/hooks/useAuth';
import Register from './Register';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { config: vi.fn(), login: vi.fn(), register: vi.fn(), refresh: vi.fn(), getProfile: vi.fn() },
}));

const user = { id: 'u1', email: 'a@b.com', createdAt: '2026-12-07T10:00:00.000Z' };

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderRegister(mode: RegistrationMode) {
  vi.mocked(api.config).mockResolvedValue({ appName: 'Health', registrationMode: mode });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/register']}>
        <AuthProvider>
          <Routes>
            <Route path="/register" element={<Register />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Register', () => {
  beforeEach(() => {
    sessionStorage.clear();
    for (const fn of Object.values(api)) vi.mocked(fn).mockReset();
  });

  it('shows the invite field only in invite mode', async () => {
    const open = renderRegister('open');
    expect(await screen.findByLabelText('Email')).toBeInTheDocument();
    expect(screen.queryByLabelText('Invite code')).not.toBeInTheDocument();
    open.unmount();

    const invite = renderRegister('invite');
    expect(await screen.findByLabelText('Invite code')).toBeInTheDocument();
    invite.unmount();

    renderRegister('closed');
    expect(await screen.findByText('Registration is closed')).toBeInTheDocument();
    expect(screen.queryByLabelText('Email')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Create account' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
  });

  it('shows a skeleton while the config loads and an alert if it fails', async () => {
    vi.mocked(api.config).mockReturnValue(new Promise(() => undefined));
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const view = render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <AuthProvider>
            <Register />
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByRole('status', { name: /loading/i })).toBeInTheDocument();
    view.unmount();

    vi.mocked(api.config).mockRejectedValue(new ApiError(500, 'INTERNAL', 'Something went wrong'));
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <MemoryRouter>
          <AuthProvider>
            <Register />
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('registers and goes to onboarding, sending the invite code in invite mode', async () => {
    vi.mocked(api.register).mockResolvedValue({ token: 'tok-1', user });
    renderRegister('invite');
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Email'), 'a@b.com');
    await u.type(screen.getByLabelText('Password'), 'Passw0rd!');
    await u.type(screen.getByLabelText('Invite code'), 'ABC-123');
    await u.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/onboarding'));
    expect(api.register).toHaveBeenCalledWith({
      email: 'a@b.com',
      password: 'Passw0rd!',
      inviteCode: 'ABC-123',
    });
  });

  it('focuses the first invalid field after a failed validation', async () => {
    renderRegister('invite');
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Create account' }));
    expect(screen.getByLabelText('Email')).toHaveFocus();
    await u.type(screen.getByLabelText('Email'), 'a@b.com');
    await u.type(screen.getByLabelText('Password'), 'Passw0rd!');
    await u.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByLabelText('Invite code')).toHaveFocus();
  });

  it('requires the invite code in invite mode and omits it in open mode', async () => {
    vi.mocked(api.register).mockResolvedValue({ token: 'tok-1', user });
    const view = renderRegister('invite');
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Email'), 'a@b.com');
    await u.type(screen.getByLabelText('Password'), 'Passw0rd!');
    await u.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/invite code/i);
    expect(api.register).not.toHaveBeenCalled();
    view.unmount();

    renderRegister('open');
    await u.type(await screen.findByLabelText('Email'), 'a@b.com');
    await u.type(screen.getByLabelText('Password'), 'Passw0rd!');
    await u.click(screen.getByRole('button', { name: 'Create account' }));
    await waitFor(() => expect(api.register).toHaveBeenCalled());
    expect(api.register).toHaveBeenCalledWith({ email: 'a@b.com', password: 'Passw0rd!' });
  });

  it.each([
    ['EMAIL_TAKEN', 409, 'An account with this email already exists'],
    ['INVITE_INVALID', 422, "This invite code isn't valid"],
    ['INVITE_REQUIRED', 400, 'An invite code is required'],
    ['REGISTRATION_CLOSED', 403, 'Registration is closed'],
  ])('maps %s to plain text', async (code, status, text) => {
    vi.mocked(api.register).mockRejectedValue(new ApiError(status, code, 'server words'));
    renderRegister('open');
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Email'), 'a@b.com');
    await u.type(screen.getByLabelText('Password'), 'Passw0rd!');
    await u.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(text);
  });
});

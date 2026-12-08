// @covers Login, auth
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import type { RegistrationMode } from '@/api/types';
import { AuthProvider } from '@/hooks/useAuth';
import Login, { CLOSED_MESSAGE, CODE_WRONG } from './Login';
import Register from './Register';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: {
    config: vi.fn(),
    emailStart: vi.fn(),
    emailVerify: vi.fn(),
    refresh: vi.fn(),
    logout: vi.fn(),
    importGuest: vi.fn(),
    getProfile: vi.fn(),
  },
}));

const user = { id: 'u1', email: 'a@b.com', createdAt: '2026-12-07T10:00:00.000Z' };
const profile = (onboardingComplete: boolean) =>
  ({ onboardingComplete }) as Awaited<ReturnType<typeof api.getProfile>>;

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

function renderLogin(mode: RegistrationMode = 'open', entry = '/login') {
  vi.mocked(api.config).mockResolvedValue({ appName: 'Pulsewise', registrationMode: mode });
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<Register />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function toCodeStep(email = 'a@b.com', invite?: string) {
  const u = userEvent.setup();
  await u.type(await screen.findByLabelText('Email'), email);
  if (invite) await u.type(screen.getByLabelText('Invite code'), invite);
  await u.click(screen.getByRole('button', { name: 'Email me a code' }));
  await screen.findByRole('heading', { name: 'Check your email' });
  return u;
}

describe('Login', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    for (const fn of Object.values(api)) vi.mocked(fn).mockReset();
    vi.mocked(api.refresh).mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'Sign in'));
    vi.mocked(api.emailStart).mockResolvedValue({ sent: true });
  });

  it('shows a skeleton while the config loads', () => {
    vi.mocked(api.config).mockReturnValue(new Promise(() => undefined));
    const qc = new QueryClient();
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/login']}>
          <AuthProvider>
            <Login />
          </AuthProvider>
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByRole('status', { name: /loading/i })).toBeInTheDocument();
  });

  it('validates the email on the client before calling the API', async () => {
    renderLogin();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByText('Enter your email')).toBeInTheDocument();
    await u.type(screen.getByLabelText('Email'), 'not-an-email');
    await u.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByText('Enter a valid email address')).toBeInTheDocument();
    expect(api.emailStart).not.toHaveBeenCalled();
  });

  it('sends the code, signs in with it and goes to onboarding for a new account', async () => {
    renderLogin();
    const u = await toCodeStep();
    expect(api.emailStart).toHaveBeenCalledWith({ email: 'a@b.com' });
    expect(screen.getByText(/We sent a 6-digit code/)).toHaveTextContent('a@b.com');
    vi.mocked(api.emailVerify).mockResolvedValue({ token: 't', user, created: true });
    await u.type(screen.getByLabelText('6-digit code'), '123456');
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/onboarding'));
    expect(api.emailVerify).toHaveBeenCalledWith({ email: 'a@b.com', code: '123456' });
  });

  it('goes home after the code when onboarding is complete', async () => {
    renderLogin();
    const u = await toCodeStep();
    vi.mocked(api.emailVerify).mockResolvedValue({ token: 't', user, created: false });
    vi.mocked(api.getProfile).mockResolvedValue(profile(true));
    await u.type(screen.getByLabelText('6-digit code'), '123456');
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent(/^\/$/));
  });

  it('says a wrong code is not right and keeps the user on the code step', async () => {
    renderLogin();
    const u = await toCodeStep();
    vi.mocked(api.emailVerify).mockRejectedValue(new ApiError(401, 'CODE_INVALID', 'Code is not valid'));
    await u.type(screen.getByLabelText('6-digit code'), '000000');
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(CODE_WRONG)).toBeInTheDocument();
    expect(screen.getByLabelText('6-digit code')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.queryByTestId('where')).not.toBeInTheDocument();
  });

  it('asks for six digits before calling verify', async () => {
    renderLogin();
    const u = await toCodeStep();
    await u.type(screen.getByLabelText('6-digit code'), '12ab');
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Enter the 6-digit code from the email')).toBeInTheDocument();
    expect(api.emailVerify).not.toHaveBeenCalled();
  });

  it('shows the rate limit message from the API', async () => {
    renderLogin();
    vi.mocked(api.emailStart).mockRejectedValue(
      new ApiError(429, 'RATE_LIMITED', 'Slow down', [{ retryAfterSeconds: 90 }]),
    );
    const u = userEvent.setup();
    await u.type(await screen.findByLabelText('Email'), 'a@b.com');
    await u.click(screen.getByRole('button', { name: 'Email me a code' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts. Try again in 2 minutes');
  });

  it('shows the invite field and the closed message', async () => {
    // Invite mode: an invite code field, sent with the email.
    const first = renderLogin('invite');
    expect(await screen.findByLabelText('Invite code')).toBeInTheDocument();
    await toCodeStep('new@b.com', 'INV-123');
    expect(api.emailStart).toHaveBeenCalledWith({ email: 'new@b.com', inviteCode: 'INV-123' });
    first.unmount();

    // Open mode: no invite field.
    const second = renderLogin('open');
    await screen.findByLabelText('Email');
    expect(screen.queryByLabelText('Invite code')).not.toBeInTheDocument();
    second.unmount();

    // Closed mode: a refused verify for a new email shows "New accounts are closed".
    renderLogin('closed');
    const u = await toCodeStep('new@b.com');
    vi.mocked(api.emailVerify).mockRejectedValue(
      new ApiError(403, 'REGISTRATION_CLOSED', 'Registration is closed'),
    );
    await u.type(screen.getByLabelText('6-digit code'), '123456');
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText(CLOSED_MESSAGE)).toBeInTheDocument();
  });

  it('redirects /register to /login', async () => {
    renderLogin('open', '/register');
    expect(await screen.findByRole('heading', { name: 'Sign in' })).toBeInTheDocument();
    expect(screen.queryByLabelText('Password')).not.toBeInTheDocument();
  });

  it('offers to continue without signing in, straight to the exercise picker (CR-2.2)', async () => {
    renderLogin();
    expect(await screen.findByRole('link', { name: 'Continue without signing in' })).toHaveAttribute(
      'href',
      '/start',
    );
  });

  it('links the public pages under the form (CR-2.3)', async () => {
    renderLogin();
    const nav = await screen.findByRole('navigation', { name: 'About this site' });
    expect(within(nav).getByRole('link', { name: 'Privacy' })).toHaveAttribute('href', '/privacy');
    expect(within(nav).getByRole('link', { name: 'Disclaimer' })).toHaveAttribute('href', '/disclaimer');
  });
});

// @covers Login, auth
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import { AuthProvider } from '@/hooks/useAuth';
import Login from './Login';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { config: vi.fn(), login: vi.fn(), register: vi.fn(), refresh: vi.fn(), getProfile: vi.fn() },
}));

const user = { id: 'u1', email: 'a@b.com', createdAt: '2026-12-07T10:00:00.000Z' };
const profile = (onboardingComplete: boolean) =>
  ({ onboardingComplete }) as Awaited<ReturnType<typeof api.getProfile>>;

function Where() {
  const loc = useLocation();
  return <p data-testid="where">{loc.pathname}</p>;
}

function renderLogin(entry: string | { pathname: string; state?: unknown } = '/login') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[entry]}>
        <AuthProvider>
          <Routes>
            <Route path="/login" element={<Login />} />
            <Route path="*" element={<Where />} />
          </Routes>
        </AuthProvider>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

async function fill(email = 'a@b.com', password = 'Passw0rd!') {
  const u = userEvent.setup();
  await u.type(await screen.findByLabelText('Email'), email);
  await u.type(screen.getByLabelText('Password'), password);
  return u;
}

describe('Login', () => {
  beforeEach(() => {
    sessionStorage.clear();
    for (const fn of Object.values(api)) vi.mocked(fn).mockReset();
    vi.mocked(api.config).mockResolvedValue({ appName: 'Health', registrationMode: 'open' });
  });

  it('handles loading error and success', async () => {
    // loading: a skeleton while the config loads
    vi.mocked(api.config).mockReturnValue(new Promise(() => undefined));
    const first = renderLogin();
    expect(screen.getByRole('status', { name: /loading/i })).toBeInTheDocument();
    first.unmount();

    // error: the API message in an alert, and the form stays usable
    vi.mocked(api.config).mockResolvedValue({ appName: 'Health', registrationMode: 'open' });
    vi.mocked(api.login).mockRejectedValueOnce(
      new ApiError(401, 'INVALID_CREDENTIALS', 'Invalid email or password'),
    );
    renderLogin();
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    const u = await fill();
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect');
    expect(screen.getByRole('button', { name: 'Sign in' })).toBeEnabled();

    // success: token stored, redirect to / when onboarding is complete
    vi.mocked(api.login).mockResolvedValueOnce({ token: 'tok-1', user });
    vi.mocked(api.getProfile).mockResolvedValue(profile(true));
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/'));
    expect(screen.getByTestId('where').textContent).toBe('/');
    expect(sessionStorage.length).toBe(1);
    expect(api.login).toHaveBeenLastCalledWith({ email: 'a@b.com', password: 'Passw0rd!' });
  });

  it('goes to onboarding when it is not complete', async () => {
    vi.mocked(api.login).mockResolvedValue({ token: 'tok-1', user });
    vi.mocked(api.getProfile).mockResolvedValue(profile(false));
    renderLogin();
    const u = await fill();
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/onboarding'));
  });

  it('returns to the page that sent the visitor here', async () => {
    vi.mocked(api.login).mockResolvedValue({ token: 'tok-1', user });
    vi.mocked(api.getProfile).mockResolvedValue(profile(true));
    renderLogin({ pathname: '/login', state: { from: '/history' } });
    const u = await fill();
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByTestId('where')).toHaveTextContent('/history'));
  });

  it.each(['//evil.com', '/\\evil.com', 'https://evil.com', '/login', '/register'])(
    'ignores an unsafe or pointless return path %s',
    async (from) => {
      vi.mocked(api.login).mockResolvedValue({ token: 'tok-1', user });
      vi.mocked(api.getProfile).mockResolvedValue(profile(true));
      renderLogin({ pathname: '/login', state: { from } });
      const u = await fill();
      await u.click(screen.getByRole('button', { name: 'Sign in' }));
      await waitFor(() => expect(screen.getByTestId('where').textContent).toBe('/'));
    },
  );

  it('focuses the first invalid field after a failed validation', async () => {
    renderLogin();
    const u = userEvent.setup();
    await u.click(await screen.findByRole('button', { name: 'Sign in' }));
    expect(screen.getByLabelText('Email')).toHaveFocus();
    await u.type(screen.getByLabelText('Email'), 'a@b.com');
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByLabelText('Password')).toHaveFocus();
  });

  it('validates fields before calling the API and announces the errors', async () => {
    renderLogin();
    const u = await fill('not-an-email', 'short');
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findAllByRole('alert')).toHaveLength(2);
    expect(screen.getByLabelText('Email')).toHaveAttribute('aria-invalid', 'true');
    expect(api.login).not.toHaveBeenCalled();
  });

  it('shows field errors from a VALIDATION_ERROR and the rate-limit wait', async () => {
    vi.mocked(api.login).mockRejectedValueOnce(
      new ApiError(400, 'VALIDATION_ERROR', 'Request validation failed', [
        { path: '/email', message: 'Invalid email' },
      ]),
    );
    renderLogin();
    const u = await fill();
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByText('Invalid email')).toBeInTheDocument();

    vi.mocked(api.login).mockRejectedValueOnce(
      new ApiError(429, 'RATE_LIMITED', 'Too many requests', [{ retryAfterSeconds: 540 }]),
    );
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Too many attempts. Try again in 9 minutes');
  });

  it('disables the button while signing in and links to Register', async () => {
    vi.mocked(api.login).mockReturnValue(new Promise(() => undefined));
    renderLogin();
    const u = await fill();
    await u.click(screen.getByRole('button', { name: 'Sign in' }));
    expect(screen.getByRole('button', { name: /sign in/i })).toBeDisabled();
    expect(api.login).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('link', { name: 'Create an account' })).toHaveAttribute('href', '/register');
  });
});

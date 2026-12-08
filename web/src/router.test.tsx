// @covers Login, Today, History, Onboarding, auth
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { EXERCISES } from '@shared/exercises';
import { ToastProvider } from '@/components/ui';
import { routes } from './router';

vi.mock('@/api/client', async (orig) => {
  const actual = await orig<typeof import('@/api/client')>();
  return {
    ...actual,
    api: {
      healthz: vi.fn().mockResolvedValue({ status: 'ok' }),
      config: vi.fn().mockResolvedValue({ appName: 'Health', registrationMode: 'open' }),
      emailStart: vi.fn(),
      emailVerify: vi.fn(),
      refresh: vi.fn(),
      logout: vi.fn().mockResolvedValue(undefined),
      importGuest: vi.fn(),
      getProfile: vi.fn(),
      getActivePlan: vi.fn().mockRejectedValue(new actual.ApiError(404, 'NO_ACTIVE_PLAN', 'No plan')),
      coachStatus: vi.fn(),
    },
  };
});

const { api, ApiError } = await import('@/api/client');
const user = { id: 'u1', email: 'a@b.com', createdAt: '2026-12-07T10:00:00.000Z' };

/** The refresh cookie answers: signed in. */
function signIn() {
  vi.mocked(api.refresh).mockResolvedValue({ token: 't', user });
}
/** No refresh cookie: a guest. */
function asGuest() {
  vi.mocked(api.refresh).mockRejectedValue(new ApiError(401, 'UNAUTHENTICATED', 'Sign in'));
}

function at(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  render(
    <QueryClientProvider client={new QueryClient()}>
      {/* main.tsx wraps the app in ToastProvider; the routes need it too. */}
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
  return router;
}

describe('app shell and routes', () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
    vi.mocked(api.getProfile).mockResolvedValue({
      settings: {},
      safetyAcceptedAt: '2026-12-07T10:00:00.000Z',
      onboardingComplete: true,
    } as never);
    signIn();
  });

  it('shows the brand, the four nav items, the theme toggle and Sign out', async () => {
    at('/plan');
    expect(await screen.findByRole('heading', { level: 1, name: 'Plan' })).toBeInTheDocument();
    expect(screen.getAllByText('Health').length).toBeGreaterThan(0);
    for (const label of ['Today', 'Plan', 'History', 'Settings']) {
      expect(screen.getAllByRole('link', { name: label }).length).toBeGreaterThan(0);
    }
    expect(screen.getAllByRole('button', { name: /switch to (dark|light) theme/i }).length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByRole('button', { name: 'Sign out' }).length).toBeGreaterThan(0);
  });

  it('shows a not-found view for unknown routes', async () => {
    at('/nope');
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
  });

  it('shows a not-found view to guests with a Sign in link', async () => {
    asGuest();
    at('/nope');
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getAllByRole('link', { name: 'Sign in' })[0]).toHaveAttribute('href', '/login');
  });

  it('offers Today from the not-found view when signed in', async () => {
    at('/nope');
    await screen.findByRole('heading', { level: 1, name: 'Page not found' });
    expect(screen.getAllByRole('link', { name: 'Today' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('link', { name: 'Sign in' })).not.toBeInTheDocument();
  });

  it('sends a signed-in user from /login and /register to Today', async () => {
    for (const path of ['/login', '/register']) {
      at(path);
      expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
      cleanup();
    }
  });

  it('opens every screen to a guest: Today picks an exercise, History offers sign-in (CR-1.7, CR-1.8)', async () => {
    asGuest();
    at('/');
    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start workout' })).toBeInTheDocument();
    cleanup();
    at('/history');
    expect(await screen.findByRole('heading', { level: 1, name: 'History' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Sign in with email' })).toBeInTheDocument();
    expect(api.getProfile).not.toHaveBeenCalled();
  });

  it('serves Onboarding to a signed-in user who has not finished, and Today to one who has', async () => {
    const base = { settings: {}, safetyAcceptedAt: null, displayName: null } as never;
    vi.mocked(api.getProfile).mockResolvedValue({ ...(base as object), onboardingComplete: false } as never);
    vi.mocked(api.coachStatus).mockResolvedValue({
      runsOn: 'rules',
      label: 'Built-in rules',
      sendsDataToProvider: false,
    });
    at('/onboarding');
    expect(await screen.findByRole('heading', { level: 2, name: 'Safety notice' })).toBeInTheDocument();
    cleanup();
    vi.mocked(api.getProfile).mockResolvedValue({ ...(base as object), onboardingComplete: true } as never);
    at('/onboarding');
    expect(await screen.findByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
  });

  it('serves the email sign-in to guests at /login and /register', async () => {
    asGuest();
    const router = at('/register');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/login');
  });

  it('Sign out calls the API and returns to the guest Today', async () => {
    at('/plan');
    await screen.findByRole('heading', { level: 1, name: 'Plan' });
    await userEvent.click(screen.getAllByRole('button', { name: 'Sign out' })[0]!);
    expect(await screen.findByRole('heading', { name: 'Pick an exercise' })).toBeInTheDocument();
    expect(api.logout).toHaveBeenCalledTimes(1);
  });

  it('resolves the @shared alias to the five-exercise catalogue', () => {
    expect(EXERCISES.map((e) => e.id)).toEqual(['squat', 'pushup', 'lunge', 'glute_bridge', 'plank']);
  });
});

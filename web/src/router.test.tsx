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
      login: vi.fn(),
      register: vi.fn(),
      refresh: vi.fn(),
      getProfile: vi.fn(),
      getActivePlan: vi.fn().mockRejectedValue(new actual.ApiError(404, 'NO_ACTIVE_PLAN', 'No plan')),
      coachStatus: vi.fn(),
    },
  };
});

function signIn() {
  sessionStorage.setItem(
    'pulsewise.session',
    JSON.stringify({ token: 't', signedInAt: Date.now(), refreshedAt: Date.now() }),
  );
}

function at(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      {/* main.tsx wraps the app in ToastProvider; the routes need it too. */}
      <ToastProvider>
        <RouterProvider router={router} />
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('app shell and routes', () => {
  beforeEach(() => {
    sessionStorage.clear();
    signIn();
  });

  it('shows the brand, the four nav items, the theme toggle and Log out', async () => {
    at('/plan');
    expect(await screen.findByRole('heading', { level: 1, name: 'Plan' })).toBeInTheDocument();
    expect(screen.getAllByText('Health').length).toBeGreaterThan(0);
    for (const label of ['Today', 'Plan', 'History', 'Settings']) {
      expect(screen.getAllByRole('link', { name: label }).length).toBeGreaterThan(0);
    }
    expect(screen.getAllByRole('button', { name: /switch to (dark|light) theme/i }).length).toBeGreaterThan(
      0,
    );
    expect(screen.getAllByRole('button', { name: 'Log out' }).length).toBeGreaterThan(0);
  });

  it('shows a not-found view for unknown routes', async () => {
    at('/nope');
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
  });

  it('shows a not-found view to signed-out visitors without redirecting them', async () => {
    sessionStorage.clear();
    at('/nope');
    expect(await screen.findByRole('heading', { level: 1, name: 'Page not found' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Sign in' })).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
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

  it('redirects signed-out visitors from protected routes to Sign in', async () => {
    sessionStorage.clear();
    at('/history');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    sessionStorage.clear();
    at('/onboarding');
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
  });

  it('serves Onboarding to a signed-in user who has not finished, and Today to one who has', async () => {
    const { api } = await import('@/api/client');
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

  it('serves Login and Register to visitors', async () => {
    sessionStorage.clear();
    at('/register');
    expect(await screen.findByRole('heading', { level: 1, name: 'Create account' })).toBeInTheDocument();
  });

  it('Log out clears the session and goes to Sign in', async () => {
    at('/plan');
    await screen.findByRole('heading', { level: 1, name: 'Plan' });
    await userEvent.click(screen.getAllByRole('button', { name: 'Log out' })[0]!);
    expect(await screen.findByRole('heading', { level: 1, name: 'Sign in' })).toBeInTheDocument();
    expect(sessionStorage.getItem('pulsewise.session')).toBeNull();
  });

  it('resolves the @shared alias to the five-exercise catalogue', () => {
    expect(EXERCISES.map((e) => e.id)).toEqual(['squat', 'pushup', 'lunge', 'glute_bridge', 'plank']);
  });
});

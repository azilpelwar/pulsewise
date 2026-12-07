import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { RouterProvider, createMemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { EXERCISES } from '@shared/exercises';
import { routes } from './router';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { healthz: vi.fn().mockResolvedValue({ status: 'ok' }) },
}));

function at(path: string) {
  const router = createMemoryRouter(routes, { initialEntries: [path] });
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
}

describe('app shell and routes', () => {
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

  it('resolves the @shared alias to the five-exercise catalogue', () => {
    expect(EXERCISES.map((e) => e.id)).toEqual(['squat', 'pushup', 'lunge', 'glute_bridge', 'plank']);
  });
});

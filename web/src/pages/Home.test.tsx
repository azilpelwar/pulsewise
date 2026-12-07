import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import Home from './Home';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { healthz: vi.fn() },
}));

function renderHome() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter>
        <Home />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Home', () => {
  beforeEach(() => {
    vi.mocked(api.healthz).mockReset();
  });

  it('shows a loading state while the API is checked', () => {
    vi.mocked(api.healthz).mockReturnValue(new Promise(() => undefined));
    renderHome();
    expect(screen.getByRole('heading', { level: 1, name: 'Today' })).toBeInTheDocument();
    expect(screen.getByRole('status', { name: /checking the api/i })).toBeInTheDocument();
  });

  it('shows the error message with a retry button', async () => {
    vi.mocked(api.healthz).mockRejectedValue(new ApiError(500, 'INTERNAL', 'Something went wrong'));
    renderHome();
    expect(await screen.findByRole('alert')).toHaveTextContent('Something went wrong');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('shows API: ok on success', async () => {
    vi.mocked(api.healthz).mockResolvedValue({ status: 'ok' });
    renderHome();
    expect(await screen.findByText('ok')).toBeInTheDocument();
    expect(screen.getByText(/API:/)).toBeInTheDocument();
  });
});

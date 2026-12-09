// @covers Landing
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it } from 'vitest';
import { GUEST_KEY } from '@/data/guestStore';
import Landing, { PRIVACY_LINE } from './Landing';

function renderLanding() {
  return render(
    <MemoryRouter>
      <Landing />
    </MemoryRouter>,
  );
}

function storeGuestWorkouts(n: number) {
  const sessions = Array.from({ length: n }, (_, i) => ({
    id: `00000000-0000-4000-8000-00000000000${i}`,
    status: 'completed',
    blocks: [{ exerciseId: 'squat', sets: 1, targetReps: 8, restSeconds: 60 }],
    sets: [],
    startedAt: '2026-12-08T10:00:00.000Z',
    completedAt: '2026-12-08T10:10:00.000Z',
    summary: null,
  }));
  localStorage.setItem(
    GUEST_KEY,
    JSON.stringify({ version: 1, safety: null, profile: null, settings: {}, sessions }),
  );
}

describe('Landing (CR-2.2)', () => {
  beforeEach(() => localStorage.clear());

  it('says what the app does, shows rep counting, the privacy line and the way in', () => {
    renderLanding();
    expect(screen.getByRole('heading', { level: 1, name: 'Pulsewise' })).toBeInTheDocument();
    expect(screen.getByText(/counts your reps, checks your form/)).toBeInTheDocument();
    const img = screen.getByRole('img', { name: /workout screen counting squats/i });
    expect(img.getAttribute('src')).toMatch(/rep-counting/);
    expect(screen.getByRole('heading', { level: 2, name: PRIVACY_LINE })).toBeInTheDocument();
    expect(PRIVACY_LINE).toBe(
      'Video never leaves your browser; only numbers and the text of spoken answers reach the server',
    );
    expect(screen.getByRole('heading', { level: 2, name: 'How it works' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Start a workout' })).toHaveAttribute('href', '/start');
    expect(screen.getByRole('link', { name: 'Sign in' })).toHaveAttribute('href', '/login');
    expect(screen.getByRole('link', { name: 'What is stored' })).toHaveAttribute('href', '/privacy');
    expect(screen.getByRole('link', { name: 'Read the disclaimer' })).toHaveAttribute('href', '/disclaimer');
    // Registration is open to everyone (CR-1.19): no invite request.
    expect(screen.queryByText(/invite/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
  });

  it('offers Continue to a visitor with workouts in this browser', () => {
    storeGuestWorkouts(2);
    renderLanding();
    expect(screen.getByRole('link', { name: 'Continue' })).toHaveAttribute('href', '/start');
    expect(screen.queryByRole('link', { name: 'Start a workout' })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('2 workouts are saved in this browser.');
  });

  it('uses the singular for one saved workout', () => {
    storeGuestWorkouts(1);
    renderLanding();
    expect(screen.getByRole('status')).toHaveTextContent('One workout is saved in this browser.');
  });
});

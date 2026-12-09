// @covers Privacy
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import Privacy from './Privacy';

describe('Privacy (CR-2.3)', () => {
  it('lists what is stored, says no video or images are sent, and how to delete the account', () => {
    render(
      <MemoryRouter>
        <Privacy />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Privacy' })).toBeInTheDocument();
    expect(
      screen.getByRole('heading', {
        level: 2,
        name: 'Video never leaves your browser; only numbers and the text of spoken answers reach the server',
      }),
    ).toBeInTheDocument();
    expect(screen.getByText(/No video, image or audio recording is sent/)).toBeInTheDocument();
    for (const term of ['Account', 'Profile', 'Safety answers', 'Plans', 'Workouts', 'Sign-in']) {
      expect(screen.getByText(term, { selector: 'dt' })).toBeInTheDocument();
    }
    expect(screen.getByText(/your effort \(1 to 10\), your pain answer/)).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'Without an account' })).toBeInTheDocument();
    expect(
      screen.getByText(/speech recognition audio is processed by the browser vendor/),
    ).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'How to delete your account' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Settings' })).toHaveAttribute('href', '/settings');
  });
});

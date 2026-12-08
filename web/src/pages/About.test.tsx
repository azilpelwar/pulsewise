// @covers About
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import About from './About';

describe('About (CR-2.3)', () => {
  it('says what it is, that it is a personal non-commercial project, and who made it', () => {
    render(
      <MemoryRouter>
        <About />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'About' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'What Pulsewise is' })).toBeInTheDocument();
    expect(screen.getByText(/personal, non-commercial project made by Ankur Zilpelwar/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'zilpelwar.com' })).toHaveAttribute(
      'href',
      'https://zilpelwar.com',
    );
    for (const [name, href] of [
      ['Privacy', '/privacy'],
      ['Disclaimer', '/disclaimer'],
      ['Credits', '/credits'],
    ]) {
      expect(screen.getByRole('link', { name })).toHaveAttribute('href', href);
    }
  });
});

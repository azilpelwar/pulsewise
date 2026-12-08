// @covers Disclaimer, Onboarding
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import { SAFETY_POINTS } from '@/content/safety';
import Disclaimer from './Disclaimer';

describe('Disclaimer (CR-2.3)', () => {
  it('shows the onboarding safety notice, from the same source as onboarding', () => {
    render(
      <MemoryRouter>
        <Disclaimer />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Disclaimer' })).toBeInTheDocument();
    const list = within(screen.getByRole('region', { name: 'Safety notice' })).getByRole('list');
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([...SAFETY_POINTS]);
    // The three FR-2 points: not medical advice, stop on pain, check with a professional.
    expect(SAFETY_POINTS.join(' ')).toMatch(/not medical advice/);
    expect(SAFETY_POINTS.join(' ')).toMatch(/Stop exercising if you feel pain/);
    expect(SAFETY_POINTS.join(' ')).toMatch(/doctor or other health professional/);
  });
});

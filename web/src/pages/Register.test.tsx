// @covers Register, Login
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import Register from './Register';

function Where() {
  return <p data-testid="where">{useLocation().pathname}</p>;
}

describe('Register', () => {
  it('sends /register to /login: one email flow signs in or creates the account (CR-1.3)', () => {
    render(
      <MemoryRouter initialEntries={['/register']}>
        <Routes>
          <Route path="/register" element={<Register />} />
          <Route path="*" element={<Where />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(screen.getByTestId('where')).toHaveTextContent('/login');
  });
});

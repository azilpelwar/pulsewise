// @covers Credits
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it } from 'vitest';
import manifest from '@/vision/mediapipe.manifest.json';
import Credits, { THIRD_PARTY_LICENSES_URL } from './Credits';

describe('Credits (CR-2.3)', () => {
  it('credits the MediaPipe pose model with its Apache 2.0 notice, the font and the icons', () => {
    render(
      <MemoryRouter>
        <Credits />
      </MemoryRouter>,
    );
    expect(screen.getByRole('heading', { level: 1, name: 'Credits' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: 'MediaPipe Pose Landmarker' })).toBeInTheDocument();
    expect(
      screen.getByText(new RegExp(`MediaPipe Tasks Vision ${manifest.tasksVisionVersion}`)),
    ).toBeInTheDocument();
    const notice = screen.getByLabelText('MediaPipe licence notice');
    expect(notice).toHaveTextContent('Copyright 2022-2023 The MediaPipe Authors.');
    expect(notice).toHaveTextContent('Licensed under the Apache License, Version 2.0');
    expect(notice).toHaveTextContent('http://www.apache.org/licenses/LICENSE-2.0');
    expect(screen.getByText(/SIL Open Font License, Version 1.1/)).toBeInTheDocument();
    expect(screen.getByText(/Line Awesome by Icons8, licensed MIT/)).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'the third-party licences file' })).toHaveAttribute(
      'href',
      THIRD_PARTY_LICENSES_URL,
    );
  });
});

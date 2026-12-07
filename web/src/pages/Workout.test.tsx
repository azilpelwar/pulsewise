// @covers Workout, sessions, exercises, vision-core
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import type { SessionDetail } from '@/api/types';
import Workout from './Workout';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { getSession: vi.fn(), getExercises: vi.fn() },
}));
// The pose model is never loaded in component tests (jsdom has no WebAssembly GPU or video decoding).
vi.mock('@/vision/landmarker', () => ({
  createPoseDetector: vi.fn(() => new Promise(() => undefined)),
}));

const session: SessionDetail = {
  id: 's-1',
  planId: 'p-1',
  week: 1,
  sessionIndex: 0,
  status: 'in_progress',
  blocks: [
    { exerciseId: 'squat', sets: 3, targetReps: 10, restSeconds: 60 },
    { exerciseId: 'plank', sets: 2, targetSeconds: 30, restSeconds: 60 },
  ],
  startedAt: '2026-12-07T10:00:00.000Z',
  completedAt: null,
  sets: [],
  summary: null,
};
const exercises = {
  items: [
    { id: 'squat', name: 'Bodyweight squat' },
    { id: 'plank', name: 'Plank' },
  ],
};

const getUserMedia = vi.fn();
function setEnv({ secure = true, width = 1280, mediaDevices = true } = {}) {
  Object.defineProperty(window, 'isSecureContext', { value: secure, configurable: true });
  Object.defineProperty(window, 'innerWidth', { value: width, configurable: true });
  Object.defineProperty(navigator, 'mediaDevices', {
    value: mediaDevices ? { getUserMedia } : undefined,
    configurable: true,
  });
}

function renderWorkout() {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={['/workout/s-1']}>
        <Routes>
          <Route path="/workout/:sessionId" element={<Workout />} />
          <Route path="/" element={<p>Today page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue(undefined);
  getUserMedia.mockReset();
  vi.mocked(api.getSession).mockResolvedValue(session);
  vi.mocked(api.getExercises).mockResolvedValue(exercises as never);
  setEnv();
});
afterEach(() => vi.clearAllMocks());

const domError = (name: string) => Object.assign(new Error(name), { name });

describe('Workout shell', () => {
  it('maps each getUserMedia error to its message', async () => {
    const cases: [string, RegExp][] = [
      ['NotAllowedError', /Camera access is blocked.*camera icon.*site settings/is],
      ['NotFoundError', /No camera found.*Connect a webcam/is],
      ['NotReadableError', /in use by another app.*Close/is],
    ];
    for (const [name, message] of cases) {
      getUserMedia.mockRejectedValueOnce(domError(name));
      const { unmount } = renderWorkout();
      await userEvent.click(await screen.findByRole('button', { name: 'Start camera' }));
      expect(await screen.findByRole('alert')).toHaveTextContent(message);
      // After a failure the user can try again, and nothing is left requesting.
      expect(screen.getByRole('button', { name: 'Start camera' })).toBeEnabled();
      unmount();
    }

    // No getUserMedia at all in a secure context: an unsupported browser.
    setEnv({ mediaDevices: false });
    const { unmount } = renderWorkout();
    await userEvent.click(await screen.findByRole('button', { name: 'Start camera' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      /browser can.t use the camera.*Chrome or Edge/is,
    );
    expect(getUserMedia).toHaveBeenCalledTimes(3);
    unmount();
  });

  it('asks for the camera only when Start camera is pressed', async () => {
    getUserMedia.mockReturnValue(new Promise(() => undefined));
    renderWorkout();
    const start = await screen.findByRole('button', { name: 'Start camera' });
    expect(getUserMedia).not.toHaveBeenCalled();
    await userEvent.click(start);
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: false }));
    expect(await screen.findByText('Waiting for camera permission…')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start camera' })).toBeDisabled();
  });

  it('never calls getUserMedia in an insecure context and shows the URL', async () => {
    setEnv({ secure: false });
    renderWorkout();
    expect(await screen.findByRole('alert')).toHaveTextContent('Camera needs a secure (HTTPS) connection');
    expect(screen.getByRole('alert')).toHaveTextContent(window.location.href);
    expect(screen.queryByRole('button', { name: 'Start camera' })).not.toBeInTheDocument();
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('shows only the laptop-needed message below 768 px', async () => {
    setEnv({ width: 375 });
    renderWorkout();
    expect(await screen.findByText('Workouts need a laptop or desktop camera in v1')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start camera' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 1, name: 'Workout' })).toBeInTheDocument();
  });

  it('shows the exercise, the set and a way back, and stops the tracks when it unmounts', async () => {
    const track = {
      readyState: 'live',
      stop: vi.fn(() => void (track.readyState = 'ended')),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    getUserMedia.mockResolvedValue({ getTracks: () => [track] });
    const { unmount } = renderWorkout();
    expect(await screen.findByText('Bodyweight squat')).toBeInTheDocument();
    expect(screen.getByText('Set 1 of 3')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Start camera' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Stop camera' })).toBeInTheDocument());
    unmount();
    expect(track.stop).toHaveBeenCalledTimes(1);
    expect(track.readyState).toBe('ended');
  });

  it('moves keyboard focus to Stop camera once the camera is live', async () => {
    const track = {
      readyState: 'live',
      stop: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    getUserMedia.mockResolvedValue({ getTracks: () => [track] });
    renderWorkout();
    await userEvent.click(await screen.findByRole('button', { name: 'Start camera' }));
    const stop = await screen.findByRole('button', { name: 'Stop camera' });
    await waitFor(() => expect(stop).toHaveFocus());
  });

  it('leaves for Today with Leave workout', async () => {
    renderWorkout();
    await userEvent.click(await screen.findByRole('button', { name: 'Leave workout' }));
    expect(await screen.findByText('Today page')).toBeInTheDocument();
  });

  it('shows a skeleton while the session loads and the API message when it fails', async () => {
    vi.mocked(api.getSession).mockReturnValueOnce(new Promise(() => undefined));
    const first = renderWorkout();
    expect(screen.getByRole('status', { name: 'Loading workout' })).toBeInTheDocument();
    first.unmount();

    vi.mocked(api.getSession).mockRejectedValueOnce(new ApiError(404, 'NOT_FOUND', 'Session not found'));
    renderWorkout();
    expect(await screen.findByRole('alert')).toHaveTextContent('Session not found');
    expect(screen.getByRole('button', { name: 'Leave workout' })).toBeInTheDocument();
  });
});

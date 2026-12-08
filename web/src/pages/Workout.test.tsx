// @covers Workout, sessions, exercises, vision-core
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api, setAuthToken } from '@/api/client';
import type { Profile, Recommendation, SessionDetail } from '@/api/types';
import { PendingSets, pendingSets } from '@/vision/pendingSets';
import Workout from './Workout';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: {
    getSession: vi.fn(),
    getExercises: vi.fn(),
    getProfile: vi.fn(),
    saveProfile: vi.fn(),
    logSet: vi.fn(),
    nextSet: vi.fn(),
    completeSession: vi.fn(),
  },
}));
// The set engine is covered by its own tests: here it is a stand-in that counts four reps as soon as the set starts.
const fake = vi.hoisted(() => ({ engines: [] as { options: Record<string, unknown> }[] }));
vi.mock('@/components/workout/setEngine', () => {
  const summary = {
    exerciseId: 'squat',
    repsDone: 4,
    partialReps: 0,
    repsLeft: null,
    repsRight: null,
    holdSeconds: 0,
    avgRepMs: 2000,
    reps: Array.from({ length: 4 }, () => ({ durationMs: 2000, minAngle: 90, maxAngle: 170, rules: [] })),
    topFormIssue: null,
  };
  const base = {
    phase: 'idle',
    status: 'running',
    version: 0,
    setup: null,
    calibrationMs: 0,
    reps: 0,
    partialReps: 0,
    sides: null,
    holdMs: 0,
    holdState: null,
    angle: null,
    visibility: null,
    pauseReason: null,
    stopCue: null,
    autoEndPending: false,
    endReason: null,
    summary: null,
    cue: null,
    failing: [],
  };
  class FakeEngine {
    snapshot = { ...base };
    constructor(public options: Record<string, unknown>) {
      fake.engines.push(this);
    }
    private set(patch: Record<string, unknown>) {
      this.snapshot = { ...this.snapshot, ...patch, version: this.snapshot.version + 1 };
    }
    begin() {
      this.set({ phase: 'counting', reps: 4 });
    }
    frame() {
      return { ghost: null, failing: [] };
    }
    endSet() {
      if (this.snapshot.phase !== 'ended') this.set({ phase: 'ended', endReason: 'user', summary });
    }
    pause() {}
    resume() {}
    continueSet() {}
    confirmAutoEnd() {}
    cancel() {
      this.set({ phase: 'idle' });
    }
    setRepVoice() {}
  }
  return { SetEngine: FakeEngine };
});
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
          <Route path="/sessions/:id" element={<p>Summary page</p>} />
          <Route path="/" element={<p>Today page</p>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

const profile: Profile = {
  displayName: 'Sam',
  experience: 'beginner',
  goal: 'general_fitness',
  daysPerWeek: 3,
  sessionMinutes: 30,
  heightCm: null,
  weightKg: null,
  // The click flow (voice input off); the voice-first workout has its own tests below.
  settings: { voiceInput: { enabled: false } },
  safetyAcceptedAt: '2026-12-01T00:00:00.000Z',
  onboardingComplete: true,
};

beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function () {
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
  fake.engines.length = 0;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  localStorage.clear();
  vi.mocked(api.getProfile).mockResolvedValue(profile);
  vi.mocked(api.saveProfile).mockResolvedValue(profile);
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
    await screen.findByText('Set 1 of 3'); // the session has loaded: the bar is not replaced while the click lands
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

/** A camera whose single track can be unplugged by the test. */
function liveCamera() {
  const handlers: Record<string, () => void> = {};
  const track = {
    readyState: 'live',
    stop: vi.fn(() => void (track.readyState = 'ended')),
    addEventListener: vi.fn((type: string, cb: () => void) => void (handlers[type] = cb)),
    removeEventListener: vi.fn(),
  };
  getUserMedia.mockResolvedValue({ getTracks: () => [track] });
  return { track, unplug: () => handlers.ended?.() };
}
const recommendation: Recommendation = {
  action: 'continue',
  targetReps: 11,
  restSeconds: 60,
  message: 'Nice control. One more rep next set.',
  clamped: false,
  clampedBy: [],
  source: 'rules',
};
async function startSet() {
  await userEvent.click(await screen.findByRole('button', { name: 'Start camera' }));
  await userEvent.click(await screen.findByRole('button', { name: 'Start set' }));
  expect(await screen.findByText('4')).toBeInTheDocument(); // the rep count from the engine
}
async function giveFeedback(rpe = '6', pain = 'None') {
  const dialog = await screen.findByRole('dialog', { name: 'Set done' });
  await userEvent.click(within(dialog).getByRole('radio', { name: new RegExp(`^${rpe} `) }));
  await userEvent.click(within(dialog).getByRole('radio', { name: pain }));
  await userEvent.click(within(dialog).getByRole('button', { name: 'Continue' }));
  return dialog;
}

describe('Workout set flow', () => {
  it('handles a disconnected camera', async () => {
    const cam = liveCamera();
    vi.mocked(api.logSet).mockResolvedValue({} as never);
    vi.mocked(api.nextSet).mockResolvedValue(recommendation);
    renderWorkout();
    await startSet();

    act(() => cam.unplug());
    expect(await screen.findByText('Camera disconnected')).toBeInTheDocument();
    // The set is still there: it can be ended and saved.
    await userEvent.click(screen.getByRole('button', { name: 'End set' }));
    const dialog = await giveFeedback();
    expect(api.logSet).toHaveBeenCalledWith(
      's-1',
      expect.objectContaining({
        exerciseId: 'squat',
        setNumber: 1,
        targetReps: 10,
        repsDone: 4,
        rpe: 6,
        pain: 'none',
      }),
    );
    expect(await within(dialog).findByText(recommendation.message)).toBeInTheDocument();
  });

  it('keeps a set that could not be saved, shows the retry banner and saves it when the server is back', async () => {
    liveCamera();
    vi.mocked(api.logSet).mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'Could not reach the server.'));
    vi.mocked(api.nextSet).mockResolvedValue(recommendation);
    renderWorkout();
    await startSet();
    await userEvent.click(screen.getByRole('button', { name: 'End set' }));
    const dialog = await giveFeedback();
    expect(await within(dialog).findByRole('alert')).toHaveTextContent(/kept on this device/i);
    expect(new PendingSets().count).toBe(1);
    expect(api.nextSet).not.toHaveBeenCalled();

    vi.mocked(api.logSet).mockResolvedValue({} as never);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Try again' }));
    expect(await within(dialog).findByText(recommendation.message)).toBeInTheDocument();
    expect(pendingSets.count).toBe(0);
  });

  it('sends the saved set back to the server on its own when the browser comes online', async () => {
    liveCamera();
    vi.mocked(api.logSet).mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    renderWorkout();
    await startSet();
    await userEvent.click(screen.getByRole('button', { name: 'End set' }));
    const dialog = await giveFeedback();
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Continue without saving now' }));
    expect(await screen.findByText(/1 set waiting to be saved/i)).toBeInTheDocument();

    vi.mocked(api.logSet).mockResolvedValue({} as never);
    act(() => void window.dispatchEvent(new Event('online')));
    await waitFor(() => expect(screen.queryByText(/waiting to be saved/i)).not.toBeInTheDocument());
    expect(pendingSets.count).toBe(0);
  });

  it('counts SET_EXISTS as saved and says so when the server drops a set', async () => {
    liveCamera();
    vi.mocked(api.logSet).mockRejectedValueOnce(new ApiError(409, 'SET_EXISTS', 'Already saved'));
    vi.mocked(api.nextSet).mockResolvedValue(recommendation);
    renderWorkout();
    await startSet();
    await userEvent.click(screen.getByRole('button', { name: 'End set' }));
    const dialog = await giveFeedback();
    expect(await within(dialog).findByText(recommendation.message)).toBeInTheDocument();
    expect(pendingSets.count).toBe(0);
  });

  it('shows the plan intro, rests between sets and finishes into the summary', async () => {
    liveCamera();
    vi.mocked(api.getSession).mockResolvedValue({
      ...session,
      blocks: [{ exerciseId: 'squat', sets: 1, targetReps: 10, restSeconds: 30 }],
    });
    vi.mocked(api.logSet).mockResolvedValue({} as never);
    vi.mocked(api.completeSession).mockResolvedValue({ ...session, status: 'completed' });
    renderWorkout();
    // FR-39: the intro comes before the camera and the first set.
    expect(await screen.findByRole('heading', { name: /Get ready/ })).toBeInTheDocument();
    await startSet();
    await userEvent.click(screen.getByRole('button', { name: 'End set' }));
    const dialog = await giveFeedback();
    // A single-set plan has no next set: no coach call, and the way forward is Finish.
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Finish workout' }));
    expect(api.nextSet).not.toHaveBeenCalled();
    await userEvent.click(await screen.findByRole('button', { name: 'Finish workout' }));
    expect(api.completeSession).toHaveBeenCalledWith('s-1');
    expect(await screen.findByText('Summary page')).toBeInTheDocument();
  });

  it('asks for the stop message, not targets, after pain, and moves to the next exercise', async () => {
    liveCamera();
    vi.mocked(api.logSet).mockResolvedValue({} as never);
    vi.mocked(api.nextSet).mockResolvedValue({
      action: 'stop_exercise',
      message: 'Rest now. Do not continue this exercise today.',
      clamped: true,
      clampedBy: ['pain_stop'],
      source: 'rules',
    });
    renderWorkout();
    await startSet();
    await userEvent.click(screen.getByRole('button', { name: 'End set' }));
    const dialog = await giveFeedback('7', 'Pain');
    expect(await within(dialog).findByText(/Do not continue this exercise today/)).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole('button', { name: /Start rest|Continue/ }));
    // Rest, then the next exercise (plank) with its own intro.
    await userEvent.click(await screen.findByRole('button', { name: /Skip rest|Start next set/ }));
    expect(await screen.findByRole('heading', { name: /Get ready: Plank/ })).toBeInTheDocument();
  });

  it('retries a waiting set on its own with growing waits and saves it without user action', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      liveCamera();
      vi.mocked(api.logSet).mockRejectedValue(new ApiError(503, 'UNAVAILABLE', 'down'));
      renderWorkout();
      await startSet();
      await userEvent.click(screen.getByRole('button', { name: 'End set' }));
      const dialog = await giveFeedback();
      await userEvent.click(
        await within(dialog).findByRole('button', { name: 'Continue without saving now' }),
      );
      expect(pendingSets.count).toBe(1);

      const calls = () => vi.mocked(api.logSet).mock.calls.length;
      const before = calls();
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(calls()).toBe(before + 1); // first retry after 5 s: 503 again
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(calls()).toBe(before + 1); // the wait doubled to 10 s
      vi.mocked(api.logSet).mockResolvedValue({} as never);
      await act(() => vi.advanceTimersByTimeAsync(5_000));
      expect(calls()).toBe(before + 2);
      expect(pendingSets.count).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not touch another user's queued sets", async () => {
    const payload = (sub: string) => `h.${btoa(JSON.stringify({ sub })).replace(/=+$/, '')}.s`;
    setAuthToken(payload('user-a'));
    const set = { exerciseId: 'squat', setNumber: 1 } as never;
    pendingSets.add('s-a', set);
    setAuthToken(payload('user-b'));
    vi.mocked(api.logSet).mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Session not found'));
    renderWorkout();
    await screen.findByRole('button', { name: 'Start camera' });
    expect(api.logSet).not.toHaveBeenCalled();
    setAuthToken(payload('user-a'));
    expect(pendingSets.list('s-a')).toHaveLength(1);
    setAuthToken(null);
  });

  it('shows the drop message when Finish sends a queued set the server refuses', async () => {
    liveCamera();
    vi.mocked(api.getSession).mockResolvedValue({
      ...session,
      blocks: [{ exerciseId: 'squat', sets: 1, targetReps: 10, restSeconds: 30 }],
    });
    vi.mocked(api.logSet).mockRejectedValueOnce(new ApiError(0, 'NETWORK', 'offline'));
    renderWorkout();
    await startSet();
    await userEvent.click(screen.getByRole('button', { name: 'End set' }));
    const dialog = await giveFeedback();
    await userEvent.click(await within(dialog).findByRole('button', { name: 'Continue without saving now' }));
    vi.mocked(api.logSet).mockRejectedValue(new ApiError(422, 'VALIDATION', 'Set is not valid'));
    await userEvent.click(await screen.findByRole('button', { name: 'Finish workout' }));
    expect(await screen.findByText(/This set could not be saved: Set is not valid/)).toBeInTheDocument();
    expect(api.completeSession).not.toHaveBeenCalled();
  });
});

/** A speechSynthesis that records what is said and ends each utterance at once. */
function stubSpeech() {
  const spoken: string[] = [];
  class Utterance extends EventTarget {
    volume = 1;
    voice: unknown = null;
    constructor(public text: string) {
      super();
    }
  }
  vi.stubGlobal('SpeechSynthesisUtterance', Utterance);
  const synth = {
    speaking: false,
    pending: false,
    speak: vi.fn((u: Utterance) => {
      spoken.push(u.text);
      setTimeout(() => u.dispatchEvent(new Event('end')), 0);
    }),
    cancel: vi.fn(),
    getVoices: () => [],
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
  };
  Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
  return spoken;
}

describe('voice-first workout', () => {
  afterEach(() => {
    Reflect.deleteProperty(window, 'speechSynthesis');
    vi.unstubAllGlobals();
  });

  it('falls back to buttons without speech recognition', async () => {
    vi.mocked(api.getProfile).mockResolvedValue({ ...profile, settings: {} });
    const spoken = stubSpeech();
    liveCamera();
    vi.mocked(api.logSet).mockResolvedValue({} as never);
    vi.mocked(api.nextSet).mockResolvedValue(recommendation);
    renderWorkout();

    // One tap: camera and microphone together, and the set starts by itself (no Start set).
    await userEvent.click(await screen.findByRole('button', { name: 'Start workout' }));
    expect(getUserMedia).toHaveBeenCalledWith(expect.objectContaining({ audio: true }));
    expect(await screen.findByText('4')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Start set' })).not.toBeInTheDocument();
    // jsdom has no SpeechRecognition: the panel says the coach cannot listen.
    expect(screen.getByText(/This browser cannot listen/)).toBeInTheDocument();

    await userEvent.click(screen.getByRole('button', { name: 'End set' }));
    // No feedback form: the prompt is spoken and shown with its choices as buttons.
    expect(screen.queryByRole('dialog', { name: 'Set done' })).not.toBeInTheDocument();
    const coach = await screen.findByRole('region', { name: 'Coach question' });
    const ask = 'You did 4 reps. How hard was that, from 1 to 10?';
    expect(within(coach).getByRole('status')).toHaveTextContent(ask);
    await waitFor(() => expect(spoken).toContain(ask));

    await userEvent.click(within(coach).getByRole('button', { name: '7' }));
    expect(await within(coach).findByText('Any pain?')).toBeInTheDocument();
    await userEvent.click(within(coach).getByRole('button', { name: 'Mild discomfort' }));
    await waitFor(() =>
      expect(api.logSet).toHaveBeenCalledWith(
        's-1',
        expect.objectContaining({ setNumber: 1, repsDone: 4, rpe: 7, pain: 'mild_discomfort' }),
      ),
    );
    expect(await within(coach).findByText(recommendation.message)).toBeInTheDocument();
    await waitFor(() => expect(spoken).toContain(recommendation.message));

    await userEvent.click(await within(coach).findByRole('button', { name: 'Another set' }));
    // Rest, which continues by itself when it is over.
    expect(await screen.findByRole('timer')).toBeInTheDocument();
    expect(spoken.some((t) => /^Rest \d+ seconds/.test(t))).toBe(true);
  });

  it('keeps the camera and switches to buttons with a message when the microphone is refused', async () => {
    vi.mocked(api.getProfile).mockResolvedValue({ ...profile, settings: {} });
    stubSpeech();
    const track = {
      readyState: 'live',
      stop: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    };
    getUserMedia
      .mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }))
      .mockResolvedValueOnce({ getTracks: () => [track] });
    renderWorkout();
    await userEvent.click(await screen.findByRole('button', { name: 'Start workout' }));
    expect(await screen.findByText(/microphone is blocked or missing/)).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Stop camera' })).toBeInTheDocument();
  });

  /** A SpeechRecognition the test speaks into. */
  function stubRecognition() {
    const rec = {
      current: null as null | {
        onresult: ((e: unknown) => void) | null;
        running: boolean;
      },
    };
    class Rec {
      lang = '';
      continuous = false;
      interimResults = false;
      onresult: ((e: unknown) => void) | null = null;
      onerror: ((e: { error: string }) => void) | null = null;
      onend: (() => void) | null = null;
      running = false;
      constructor() {
        rec.current = this;
      }
      start() {
        this.running = true;
      }
      stop() {
        this.running = false;
      }
      abort() {
        this.running = false;
        queueMicrotask(() => this.onend?.());
      }
    }
    vi.stubGlobal('SpeechRecognition', Rec);
    Object.defineProperty(window, 'SpeechRecognition', { value: Rec, configurable: true });
    const say = (text: string) =>
      act(() => rec.current?.onresult?.({ resultIndex: 0, results: [[{ transcript: text }]] }));
    return { say, rec };
  }

  it('saves the set with pain when "it hurts" is heard at the effort question (FR-31)', async () => {
    vi.mocked(api.getProfile).mockResolvedValue({ ...profile, settings: {} });
    const spoken = stubSpeech();
    const mic = stubRecognition();
    liveCamera();
    vi.mocked(api.logSet).mockResolvedValue({} as never);
    vi.mocked(api.nextSet).mockResolvedValue(recommendation);
    try {
      renderWorkout();
      await userEvent.click(await screen.findByRole('button', { name: 'Start workout' }));
      expect(await screen.findByText('4')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'End set' }));
      const ask = 'You did 4 reps. How hard was that, from 1 to 10?';
      await waitFor(() => expect(spoken).toContain(ask));
      await waitFor(() => expect(mic.rec.current?.running).toBe(true));
      await mic.say('it hurts');
      await waitFor(() =>
        expect(api.logSet).toHaveBeenCalledWith(
          's-1',
          expect.objectContaining({ setNumber: 1, repsDone: 4, pain: 'pain', rpe: 10 }),
        ),
      );
      expect(api.logSet).toHaveBeenCalledTimes(1);
    } finally {
      Reflect.deleteProperty(window, 'SpeechRecognition');
    }
  });

  it('keeps the counted reps when "stop" is said in the middle of the questions', async () => {
    vi.mocked(api.getProfile).mockResolvedValue({ ...profile, settings: {} });
    const spoken = stubSpeech();
    const mic = stubRecognition();
    liveCamera();
    vi.mocked(api.logSet).mockResolvedValue({} as never);
    vi.mocked(api.completeSession).mockResolvedValue({ ...session, status: 'completed' });
    try {
      renderWorkout();
      await userEvent.click(await screen.findByRole('button', { name: 'Start workout' }));
      expect(await screen.findByText('4')).toBeInTheDocument();
      await userEvent.click(screen.getByRole('button', { name: 'End set' }));
      await waitFor(() => expect(spoken.some((t) => /How hard was that/.test(t))).toBe(true));
      await waitFor(() => expect(mic.rec.current?.running).toBe(true));
      await mic.say('seven');
      await waitFor(() => expect(spoken).toContain('Any pain?'));
      await waitFor(() => expect(mic.rec.current?.running).toBe(true));
      await mic.say('stop');
      await waitFor(() =>
        expect(api.logSet).toHaveBeenCalledWith(
          's-1',
          expect.objectContaining({ setNumber: 1, repsDone: 4, rpe: 7, pain: 'none' }),
        ),
      );
    } finally {
      Reflect.deleteProperty(window, 'SpeechRecognition');
    }
  });
});

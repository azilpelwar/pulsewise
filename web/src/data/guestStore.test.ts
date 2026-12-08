// @covers import, safety, sessions, coach
import { PAIN_STOP_MESSAGE, REPS_BOUNDS } from '@shared/coach';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError, api } from '@/api/client';
import { SAFETY_KEYS, type SafetyAnswers, type SetLogRequest } from '@/api/types';
import { GUEST_KEY, GuestStore, MAX_SESSIONS, defaultBlock } from './guestStore';
import { importGuestData } from './importGuest';

vi.mock('@/api/client', async (orig) => ({
  ...(await orig<typeof import('@/api/client')>()),
  api: { importGuest: vi.fn() },
}));

const noAnswers = Object.fromEntries(SAFETY_KEYS.map((k) => [k, false])) as SafetyAnswers;

function set(setNumber: number, over: Partial<SetLogRequest> = {}): SetLogRequest {
  return {
    exerciseId: 'squat',
    setNumber,
    targetReps: 8,
    repsDone: 8,
    repsLeft: null,
    repsRight: null,
    partialReps: 0,
    holdSeconds: 0,
    avgRepMs: 2000,
    topFormIssue: null,
    reps: Array.from({ length: 8 }, () => ({ durationMs: 2000, minAngle: 80, maxAngle: 170, rules: [] })),
    rpe: 6,
    pain: 'none',
    ...over,
  };
}

function started(store: GuestStore) {
  store.acceptSafety({ accepted: true, answers: noAnswers });
  return store.startSession(defaultBlock('squat'));
}

describe('guestStore', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(api.importGuest).mockReset();
  });

  it('keeps guest data in the browser and clamps with the shared guardrails', async () => {
    const store = new GuestStore(localStorage);
    const session = started(store);

    // One versioned key holds everything; nothing else is written.
    expect(Object.keys(localStorage)).toEqual([GUEST_KEY]);
    expect(GUEST_KEY).toMatch(/\.v\d+$/);
    expect(JSON.parse(localStorage.getItem(GUEST_KEY)!).version).toBe(1);

    // A set and a rules recommendation inside the FR-31 bounds and step.
    await store.logSet(session.id, set(1, { rpe: 3 }));
    const rec = await store.nextSet({ sessionId: session.id, exerciseId: 'squat', setNumber: 1 });
    expect(rec.action).toBe('continue');
    expect(rec.source).toBe('rules');
    expect(rec.targetReps).toBeGreaterThanOrEqual(REPS_BOUNDS.min);
    expect(rec.targetReps).toBeLessThanOrEqual(REPS_BOUNDS.max);
    expect(Math.abs(rec.targetReps! - 8)).toBeLessThanOrEqual(2);

    // Survives a reload: a fresh store on the same storage reads the same data.
    const reloaded = new GuestStore(localStorage);
    const detail = await reloaded.getSession(session.id);
    expect(detail.planId).toBeNull();
    expect(detail.sets).toHaveLength(1);
    expect(detail.sets[0]!.recommendation).toEqual(rec);
    expect(reloaded.getProfile().safetyAcceptedAt).not.toBeNull();

    // A pain answer: the FR-31 stop message, and the exercise is stopped for today.
    await reloaded.logSet(session.id, set(2, { pain: 'pain' }));
    const stop = await reloaded.nextSet({ sessionId: session.id, exerciseId: 'squat', setNumber: 2 });
    expect(stop).toMatchObject({ action: 'stop_exercise', message: PAIN_STOP_MESSAGE, clamped: true });
    expect(stop.clampedBy).toContain('pain_stop');
    await reloaded.logSet(session.id, set(3));
    await expect(
      reloaded.nextSet({ sessionId: session.id, exerciseId: 'squat', setNumber: 3 }),
    ).rejects.toMatchObject({ code: 'EXERCISE_STOPPED' });
  });

  it('applies the API rules: safety first, clearance on a yes, one save per set, no sets after completion', async () => {
    const store = new GuestStore(localStorage);
    expect(() => store.startSession(defaultBlock('squat'))).toThrow(ApiError);
    expect(() => store.acceptSafety({ accepted: true, answers: { ...noAnswers, chestPain: true } })).toThrow(
      expect.objectContaining({ code: 'CLEARANCE_REQUIRED' }) as Error,
    );
    const s = started(store);
    await store.logSet(s.id, set(1));
    await expect(store.logSet(s.id, set(1))).rejects.toMatchObject({ code: 'SET_EXISTS' });
    const done = await store.complete(s.id);
    expect(done.status).toBe('completed');
    await expect(store.logSet(s.id, set(2))).rejects.toMatchObject({ code: 'SESSION_COMPLETED' });
    const summary = await store.summarise(s.id);
    expect(summary.source).toBe('rules');
    expect(summary.bullets.length).toBeGreaterThan(0);
    await expect(store.getSession('missing')).rejects.toMatchObject({ status: 404 });
  });

  it('starts fresh on a damaged or unknown-version value', () => {
    localStorage.setItem(GUEST_KEY, '{not json');
    expect(new GuestStore(localStorage).read().sessions).toEqual([]);
    localStorage.setItem(GUEST_KEY, JSON.stringify({ version: 99, sessions: [{}], settings: {} }));
    expect(new GuestStore(localStorage).hasData()).toBe(false);
  });

  it('gives each exercise editable defaults: reps for reps exercises, seconds for the plank', () => {
    expect(defaultBlock('squat')).toMatchObject({ sets: 3, targetReps: 8 });
    expect(defaultBlock('plank')).toMatchObject({ sets: 2, targetSeconds: 20 });
    expect(defaultBlock('lunge')).toMatchObject({ targetReps: expect.any(Number) as number });
  });

  it('moves guest data in batches of at most 5 sessions, then removes what was moved', async () => {
    const store = new GuestStore(localStorage);
    store.acceptSafety({ accepted: true, answers: noAnswers });
    for (let i = 0; i < 7; i++) {
      const s = store.startSession(defaultBlock('squat'));
      await store.logSet(s.id, set(1));
    }
    // A session without sets is not worth moving.
    store.startSession(defaultBlock('plank'));
    vi.mocked(api.importGuest).mockResolvedValue({
      sessions: [],
      profileFieldsFilled: [],
      safetyImported: true,
    });

    await expect(importGuestData(store)).resolves.toMatchObject({ moved: true });
    const bodies = vi.mocked(api.importGuest).mock.calls.map((c) => c[0]);
    expect(bodies.map((b) => b.sessions.length)).toEqual([5, 2]);
    expect(bodies[0]!.safety).toMatchObject({ accepted: true, clearanceAcknowledged: false });
    expect(bodies[1]!.safety).toBeUndefined();
    expect(new Set(bodies.flatMap((b) => b.sessions.map((s) => s.clientId))).size).toBe(7);
    // Only the just-opened plank session (no sets: another tab may be about to use it) is left.
    expect(store.hasData()).toBe(false);
    expect(store.read().sessions.map((s) => s.blocks[0]!.exerciseId)).toEqual(['plank']);
    expect(store.read().safety).toBeNull();
    await expect(importGuestData(store)).resolves.toMatchObject({ moved: false });
    // Once nothing at all is left, the key goes.
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + 13 * 60 * 60_000);
    try {
      store.saveSettings({ camera: { mirror: false } });
      await expect(importGuestData(store)).resolves.toMatchObject({ moved: true });
      expect(localStorage.getItem(GUEST_KEY)).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps what another tab wrote while the import ran', async () => {
    const tabA = new GuestStore(localStorage);
    const tabB = new GuestStore(localStorage);
    const moved = started(tabA);
    await tabA.logSet(moved.id, set(1));
    const running = tabA.startSession(defaultBlock('squat'));
    await tabA.logSet(running.id, set(1));
    let newInB = '';
    vi.mocked(api.importGuest).mockImplementation(async (body) => {
      // Meanwhile tab B (a guest workout still running) saves set 2 of `running` and starts another workout.
      await tabB.logSet(running.id, set(2));
      const fresh = tabB.startSession(defaultBlock('plank'));
      newInB = fresh.id;
      await tabB.logSet(fresh.id, {
        ...set(1),
        exerciseId: 'plank',
        targetReps: undefined,
        targetSeconds: 20,
        holdSeconds: 20,
        reps: [],
      });
      return {
        sessions: body.sessions.map((x) => ({
          clientId: x.clientId,
          id: crypto.randomUUID(),
          imported: true,
        })),
        profileFieldsFilled: [],
        safetyImported: true,
      };
    });
    const out = await importGuestData(tabA);
    expect(out.moved).toBe(true);
    expect(Object.keys(out.ids).sort()).toEqual([moved.id, running.id].sort());
    const left = new GuestStore(localStorage).read();
    // The fully moved session is gone; the one that got a set meanwhile and the new one stay for the next import.
    expect(left.sessions.map((x) => x.id).sort()).toEqual([running.id, newInB].sort());
    expect(left.sessions.find((x) => x.id === running.id)!.sets).toHaveLength(2);
    expect(left.safety).toBeNull();
    // The running workout can still save its next set (its session was not wiped).
    await expect(tabB.logSet(running.id, set(3))).resolves.toMatchObject({ setNumber: 3 });
  });

  it('sends guest settings without a profile in the first batch, and counts them as data', () => {
    const store = new GuestStore(localStorage);
    expect(store.hasData()).toBe(false);
    store.saveSettings({ voice: { muted: true } });
    expect(store.hasData()).toBe(true);
    const [first] = store.importBatches();
    expect(first).toEqual({ settings: { voice: { muted: true } }, sessions: [] });
  });

  it('splits batches by size too, and drops per-rep detail from a session too big for one batch', async () => {
    const store = new GuestStore(localStorage);
    for (let i = 0; i < 3; i++) {
      const s = started(store);
      await store.logSet(s.id, set(1));
    }
    const one = JSON.stringify(store.importBatches(5, 1_000_000)[0]!.sessions[0]).length;
    const batches = store.importBatches(5, Math.floor(one * 2.5));
    expect(batches.map((b) => b.sessions.length)).toEqual([2, 1]);
    const tiny = store.importBatches(5, Math.floor(one / 2));
    expect(tiny.flatMap((b) => b.sessions)).toHaveLength(3);
    expect(tiny.flatMap((b) => b.sessions)[0]!.sets[0]!.reps).toEqual([]);
  });

  it('counts the older sessions it removes beyond the latest 50', () => {
    const store = new GuestStore(localStorage);
    store.acceptSafety({ accepted: true, answers: noAnswers });
    for (let i = 0; i < MAX_SESSIONS + 3; i++) store.startSession(defaultBlock('squat'));
    expect(store.read().sessions).toHaveLength(MAX_SESSIONS);
    expect(store.droppedCount()).toBe(3);
  });

  it('keeps guest data when an import batch fails', async () => {
    const store = new GuestStore(localStorage);
    const s = started(store);
    await store.logSet(s.id, set(1));
    vi.mocked(api.importGuest).mockRejectedValue(new ApiError(0, 'NETWORK', 'offline'));
    await expect(importGuestData(store)).rejects.toThrow();
    expect(store.hasData()).toBe(true);
  });

  it('works when the screens pass its port methods around unbound', async () => {
    const store = new GuestStore(localStorage);
    const s = started(store);
    const { logSet, nextSet, getSession, complete, summarise } = store;
    await logSet(s.id, set(1));
    await expect(nextSet({ sessionId: s.id, exerciseId: 'squat', setNumber: 1 })).resolves.toMatchObject({
      source: 'rules',
    });
    await expect(getSession(s.id)).resolves.toMatchObject({ id: s.id });
    await expect(complete(s.id)).resolves.toMatchObject({ status: 'completed' });
    await expect(summarise(s.id)).resolves.toMatchObject({ source: 'rules' });
  });
});

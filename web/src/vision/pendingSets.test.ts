// @covers sessions, vision-core
import { describe, expect, it, vi } from 'vitest';
import { ApiError, setAuthToken } from '@/api/client';
import type { SetLogBody } from './core';
import { PendingSets, classifySaveError, currentUserId, flushPending, saveSet } from './pendingSets';

const body = (setNumber = 1, exerciseId = 'squat'): SetLogBody => ({
  exerciseId: exerciseId as SetLogBody['exerciseId'],
  setNumber,
  targetReps: 10,
  repsDone: 9,
  repsLeft: null,
  repsRight: null,
  partialReps: 1,
  holdSeconds: 0,
  avgRepMs: 2100,
  topFormIssue: null,
  reps: [{ durationMs: 2000, minAngle: 90, maxAngle: 170, rules: [] }],
  rpe: 6,
  pain: 'none',
});

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (k: string) => data.get(k) ?? null,
    setItem: (k: string, v: string) => void data.set(k, v),
    removeItem: (k: string) => void data.delete(k),
    data,
  };
}

const offline = () => new ApiError(0, 'NETWORK', 'Could not reach the server.');

describe('pending sets', () => {
  it('keeps offline sets and retries', async () => {
    const storage = memoryStorage();
    const queue = new PendingSets(storage, () => 'u-1');
    const post = vi.fn().mockRejectedValueOnce(offline());
    expect(await saveSet(queue, post, 's-1', body(1))).toEqual({ kind: 'queued' });
    expect(queue.count).toBe(1);
    // Survives a reload: a new queue over the same storage still has it.
    expect(new PendingSets(storage, () => 'u-1').list('s-1')).toHaveLength(1);

    post.mockResolvedValue({});
    expect(await flushPending(queue, post)).toEqual({ saved: 1, dropped: [], remaining: 0 });
    expect(post).toHaveBeenLastCalledWith('s-1', body(1));
    expect(queue.count).toBe(0);
    expect(new PendingSets(storage, () => 'u-1').count).toBe(0);
  });

  it('counts SET_EXISTS as saved', async () => {
    const queue = new PendingSets(memoryStorage(), () => 'u-1');
    const exists = new ApiError(409, 'SET_EXISTS', 'This set was already saved.');
    expect(await saveSet(queue, vi.fn().mockRejectedValue(exists), 's-1', body())).toEqual({
      kind: 'saved',
      duplicate: true,
    });
    expect(queue.count).toBe(0);
    queue.add('s-1', body(2));
    expect(await flushPending(queue, vi.fn().mockRejectedValue(exists))).toEqual({
      saved: 1,
      dropped: [],
      remaining: 0,
    });
  });

  it('drops a set the server rejects and says why', async () => {
    const queue = new PendingSets(memoryStorage(), () => 'u-1');
    const rejected = new ApiError(400, 'VALIDATION_ERROR', 'repsDone is too large');
    const verdict = await saveSet(queue, vi.fn().mockRejectedValue(rejected), 's-1', body());
    expect(verdict).toEqual({ kind: 'dropped', message: expect.stringContaining('repsDone is too large') });
    expect(queue.count).toBe(0);

    queue.add('s-1', body(2));
    const r = await flushPending(queue, vi.fn().mockRejectedValue(rejected));
    expect(r.saved).toBe(0);
    expect(r.dropped).toHaveLength(1);
    expect(r.dropped[0]!.set.body.setNumber).toBe(2);
    expect(r.dropped[0]!.message).toContain('repsDone is too large');
    expect(queue.count).toBe(0);
  });

  it('keeps a set when the server is down or rate limits, and stops at the first failure', async () => {
    const queue = new PendingSets(memoryStorage(), () => 'u-1');
    queue.add('s-1', body(1));
    queue.add('s-1', body(2));
    const post = vi.fn().mockRejectedValue(new ApiError(503, 'INTERNAL', 'down'));
    expect(await flushPending(queue, post)).toEqual({ saved: 0, dropped: [], remaining: 2 });
    expect(post).toHaveBeenCalledTimes(1); // the order is kept: set 2 is not tried before set 1
    expect(queue.count).toBe(2);
  });

  it('replaces a queued set with the same session, exercise and number', () => {
    const queue = new PendingSets(memoryStorage(), () => 'u-1');
    queue.add('s-1', body(1));
    queue.add('s-1', { ...body(1), repsDone: 12 });
    queue.add('s-1', body(1, 'pushup'));
    queue.add('s-2', body(1));
    expect(queue.count).toBe(3);
    expect(queue.list('s-1').find((p) => p.body.exerciseId === 'squat')!.body.repsDone).toBe(12);
    expect(queue.list('s-1')).toHaveLength(2);
  });

  it('ignores corrupt storage and works without any', () => {
    const storage = memoryStorage();
    storage.setItem('pending-sets:u-1', '{not json');
    expect(new PendingSets(storage, () => 'u-1').list()).toEqual([]);
    storage.setItem('pending-sets:u-1', JSON.stringify([{ nope: 1 }, 5]));
    expect(new PendingSets(storage, () => 'u-1').list()).toEqual([]);
    const noStorage = new PendingSets(null, () => 'u-1');
    noStorage.add('s-1', body());
    expect(noStorage.count).toBe(1); // kept in memory for this tab
  });

  it('keeps one queue per user: another login never sees, sends or drops it', async () => {
    const storage = memoryStorage();
    let user = 'user-a';
    const queue = new PendingSets(storage, () => user);
    queue.add('s-a', body(1));
    user = 'user-b';
    expect(queue.count).toBe(0);
    expect(queue.list()).toEqual([]);
    const post = vi.fn().mockRejectedValue(new ApiError(404, 'NOT_FOUND', 'Session not found'));
    expect(await flushPending(queue, post)).toMatchObject({ saved: 0, dropped: [], remaining: 0 });
    expect(post).not.toHaveBeenCalled();
    queue.add('s-b', body(1));
    user = 'user-a';
    expect(queue.list().map((p) => p.sessionId)).toEqual(['s-a']);
    expect(storage.getItem('pending-sets:user-b')).not.toBeNull();
  });

  it('reads the user id from the JWT sub', () => {
    const payload = btoa(JSON.stringify({ sub: 'abc-123' })).replace(/=+$/, '');
    setAuthToken(`h.${payload}.s`);
    expect(currentUserId()).toBe('abc-123');
    setAuthToken('garbage');
    expect(currentUserId()).toBe('anonymous');
    setAuthToken(null);
  });

  it('stores numbers and enums only', () => {
    const storage = memoryStorage();
    new PendingSets(storage, () => 'u-1').add('s-1', body());
    const text = storage.getItem('pending-sets:u-1')!;
    expect(text.length).toBeLessThan(2000);
    expect(text).not.toMatch(/data:|image|video|audio|blob/i);
  });

  it('tells subscribers when the queue changes', () => {
    const queue = new PendingSets(memoryStorage(), () => 'u-1');
    const listener = vi.fn();
    const off = queue.subscribe(listener);
    queue.add('s-1', body());
    queue.remove('s-1', 'squat', 1);
    expect(listener).toHaveBeenCalledTimes(2);
    off();
    queue.add('s-1', body());
    expect(listener).toHaveBeenCalledTimes(2);
  });

  it('runs one flush at a time', async () => {
    const queue = new PendingSets(memoryStorage(), () => 'u-1');
    queue.add('s-1', body());
    let release: () => void = () => undefined;
    const post = vi.fn(() => new Promise<unknown>((resolve) => (release = () => resolve({}))));
    const first = flushPending(queue, post);
    const second = await flushPending(queue, post);
    expect(second).toEqual({ saved: 0, dropped: [], remaining: 1 });
    release();
    expect((await first).saved).toBe(1);
    expect(post).toHaveBeenCalledTimes(1);
  });

  it('classifies save errors', () => {
    expect(classifySaveError(new ApiError(409, 'SET_EXISTS', ''))).toBe('saved');
    expect(classifySaveError(new ApiError(0, 'NETWORK', ''))).toBe('retry');
    expect(classifySaveError(new ApiError(429, 'RATE_LIMITED', ''))).toBe('retry');
    expect(classifySaveError(new ApiError(500, 'INTERNAL', ''))).toBe('retry');
    expect(classifySaveError(new ApiError(401, 'UNAUTHENTICATED', ''))).toBe('retry');
    expect(classifySaveError(new TypeError('Failed to fetch'))).toBe('retry');
    for (const [status, code] of [
      [400, 'VALIDATION_ERROR'],
      [413, 'PAYLOAD_TOO_LARGE'],
      [404, 'NOT_FOUND'],
      [422, 'SESSION_COMPLETED'],
    ] as const)
      expect(classifySaveError(new ApiError(status, code, ''))).toBe('drop');
  });
});

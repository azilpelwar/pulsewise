// Sets that could not be saved yet (NFR-6, EC-8, D-17). A finished set is numbers and enums only (the same body the
// API takes, at most 50 KB): it is kept in localStorage and sent again when the browser comes online or the Workout
// screen opens. SET_EXISTS counts as saved; a set the server refuses for good is dropped, with a message.
import { ApiError, getAuthToken } from '@/api/client';
import type { SetLogRequest } from '@/api/types';

export interface PendingSet {
  sessionId: string;
  body: SetLogRequest;
  queuedAt: number;
}

/** What `saveSet` tells the screen. */
export type SaveVerdict =
  { kind: 'saved'; duplicate: boolean } | { kind: 'queued' } | { kind: 'dropped'; message: string };

export type SaveClass = 'saved' | 'drop' | 'retry';

export type PostSet = (sessionId: string, body: SetLogRequest) => Promise<unknown>;

interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem?(key: string): void;
}

const KEY_PREFIX = 'pending-sets:';
const NO_USER = 'anonymous';

/** The `sub` claim of the signed-in user's JWT (decoded in memory, not verified: the server does that). */
export function currentUserId(): string {
  const token = getAuthToken();
  if (!token) return NO_USER;
  try {
    const payload = token.split('.')[1] ?? '';
    const json = atob(payload.replace(/-/g, '+').replace(/_/g, '/'));
    const sub = (JSON.parse(json) as { sub?: unknown }).sub;
    return typeof sub === 'string' && sub ? sub : NO_USER;
  } catch {
    return NO_USER;
  }
}
/** More than a few sessions' worth means something is wrong: the oldest give way. */
const MAX_PENDING = 100;

function browserStorage(): StorageLike | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null; // storage blocked
  }
}

function isPending(v: unknown): v is PendingSet {
  if (typeof v !== 'object' || v === null) return false;
  const p = v as Partial<PendingSet>;
  const b = p.body as Partial<SetLogRequest> | undefined;
  return (
    typeof p.sessionId === 'string' &&
    typeof b === 'object' &&
    b !== null &&
    typeof b.exerciseId === 'string' &&
    typeof b.setNumber === 'number'
  );
}

/**
 * The queue. Reads storage on every call, so two tabs and a reload always see the same list. Each signed-in user has
 * their own list (`pending-sets:<userId>`): a login never reads, sends or drops another user's sets, and logout
 * leaves them where they are, invisible to everyone else.
 */
export class PendingSets {
  private readonly storage: StorageLike | null;
  private readonly listeners = new Set<() => void>();
  /** True while a flush runs: a second one does nothing (no double POST). */
  flushing = false;

  private readonly userId: () => string;
  private readonly memories = new Map<string, PendingSet[]>();

  /** `undefined` = the browser's localStorage; `null` = no storage, this tab's memory only. */
  constructor(storage: StorageLike | null | undefined = undefined, userId: () => string = currentUserId) {
    this.storage = storage === undefined ? browserStorage() : storage;
    this.userId = userId;
  }

  list(sessionId?: string): PendingSet[] {
    const all = this.read();
    return sessionId === undefined ? all : all.filter((p) => p.sessionId === sessionId);
  }

  get count(): number {
    return this.read().length;
  }

  add(sessionId: string, body: SetLogRequest): void {
    const rest = this.read().filter(
      (p) =>
        !(
          p.sessionId === sessionId &&
          p.body.exerciseId === body.exerciseId &&
          p.body.setNumber === body.setNumber
        ),
    );
    rest.push({ sessionId, body, queuedAt: Date.now() });
    this.write(rest.slice(-MAX_PENDING));
  }

  remove(sessionId: string, exerciseId: string, setNumber: number): void {
    this.write(
      this.read().filter(
        (p) =>
          !(p.sessionId === sessionId && p.body.exerciseId === exerciseId && p.body.setNumber === setNumber),
      ),
    );
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => void this.listeners.delete(listener);
  }

  private read(): PendingSet[] {
    const user = this.userId();
    if (!this.storage) return [...(this.memories.get(user) ?? [])];
    try {
      const parsed: unknown = JSON.parse(this.storage.getItem(KEY_PREFIX + user) ?? '[]');
      return Array.isArray(parsed) ? parsed.filter(isPending) : [];
    } catch {
      return []; // corrupt: start again rather than fail a workout
    }
  }

  private write(list: PendingSet[]): void {
    const user = this.userId();
    if (this.storage) {
      try {
        this.storage.setItem(KEY_PREFIX + user, JSON.stringify(list));
      } catch {
        this.memories.set(user, list); // quota or blocked: keep it for this tab
      }
    } else this.memories.set(user, list);
    this.listeners.forEach((l) => l());
  }
}

/** The queue the Workout screen uses. */
export const pendingSets = new PendingSets();

/** What a failed save means for the set (D-17, EC-9). */
export function classifySaveError(err: unknown): SaveClass {
  if (err instanceof ApiError) {
    if (err.status === 409 && err.code === 'SET_EXISTS') return 'saved';
    // Network, rate limit, server trouble, an expired token: the data is fine, try again later.
    if (err.status === 0 || err.status === 429 || err.status >= 500 || err.status === 401) return 'retry';
    return 'drop'; // 400, 404, 413, 422: sending it again changes nothing
  }
  return 'retry'; // fetch itself failed
}

const dropMessage = (err: unknown) =>
  `This set could not be saved: ${err instanceof ApiError ? err.message : 'the server refused it'}. Your workout can go on.`;

/** Saves one set now; when that cannot be done yet, queues it. */
export async function saveSet(
  queue: PendingSets,
  post: PostSet,
  sessionId: string,
  body: SetLogRequest,
): Promise<SaveVerdict> {
  try {
    await post(sessionId, body);
    queue.remove(sessionId, body.exerciseId, body.setNumber);
    return { kind: 'saved', duplicate: false };
  } catch (err) {
    switch (classifySaveError(err)) {
      case 'saved':
        queue.remove(sessionId, body.exerciseId, body.setNumber);
        return { kind: 'saved', duplicate: true };
      case 'drop':
        queue.remove(sessionId, body.exerciseId, body.setNumber);
        return { kind: 'dropped', message: dropMessage(err) };
      default:
        queue.add(sessionId, body);
        return { kind: 'queued' };
    }
  }
}

export interface FlushResult {
  saved: number;
  dropped: { set: PendingSet; message: string }[];
  remaining: number;
}

/** Sends the queued sets in order; stops at the first one that must wait, so the order is kept. */
export async function flushPending(
  queue: PendingSets,
  post: PostSet,
  sessionId?: string,
): Promise<FlushResult> {
  if (queue.flushing) return { saved: 0, dropped: [], remaining: queue.list(sessionId).length };
  queue.flushing = true;
  const result: FlushResult = { saved: 0, dropped: [], remaining: 0 };
  try {
    for (const set of queue.list(sessionId)) {
      try {
        await post(set.sessionId, set.body);
        queue.remove(set.sessionId, set.body.exerciseId, set.body.setNumber);
        result.saved++;
      } catch (err) {
        const kind = classifySaveError(err);
        if (kind === 'retry') break;
        queue.remove(set.sessionId, set.body.exerciseId, set.body.setNumber);
        if (kind === 'saved') result.saved++;
        else result.dropped.push({ set, message: dropMessage(err) });
      }
    }
  } finally {
    queue.flushing = false;
    result.remaining = queue.list(sessionId).length;
  }
  return result;
}

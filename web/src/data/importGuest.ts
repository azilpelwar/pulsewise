// Moves guest data to the account once, on the first sign-in from a browser that holds some (CR-1.9): POST
// /api/me/import in batches of at most 5 sessions (and about 250 KB), then only what was moved is removed from the
// guest key: the storage is read again first, so anything another tab wrote meanwhile stays (and moves next time). The
// API is idempotent on the client ids, so a batch retried after a lost answer (or sent by a second tab) adds nothing
// twice, and a session sent again with more sets gets the new ones.
import { ApiError, api } from '@/api/client';
import { GUEST_KEY, guestStore, type GuestStore } from './guestStore';

export interface ImportOutcome {
  /** True when something was moved. */
  moved: boolean;
  /** Browser session id → the id the account gave it (for every session sent). */
  ids: Record<string, string>;
}

/**
 * A refusal that sending the same data again cannot fix: a 4xx other than 401 (the session ended) and 429 (try
 * later). The app stops importing automatically and asks the user to retry or discard (useAuth).
 */
export function isPermanentImportError(err: unknown): err is ApiError {
  return (
    err instanceof ApiError &&
    err.status >= 400 &&
    err.status < 500 &&
    err.status !== 401 &&
    err.status !== 429
  );
}

/** Where a permanent refusal is remembered, so page loads do not send the same refused data again. */
export const IMPORT_BLOCK_KEY = 'pulsewise.guest.import-blocked.v1';

interface Block {
  /** A fingerprint of the guest data that was refused: new data lifts the block. */
  stamp: string;
  message: string;
}

/** Cheap fingerprint of the stored guest data (FNV-1a over the raw JSON, plus its length). */
function stamp(): string {
  let raw: string;
  try {
    raw = localStorage.getItem(GUEST_KEY) ?? '';
  } catch {
    raw = '';
  }
  let h = 0x811c9dc5;
  for (let i = 0; i < raw.length; i++) {
    h ^= raw.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return `${raw.length}:${h.toString(16)}`;
}

function readBlock(): Block | null {
  try {
    const raw = localStorage.getItem(IMPORT_BLOCK_KEY);
    if (!raw) return null;
    const b = JSON.parse(raw) as Partial<Block>;
    return typeof b.stamp === 'string' && typeof b.message === 'string'
      ? { stamp: b.stamp, message: b.message }
      : null;
  } catch {
    return null;
  }
}

/** The message of a permanent refusal of the guest data as it is now, or null (none, or the data changed since). */
export function importBlocked(): string | null {
  const b = readBlock();
  return b && b.stamp === stamp() ? b.message : null;
}

/** Forgets a permanent refusal (the user pressed Retry or Discard). */
export function clearImportBlock(): void {
  try {
    localStorage.removeItem(IMPORT_BLOCK_KEY);
  } catch {
    // storage blocked
  }
}

function block(message: string): void {
  try {
    localStorage.setItem(IMPORT_BLOCK_KEY, JSON.stringify({ stamp: stamp(), message } satisfies Block));
  } catch {
    // storage blocked: the refusal shows again on the next load
  }
}

let inFlight: Promise<ImportOutcome> | null = null;

/**
 * Uploads the guest data and then removes what was moved. Resolves `{ moved: false }` when there was nothing to move.
 * Rejects (and keeps the guest data) when a batch fails; a permanent refusal is remembered (`importBlocked`) and the
 * automatic import skips the same data until `clearImportBlock`. Single flight: a caller that needs data written
 * after an import already running started (`fresh`) waits for it and then runs its own.
 */
export function importGuestData(
  store: GuestStore = guestStore,
  opts: { fresh?: boolean; force?: boolean } = {},
): Promise<ImportOutcome> {
  if (inFlight && !opts.fresh) return inFlight;
  const before = inFlight ?? Promise.resolve(null);
  const run = async (): Promise<ImportOutcome> => {
    await before.catch(() => null);
    if (!opts.force && importBlocked() !== null) throw new ApiError(422, 'IMPORT_BLOCKED', importBlocked()!);
    const snapshot = store.read();
    if (!store.hasData()) return { moved: false, ids: {} };
    const ids: Record<string, string> = {};
    try {
      for (const batch of store.importBatches(undefined, undefined, snapshot)) {
        const res = await api.importGuest(batch);
        for (const s of res.sessions) ids[s.clientId] = s.id;
      }
    } catch (err) {
      if (isPermanentImportError(err)) block(err.message);
      throw err;
    }
    clearImportBlock();
    store.removeImported(snapshot);
    return { moved: true, ids };
  };
  const p = run().finally(() => {
    if (inFlight === p) inFlight = null;
  });
  inFlight = p;
  return p;
}

import type pg from 'pg';
import { withTransaction } from '../../db/pool.js';
import { appError } from '../../lib/errors.js';
import * as profileRepo from '../profile/repo.js';
import { SETTINGS_MAX_BYTES } from '../profile/schema.js';
import * as safetyRepo from '../safety/repo.js';
import * as repo from './repo.js';
import { IMPORT_MAX_LIFETIME_SESSIONS, type ImportBody, type ImportResult } from './schema.js';

type Fields =
  'displayName' | 'experience' | 'goal' | 'daysPerWeek' | 'sessionMinutes' | 'heightCm' | 'weightKg';
const FIELDS: Fields[] = [
  'displayName',
  'experience',
  'goal',
  'daysPerWeek',
  'sessionMinutes',
  'heightCm',
  'weightKg',
];

const fits = (settings: Record<string, unknown>) =>
  Buffer.byteLength(JSON.stringify(settings)) <= SETTINGS_MAX_BYTES;

/**
 * `base` plus each top-level key of `extra` that `base` does not have, in order, as long as the result stays within the
 * 8 KB settings cap (a key that would not fit is left out). Returns the merged settings and the keys added.
 */
function mergeSettings(
  base: Record<string, unknown>,
  extra: Record<string, unknown>,
): { settings: Record<string, unknown>; added: string[] } {
  const settings = { ...base };
  const added: string[] = [];
  for (const [k, v] of Object.entries(extra)) {
    if (k in settings || v === undefined) continue;
    const next = { ...settings, [k]: v };
    if (!fits(next)) continue;
    settings[k] = v;
    added.push(k);
  }
  return { settings, added };
}

/**
 * POST /me/import (CR-1.9): guest profile, safety acceptance and sessions, in one transaction, under a lock on the
 * user's row (two tabs importing at once run one after the other). Server data wins: profile fields already set are
 * kept, a safety acceptance already on record is kept, and a session whose client id was imported before is skipped.
 */
export async function importGuestData(db: pg.Pool, userId: string, body: ImportBody): Promise<ImportResult> {
  // Same rule as POST /me/safety (FR-3), checked before anything is written.
  const s = body.safety;
  if (s && Object.values(s.answers).some(Boolean) && !s.clearanceAcknowledged)
    throw appError('CLEARANCE_REQUIRED', 'Please get clearance from a doctor first and acknowledge it');

  return withTransaction(async (client) => {
    if (!(await repo.lockUser(client, userId))) throw appError('UNAUTHENTICATED', 'Authentication required');

    // Lifetime cap on imported sessions (the guest store never holds more than 50): sessions already imported (sent
    // again by a retry or another tab) do not count twice. Checked under the user lock, before anything is written.
    const known = await repo.knownClientIds(
      client,
      userId,
      body.sessions.map((x) => x.clientId),
    );
    const fresh = new Set(body.sessions.map((x) => x.clientId).filter((id) => !known.has(id))).size;
    if (fresh > 0) {
      const already = await repo.countImportedSessions(client, userId);
      if (already + fresh > IMPORT_MAX_LIFETIME_SESSIONS)
        throw appError(
          'IMPORT_LIMIT_REACHED',
          `An account can take at most ${IMPORT_MAX_LIFETIME_SESSIONS} sessions from guest mode`,
          [{ limit: IMPORT_MAX_LIFETIME_SESSIONS, imported: already }],
        );
    }

    // Guest settings: the top-level `settings` and the profile's own (the profile's win, as in the browser).
    const guestSettings: Record<string, unknown> = {
      ...(body.settings ?? {}),
      ...(body.profile?.settings ?? {}),
    };
    const profileFieldsFilled: string[] = [];
    const current = await profileRepo.findProfile(client, userId);
    if (body.profile && !current) {
      const { settings, added } = mergeSettings({}, guestSettings);
      await profileRepo.upsertProfile(client, userId, {
        ...body.profile,
        heightCm: body.profile.heightCm ?? null,
        weightKg: body.profile.weightKg ?? null,
        settings,
      });
      const guest = body.profile as Record<string, unknown>;
      profileFieldsFilled.push(...FIELDS.filter((f) => guest[f] !== null && guest[f] !== undefined));
      if (added.length > 0) profileFieldsFilled.push('settings');
    } else if (current) {
      const merged = { ...current };
      if (body.profile) {
        const guest = {
          ...body.profile,
          heightCm: body.profile.heightCm ?? null,
          weightKg: body.profile.weightKg ?? null,
        };
        for (const f of FIELDS) {
          if (current[f] === null && guest[f] !== null) {
            (merged as Record<string, unknown>)[f] = guest[f];
            profileFieldsFilled.push(f);
          }
        }
      }
      // Settings: a guest key fills only a key the account does not have yet (top level), within the 8 KB cap.
      const { settings, added } = mergeSettings(current.settings ?? {}, guestSettings);
      if (added.length > 0) profileFieldsFilled.push('settings');
      if (profileFieldsFilled.length > 0)
        await profileRepo.upsertProfile(client, userId, { ...merged, settings });
    }
    // No profile on either side: settings have nowhere to go (a signed-in user keeps settings in the profile).

    let safetyImported = false;
    if (s && !(await safetyRepo.findLatestAcceptance(client, userId))) {
      const anyYes = Object.values(s.answers).some(Boolean);
      await safetyRepo.insertAcceptance(client, userId, s.answers, anyYes, s.clearanceAcknowledged);
      safetyImported = true;
    }

    const sessions: ImportResult['sessions'] = [];
    for (const session of body.sessions) {
      const { id, inserted } = await repo.insertImportedSession(client, userId, session);
      if (inserted) await repo.insertImportedSets(client, userId, id, session);
      else await repo.mergeImportedSession(client, userId, id, session);
      sessions.push({ clientId: session.clientId, id, imported: inserted });
    }
    return { sessions, profileFieldsFilled, safetyImported };
  }, db);
}

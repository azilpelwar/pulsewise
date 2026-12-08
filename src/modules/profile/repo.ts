import type { Queryable } from '../../db/pool.js';
import type { Settings } from './schema.js';

export interface ProfileRow {
  displayName: string;
  experience: 'beginner' | 'returning';
  goal: 'general_fitness' | 'strength' | 'mobility';
  daysPerWeek: number;
  sessionMinutes: number;
  heightCm: number | null;
  weightKg: number | null;
  settings: Record<string, unknown>;
}

interface Row {
  display_name: string;
  experience: ProfileRow['experience'];
  goal: ProfileRow['goal'];
  days_per_week: number;
  session_minutes: number;
  height_cm: number | null;
  weight_kg: string | null;
  settings: Record<string, unknown>;
}

const COLUMNS =
  'display_name, experience, goal, days_per_week, session_minutes, height_cm, weight_kg, settings';

const toProfile = (r: Row): ProfileRow => ({
  displayName: r.display_name,
  experience: r.experience,
  goal: r.goal,
  daysPerWeek: r.days_per_week,
  sessionMinutes: r.session_minutes,
  heightCm: r.height_cm,
  weightKg: r.weight_kg === null ? null : Number(r.weight_kg),
  settings: r.settings,
});

export async function findProfile(db: Queryable, userId: string): Promise<ProfileRow | null> {
  const { rows } = await db.query<Row>(`SELECT ${COLUMNS} FROM profiles WHERE user_id = $1`, [userId]);
  return rows[0] ? toProfile(rows[0]) : null;
}

/**
 * Full replace of the profile fields. `settings` undefined keeps the stored settings (or {} on first save).
 * Throws pg 23503 when the user no longer exists.
 */
export async function upsertProfile(
  db: Queryable,
  userId: string,
  p: Omit<ProfileRow, 'settings'> & { settings?: Settings },
): Promise<ProfileRow> {
  const { rows } = await db.query<Row>(
    `INSERT INTO profiles (user_id, display_name, experience, goal, days_per_week, session_minutes,
                           height_cm, weight_kg, settings)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, COALESCE($9::jsonb, '{}'::jsonb))
     ON CONFLICT (user_id) DO UPDATE SET
       display_name = EXCLUDED.display_name, experience = EXCLUDED.experience, goal = EXCLUDED.goal,
       days_per_week = EXCLUDED.days_per_week, session_minutes = EXCLUDED.session_minutes,
       height_cm = EXCLUDED.height_cm, weight_kg = EXCLUDED.weight_kg,
       settings = COALESCE($9::jsonb, profiles.settings), updated_at = now()
     RETURNING ${COLUMNS}`,
    [
      userId,
      p.displayName,
      p.experience,
      p.goal,
      p.daysPerWeek,
      p.sessionMinutes,
      p.heightCm,
      p.weightKg,
      p.settings === undefined ? null : JSON.stringify(p.settings),
    ],
  );
  return toProfile(rows[0]!);
}

export async function findUserEmail(db: Queryable, userId: string): Promise<string | null> {
  const { rows } = await db.query<{ email: string }>('SELECT email FROM users WHERE id = $1', [userId]);
  return rows[0]?.email ?? null;
}

/** Deletes the user; every user-owned table cascades (FR-49). */
export async function deleteUser(db: Queryable, userId: string): Promise<void> {
  // One statement: the user row, the login counters keyed by its email and its email sign-in codes go together (no
  // email left behind). Refresh tokens cascade from the user row.
  await db.query(
    `WITH gone AS (DELETE FROM users WHERE id = $1 RETURNING email),
     codes AS (DELETE FROM email_login_codes WHERE email IN (SELECT email FROM gone))
     DELETE FROM rate_limit_counters
     WHERE key IN (SELECT k || email FROM gone, unnest(ARRAY['login:email:', 'email-start:email:']) AS k)`,
    [userId],
  );
}

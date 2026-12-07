import type { Queryable } from '../../db/pool.js';
import type { Answers } from './schema.js';

export interface SafetyRow {
  acceptedAt: Date;
  anyYes: boolean;
  clearanceAcknowledged: boolean;
}

interface Row {
  accepted_at: Date;
  any_yes: boolean;
  clearance_acknowledged: boolean;
}

const toRow = (r: Row): SafetyRow => ({
  acceptedAt: new Date(r.accepted_at),
  anyYes: r.any_yes,
  clearanceAcknowledged: r.clearance_acknowledged,
});

/** Always inserts: acceptances are an append-only history, the latest is current (DM-3). */
export async function insertAcceptance(
  db: Queryable,
  userId: string,
  answers: Answers,
  anyYes: boolean,
  clearanceAcknowledged: boolean,
): Promise<SafetyRow> {
  const { rows } = await db.query<Row>(
    `INSERT INTO safety_acceptances (user_id, answers, any_yes, clearance_acknowledged)
     VALUES ($1, $2, $3, $4) RETURNING accepted_at, any_yes, clearance_acknowledged`,
    [userId, JSON.stringify(answers), anyYes, clearanceAcknowledged],
  );
  return toRow(rows[0]!);
}

export async function findLatestAcceptance(db: Queryable, userId: string): Promise<SafetyRow | null> {
  const { rows } = await db.query<Row>(
    `SELECT accepted_at, any_yes, clearance_acknowledged FROM safety_acceptances
     WHERE user_id = $1 ORDER BY accepted_at DESC, id DESC LIMIT 1`,
    [userId],
  );
  return rows[0] ? toRow(rows[0]) : null;
}

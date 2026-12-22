import type pg from 'pg';
import { MAX_PHONES, type PhoneSlot } from '../../../shared/camera-link.js';
import type { Queryable } from '../../db/pool.js';

export async function insertLink(
  db: Queryable,
  link: { hostHash: Buffer; joinHash: Buffer; createdAt: Date; expiresAt: Date },
): Promise<void> {
  await db.query(
    `INSERT INTO camera_links (host_token_hash, join_token_hash, created_at, expires_at) VALUES ($1, $2, $3, $4)`,
    [link.hostHash, link.joinHash, link.createdAt, link.expiresAt],
  );
}

export async function deleteExpired(db: Queryable, now: Date): Promise<void> {
  await db.query('DELETE FROM camera_links WHERE expires_at <= $1', [now]);
}

/** Locks the link, so two phones joining at once cannot take the same slot or a third one. */
export async function lockByJoinToken(
  client: pg.PoolClient,
  joinHash: Buffer,
  now: Date,
): Promise<{ id: string; expiresAt: Date } | null> {
  const { rows } = await client.query<{ id: string; expires_at: Date }>(
    'SELECT id, expires_at FROM camera_links WHERE join_token_hash = $1 AND expires_at > $2 FOR UPDATE',
    [joinHash, now],
  );
  return rows[0] ? { id: rows[0].id, expiresAt: rows[0].expires_at } : null;
}

/** Takes the lowest free slot; null when every slot is taken. The caller holds the link's row lock. */
export async function insertPhone(
  client: pg.PoolClient,
  linkId: string,
  tokenHash: Buffer,
): Promise<PhoneSlot | null> {
  const { rows } = await client.query<{ slot: PhoneSlot }>(
    `INSERT INTO camera_link_phones (link_id, slot, token_hash)
     SELECT $1, s, $2 FROM generate_series(1, $3::int) AS s
     WHERE NOT EXISTS (SELECT 1 FROM camera_link_phones p WHERE p.link_id = $1 AND p.slot = s)
     ORDER BY s LIMIT 1
     RETURNING slot`,
    [linkId, tokenHash, MAX_PHONES],
  );
  return rows[0]?.slot ?? null;
}

export async function findHost(
  db: Queryable,
  hostHash: Buffer,
  now: Date,
): Promise<{ linkId: string; expiresAt: Date; slots: PhoneSlot[] } | null> {
  const { rows } = await db.query<{ id: string; expires_at: Date; slots: PhoneSlot[] }>(
    `SELECT l.id, l.expires_at,
            COALESCE(array_agg(p.slot ORDER BY p.slot) FILTER (WHERE p.slot IS NOT NULL), '{}') AS slots
     FROM camera_links l LEFT JOIN camera_link_phones p ON p.link_id = l.id
     WHERE l.host_token_hash = $1 AND l.expires_at > $2
     GROUP BY l.id`,
    [hostHash, now],
  );
  return rows[0] ? { linkId: rows[0].id, expiresAt: rows[0].expires_at, slots: rows[0].slots } : null;
}

export async function findPhone(
  db: Queryable,
  tokenHash: Buffer,
  now: Date,
): Promise<{ linkId: string; expiresAt: Date; slot: PhoneSlot } | null> {
  const { rows } = await db.query<{ id: string; expires_at: Date; slot: PhoneSlot }>(
    `SELECT l.id, l.expires_at, p.slot
     FROM camera_link_phones p JOIN camera_links l ON l.id = p.link_id
     WHERE p.token_hash = $1 AND l.expires_at > $2`,
    [tokenHash, now],
  );
  return rows[0] ? { linkId: rows[0].id, expiresAt: rows[0].expires_at, slot: rows[0].slot } : null;
}

export async function deletePhone(db: Queryable, linkId: string, slot: PhoneSlot): Promise<void> {
  await db.query('DELETE FROM camera_link_phones WHERE link_id = $1 AND slot = $2', [linkId, slot]);
}

export async function deleteLink(db: Queryable, linkId: string): Promise<void> {
  await db.query('DELETE FROM camera_links WHERE id = $1', [linkId]);
}

import pg from 'pg';
import { config, type Config } from '../config.js';

/** Creates a pg Pool from config (max from DB_POOL_MAX, 5 s statement timeout). */
export function createPool(cfg: Pick<Config, 'DATABASE_URL' | 'DB_POOL_MAX'>): pg.Pool {
  return new pg.Pool({
    connectionString: cfg.DATABASE_URL,
    max: cfg.DB_POOL_MAX,
    statement_timeout: 5000,
  });
}

export const pool = createPool(config);

/** Anything that can run a parameterized query: a Pool or a transaction's PoolClient. */
export type Queryable = Pick<pg.Pool, 'query'>;

/**
 * Runs fn inside BEGIN/COMMIT on one client from `db` (default: the process pool); rolls back on throw.
 * Inside fn, use the given client only.
 */
export async function withTransaction<T>(
  fn: (client: pg.PoolClient) => Promise<T>,
  db: pg.Pool = pool,
): Promise<T> {
  const client = await db.connect();
  try {
    await client.query('BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

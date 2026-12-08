import pg from 'pg';
import { migrate } from '../src/db/migrate.js';

export default async function setup() {
  const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL, max: 2 });
  try {
    await migrate(pool);
  } finally {
    await pool.end();
  }
}

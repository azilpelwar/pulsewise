// @covers auth
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runInviteCreate } from '../scripts-app/invite-create.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

beforeAll(async () => {
  await resetDb();
});
afterAll(async () => {
  await closeTestPool();
});

describe('npm run invite:create', () => {
  it('creates a hashed invite code with uses and expiry', async () => {
    const now = new Date('2026-12-07T12:00:00.000Z');
    const lines: string[] = [];
    const result = await runInviteCreate(['--uses', '2', '--days', '3'], {
      db: testPool(),
      now: () => now,
      print: (line) => lines.push(line),
    });

    expect(result.code).toMatch(/^[A-Z2-7]{32}$/);
    const output = lines.join('\n');
    expect(output.split(result.code)).toHaveLength(2); // printed exactly once

    const { rows } = await testPool().query('SELECT * FROM invite_codes');
    expect(rows).toHaveLength(1);
    expect(rows[0].code_hash).toBe(sha256(result.code));
    expect(rows[0].code_hash).toMatch(/^[0-9a-f]{64}$/);
    expect(JSON.stringify(rows)).not.toContain(result.code);
    expect(rows[0].max_uses).toBe(2);
    expect(rows[0].uses).toBe(0);
    expect(new Date(rows[0].expires_at).toISOString()).toBe('2026-12-10T12:00:00.000Z');
  });

  it('defaults to one use and 14 days, and generates a different code each time', async () => {
    const now = new Date('2026-12-07T12:00:00.000Z');
    const a = await runInviteCreate([], { db: testPool(), now: () => now, print: () => undefined });
    const b = await runInviteCreate([], { db: testPool(), now: () => now, print: () => undefined });
    expect(a.code).not.toBe(b.code);
    const { rows } = await testPool().query(
      'SELECT max_uses, expires_at FROM invite_codes WHERE code_hash = $1',
      [sha256(a.code)],
    );
    expect(rows[0].max_uses).toBe(1);
    expect(new Date(rows[0].expires_at).toISOString()).toBe('2026-12-21T12:00:00.000Z');
  });

  it('rejects invalid arguments', async () => {
    for (const argv of [
      ['--uses', '0'],
      ['--days', 'x'],
      ['--uses', '1.5'],
      ['--bogus', '1'],
    ]) {
      await expect(runInviteCreate(argv, { db: testPool(), print: () => undefined })).rejects.toThrow();
    }
  });
});

/**
 * Admin script: creates an invite code (FR-43, D-12).
 *
 *   npm run invite:create -- --uses <n> --days <n>      (defaults: 1 use, 14 days)
 *
 * Prints the code once. Only its sha256 is stored, so a lost code cannot be recovered: create a new one.
 * Connects to DATABASE_URL and applies pending migrations first.
 */
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import { loadConfig } from '../src/config.js';
import { migrate } from '../src/db/migrate.js';
import { createPool, type Queryable } from '../src/db/pool.js';
import { createInvite } from '../src/modules/auth/invite.js';

const intArg = (min: number, max: number) =>
  z
    .string()
    .regex(/^\d+$/, 'must be a whole number')
    .transform(Number)
    .pipe(z.number().int().min(min).max(max));

const argsSchema = z.object({
  uses: intArg(1, 10_000).default(1),
  days: intArg(1, 3650).default(14),
});

export interface InviteCreateDeps {
  db: Queryable;
  now?: () => Date;
  print?: (line: string) => void;
}

/** Parses argv (`--uses`, `--days`), creates the invite, prints the code once, returns it. Throws on bad input. */
export async function runInviteCreate(
  argv: string[],
  deps: InviteCreateDeps,
): Promise<{ code: string; maxUses: number; expiresAt: Date }> {
  const { values } = parseArgs({
    args: argv,
    options: { uses: { type: 'string' }, days: { type: 'string' } },
    strict: true,
    allowPositionals: false,
  });
  const args = argsSchema.parse(values);
  const print = deps.print ?? ((line: string) => console.log(line));
  const result = await createInvite(deps.db, { uses: args.uses, days: args.days, now: deps.now?.() });
  print(`Invite code (shown once, store it safely): ${result.code}`);
  print(`Uses: ${result.maxUses} · expires: ${result.expiresAt.toISOString()}`);
  return result;
}

async function main(): Promise<void> {
  const config = loadConfig();
  const pool = createPool(config);
  try {
    await migrate(pool);
    await runInviteCreate(process.argv.slice(2), { db: pool });
  } finally {
    await pool.end();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().catch((err: unknown) => {
    console.error(
      err instanceof z.ZodError ? z.prettifyError(err) : err instanceof Error ? err.message : err,
    );
    console.error('Usage: npm run invite:create -- --uses <n> --days <n>');
    process.exit(1);
  });
}

import { randomBytes, scrypt as scryptCb, timingSafeEqual, type ScryptOptions } from 'node:crypto';
import type pg from 'pg';
import type { Config } from '../../config.js';
import { withTransaction } from '../../db/pool.js';
import { appError } from '../../lib/errors.js';
import { checkRateLimit, ipKey } from '../../lib/rate-limit.js';
import type { AuthUser } from '../../plugins/auth.js';
import { hashInviteCode } from './invite.js';
import * as repo from './repo.js';
import type { LoginBody, PublicUser, RegisterBody } from './schema.js';

// ---------- Passwords: scrypt, per-user random salt, constant-time compare ----------

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64, saltBytes: 16 };

function scrypt(password: string, salt: Buffer, keylen: number, opts: ScryptOptions): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    scryptCb(password, salt, keylen, opts, (err, key) => (err ? reject(err) : resolve(key)));
  });
}

/** Returns `scrypt$N$r$p$<salt b64>$<hash b64>`. */
export async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(SCRYPT.saltBytes);
  const { N, r, p, keylen } = SCRYPT;
  const key = await scrypt(password, salt, keylen, { N, r, p });
  return `scrypt$${N}$${r}$${p}$${salt.toString('base64')}$${key.toString('base64')}`;
}

/** True when `password` matches `stored` (a hashPassword result). Malformed hashes return false. */
export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [N, r, p] = parts.slice(1, 4).map(Number) as [number, number, number];
  // Only parameters this code could have written; anything else is not ours.
  if (N !== SCRYPT.N || r !== SCRYPT.r || p !== SCRYPT.p) return false;
  const salt = Buffer.from(parts[4]!, 'base64');
  const expected = Buffer.from(parts[5]!, 'base64');
  if (salt.length === 0 || expected.length !== SCRYPT.keylen) return false;
  const actual = await scrypt(password, salt, expected.length, { N, r, p });
  return timingSafeEqual(actual, expected);
}

// Compared against for unknown emails so both login failures take the same time.
let dummyHash: Promise<string> | undefined;
const getDummyHash = () => (dummyHash ??= hashPassword(randomBytes(16).toString('hex')));

// ---------- Service ----------

export interface AuthServiceDeps {
  db: pg.Pool;
  config: Pick<
    Config,
    | 'REGISTRATION_MODE'
    | 'AUTH_REFRESH_MAX_AGE_SECONDS'
    | 'REGISTER_LIMIT_PER_HOUR'
    | 'REGISTER_LIMIT_WINDOW_SECONDS'
    | 'LOGIN_LIMIT_PER_15MIN'
    | 'LOGIN_LIMIT_WINDOW_SECONDS'
  >;
  now: () => Date;
  signToken: (userId: string, authTime?: number) => string;
}

export interface AuthResult {
  token: string;
  user: PublicUser;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const publicUser = (u: repo.UserWithHash): PublicUser => ({
  id: u.id,
  email: u.email,
  createdAt: u.createdAt,
});
const isUniqueViolation = (err: unknown) => (err as { code?: string } | null)?.code === '23505';

export function createAuthService(deps: AuthServiceDeps) {
  const { db, config, now, signToken } = deps;

  /**
   * Order (docs/API.md, D-12): validation (route) → mode → per-IP limit → invite → email uniqueness.
   * The invite use and the user insert share one transaction, so a taken email does not burn a use.
   */
  async function register(input: RegisterBody, ip: string): Promise<AuthResult> {
    if (config.REGISTRATION_MODE === 'closed') {
      throw appError('REGISTRATION_CLOSED', 'Registration is closed');
    }
    await checkRateLimit(
      db,
      `register:ip:${ipKey(ip)}`,
      config.REGISTER_LIMIT_PER_HOUR,
      config.REGISTER_LIMIT_WINDOW_SECONDS,
      now(),
    );

    const inviteCode = input.inviteCode?.trim() ? input.inviteCode : undefined;
    if (config.REGISTRATION_MODE === 'invite' && !inviteCode) {
      throw appError('INVITE_REQUIRED', 'An invite code is required');
    }

    const passwordHash = await hashPassword(input.password);
    try {
      const user = await withTransaction(async (client) => {
        if (config.REGISTRATION_MODE === 'invite') {
          const ok = await repo.redeemInvite(client, hashInviteCode(inviteCode!), now());
          if (!ok) throw appError('INVITE_INVALID', 'This invite code is not valid');
        }
        return repo.insertUser(client, input.email, passwordHash);
      }, db);
      return { token: signToken(user.id), user: publicUser(user) };
    } catch (err) {
      if (isUniqueViolation(err)) throw appError('EMAIL_TAKEN', 'An account with this email already exists');
      throw err;
    }
  }

  /** Every attempt counts against both the IP and the email limit (AB-4). */
  async function login(input: LoginBody, ip: string): Promise<AuthResult> {
    const t = now();
    await checkRateLimit(
      db,
      `login:ip:${ipKey(ip)}`,
      config.LOGIN_LIMIT_PER_15MIN,
      config.LOGIN_LIMIT_WINDOW_SECONDS,
      t,
    );
    await checkRateLimit(
      db,
      `login:email:${input.email}`,
      config.LOGIN_LIMIT_PER_15MIN,
      config.LOGIN_LIMIT_WINDOW_SECONDS,
      t,
    );

    const user = await repo.findUserByEmail(db, input.email);
    const ok = await verifyPassword(input.password, user?.passwordHash ?? (await getDummyHash()));
    if (!user || !ok) throw appError('INVALID_CREDENTIALS', 'Email or password is incorrect');
    return { token: signToken(user.id), user: publicUser(user) };
  }

  /** New token with the same authTime; refused 12 h after authTime or when the user is gone (D-6). */
  async function refresh(user: AuthUser): Promise<{ token: string }> {
    const nowSec = now().getTime() / 1000;
    if (nowSec - user.authTime > config.AUTH_REFRESH_MAX_AGE_SECONDS) {
      throw appError('UNAUTHENTICATED', 'Session expired, please log in again');
    }
    if (!UUID_RE.test(user.id) || !(await repo.userExists(db, user.id))) {
      throw appError('UNAUTHENTICATED', 'Authentication required');
    }
    return { token: signToken(user.id, user.authTime) };
  }

  return { register, login, refresh };
}

export type AuthService = ReturnType<typeof createAuthService>;

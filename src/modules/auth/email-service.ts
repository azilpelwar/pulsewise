import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import type pg from 'pg';
import type { Config } from '../../config.js';
import { withTransaction, type Queryable } from '../../db/pool.js';
import { appError, rateLimitedError } from '../../lib/errors.js';
import { checkRateLimit, ipKey } from '../../lib/rate-limit.js';
import * as emailRepo from './email-repo.js';
import { hashInviteCode } from './invite.js';
import type { Mailer } from './mailer/index.js';
import { loginEmail } from './mailer/templates.js';
import { newOpaqueToken, sha256 } from './refresh-service.js';
import * as authRepo from './repo.js';
import type { EmailStartBody, EmailVerifyBody, PublicUser } from './schema.js';

/** Wrong codes allowed per start; the last one burns the code (CR-1.2, DB CHECK attempts <= 5). */
export const MAX_CODE_ATTEMPTS = 5;

export interface EmailLoginDeps {
  db: pg.Pool;
  config: Pick<
    Config,
    | 'JWT_SECRET'
    | 'APP_NAME'
    | 'PUBLIC_BASE_URL'
    | 'REGISTRATION_MODE'
    | 'LOGIN_CODE_TTL_MIN'
    | 'EMAIL_START_EMAIL_LIMIT_PER_HOUR'
    | 'EMAIL_START_IP_LIMIT_PER_HOUR'
    | 'EMAIL_VERIFY_IP_LIMIT_PER_15MIN'
    | 'EMAIL_VERIFY_DAILY_FAIL_LIMIT'
  >;
  now: () => Date;
  mailer: Mailer;
}

const DAY_SEC = 86_400;

export type CodeOutcome = 'ok' | 'invalid';

const codeInvalid = () => appError('CODE_INVALID', 'This code or link is not valid. Request a new one.');
const publicUser = (u: authRepo.UserWithHash): PublicUser => ({
  id: u.id,
  email: u.email,
  createdAt: u.createdAt,
});

/** Email code or link sign-in (CR-1.1, CR-1.2, D-46). */
export function createEmailLogin(deps: EmailLoginDeps) {
  const { db, config, now, mailer } = deps;
  // The code HMAC key is derived from the server secret, so a database dump alone cannot test the 10^6 codes.
  const hmacKey = createHmac('sha256', config.JWT_SECRET).update('pulsewise:login-code:v1').digest();
  const codeHmac = (email: string, code: string) =>
    createHmac('sha256', hmacKey).update(`${email.toLowerCase()}\n${code}`).digest('hex');
  const sameHex = (a: string, b: string) => {
    const x = Buffer.from(a, 'hex');
    const y = Buffer.from(b, 'hex');
    return x.length === y.length && timingSafeEqual(x, y);
  };

  /**
   * Creates a code and link for `email` inside the caller's transaction, superseding any live one. The invite (if
   * any) is stored as its hash for verify. Returns the plain values; only their hashes are stored.
   */
  async function issueLoginCode(
    client: Queryable,
    email: string,
    invite?: string | null,
  ): Promise<{ code: string; token: string; id: string; superseded: string[] }> {
    const t = now();
    const code = String(randomInt(0, 1_000_000)).padStart(6, '0');
    const token = newOpaqueToken();
    await emailRepo.lockEmail(client, email);
    const superseded = await emailRepo.consumeLiveCodes(client, email, t);
    const id = await emailRepo.insertCode(client, {
      email,
      codeHmac: codeHmac(email, code),
      linkTokenHash: sha256(token),
      inviteCodeHash: invite?.trim() ? hashInviteCode(invite) : null,
      expiresAt: new Date(t.getTime() + config.LOGIN_CODE_TTL_MIN * 60_000),
      createdAt: t,
    });
    return { code, token, id, superseded };
  }

  /**
   * Checks `code` against the live code of `email` and consumes it when right. A wrong code counts one attempt; the
   * MAX_CODE_ATTEMPTS-th burns it. Returns the outcome instead of throwing so the caller can commit the attempt.
   */
  async function consumeLoginCode(client: Queryable, email: string, code: string): Promise<CodeOutcome> {
    const t = now();
    const row = await emailRepo.findLiveCodeForUpdate(client, email);
    if (!row || row.expiresAt.getTime() <= t.getTime()) return 'invalid';
    if (!sameHex(codeHmac(email, code), row.codeHmac)) {
      await emailRepo.recordWrongAttempt(client, row.id, t, MAX_CODE_ATTEMPTS);
      return 'invalid';
    }
    await emailRepo.markConsumed(client, row.id, t);
    return 'ok';
  }

  /** POST /auth/email/start: always the same answer; never looks the email up (no account enumeration). */
  async function start(input: EmailStartBody, ip: string): Promise<void> {
    const t = now();
    await checkRateLimit(db, `email-start:ip:${ipKey(ip)}`, config.EMAIL_START_IP_LIMIT_PER_HOUR, 3600, t);
    await checkRateLimit(
      db,
      `email-start:email:${input.email}`,
      config.EMAIL_START_EMAIL_LIMIT_PER_HOUR,
      3600,
      t,
    );
    const link = (token: string) => `${config.PUBLIC_BASE_URL}/login/link#token=${token}`;
    // The code row is committed first and the email is sent after the commit, so a slow mail server never holds a
    // pool client or the email's advisory lock. If sending fails, the new code is consumed and the code it superseded
    // is live again (unless another start superseded it meanwhile), so the previous email still works.
    const issued = await withTransaction(
      (client) => issueLoginCode(client, input.email, input.inviteCode),
      db,
    );
    try {
      await mailer.send({
        to: input.email,
        ...loginEmail({
          appName: config.APP_NAME,
          code: issued.code,
          link: link(issued.token),
          ttlMinutes: config.LOGIN_CODE_TTL_MIN,
        }),
      });
    } catch (err) {
      await withTransaction(async (client) => {
        await emailRepo.lockEmail(client, input.email);
        await emailRepo.revertStart(client, input.email, issued.id, issued.superseded, now());
      }, db).catch(() => undefined); // the send failure is the error to report
      throw err;
    }
    if (Math.random() < 0.01) await emailRepo.sweepExpiredCodes(db, new Date(t.getTime() - 86_400_000));
  }

  /**
   * Finds or creates the account for a consumed code row, inside the same transaction. Registration modes apply
   * only when an account would be created; the invite use and the insert share the transaction (D-12), so a mode
   * error rolls everything back, the code included.
   */
  async function signInOrCreate(
    client: Queryable,
    row: emailRepo.LoginCodeRow,
  ): Promise<{ user: PublicUser; created: boolean }> {
    const existing = await authRepo.findUserByEmail(client, row.email);
    if (existing) return { user: publicUser(existing), created: false };
    if (config.REGISTRATION_MODE === 'closed')
      throw appError('REGISTRATION_CLOSED', 'Registration is closed');
    if (config.REGISTRATION_MODE === 'invite') {
      if (!row.inviteCodeHash) throw appError('INVITE_REQUIRED', 'An invite code is required');
      if (!(await authRepo.redeemInvite(client, row.inviteCodeHash, now())))
        throw appError('INVITE_INVALID', 'This invite code is not valid');
    }
    try {
      return { user: publicUser(await authRepo.insertUser(client, row.email, null)), created: true };
    } catch (err) {
      // Only an old password registration racing this verify can take the email; it rolls back and is retried.
      if ((err as { code?: string } | null)?.code === '23505') throw codeInvalid();
      throw err;
    }
  }

  /**
   * POST /auth/email/verify with `{ email, code }` or `{ token }`. Returns the user and whether it was created.
   * `onSignedIn` runs in the same transaction (the route issues the refresh token there).
   */
  async function verify(
    input: EmailVerifyBody,
    ip: string,
    onSignedIn: (client: Queryable, userId: string) => Promise<string>,
  ): Promise<{ user: PublicUser; created: boolean; refreshToken: string }> {
    await checkRateLimit(
      db,
      `email-verify:ip:${ipKey(ip)}`,
      config.EMAIL_VERIFY_IP_LIMIT_PER_15MIN,
      900,
      now(),
    );
    const failKey = input.email !== undefined ? `email-verify:email:${input.email.toLowerCase()}` : null;
    const result = await withTransaction(async (client) => {
      let row: emailRepo.LoginCodeRow | null;
      if (input.token !== undefined) {
        row = await emailRepo.findLiveByLinkHashForUpdate(client, sha256(input.token));
        if (!row || row.expiresAt.getTime() <= now().getTime()) return null;
      } else {
        // The per-email daily cap is checked and counted under the email's lock, in this transaction, so parallel
        // guesses cannot all read the count before any of them adds to it.
        await emailRepo.lockEmail(client, input.email!);
        const t = now();
        const failed = await emailRepo.countWindow(client, failKey!, DAY_SEC, t);
        if (failed >= config.EMAIL_VERIFY_DAILY_FAIL_LIMIT) {
          const end = (Math.floor(t.getTime() / 1000 / DAY_SEC) + 1) * DAY_SEC * 1000;
          throw rateLimitedError(Math.max(1, Math.ceil((end - t.getTime()) / 1000)));
        }
        row = await emailRepo.findLiveCodeForUpdate(client, input.email!);
        if ((await consumeLoginCode(client, input.email!, input.code!)) !== 'ok') {
          // A wrong code (or none live) counts toward the per-email daily cap; committed with the attempt.
          await checkRateLimit(client, failKey!, Number.MAX_SAFE_INTEGER, DAY_SEC, t);
          return null;
        }
      }
      await emailRepo.markConsumed(client, row!.id, now());
      const signedIn = await signInOrCreate(client, row!);
      return { ...signedIn, refreshToken: await onSignedIn(client, signedIn.user.id) };
    }, db);
    // After the commit, so a wrong attempt (and its count toward the daily cap) is kept.
    if (!result) throw codeInvalid();
    return result;
  }

  return { start, verify, issueLoginCode, consumeLoginCode };
}

export type EmailLogin = ReturnType<typeof createEmailLogin>;

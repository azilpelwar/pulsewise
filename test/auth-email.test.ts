// @covers auth, profile
import { createHash } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createInvite } from '../src/modules/auth/invite.js';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser, randomIp, uniqueEmail } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';
import { createOutbox, type Outbox } from './helpers/mail.js';

const T0 = new Date('2026-12-08T10:05:00.000Z');
const BASE = { RATE_LIMIT_MAX: '100000', REGISTRATION_MODE: 'open' };

interface Harness {
  app: FastifyInstance;
  outbox: Outbox;
  clock: { t: Date };
}

const opened: FastifyInstance[] = [];
async function harness(env: NodeJS.ProcessEnv = {}, extra: { logStream?: { write(m: string): void } } = {}) {
  const outbox = createOutbox();
  const clock = { t: new Date(T0) };
  const app = await makeApp({ ...BASE, ...env }, { now: () => clock.t, mailer: outbox.mailer, ...extra });
  opened.push(app);
  return { app, outbox, clock } satisfies Harness;
}

const start = (h: Harness, payload: Record<string, unknown>, ip = randomIp(), headers = {}) =>
  h.app.inject({ method: 'POST', url: '/api/auth/email/start', remoteAddress: ip, payload, headers });
const verify = (h: Harness, payload: Record<string, unknown>, ip = randomIp()) =>
  h.app.inject({ method: 'POST', url: '/api/auth/email/verify', remoteAddress: ip, payload });

let h: Harness;

beforeAll(async () => {
  await resetDb();
  h = await harness();
});

afterAll(async () => {
  for (const app of opened) await app.close();
  await closeTestPool();
});

describe('POST /api/auth/email/start', () => {
  it('sends one email with a code and a link and answers the same for any email', async () => {
    const { user } = await createUser(h.app);
    const fresh = uniqueEmail('new');
    const sentBefore = h.outbox.to(user.email).length; // createUser signed in by email once

    const a = await start(h, { email: user.email });
    const b = await start(h, { email: fresh });
    expect(a.statusCode).toBe(202);
    expect(b.statusCode).toBe(202);
    expect(a.body).toBe(b.body);
    expect(a.json()).toEqual({ sent: true });

    for (const [addr, before] of [
      [user.email, sentBefore],
      [fresh, 0],
    ] as const) {
      const mails = h.outbox.to(addr).slice(before);
      expect(mails).toHaveLength(1);
      expect(mails[0]!.text).toMatch(/\b\d{6}\b/);
      expect(h.outbox.linkFor(addr)).toMatch(
        /^http:\/\/localhost:8080\/login\/link#token=[A-Za-z0-9_-]{43}$/,
      );
    }
  });

  it('rejects a malformed email with 400', async () => {
    const res = await start(h, { email: 'not-an-email' });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('VALIDATION_ERROR');
  });

  it('stores only hashes of the code and the link token', async () => {
    const email = uniqueEmail('hash');
    await start(h, { email });
    const code = h.outbox.codeFor(email);
    const token = h.outbox.tokenFor(email);
    const { rows } = await testPool().query('SELECT * FROM email_login_codes WHERE email = $1', [email]);
    expect(rows).toHaveLength(1);
    const dump = JSON.stringify(rows);
    expect(dump).not.toContain(code);
    expect(dump).not.toContain(token);
    expect(rows[0].link_token_hash).toBe(createHash('sha256').update(token).digest('hex'));
    expect(rows[0].code_hmac).toMatch(/^[0-9a-f]{64}$/);
    // Not a plain sha256 of the code: a dump cannot be brute-forced without the server key.
    expect(rows[0].code_hmac).not.toBe(createHash('sha256').update(code).digest('hex'));
    expect(rows[0].code_hmac).not.toBe(createHash('sha256').update(`${email}:${code}`).digest('hex'));
  });

  it('limits starts per email and per IP', async () => {
    const email = uniqueEmail('limit');
    for (let i = 0; i < 5; i++) expect((await start(h, { email })).statusCode).toBe(202);
    const sixth = await start(h, { email });
    expect(sixth.statusCode).toBe(429);
    expect(sixth.json().error.code).toBe('RATE_LIMITED');
    expect(sixth.json().error.details[0].retryAfterSeconds).toBeGreaterThan(0);
    expect(sixth.headers['retry-after']).toBeDefined();
    expect(h.outbox.to(email)).toHaveLength(5);

    const ip = randomIp();
    for (let i = 0; i < 20; i++)
      expect((await start(h, { email: uniqueEmail('ip') }, ip)).statusCode).toBe(202);
    const over = await start(h, { email: uniqueEmail('ip') }, ip);
    expect(over.statusCode).toBe(429);
    expect(over.json().error.details[0].retryAfterSeconds).toBeGreaterThan(0);
  });

  it('builds the link from PUBLIC_BASE_URL only', async () => {
    const custom = await harness({ PUBLIC_BASE_URL: 'https://app.example.org' });
    const email = uniqueEmail('host');
    const res = await start(custom, { email }, randomIp(), {
      host: 'evil.example',
      'x-forwarded-host': 'evil.example',
      'x-forwarded-proto': 'http',
    });
    expect(res.statusCode).toBe(202);
    const link = custom.outbox.linkFor(email);
    expect(link.startsWith('https://app.example.org/login/link#token=')).toBe(true);
    expect(custom.outbox.to(email)[0]!.text).not.toContain('evil.example');
    expect(custom.outbox.to(email)[0]!.html).not.toContain('evil.example');
  });
});

describe('POST /api/auth/email/verify', () => {
  it('expires codes after 10 minutes and accepts each once', async () => {
    const email = uniqueEmail('exp');
    await start(h, { email });
    const code = h.outbox.codeFor(email);
    h.clock.t = new Date(T0.getTime() + 10 * 60_000 + 1000);
    try {
      const late = await verify(h, { email, code });
      expect(late.statusCode).toBe(401);
      expect(late.json().error.code).toBe('CODE_INVALID');
    } finally {
      h.clock.t = new Date(T0);
    }

    const email2 = uniqueEmail('once');
    await start(h, { email: email2 });
    const code2 = h.outbox.codeFor(email2);
    h.clock.t = new Date(T0.getTime() + 9 * 60_000);
    try {
      expect((await verify(h, { email: email2, code: code2 })).statusCode).toBe(200);
    } finally {
      h.clock.t = new Date(T0);
    }
    const again = await verify(h, { email: email2, code: code2 });
    expect(again.statusCode).toBe(401);
    expect(again.json().error.code).toBe('CODE_INVALID');
  });

  it('invalidates the previous code on a new start', async () => {
    const email = uniqueEmail('twice');
    await start(h, { email });
    const first = h.outbox.codeFor(email);
    const firstToken = h.outbox.tokenFor(email);
    await start(h, { email });
    const second = h.outbox.codeFor(email);
    if (first !== second) {
      const old = await verify(h, { email, code: first });
      expect(old.statusCode).toBe(401);
      expect(old.json().error.code).toBe('CODE_INVALID');
    }
    const oldLink = await verify(h, { token: firstToken });
    expect(oldLink.statusCode).toBe(401);
    expect(oldLink.json().error.code).toBe('CODE_INVALID');
    expect((await verify(h, { email, code: second })).statusCode).toBe(200);
  });

  it('signs in an existing user and creates a new one with the code', async () => {
    const { user } = await createUser(h.app);
    await start(h, { email: user.email });
    const res = await verify(h, { email: user.email, code: h.outbox.codeFor(user.email) });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body).toEqual({ token: expect.any(String), user, created: false });
    expect(res.headers['set-cookie']).toMatch(/^pw_refresh=[A-Za-z0-9_-]{43};/);
    // The access token works on a protected route.
    const me = await h.app.inject({ method: 'GET', url: '/api/me/profile', headers: authHeader(body.token) });
    expect(me.statusCode).toBe(200);

    const email = uniqueEmail('Fresh').toUpperCase();
    await start(h, { email });
    const created = await verify(h, { email, code: h.outbox.codeFor(email) });
    expect(created.statusCode).toBe(200);
    const cb = created.json();
    expect(cb.created).toBe(true);
    expect(cb.user).toEqual({
      id: expect.any(String),
      email: email.toLowerCase(),
      createdAt: expect.any(String),
    });
    const { rows } = await testPool().query('SELECT id, password_hash FROM users WHERE email = $1', [email]);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(cb.user.id);
    expect(rows[0].password_hash).toBeNull();

    // The second sign-in of the new account is not a creation.
    await start(h, { email });
    const again = await verify(h, { email, code: h.outbox.codeFor(email) });
    expect(again.json()).toMatchObject({ created: false, user: { id: cb.user.id } });
  });

  it('signs in with the link token', async () => {
    const email = uniqueEmail('link');
    await start(h, { email });
    const code = h.outbox.codeFor(email);
    const res = await verify(h, { token: h.outbox.tokenFor(email) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ token: expect.any(String), created: true, user: { email } });
    expect(res.headers['set-cookie']).toMatch(/^pw_refresh=/);
    const byCode = await verify(h, { email, code });
    expect(byCode.statusCode).toBe(401);
    expect(byCode.json().error.code).toBe('CODE_INVALID');
    const reuse = await verify(h, { token: h.outbox.tokenFor(email) });
    expect(reuse.statusCode).toBe(401);
  });

  it('validates the body: one form only, 6-digit codes, bounded token', async () => {
    const email = uniqueEmail('val');
    for (const payload of [
      {},
      { email },
      { email, code: '12345' },
      { email, code: 'abcdef' },
      { token: 'x'.repeat(129) },
      { email, code: '123456', token: 'abc' },
    ]) {
      const res = await verify(h, payload);
      expect(res.statusCode, JSON.stringify(payload)).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    }
    const unknown = await verify(h, { token: 'A'.repeat(43) });
    expect(unknown.statusCode).toBe(401);
    expect(unknown.json().error.code).toBe('CODE_INVALID');
    const noStart = await verify(h, { email: uniqueEmail('none'), code: '123456' });
    expect(noStart.statusCode).toBe(401);
    expect(noStart.json().error.code).toBe('CODE_INVALID');
  });

  it('burns the code after five wrong attempts', async () => {
    const email = uniqueEmail('burn');
    await start(h, { email });
    const code = h.outbox.codeFor(email);
    const wrong = code === '000000' ? '000001' : '000000';
    for (let i = 0; i < 5; i++) {
      const res = await verify(h, { email, code: wrong });
      expect(res.statusCode).toBe(401);
      expect(res.json().error.code).toBe('CODE_INVALID');
    }
    const right = await verify(h, { email, code });
    expect(right.statusCode).toBe(401);
    expect(right.json().error.code).toBe('CODE_INVALID');
    const link = await verify(h, { token: h.outbox.tokenFor(email) });
    expect(link.statusCode).toBe(401);
  });

  it('limits verify attempts per IP', async () => {
    const ip = randomIp();
    for (let i = 0; i < 30; i++) {
      const res = await verify(h, { email: uniqueEmail('guess'), code: '123456' }, ip);
      expect(res.statusCode).toBe(401);
    }
    const over = await verify(h, { email: uniqueEmail('guess'), code: '123456' }, ip);
    expect(over.statusCode).toBe(429);
    expect(over.json().error.code).toBe('RATE_LIMITED');
  });

  it('applies invite mode when verify would create an account', async () => {
    const inv = await harness({ REGISTRATION_MODE: 'invite' });
    const run = async (inviteCode?: string) => {
      const email = uniqueEmail('inv');
      await start(inv, inviteCode === undefined ? { email } : { email, inviteCode });
      return verify(inv, { email, code: inv.outbox.codeFor(email) });
    };

    const none = await run();
    expect(none.statusCode).toBe(400);
    expect(none.json().error.code).toBe('INVITE_REQUIRED');
    const blank = await run('   ');
    expect(blank.statusCode).toBe(400);
    expect(blank.json().error.code).toBe('INVITE_REQUIRED');

    const unknown = await run('AAAABBBBCCCCDDDDEEEEFFFFGGGGHHHH');
    expect(unknown.statusCode).toBe(422);
    expect(unknown.json().error.code).toBe('INVITE_INVALID');

    const expired = await createInvite(testPool(), {
      uses: 5,
      days: 1,
      now: new Date(T0.getTime() - 2 * 86_400_000),
    });
    const exp = await run(expired.code);
    expect(exp.statusCode).toBe(422);
    expect(exp.json().error.code).toBe('INVITE_INVALID');

    const one = await createInvite(testPool(), { uses: 1, days: 14, now: T0 });
    const ok = await run(one.code.toLowerCase());
    expect(ok.statusCode).toBe(200);
    expect(ok.json().created).toBe(true);
    const { rows } = await testPool().query('SELECT uses FROM invite_codes ORDER BY created_at DESC LIMIT 1');
    expect(rows[0].uses).toBe(1);

    const usedUp = await run(one.code);
    expect(usedUp.statusCode).toBe(422);
    expect(usedUp.json().error.code).toBe('INVITE_INVALID');

    // An existing user needs no invite.
    const { user } = await createUser(h.app);
    await start(inv, { email: user.email });
    const existing = await verify(inv, { email: user.email, code: inv.outbox.codeFor(user.email) });
    expect(existing.statusCode).toBe(200);
    expect(existing.json()).toMatchObject({ created: false, user: { id: user.id } });
  });

  it('refuses new accounts but signs in existing users in closed mode', async () => {
    const closed = await harness({ REGISTRATION_MODE: 'closed' });
    const email = uniqueEmail('closed');
    const st = await start(closed, { email });
    expect(st.statusCode).toBe(202);
    const res = await verify(closed, { email, code: closed.outbox.codeFor(email) });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe('REGISTRATION_CLOSED');
    const { rowCount } = await testPool().query('SELECT 1 FROM users WHERE email = $1', [email]);
    expect(rowCount).toBe(0);

    const { user } = await createUser(h.app);
    await start(closed, { email: user.email });
    const ok = await verify(closed, { email: user.email, code: closed.outbox.codeFor(user.email) });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().user.id).toBe(user.id);
  });

  it('redeems a single-use invite exactly once under concurrency', async () => {
    const inv = await harness({ REGISTRATION_MODE: 'invite' });
    const invite = await createInvite(testPool(), { uses: 1, days: 14, now: T0 });
    const emails = Array.from({ length: 20 }, () => uniqueEmail('race'));
    for (const email of emails) await start(inv, { email, inviteCode: invite.code });
    const results = await Promise.all(
      emails.map((email) => verify(inv, { email, code: inv.outbox.codeFor(email) })),
    );
    const codes = results.map((r) => r.statusCode).sort();
    expect(codes.filter((c) => c === 200)).toHaveLength(1);
    expect(codes.filter((c) => c === 422)).toHaveLength(19);
    const { rows } = await testPool().query('SELECT count(*)::int AS n FROM users WHERE email = ANY($1)', [
      emails,
    ]);
    expect(rows[0].n).toBe(1);
    const used = await testPool().query('SELECT uses FROM invite_codes WHERE code_hash = $1', [
      createHash('sha256').update(invite.code).digest('hex'),
    ]);
    expect(used.rows[0].uses).toBe(1);
  });

  it('signs in a password-era user by email', async () => {
    // A user created by the old register (ST-01) still has a scrypt hash; it is never read again (CR-1.3).
    const email = uniqueEmail('pw-era');
    const hash = 'scrypt$16384$8$1$c2FsdHNhbHRzYWx0c2FsdA==$' + Buffer.alloc(64, 1).toString('base64');
    const { rows } = await testPool().query<{ id: string }>(
      'INSERT INTO users (email, password_hash) VALUES ($1, $2) RETURNING id',
      [email, hash],
    );
    await start(h, { email: email.toUpperCase() });
    const res = await verify(h, { email, code: h.outbox.codeFor(email) });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ created: false, user: { id: rows[0]!.id, email } });
    const after = await testPool().query('SELECT password_hash FROM users WHERE id = $1', [rows[0]!.id]);
    expect(after.rows[0].password_hash).toBe(hash);
    // The password route itself is gone since the ST-25 cut-over.
    const login = await h.app.inject({
      method: 'POST',
      url: '/api/auth/login',
      remoteAddress: randomIp(),
      payload: { email, password: 'Passw0rd!' },
    });
    expect(login.statusCode).toBe(404);
  });

  it('keeps codes and tokens out of the logs', async () => {
    const lines: string[] = [];
    const logged = await harness({ LOG_LEVEL: 'trace' }, { logStream: { write: (m) => lines.push(m) } });
    const email = uniqueEmail('logs');
    await start(logged, { email, inviteCode: 'SECRETINVITE' });
    const code = logged.outbox.codeFor(email);
    const linkToken = logged.outbox.tokenFor(email);
    const v = await verify(logged, { email, code });
    expect(v.statusCode).toBe(200);
    const jwt = v.json().token as string;
    const cookie = /pw_refresh=([^;]+)/.exec(String(v.headers['set-cookie']))![1]!;
    const r = await logged.app.inject({
      method: 'POST',
      url: '/api/auth/refresh',
      remoteAddress: randomIp(),
      headers: { 'content-type': 'application/json', cookie: `pw_refresh=${cookie}` },
    });
    expect(r.statusCode).toBe(200);
    const newCookie = /pw_refresh=([^;]+)/.exec(String(r.headers['set-cookie']))![1]!;
    const text = lines.join('\n');
    expect(lines.length).toBeGreaterThan(0);
    for (const secret of [code, linkToken, jwt, cookie, newCookie, r.json().token, 'SECRETINVITE']) {
      expect(text).not.toContain(secret);
    }
  });
});

describe('DELETE /api/me { code }', () => {
  it('deletes the account with a fresh email code', async () => {
    const email = uniqueEmail('del');
    await start(h, { email });
    const signIn = await verify(h, { email, code: h.outbox.codeFor(email) });
    const { token, user } = signIn.json();
    const del = (payload?: Record<string, unknown>) =>
      h.app.inject({
        method: 'DELETE',
        url: '/api/me',
        headers: authHeader(token),
        ...(payload ? { payload } : {}),
      });

    const noBody = await del();
    expect(noBody.statusCode).toBe(400);
    expect(noBody.json().error.code).toBe('VALIDATION_ERROR');

    await start(h, { email });
    const code = h.outbox.codeFor(email);
    const wrong = await del({ code: code === '111111' ? '222222' : '111111' });
    expect(wrong.statusCode).toBe(401);
    expect(wrong.json().error.code).toBe('CODE_INVALID');
    expect((await testPool().query('SELECT 1 FROM users WHERE id = $1', [user.id])).rowCount).toBe(1);

    // A link token is not accepted for deletion.
    const byToken = await del({ code: h.outbox.tokenFor(email) });
    expect(byToken.statusCode).toBe(400);

    const ok = await del({ code });
    expect(ok.statusCode).toBe(204);
    expect(ok.headers['set-cookie']).toMatch(/pw_refresh=;.*Max-Age=0/);
    expect((await testPool().query('SELECT 1 FROM users WHERE id = $1', [user.id])).rowCount).toBe(0);
    expect(
      (await testPool().query('SELECT 1 FROM refresh_tokens WHERE user_id = $1', [user.id])).rowCount,
    ).toBe(0);
    expect(
      (await testPool().query('SELECT 1 FROM email_login_codes WHERE email = $1', [email])).rowCount,
    ).toBe(0);
  });

  it('refuses the password form since the cut-over', async () => {
    const { token, user } = await createUser(h.app);
    for (const payload of [{ password: 'Passw0rd!' }, {}]) {
      const res = await h.app.inject({
        method: 'DELETE',
        url: '/api/me',
        headers: authHeader(token),
        payload,
      });
      expect(res.statusCode).toBe(400);
      expect(res.json().error.code).toBe('VALIDATION_ERROR');
    }
    expect((await testPool().query('SELECT 1 FROM users WHERE id = $1', [user.id])).rowCount).toBe(1);
  });
});

describe('wrong-code cap, mailer failure and concurrency', () => {
  const wrongFor = (code: string) => (code === '000000' ? '000001' : '000000');

  it('caps wrong codes per email over 24 hours across several starts', async () => {
    const email = uniqueEmail('daily');
    const wrong = (c: string) => verify(h, { email, code: wrongFor(c) });
    let sent = 0;
    for (const n of [4, 4, 2]) {
      await start(h, { email });
      sent += 1;
      const code = h.outbox.codeFor(email);
      for (let i = 0; i < n; i++) expect((await wrong(code)).statusCode).toBe(401);
    }
    expect(sent).toBe(3);
    const eleventh = await wrong('123456');
    expect(eleventh.statusCode).toBe(429);
    expect(eleventh.json().error.code).toBe('RATE_LIMITED');
    expect(eleventh.json().error.details[0].retryAfterSeconds).toBeGreaterThan(0);
    // Even the right code is refused until the window passes.
    await start(h, { email });
    const right = await verify(h, { email, code: h.outbox.codeFor(email) });
    expect(right.statusCode).toBe(429);
  });

  it('keeps the previous code valid when the mailer fails', async () => {
    const outbox = createOutbox();
    let fail = false;
    const app = await makeApp(
      { ...BASE },
      {
        now: () => T0,
        mailer: {
          async send(msg) {
            if (fail) throw new Error('smtp down');
            return outbox.mailer.send(msg);
          },
        },
      },
    );
    opened.push(app);
    const email = uniqueEmail('mailfail');
    const post = (url: string, payload: Record<string, unknown>) =>
      app.inject({ method: 'POST', url, remoteAddress: randomIp(), payload });
    expect((await post('/api/auth/email/start', { email })).statusCode).toBe(202);
    const code = outbox.codeFor(email);
    fail = true;
    const broken = await post('/api/auth/email/start', { email });
    expect(broken.statusCode).toBeGreaterThanOrEqual(500);
    fail = false;
    const ok = await post('/api/auth/email/verify', { email, code });
    expect(ok.statusCode).toBe(200);
  });

  it('keeps the previous code valid when a second start fails and the first code is used after it', async () => {
    // The new code row is committed before sending; a failed send revives the superseded code.
    const outbox = createOutbox();
    let fail = false;
    const app = await makeApp(
      { ...BASE },
      {
        now: () => T0,
        mailer: {
          async send(msg) {
            if (fail) throw new Error('smtp down');
            return outbox.mailer.send(msg);
          },
        },
      },
    );
    opened.push(app);
    const email = uniqueEmail('mailfail2');
    const post = (url: string, payload: Record<string, unknown>) =>
      app.inject({ method: 'POST', url, remoteAddress: randomIp(), payload });
    expect((await post('/api/auth/email/start', { email })).statusCode).toBe(202);
    const link = outbox.linkFor(email)!;
    fail = true;
    expect((await post('/api/auth/email/start', { email })).statusCode).toBeGreaterThanOrEqual(500);
    fail = false;
    // Exactly one live code, the first one, and its link still signs in.
    const { rows } = await testPool().query(
      'SELECT count(*)::int AS n FROM email_login_codes WHERE email = $1 AND consumed_at IS NULL',
      [email],
    );
    expect(rows[0].n).toBe(1);
    const ok = await post('/api/auth/email/verify', { token: link.split('#token=')[1] });
    expect(ok.statusCode).toBe(200);
  });

  it('sends the email outside the transaction: 25 slow sends do not hold the pool', async () => {
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    const hang = setTimeout(() => release(), 2000);
    const app = await makeApp(
      { ...BASE, DB_POOL_MAX: '5', EMAIL_START_IP_LIMIT_PER_HOUR: '1000' },
      {
        mailer: {
          async send() {
            await gate; // a mail server that takes ~2 s to answer
          },
        },
      },
    );
    opened.push(app);
    const started = Date.now();
    const starts = Array.from({ length: 25 }, (_, i) =>
      app.inject({
        method: 'POST',
        url: '/api/auth/email/start',
        remoteAddress: randomIp(),
        payload: { email: uniqueEmail(`slow${i}`) },
      }),
    );
    // Let every start reach the mailer, then check that the database still answers other requests at once.
    await new Promise((r) => setTimeout(r, 300));
    const t0 = Date.now();
    const health = await app.inject({ method: 'GET', url: '/api/health' });
    const healthMs = Date.now() - t0;
    expect(health.statusCode).toBe(200);
    expect(healthMs).toBeLessThan(1000);
    expect(Date.now() - started).toBeLessThan(2000); // answered while the sends were still hanging
    const done = await Promise.all(starts);
    clearTimeout(hang);
    expect(done.every((r) => r.statusCode === 202)).toBe(true);
  });

  it('accepts one of 20 parallel verifies of one code and issues one refresh token', async () => {
    const email = uniqueEmail('par');
    await start(h, { email });
    const code = h.outbox.codeFor(email);
    const results = await Promise.all(Array.from({ length: 20 }, () => verify(h, { email, code })));
    const codes = results.map((r) => r.statusCode);
    expect(codes.filter((c) => c === 200)).toHaveLength(1);
    // Replays of the used code count toward the per-email daily cap (EMAIL_VERIFY_DAILY_FAIL_LIMIT 10), checked under
    // the email's lock: 10 are 401 CODE_INVALID, the rest 429.
    expect(codes.filter((c) => c === 401)).toHaveLength(10);
    expect(codes.filter((c) => c === 429)).toHaveLength(9);
    const { rows } = await testPool().query(
      'SELECT count(*)::int AS n FROM refresh_tokens t JOIN users u ON u.id = t.user_id WHERE u.email = $1',
      [email],
    );
    expect(rows[0].n).toBe(1);
  });

  it('counts exactly five attempts and burns the code under 10 parallel wrong codes', async () => {
    const email = uniqueEmail('parwrong');
    await start(h, { email });
    const code = h.outbox.codeFor(email);
    const results = await Promise.all(
      Array.from({ length: 10 }, () => verify(h, { email, code: wrongFor(code) })),
    );
    for (const r of results) expect(r.statusCode).toBe(401);
    const { rows } = await testPool().query(
      'SELECT attempts, consumed_at FROM email_login_codes WHERE email = $1',
      [email],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].attempts).toBe(5);
    expect(rows[0].consumed_at).not.toBeNull();
    // The email's daily wrong-code cap is now spent too; the burned code's link is dead as well.
    expect((await verify(h, { token: h.outbox.tokenFor(email) })).statusCode).toBe(401);
  });
});

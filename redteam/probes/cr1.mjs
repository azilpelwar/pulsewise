// CR-1 delta (docs/CHANGE-REQUESTS.md): passwordless email sign-in, refresh cookie, guest import, DELETE /me { code }.
// Expectations come from the CR items (cited as CR-1.n docs/CHANGE-REQUESTS.md:<line>) and, where the CR leaves a
// number open, from D-46 (cited as such). Written by the coordinator for the CR-1 delta, not by an isolated attacker.
//
// Two passes (sign-in limits are per IP and sticky for an hour):
//   pass 1: app with EMAIL_START_IP_LIMIT_PER_HOUR=1000 EMAIL_VERIFY_IP_LIMIT_PER_15MIN=1000 → ./redteam/run.sh
//   pass 2: app with defaults and LOGIN_CODE_TTL_MIN=1 → RUN_LIMIT_PROBES=1 RUN_TTL_PROBES=1 ./redteam/run.sh cr1 abuse
// MAILPIT_URL (default http://127.0.0.1:8025) is where the stack's Mailpit HTTP API answers.
import crypto from 'node:crypto';
import { getUsers, signIn } from './_setup.mjs';

const MAILPIT_URL = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025').replace(/\/+$/, '');
const CR = (item, line) => `${item} docs/CHANGE-REQUESTS.md:${line}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const uniq = (tag) => `rt-cr1-${tag}-${crypto.randomUUID().slice(0, 8)}@example.com`;
const JSONH = { 'content-type': 'application/json' };

/** Newest email to `email` after `since`: { code, token } read from its text (polls up to 10 s). */
async function mailFor(email, since) {
  const deadline = Date.now() + 10_000;
  const q = encodeURIComponent(`to:"${email}"`);
  for (;;) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${q}&limit=1`).catch(() => null);
    const found = res?.ok ? (await res.json()).messages?.[0] : null;
    if (found && new Date(found.Created) >= since) {
      const msg = await (await fetch(`${MAILPIT_URL}/api/v1/message/${encodeURIComponent(found.ID)}`)).json();
      const text = msg.Text ?? '';
      return { code: /\b(\d{6})\b/.exec(text)?.[1] ?? null, token: /#token=([A-Za-z0-9_-]+)/.exec(text)?.[1] ?? null };
    }
    if (Date.now() > deadline) return null;
    await sleep(200);
  }
}

async function start(ctx, email, headers = {}) {
  const since = new Date(Date.now() - 1000);
  const r = await ctx.req('POST', '/auth/email/start', { body: { email }, headers });
  const mail = r.status === 202 ? await mailFor(email, since) : null;
  if (mail?.code) ctx.secrets.push(mail.code);
  if (mail?.token) ctx.secrets.push(mail.token);
  return { r, mail };
}

const cookieOf = (r) => (r.headers.get('set-cookie') ?? '').split(';')[0];
const wrongCode = (code) => String((Number(code) + 1) % 1_000_000).padStart(6, '0');

/** Signs in a fresh email and returns the raw verify response too (for cookie flags). */
async function freshSignIn(ctx, tag, headers = {}) {
  const email = uniq(tag);
  const { r, mail } = await start(ctx, email, headers);
  if (r.status !== 202 || !mail?.code) return { ok: false, status: `start ${r.status}` };
  const v = await ctx.req('POST', '/auth/email/verify', { body: { email, code: mail.code }, headers });
  if (v.status !== 200) return { ok: false, status: `verify ${v.status}` };
  ctx.secrets.push(v.json.token);
  return { ok: true, email, token: v.json.token, id: v.json.user.id, cookie: cookieOf(v), verify: v };
}

const refresh = (ctx, cookie, ct = 'application/json') =>
  ctx.req('POST', '/auth/refresh', { headers: { cookie, ...(ct ? { 'content-type': ct } : {}) }, raw: ct === 'application/json' ? '{}' : 'x=1' });

function guestSession(extra = {}) {
  const t0 = new Date(Date.now() - 3600_000).toISOString();
  return {
    clientId: crypto.randomUUID(),
    status: 'completed',
    startedAt: t0,
    completedAt: new Date(Date.now() - 1800_000).toISOString(),
    blocks: [{ exerciseId: 'squat', sets: 2, targetReps: 8, restSeconds: 60 }],
    sets: [
      { clientId: crypto.randomUUID(), exerciseId: 'squat', setNumber: 1, targetReps: 8, repsDone: 8, partialReps: 0, holdSeconds: 0, avgRepMs: 2000, topFormIssue: null, reps: [], rpe: 5, pain: 'none' },
    ],
    ...extra,
  };
}

export default async function (ctx) {
  const limitsOnly = process.env.RUN_LIMIT_PROBES === '1' || process.env.RUN_TTL_PROBES === '1';

  if (process.env.RUN_TTL_PROBES === '1') {
    // Code expiry (CR-1.1: 10 min; the app under test runs LOGIN_CODE_TTL_MIN=1).
    const email = uniq('ttl');
    const { r, mail } = await start(ctx, email);
    if (r.status !== 202 || !mail?.code) ctx.skip('code expires after LOGIN_CODE_TTL_MIN', `start ${r.status}`);
    else {
      await sleep(62_000);
      const v = await ctx.req('POST', '/auth/email/verify', { body: { email, code: mail.code } });
      ctx.check('code expires after its TTL (1 min run)', v.status === 401 && v.json?.error?.code === 'CODE_INVALID', '401 CODE_INVALID after expiry', `${v.status} ${v.json?.error?.code}`, CR('CR-1.1', 37));
    }
  }
  if (process.env.RUN_LIMIT_PROBES === '1') {
    // Per-IP verify limit (D-46: 30 per 15 min per IP): code guessing across many emails.
    let first429 = null;
    for (let i = 1; i <= 35; i++) {
      const v = await ctx.req('POST', '/auth/email/verify', { body: { email: uniq('ipv'), code: '000000' } });
      if (v.status === 429) { first429 = i; break; }
    }
    ctx.check('verify per-IP limit (code guessing across emails)', first429 !== null && first429 <= 31, '429 by ~30 verifies per 15 min per IP (D-46)', first429 ? `429 at #${first429}` : 'no 429 in 35', CR('CR-1.2', 41));
    // Per-IP start limit through the public entry (nginx): a spoofed X-Forwarded-For must not give each call a new IP.
    if (!ctx.WEB) ctx.skip('start per-IP limit with spoofed X-Forwarded-For', 'WEB_URL not set');
    else {
      let hit = null;
      for (let i = 1; i <= 25; i++) {
        const ip = `203.0.113.${i}`;
        const r = await ctx.req('POST', '/auth/email/start', { base: ctx.WEB + '/api', body: { email: uniq('xff') }, headers: { 'x-forwarded-for': ip, 'x-real-ip': ip } });
        if (r.status === 429) { hit = i; break; }
      }
      ctx.check('start per-IP limit holds with spoofed X-Forwarded-For (via :8080)', hit !== null && hit <= 21, '429 by ~20 starts per IP per hour (CR-1.1), spoofed XFF ignored', hit ? `429 at #${hit}` : 'no 429 in 25', CR('CR-1.1', 37));
    }
  }
  if (limitsOnly) return;

  const { A, B, flow } = await getUsers(ctx);

  // ---------- CR-1.1 start: no enumeration, validation, per-email limit ----------
  if (A.ok) {
    const known = await ctx.req('POST', '/auth/email/start', { body: { email: A.email.toUpperCase() } });
    const unknown = await ctx.req('POST', '/auth/email/start', { body: { email: uniq('ghost') } });
    ctx.check('start: same status and body for known/unknown email', known.status === 202 && unknown.status === 202 && known.text === unknown.text, '202 identical body (no account enumeration)', `${known.status} ${known.text} / ${unknown.status} ${unknown.text}`, CR('CR-1.1', 37));
  } else ctx.skip('start enumeration', 'no user A');
  {
    const r = await ctx.req('POST', '/auth/email/start', { body: { email: 'not-an-email' } });
    ctx.check('start: invalid email → 400', r.status === 400 && ctx.errShape(r), '400 VALIDATION_ERROR', `${r.status} ${r.json?.error?.code}`, CR('CR-1.1', 37));
    const big = await ctx.req('POST', '/auth/email/start', { body: { email: 'a'.repeat(250) + '@example.com' } });
    ctx.check('start: email > 254 chars → 400', big.status === 400, '400 VALIDATION_ERROR (FR-1 ≤254)', `${big.status}`, CR('CR-1.1', 37));
  }
  {
    const email = uniq('perm');
    const codes = [];
    for (let i = 1; i <= 6; i++) codes.push((await ctx.req('POST', '/auth/email/start', { body: { email } })).status);
    const r6 = codes[5];
    ctx.check('start: 5 per email per hour, 6th → 429', codes.slice(0, 5).every((s) => s === 202) && r6 === 429, '202 ×5 then 429 RATE_LIMITED', codes.join(','), CR('CR-1.1', 37));
  }

  {
    // The per-email limit applies to the normalised email: case and surrounding spaces do not give a new bucket.
    const email = uniq('case');
    const variants = [email, email.toUpperCase(), ` ${email} `, email.replace(/^r/, 'R'), email.toUpperCase(), email];
    const st = [];
    for (const e of variants) st.push((await ctx.req('POST', '/auth/email/start', { body: { email: e } })).status);
    ctx.check('per-email start limit uses the normalised email', st.slice(0, 5).every((s) => s === 202) && st[5] === 429, '202 ×5 then 429 across case/space variants', st.join(','), CR('CR-1.1', 37));
  }

  // ---------- CR-1.1/1.2 newest code wins, code guessing caps ----------
  {
    const email = uniq('newest');
    const first = await start(ctx, email);
    const second = await start(ctx, email);
    if (!first.mail?.code || !second.mail?.code) ctx.skip('newest code wins', 'no email from Mailpit');
    else {
      const old = first.mail.code === second.mail.code ? null : await ctx.req('POST', '/auth/email/verify', { body: { email, code: first.mail.code } });
      const fresh = await ctx.req('POST', '/auth/email/verify', { body: { email, code: second.mail.code } });
      ctx.check('a new start invalidates the previous code', (old === null || (old.status === 401 && old.json?.error?.code === 'CODE_INVALID')) && fresh.status === 200, 'old code 401 CODE_INVALID, newest 200', `${old?.status ?? 'same-code'} / ${fresh.status}`, CR('CR-1.1', 37));
      const reuse = await ctx.req('POST', '/auth/email/verify', { body: { email, code: second.mail.code } });
      ctx.check('code is single use', reuse.status === 401 && reuse.json?.error?.code === 'CODE_INVALID', '401 CODE_INVALID on second use', `${reuse.status} ${reuse.json?.error?.code}`, CR('CR-1.1', 37));
    }
  }
  {
    const email = uniq('guess');
    const s1 = await start(ctx, email);
    if (!s1.mail?.code) ctx.skip('code burns after 5 wrong', 'no email');
    else {
      const bad = wrongCode(s1.mail.code);
      const st = [];
      for (let i = 0; i < 5; i++) {
        const v = await ctx.req('POST', '/auth/email/verify', { body: { email, code: bad } });
        st.push(`${v.status}${v.json?.error?.code === 'CODE_INVALID' ? '' : ':' + v.json?.error?.code}`);
      }
      const right = await ctx.req('POST', '/auth/email/verify', { body: { email, code: s1.mail.code } });
      ctx.check('5 wrong codes burn the code (right code then 401)', st.every((s) => s === '401') && right.status === 401, '401 CODE_INVALID ×5, then the right code 401', `${st.join(',')} then ${right.status}`, CR('CR-1.2', 41));
      // Daily cap per email (D-46: 10 wrong per 24 h across starts). 6 wrong so far (5 + the burned right one).
      const s2 = await start(ctx, email);
      const st2 = [];
      for (let i = 0; i < 5; i++) st2.push((await ctx.req('POST', '/auth/email/verify', { body: { email, code: wrongCode(s2.mail?.code ?? '000000') } })).status);
      const after = s2.mail?.code ? await ctx.req('POST', '/auth/email/verify', { body: { email, code: s2.mail.code } }) : null;
      const s3 = await start(ctx, email);
      const right3 = s3.mail?.code ? await ctx.req('POST', '/auth/email/verify', { body: { email, code: s3.mail.code } }) : null;
      ctx.check('per-email daily cap of wrong codes → 429, even for the right code', st2.slice(0, 4).every((s) => s === 401) && st2[4] === 429 && right3?.status === 429 && right3?.json?.error?.code === 'RATE_LIMITED', '401 until 10 wrong in 24 h, then 429 RATE_LIMITED for any code (D-46)', `${st2.join(',')}; burned-right ${after?.status}; fresh right code ${right3?.status} ${right3?.json?.error?.code}`, CR('CR-1.2', 41));
    }
  }

  // ---------- CR-1.1 link token single use; code and link are one row ----------
  {
    const email = uniq('link');
    const s = await start(ctx, email);
    if (!s.mail?.token) ctx.skip('link token single use', 'no link token in the email');
    else {
      const v1 = await ctx.req('POST', '/auth/email/verify', { body: { token: s.mail.token } });
      const v2 = await ctx.req('POST', '/auth/email/verify', { body: { token: s.mail.token } });
      const code = await ctx.req('POST', '/auth/email/verify', { body: { email, code: s.mail.code } });
      ctx.check('link token signs in once', v1.status === 200 && v1.json?.created === true && v2.status === 401 && v2.json?.error?.code === 'CODE_INVALID', '200 created:true, then 401 CODE_INVALID', `${v1.status} created=${v1.json?.created} / ${v2.status} ${v2.json?.error?.code}`, CR('CR-1.1', 37));
      ctx.check('code of a used link is dead too', code.status === 401, '401 CODE_INVALID (one email = one single-use sign-in)', `${code.status}`, CR('CR-1.1', 37));
      const forged = await ctx.req('POST', '/auth/email/verify', { body: { token: crypto.randomBytes(32).toString('base64url') } });
      ctx.check('forged link token → 401', forged.status === 401, '401 CODE_INVALID', `${forged.status}`, CR('CR-1.1', 37));
      const both = await ctx.req('POST', '/auth/email/verify', { body: { email, code: '123456', token: 'x' } });
      ctx.check('code and token together → 400', both.status === 400, '400 VALIDATION_ERROR (exactly one form)', `${both.status}`, CR('CR-1.2', 41));
    }
  }

  // ---------- CR-1.4 cookie flags, rotation, replay, CSRF, logout ----------
  const u = await freshSignIn(ctx, 'cookie');
  if (!u.ok) ctx.skip('refresh cookie probes', u.status);
  else {
    const sc = u.verify.headers.get('set-cookie') ?? '';
    const flags = {
      name: /^pw_refresh=/.test(sc),
      httpOnly: /;\s*HttpOnly/i.test(sc),
      strict: /;\s*SameSite=Strict/i.test(sc),
      path: /;\s*Path=\/api\/auth(;|$)/i.test(sc),
      maxAge: /;\s*Max-Age=7776000/i.test(sc),
      noSecure: !/;\s*Secure/i.test(sc),
    };
    ctx.check('refresh cookie flags on plain-HTTP localhost', Object.values(flags).every(Boolean), 'pw_refresh; HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=90 d; no Secure', sc.replace(/pw_refresh=[^;]+/, 'pw_refresh=…'), CR('CR-1.4', 47));
    ctx.check('verify body does not carry the refresh token', !u.verify.text.includes(u.cookie.split('=')[1]), 'refresh token only in the cookie', u.verify.text.includes(u.cookie.split('=')[1]) ? 'leaked in body' : 'not in body', CR('CR-1.4', 47));
    const [, payload] = u.token.split('.');
    const jwt = JSON.parse(Buffer.from(payload, 'base64url').toString());
    ctx.check('access JWT lives ≤ 1 h', jwt.exp - jwt.iat <= 3600, 'exp - iat ≤ 3600 s', `${jwt.exp - jwt.iat} s`, CR('CR-1.4', 47));

    const httpsSignIn = await freshSignIn(ctx, 'secure', { 'x-forwarded-proto': 'https' });
    if (!httpsSignIn.ok) ctx.skip('Secure flag over HTTPS', httpsSignIn.status);
    else {
      const sc2 = httpsSignIn.verify.headers.get('set-cookie') ?? '';
      ctx.check('refresh cookie Secure behind HTTPS proxy', /;\s*Secure/i.test(sc2), 'Secure when X-Forwarded-Proto https from the trusted proxy', /Secure/i.test(sc2) ? 'Secure' : 'no Secure', CR('CR-1.4', 47));
    }

    // CSRF: a cross-site form post can only send text/plain or form-urlencoded; neither may rotate or log out.
    const plain = await refresh(ctx, u.cookie, 'text/plain');
    const form = await refresh(ctx, u.cookie, 'application/x-www-form-urlencoded');
    const none = await refresh(ctx, u.cookie, null);
    ctx.check('refresh without JSON content type refused', [plain, form, none].every((r) => r.status === 400 && !r.headers.get('set-cookie')), '400, no new cookie (D-46 CSRF)', `${plain.status}/${form.status}/${none.status}`, CR('CR-1.4', 47));
    const lo = await ctx.req('POST', '/auth/logout', { headers: { cookie: u.cookie, 'content-type': 'text/plain' }, raw: 'x' });
    ctx.check('logout without JSON content type refused', lo.status === 400, '400 (D-46 CSRF)', `${lo.status}`, CR('CR-1.4', 47));
    const noCookie = await ctx.req('POST', '/auth/refresh', { headers: { ...JSONH, authorization: 'Bearer ' + u.token }, raw: '{}' });
    ctx.check('refresh with Bearer only (no cookie) → 401', noCookie.status === 401, '401 UNAUTHENTICATED (cookie only)', `${noCookie.status}`, CR('CR-1.4', 47));
    const garbage = await refresh(ctx, 'pw_refresh=' + crypto.randomBytes(32).toString('base64url'));
    ctx.check('refresh with forged cookie → 401', garbage.status === 401, '401 UNAUTHENTICATED', `${garbage.status}`, CR('CR-1.4', 47));

    // Rotation: c1 → c2 → c3, each new; replay of c1 after the grace window revokes the family (c3 dies too).
    const r1 = await refresh(ctx, u.cookie);
    const c2 = cookieOf(r1);
    const r2 = await refresh(ctx, c2);
    const c3 = cookieOf(r2);
    const rotated = r1.status === 200 && r2.status === 200 && c2 !== u.cookie && c3 !== c2 && c2.startsWith('pw_refresh=') && typeof r1.json?.token === 'string';
    ctx.check('refresh rotates the cookie and returns a new access token', rotated, '200 { token, user } + new pw_refresh each time', `${r1.status}/${r2.status} distinct=${c2 !== u.cookie && c3 !== c2}`, CR('CR-1.4', 47));
    const replaySoon = await refresh(ctx, u.cookie);
    ctx.check('replayed rotated cookie → 401', replaySoon.status === 401, '401', `${replaySoon.status}`, CR('CR-1.4', 47));
    await sleep(11_500); // D-46: a replay within 10 s is a benign two-tab race; after that it revokes the family
    const replay = await refresh(ctx, u.cookie);
    const latest = await refresh(ctx, c3);
    ctx.check('replay after grace revokes the whole family', replay.status === 401 && latest.status === 401, 'replayed 401 and the newest token of the family 401', `replay ${replay.status}, newest ${latest.status}`, CR('CR-1.4', 47));

    // Logout revokes this browser's token and clears the cookie.
    const v = await freshSignIn(ctx, 'logout');
    if (v.ok) {
      const out = await ctx.req('POST', '/auth/logout', { headers: { cookie: v.cookie, ...JSONH }, raw: '{}' });
      const cleared = /pw_refresh=;/.test(out.headers.get('set-cookie') ?? '') && /Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(out.headers.get('set-cookie') ?? '');
      const after = await refresh(ctx, v.cookie);
      ctx.check('logout revokes the refresh token and clears the cookie', out.status === 204 && cleared && after.status === 401, '204 + cleared cookie, then refresh 401', `${out.status} cleared=${cleared} refresh=${after.status}`, CR('CR-1.4', 47));
    } else ctx.skip('logout revokes', v.status);
  }

  // ---------- CR-1.3 removed password paths ----------
  for (const path of ['/auth/register', '/auth/login']) {
    const r = await ctx.req('POST', path, { body: { email: uniq('gone'), password: 'Passw0rd!' } });
    ctx.check(`${path} removed (404)`, r.status === 404, '404', `${r.status}`, CR('CR-1.3', 45));
  }

  // ---------- CR-1.9 import abuse ----------
  if (!A.ok || !B.ok) ctx.skip('import probes', 'no users');
  else {
    const HA = { authorization: 'Bearer ' + A.token };
    const HB = { authorization: 'Bearer ' + B.token };
    let r = await ctx.req('POST', '/me/import', { body: { sessions: [] } });
    ctx.check('import without token → 401', r.status === 401, '401 UNAUTHENTICATED', `${r.status}`, CR('CR-1.9', 65));

    // Mass assignment: server-owned fields in the session must not be trusted.
    const ma = guestSession({ id: flow.sessionId ?? crypto.randomUUID(), userId: A.id, planId: flow.planId ?? crypto.randomUUID(), source: 'plan', week: 1, sessionIndex: 0 });
    r = await ctx.req('POST', '/me/import', { headers: HB, body: { sessions: [ma], userId: A.id, source: 'plan' } });
    const sid = r.json?.sessions?.[0]?.id;
    const mine = sid ? await ctx.req('GET', `/sessions/${sid}`, { headers: HB }) : null;
    const notA = sid ? await ctx.req('GET', `/sessions/${sid}`, { headers: HA }) : null;
    const aStill = flow.sessionId ? await ctx.req('GET', `/sessions/${flow.sessionId}`, { headers: HA }) : null;
    ctx.check('import strips id/userId/planId/source (mass assignment)', r.status === 200 && sid && sid !== flow.sessionId && mine?.status === 200 && mine.json?.planId == null && notA?.status === 404 && (aStill === null || aStill.status === 200), '200, new server id owned by the importer, planId null, A untouched', `${r.status} newId=${sid !== flow.sessionId} planId=${mine?.json?.planId} A-reads=${notA?.status} A-own=${aStill?.status}`, CR('CR-1.9', 65));

    // Other user's ids: B sends the client id A already imported → B gets its own copy, A's stays A's.
    const shared = guestSession();
    const ra = await ctx.req('POST', '/me/import', { headers: HA, body: { sessions: [shared] } });
    const rb = await ctx.req('POST', '/me/import', { headers: HB, body: { sessions: [{ ...shared, blocks: [{ exerciseId: 'plank', sets: 1, targetSeconds: 20, restSeconds: 60 }], sets: [] }] } });
    const aId = ra.json?.sessions?.[0]?.id, bId = rb.json?.sessions?.[0]?.id;
    const aView = aId ? await ctx.req('GET', `/sessions/${aId}`, { headers: HA }) : null;
    const bOnA = aId ? await ctx.req('GET', `/sessions/${aId}`, { headers: HB }) : null;
    ctx.check("another user's client id never touches their session", ra.status === 200 && rb.status === 200 && aId && bId && aId !== bId && rb.json.sessions[0].imported === true && aView?.json?.blocks?.[0]?.exerciseId === 'squat' && bOnA?.status === 404, 'separate sessions per user; B cannot read or change A’s', `A ${ra.status} B ${rb.status} distinct=${aId !== bId} A-block=${aView?.json?.blocks?.[0]?.exerciseId} B-on-A=${bOnA?.status}`, CR('CR-1.9', 65));
    const again = await ctx.req('POST', '/me/import', { headers: HA, body: { sessions: [shared] } });
    ctx.check('import is idempotent per client id', again.status === 200 && again.json?.sessions?.[0]?.id === aId && again.json.sessions[0].imported === false, 'same server id, imported:false', `${again.status} sameId=${again.json?.sessions?.[0]?.id === aId} imported=${again.json?.sessions?.[0]?.imported}`, CR('CR-1.9', 65));

    // Body size: 268288 bytes accepted (whitespace padding), one byte more → 413.
    const LIMIT = 5 * 50 * 1024 + 12 * 1024;
    const base = JSON.stringify({ sessions: [] });
    const inside = await ctx.req('POST', '/me/import', { headers: { ...HA, ...JSONH }, raw: base + ' '.repeat(LIMIT - Buffer.byteLength(base)) });
    const outside = await ctx.req('POST', '/me/import', { headers: { ...HA, ...JSONH }, raw: base + ' '.repeat(LIMIT + 1 - Buffer.byteLength(base)) });
    ctx.check('import body limit 268288 B (just inside 200, +1 byte 413)', inside.status === 200 && outside.status === 413, '200 / 413 PAYLOAD_TOO_LARGE (D-46 import limit)', `${inside.status} / ${outside.status} ${outside.json?.error?.code}`, CR('CR-1.9', 65));
    const six = await ctx.req('POST', '/me/import', { headers: HA, body: { sessions: Array.from({ length: 6 }, () => guestSession()) } });
    ctx.check('more than 5 sessions per call → 400', six.status === 400, '400 VALIDATION_ERROR', `${six.status}`, CR('CR-1.9', 65));
    const badSet = await ctx.req('POST', '/me/import', { headers: HA, body: { sessions: [guestSession({ sets: [{ ...guestSession().sets[0], exerciseId: 'plank' }] })] } });
    ctx.check('imported set validated like the live endpoint', badSet.status === 400, '400 (set exercise not in session)', `${badSet.status}`, CR('CR-1.9', 65));

    // Lifetime cap: a fresh user imports 50 sessions in batches of 5, the 51st → 422 IMPORT_LIMIT_REACHED.
    const C = await signIn(ctx, uniq('cap'));
    if (!C.ok) ctx.skip('import lifetime cap', `sign-in ${C.status}`);
    else {
      const HC = { authorization: 'Bearer ' + C.token };
      const st = [];
      let lastBatch = null;
      for (let i = 0; i < 10; i++) {
        lastBatch = Array.from({ length: 5 }, () => guestSession());
        st.push((await ctx.req('POST', '/me/import', { headers: HC, body: { sessions: lastBatch } })).status);
      }
      const over = await ctx.req('POST', '/me/import', { headers: HC, body: { sessions: [guestSession()] } });
      const replay = await ctx.req('POST', '/me/import', { headers: HC, body: { sessions: lastBatch } });
      ctx.check('import lifetime cap 50 → 422 IMPORT_LIMIT_REACHED; replays still 200', st.every((s) => s === 200) && over.status === 422 && over.json?.error?.code === 'IMPORT_LIMIT_REACHED' && replay.status === 200, '200 ×10, then 422 IMPORT_LIMIT_REACHED, replay of a done batch 200', `${st.join(',')} → ${over.status} ${over.json?.error?.code}; replay ${replay.status}`, CR('CR-1.9', 65));
      const list = await ctx.req('GET', '/sessions?limit=100', { headers: HC });
      ctx.check('exactly 50 imported sessions stored', list.json?.total === 50, 'total 50', `total ${list.json?.total}`, CR('CR-1.9', 65));
    }
  }

  // ---------- CR-1.5 DELETE /me { code } ----------
  const D = await freshSignIn(ctx, 'delete');
  if (!D.ok || !A.ok) ctx.skip('DELETE /me { code }', D.status ?? 'no A');
  else {
    const HD = { authorization: 'Bearer ' + D.token };
    let r = await ctx.req('DELETE', '/me', { headers: HD, body: { password: 'Passw0rd!' } });
    ctx.check('DELETE /me { password } → 400', r.status === 400, '400 VALIDATION_ERROR (no passwords)', `${r.status}`, CR('CR-1.5', 52));
    r = await ctx.req('DELETE', '/me', { headers: HD, body: { code: '000000' } });
    ctx.check('DELETE /me without a fresh code → 401', r.status === 401 && r.json?.error?.code === 'CODE_INVALID', '401 CODE_INVALID', `${r.status} ${r.json?.error?.code}`, CR('CR-1.5', 52));
    r = await ctx.req('DELETE', '/me', { body: { code: '000000' } });
    ctx.check('DELETE /me without token → 401', r.status === 401 && r.json?.error?.code === 'UNAUTHENTICATED', '401 UNAUTHENTICATED', `${r.status}`, CR('CR-1.5', 52));
    // Someone else's code: A requests a code for A's email; D presents it on D's account.
    const sa = await start(ctx, A.email);
    if (sa.mail?.code) {
      r = await ctx.req('DELETE', '/me', { headers: HD, body: { code: sa.mail.code } });
      ctx.check("another account's code cannot delete this account", r.status === 401, '401 CODE_INVALID (code bound to the email)', `${r.status}`, CR('CR-1.5', 52));
    } else ctx.skip("another account's code", 'no email for A');
    const sd = await start(ctx, D.email);
    r = await ctx.req('DELETE', '/me', { headers: HD, body: { token: sd.mail?.token } });
    ctx.check('DELETE /me with the link token form → 400', r.status === 400, '400 (code only, D-46)', `${r.status}`, CR('CR-1.5', 52));
    r = await ctx.req('DELETE', '/me', { headers: HD, body: { code: sd.mail?.code } });
    const prof = await ctx.req('GET', '/me/profile', { headers: HD });
    const ref = await refresh(ctx, D.cookie);
    ctx.check('DELETE /me { code } deletes and revokes refresh', r.status === 204 && prof.status === 401 && ref.status === 401, '204, then access token 401 and refresh cookie 401', `${r.status} profile=${prof.status} refresh=${ref.status}`, CR('CR-1.5', 52));
  }
}

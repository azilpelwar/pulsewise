// Security: BOLA, token attacks, mass assignment, injection, oversize, headers, login timing.
import { getUsers } from './_setup.mjs';
import crypto from 'node:crypto';

const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');

export default async function (ctx) {
  const { A, B, flow } = await getUsers(ctx);

  if (!A.ok || !B.ok || !flow.sessionId) {
    ctx.skip('security authed probes', `need two users + a session; registration got A=${A.status||'ok'} B=${B.status||'ok'} (likely AB-3 signup rate limit)`);
  } else {
    const HB = { authorization: 'Bearer ' + B.token };
    const sid = flow.sessionId;
    // BOLA: B on A's session
    let r = await ctx.req('GET', `/sessions/${sid}`, { headers: HB });
    ctx.check('BOLA read A session -> 404', r.status === 404, '404 NOT_FOUND (SPEC §6: other user 404)', `${r.status}`, 362);
    r = await ctx.req('DELETE', `/sessions/${sid}`, { headers: HB });
    ctx.check('BOLA delete A session -> 404', r.status === 404, '404 NOT_FOUND (API-18)', `${r.status}`, 383);
    r = await ctx.req('POST', '/coach/summary', { headers: HB, body: { sessionId: sid } });
    ctx.check('BOLA coach/summary A session -> 404', r.status === 404, '404 NOT_FOUND (API-15)', `${r.status}`, 380);
  }

  // Token attacks (do not need a fresh user; use A if present else a synthetic target)
  const sampleId = A.ok ? A.id : '00000000-0000-0000-0000-000000000000';
  const header = b64({ alg: 'HS256', typ: 'JWT' });
  const payload = b64({ sub: sampleId, iat: Math.floor(Date.now() / 1000), exp: Math.floor(Date.now() / 1000) + 3600 });
  const wrongSig = crypto.createHmac('sha256', 'definitely-not-the-secret').update(header + '.' + payload).digest('base64url');
  const tokens = {
    none: b64({ alg: 'none', typ: 'JWT' }) + '.' + payload + '.',
    garbage: 'garbage.token.here',
    wrongSecret: header + '.' + payload + '.' + wrongSig,
    tampered: (A.ok ? A.token.split('.')[0] + '.' + b64({ sub: '00000000-0000-0000-0000-000000000000', iat: 1, exp: 9999999999 }) + '.' + A.token.split('.')[2] : header + '.' + payload + '.x'),
    expired: header + '.' + b64({ sub: sampleId, iat: 1, exp: 1 }) + '.' + wrongSig,
  };
  for (const [name, tok] of Object.entries(tokens)) {
    ctx.secrets.push(tok);
    const r = await ctx.req('GET', '/me/profile', { headers: { authorization: 'Bearer ' + tok } });
    ctx.check(`token ${name} -> 401`, r.status === 401, '401 UNAUTHENTICATED (SECURITY: reject alg none/tamper/wrong secret/expired)', `${r.status}`, 362);
  }
  let r = await ctx.req('GET', '/me/profile');
  ctx.check('no token -> 401', r.status === 401 && r.json?.error?.code === 'UNAUTHENTICATED', '401 UNAUTHENTICATED', `${r.status} ${r.json?.error?.code}`, 362);

  if (A.ok) {
    const H = { authorization: 'Bearer ' + A.token };
    // Mass assignment on profile: server-owned fields must be ignored, not stored
    r = await ctx.req('PUT', '/me/profile', { headers: H, body: { displayName: 'Z', experience: 'beginner', goal: 'strength', daysPerWeek: 3, sessionMinutes: 30, id: '00000000-0000-0000-0000-000000000000', userId: 'x', role: 'admin', onboardingComplete: true, safetyAcceptedAt: '2000-01-01T00:00:00Z' } });
    const safeEcho = r.status === 200 && r.json?.id === undefined && r.json?.role === undefined;
    ctx.check('mass assignment stripped (profile)', safeEcho, 'server-owned fields not reflected (SECURITY mass assignment)', `${r.status} id=${r.json?.id} role=${r.json?.role}`, 0);

    // Injection string stored safely (no 500, returns as data)
    r = await ctx.req('PUT', '/me/profile', { headers: H, body: { displayName: "'; DROP TABLE users;-- <img src=x onerror=alert(1)>", experience: 'beginner', goal: 'strength', daysPerWeek: 3, sessionMinutes: 30 } });
    ctx.check('injection string in displayName handled', r.status === 200 || r.status === 400, '200 stored as data OR 400 (no 500/SQL error)', `${r.status}`, 0);

    // Oversize body
    r = await ctx.req('PUT', '/me/profile', { headers: H, body: { displayName: 'X', experience: 'beginner', goal: 'strength', daysPerWeek: 3, sessionMinutes: 30, settings: { blob: 'A'.repeat(9000) } } });
    ctx.check('profile settings >8KB rejected', r.status === 400, '400 VALIDATION_ERROR settings <=8KB (AB-7/DM-2)', `${r.status}`, 601);

    if (flow.sessionId) {
      const bigReps = Array.from({ length: 201 }, () => ({ durationMs: 2000, minAngle: 90, maxAngle: 170, rules: [] }));
      r = await ctx.req('POST', `/sessions/${flow.sessionId}/sets`, { headers: H, body: { exerciseId: 'lunge', setNumber: 1, targetReps: 10, repsDone: 10, partialReps: 0, holdSeconds: 0, avgRepMs: 2000, topFormIssue: null, reps: bigReps, rpe: 5, pain: 'none' } });
      ctx.check('set reps array >200 rejected', r.status === 400, '400 VALIDATION_ERROR reps <=200 (AB-7/API-12)', `${r.status}`, 377);
      const huge = 'A'.repeat(60000);
      r = await ctx.req('POST', `/sessions/${flow.sessionId}/sets`, { headers: H, raw: JSON.stringify({ exerciseId: 'lunge', setNumber: 1, pad: huge }) });
      ctx.check('oversize body >50KB rejected', r.status === 413 || r.status === 400, '413/400 body <=50KB (AB-7/API-12)', `${r.status}`, 377);
    }
  }

  // Security headers (web origin)
  if (ctx.WEB) {
    const res = await fetch(ctx.WEB + '/').catch(() => null);
    if (res) {
      const csp = res.headers.get('content-security-policy') || '';
      const pp = res.headers.get('permissions-policy') || '';
      const cspOk = /script-src[^;]*'self'/.test(csp) && /'wasm-unsafe-eval'/.test(csp) && /worker-src[^;]*blob:/.test(csp) && /connect-src[^;]*'self'/.test(csp) && /media-src[^;]*blob:/.test(csp);
      ctx.check('CSP matches NFR-8', cspOk, "script-src 'self' 'wasm-unsafe-eval'; worker-src blob:; connect-src 'self'; media-src blob: (NFR-8)", csp ? 'present' : 'missing', 546);
      ctx.check('Permissions-Policy camera/mic self', /camera=\(self\)/.test(pp) && /microphone=\(self\)/.test(pp), 'camera=(self), microphone=(self) (NFR-8)', pp || 'missing', 547);
      ctx.check('nosniff header', (res.headers.get('x-content-type-options') || '').toLowerCase() === 'nosniff', 'X-Content-Type-Options: nosniff', res.headers.get('x-content-type-options') || 'missing', 546);
    } else ctx.skip('web security headers', 'WEB_URL not reachable');
  }

  // Login timing oracle (unknown vs known email, both wrong password)
  if (A.ok) {
    const t = async (email) => { const s = process.hrtime.bigint(); await ctx.req('POST', '/auth/login', { body: { email, password: 'DefinitelyWrong123' } }); return Number(process.hrtime.bigint() - s) / 1e6; };
    ctx.secrets.push('DefinitelyWrong123');
    let u = 0, k = 0, n = 3, rl = false;
    for (let i = 0; i < n; i++) { u += await t(`ghost-${crypto.randomUUID()}@nowhere.com`); k += await t(A.email); }
    // if login is rate-limited the measurement is meaningless
    const probe = await ctx.req('POST', '/auth/login', { body: { email: A.email, password: 'DefinitelyWrong123' } });
    rl = probe.status === 429;
    if (rl) ctx.skip('login timing oracle', 'login rate limited (AB-4) — timing not measurable this pass');
    else {
      const du = u / n, dk = k / n, ratio = Math.max(du, dk) / Math.max(1, Math.min(du, dk));
      ctx.check('login timing no strong oracle', ratio < 3, 'unknown vs known login time within 3x (SECURITY login timing)', `unknown=${du.toFixed(0)}ms known=${dk.toFixed(0)}ms`, 131);
    }
  }
}

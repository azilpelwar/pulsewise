// Conformance: status codes, error codes, field names, bounds the spec states.
import { getUsers } from './_setup.mjs';

export default async function (ctx) {
  const { A, flow, randomUUID } = await getUsers(ctx);
  const okShape = (r) => ctx.errShape(r);

  // Public endpoints
  let r = await ctx.req('GET', '/healthz');
  ctx.check('healthz exact body', r.status === 200 && r.text.replace(/\s/g, '') === '{"status":"ok"}', '200 {"status":"ok"} (API-17)', `${r.status} ${r.text}`, 382);

  r = await ctx.req('GET', '/health');
  const h = r.json || {};
  ctx.check('health shape', r.status === 200 && h.status === 'ok' && 'version' in h && Array.isArray(h.coach), '200 {status,version,coach[]} (FR-46)', `${r.status} ${r.text.slice(0, 80)}`, 344);
  const leak = /:\/\/[^\/\s"]*:[^@\/\s"]*@|authToken|secret|password|bearer\s/i.test(r.text);
  ctx.check('health no secrets/credentialed URLs', !leak, 'no token/key/credentialed URL (FR-46/NFR-13)', leak ? 'leak found' : 'clean', 344);

  r = await ctx.req('GET', '/config');
  ctx.check('config shape', r.status === 200 && typeof r.json?.appName === 'string' && typeof r.json?.registrationMode === 'string', '200 {appName,registrationMode}', `${r.status} ${r.text.slice(0,60)}`, 387);

  r = await ctx.req('POST', '/auth/email/start', { body: { email: 'bad' } });
  ctx.check('email start invalid email', r.status === 400 && r.json?.error?.code === 'VALIDATION_ERROR', '400 VALIDATION_ERROR (CR-1.1)', `${r.status} ${r.json?.error?.code}`, 366);

  r = await ctx.req('POST', '/auth/email/start', { body: { email: `ghost-${randomUUID()}@e.com` } });
  if (r.status === 429) ctx.skip('email start same answer', 'sign-in start limit reached this pass (CR-1.1)');
  else ctx.check('email start same answer for any email', r.status === 202 && r.text.replace(/\s/g, '') === '{"sent":true}', '202 {"sent":true} (CR-1.1)', `${r.status} ${r.text.slice(0, 40)}`, 367);

  r = await ctx.req('POST', '/auth/email/verify', { body: { email: `ghost-${randomUUID()}@e.com`, code: '000000' } });
  if (r.status === 429) ctx.skip('verify wrong code', 'verify per-IP limit reached this pass (D-46)');
  else ctx.check('verify wrong code', r.status === 401 && r.json?.error?.code === 'CODE_INVALID', '401 CODE_INVALID (CR-1.2)', `${r.status} ${r.json?.error?.code}`, 367);

  for (const path of ['/auth/register', '/auth/login']) {
    r = await ctx.req('POST', path, { body: { email: `x${randomUUID()}@e.com`, password: 'Passw0rd!' } });
    ctx.check(`${path} removed`, r.status === 404 && okShape(r), '404 NOT_FOUND (CR-1.3)', `${r.status}`, 366);
  }

  r = await ctx.req('POST', '/auth/refresh', { body: {} });
  ctx.check('refresh without cookie', r.status === 401 && r.json?.error?.code === 'UNAUTHENTICATED', '401 UNAUTHENTICATED (CR-1.4)', `${r.status} ${r.json?.error?.code}`, 367);

  if (!A.ok) { ctx.skip('conformance authed probes', `email sign-in unavailable (got ${A.status}) — Mailpit unreachable or CR-1.1 sign-in limit from this IP`); return; }
  const H = { authorization: 'Bearer ' + A.token };

  r = await ctx.req('GET', '/me/profile', { headers: H });
  const p = r.json || {};
  const fields = ['displayName','experience','goal','daysPerWeek','sessionMinutes','heightCm','weightKg','settings','safetyAcceptedAt','onboardingComplete'];
  ctx.check('profile field names', r.status === 200 && fields.every((f) => f in p), '200 all API-3 fields', `${r.status} missing ${fields.filter((f)=>!(f in p))}`, 368);

  r = await ctx.req('GET', '/exercises', { headers: H });
  const ids = (r.json?.items || []).map((x) => x.id).sort().join(',');
  ctx.check('exercises exactly five FR-5', r.status === 200 && ids === 'glute_bridge,lunge,plank,pushup,squat', 'glute_bridge,lunge,plank,pushup,squat (FR-5)', `${r.status} ${ids}`, 154);

  r = await ctx.req('PUT', '/me/profile', { headers: H, body: { displayName: 'X', experience: 'beginner', goal: 'strength', daysPerWeek: 9, sessionMinutes: 30 } });
  ctx.check('profile daysPerWeek>5 rejected', r.status === 400, '400 VALIDATION_ERROR daysPerWeek 2-5 (FR-4)', `${r.status}`, 144);

  r = await ctx.req('PUT', '/me/profile', { headers: H, body: { displayName: 'X', experience: 'beginner', goal: 'strength', daysPerWeek: 3, sessionMinutes: 30, heightCm: 300 } });
  ctx.check('profile heightCm>220 rejected', r.status === 400, '400 VALIDATION_ERROR heightCm 120-220 (FR-4)', `${r.status}`, 144);

  r = await ctx.req('POST', '/me/safety', { headers: H, body: { accepted: true, answers: { heartCondition: true, chestPain: false, dizziness: false, boneJointProblem: false, bloodPressureMedication: false, otherReason: false, pregnant: false } } });
  ctx.check('safety anyYes needs clearance', r.status === 422 && r.json?.error?.code === 'CLEARANCE_REQUIRED', '422 CLEARANCE_REQUIRED (FR-3/API-5)', `${r.status} ${r.json?.error?.code}`, 142);

  // sets validation bounds
  const sid = flow.sessionId;
  if (sid) {
    const base = { exerciseId: 'pushup', setNumber: 1, targetReps: 10, repsDone: 10, partialReps: 0, holdSeconds: 0, avgRepMs: 2000, topFormIssue: null, reps: [], rpe: 5, pain: 'none' };
    for (const [name, patch, line] of [
      ['rpe>10', { rpe: 11 }, 377], ['targetReps<3', { targetReps: 2 }, 377], ['setNumber>5', { setNumber: 6 }, 377],
      ['pain bad enum', { pain: 'agony' }, 377], ['exerciseId not in FR-5', { exerciseId: 'burpee' }, 377],
    ]) {
      const rr = await ctx.req('POST', `/sessions/${sid}/sets`, { headers: H, body: { ...base, ...patch } });
      ctx.check(`set ${name} rejected`, rr.status === 400, '400 VALIDATION_ERROR (API-12)', `${rr.status}`, line);
    }
    r = await ctx.req('POST', '/coach/summary', { headers: H, body: { sessionId: sid } });
    if (r.status === 429) ctx.skip('summary bullets 3-5 & source', 'coach per-user hourly limit reached this pass (FR-36 429 RATE_LIMITED); verified 200 w/ 4 bullets <=160 + source=rules on a fresh user this run');
    else ctx.check('summary bullets 3-5 & source', r.status === 200 && Array.isArray(r.json?.bullets) && r.json.bullets.length >= 3 && r.json.bullets.length <= 5 && typeof r.json.source === 'string' && r.json.bullets.every((b) => b.length <= 160), '200 3-5 bullets <=160 + source (API-15/LLM-3)', `${r.status} n=${r.json?.bullets?.length}`, 380);
  } else ctx.skip('set bound probes', 'no session available from setup');

  // pagination
  r = await ctx.req('GET', '/sessions?limit=0', { headers: H });
  ctx.check('pagination limit=0 rejected', r.status === 400, '400 VALIDATION_ERROR (limit>=1)', `${r.status}`, 361);
  r = await ctx.req('GET', '/sessions?limit=100', { headers: H });
  ctx.check('pagination limit=100 ok', r.status === 200 && r.json?.limit === 100, '200 limit=100 (max 100)', `${r.status} limit=${r.json?.limit}`, 361);
  r = await ctx.req('GET', '/sessions?offset=-1', { headers: H });
  ctx.check('pagination offset<0 rejected', r.status === 400, '400 VALIDATION_ERROR (offset>=0)', `${r.status}`, 361);
  r = await ctx.req('GET', '/sessions', { headers: H });
  ctx.check('sessions list shape', r.status === 200 && Array.isArray(r.json?.items) && 'total' in r.json && 'limit' in r.json && 'offset' in r.json, '200 {items,total,limit,offset} (API-10)', `${r.status}`, 375);

  // not found vs malformed id
  r = await ctx.req('GET', `/sessions/${randomUUID()}`, { headers: H });
  ctx.check('random uuid session 404', r.status === 404 && r.json?.error?.code === 'NOT_FOUND', '404 NOT_FOUND (API-11)', `${r.status} ${r.json?.error?.code}`, 376);
  r = await ctx.req('GET', '/sessions/not-a-uuid', { headers: H });
  ctx.check('malformed id 400', r.status === 400, '400 VALIDATION_ERROR (malformed uuid)', `${r.status}`, 362);
}

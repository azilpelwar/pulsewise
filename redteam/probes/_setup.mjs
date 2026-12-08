// Shared setup: creates (or reuses) a fully-onboarded user A and a second user B,
// and records every secret sent into ctx.secrets. All probe modules import getUsers(ctx).
import { randomUUID } from 'node:crypto';

// Sign-in is by emailed code since CR-1 (no passwords). The code is read from Mailpit's HTTP API (docker compose runs
// Mailpit; MAILPIT_URL, default http://127.0.0.1:8025). PW stays exported for probes that send it to removed routes.
const PW = 'Passw0rd!';
const MAILPIT_URL = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025').replace(/\/+$/, '');
const CLEAN_ANSWERS = {
  heartCondition: false, chestPain: false, dizziness: false, boneJointProblem: false,
  bloodPressureMedication: false, otherReason: false, pregnant: false,
};

/** The 6-digit code of the newest email to `email` that arrived after `since`, from Mailpit (polls up to 10 s). */
export async function mailCode(email, since) {
  const deadline = Date.now() + 10_000;
  const q = encodeURIComponent(`to:"${email}"`);
  for (;;) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${q}&limit=1`).catch(() => null);
    const found = res?.ok ? (await res.json()).messages?.[0] : null;
    if (found && new Date(found.Created) >= since) {
      const msg = await (await fetch(`${MAILPIT_URL}/api/v1/message/${encodeURIComponent(found.ID)}`)).json();
      const code = /\b(\d{6})\b/.exec(msg.Text ?? '')?.[1];
      if (code) return code;
    }
    if (Date.now() > deadline) return null;
    await new Promise((r) => setTimeout(r, 200));
  }
}

/** Signs in (and on first use creates) `email` through POST /auth/email/start + /auth/email/verify (CR-1.2). */
export async function signIn(ctx, email) {
  const since = new Date(Date.now() - 1000);
  const start = await ctx.req('POST', '/auth/email/start', { body: { email } });
  if (start.status !== 202) return { ok: false, status: start.status, body: start.text };
  const code = await mailCode(email, since);
  if (!code) return { ok: false, status: 'no-email (is Mailpit reachable at MAILPIT_URL?)' };
  ctx.secrets.push(code);
  const r = await ctx.req('POST', '/auth/email/verify', { body: { email, code } });
  if (r.status === 200 && r.json?.token) {
    ctx.secrets.push(r.json.token);
    const cookie = (r.headers.get('set-cookie') ?? '').split(';')[0];
    return { token: r.json.token, id: r.json.user.id, email, cookie, ok: true };
  }
  return { ok: false, status: r.status, body: r.text };
}

async function onboard(ctx, token) {
  const h = { authorization: 'Bearer ' + token };
  await ctx.req('PUT', '/me/profile', { headers: h, body: { displayName: 'A', experience: 'beginner', goal: 'general_fitness', daysPerWeek: 3, sessionMinutes: 30 } });
  await ctx.req('POST', '/me/safety', { headers: h, body: { accepted: true, answers: CLEAN_ANSWERS } });
  const plan = await ctx.req('POST', '/coach/plan', { headers: h, body: {} });
  const planId = plan.json?.id ?? null;
  let sessionId = null, setOk = false;
  if (planId) {
    const ses = await ctx.req('POST', '/sessions', { headers: h, body: { planId, week: 1, sessionIndex: 0 } });
    sessionId = ses.json?.id ?? null;
    if (sessionId) {
      const set = { exerciseId: 'squat', setNumber: 1, targetReps: 10, repsDone: 10, partialReps: 0, holdSeconds: 0, avgRepMs: 2000, topFormIssue: null, reps: [], rpe: 5, pain: 'none' };
      const s = await ctx.req('POST', `/sessions/${sessionId}/sets`, { headers: h, body: set });
      setOk = s.status === 201;
    }
  }
  return { planId, sessionId, setOk };
}

let cache = null;
export async function getUsers(ctx) {
  if (cache) return cache;
  const stamp = Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  const A = await signIn(ctx, `rt-a-${stamp}@example.com`);
  const B = await signIn(ctx, `rt-b-${stamp}@example.com`);
  let flow = { planId: null, sessionId: null, setOk: false };
  if (A.ok) flow = await onboard(ctx, A.token);
  cache = { A, B, flow, PW, CLEAN_ANSWERS, randomUUID };
  return cache;
}
export { PW, CLEAN_ANSWERS, randomUUID };

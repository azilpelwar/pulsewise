// Shared setup: creates (or reuses) a fully-onboarded user A and a second user B,
// and records every secret sent into ctx.secrets. All probe modules import getUsers(ctx).
import { randomUUID } from 'node:crypto';

const PW = 'Passw0rd!';
const CLEAN_ANSWERS = {
  heartCondition: false, chestPain: false, dizziness: false, boneJointProblem: false,
  bloodPressureMedication: false, otherReason: false, pregnant: false,
};

async function register(ctx, email) {
  ctx.secrets.push(PW);
  const r = await ctx.req('POST', '/auth/register', { body: { email, password: PW } });
  if (r.status === 201 && r.json?.token) { ctx.secrets.push(r.json.token); return { token: r.json.token, id: r.json.user.id, email, ok: true }; }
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
  const A = await register(ctx, `rt-a-${stamp}@example.com`);
  const B = await register(ctx, `rt-b-${stamp}@example.com`);
  let flow = { planId: null, sessionId: null, setOk: false };
  if (A.ok) flow = await onboard(ctx, A.token);
  cache = { A, B, flow, PW, CLEAN_ANSWERS, randomUUID };
  return cache;
}
export { PW, CLEAN_ANSWERS, randomUUID };

// Seeds the bench stack through the public API (run by load/bench.sh: `node load/seed.mjs <fixture.json>`, SEED_URL).
// Volume: SEED_USERS accounts (default 60 = the 50-VU target plus headroom), each with a profile, accepted safety
// notice, an active plan and SEED_HISTORY completed sessions (default 12, two sets each) so the history list and
// pagination run on realistic data. A separate "race" user owns the sessions the contention scenarios fight over.
// Accounts sign in by emailed code (CR-1.2): the code is read from the bench stack's Mailpit (MAILPIT_URL, default
// http://127.0.0.1:18025). Needs the raised sign-in / coach limits from load/docker-compose.bench.yml.
import { chmodSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const BASE = process.env.SEED_URL ?? 'http://127.0.0.1:18080';
const OUT = process.argv[2] ?? 'load/.bench/fixture.json';
const USERS = Number(process.env.SEED_USERS ?? 60);
const HISTORY = Number(process.env.SEED_HISTORY ?? 12);
const RACE_SET_SESSIONS = 6;
const RACE_COMPLETE_SESSIONS = 6;
const PARALLEL = 6;
const RUN = Date.now().toString(36);
const MAILPIT = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:18025').replace(/\/+$/, '');

async function api(method, path, token, body, expect) {
  const res = await fetch(`${BASE}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (res.status !== expect) throw new Error(`${method} ${path} -> ${res.status} (wanted ${expect}): ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

export function setBody(block, setNumber) {
  const timed = block.targetSeconds !== undefined;
  return {
    exerciseId: block.exerciseId,
    setNumber,
    ...(timed ? { targetSeconds: block.targetSeconds } : { targetReps: block.targetReps }),
    repsDone: timed ? 0 : block.targetReps,
    partialReps: 0,
    holdSeconds: timed ? block.targetSeconds : 0,
    avgRepMs: timed ? 0 : 2000,
    topFormIssue: null,
    reps: timed ? [] : [{ durationMs: 2000, minAngle: 90, maxAngle: 170, rules: [] }],
    rpe: 6,
    pain: 'none',
  };
}

/** The code of the newest sign-in email to `email` after `since`, from Mailpit (polls up to 15 s). */
async function mailCode(email, since) {
  const deadline = Date.now() + 15_000;
  const q = encodeURIComponent(`to:"${email}"`);
  for (;;) {
    const res = await fetch(`${MAILPIT}/api/v1/search?query=${q}&limit=1`);
    const found = res.ok ? (await res.json()).messages?.[0] : null;
    if (found && new Date(found.Created) >= since) {
      const msg = await (await fetch(`${MAILPIT}/api/v1/message/${encodeURIComponent(found.ID)}`)).json();
      const code = /\b(\d{6})\b/.exec(msg.Text ?? '')?.[1];
      if (code) return code;
    }
    if (Date.now() > deadline) throw new Error(`no sign-in email for ${email} in Mailpit at ${MAILPIT}`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

async function makeUser(label) {
  const email = `bench-${RUN}-${label}@example.test`;
  const since = new Date(Date.now() - 1000);
  await api('POST', '/auth/email/start', null, { email }, 202);
  const reg = await api('POST', '/auth/email/verify', null, { email, code: await mailCode(email, since) }, 200);
  const token = reg.token;
  await api('PUT', '/me/profile', token, { displayName: `Bench ${label}`, experience: 'beginner', goal: 'general_fitness', daysPerWeek: 3, sessionMinutes: 30 }, 200);
  await api('POST', '/me/safety', token, {
    accepted: true,
    answers: { heartCondition: false, chestPain: false, dizziness: false, boneJointProblem: false, bloodPressureMedication: false, otherReason: false, pregnant: false },
  }, 200);
  const plan = await api('POST', '/coach/plan', token, undefined, 201);
  const block = plan.weeks[0].sessions[0].blocks[0];
  return { email, token, planId: plan.id, block };
}

async function startSession(u) {
  return api('POST', '/sessions', u.token, { planId: u.planId, week: 1, sessionIndex: 0 }, 201);
}

async function seedUser(i) {
  const u = await makeUser(`u${i}`);
  for (let h = 0; h < HISTORY; h++) {
    const s = await startSession(u);
    for (let n = 1; n <= u.block.sets; n++) await api('POST', `/sessions/${s.id}/sets`, u.token, setBody(u.block, n), 201);
    await api('POST', `/sessions/${s.id}/complete`, u.token, undefined, 200);
  }
  return { token: u.token, planId: u.planId, block: u.block };
}

async function pool(n, fn) {
  const out = new Array(n);
  let next = 0;
  await Promise.all(Array.from({ length: PARALLEL }, async () => { for (let i = next++; i < n; i = next++) out[i] = await fn(i); }));
  return out;
}

const users = await pool(USERS, seedUser);
const race = await makeUser('race');
const setSessions = [];
const completeSessions = [];
for (let i = 0; i < RACE_SET_SESSIONS; i++) setSessions.push((await startSession(race)).id);
for (let i = 0; i < RACE_COMPLETE_SESSIONS; i++) {
  const s = await startSession(race);
  await api('POST', `/sessions/${s.id}/sets`, race.token, setBody(race.block, 1), 201);
  completeSessions.push(s.id);
}
writeFileSync(OUT, JSON.stringify({ users, race: { token: race.token, block: race.block, setSessions, completeSessions } }));
// The k6 image runs as a non-root user and writes its summary next to the fixture.
chmodSync(dirname(OUT), 0o777);
console.log(`seeded ${users.length} users x ${HISTORY} completed sessions, race user with ${setSessions.length}+${completeSessions.length} sessions -> ${OUT}`);

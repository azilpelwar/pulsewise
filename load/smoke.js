// k6 load test for the Pulsewise API. Run: make load (load/bench.sh passes BASE_URL=http://app:<APP_PORT>, VUS,
// DURATION_S and FIXTURE = load/.bench/fixture.json written by load/seed.mjs).
//
// Scenarios
//   mixed            VUS virtual users, one request per iteration: ~70% reads (profile, active plan, session list,
//                    session detail, exercises) and ~30% writes (start session, log set, next-set, complete) with
//                    exact status + shape checks. Each VU owns one seeded user.
//   set_race         RACERS requests per round POST the SAME set (same session, exercise, setNumber): exactly one
//                    201, every other answer 409 SET_EXISTS (threshold per round: race_set_created == 1).
//   complete_race    RACERS requests per round complete the SAME session: all 200 with status completed (a repeat never errors).
// teardown() re-reads every race session and checks one set per slot. load/verify.sql then checks the database.
import http from 'k6/http';
import { check, sleep } from 'k6';
import { Counter } from 'k6/metrics';
import exec from 'k6/execution';

const BASE = __ENV.BASE_URL || 'http://localhost:3000';
const VUS = Number(__ENV.VUS || 50);
const DURATION_S = Number(__ENV.DURATION_S || 30);
const RACERS = 30;
const fixture = JSON.parse(open(__ENV.FIXTURE || './.bench/fixture.json'));
const RACE_SETS = fixture.race.block.sets;
const SET_ROUNDS = fixture.race.setSessions.length * RACE_SETS;
const COMPLETE_ROUNDS = fixture.race.completeSessions.length;

const raceSetCreated = new Counter('race_set_created');

// Statuses that are correct answers for a request are not failures (409 in the set race).
const OK = http.expectedStatuses(200, 201);
const OK_RACE = http.expectedStatuses(200, 201, 409);

const raceStart = `${10 + DURATION_S + 5 + 5}s`;
const thresholds = {
  http_req_failed: ['rate<0.01'],
  http_req_duration: ['p(95)<500'],
  'http_req_duration{kind:api}': ['p(95)<200'], // NFR-14: non-coach endpoints, 50 concurrent users
  checks: ['rate>0.99'],
};
for (let r = 0; r < SET_ROUNDS; r++) thresholds[`race_set_created{round:s${r}}`] = ['count==1'];

export const options = {
  scenarios: {
    mixed: {
      executor: 'ramping-vus',
      stages: [
        { duration: '10s', target: VUS },
        { duration: `${DURATION_S}s`, target: VUS },
        { duration: '5s', target: 0 },
      ],
      exec: 'mixed',
    },
    set_race: {
      executor: 'shared-iterations',
      vus: RACERS,
      iterations: SET_ROUNDS * RACERS,
      maxDuration: '60s',
      startTime: raceStart,
      exec: 'setRace',
    },
    complete_race: {
      executor: 'shared-iterations',
      vus: RACERS,
      iterations: COMPLETE_ROUNDS * RACERS,
      maxDuration: '60s',
      startTime: raceStart,
      exec: 'completeRace',
    },
  },
  thresholds,
};

const authHeaders = (token) => ({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` });
const rec = (token, name, kind, ok = OK) => ({ headers: authHeaders(token), tags: { name, kind }, responseCallback: ok });

function setBody(block, setNumber) {
  const timed = block.targetSeconds !== undefined;
  return JSON.stringify({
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
  });
}

const jsonOf = (r) => {
  try {
    return r.json();
  } catch (_) {
    return null;
  }
};

// ---- mixed ----------------------------------------------------------------------------------------------------
// Per-VU state (each VU has its own JS runtime): the write cycle is start -> set 1 -> next-set -> set 2 -> complete.
const st = { step: 0, sessionId: null, sessionIds: [] };

function read(u) {
  const pick = Math.floor(Math.random() * 5);
  if (pick === 0) {
    const r = http.get(`${BASE}/api/me/profile`, rec(u.token, 'GET /me/profile', 'api'));
    const b = jsonOf(r);
    check(r, {
      'profile 200': (x) => x.status === 200,
      'profile shape': () => b && b.displayName !== undefined && b.settings !== undefined && b.onboardingComplete === true,
    });
  } else if (pick === 1) {
    const r = http.get(`${BASE}/api/plans/active`, rec(u.token, 'GET /plans/active', 'api'));
    const b = jsonOf(r);
    check(r, {
      'plan 200': (x) => x.status === 200,
      'plan shape': () => b && b.id === u.planId && Array.isArray(b.weeks) && b.weeks.length === 4 && b.progress !== undefined,
    });
  } else if (pick === 2) {
    const r = http.get(`${BASE}/api/sessions?limit=20`, rec(u.token, 'GET /sessions', 'api'));
    const b = jsonOf(r);
    check(r, {
      'sessions 200': (x) => x.status === 200,
      'sessions shape': () => b && Array.isArray(b.items) && b.items.length >= 1 && b.items.length <= 20 && b.limit === 20 && b.total >= b.items.length,
    });
  } else if (pick === 3) {
    const r = http.get(`${BASE}/api/sessions?limit=5&offset=5`, rec(u.token, 'GET /sessions page 2', 'api'));
    check(r, { 'sessions page 200': (x) => x.status === 200 });
    const items = jsonOf(r)?.items;
    const id = items && items.length ? items[0].id : st.sessionIds[0];
    if (id) {
      const d = http.get(`${BASE}/api/sessions/${id}`, rec(u.token, 'GET /sessions/:id', 'api'));
      const b = jsonOf(d);
      check(d, {
        'session 200': (x) => x.status === 200,
        'session shape': () => b && b.id === id && Array.isArray(b.sets) && b.summary !== undefined,
      });
    }
  } else {
    const r = http.get(`${BASE}/api/exercises`, rec(u.token, 'GET /exercises', 'api'));
    const b = jsonOf(r);
    check(r, {
      'exercises 200': (x) => x.status === 200,
      'exercises shape': () => b && Array.isArray(b.items) && b.items.length === 5,
    });
  }
}

function write(u) {
  const blk = u.block;
  if (st.step === 0) {
    const r = http.post(`${BASE}/api/sessions`, JSON.stringify({ planId: u.planId, week: 1, sessionIndex: 0 }), rec(u.token, 'POST /sessions', 'api'));
    const b = jsonOf(r);
    const ok = check(r, {
      'start 201': (x) => x.status === 201,
      'start shape': () => b && b.status === 'in_progress' && b.planId === u.planId && Array.isArray(b.blocks) && b.completedAt === null,
    });
    if (ok) {
      st.sessionId = b.id;
      st.step = 1;
    }
    return;
  }
  if (st.step === 1 || st.step === 3) {
    const n = st.step === 1 ? 1 : 2;
    const r = http.post(`${BASE}/api/sessions/${st.sessionId}/sets`, setBody(blk, n), rec(u.token, 'POST /sessions/:id/sets', 'api'));
    const b = jsonOf(r);
    const ok = check(r, {
      'set 201': (x) => x.status === 201,
      'set shape': () => b && b.sessionId === st.sessionId && b.exerciseId === blk.exerciseId && b.setNumber === n && b.recommendation === null,
    });
    if (ok) st.step += 1;
    else st.step = 0;
    return;
  }
  if (st.step === 2) {
    const r = http.post(
      `${BASE}/api/coach/next-set`,
      JSON.stringify({ sessionId: st.sessionId, exerciseId: blk.exerciseId, setNumber: 1 }),
      rec(u.token, 'POST /coach/next-set', 'coach'),
    );
    const b = jsonOf(r);
    check(r, {
      'next-set 200': (x) => x.status === 200,
      'next-set shape': () =>
        b && (b.action === 'continue' || b.action === 'stop_exercise') && typeof b.clamped === 'boolean' && Array.isArray(b.clampedBy) && b.source === 'rules',
    });
    st.step = 3;
    return;
  }
  const r = http.post(`${BASE}/api/sessions/${st.sessionId}/complete`, null, rec(u.token, 'POST /sessions/:id/complete', 'api'));
  const b = jsonOf(r);
  check(r, {
    'complete 200': (x) => x.status === 200,
    'complete shape': () => b && b.id === st.sessionId && b.status === 'completed' && typeof b.completedAt === 'string',
  });
  st.sessionIds.unshift(st.sessionId);
  st.sessionId = null;
  st.step = 0;
}

export function mixed() {
  const u = fixture.users[(exec.vu.idInTest - 1) % fixture.users.length];
  if (Math.random() < 0.7) read(u);
  else write(u);
  sleep(0.2 + Math.random() * 0.2);
}

// ---- races ----------------------------------------------------------------------------------------------------
export function setRace() {
  const i = exec.scenario.iterationInTest;
  const round = Math.floor(i / RACERS) % SET_ROUNDS;
  const sessionId = fixture.race.setSessions[Math.floor(round / RACE_SETS)];
  const setNumber = (round % RACE_SETS) + 1;
  const r = http.post(`${BASE}/api/sessions/${sessionId}/sets`, setBody(fixture.race.block, setNumber), rec(fixture.race.token, 'POST /sessions/:id/sets (race)', 'api', OK_RACE));
  const b = jsonOf(r);
  check(r, {
    'race set: 201 or 409 SET_EXISTS': (x) => x.status === 201 || (x.status === 409 && b && b.error && b.error.code === 'SET_EXISTS'),
  });
  if (r.status === 201) raceSetCreated.add(1, { round: `s${round}` });
}

export function completeRace() {
  const round = Math.floor(exec.scenario.iterationInTest / RACERS) % COMPLETE_ROUNDS;
  const sessionId = fixture.race.completeSessions[round];
  const r = http.post(`${BASE}/api/sessions/${sessionId}/complete`, null, rec(fixture.race.token, 'POST /sessions/:id/complete (race)', 'api'));
  const b = jsonOf(r);
  check(r, {
    'race complete 200 completed': (x) => x.status === 200 && b && b.id === sessionId && b.status === 'completed' && typeof b.completedAt === 'string',
  });
}

// ---- integrity after the races ---------------------------------------------------------------------------------
export function teardown() {
  const t = fixture.race.token;
  for (const id of fixture.race.setSessions) {
    const r = http.get(`${BASE}/api/sessions/${id}`, rec(t, 'GET /sessions/:id (verify)', 'api'));
    const b = jsonOf(r);
    check(r, {
      'race session: exactly one set per slot': () => b && b.sets.length === RACE_SETS && new Set(b.sets.map((s) => `${s.exerciseId}:${s.setNumber}`)).size === RACE_SETS,
    });
  }
  for (const id of fixture.race.completeSessions) {
    const r = http.get(`${BASE}/api/sessions/${id}`, rec(t, 'GET /sessions/:id (verify)', 'api'));
    const b = jsonOf(r);
    check(r, { 'race session completed with its one set': () => b && b.status === 'completed' && b.sets.length === 1 });
  }
}

// Prints the key numbers and writes them as JSON for load/bench.sh (load/results/latest.json). No remote imports.
export function handleSummary(data) {
  const m = data.metrics;
  const dur = m.http_req_duration?.values ?? {};
  const api = m['http_req_duration{kind:api}']?.values ?? {};
  const failedThresholds = Object.entries(m)
    .filter(([, x]) => x.thresholds && Object.values(x.thresholds).some((t) => !t.ok))
    .map(([name]) => name);
  const result = {
    finished_at: new Date().toISOString(),
    requests: m.http_reqs?.values?.count ?? 0,
    p95_ms: dur['p(95)'],
    p99_ms: dur['p(99)'],
    p95_api_ms: api['p(95)'],
    error_rate: m.http_req_failed?.values?.rate ?? 0,
    checks: { passes: m.checks?.values?.passes ?? 0, fails: m.checks?.values?.fails ?? 0 },
    failed_thresholds: failedThresholds,
    pass: failedThresholds.length === 0,
  };
  const f = (v) => (v === undefined ? '-' : v.toFixed(1));
  const text = [
    '',
    `requests ${result.requests} · p95 ${f(result.p95_ms)} ms (non-coach ${f(result.p95_api_ms)} ms) · p99 ${f(result.p99_ms)} ms · errors ${(result.error_rate * 100).toFixed(2)}%`,
    `checks: ${result.checks.passes} passed, ${result.checks.fails} failed`,
    `result: ${result.pass ? 'PASS' : `FAIL (${failedThresholds.join(', ')})`}`,
    '',
  ].join('\n');
  return { stdout: text, [__ENV.SUMMARY || 'summary.json']: JSON.stringify(result, null, 2) };
}

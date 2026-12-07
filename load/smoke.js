// k6 load-test template. /load-test adapts the TODO parts to the actual API.
// Run: make load — load/bench.sh starts an isolated stack and passes BASE_URL (http://app:<APP_PORT>), VUS, DURATION_S
// and FIXTURE (ids and tokens written by load/seed.mjs, if the project has one).
import http from 'k6/http';
import { check, sleep } from 'k6';

const BASE = __ENV.BASE_URL || 'http://localhost:3000';
// Seeded data, if load/seed.mjs exists: const fixture = __ENV.FIXTURE ? JSON.parse(open(__ENV.FIXTURE)) : null;
const JSON_HEADERS = { 'Content-Type': 'application/json' };

export const options = {
  scenarios: {
    // Normal mixed traffic, ramping up.
    mixed: {
      executor: 'ramping-vus',
      stages: [
        { duration: '15s', target: 20 },
        { duration: '30s', target: 50 },
        { duration: '15s', target: 0 },
      ],
      exec: 'mixed',
    },
    // Race detector: many VUs writing to the SAME record at once.
    contention: {
      executor: 'constant-vus',
      vus: 30,
      duration: '20s',
      startTime: '60s',
      exec: 'contention',
    },
  },
  thresholds: {
    http_req_failed: ['rate<0.01'],
    http_req_duration: ['p(95)<500'],
    checks: ['rate>0.99'],
  },
};

// Runs once: create a user + shared resource, hand tokens to VUs.
export function setup() {
  const email = `load_${Date.now()}@example.test`;
  const password = 'LoadTest123!';
  // TODO: adjust paths/fields to the spec.
  http.post(`${BASE}/auth/register`, JSON.stringify({ email, password }), { headers: JSON_HEADERS });
  const res = http.post(`${BASE}/auth/login`, JSON.stringify({ email, password }), { headers: JSON_HEADERS });
  const token = res.json('token') || res.json('accessToken');
  const auth = { headers: { ...JSON_HEADERS, Authorization: `Bearer ${token}` } };
  // TODO: create the shared resource used by `contention`, return its id.
  return { auth, sharedId: null };
}

export function mixed(data) {
  // TODO: ~70% reads, ~30% writes on the main resources.
  const r = http.get(`${BASE}/health`, data.auth);
  check(r, { 'health 200': (x) => x.status === 200 });
  sleep(0.2);
}

export function contention(data) {
  // TODO: hit a write endpoint on data.sharedId; afterwards verify integrity with load/verify.sql.
  const r = http.get(`${BASE}/health`, data.auth);
  check(r, { 'no 5xx': (x) => x.status < 500 });
}

// Prints the key numbers and writes them as JSON for load/bench.sh (load/results/latest.json). No remote imports.
export function handleSummary(data) {
  const m = data.metrics;
  const dur = m.http_req_duration?.values ?? {};
  const failedThresholds = Object.entries(m)
    .filter(([, x]) => x.thresholds && Object.values(x.thresholds).some((t) => !t.ok))
    .map(([name]) => name);
  const result = {
    finished_at: new Date().toISOString(),
    requests: m.http_reqs?.values?.count ?? 0,
    p95_ms: dur['p(95)'],
    p99_ms: dur['p(99)'],
    error_rate: m.http_req_failed?.values?.rate ?? 0,
    checks: { passes: m.checks?.values?.passes ?? 0, fails: m.checks?.values?.fails ?? 0 },
    failed_thresholds: failedThresholds,
    pass: failedThresholds.length === 0,
  };
  const f = (v) => (v === undefined ? '-' : v.toFixed(1));
  const text = [
    '',
    `requests ${result.requests} · p95 ${f(result.p95_ms)} ms · p99 ${f(result.p99_ms)} ms · errors ${(result.error_rate * 100).toFixed(2)}%`,
    `checks: ${result.checks.passes} passed, ${result.checks.fails} failed`,
    `result: ${result.pass ? 'PASS' : `FAIL (${failedThresholds.join(', ')})`}`,
    '',
  ].join('\n');
  return { stdout: text, [__ENV.SUMMARY || 'summary.json']: JSON.stringify(result, null, 2) };
}

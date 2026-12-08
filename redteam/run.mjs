// Red team runner (starter). /redteam copies this to redteam/run.mjs and adds one module per area in
// redteam/probes/<area>.mjs: `export default async function (ctx) { ... }`.
// Usage: node redteam/run.mjs [area ...]   Prints one line per probe and exits 1 on any FAIL.
//   PASS|FAIL  <probe>  expected <x> (SPEC.md:<line>)  got <y>
//   SKIP       <probe>  <why>   (a probe that could not run is reported, never silently dropped or counted as a pass)
import { readdirSync } from 'node:fs';

const here = new URL('./probes/', import.meta.url);
const ALL = readdirSync(here).filter((f) => f.endsWith('.mjs') && !f.startsWith('_')).map((f) => f.replace(/\.mjs$/, '')).sort();
const pick = process.argv.slice(2).length ? process.argv.slice(2) : ALL;
const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const HEALTH = process.env.HEALTH_PATH ?? '/health';

const ctx = { BASE, WEB: process.env.WEB_URL ?? '', LOG_CMD: process.env.LOG_CMD ?? '', secrets: [] };
let passes = 0, fails = 0, skips = 0;

/** Record a probe. `spec` is the SPEC.md line the expectation comes from (never docs/API.md). */
ctx.check = (name, ok, expected, got, spec) => {
  ok ? passes++ : fails++;
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}  expected ${expected} (SPEC.md:${spec})  got ${got}`);
};
ctx.skip = (name, why) => {
  skips++;
  console.log(`SKIP  ${name}  ${why}`);
};
/** fetch wrapper: JSON body in, { status, headers, text, json } out. `raw` sends a string body as is. */
ctx.req = async (method, path, { body, headers = {}, raw, base = BASE } = {}) => {
  const init = { method, headers: { ...headers } };
  if (raw !== undefined) init.body = raw;
  else if (body !== undefined) {
    init.body = JSON.stringify(body);
    init.headers['content-type'] ??= 'application/json';
  }
  const res = await fetch(base + path, init);
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not JSON */ }
  return { status: res.status, headers: res.headers, text, json };
};
/** The harness error shape (harness/rules/api-contract.md); change it if the spec defines another. */
ctx.errShape = (r) =>
  !!r.json?.error && typeof r.json.error.code === 'string' && typeof r.json.error.message === 'string' &&
  Array.isArray(r.json.error.details);

const health = await fetch(BASE + HEALTH).catch(() => null);
if (!health || health.status !== 200) {
  console.error(`App not reachable at ${BASE}${HEALTH}. Start it first (docker compose up -d --build).`);
  process.exit(2);
}

for (const area of pick) {
  const mod = await import(new URL(`${area}.mjs`, here).href);
  console.log(`\n== ${area}`);
  await mod.default(ctx);
}
console.log(`\n${passes} passed, ${fails} failed, ${skips} skipped`);
process.exit(fails ? 1 : 0);

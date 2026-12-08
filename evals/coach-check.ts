/**
 * `make coach-check` (AC-10): ~20 synthetic set histories through the configured coach chain. Provider config comes
 * from .env (and the environment) via the app's loadConfig, so a real local or hosted model is used when
 * COACH_PROVIDERS names one. Never part of `make check`. Writes evals/results/<date>-coach.json.
 *
 *   npm run -s coach-check            (or: make coach-check)
 *   COACH_PROVIDERS=rules make coach-check     # offline: only the built-in rules answer, no model rates
 */
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';
import { buildChain } from '../src/modules/coach/chain.js';
import { loadHistories, runCoachCheck } from './lib/coach-check.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env')); // does not override the real environment

const config = loadConfig().coach;
const providers = config.providers.map((p) => p.name);
const info = config.providers.map((p) => ({
  name: p.name,
  kind: p.kind,
  scope: p.scope,
  model: p.kind === 'openai_compatible' ? p.model : null,
}));
const histories = loadHistories(path.join(root, 'evals/fixtures/coach-histories.json'));

console.log(`coach-check: ${histories.length} histories, chain: ${providers.join(' -> ')}`);
if (!providers.some((p) => p !== 'rules'))
  console.log(
    'note: no model provider configured (COACH_PROVIDERS); only the rules provider answers, so no model rates.',
  );

const report = await runCoachCheck(buildChain(config), histories, { providers });
const pct = (n: number | null) => (n === null ? 'n/a' : `${(n * 100).toFixed(1)}%`);
for (const i of report.items) {
  const target = i.targetReps ?? i.targetSeconds;
  console.log(
    `- ${i.id.padEnd(18)} ${i.source.padEnd(8)} ${i.skipped ? 'pain-stop' : i.action} ${target ?? ''}${i.restSeconds ? ` rest ${i.restSeconds}s` : ''}${i.clamped ? `  clamped: ${i.clampedBy.join(',')}` : ''}\n    "${i.message}"`,
  );
}
console.log(
  `\nasked ${report.asked}, model answered ${report.modelAnswered}, by source ${JSON.stringify(report.bySource)}`,
);
console.log(
  `schema-valid rate (target 100% after repair): ${pct(report.schemaValidRate)} (invalid-output fallbacks ${report.invalidOutputFallbacks})`,
);
console.log(
  `other fallbacks, not schema failures: timeouts ${report.timeouts}, other ${report.otherFallbacks}`,
);
console.log(`clamp rate: ${pct(report.clampRate)} ${JSON.stringify(report.clampedBy)}`);
console.log('Read the messages above: whether the advice is sensible is your call (AC-10).');

const date = new Date().toISOString().slice(0, 10);
const out = path.join(root, 'evals/results', `${date}-coach.json`);
mkdirSync(path.dirname(out), { recursive: true });
// Provider names, kinds and model names only: never URLs or tokens.
writeFileSync(out, JSON.stringify({ date, ...report, providerInfo: info }, null, 2) + '\n');
console.log(`written ${path.relative(root, out)}`);

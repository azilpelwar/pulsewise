/**
 * `make ollama-check`: is the configured local model reachable and does it answer? Reads COACH_* from .env through
 * the app's loadConfig, finds the first openai_compatible provider (local scope first) and asks it for the model
 * list and one tiny completion. Prints names and timings only: never the URL's credentials or a token.
 */
import { existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from '../src/config.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
if (existsSync(path.join(root, '.env'))) process.loadEnvFile(path.join(root, '.env'));

const providers = loadConfig().coach.providers.flatMap((p) => (p.kind === 'openai_compatible' ? [p] : []));
const found = providers.find((x) => x.scope === 'local') ?? providers[0];
if (!found) {
  console.log(
    'ollama-check: no openai_compatible provider in COACH_PROVIDERS. See docs/auto/BLOCKERS.md B-1 for the .env values.',
  );
  process.exit(0);
}
const p = found;
// From the host, the compose-only name host.docker.internal is not resolvable: try localhost as well.
const bases = [p.baseUrl, p.baseUrl.replace('host.docker.internal', 'localhost')].filter(
  (b, i, a) => a.indexOf(b) === i,
);
const headers: Record<string, string> = { 'content-type': 'application/json' };
if (p.authToken) headers.authorization = `Bearer ${p.authToken}`;

async function main() {
  for (const base of bases) {
    try {
      const t0 = Date.now();
      const models = await fetch(`${base}/models`, { headers, signal: AbortSignal.timeout(10_000) });
      if (!models.ok) throw new Error(`GET /models -> HTTP ${models.status}`);
      const body = (await models.json()) as { data?: { id: string }[] };
      const ids = (body.data ?? []).map((m) => m.id);
      console.log(
        `reachable (${Date.now() - t0} ms), provider "${p.name}" (${p.scope}), models: ${ids.join(', ') || 'none listed'}`,
      );
      if (ids.length && !ids.includes(p.model))
        console.log(`WARNING: configured model "${p.model}" is not in the list (ollama pull it).`);
      const t1 = Date.now();
      const res = await fetch(`${base}/chat/completions`, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: p.model,
          max_tokens: 8,
          messages: [{ role: 'user', content: 'Reply with the word ok.' }],
        }),
        signal: AbortSignal.timeout(60_000),
      });
      if (!res.ok) throw new Error(`POST /chat/completions -> HTTP ${res.status}`);
      console.log(`answered with model "${p.model}" in ${Date.now() - t1} ms. Next: make coach-check`);
      return;
    } catch (e) {
      console.log(`not reachable via configured base URL (${e instanceof Error ? e.message : 'error'})`);
    }
  }
  console.log('ollama-check failed: is Ollama running and the model pulled? (docs/auto/BLOCKERS.md B-1)');
  process.exit(1);
}
await main();

/**
 * Provider health and "where does the coach run" (FR-46, FR-47, D-11). Output is built field by field from
 * ProviderStatus and config labels: base URLs and auth tokens never enter it (AC-20).
 */
import type { FastifyPluginAsync } from 'fastify';
import type { CoachConfig } from '../../config.js';
import type { Queryable } from '../../db/pool.js';
import type { ProviderStatus } from './adapter.js';
import type { CoachCall } from './limits.js';
import { budgetFrom, isCapped } from './limits.js';
import { getUsage } from './usage-repo.js';

/** Read-only provider state (the app's `coachStatus`); it cannot make a call. */
export type StatusSource = () => ProviderStatus[];

export interface HealthProvider {
  name: string;
  kind: string;
  model: string | null;
  reachable: boolean | null;
  lastLatencyMs: number | null;
  budgetRemaining: number | null;
}

export interface CoachRunsOn {
  runsOn: 'local' | 'hosted' | 'rules';
  label: string;
  sendsDataToProvider: boolean;
}

/** FR-46 `coach` array, in chain order. Budgets come from Postgres; if that fails they are null (health stays up). */
export async function coachHealth(
  chain: StatusSource,
  config: CoachConfig,
  db: Queryable,
  now: Date,
): Promise<HealthProvider[]> {
  const statuses = chain();
  const capped = statuses.filter((s) => isCapped(s)).map((s) => s.name);
  const usage = capped.length
    ? await getUsage(db, capped, now).catch(() => null)
    : new Map<string, { requests: number; tokens: number }>();
  return statuses.map((s) => ({
    name: s.name,
    kind: s.kind,
    model: s.model,
    reachable: s.reachable,
    lastLatencyMs: s.lastLatencyMs,
    budgetRemaining: isCapped(s) && usage?.get(s.name) ? budgetFrom(config, usage.get(s.name)!) : null,
  }));
}

/**
 * D-11: the first provider whose last call did not fail (unknown counts as reachable) and that still has budget.
 * `sendsDataToProvider` is true whenever any hosted provider is configured, reachable or not (FR-2 disclosure).
 */
export async function coachRunsOn(
  chain: StatusSource,
  config: CoachConfig,
  db: Queryable,
  now: Date,
): Promise<CoachRunsOn> {
  const health = await coachHealth(chain, config, db, now);
  const sendsDataToProvider = config.providers.some((p) => p.scope === 'hosted' && p.kind !== 'rules');
  for (const h of health) {
    const cfg = config.providers.find((p) => p.name === h.name);
    if (!cfg || cfg.kind === 'rules' || h.reachable === false || h.budgetRemaining === 0) continue;
    if (cfg.scope === 'local') return { runsOn: 'local', label: 'Local model', sendsDataToProvider };
    if (cfg.scope === 'hosted')
      return { runsOn: 'hosted', label: `Hosted model (${cfg.label})`, sendsDataToProvider };
    // a fake provider (tests only) reports as the built-in coach
    break;
  }
  return { runsOn: 'rules', label: 'Built-in rules', sendsDataToProvider };
}

declare module 'fastify' {
  interface FastifyInstance {
    /** The only way for a route to call the coach: per-user limits, then the limited chain (never the raw chain). */
    coachCall: CoachCall;
    /** Read-only provider state for health and status. */
    coachStatus: StatusSource;
    /** The parsed COACH_* configuration (no secrets leave it through status or health). */
    coachConfig: CoachConfig;
    /** CR-3: true when voice understanding is on and its chain has a model provider. */
    coachUnderstands: () => boolean;
  }
}

/** GET /coach/status (user). Does not count toward the per-user coach limit. */
export const coachStatusRoutes: FastifyPluginAsync = async (app) => {
  app.get('/coach/status', { onRequest: [app.authenticate] }, async () => {
    const runsOn = await coachRunsOn(app.coachStatus, app.coachConfig, app.db, app.now());
    // CR-3: the browser asks the model only when this is true; otherwise it uses its phrase rules without a call.
    const understandsSpeech = app.coachUnderstands();
    return {
      ...runsOn,
      understandsSpeech,
      sendsTranscriptToProvider:
        understandsSpeech && app.coachConfig.understand.providers.some((p) => p.scope === 'hosted'),
    };
  });
};

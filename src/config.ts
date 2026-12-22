import { z } from 'zod';

/** An empty or blank env value (compose's `${VAR:-}`) counts as unset. */
const emptyAsUnset = <T extends z.ZodType>(inner: T) =>
  z.preprocess((v) => (typeof v === 'string' && v.trim() === '' ? undefined : v), inner);

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1).default('postgres://app:app@db:5432/app'),
  JWT_SECRET: z.string().min(8).default('dev-only-change-me'),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(200).default(20),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  APP_NAME: z.string().min(1).max(64).default('Pulsewise'),
  PUBLIC_ORIGIN: z.string().min(1).default('http://localhost:8080'),
  BUILD_ID: z.string().min(1).max(64).default('dev'),
  REGISTRATION_MODE: z.enum(['open', 'invite', 'closed']).default('open'),
  // Auth timers (D-6, NFR-15): token lifetime and how long after the first login a token may still be refreshed.
  AUTH_TOKEN_TTL_SECONDS: z.coerce.number().int().min(1).max(3600).default(3600),
  AUTH_REFRESH_MAX_AGE_SECONDS: z.coerce.number().int().min(1).default(43200),
  // Postgres-backed fixed-window limits (D-13, AB-3, AB-4). Windows are aligned to UTC.
  REGISTER_LIMIT_PER_HOUR: z.coerce.number().int().min(1).default(5),
  REGISTER_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).default(3600),
  LOGIN_LIMIT_PER_15MIN: z.coerce.number().int().min(1).default(10),
  LOGIN_LIMIT_WINDOW_SECONDS: z.coerce.number().int().min(1).default(900),
  // Reverse-proxy hops whose X-Forwarded-For entry is trusted for request.ip (nginx in the web container = 1).
  TRUST_PROXY_HOPS: z.coerce.number().int().min(0).max(5).default(0),
  // Read and write limits (harness abuse.md): per user and per IP per minute on list reads, per user per hour on starts.
  LIST_USER_MINUTE_LIMIT: z.coerce.number().int().min(1).default(120),
  LIST_IP_MINUTE_LIMIT: z.coerce.number().int().min(1).default(120),
  SESSION_START_HOURLY_LIMIT: z.coerce.number().int().min(1).default(20),
  // Passwordless sign-in (CR-1.1, CR-1.4, CR-1.6, D-46).
  // console (dev only, refused in production) | smtp | resend. Unset: console outside production, none in production.
  MAIL_TRANSPORT: emptyAsUnset(z.enum(['console', 'smtp', 'resend']).optional()),
  MAIL_FROM: emptyAsUnset(z.string().min(3).max(200).default('no-reply@localhost')),
  /** smtp://host:port or smtps://user:pass@host:465. Env only; never logged. */
  MAIL_SMTP_URL: emptyAsUnset(z.string().min(1).optional()),
  /** Env only; never logged. */
  MAIL_RESEND_API_KEY: emptyAsUnset(z.string().min(1).optional()),
  /** Resend's send endpoint (documented in .env.example); kept out of the code like every other origin (FR-48). */
  MAIL_RESEND_URL: emptyAsUnset(z.url().optional()),
  /** Base of the emailed sign-in link. Default: PUBLIC_ORIGIN. Never taken from the Host header. */
  PUBLIC_BASE_URL: emptyAsUnset(z.url().optional()),
  LOGIN_CODE_TTL_MIN: z.coerce.number().int().min(1).max(60).default(10),
  REFRESH_TTL_DAYS: z.coerce.number().int().min(1).max(365).default(90),
  /** A rotated refresh token reused within this many seconds is a benign two-tab race (401, no revocation). */
  REFRESH_REUSE_GRACE_SECONDS: z.coerce.number().int().min(0).max(300).default(10),
  /** auto: Secure when the request is HTTPS (X-Forwarded-Proto from the trusted proxy). */
  COOKIE_SECURE: z.enum(['auto', 'true', 'false']).default('auto'),
  EMAIL_START_EMAIL_LIMIT_PER_HOUR: z.coerce.number().int().min(1).default(5),
  EMAIL_START_IP_LIMIT_PER_HOUR: z.coerce.number().int().min(1).default(20),
  EMAIL_VERIFY_IP_LIMIT_PER_15MIN: z.coerce.number().int().min(1).default(30),
  /** Wrong sign-in codes allowed per email per 24 h (across starts); more gets 429. */
  EMAIL_VERIFY_DAILY_FAIL_LIMIT: z.coerce.number().int().min(1).default(10),
  /**
   * Cookie refreshes per hour per IP. High enough for a shared NAT (every page load of every signed-in user counts);
   * the tight limit is per login (AUTH_REFRESH_FAMILY_LIMIT_PER_HOUR).
   */
  AUTH_REFRESH_IP_LIMIT_PER_HOUR: z.coerce.number().int().min(1).default(600),
  /** Cookie refreshes per hour per refresh-token family (one sign-in in one browser). */
  AUTH_REFRESH_FAMILY_LIMIT_PER_HOUR: z.coerce.number().int().min(1).default(60),
  // Phones as extra cameras (CR-4). A link outlives a workout, not a day; the socket caps are per app process.
  CAMERA_LINK_TTL_MINUTES: z.coerce.number().int().min(1).max(1440).default(180),
  CAMERA_LINK_CREATE_IP_LIMIT_PER_HOUR: z.coerce.number().int().min(1).default(30),
  CAMERA_LINK_JOIN_IP_LIMIT_PER_HOUR: z.coerce.number().int().min(1).default(60),
  CAMERA_LINK_MAX_SOCKETS: z.coerce.number().int().min(1).default(600),
  CAMERA_LINK_MAX_SOCKETS_PER_IP: z.coerce.number().int().min(1).default(20),
  CAMERA_LINK_HELLO_TIMEOUT_MS: z.coerce.number().int().min(1).default(5000),
});

// Coach (SPEC.md §5.10, INT-1). Global COACH_* keys; per-provider keys are COACH_<NAME>_* (see parseCoach).
const coachSchema = z.object({
  COACH_PROVIDERS: z.string().default('rules'),
  COACH_TIMEOUT_MS: z.coerce.number().int().min(1).max(120000).default(20000),
  COACH_DAILY_REQUEST_CAP: z.coerce.number().int().min(1).default(500),
  COACH_DAILY_TOKEN_CAP: z.coerce.number().int().min(1).default(500000),
  COACH_USER_HOURLY_LIMIT: z.coerce.number().int().min(1).default(30),
  COACH_USER_MINUTE_LIMIT: z.coerce.number().int().min(1).default(5),
  /**
   * FR-45: longest wait for a free provider slot before the chain moves on (default 5000, or just under
   * COACH_TIMEOUT_MS when that is shorter). The per-attempt timeout also runs while a call waits for its slot, so an
   * explicit value must be below COACH_TIMEOUT_MS.
   */
  COACH_SLOT_WAIT_MS: z.coerce.number().int().min(0).max(60000).optional(),
  /**
   * CR-3 voice understanding. Kill switch (`no` = every answer goes to the phrase rules in the browser), its own
   * provider list (default: COACH_PROVIDERS; any provider defined by COACH_<NAME>_*), its own per-user limits (it
   * never uses up the FR-36 coach limit) and a per-IP limit. Provider daily caps (FR-44) are shared with the coach.
   */
  COACH_UNDERSTAND_ENABLED: z.enum(['yes', 'no']).default('yes'),
  COACH_UNDERSTAND_PROVIDERS: z.string().optional(),
  /** Keep below the browser's 2.5 s wait (web/src/pages/Workout.tsx UNDERSTAND_WAIT_MS): later answers are wasted. */
  COACH_UNDERSTAND_TIMEOUT_MS: z.coerce.number().int().min(100).max(20000).default(2000),
  COACH_UNDERSTAND_USER_HOURLY_LIMIT: z.coerce.number().int().min(1).default(120),
  COACH_UNDERSTAND_USER_DAILY_LIMIT: z.coerce.number().int().min(1).default(400),
  COACH_UNDERSTAND_IP_MINUTE_LIMIT: z.coerce.number().int().min(1).default(30),
});

export type CoachKind = 'openai_compatible' | 'rules' | 'fake';
export type CoachScope = 'local' | 'hosted' | 'builtin';
interface CoachProviderBase {
  /** Lower-case provider name from COACH_PROVIDERS. */
  name: string;
  label: string;
  scope: CoachScope;
  maxConcurrency: number;
}
export type CoachProviderConfig =
  | (CoachProviderBase & { kind: 'rules' | 'fake' })
  | (CoachProviderBase & {
      kind: 'openai_compatible';
      baseUrl: string;
      model: string;
      /** From COACH_<NAME>_AUTH_TOKEN. Env only; never log or return it. */
      authToken: string | null;
    });
export interface CoachConfig {
  /** Ordered chain; `rules` is always present and last. */
  providers: CoachProviderConfig[];
  timeoutMs: number;
  /** FR-44: per hosted provider per UTC day. */
  dailyRequestCap: number;
  dailyTokenCap: number;
  userHourlyLimit: number;
  userMinuteLimit: number;
  slotWaitMs: number;
  /** CR-3: voice understanding (its own chain over the same provider definitions). */
  understand: CoachUnderstandConfig;
}

export interface CoachUnderstandConfig {
  enabled: boolean;
  /** Ordered chain; `rules` (which understands nothing, so the browser's phrase rules decide) is always last. */
  providers: CoachProviderConfig[];
  timeoutMs: number;
  userHourlyLimit: number;
  userDailyLimit: number;
  ipMinuteLimit: number;
}

/** Names tied to a built-in kind. `template` would collide with the plan source "template" (D-7), so it is not usable. */
const BUILTIN_KIND: Record<string, CoachKind | undefined> = {
  rules: 'rules',
  fake: 'fake',
  template: undefined,
};

const LOCAL_HOST = /^(localhost|127\.\d+\.\d+\.\d+|\[::1\]|host\.docker\.internal)$/i;

function listNames(raw: string, setting: string): string[] {
  const names = raw
    .split(',')
    .map((n) => n.trim().toLowerCase())
    .filter(Boolean);
  if (names.length === 0) names.push('rules');
  const seen = new Set<string>();
  for (const name of names) {
    if (!/^[a-z][a-z0-9_]{0,31}$/.test(name)) throw new Error(`${setting}: invalid provider name "${name}"`);
    if (seen.has(name)) throw new Error(`${setting}: duplicate provider "${name}"`);
    seen.add(name);
  }
  return names;
}

/** One provider from its COACH_<NAME>_* keys. */
function parseProvider(
  env: NodeJS.ProcessEnv,
  name: string,
  setting = 'COACH_PROVIDERS',
): CoachProviderConfig {
  const key = (suffix: string) => env[`COACH_${name.toUpperCase()}_${suffix}`]?.trim() || undefined;
  const prefix = `COACH_${name.toUpperCase()}`;
  if (name in BUILTIN_KIND && !BUILTIN_KIND[name])
    throw new Error(`${setting}: "${name}" is a reserved provider name`);
  const kind = key('KIND') ?? BUILTIN_KIND[name] ?? undefined;
  if (name in BUILTIN_KIND && kind !== BUILTIN_KIND[name])
    throw new Error(`${prefix}_KIND: "${name}" is reserved for the built-in ${BUILTIN_KIND[name]} provider`);
  if (kind === 'fake' && env.NODE_ENV === 'production')
    throw new Error(`${prefix}: the fake provider is not allowed in production`);
  const label = key('LABEL') ?? name;
  const maxOverride = key('MAX_CONCURRENCY');
  const maxConcurrency =
    maxOverride === undefined ? undefined : z.coerce.number().int().min(1).max(1000).parse(maxOverride);
  if (kind === 'rules' || kind === 'fake') {
    return { name, kind, label, scope: 'builtin', maxConcurrency: maxConcurrency ?? 10 };
  } else if (kind === 'openai_compatible') {
    const baseUrl = key('BASE_URL');
    const model = key('MODEL');
    if (!baseUrl || !model) throw new Error(`COACH_${name.toUpperCase()}: BASE_URL and MODEL are required`);
    let url: URL;
    try {
      url = new URL(baseUrl);
    } catch {
      // never echo the input: it may hold a secret
      throw new Error(`${prefix}_BASE_URL is not a valid URL`);
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:')
      throw new Error(`${prefix}_BASE_URL must be http(s)`);
    if (url.username || url.password)
      throw new Error(`${prefix}_BASE_URL must not contain credentials (use ${prefix}_AUTH_TOKEN)`);
    const scope: CoachScope = LOCAL_HOST.test(url.hostname) ? 'local' : 'hosted';
    return {
      name,
      kind,
      label,
      scope,
      maxConcurrency: maxConcurrency ?? (scope === 'local' ? 2 : 10), // FR-45
      baseUrl: baseUrl.replace(/\/+$/, ''),
      model,
      authToken: key('AUTH_TOKEN') ?? null,
    };
  } else {
    throw new Error(`COACH_${name.toUpperCase()}_KIND must be openai_compatible, rules or fake`);
  }
}

/** FR-33: `rules` is always the last provider, even if not listed. */
function rulesLast(providers: CoachProviderConfig[]): CoachProviderConfig[] {
  const rules = providers.filter((p) => p.kind === 'rules');
  return [
    ...providers.filter((p) => p.kind !== 'rules'),
    ...(rules.length > 0
      ? rules
      : [
          {
            name: 'rules',
            kind: 'rules' as const,
            label: 'Built-in rules',
            scope: 'builtin' as const,
            maxConcurrency: 10,
          },
        ]),
  ];
}

function parseCoach(env: NodeJS.ProcessEnv): CoachConfig {
  const g = coachSchema.parse(env);
  if (g.COACH_SLOT_WAIT_MS !== undefined && g.COACH_SLOT_WAIT_MS >= g.COACH_TIMEOUT_MS)
    throw new Error('COACH_SLOT_WAIT_MS must be less than COACH_TIMEOUT_MS');
  const slotWaitMs = g.COACH_SLOT_WAIT_MS ?? Math.min(5000, g.COACH_TIMEOUT_MS - 1);
  const names = listNames(g.COACH_PROVIDERS, 'COACH_PROVIDERS');
  const byName = new Map<string, CoachProviderConfig>();
  const resolve = (name: string, setting?: string) => {
    const known = byName.get(name) ?? parseProvider(env, name, setting);
    byName.set(name, known);
    return known;
  };
  const providers = names.map((n) => resolve(n));
  const understandNames =
    // Unset or empty (compose passes "" through): the coach's order.
    !g.COACH_UNDERSTAND_PROVIDERS?.trim()
      ? names
      : listNames(g.COACH_UNDERSTAND_PROVIDERS, 'COACH_UNDERSTAND_PROVIDERS');
  return {
    providers: rulesLast(providers),
    timeoutMs: g.COACH_TIMEOUT_MS,
    dailyRequestCap: g.COACH_DAILY_REQUEST_CAP,
    dailyTokenCap: g.COACH_DAILY_TOKEN_CAP,
    userHourlyLimit: g.COACH_USER_HOURLY_LIMIT,
    userMinuteLimit: g.COACH_USER_MINUTE_LIMIT,
    slotWaitMs,
    understand: {
      enabled: g.COACH_UNDERSTAND_ENABLED === 'yes',
      providers: rulesLast(understandNames.map((n) => resolve(n, 'COACH_UNDERSTAND_PROVIDERS'))),
      timeoutMs: g.COACH_UNDERSTAND_TIMEOUT_MS,
      userHourlyLimit: g.COACH_UNDERSTAND_USER_HOURLY_LIMIT,
      userDailyLimit: g.COACH_UNDERSTAND_USER_DAILY_LIMIT,
      ipMinuteLimit: g.COACH_UNDERSTAND_IP_MINUTE_LIMIT,
    },
  };
}

export type Config = Omit<z.infer<typeof schema>, 'PUBLIC_BASE_URL'> & {
  /** Resolved: PUBLIC_BASE_URL without a trailing slash, or PUBLIC_ORIGIN. */
  PUBLIC_BASE_URL: string;
  coach: CoachConfig;
};

/** The origin (no path) when `value` is an https URL off localhost; otherwise null (FR-42, D-33). */
export function secureOriginOf(value: string): string | null {
  try {
    const url = new URL(value);
    if (url.protocol !== 'https:') return null;
    if (/^(localhost|127\.\d+\.\d+\.\d+|\[::1\])$/i.test(url.hostname)) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/** D-27/D-33: production refuses the committed dev secret, anything that looks like a placeholder, and short secrets. */
function assertProductionSecret(env: NodeJS.ProcessEnv): void {
  if (env.NODE_ENV !== 'production') return;
  const secret = env.JWT_SECRET ?? '';
  if (secret.length < 32 || /dev-only|change-?me/i.test(secret))
    // never echo the value
    throw new Error('JWT_SECRET must be a random secret of at least 32 characters when NODE_ENV=production');
  // The compose file's committed default is public: it may only run for a local origin, never a public https one.
  if (/not-for-real-use|local-compose/i.test(secret) && secureOriginOf(env.PUBLIC_ORIGIN ?? ''))
    throw new Error(
      'JWT_SECRET is the committed docker-compose default; set a random secret for a public origin',
    );
}

/**
 * The compose default secret is public. Whatever NODE_ENV says, it must not run once the app is reachable by others:
 * behind a tunnel (two or more proxy hops) or with registration other than open.
 */
function assertNotExposedWithDefaultSecret(env: NodeJS.ProcessEnv): void {
  if (!/not-for-real-use/i.test(env.JWT_SECRET ?? '')) return;
  const hops = Number(env.TRUST_PROXY_HOPS ?? 0);
  const mode = env.REGISTRATION_MODE ?? 'open';
  if (hops >= 2 || mode !== 'open')
    throw new Error(
      'JWT_SECRET is the committed docker-compose default; set a random secret when TRUST_PROXY_HOPS >= 2 or REGISTRATION_MODE is not open',
    );
}

/**
 * Mail transport (CR-1.6, D-46): console is for development only and refused in production; smtp and resend need
 * their settings. Unset in production stays unset here (scripts load config too); the app refuses to start then.
 */
function resolveMail(parsed: z.infer<typeof schema>, env: NodeJS.ProcessEnv): z.infer<typeof schema> {
  const production = env.NODE_ENV === 'production';
  if (parsed.MAIL_TRANSPORT === 'console' && production)
    throw new Error(
      'MAIL_TRANSPORT=console is for development only; use smtp or resend when NODE_ENV=production',
    );
  const transport = parsed.MAIL_TRANSPORT ?? (production ? undefined : 'console');
  if (transport === 'smtp' && !parsed.MAIL_SMTP_URL)
    throw new Error('MAIL_TRANSPORT=smtp needs MAIL_SMTP_URL (e.g. smtp://mailpit:1025)');
  if (transport === 'resend' && !parsed.MAIL_RESEND_API_KEY)
    throw new Error('MAIL_TRANSPORT=resend needs MAIL_RESEND_API_KEY');
  if (transport === 'resend' && !parsed.MAIL_RESEND_URL)
    throw new Error('MAIL_TRANSPORT=resend needs MAIL_RESEND_URL (see .env.example)');
  return { ...parsed, MAIL_TRANSPORT: transport };
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  assertProductionSecret(env);
  assertNotExposedWithDefaultSecret(env);
  const parsed = resolveMail(schema.parse(env), env);
  const publicBaseUrl = (parsed.PUBLIC_BASE_URL ?? parsed.PUBLIC_ORIGIN).replace(/\/+$/, '');
  return { ...parsed, PUBLIC_BASE_URL: publicBaseUrl, coach: parseCoach(env) };
}

export const config: Config = loadConfig();

import { z } from 'zod';

const schema = z.object({
  PORT: z.coerce.number().int().min(1).max(65535).default(3000),
  DATABASE_URL: z.string().min(1).default('postgres://app:app@db:5432/app'),
  JWT_SECRET: z.string().min(8).default('dev-only-change-me'),
  DB_POOL_MAX: z.coerce.number().int().min(1).max(200).default(20),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  RATE_LIMIT_MAX: z.coerce.number().int().min(1).default(300),
  APP_NAME: z.string().min(1).max(64).default('Health'),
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
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}

export const config: Config = loadConfig();

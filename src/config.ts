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
});

export type Config = z.infer<typeof schema>;

export function loadConfig(env: NodeJS.ProcessEnv = process.env): Config {
  return schema.parse(env);
}

export const config: Config = loadConfig();

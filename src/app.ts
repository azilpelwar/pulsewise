import { randomUUID } from 'node:crypto';
import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import helmet from '@fastify/helmet';
import rateLimit from '@fastify/rate-limit';
import Fastify, { type FastifyInstance } from 'fastify';
import {
  hasZodFastifySchemaValidationErrors,
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import type pg from 'pg';
import { config as defaultConfig, secureOriginOf, type Config } from './config.js';
import { createPool } from './db/pool.js';
import { AppError, appError, retryAfterOf } from './lib/errors.js';
import { inspectJson } from './lib/json-guard.js';
import { emailAuthRoutes } from './modules/auth/email-routes.js';
import { createEmailLogin } from './modules/auth/email-service.js';
import { createMailer, type Mailer } from './modules/auth/mailer/index.js';
import { createRefreshService } from './modules/auth/refresh-service.js';
import type { BuildChainDeps } from './modules/coach/chain.js';
import { installCoach, type ChainSink } from './modules/coach/limits.js';
import { coachRoutes } from './modules/coach/routes.js';
import { cameraLinkRoutes } from './modules/camera-link/routes.js';
import { coachStatusRoutes } from './modules/coach/status.js';
import { profileRoutes } from './modules/profile/routes.js';
import { safetyRoutes } from './modules/safety/routes.js';
import { exerciseRoutes } from './modules/exercises/routes.js';
import { importRoutes } from './modules/import/routes.js';
import { planRoutes } from './modules/plans/routes.js';
import { sessionRoutes } from './modules/sessions/routes.js';
import { registerAuth } from './plugins/auth.js';
import { configRoutes } from './routes/config.js';
import { healthRoutes } from './routes/health.js';

declare module 'fastify' {
  interface FastifyInstance {
    /** The app's pg Pool (injected, or created from config and closed with the app). */
    db: pg.Pool;
    /** The app clock; tests inject one so expiry is checked without sleeping. */
    now: () => Date;
  }
}

export interface AppDeps {
  /** Use this pool instead of creating one; the caller owns it (it is not ended on app.close()). */
  pool?: pg.Pool;
  /** Clock for token expiry, invite expiry, refresh cap and rate-limit windows. Default: real time. */
  now?: () => Date;
  /** Test hooks for the coach chain: scripts for `fake` providers and a stubbed fetch (no live model in tests). */
  coach?: Pick<BuildChainDeps, 'fakeScripts' | 'fetch'> & {
    exposeChain?: ChainSink;
    exposeUnderstandChain?: ChainSink;
  };
  /** Send app logs here instead of stdout (tests capture pino output to check for secrets). */
  logStream?: { write(msg: string): void };
  /** Send email through this instead of MAIL_TRANSPORT (tests inject an in-process outbox, D-46). */
  mailer?: Mailer;
}

export async function buildApp(config: Config = defaultConfig, deps: AppDeps = {}): Promise<FastifyInstance> {
  const app = Fastify({
    // request.ip = client address as seen by the trusted reverse proxy (nginx), used by per-IP limits.
    trustProxy: (_address: string, hop: number) => hop < config.TRUST_PROXY_HOPS,
    bodyLimit: 100 * 1024,
    genReqId: (req) => {
      const incoming = req.headers['x-request-id'];
      return typeof incoming === 'string' && /^[\w.-]{1,64}$/.test(incoming) ? incoming : randomUUID();
    },
    logger: {
      level: config.LOG_LEVEL,
      ...(deps.logStream ? { stream: deps.logStream } : {}),
      redact: {
        paths: [
          'req.headers.authorization',
          'req.headers.cookie',
          'req.body.password',
          'req.body.token',
          'req.body.inviteCode',
          'req.body.currentPassword',
          'req.body.code',
          'req.body.joinToken',
          'res.headers["set-cookie"]',
        ],
        censor: '[redacted]',
      },
    },
  }).withTypeProvider<ZodTypeProvider>();

  // Refuses to build without a real transport in production (CR-1.6); tests inject an outbox instead.
  const mailer = deps.mailer ?? createMailer(config, app.log);

  const ownPool = !deps.pool;
  const db = deps.pool ?? createPool(config);
  const now = deps.now ?? (() => new Date());
  app.decorate('db', db);
  app.decorate('now', now);
  if (ownPool) app.addHook('onClose', async () => db.end());

  // One provider chain per app, private to modules/coach (ST-05): routes use app.coachCall(userId, use, fn).
  installCoach(app, config.coach, {
    fakeScripts: deps.coach?.fakeScripts,
    fetch: deps.coach?.fetch,
    exposeChain: deps.coach?.exposeChain,
    exposeUnderstandChain: deps.coach?.exposeUnderstandChain,
  });

  // An empty body sent with a JSON content type means "no body" (D-43): no-body POSTs such as /coach/plan must not
  // fail only because a client always sends the header. Non-empty bodies use Fastify's own JSON parser.
  const jsonParser = app.getDefaultJsonParser('error', 'error');
  app.removeContentTypeParser('application/json');
  app.addContentTypeParser('application/json', { parseAs: 'string' }, (req, body, done) => {
    const text = typeof body === 'string' ? body : body.toString('utf8');
    if (text.trim() === '') return done(null, undefined);
    jsonParser(req, text, (err, parsed) => {
      if (err) return done(err, undefined);
      const problem = inspectJson(parsed);
      if (problem) return done(appError('VALIDATION_ERROR', problem), undefined);
      done(null, parsed);
    });
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  // HTTPS only off localhost (FR-42, D-33): HSTS and the redirect apply when PUBLIC_ORIGIN is a non-local https origin.
  const httpsOrigin = secureOriginOf(config.PUBLIC_ORIGIN);
  await app.register(helmet, {
    hsts: httpsOrigin ? { maxAge: 31536000, includeSubDomains: true } : false,
  });
  if (httpsOrigin && config.TRUST_PROXY_HOPS > 0) {
    // Only a request the trusted proxy marked as plain http (X-Forwarded-Proto) is redirected. Direct calls without
    // the header (container healthcheck) and untrusted callers are never redirected. Target = PUBLIC_ORIGIN, not Host.
    app.addHook('onRequest', async (req, reply) => {
      if (req.headers['x-forwarded-proto'] && req.protocol === 'http')
        return reply.code(308).header('location', `${httpsOrigin}${req.url}`).send();
    });
  }
  await app.register(cors, { origin: [config.PUBLIC_ORIGIN] });
  // Parses the pw_refresh cookie (CR-1.4); the token is random, so the cookie is not signed.
  await app.register(cookie);
  await app.register(rateLimit, { max: config.RATE_LIMIT_MAX, timeWindow: '1 minute' });

  app.addHook('onSend', async (req, reply) => {
    reply.header('x-request-id', req.id);
  });

  app.setNotFoundHandler((_req, reply) => {
    reply.status(404).send({ error: { code: 'NOT_FOUND', message: 'Not found', details: [] } });
  });

  app.setErrorHandler((err, req, reply) => {
    if (err instanceof AppError) {
      const retryAfter = retryAfterOf(err);
      if (retryAfter !== undefined) reply.header('retry-after', String(retryAfter));
      return reply
        .status(err.statusCode)
        .send({ error: { code: err.code, message: err.message, details: err.details } });
    }
    if (hasZodFastifySchemaValidationErrors(err)) {
      return reply.status(400).send({
        error: {
          code: 'VALIDATION_ERROR',
          message: 'Request validation failed',
          details: err.validation.map((v) => ({ path: v.instancePath, message: v.message })),
        },
      });
    }
    const e = err as { statusCode?: number; code?: string; message?: string };
    if (e.statusCode === 429) {
      const retry = Number(reply.getHeader('retry-after')) || 60;
      return reply.status(429).send({
        error: {
          code: 'RATE_LIMITED',
          message: 'Too many requests',
          details: [{ retryAfterSeconds: retry }],
        },
      });
    }
    if (e.statusCode === 413) {
      return reply
        .status(413)
        .send({ error: { code: 'PAYLOAD_TOO_LARGE', message: 'Request body too large', details: [] } });
    }
    if (e.statusCode && e.statusCode >= 400 && e.statusCode < 500) {
      return reply
        .status(400)
        .send({ error: { code: 'VALIDATION_ERROR', message: 'Invalid request', details: [] } });
    }
    req.log.error({ err }, 'unhandled error');
    return reply
      .status(500)
      .send({ error: { code: 'INTERNAL', message: 'Something went wrong', details: [] } });
  });

  await registerAuth(app, { secret: config.JWT_SECRET, tokenTtlSeconds: config.AUTH_TOKEN_TTL_SECONDS, now });

  // Every route lives under /api (D-4).
  await app.register(healthRoutes, { prefix: '/api', buildId: config.BUILD_ID });
  await app.register(configRoutes, {
    prefix: '/api',
    appName: config.APP_NAME,
    registrationMode: config.REGISTRATION_MODE,
  });
  // POST /auth/register and /auth/login are gone (CR-1.3, ST-25): only the email sign-in remains.
  const emailLogin = createEmailLogin({ db, config, now, mailer });
  await app.register(emailAuthRoutes, {
    prefix: '/api',
    emailLogin,
    refresh: createRefreshService({ db, config, now, signToken: app.signToken }),
    config,
  });
  await app.register(profileRoutes, {
    prefix: '/api',
    consumeLoginCode: emailLogin.consumeLoginCode,
    config,
  });
  await app.register(safetyRoutes, { prefix: '/api' });
  await app.register(importRoutes, { prefix: '/api', userPerHour: 30 });
  await app.register(exerciseRoutes, { prefix: '/api' });
  await app.register(coachStatusRoutes, { prefix: '/api' });
  await app.register(coachRoutes, { prefix: '/api' });
  await app.register(planRoutes, { prefix: '/api' });
  await app.register(sessionRoutes, {
    prefix: '/api',
    limits: {
      listUserPerMinute: config.LIST_USER_MINUTE_LIMIT,
      listIpPerMinute: config.LIST_IP_MINUTE_LIMIT,
      startUserPerHour: config.SESSION_START_HOURLY_LIMIT,
    },
  });
  await app.register(cameraLinkRoutes, {
    prefix: '/api',
    limits: {
      ttlMinutes: config.CAMERA_LINK_TTL_MINUTES,
      createIpPerHour: config.CAMERA_LINK_CREATE_IP_LIMIT_PER_HOUR,
      joinIpPerHour: config.CAMERA_LINK_JOIN_IP_LIMIT_PER_HOUR,
      maxSockets: config.CAMERA_LINK_MAX_SOCKETS,
      maxSocketsPerIp: config.CAMERA_LINK_MAX_SOCKETS_PER_IP,
      helloTimeoutMs: config.CAMERA_LINK_HELLO_TIMEOUT_MS,
    },
  });

  return app;
}

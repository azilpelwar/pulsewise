import jwt from '@fastify/jwt';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { appError } from '../lib/errors.js';

/** Claims in every token we sign. Times are seconds since the epoch. */
export interface TokenPayload {
  sub: string;
  /** Time of the first login of this chain of tokens; refresh keeps it (D-6). */
  authTime: number;
  iat: number;
  exp: number;
}

/** What `request.user` holds after `authenticate`. */
export interface AuthUser {
  id: string;
  authTime: number;
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: TokenPayload;
    user: AuthUser;
  }
}

declare module 'fastify' {
  interface FastifyInstance {
    /**
     * Hook that requires a valid bearer token (HS256, unexpired by the app clock). On success `request.user` is
     * `{ id, authTime }`; otherwise it replies 401 UNAUTHENTICATED in the standard error shape. Use it as
     * `{ onRequest: [app.authenticate] }` (auth before body validation) or as a preHandler.
     */
    authenticate: (request: FastifyRequest, reply: FastifyReply) => Promise<void>;
    /** Signs a token for `userId` with `exp` = now + AUTH_TOKEN_TTL_SECONDS; `authTime` defaults to now. */
    signToken: (userId: string, authTime?: number) => string;
  }
}

export interface AuthPluginOptions {
  secret: string;
  tokenTtlSeconds: number;
  now: () => Date;
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const unauthenticated = () => appError('UNAUTHENTICATED', 'Authentication required');

/**
 * Registers @fastify/jwt (HS256 only) on `app` itself (not encapsulated) and decorates `app.authenticate` and
 * `app.signToken`.
 */
export async function registerAuth(app: FastifyInstance, opts: AuthPluginOptions): Promise<void> {
  await app.register(jwt, {
    secret: opts.secret,
    sign: { algorithm: 'HS256' },
    verify: { algorithms: ['HS256'], requiredClaims: ['sub', 'exp', 'iat'] },
    formatUser: (p) => ({ id: p.sub, authTime: p.authTime }),
  });

  app.decorate('signToken', (userId: string, authTime?: number): string => {
    const iat = Math.floor(opts.now().getTime() / 1000);
    const payload: TokenPayload = {
      sub: userId,
      authTime: authTime ?? iat,
      iat,
      exp: iat + opts.tokenTtlSeconds,
    };
    return app.jwt.sign(payload);
  });

  app.decorate('authenticate', async (request: FastifyRequest) => {
    try {
      await request.jwtVerify({ clockTimestamp: opts.now().getTime() });
    } catch {
      throw unauthenticated();
    }
    const user = request.user as Partial<AuthUser> | undefined;
    if (typeof user?.id !== 'string' || typeof user.authTime !== 'number') throw unauthenticated();
    // Every id column is a uuid: a signed token with any other subject must not reach SQL (it would be a 500).
    if (!UUID_RE.test(user.id)) throw unauthenticated();
  });
}

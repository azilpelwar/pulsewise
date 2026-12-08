import type { FastifyPluginAsync } from 'fastify';
import { checkRateLimit, ipKey } from '../../lib/rate-limit.js';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import {
  idParams,
  listQuery,
  sessionDetailResponse,
  sessionListResponse,
  sessionResponse,
  setLogBody,
  setLogResponse,
  startBody,
} from './schema.js';
import {
  completeSession,
  deleteUserSession,
  getSessionDetail,
  listUserSessions,
  logSet,
  startSession,
} from './service.js';

export interface SessionLimits {
  listUserPerMinute: number;
  listIpPerMinute: number;
  startUserPerHour: number;
}

/** API-9 to API-13 and API-18. Mounted under /api. */
export const sessionRoutes: FastifyPluginAsync<{ limits: SessionLimits }> = async (app, opts) => {
  const { limits } = opts;
  const r = app.withTypeProvider<ZodTypeProvider>();
  const auth = { onRequest: [app.authenticate] };

  r.post(
    '/sessions',
    { ...auth, schema: { body: startBody, response: { 201: sessionResponse } } },
    async (req, reply) => {
      await checkRateLimit(
        app.db,
        `session-start:user:${req.user.id}`,
        limits.startUserPerHour,
        3600,
        app.now(),
      );
      return reply.status(201).send(await startSession(app.db, app.now(), req.user.id, req.body));
    },
  );

  r.get(
    '/sessions',
    { ...auth, schema: { querystring: listQuery, response: { 200: sessionListResponse } } },
    async (req) => {
      const now = app.now();
      await checkRateLimit(app.db, `list:user:${req.user.id}:minute`, limits.listUserPerMinute, 60, now);
      await checkRateLimit(app.db, `list:ip:${ipKey(req.ip)}:minute`, limits.listIpPerMinute, 60, now);
      return listUserSessions(app.db, req.user.id, req.query.limit, req.query.offset);
    },
  );

  r.get(
    '/sessions/:id',
    { ...auth, schema: { params: idParams, response: { 200: sessionDetailResponse } } },
    (req) => getSessionDetail(app.db, req.user.id, req.params.id),
  );

  r.post(
    '/sessions/:id/sets',
    {
      ...auth,
      bodyLimit: 50 * 1024, // AB-7
      schema: { params: idParams, body: setLogBody, response: { 201: setLogResponse } },
    },
    async (req, reply) =>
      reply.status(201).send(await logSet(app.db, app.now(), req.user.id, req.params.id, req.body)),
  );

  r.post(
    '/sessions/:id/complete',
    { ...auth, schema: { params: idParams, response: { 200: sessionResponse } } },
    (req) => completeSession(app.db, app.now(), req.user.id, req.params.id),
  );

  r.delete('/sessions/:id', { ...auth, schema: { params: idParams } }, async (req, reply) => {
    await deleteUserSession(app.db, req.user.id, req.params.id);
    return reply.status(204).send();
  });
};

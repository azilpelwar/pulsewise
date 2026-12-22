import websocket from '@fastify/websocket';
import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { CameraLinkHub } from './hub.js';
import { createResponse, joinBody, joinResponse } from './schema.js';
import { createLink, joinLink, type CameraLinkOptions } from './service.js';

/** A frame is under 1 KB; nothing in the protocol is bigger. */
const MAX_MESSAGE_BYTES = 4 * 1024;

/**
 * CR-4 extra camera angles (docs/API.md §Camera links). Mounted under /api. No account: guests work out too, so each
 * end proves itself with its own unguessable token, in the first socket message and never in a URL (URLs get logged).
 */
export const cameraLinkRoutes: FastifyPluginAsync<{ limits: CameraLinkOptions }> = async (
  app,
  { limits },
) => {
  await app.register(websocket, { options: { maxPayload: MAX_MESSAGE_BYTES } });
  const hub = new CameraLinkHub({ db: app.db, now: app.now, log: app.log, opts: limits });
  app.addHook('preClose', async () => hub.close());
  const r = app.withTypeProvider<ZodTypeProvider>();

  r.post('/camera-links', { schema: { response: { 201: createResponse } } }, async (req, reply) =>
    reply.code(201).send(await createLink(app.db, app.now(), req.ip, limits)),
  );

  r.post(
    '/camera-links/join',
    { schema: { body: joinBody, response: { 201: joinResponse } } },
    async (req, reply) => {
      const { linkId, ...joined } = await joinLink(app.db, app.now(), req.ip, req.body.joinToken, limits);
      hub.phoneJoined(linkId, joined.slot);
      return reply.code(201).send(joined);
    },
  );

  r.get('/camera-links/socket', { websocket: true }, (socket, req) => hub.accept(socket, req.ip));
};

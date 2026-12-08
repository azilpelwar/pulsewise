import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { planResponse } from './schema.js';
import { generatePlan, requireActivePlan } from './service.js';

/** GET /plans/active (API-7), POST /coach/plan (API-8). Mounted under /api. */
export const planRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const auth = { onRequest: [app.authenticate] };

  r.get('/plans/active', { ...auth, schema: { response: { 200: planResponse } } }, async (req) =>
    requireActivePlan(app.db, req.user.id, app.now()),
  );

  r.post('/coach/plan', { ...auth, schema: { response: { 201: planResponse } } }, async (req, reply) => {
    // A client that hangs up cancels the model call (the chain then answers from rules, which is then discarded).
    const abort = new AbortController();
    const onClose = () => {
      if (!reply.raw.writableFinished) abort.abort();
    };
    reply.raw.once('close', onClose);
    try {
      const plan = await generatePlan({ db: app.db, now: app.now, coachCall: app.coachCall }, req.user.id, {
        signal: abort.signal,
      });
      return reply.status(201).send(plan);
    } finally {
      reply.raw.off('close', onClose);
    }
  });
};

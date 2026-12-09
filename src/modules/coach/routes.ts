import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { ExerciseId, UnderstandInput, UnderstandOutput } from './schemas.js';
import { nextSet, summarise, understand } from './service.js';

const nextSetBody = z.object({
  sessionId: z.uuid(),
  exerciseId: ExerciseId,
  setNumber: z.number().int().min(1).max(5),
});
const summaryBody = z.object({ sessionId: z.uuid() });

const nextSetResponse = z.object({
  action: z.enum(['continue', 'stop_exercise']),
  targetReps: z.number().int().optional(),
  targetSeconds: z.number().int().optional(),
  restSeconds: z.number().int().optional(),
  message: z.string(),
  clamped: z.boolean(),
  clampedBy: z.array(z.string()),
  source: z.string(),
});
const summaryResponse = z.object({ bullets: z.array(z.string()), source: z.string() });
const understandResponse = UnderstandOutput.extend({ source: z.string() });

/** A client that hangs up cancels the model call (the chain then answers from rules, and the answer is dropped). */
async function withAbort<T>(reply: FastifyReply, fn: (signal: AbortSignal) => Promise<T>): Promise<T> {
  const abort = new AbortController();
  const onClose = () => {
    if (!reply.raw.writableFinished) abort.abort();
  };
  reply.raw.once('close', onClose);
  try {
    return await fn(abort.signal);
  } finally {
    reply.raw.off('close', onClose);
  }
}

/** API-14 and API-15. Mounted under /api. Both count toward the per-user coach limit (FR-36) via app.coachCall. */
export const coachRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  const auth = { onRequest: [app.authenticate] };
  const deps = { db: app.db, coachCall: app.coachCall };

  r.post(
    '/coach/next-set',
    { ...auth, schema: { body: nextSetBody, response: { 200: nextSetResponse } } },
    (req, reply) => withAbort(reply, (signal) => nextSet(deps, req.user.id, req.body, { signal })),
  );

  // CR-3. Signed-in users only (guests use the browser's phrase rules). Its own limits: per IP per minute, per user per
  // hour and per day (COACH_UNDERSTAND_*), never the FR-36 coach limit.
  r.post(
    '/coach/understand',
    { ...auth, schema: { body: UnderstandInput, response: { 200: understandResponse } } },
    (req, reply) =>
      withAbort(reply, (signal) =>
        understand(
          { ...deps, understands: app.coachUnderstands, log: req.log },
          req.user.id,
          req.ip,
          req.body,
          {
            signal,
          },
        ),
      ),
  );

  r.post(
    '/coach/summary',
    { ...auth, schema: { body: summaryBody, response: { 200: summaryResponse } } },
    (req, reply) => withAbort(reply, (signal) => summarise(deps, req.user.id, req.body, { signal })),
  );
};

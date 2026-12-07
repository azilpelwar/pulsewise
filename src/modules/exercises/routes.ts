import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { exercisesResponse } from './schema.js';
import { listExercises } from './service.js';

/** GET /exercises (docs/API.md §Exercises). Mounted under /api. */
export const exerciseRoutes: FastifyPluginAsync = async (app) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.get(
    '/exercises',
    { onRequest: [app.authenticate], schema: { response: { 200: exercisesResponse } } },
    async () => listExercises(),
  );
};

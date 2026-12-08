import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { checkRateLimit } from '../../lib/rate-limit.js';
import { IMPORT_BODY_LIMIT, importBody, importResponse } from './schema.js';
import { importGuestData } from './service.js';

export interface ImportRoutesOptions {
  /** Imports per user per hour (D-46: 30). */
  userPerHour: number;
}

/** POST /me/import (docs/API.md §Me, CR-1.9). Mounted under /api. */
export const importRoutes: FastifyPluginAsync<ImportRoutesOptions> = async (app, opts) => {
  const r = app.withTypeProvider<ZodTypeProvider>();
  r.post(
    '/me/import',
    {
      onRequest: [app.authenticate],
      bodyLimit: IMPORT_BODY_LIMIT,
      schema: { body: importBody, response: { 200: importResponse } },
    },
    async (req) => {
      await checkRateLimit(app.db, `import:user:${req.user.id}`, opts.userPerHour, 3600, app.now());
      return importGuestData(app.db, req.user.id, req.body);
    },
  );
};

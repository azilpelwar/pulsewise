import type { FastifyPluginAsync } from 'fastify';

/** GET /config: public settings the web app needs before login (D-11). */
export const configRoutes: FastifyPluginAsync<{ appName: string; registrationMode: string }> = async (
  app,
  opts,
) => {
  app.get('/config', async () => ({ appName: opts.appName, registrationMode: opts.registrationMode }));
};

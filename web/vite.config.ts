import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vitest/config';
import { ensureMediapipe } from './scripts/copy-mediapipe.mjs';
import { ensureThirdPartyLicenses } from './scripts/third-party-licenses.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
// The API mounts every route under /api (D-4), so the proxy keeps the prefix.
const apiTarget = `http://localhost:${process.env.API_PORT ?? '3000'}`;

/**
 * The one owner of generated web assets: public/mediapipe/ (self-hosted model + WASM, NFR-12; the model is
 * sha256-checked on every run) and the third-party licence text linked from Credits (public/licenses/, CR-2.3).
 * Every Vite invocation runs it exactly once: `vite` (dev server, also what Playwright starts), `vite build`
 * (`npm run build`, the Docker image, the CSP e2e build). `npm run build` does not call the scripts itself.
 * Not run by Vitest. `npm run copy-mediapipe [-- --check]` still runs the model step by hand.
 */
function generatedAssets(): Plugin {
  let done: Promise<void> | undefined;
  return {
    name: 'pulsewise-generated-assets',
    buildStart() {
      if (process.env.VITEST) return;
      done ??= (async () => {
        await ensureMediapipe({ quiet: true });
        await ensureThirdPartyLicenses({ quiet: true });
      })();
      return done;
    },
  };
}

/**
 * e2e only (E2E_CSP=1): serves every response with the production Content-Security-Policy, parsed from
 * security-headers.conf (the file nginx includes), so the two cannot drift. A browser then reports any
 * `securitypolicyviolation`. Use it with `vite preview` of a build: the dev server's inline React-refresh script
 * is not allowed by the production policy.
 */
function e2eCsp(): Plugin {
  const conf = readFileSync(path.resolve(here, 'security-headers.conf'), 'utf8');
  const csp = /add_header\s+Content-Security-Policy\s+"([^"]+)"/.exec(conf)?.[1];
  if (!csp) throw new Error('security-headers.conf has no Content-Security-Policy header');
  const middleware = (_req: unknown, res: { setHeader(k: string, v: string): void }, next: () => void) => {
    res.setHeader('Content-Security-Policy', csp);
    next();
  };
  return {
    name: 'pulsewise-e2e-csp',
    configureServer: (server) => void server.middlewares.use(middleware),
    configurePreviewServer: (server) => void server.middlewares.use(middleware),
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), generatedAssets(), ...(process.env.E2E_CSP === '1' ? [e2eCsp()] : [])],
  resolve: {
    alias: {
      '@': path.resolve(here, 'src'),
      '@shared': path.resolve(here, '../shared'),
    },
  },
  server: {
    fs: { allow: [path.resolve(here, '..')] },
    // e2e opens the app under a non-localhost http host to get an insecure context (AC-13).
    allowedHosts: ['insecure.test'],
    proxy: { '/api': { target: apiTarget, changeOrigin: true, ws: true } },
  },
  test: {
    environment: 'jsdom',
    setupFiles: ['./vitest.setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    css: false,
  },
});

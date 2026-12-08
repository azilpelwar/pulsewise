// @covers deployment
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, test } from '@playwright/test';

// The security headers (NFR-8) and the long cache on model/WASM assets (NFR-12) are sent by the web container's
// nginx, not by the Vite dev server the other specs use. So this spec starts the real nginx image with the real
// web/nginx.conf and web/security-headers.conf, over a small static root that holds an index.html and a hashed
// model and WASM file. `app` resolves to loopback: no API is needed for these checks.

const webDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const IMAGE = process.env.E2E_NGINX_IMAGE ?? 'nginx:alpine';
const PUBLIC_ORIGIN = 'https://health.example.test';
const NAME = `pulsewise-headers-${process.pid}`;
const MODEL = 'mediapipe/pose_landmarker_lite-3f9a1c2b.task';
const WASM = 'mediapipe/vision_wasm_internal-8d41e07a.wasm';

let base = '';
let tmp = '';

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as { port: number };
      srv.close(() => resolve(port));
    });
  });
}

test.beforeAll(async () => {
  tmp = mkdtempSync(path.join(tmpdir(), 'pulsewise-headers-'));
  const html = path.join(tmp, 'html');
  mkdirSync(path.join(html, 'mediapipe'), { recursive: true });
  mkdirSync(path.join(html, 'assets'), { recursive: true });
  writeFileSync(
    path.join(html, 'index.html'),
    '<!doctype html><html><body><div id="root"></div></body></html>',
  );
  writeFileSync(path.join(html, MODEL), 'model');
  writeFileSync(path.join(html, WASM), '\0asm\x01\0\0\0');
  writeFileSync(path.join(html, 'assets', 'index-abc123.js'), 'export {}');
  const port = await freePort();
  execFileSync(
    'docker',
    [
      'run',
      '-d',
      '--rm',
      '--name',
      NAME,
      '-e',
      `PUBLIC_ORIGIN=${PUBLIC_ORIGIN}`,
      '--add-host',
      'app:127.0.0.1',
      '-p',
      `127.0.0.1:${port}:80`,
      '-v',
      `${path.join(webDir, 'nginx.conf')}:/etc/nginx/templates/default.conf.template:ro`,
      '-v',
      `${path.join(webDir, 'security-headers.conf')}:/etc/nginx/security-headers.conf:ro`,
      '-v',
      `${html}:/usr/share/nginx/html:ro`,
      IMAGE,
    ],
    { stdio: 'pipe' },
  );
  base = `http://127.0.0.1:${port}`;
  await expect
    .poll(async () => (await fetch(`${base}/`).catch(() => null))?.status, { timeout: 20_000 })
    .toBe(200);
});

test.afterAll(() => {
  try {
    execFileSync('docker', ['rm', '-f', NAME], { stdio: 'pipe' });
  } catch {
    // already gone
  }
  if (tmp) rmSync(tmp, { recursive: true, force: true });
});

const directive = (csp: string, name: string) =>
  csp
    .split(';')
    .map((d) => d.trim())
    .find((d) => d.startsWith(`${name} `));

test('sends the NFR-8 security headers', async ({ request }) => {
  for (const url of ['/', '/some/spa/route', `/${MODEL}`]) {
    const res = await request.get(`${base}${url}`);
    expect(res.status(), url).toBe(200);
    const csp = res.headers()['content-security-policy'] ?? '';
    expect(directive(csp, 'script-src'), url).toBe("script-src 'self' 'wasm-unsafe-eval'");
    expect(directive(csp, 'worker-src'), url).toBe("worker-src 'self' blob:");
    expect(directive(csp, 'connect-src'), url).toBe("connect-src 'self'");
    expect(directive(csp, 'media-src'), url).toBe("media-src 'self' blob:");
    expect(csp).not.toMatch(/\*/);
    const pp = res.headers()['permissions-policy'] ?? '';
    expect(pp).toContain('camera=(self)');
    expect(pp).toContain('microphone=(self)');
    expect(res.headers()['x-content-type-options']).toBe('nosniff');
  }
});

test('sends HSTS and redirects only for requests the HTTPS proxy marked as http', async ({ request }) => {
  const viaHttps = await request.get(`${base}/`, { headers: { 'x-forwarded-proto': 'https' } });
  expect(viaHttps.status()).toBe(200);
  expect(viaHttps.headers()['strict-transport-security']).toMatch(/max-age=31536000/);

  const viaHttp = await request.get(`${base}/api/healthz?x=1`, {
    headers: { 'x-forwarded-proto': 'http', host: 'health.example.test' },
    maxRedirects: 0,
  });
  expect(viaHttp.status()).toBe(308);
  // The target is the configured PUBLIC_ORIGIN (templated into nginx.conf), whatever Host the client sent.
  expect(viaHttp.headers()['location']).toBe(`${PUBLIC_ORIGIN}/api/healthz?x=1`);

  const evil = await request.get(`${base}/api/healthz?x=1`, {
    headers: { 'x-forwarded-proto': 'http', host: 'evil.example' },
    maxRedirects: 0,
  });
  expect(evil.status()).toBe(308);
  expect(evil.headers()['location']).toBe(`${PUBLIC_ORIGIN}/api/healthz?x=1`);
  expect(evil.headers()['location']).not.toContain('evil.example');

  // Local use (no proxy header): no redirect, no HSTS.
  const local = await request.get(`${base}/`);
  expect(local.status()).toBe(200);
  expect(local.headers()['strict-transport-security']).toBeUndefined();
});

test('caches model assets long-term', async ({ request }) => {
  const want = 'public, max-age=31536000, immutable';
  for (const url of [`/${MODEL}`, `/${WASM}`, '/assets/index-abc123.js']) {
    const res = await request.get(`${base}${url}`);
    expect(res.status(), url).toBe(200);
    expect(res.headers()['cache-control'], url).toBe(want);
    // The security headers survive the location's own add_header.
    expect(res.headers()['content-security-policy'], url).toContain("script-src 'self' 'wasm-unsafe-eval'");
  }
  const wasm = await request.get(`${base}/${WASM}`);
  expect(wasm.headers()['content-type']).toBe('application/wasm');
  // index.html must still be revalidated, so a deploy is picked up.
  const index = await request.get(`${base}/`);
  expect(index.headers()['cache-control']).toBe('no-cache');
});

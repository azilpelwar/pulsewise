// @covers deployment
import { execFile, execFileSync } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { closeTestPool } from './helpers/db.js';
import { makeApp } from './helpers/app.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(path.join(root, rel), 'utf8');

afterAll(async () => {
  await closeTestPool();
});

const PROD_ORIGIN = 'https://health.zilpelwar.com';

async function withApp<T>(
  env: NodeJS.ProcessEnv,
  fn: (app: Awaited<ReturnType<typeof makeApp>>) => Promise<T>,
) {
  const app = await makeApp(env);
  try {
    return await fn(app);
  } finally {
    await app.close();
  }
}

describe('HTTPS redirect and HSTS (FR-42, ST-11.3)', () => {
  it('redirects to HTTPS and sends HSTS behind the proxy', async () => {
    await withApp({ PUBLIC_ORIGIN: PROD_ORIGIN, TRUST_PROXY_HOPS: '1' }, async (app) => {
      const http = await app.inject({
        method: 'GET',
        url: '/api/healthz?x=1',
        headers: { 'x-forwarded-proto': 'http' },
      });
      expect(http.statusCode).toBe(308);
      // Built from PUBLIC_ORIGIN, never from the Host header (no open redirect).
      expect(http.headers.location).toBe(`${PROD_ORIGIN}/api/healthz?x=1`);
      expect(http.headers['strict-transport-security']).toMatch(/max-age=31536000/);

      const spoofed = await app.inject({
        method: 'GET',
        url: '/api/healthz',
        headers: { 'x-forwarded-proto': 'http', host: 'evil.example' },
      });
      expect(spoofed.headers.location).toBe(`${PROD_ORIGIN}/api/healthz`);

      const https = await app.inject({
        method: 'GET',
        url: '/api/healthz',
        headers: { 'x-forwarded-proto': 'https' },
      });
      expect(https.statusCode).toBe(200);
      expect(https.body).toBe('{"status":"ok"}');
      expect(https.headers['strict-transport-security']).toMatch(/max-age=31536000/);

      // The container healthcheck talks to the app directly, with no proxy header: it must not be redirected.
      const direct = await app.inject({ method: 'GET', url: '/api/healthz' });
      expect(direct.statusCode).toBe(200);
    });
  });

  it('ignores X-Forwarded-Proto when no proxy is trusted', async () => {
    await withApp({ PUBLIC_ORIGIN: PROD_ORIGIN, TRUST_PROXY_HOPS: '0' }, async (app) => {
      const res = await app.inject({
        method: 'GET',
        url: '/api/healthz',
        headers: { 'x-forwarded-proto': 'http' },
      });
      expect(res.statusCode).toBe(200);
    });
  });

  it('never redirects on localhost and sends no HSTS there', async () => {
    for (const origin of ['http://localhost:8080', 'https://localhost:8443', 'https://127.0.0.1:8443']) {
      await withApp({ PUBLIC_ORIGIN: origin, TRUST_PROXY_HOPS: '1' }, async (app) => {
        const res = await app.inject({
          method: 'GET',
          url: '/api/healthz',
          headers: { 'x-forwarded-proto': 'http' },
        });
        expect(res.statusCode).toBe(200);
        expect(res.headers['strict-transport-security']).toBeUndefined();
      });
    }
  });
});

describe('Naming and origin come from config (FR-48, ST-11.4)', () => {
  it('reads app name and origin from config', async () => {
    await withApp({ APP_NAME: 'Pulse', PUBLIC_ORIGIN: PROD_ORIGIN }, async (app) => {
      const res = await app.inject({ method: 'GET', url: '/api/config' });
      expect(res.statusCode).toBe(200);
      expect(res.json().appName).toBe('Pulse');
      // CORS allows exactly the configured origin.
      const cors = await app.inject({
        method: 'GET',
        url: '/api/config',
        headers: { origin: PROD_ORIGIN },
      });
      expect(cors.headers['access-control-allow-origin']).toBe(PROD_ORIGIN);
      const other = await app.inject({
        method: 'GET',
        url: '/api/config',
        headers: { origin: 'https://other.example' },
      });
      expect(other.headers['access-control-allow-origin']).toBeUndefined();
    });

    const sources: string[] = [];
    const walk = (dir: string) => {
      for (const name of readdirSync(dir)) {
        const p = path.join(dir, name);
        if (statSync(p).isDirectory()) walk(p);
        else if (p.endsWith('.ts')) sources.push(p);
      }
    };
    walk(path.join(root, 'src'));
    const code = (file: string) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .filter((l) => !/^\s*(\/\/|\/\*|\*)/.test(l));
    for (const file of sources) {
      const rel = path.relative(root, file);
      for (const line of code(file)) {
        expect(line, `${rel}: literal deployment domain`).not.toMatch(/zilpelwar/i);
        expect(line, `${rel}: literal model name`).not.toMatch(
          /\b(gpt-?\d|llama-?\d|claude-|qwen\d?|mistral|gemma|gemini-)/i,
        );
        // The only literal origin allowed is the localhost default in config.ts.
        const origins = line.match(/https?:\/\/[^\s'"`)]+/g) ?? [];
        for (const o of origins)
          expect(
            rel === path.join('src', 'config.ts') && o.startsWith('http://localhost'),
            `${rel}: literal origin ${o}`,
          ).toBe(true);
      }
    }
  });
});

describe('Secrets and .env.example (NFR-13, ST-11.5)', () => {
  it('documents every env var in .env.example', () => {
    const configSrc = read('src/config.ts');
    const keys = new Set<string>();
    for (const m of configSrc.matchAll(/^\s+([A-Z][A-Z0-9_]+):\s*z\./gm)) keys.add(m[1]!);
    for (const m of configSrc.matchAll(/\benv\.([A-Z][A-Z0-9_]+)/g)) keys.add(m[1]!);
    // Per-provider keys are COACH_<NAME>_<SUFFIX>; the template documents them under the name HOSTED.
    for (const m of configSrc.matchAll(/\bkey\('([A-Z_]+)'\)/g)) keys.add(`COACH_HOSTED_${m[1]}`);
    expect(keys.size).toBeGreaterThan(20);
    expect(keys.has('TRUST_PROXY_HOPS')).toBe(true);

    const example = read('.env.example');
    const documented = new Set<string>();
    for (const m of example.matchAll(/^#?\s*([A-Z][A-Z0-9_]+)=/gm)) documented.add(m[1]!);
    const missing = [...keys].filter((k) => !documented.has(k));
    expect(missing).toEqual([]);

    // No real values: every active line is a short placeholder, never a key, token, password or random string.
    for (const m of example.matchAll(/^([A-Z][A-Z0-9_]+)=(.*)$/gm)) {
      const [, key, value] = m as unknown as [string, string, string];
      expect(value, `${key} looks like a real secret`).not.toMatch(/sk-[A-Za-z0-9]|ghp_|xox[bp]-|Bearer /);
      expect(value, `${key} looks like a random token`).not.toMatch(/[A-Za-z0-9+/_-]{40,}/);
      if (/(^|_)(AUTH_TOKEN|SECRET|PASSWORD|API_KEY)$|^JWT_SECRET$/.test(key)) {
        expect(
          value === '' || /change-?me|placeholder|dev-only|replace/i.test(value) || key === 'JWT_SECRET',
          `${key} must be empty or an obvious placeholder`,
        ).toBe(true);
      }
    }
    expect(example).not.toMatch(/zilpelwar/i);
  });

  it('refuses to start in production with the dev or a short JWT_SECRET', () => {
    const good = 'x'.repeat(16) + 'Zq3-' + 'y'.repeat(16);
    expect(() => loadConfig({ NODE_ENV: 'production' })).toThrow(/JWT_SECRET/);
    expect(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'dev-only-change-me' })).toThrow(
      /JWT_SECRET/,
    );
    expect(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'short-but-not-dev-1' })).toThrow(
      /JWT_SECRET/,
    );
    expect(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'change-me-' + 'a'.repeat(40) })).toThrow(
      /JWT_SECRET/,
    );
    // The message never echoes the value.
    try {
      loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'short-but-not-dev-1' });
    } catch (e) {
      expect(String((e as Error).message)).not.toContain('short-but-not-dev-1');
    }
    expect(loadConfig({ NODE_ENV: 'production', JWT_SECRET: good }).JWT_SECRET).toBe(good);
    // The committed compose secret passes the length check but must never sign a public deployment.
    const composeSecret = 'local-compose-secret-0123456789abcdef-not-for-real-use';
    expect(() =>
      loadConfig({ NODE_ENV: 'production', PUBLIC_ORIGIN: 'https://x.example', JWT_SECRET: composeSecret }),
    ).toThrow(/JWT_SECRET/);
    // Still fine for the local compose stack (local origin).
    expect(() =>
      loadConfig({
        NODE_ENV: 'production',
        PUBLIC_ORIGIN: 'http://localhost:8080',
        JWT_SECRET: composeSecret,
      }),
    ).not.toThrow();
    // Development and test keep the committed default.
    expect(() => loadConfig({})).not.toThrow();
    expect(() => loadConfig({ NODE_ENV: 'test' })).not.toThrow();
  });
});

describe('Compose profiles (D-26, ST-11)', () => {
  const trustHops = (text: string) => /TRUST_PROXY_HOPS:\s*['"]?(\$\{TRUST_PROXY_HOPS:-)?[1-5]/.test(text);

  it('keeps the app behind the proxy in the local compose file', () => {
    const local = read('docker-compose.yml');
    expect(local).toMatch(/'127\.0\.0\.1:3000:3000'/);
    expect(trustHops(local)).toBe(true);
    expect(local).toMatch(/COACH_PROVIDERS/);
    // The dev secret must satisfy the production guard (the image runs with NODE_ENV=production).
    expect(local).not.toMatch(/JWT_SECRET:\s*dev-only-change-me/);
    // Origin and registration mode are interpolated (local defaults), so a tunnel profile cannot inherit them.
    expect(local).toMatch(/PUBLIC_ORIGIN:\s*\$\{PUBLIC_ORIGIN:-http:\/\/localhost:8080\}/);
    expect(local).toMatch(/REGISTRATION_MODE:\s*\$\{REGISTRATION_MODE:-open\}/);
  });

  it('has a cloud compose with no db service, DATABASE_URL from env and the same proxy trust', () => {
    const cloud = read('docker-compose.cloud.yml');
    expect(cloud).not.toMatch(/^\s{2}db:/m);
    expect(cloud).not.toMatch(/postgres:16/);
    expect(cloud).toMatch(/DATABASE_URL:\s*\$\{DATABASE_URL:\?/);
    expect(cloud).toMatch(/JWT_SECRET:\s*\$\{JWT_SECRET:\?/);
    expect(cloud).toMatch(/PUBLIC_ORIGIN:\s*\$\{PUBLIC_ORIGIN:\?/);
    expect(trustHops(cloud)).toBe(true);
    // The app is reached only through the web container: it publishes no port. Web binds loopback.
    const services = cloud.split(/^ {2}(?=app:|web:)/m);
    const appBlock = services.find((b) => b.startsWith('app:')) ?? '';
    const webBlock = services.find((b) => b.startsWith('web:')) ?? '';
    expect(appBlock).not.toBe('');
    expect(appBlock).not.toMatch(/^\s+ports:/m);
    expect(appBlock).toMatch(/env_file:/);
    const ports = [...webBlock.matchAll(/^\s+-\s+['"]?([^'"\n]*:\d+(?::\d+)?)['"]?\s*$/gm)].map((m) => m[1]!);
    expect(ports.length).toBeGreaterThanOrEqual(1);
    for (const p of ports) expect(p, `port ${p} must bind loopback`).toMatch(/^127\.0\.0\.1:/);
    expect(cloud).not.toMatch(/JWT_SECRET:\s*dev-only/);
  });

  it('defaults registration to open in every profile', async () => {
    // CR-1.19: open to everyone in every profile, cloud included; invite and closed stay available.
    for (const file of ['docker-compose.yml', 'docker-compose.cloud.yml']) {
      expect(read(file), file).toMatch(/REGISTRATION_MODE:\s*\$\{REGISTRATION_MODE:-open\}/);
    }
    expect(read('.env.example')).toMatch(/^REGISTRATION_MODE=open$/m);
    expect(loadConfig({}).REGISTRATION_MODE).toBe('open');
    expect(loadConfig({ NODE_ENV: 'production', JWT_SECRET: 'p'.repeat(40) }).REGISTRATION_MODE).toBe('open');
    for (const mode of ['invite', 'closed'] as const) {
      await withApp({ REGISTRATION_MODE: mode }, async (app) => {
        const res = await app.inject({ method: 'GET', url: '/api/config' });
        expect(res.json().registrationMode).toBe(mode);
      });
    }
  });

  it('wires mail for sign-in in every profile', () => {
    const local = read('docker-compose.yml');
    // The image runs with NODE_ENV=production, so the local profile sends through Mailpit, never the console.
    expect(local).toMatch(/MAIL_TRANSPORT:\s*\$\{MAIL_TRANSPORT:-smtp\}/);
    expect(local).toMatch(/MAIL_SMTP_URL:\s*\$\{MAIL_SMTP_URL:-smtp:\/\/mailpit:1025\}/);
    expect(local).toMatch(/image:\s*axllent\/mailpit:v\d+\.\d+\.\d+/);
    expect(local).toMatch(/'127\.0\.0\.1:8025:8025'/);
    const cloud = read('docker-compose.cloud.yml');
    // No default transport in the cloud: the human chooses smtp or resend.
    expect(cloud).toMatch(/MAIL_TRANSPORT:\s*\$\{MAIL_TRANSPORT:-\}/);
    expect(cloud).not.toMatch(/mailpit/);
    expect(cloud).toMatch(/PUBLIC_BASE_URL:/);
  });
});

describe('Production build ships the invite script (D-27)', () => {
  it('compiles the invite script into dist and runs it against the database', () => {
    execFileSync('npm', ['run', 'build'], { cwd: root, stdio: 'pipe', timeout: 170_000 });
    const entry = path.join(root, 'dist', 'scripts-app', 'invite-create.js');
    expect(existsSync(entry)).toBe(true);

    expect(read('Dockerfile')).toMatch(/COPY scripts-app/);
    expect(read('docs/DEPLOY.md')).toContain(
      'docker compose exec app node dist/scripts-app/invite-create.js --uses 1 --days 14',
    );

    // Exactly how the production container runs it: NODE_ENV=production, a real-looking secret, DATABASE_URL.
    const out = execFileSync('node', [entry, '--uses', '1', '--days', '14'], {
      cwd: root,
      encoding: 'utf8',
      timeout: 60_000,
      env: {
        PATH: process.env.PATH,
        NODE_ENV: 'production',
        JWT_SECRET: 'test-only-' + 'k'.repeat(40),
        DATABASE_URL: process.env.DATABASE_URL,
      },
    });
    expect(out).toMatch(/Invite code \(shown once, store it safely\): [A-Z2-7]{32}/);
  }, 180_000);
});

describe('Smoke check (AC-15, ST-11.7)', () => {
  it('smoke script checks the AC-15 items', () => {
    const smoke = read('scripts/smoke.sh');
    const extra = read('Makefile.local');
    // Health shape, HTTP -> HTTPS redirect, HSTS and CSP are checked by the harness script ...
    expect(smoke).toMatch(/HEALTH_BODY/);
    expect(smoke).toMatch(/redirect/i);
    expect(smoke).toMatch(/strict-transport-security/);
    expect(smoke).toMatch(/content-security-policy/);
    // ... and `make smoke URL=...` (Makefile.local) runs it, then checks Permissions-Policy and the NFR-8 CSP values.
    expect(extra).toMatch(/^smoke:/m);
    expect(extra).toMatch(/scripts\/smoke\.sh/);
    expect(extra).toMatch(/permissions-policy/i);
    expect(extra).toMatch(/camera=\(self\)/);
    expect(extra).toMatch(/wasm-unsafe-eval/);
    // The default URL is the AC-15 one and can be overridden.
    expect(extra).toMatch(/URL \?= https:\/\/health\.zilpelwar\.com/);
    // The harness env supplies the health contract the script reads.
    expect(read('harness.env')).toMatch(/HEALTH_PATH=\/api\/healthz/);
  });
});

describe('Smoke check runs against a fixture server (AC-15, ST-11.7)', () => {
  const CSP =
    "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:; connect-src 'self'; media-src 'self' blob:";
  const goodHeaders: Record<string, string> = {
    'content-security-policy': CSP,
    'permissions-policy': 'camera=(self), microphone=(self)',
    'x-content-type-options': 'nosniff',
  };
  let server: Server;
  let url = '';
  let headers = { ...goodHeaders };

  beforeAll(async () => {
    server = createServer((req, res) => {
      if (req.url === '/api/healthz') {
        res.setHeader('content-type', 'application/json');
        return res.end('{"status":"ok"}');
      }
      for (const [k, v] of Object.entries(headers)) res.setHeader(k, v);
      res.setHeader('content-type', 'text/html');
      res.end('<!doctype html><html><body><div id="root"></div></body></html>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

  // Async on purpose: the fixture server lives in this process, so a blocking spawn would starve it.
  const make = () =>
    new Promise<{ status: number; stdout: string; stderr: string }>((resolve) =>
      execFile(
        'make',
        ['-f', 'Makefile.local', 'smoke', `URL=${url}`],
        { cwd: root, encoding: 'utf8', timeout: 60_000 },
        (err, stdout, stderr) =>
          resolve({ status: err ? ((err as { code?: number }).code ?? 1) : 0, stdout, stderr }),
      ),
    );

  it('passes when the headers and health are right', async () => {
    headers = { ...goodHeaders };
    const res = await make();
    expect(res.stdout + res.stderr).toContain('smoke check passed');
    expect(res.stdout).toContain('NFR-8 headers match');
    expect(res.status).toBe(0);
  });

  it('fails when a header is removed', async () => {
    for (const h of ['content-security-policy', 'permissions-policy', 'x-content-type-options']) {
      headers = { ...goodHeaders };
      delete headers[h];
      const res = await make();
      expect(res.status, `${h} removed`).not.toBe(0);
    }
  });

  it('fails when the CSP lacks wasm-unsafe-eval', async () => {
    headers = { ...goodHeaders, 'content-security-policy': CSP.replace(" 'wasm-unsafe-eval'", '') };
    expect((await make()).status).not.toBe(0);
  });
});

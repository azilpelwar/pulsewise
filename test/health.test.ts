// @covers health, coach
import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import type pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { testPool, closeTestPool } from './helpers/db.js';
import { chargeUsage } from '../src/modules/coach/usage-repo.js';
import { chainOf, makeApp } from './helpers/app.js';
import { createUser } from './helpers/auth.js';

let app: FastifyInstance;
beforeAll(async () => {
  app = await makeApp({ BUILD_ID: 'test-build' });
});
afterAll(async () => {
  await app.close();
  await closeTestPool();
});

describe('GET /api/healthz', () => {
  it('returns exactly {"status":"ok"} as JSON', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
    expect(res.body).toBe('{"status":"ok"}');
  });

  it('is not served without the /api prefix', async () => {
    const res = await app.inject({ method: 'GET', url: '/healthz' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({ error: { code: 'NOT_FOUND', message: 'Not found', details: [] } });
  });
});

describe('GET /api/health', () => {
  it('returns status, build version and the rules provider by default', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toEqual({
      status: 'ok',
      version: 'test-build',
      coach: [
        {
          name: 'rules',
          kind: 'rules',
          model: null,
          reachable: null,
          lastLatencyMs: null,
          budgetRemaining: null,
        },
      ],
    });
  });

  it('defaults the version to "dev"', async () => {
    expect(loadConfig({}).BUILD_ID).toBe('dev');
  });
});

describe('config defaults', () => {
  it('matches the committed defaults', () => {
    const c = loadConfig({});
    expect(c).toMatchObject({
      PORT: 3000,
      APP_NAME: 'Pulsewise',
      PUBLIC_ORIGIN: 'http://localhost:8080',
      REGISTRATION_MODE: 'open',
      RATE_LIMIT_MAX: 300,
    });
  });
  it('defaults the coach slot wait to 5000 ms', () => {
    expect(loadConfig({}).coach.slotWaitMs).toBe(5000);
    expect(loadConfig({ COACH_SLOT_WAIT_MS: '100' }).coach.slotWaitMs).toBe(100);
  });
  it('keeps the slot wait below the per-attempt timeout', () => {
    expect(() => loadConfig({ COACH_SLOT_WAIT_MS: '300', COACH_TIMEOUT_MS: '300' })).toThrow(
      /COACH_SLOT_WAIT_MS must be less than COACH_TIMEOUT_MS/,
    );
    expect(() => loadConfig({ COACH_SLOT_WAIT_MS: '300', COACH_TIMEOUT_MS: '200' })).toThrow();
    // not set: the default yields to a short timeout instead of failing the load
    expect(loadConfig({ COACH_TIMEOUT_MS: '100' }).coach.slotWaitMs).toBe(99);
  });
  it('rejects an unknown registration mode', () => {
    expect(() => loadConfig({ REGISTRATION_MODE: 'nope' })).toThrow();
  });
});

describe('database and migrations', () => {
  it('has run 001_init on app_test', async () => {
    const { rows } = await testPool().query('SELECT name FROM schema_migrations ORDER BY name');
    expect(rows.map((r) => r.name)).toContain('001_init.sql');
  });
});

// Built at runtime so no key-looking literal sits in the repo (scripts/check.sh secrets scan).
const TOKEN = ['fixture', 'auth', randomUUID()].join('-');
// A provider name no other test file uses: coach_usage is shared per provider and day across parallel test files.
const hostedEnv = {
  COACH_PROVIDERS: 'healthprobe,rules',
  COACH_HEALTHPROBE_KIND: 'openai_compatible',
  COACH_HEALTHPROBE_BASE_URL: 'https://llm-host.example.org/v1/private-path',
  COACH_HEALTHPROBE_MODEL: 'open-model',
  COACH_HEALTHPROBE_LABEL: 'Acme Cloud',
  COACH_HEALTHPROBE_AUTH_TOKEN: TOKEN,
  COACH_DAILY_REQUEST_CAP: '10',
};
const failingFetch = (async () => new Response('nope', { status: 500 })) as typeof fetch;
const hostedDownLocalUp = (async (url: string | URL | Request) =>
  String(url).includes('llm-host')
    ? new Response('nope', { status: 500 })
    : Response.json({
        choices: [
          {
            message: {
              content: JSON.stringify({
                action: 'continue',
                targetReps: 11,
                restSeconds: 60,
                message: 'Good set. Go again.',
              }),
            },
          },
        ],
      })) as typeof fetch;
const nextInput = {
  exerciseId: 'squat',
  setNumber: 1,
  targetReps: 10,
  repsDone: 10,
  partialReps: 0,
  topFormIssue: null,
  rpe: 5,
  pain: 'none',
  experience: 'beginner',
} as const;

describe('coach health and status', () => {
  const opened: FastifyInstance[] = [];
  afterAll(async () => {
    for (const a of opened) await a.close();
  });
  const open = async (env: Record<string, string>, fetchImpl?: typeof fetch) => {
    const a = await makeApp(env, { coach: { fetch: fetchImpl } });
    opened.push(a);
    return a;
  };
  const status = async (a: FastifyInstance) => {
    const { token } = await createUser(a);
    const res = await a.inject({
      method: 'GET',
      url: '/api/coach/status',
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.statusCode).toBe(200);
    return res.json() as {
      runsOn: string;
      label: string;
      sendsDataToProvider: boolean;
      understandsSpeech: boolean;
      sendsTranscriptToProvider: boolean;
    };
  };

  it('answers liveness exactly', async () => {
    const broken = {
      query: () => {
        throw new Error('database must not be called');
      },
      end: async () => undefined,
    } as unknown as pg.Pool;
    const a = await makeApp({ ...hostedEnv }, { pool: broken });
    opened.push(a);
    const res = await a.inject({ method: 'GET', url: '/api/healthz' });
    expect(res.statusCode).toBe(200);
    expect(res.body).toBe('{"status":"ok"}');
  });

  it('returns provider status without secrets', async () => {
    const a = await open(hostedEnv, failingFetch);
    await chainOf(a).nextSet(nextInput); // hosted fails, rules answers
    const res = await a.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.status).toBe('ok');
    expect(body.coach).toHaveLength(2);
    expect(body.coach[0]).toEqual({
      name: 'healthprobe',
      kind: 'openai_compatible',
      model: 'open-model',
      reachable: false,
      lastLatencyMs: expect.any(Number),
      budgetRemaining: 9, // the failed call was still a request
    });
    expect(Object.keys(body.coach[1]).sort()).toEqual(
      ['budgetRemaining', 'kind', 'lastLatencyMs', 'model', 'name', 'reachable'].sort(),
    );
    const { token } = await createUser(a);
    const st = await a.inject({
      method: 'GET',
      url: '/api/coach/status',
      headers: { authorization: `Bearer ${token}` },
    });
    for (const text of [res.body, st.body]) {
      for (const secret of [TOKEN, 'llm-host', 'private-path', 'https://', 'authToken', 'baseUrl'])
        expect(text).not.toContain(secret);
    }
  });

  it('shows zero budget at the cap', async () => {
    const a = await open(hostedEnv);
    await chargeUsage(a.db, { provider: 'healthprobe', now: new Date(), requests: 10, tokens: 0 });
    const body = (await a.inject({ method: 'GET', url: '/api/health' })).json();
    expect(body.coach[0]).toMatchObject({ name: 'healthprobe', budgetRemaining: 0 });
    // the token cap counts too
    await testPool().query("DELETE FROM coach_usage WHERE provider = 'healthprobe'");
    await chargeUsage(a.db, { provider: 'healthprobe', now: new Date(), requests: 1, tokens: 500000 });
    const again = (await a.inject({ method: 'GET', url: '/api/health' })).json();
    expect(again.coach[0].budgetRemaining).toBe(0);
    await testPool().query("DELETE FROM coach_usage WHERE provider = 'healthprobe'");
  });

  it('reports where the coach runs', async () => {
    const localEnv = {
      COACH_PROVIDERS: 'local,rules',
      COACH_LOCAL_KIND: 'openai_compatible',
      COACH_LOCAL_BASE_URL: 'http://localhost:11434/v1',
      COACH_LOCAL_MODEL: 'llama',
    };
    expect(await status(await open(localEnv))).toEqual({
      runsOn: 'local',
      label: 'Local model',
      sendsDataToProvider: false,
      understandsSpeech: true, // CR-3.6: the local model also reads spoken answers (default order)
      sendsTranscriptToProvider: false,
    });
    const hosted = await open(hostedEnv, failingFetch);
    expect(await status(hosted)).toEqual({
      runsOn: 'hosted',
      label: 'Hosted model (Acme Cloud)',
      sendsDataToProvider: true,
      understandsSpeech: true,
      sendsTranscriptToProvider: true,
    });
    await chainOf(hosted).nextSet(nextInput); // the hosted call fails
    expect(await status(hosted)).toEqual({
      runsOn: 'rules',
      label: 'Built-in rules',
      sendsDataToProvider: true, // still configured: the disclosure does not depend on reachability
      understandsSpeech: true,
      sendsTranscriptToProvider: true,
    });
    expect(await status(await open({ COACH_PROVIDERS: 'rules' }))).toEqual({
      runsOn: 'rules',
      label: 'Built-in rules',
      sendsDataToProvider: false,
      understandsSpeech: false,
      sendsTranscriptToProvider: false,
    });
    // hosted failed, a local model comes next in the chain
    const mixed = await open(
      {
        ...hostedEnv,
        COACH_PROVIDERS: 'healthprobe,local,rules',
        COACH_LOCAL_KIND: 'openai_compatible',
        COACH_LOCAL_BASE_URL: 'http://localhost:11434/v1',
        COACH_LOCAL_MODEL: 'llama',
      },
      hostedDownLocalUp,
    );
    await chainOf(mixed).nextSet(nextInput);
    expect(await status(mixed)).toMatchObject({ runsOn: 'local', sendsDataToProvider: true });
    // requires a login
    const anon = await mixed.inject({ method: 'GET', url: '/api/coach/status' });
    expect(anon.statusCode).toBe(401);
  });

  it('logs contain no secrets', async () => {
    const lines: string[] = [];
    const leakyFetch = (async () => {
      throw new Error(`connect failed: https://llm-host.example.org/v1/private-path (bearer ${TOKEN})`);
    }) as typeof fetch;
    const a = await makeApp(
      { ...hostedEnv, LOG_LEVEL: 'info' },
      { coach: { fetch: leakyFetch }, logStream: { write: (m) => void lines.push(m) } },
    );
    opened.push(a);
    const { user, token } = await createUser(a);
    const answer = await a.coachCall(user.id, 'nextSet', (coach) => coach.nextSet(nextInput));
    expect(answer.source).toBe('rules'); // the hosted call failed
    const bearer = { authorization: `Bearer ${token}`, 'x-provider-key': TOKEN };
    await a.inject({ method: 'GET', url: '/api/coach/status', headers: bearer });
    await a.inject({ method: 'GET', url: '/api/health' });
    const logs = lines.join('');
    expect(logs).toContain('coach call failed'); // the failure was really logged
    for (const secret of [TOKEN, 'llm-host', 'private-path', 'https://', token])
      expect(logs).not.toContain(secret);
  });
});

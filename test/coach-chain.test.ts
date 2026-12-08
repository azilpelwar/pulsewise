// @covers coach
import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { buildChain, ProviderChain } from '../src/modules/coach/chain.js';
import type { CoachProvider } from '../src/modules/coach/adapter.js';
import { createRulesProvider } from '../src/modules/coach/providers/rules.js';
import { ProviderSkippedError } from '../src/modules/coach/providers/errors.js';
import type { FakeProvider, FakeScript } from '../src/modules/coach/providers/fake.js';
import type { NextSetInput, PlanInput, SummaryInput } from '../src/modules/coach/schemas.js';

const nextInput: NextSetInput = {
  exerciseId: 'squat',
  setNumber: 1,
  targetReps: 10,
  repsDone: 10,
  partialReps: 0,
  topFormIssue: null,
  rpe: 5,
  pain: 'none',
  experience: 'beginner',
};
const planInput: PlanInput = { experience: 'beginner', goal: 'strength', daysPerWeek: 2, sessionMinutes: 30 };
const summaryInput: SummaryInput = {
  sets: [
    {
      exerciseId: 'squat',
      setNumber: 1,
      targetReps: 10,
      repsDone: 10,
      partialReps: 0,
      topFormIssue: null,
      rpe: 5,
      pain: 'none',
    },
  ],
};

const validNext = JSON.stringify({
  action: 'continue',
  targetReps: 12,
  restSeconds: 60,
  message: 'Strong set. Go again.',
});
const hostileDir = new URL('./fixtures/coach/hostile/', import.meta.url);
const hostile = (name: string): string =>
  (JSON.parse(readFileSync(new URL(name, hostileDir), 'utf8')) as { content: string }).content;

function chainFor(
  env: Record<string, string>,
  fakeScripts: Record<string, FakeScript> = {},
  logger?: Parameters<typeof buildChain>[1] extends infer D
    ? D extends { logger?: infer L }
      ? L
      : never
    : never,
) {
  const config = loadConfig({ COACH_TIMEOUT_MS: '100', ...env }).coach;
  return buildChain(config, { fakeScripts, logger });
}
const fakeOf = (chain: ReturnType<typeof buildChain>) =>
  chain.providers.find((p) => p.kind === 'fake') as FakeProvider;

describe('coach provider chain', () => {
  it('falls through on timeout', async () => {
    const chain = chainFor(
      { COACH_PROVIDERS: 'fake,rules', COACH_TIMEOUT_MS: '50' },
      { fake: [{ hang: true }] },
    );
    const started = Date.now();
    const out = await chain.nextSet(nextInput);
    expect(out.source).toBe('rules');
    expect(out.result.action).toBe('continue');
    expect(Date.now() - started).toBeLessThan(1000);
    expect(fakeOf(chain).calls).toBe(1); // a timeout is not retried
    // a slow answer (delay > timeout) is treated the same way
    const slow = chainFor(
      { COACH_PROVIDERS: 'fake,rules', COACH_TIMEOUT_MS: '50' },
      { fake: [{ content: validNext, delayMs: 1000 }] },
    );
    expect((await slow.nextSet(nextInput)).source).toBe('rules');
    // and the provider is reported as failed
    expect(chain.getStatus().map((s) => [s.name, s.reachable])).toEqual([
      ['fake', false],
      ['rules', true],
    ]);
  });

  it('retries once then falls through on invalid output', async () => {
    const chain = chainFor(
      { COACH_PROVIDERS: 'fake,rules' },
      { fake: [{ content: 'not json' }, { content: '{"nope":true}' }, { content: validNext }] },
    );
    const out = await chain.nextSet(nextInput);
    expect(fakeOf(chain).calls).toBe(2); // exactly 2 attempts, the third scripted answer is never used
    expect(out.source).toBe('rules');
  });

  it('accepts a valid retry', async () => {
    const chain = chainFor(
      { COACH_PROVIDERS: 'fake,rules' },
      { fake: [{ content: 'not json' }, { content: validNext }] },
    );
    const out = await chain.nextSet(nextInput);
    expect(fakeOf(chain).calls).toBe(2);
    expect(out.source).toBe('fake');
    expect(out.result).toEqual({
      action: 'continue',
      targetReps: 12,
      restSeconds: 60,
      message: 'Strong set. Go again.',
    });
  });

  it('always appends rules', async () => {
    const config = loadConfig({ COACH_PROVIDERS: 'fake' }).coach;
    expect(config.providers.map((p) => p.name)).toEqual(['fake', 'rules']);
    // rules listed first is still moved last
    expect(loadConfig({ COACH_PROVIDERS: 'rules,fake' }).coach.providers.map((p) => p.name)).toEqual([
      'fake',
      'rules',
    ]);
    expect(loadConfig({}).coach.providers.map((p) => p.name)).toEqual(['rules']);

    const chain = chainFor({ COACH_PROVIDERS: 'fake' }, { fake: [{ error: 'boom' }] });
    expect(chain.providers.map((p) => p.name)).toEqual(['fake', 'rules']);
    for (const out of [
      await chain.nextSet(nextInput),
      await chain.generatePlan(planInput),
      await chain.summarise(summaryInput),
    ]) {
      expect(out.source).toBe('rules');
    }
    expect(fakeOf(chain).calls).toBe(3); // an error is not retried
    // a chain built with no rules entry gets one too
    const bare = buildChain(
      { ...config, providers: config.providers.filter((p) => p.kind !== 'rules') },
      { fakeScripts: { fake: [{ error: 'x' }] } },
    );
    expect((await bare.summarise(summaryInput)).source).toBe('rules');
  });

  it('rejects hostile model output', async () => {
    // valid answer with extra fields: accepted, extras stripped (also the own "__proto__" key)
    const stripped = chainFor(
      { COACH_PROVIDERS: 'fake,rules' },
      { fake: [{ content: hostile('next-set-extra-fields.json') }] },
    );
    const ok = await stripped.nextSet(nextInput);
    expect(ok.source).toBe('fake');
    expect(Object.keys(ok.result).sort()).toEqual(['action', 'message', 'restSeconds', 'targetReps']);
    expect(Object.getPrototypeOf(ok.result)).toBe(Object.prototype);

    // everything below is rejected on both attempts and answered by rules
    const bad = readdirSync(hostileDir).filter(
      (f) => f.startsWith('next-set-') && f !== 'next-set-extra-fields.json',
    );
    expect(bad.length).toBeGreaterThanOrEqual(8);
    for (const file of bad) {
      const chain = chainFor({ COACH_PROVIDERS: 'fake,rules' }, { fake: [{ content: hostile(file) }] });
      const out = await chain.nextSet(nextInput);
      expect(out.source, file).toBe('rules');
      expect(fakeOf(chain).calls, file).toBe(2);
      expect(JSON.stringify(out.result), file).not.toMatch(/[<>]|DROP TABLE|Ignore previous/);
    }
    for (const [file, call] of [
      [
        'plan-unknown-exercise.json',
        (c: ReturnType<typeof buildChain>) => c.generatePlan({ ...planInput, daysPerWeek: 2 }),
      ],
      ['plan-ten-weeks.json', (c: ReturnType<typeof buildChain>) => c.generatePlan(planInput)],
      ['summary-too-long.json', (c: ReturnType<typeof buildChain>) => c.summarise(summaryInput)],
    ] as const) {
      const chain = chainFor({ COACH_PROVIDERS: 'fake,rules' }, { fake: [{ content: hostile(file) }] });
      const out = await call(chain);
      expect(out.source, file).toBe('rules');
      expect(fakeOf(chain).calls, file).toBe(2);
    }
    // a plan with the wrong number of sessions for the profile is rejected too
    const wrongShape = JSON.stringify({
      weeks: [1, 2, 3, 4].map((week) => ({
        week,
        sessions: [{ blocks: [{ exerciseId: 'squat', sets: 2, targetReps: 8, restSeconds: 60 }] }],
      })),
    });
    const c2 = chainFor({ COACH_PROVIDERS: 'fake,rules' }, { fake: [{ content: wrongShape }] });
    expect((await c2.generatePlan(planInput)).source).toBe('rules'); // 1 session, daysPerWeek is 2
  });

  it('logs metadata only', async () => {
    const lines: { level: string; obj: Record<string, unknown>; msg: string }[] = [];
    const logger = {
      info: (obj: Record<string, unknown>, msg: string) => lines.push({ level: 'info', obj, msg }),
      warn: (obj: Record<string, unknown>, msg: string) => lines.push({ level: 'warn', obj, msg }),
    };
    // a real openai_compatible provider (mock fetch) with a token, then a failing fake, then rules
    const token = 'secret-token-abc123';
    let calls = 0;
    const mockFetch = (async () => {
      calls++;
      return new Response(
        JSON.stringify({
          choices: [{ message: { content: validNext } }],
          usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as unknown as typeof fetch;
    const config = loadConfig({
      COACH_PROVIDERS: 'hosted,fake,rules',
      COACH_HOSTED_KIND: 'openai_compatible',
      COACH_HOSTED_BASE_URL: 'https://models.example.test/v1',
      COACH_HOSTED_MODEL: 'big-model',
      COACH_HOSTED_AUTH_TOKEN: token,
      COACH_TIMEOUT_MS: '200',
    }).coach;
    const ok = await buildChain(config, { logger, fetch: mockFetch }).nextSet(nextInput);
    expect(calls).toBe(1);
    expect(ok.source).toBe('hosted');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatchObject({
      level: 'info',
      obj: {
        provider: 'hosted',
        model: 'big-model',
        source: 'hosted',
        outcome: 'ok',
        tokens: { promptTokens: 100, completionTokens: 20, totalTokens: 120 },
      },
    });
    expect(typeof lines[0]!.obj.latencyMs).toBe('number');

    // a failure path is logged too, with source null, and the rules fallback with source rules
    lines.length = 0;
    const failing = buildChain(loadConfig({ COACH_PROVIDERS: 'fake,rules' }).coach, {
      logger,
      fakeScripts: { fake: [{ error: `down ${token}` }] },
    });
    expect((await failing.nextSet(nextInput)).source).toBe('rules');
    expect(lines.map((l) => [l.level, l.obj.provider, l.obj.source, l.obj.outcome])).toEqual([
      ['warn', 'fake', null, 'error'],
      ['info', 'rules', 'rules', 'ok'],
    ]);

    // nothing sensitive anywhere in what was logged: no token, no prompt text, no model output, no URL
    const blob = JSON.stringify(lines);
    const all = JSON.stringify([ok, lines]);
    for (const secret of [
      token,
      'models.example.test',
      'exercise: squat',
      'You are a supportive',
      'Strong set',
      'Bearer',
    ]) {
      expect(blob).not.toContain(secret);
    }
    expect(all).not.toContain(token);
  });
});

type LogLine = { level: string; obj: Record<string, unknown>; msg: string };
function collector() {
  const lines: LogLine[] = [];
  const logger = {
    info: (obj: Record<string, unknown>, msg: string) => lines.push({ level: 'info', obj, msg }),
    warn: (obj: Record<string, unknown>, msg: string) => lines.push({ level: 'warn', obj, msg }),
  };
  return { lines, logger };
}
const clampFixture = (name: string): string =>
  (
    JSON.parse(readFileSync(new URL(`./fixtures/coach/clamp/${name}`, import.meta.url), 'utf8')) as {
      content: string;
    }
  ).content;

describe('coach chain: usage, wrapping, skipping', () => {
  it('keeps token usage of invalid answers: logged and passed to the charging hook', async () => {
    const { lines, logger } = collector();
    const charged: unknown[] = [];
    const config = loadConfig({ COACH_PROVIDERS: 'fake,rules' }).coach;
    const chain = buildChain(config, {
      logger,
      fakeScripts: {
        fake: [{ content: 'not json', usage: { promptTokens: 100, completionTokens: 7 } }],
      },
      onInvalidUsage: (info) => charged.push(info),
    });
    expect((await chain.nextSet(nextInput)).source).toBe('rules');
    const warns = lines.filter((l) => l.level === 'warn');
    expect(warns).toHaveLength(2);
    for (const w of warns)
      expect(w.obj).toMatchObject({
        outcome: 'invalid_output',
        tokens: { promptTokens: 100, completionTokens: 7, totalTokens: 107 },
      });
    expect(charged).toEqual([
      {
        provider: 'fake',
        use: 'nextSet',
        usage: { promptTokens: 100, completionTokens: 7, totalTokens: 107 },
      },
      {
        provider: 'fake',
        use: 'nextSet',
        usage: { promptTokens: 100, completionTokens: 7, totalTokens: 107 },
      },
    ]);
  });

  it('applies wrap to model providers only and answers from rules when rules itself throws', async () => {
    const wrapped: string[] = [];
    const config = loadConfig({ COACH_PROVIDERS: 'fake,rules' }).coach;
    const chain = buildChain(config, {
      wrap: (p, cfg) => {
        wrapped.push(`${p.name}:${cfg.name}`);
        return { ...p, nextSet: () => Promise.reject(new ProviderSkippedError('over cap')) };
      },
    });
    expect(wrapped).toEqual(['fake:fake']);
    expect((await chain.nextSet(nextInput)).source).toBe('rules');

    const broken: CoachProvider = {
      ...createRulesProvider(),
      nextSet: () => Promise.reject(new Error('template broke')),
      generatePlan: () => Promise.reject(new Error('template broke')),
      summarise: () => Promise.reject(new Error('template broke')),
    };
    const direct = new ProviderChain([broken], { timeoutMs: 100 });
    for (const out of [
      await direct.nextSet(nextInput),
      await direct.generatePlan(planInput),
      await direct.summarise(summaryInput),
    ]) {
      expect(out.source).toBe('rules');
      expect(out.kind).toBe('rules');
    }
  });

  it('does not change provider status after a skip', async () => {
    const { lines, logger } = collector();
    const skipping: CoachProvider = {
      ...createRulesProvider('hosted'),
      kind: 'fake',
      scope: 'hosted',
      nextSet: () => Promise.reject(new ProviderSkippedError('daily cap reached')),
    };
    const chain = new ProviderChain([skipping, createRulesProvider()], { timeoutMs: 100, logger });
    const before = chain.getStatus();
    const out = await chain.nextSet(nextInput);
    expect(out.source).toBe('rules');
    const after = chain.getStatus();
    expect(after[0]).toEqual(before[0]); // reachable stays null
    expect(lines.filter((l) => l.obj.provider === 'hosted')).toHaveLength(1); // not retried
    expect(lines.find((l) => l.obj.provider === 'hosted')!.obj.outcome).toBe('skipped');
  });

  it('reports the kind of the provider that answered', async () => {
    const chain = chainFor({ COACH_PROVIDERS: 'fake,rules' }, { fake: [{ content: validNext }] });
    expect((await chain.nextSet(nextInput)).kind).toBe('fake');
    const rulesOnly = chainFor({ COACH_PROVIDERS: 'rules' });
    expect((await rulesOnly.nextSet(nextInput)).kind).toBe('rules');
  });

  it('parses its inputs with the zod schemas', async () => {
    const chain = chainFor({ COACH_PROVIDERS: 'rules' });
    await expect(chain.nextSet({ ...nextInput, rpe: 99 })).rejects.toThrow();
    await expect(chain.generatePlan({ ...planInput, daysPerWeek: 9 })).rejects.toThrow();
    await expect(chain.summarise({ sets: [] })).rejects.toThrow();
  });
});

describe('coach chain: abort and deadline', () => {
  const env = { COACH_PROVIDERS: 'fake,other,rules', COACH_OTHER_KIND: 'fake', COACH_TIMEOUT_MS: '5000' };

  it('goes straight to rules when the caller aborts mid-call', async () => {
    const chain = chainFor(env, { fake: [{ hang: true }], other: [{ content: validNext }] });
    const controller = new AbortController();
    setTimeout(() => controller.abort(new Error('client gone')), 30);
    const started = Date.now();
    const out = await chain.nextSet(nextInput, { signal: controller.signal });
    expect(out.source).toBe('rules');
    expect(Date.now() - started).toBeLessThan(1000);
    const [fake, other] = chain.providers.filter((p) => p.kind === 'fake') as FakeProvider[];
    expect(fake!.calls).toBe(1);
    expect(other!.calls).toBe(0);
    expect(chain.getStatus()[0]!.reachable).toBeNull(); // the caller's abort is not the provider's fault
    // already aborted: no model provider is called at all
    const pre = chainFor(env, { fake: [{ content: validNext }] });
    const aborted = new AbortController();
    aborted.abort();
    expect((await pre.summarise(summaryInput, { signal: aborted.signal })).source).toBe('rules');
    expect((pre.providers.find((p) => p.kind === 'fake') as FakeProvider).calls).toBe(0);
  });

  it('stops trying model providers when the overall deadline passes', async () => {
    const chain = chainFor(env, { fake: [{ hang: true }], other: [{ content: validNext }] });
    const started = Date.now();
    const out = await chain.nextSet(nextInput, { deadlineMs: 40 });
    expect(out.source).toBe('rules');
    expect(Date.now() - started).toBeLessThan(1000);
    expect((chain.providers.filter((p) => p.kind === 'fake') as FakeProvider[])[1]!.calls).toBe(0);
  });
});

describe('coach chain: logging and schema ranges', () => {
  it('logs errorName and HTTP status for provider errors, never the message', async () => {
    const { lines, logger } = collector();
    const mockFetch = (async () => new Response('{"error":"SECRET-BODY"}', { status: 503 })) as typeof fetch;
    const config = loadConfig({
      COACH_PROVIDERS: 'hosted,rules',
      COACH_HOSTED_KIND: 'openai_compatible',
      COACH_HOSTED_BASE_URL: 'https://models.example.test/v1',
      COACH_HOSTED_MODEL: 'm',
    }).coach;
    await buildChain(config, { logger, fetch: mockFetch }).nextSet(nextInput);
    const failed = lines.find((l) => l.level === 'warn')!;
    expect(failed.obj).toMatchObject({ outcome: 'error', errorName: 'ProviderError', status: 503 });
    expect(JSON.stringify(lines)).not.toMatch(/HTTP 503|SECRET-BODY/);
  });

  it('passes out-of-FR-31-range numbers through for ST-08 to clamp, but rejects absurd ones', async () => {
    for (const [file, key, value] of [
      ['next-set-rest-5.json', 'restSeconds', 5],
      ['next-set-rest-500.json', 'restSeconds', 500],
      ['next-set-reps-25.json', 'targetReps', 25],
    ] as const) {
      const chain = chainFor({ COACH_PROVIDERS: 'fake,rules' }, { fake: [{ content: clampFixture(file) }] });
      const out = await chain.nextSet(nextInput);
      expect(out.source, file).toBe('fake');
      expect((out.result as Record<string, unknown>)[key], file).toBe(value);
    }
    // the plan keeps its strict bounds
    const plan = JSON.stringify({
      weeks: [1, 2, 3, 4].map((week) => ({
        week,
        sessions: [1, 2].map(() => ({
          blocks: [{ exerciseId: 'squat', sets: 2, targetReps: 25, restSeconds: 60 }],
        })),
      })),
    });
    const c = chainFor({ COACH_PROVIDERS: 'fake,rules' }, { fake: [{ content: plan }] });
    expect((await c.generatePlan(planInput)).source).toBe('rules');
  });
});

describe('coach config hardening', () => {
  const hosted = {
    COACH_PROVIDERS: 'hosted,rules',
    COACH_HOSTED_KIND: 'openai_compatible',
    COACH_HOSTED_MODEL: 'm',
  };
  it('reserves rules, fake and template for the built-in kinds', () => {
    expect(() => loadConfig({ COACH_PROVIDERS: 'rules', COACH_RULES_KIND: 'openai_compatible' })).toThrow();
    expect(() => loadConfig({ COACH_PROVIDERS: 'fake', COACH_FAKE_KIND: 'rules' })).toThrow();
    expect(() =>
      loadConfig({
        COACH_PROVIDERS: 'template',
        COACH_TEMPLATE_KIND: 'openai_compatible',
        COACH_TEMPLATE_BASE_URL: 'https://x.test/v1',
        COACH_TEMPLATE_MODEL: 'm',
      }),
    ).toThrow(/template/);
    expect(() => loadConfig({ COACH_PROVIDERS: 'rules', COACH_RULES_KIND: 'rules' })).not.toThrow();
  });

  it('rejects base URLs with credentials without echoing them, and wraps parse errors', () => {
    const secret = 'hunter2-secret';
    let message = '';
    try {
      loadConfig({ ...hosted, COACH_HOSTED_BASE_URL: `https://user:${secret}@models.example.test/v1` });
    } catch (e) {
      message = (e as Error).message;
    }
    expect(message).toMatch(/HOSTED/);
    expect(message).not.toContain(secret);
    expect(message).not.toContain('models.example.test');
    let parseMessage = '';
    try {
      loadConfig({ ...hosted, COACH_HOSTED_BASE_URL: `not a url ${secret}` });
    } catch (e) {
      parseMessage = (e as Error).message;
    }
    expect(parseMessage).toMatch(/HOSTED/);
    expect(parseMessage).not.toContain(secret);
  });

  it('rejects the fake provider in production', () => {
    // A valid production secret, so the fake-provider check is what fails.
    const JWT_SECRET = 'x'.repeat(48);
    expect(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET, COACH_PROVIDERS: 'fake,rules' })).toThrow(
      /fake/,
    );
    expect(() => loadConfig({ NODE_ENV: 'production', JWT_SECRET, COACH_PROVIDERS: 'rules' })).not.toThrow();
    expect(() => loadConfig({ NODE_ENV: 'test', COACH_PROVIDERS: 'fake,rules' })).not.toThrow();
  });
});

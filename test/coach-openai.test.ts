// @covers coach
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createOpenAiCompatibleProvider } from '../src/modules/coach/providers/openai.js';
import { ProviderError } from '../src/modules/coach/providers/errors.js';
import { InvalidOutputError, type NextSetInput, type PlanInput } from '../src/modules/coach/schemas.js';

const fixture = (name: string): string =>
  readFileSync(new URL(`./fixtures/coach/openai/${name}`, import.meta.url), 'utf8');

interface Seen {
  method: string | undefined;
  url: string | undefined;
  headers: IncomingMessage['headers'];
  body: Record<string, unknown>;
}

let server: Server;
let base: string;
let seen: Seen[] = [];
let reply: { status: number; body: string; delayMs?: number } = {
  status: 200,
  body: fixture('next-set-valid.json'),
};

beforeAll(async () => {
  server = createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on('data', (c: Buffer) => chunks.push(c));
    req.on('end', () => {
      seen.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'),
      });
      setTimeout(() => {
        res.writeHead(reply.status, { 'content-type': 'application/json' });
        res.end(reply.body);
      }, reply.delayMs ?? 0);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
});
afterAll(async () => {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
});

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
const planInput: PlanInput = {
  experience: 'beginner',
  goal: 'general_fitness',
  daysPerWeek: 2,
  sessionMinutes: 30,
};
const signal = () => new AbortController().signal;

describe('openai_compatible provider', () => {
  it('calls chat completions with the configured model', async () => {
    seen = [];
    reply = { status: 200, body: fixture('next-set-valid.json') };
    // trailing slash on the base URL is tolerated; token set -> bearer header
    const withToken = createOpenAiCompatibleProvider({
      name: 'local',
      baseUrl: `${base}/`,
      model: 'llama3.1:8b',
      authToken: 'test-token-123',
    });
    const out = await withToken.nextSet(nextInput, { signal: signal() });

    expect(seen).toHaveLength(1);
    const req = seen[0]!;
    expect(req.method).toBe('POST');
    expect(req.url).toBe('/v1/chat/completions');
    expect(req.headers.authorization).toBe('Bearer test-token-123');
    expect(req.headers['content-type']).toContain('application/json');
    expect(req.body.model).toBe('llama3.1:8b');
    expect(req.body.response_format).toEqual({ type: 'json_object' });
    expect(req.body.max_tokens).toBe(800);
    const messages = req.body.messages as { role: string; content: string }[];
    expect(messages.map((m) => m.role)).toEqual(['system', 'user']);
    expect(messages[1]!.content).toContain('exercise: squat');
    expect(JSON.stringify(req.body)).not.toContain('test-token-123');
    // reply parsed, validated and usage read
    expect(out.result).toEqual({
      action: 'continue',
      targetReps: 11,
      restSeconds: 60,
      message: 'Nice control. One more rep next set.',
    });
    expect(out.usage).toEqual({ promptTokens: 120, completionTokens: 30, totalTokens: 150 });

    // no token configured (null, undefined or empty) -> no auth header at all
    for (const authToken of [null, undefined, '']) {
      seen = [];
      const noToken = createOpenAiCompatibleProvider({ name: 'local', baseUrl: base, model: 'm', authToken });
      await noToken.nextSet(nextInput, { signal: signal() });
      expect(seen[0]!.headers.authorization).toBeUndefined();
    }

    // plan and summary use the same endpoint and are parsed against their own schemas
    reply = { status: 200, body: fixture('plan-valid.json') };
    const plan = await withToken.generatePlan(planInput, { signal: signal() });
    expect(plan.result.weeks).toHaveLength(4);
    expect(plan.usage?.totalTokens).toBe(370);
    reply = { status: 200, body: fixture('summary-valid.json') }; // content wrapped in a ```json fence
    const summary = await withToken.summarise(
      {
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
      },
      { signal: signal() },
    );
    expect(summary.result.bullets).toHaveLength(3);
    expect(seen.at(-1)!.url).toBe('/v1/chat/completions');

    // failures: HTTP error -> ProviderError, bad content -> InvalidOutputError, abort -> rejects
    reply = { status: 503, body: '{"error":"overloaded"}' };
    await expect(withToken.nextSet(nextInput, { signal: signal() })).rejects.toBeInstanceOf(ProviderError);
    reply = { status: 200, body: '{"choices":[{"message":{"content":"not json at all"}}]}' };
    await expect(withToken.nextSet(nextInput, { signal: signal() })).rejects.toBeInstanceOf(
      InvalidOutputError,
    );
    reply = { status: 200, body: '{"choices":[]}' };
    await expect(withToken.nextSet(nextInput, { signal: signal() })).rejects.toBeInstanceOf(
      InvalidOutputError,
    );
    reply = { status: 200, body: fixture('next-set-valid.json'), delayMs: 2000 };
    const controller = new AbortController();
    const pending = withToken.nextSet(nextInput, { signal: controller.signal });
    setTimeout(() => controller.abort(new Error('timeout')), 30);
    await expect(pending).rejects.toThrow();
    // unreachable server -> ProviderError (not a hang, not a leak of the URL)
    const dead = createOpenAiCompatibleProvider({
      name: 'dead',
      baseUrl: 'http://127.0.0.1:1/v1',
      model: 'm',
    });
    await expect(dead.nextSet(nextInput, { signal: signal() })).rejects.toBeInstanceOf(ProviderError);
  });

  it('keeps usage on invalid output', async () => {
    reply = {
      status: 200,
      body: JSON.stringify({
        choices: [{ message: { content: 'not json at all' } }],
        usage: { prompt_tokens: 90, completion_tokens: 11, total_tokens: 101 },
      }),
    };
    const p = createOpenAiCompatibleProvider({ name: 'local', baseUrl: base, model: 'm' });
    const err = await p.nextSet(nextInput, { signal: signal() }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(InvalidOutputError);
    expect((err as InvalidOutputError).usage).toEqual({
      promptTokens: 90,
      completionTokens: 11,
      totalTokens: 101,
    });
  });

  it('caps the response body at 1 MB by content-length and while streaming', async () => {
    const p = (f: typeof fetch) =>
      createOpenAiCompatibleProvider({ name: 'x', baseUrl: 'http://x.test/v1', model: 'm', fetch: f });
    // declared too large: rejected before reading
    let pulled0 = 0;
    const declared = (async () => {
      const body = new ReadableStream({
        pull(c) {
          pulled0++;
          c.enqueue(new Uint8Array(10));
        },
      });
      return new Response(body, { status: 200, headers: { 'content-length': '2000000' } });
    }) as typeof fetch;
    await expect(p(declared).nextSet(nextInput, { signal: signal() })).rejects.toBeInstanceOf(ProviderError);
    expect(pulled0).toBeLessThanOrEqual(1); // rejected on the header, body not consumed
    // no content-length: an endless stream is cut at the cap
    let pulled = 0;
    const endless = (async () =>
      new Response(
        new ReadableStream({
          pull(c) {
            pulled++;
            c.enqueue(new Uint8Array(100_000).fill(97));
          },
        }),
        { status: 200 },
      )) as typeof fetch;
    await expect(p(endless).nextSet(nextInput, { signal: signal() })).rejects.toBeInstanceOf(ProviderError);
    expect(pulled).toBeLessThan(20);
  });
});

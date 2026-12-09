/**
 * `openai_compatible` provider (FR-33, INT-1): plain `fetch` to `<baseUrl>/chat/completions`. No SDK.
 * Works with Ollama, llama.cpp, LM Studio and hosted OpenAI-format endpoints. The auth header is sent only when a
 * token is configured. The reply is parsed and validated here; invalid content throws InvalidOutputError.
 * Timeouts and the one retry belong to the chain; this file only honours the AbortSignal.
 */
import type { CallOptions, CoachProvider, CoachScope, CoachUsage, ProviderReply } from '../adapter.js';
import {
  renderNextSetPrompt,
  renderPlanPrompt,
  renderSummaryPrompt,
  renderUnderstandPrompt,
  type RenderedPrompt,
} from '../prompts/render.js';
import { ProviderError } from './errors.js';
import { InvalidOutputError, outputParsers, parseModelJson } from '../schemas.js';

export const MAX_OUTPUT_TOKENS = 800; // AB-2 / D-14: server-set, never client-controlled
const MAX_RESPONSE_BYTES = 1_000_000;

export interface OpenAiCompatibleOptions {
  name: string;
  baseUrl: string;
  model: string;
  authToken?: string | null;
  scope?: CoachScope;
  fetch?: typeof fetch;
}

/** Reads the body with a running byte cap, so a hostile endpoint cannot make us buffer an unbounded stream. */
async function readCapped(res: Response, signal: AbortSignal): Promise<string> {
  const declared = Number(res.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > MAX_RESPONSE_BYTES) {
    await res.body?.cancel().catch(() => undefined);
    throw new ProviderError('response too large');
  }
  if (!res.body) return '';
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_RESPONSE_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new ProviderError('response too large');
      }
      chunks.push(value);
    }
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    if (signal.aborted) throw e;
    throw new ProviderError('response read failed');
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export function createOpenAiCompatibleProvider(opts: OpenAiCompatibleOptions): CoachProvider {
  const doFetch = opts.fetch ?? fetch;
  const url = `${opts.baseUrl.replace(/\/+$/, '')}/chat/completions`;

  async function complete(
    prompt: RenderedPrompt,
    { signal }: CallOptions,
  ): Promise<{ content: string; usage?: CoachUsage }> {
    const headers: Record<string, string> = {
      'content-type': 'application/json',
      accept: 'application/json',
    };
    if (opts.authToken) headers.authorization = `Bearer ${opts.authToken}`;
    let res: Response;
    try {
      res = await doFetch(url, {
        method: 'POST',
        headers,
        redirect: 'error', // never forward the token to a redirect target
        signal,
        body: JSON.stringify({
          model: opts.model,
          messages: [
            { role: 'system', content: prompt.system },
            { role: 'user', content: prompt.user },
          ],
          response_format: { type: 'json_object' },
          max_tokens: MAX_OUTPUT_TOKENS,
          temperature: 0.2,
          stream: false,
        }),
      });
    } catch (e) {
      if (signal.aborted) throw e; // the chain reports the timeout
      throw new ProviderError('request failed');
    }
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      throw new ProviderError(`HTTP ${res.status}`, res.status);
    }
    const text = await readCapped(res, signal);
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      throw new ProviderError('response is not JSON');
    }
    const envelope = body as {
      choices?: { message?: { content?: unknown } }[];
      usage?: { prompt_tokens?: unknown; completion_tokens?: unknown; total_tokens?: unknown };
    };
    const content = envelope.choices?.[0]?.message?.content;
    const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0);
    const u = envelope.usage;
    const usage = u
      ? {
          promptTokens: num(u.prompt_tokens),
          completionTokens: num(u.completion_tokens),
          totalTokens: num(u.total_tokens) || num(u.prompt_tokens) + num(u.completion_tokens),
        }
      : undefined;
    if (typeof content !== 'string') throw new InvalidOutputError('no message content', usage);
    return { content, usage };
  }

  async function run<I, O>(
    prompt: RenderedPrompt,
    callOpts: CallOptions,
    parse: (raw: unknown, input: I) => O,
    input: I,
  ): Promise<ProviderReply<O>> {
    const { content, usage } = await complete(prompt, callOpts);
    try {
      return { result: parse(parseModelJson(content), input), usage };
    } catch (e) {
      if (e instanceof InvalidOutputError && usage) e.usage = usage;
      throw e;
    }
  }

  return {
    name: opts.name,
    kind: 'openai_compatible',
    scope: opts.scope ?? 'hosted',
    model: opts.model,
    generatePlan: (input, o) => run(renderPlanPrompt(input), o, outputParsers.generatePlan, input),
    nextSet: (input, o) => run(renderNextSetPrompt(input), o, outputParsers.nextSet, input),
    summarise: (input, o) => run(renderSummaryPrompt(input), o, outputParsers.summarise, input),
    understand: (input, o) => run(renderUnderstandPrompt(input), o, outputParsers.understand, input),
  };
}

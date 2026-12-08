import { expect, type APIRequestContext, type Page } from '@playwright/test';

/**
 * Replaces the browser's speech APIs before the app loads (ST-26):
 * - `speechSynthesis` records every utterance's text and ends it at once, so the dialog never waits on audio;
 * - `SpeechRecognition` / `webkitSpeechRecognition` is scripted: `hear(page, text)` delivers a final transcript to
 *   the recogniser that is listening right now (none while the app speaks: the app pauses it).
 * Nothing reaches a speech vendor, and no real microphone is used.
 */
export async function installFakeSpeech(page: Page): Promise<void> {
  await page.addInitScript(() => {
    type Handler<T> = ((e: T) => void) | null;
    const spoken: string[] = [];
    const active = new Set<FakeRecognition>();
    const counts = { starts: 0, stops: 0, created: 0 };

    class FakeRecognition {
      lang = '';
      continuous = false;
      interimResults = false;
      onresult: Handler<unknown> = null;
      onerror: Handler<{ error: string }> = null;
      onend: (() => void) | null = null;
      private running = false;
      constructor() {
        counts.created++;
      }
      start() {
        if (this.running) throw new DOMException('already started', 'InvalidStateError');
        this.running = true;
        counts.starts++;
        active.add(this);
      }
      stop() {
        this.end();
      }
      abort() {
        this.end();
      }
      private end() {
        if (!this.running) return;
        this.running = false;
        counts.stops++;
        active.delete(this);
        setTimeout(() => this.onend?.(), 0);
      }
      deliver(text: string) {
        const alt = [{ transcript: text, confidence: 0.9 }];
        const result = Object.assign(alt, { isFinal: true });
        this.onresult?.({ resultIndex: 0, results: [result] });
      }
    }

    const w = window as unknown as Record<string, unknown>;
    w.SpeechRecognition = FakeRecognition;
    w.webkitSpeechRecognition = FakeRecognition;
    const synth = {
      speaking: false,
      pending: false,
      paused: false,
      getVoices: () => [],
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      cancel: () => undefined,
      pause: () => undefined,
      resume: () => undefined,
      speak: (u: SpeechSynthesisUtterance) => {
        spoken.push(u.text);
        setTimeout(() => u.dispatchEvent(new Event('end')), 0);
      },
    };
    Object.defineProperty(window, 'speechSynthesis', { value: synth, configurable: true });
    w.__fakeSpeech = {
      spoken,
      listening: () => active.size,
      counts,
      hear: (text: string) => {
        const rec = [...active].at(-1);
        if (!rec) return false;
        rec.deliver(text);
        return true;
      },
    };
  });
}

type FakeSpeech = {
  spoken: string[];
  listening: () => number;
  counts: { starts: number; stops: number; created: number };
  hear: (text: string) => boolean;
};

/** Everything the app has said so far, in order. */
export const spoken = (page: Page): Promise<string[]> =>
  page.evaluate(() => [...(window as unknown as { __fakeSpeech: FakeSpeech }).__fakeSpeech.spoken]);

/** How many recognisers are listening right now. */
export const listening = (page: Page): Promise<number> =>
  page.evaluate(() => (window as unknown as { __fakeSpeech: FakeSpeech }).__fakeSpeech.listening());

/** Says `text` to the app as soon as it is listening (it is not while it speaks). */
export async function hear(page: Page, text: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate((t) => (window as unknown as { __fakeSpeech: FakeSpeech }).__fakeSpeech.hear(t), text),
      { message: `the app should be listening to hear "${text}"` },
    )
    .toBe(true);
}

/** Waits until the app has said a line matching `line`. */
export async function expectSpoken(page: Page, line: string | RegExp): Promise<void> {
  await expect
    .poll(
      async () => (await spoken(page)).some((t) => (typeof line === 'string' ? t === line : line.test(t))),
      {
        message: `the app should say ${String(line)}`,
        timeout: 15_000,
      },
    )
    .toBe(true);
}

/** Turns voice input on or off in the user's saved profile (it is on unless turned off, CR-1.14). */
export async function setVoiceInput(
  request: APIRequestContext,
  token: string,
  enabled: boolean,
): Promise<void> {
  const headers = { authorization: `Bearer ${token}` };
  const res = await request.get('/api/me/profile', { headers });
  expect(res.ok()).toBe(true);
  const p = (await res.json()) as Record<string, unknown> & { settings?: Record<string, unknown> };
  const put = await request.put('/api/me/profile', {
    headers,
    data: {
      displayName: p.displayName,
      experience: p.experience,
      goal: p.goal,
      daysPerWeek: p.daysPerWeek,
      sessionMinutes: p.sessionMinutes,
      heightCm: p.heightCm,
      weightKg: p.weightKg,
      settings: { ...(p.settings ?? {}), voiceInput: { enabled } },
    },
  });
  expect(put.ok(), await put.text()).toBe(true);
}

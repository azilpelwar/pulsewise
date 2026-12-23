// @covers Workout, vision-core, sessions, exercises, plans, coach, profile, auth
import AxeBuilder from '@axe-core/playwright';
import {
  chromium,
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
  type APIRequestContext,
} from '@playwright/test';
import { readFileSync } from 'node:fs';
import { createUser, signInAs, signInOnHost } from './helpers/auth';
import { installFakeSpeech, listening, setVoiceInput } from './helpers/fakeSpeech';
import { expectNoOverflow } from './helpers/layout';

const WEB_PORT = Number(process.env.E2E_WEB_PORT ?? 5174);
const ORIGIN = `http://localhost:${WEB_PORT}`;
const CSP_ORIGIN = `http://localhost:${Number(process.env.E2E_CSP_PORT ?? 5175)}`;
const securityHeaders = readFileSync(new URL('../security-headers.conf', import.meta.url), 'utf8');
const PRODUCTION_CSP = /add_header\s+Content-Security-Policy\s+"([^"]+)"/.exec(securityHeaders)?.[1] ?? '';
const manifest = JSON.parse(
  readFileSync(new URL('../src/vision/mediapipe.manifest.json', import.meta.url), 'utf8'),
) as { files: Record<string, string> };

/**
 * A signed-in user with an in-progress session, created through the real API. Voice input is turned off (camera-only
 * flow) unless `voice` is set.
 */
async function seedSession(request: APIRequestContext, { voice = false } = {}) {
  const user = await createUser(request);
  if (!voice) await setVoiceInput(request, user.token, false);
  const headers = { authorization: `Bearer ${user.token}` };
  const planRes = await request.post('/api/coach/plan', { headers });
  expect(planRes.ok()).toBe(true);
  const plan = (await planRes.json()) as { id: string; progress: { todaySessionIndex: number | null } };
  const sessionRes = await request.post('/api/sessions', {
    headers,
    data: { planId: plan.id, week: 1, sessionIndex: plan.progress.todaySessionIndex ?? 0 },
  });
  expect(sessionRes.ok()).toBe(true);
  const session = (await sessionRes.json()) as { id: string };
  return { email: user.email, token: user.token, sessionId: session.id };
}

/** Signs the browser in as `email` through the email flow (the refresh cookie lands in its jar). */
async function signInWith(page: Page, email: string) {
  await signInAs(page, email);
}

/** Spies on camera streams and video-frame callbacks, so a spec can prove they were released. */
async function instrumentCamera(page: Page) {
  await page.addInitScript(() => {
    const w = window as unknown as Record<string, unknown>;
    const streams: MediaStream[] = [];
    w.__streams = streams;
    w.__gumCalls = 0;
    const md = navigator.mediaDevices;
    if (md?.getUserMedia) {
      const original = md.getUserMedia.bind(md);
      md.getUserMedia = async (c) => {
        (w.__gumCalls as number)++;
        const s = await original(c);
        streams.push(s);
        return s;
      };
    }
    const open = new Set<number>();
    w.__openFrameCallbacks = open;
    const proto = HTMLVideoElement.prototype;
    const request = proto.requestVideoFrameCallback;
    const cancel = proto.cancelVideoFrameCallback;
    if (request) {
      proto.requestVideoFrameCallback = function (this: HTMLVideoElement, cb) {
        const id = request.call(this, (...args) => {
          open.delete(id);
          cb(...args);
        });
        open.add(id);
        return id;
      };
      proto.cancelVideoFrameCallback = function (this: HTMLVideoElement, id) {
        open.delete(id);
        cancel.call(this, id);
      };
    }
  });
}

const trackStates = (page: Page) =>
  page.evaluate(() =>
    ((window as unknown as { __streams: MediaStream[] }).__streams ?? []).flatMap((s) =>
      s.getTracks().map((t) => t.readyState),
    ),
  );

/**
 * Chrome with a fake camera. `autoAccept: false` leaves the permission prompt unanswered (headless denies it);
 * `fakeDevice: false` leaves headless Chrome with no camera at all (getUserMedia fails with NotFoundError).
 */
function launchChrome(
  extraArgs: string[] = [],
  { autoAccept = true, fakeDevice = true } = {},
): Promise<Browser> {
  const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined;
  return chromium.launch({
    executablePath,
    // Full Chromium, not the headless shell: the shell has no permission prompt and answers getUserMedia with
    // NotSupportedError, while real Chrome answers a dismissed prompt with NotAllowedError (what users see).
    channel: executablePath ? undefined : 'chromium',
    args: [
      ...(fakeDevice ? ['--use-fake-device-for-media-stream'] : []),
      ...(autoAccept ? ['--use-fake-ui-for-media-stream'] : []),
      ...extraArgs,
    ],
  });
}

async function newPage(browser: Browser, opts: Parameters<Browser['newContext']>[0] = {}) {
  const context: BrowserContext = await browser.newContext({
    baseURL: ORIGIN,
    viewport: { width: 1280, height: 720 },
    ...opts,
  });
  return { context, page: await context.newPage() };
}

async function axeNonVideo(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  // The camera picture itself has no captions to give (it is a live mirror): scan every other control.
  const results = await new AxeBuilder({ page }).exclude('video').exclude('canvas').analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad, JSON.stringify(bad.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.html) })))).toEqual([]);
}

test.describe('workout camera', () => {
  test('shows the permission denied message', async ({ request }) => {
    const { email, sessionId } = await seedSession(request);
    const browser = await launchChrome([], { autoAccept: false }); // no auto-accept: the prompt is dismissed
    try {
      const { page } = await newPage(browser, { permissions: [] });
      await signInWith(page, email);
      await instrumentCamera(page);
      await page.goto(`/workout/${sessionId}`);
      await page.getByRole('button', { name: 'Start camera' }).click();
      const alert = page.getByRole('alert');
      await expect(alert).toContainText('Camera access is blocked');
      await expect(alert).toContainText(/site settings/i);
      await expect(page.getByRole('button', { name: 'Start camera' })).toBeEnabled();
      expect(await trackStates(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test('shows the no camera found message', async ({ request }) => {
    const { email, sessionId } = await seedSession(request);
    // Permission is granted (fake UI) but there is no device at all: getUserMedia rejects with NotFoundError.
    const browser = await launchChrome([], { fakeDevice: false });
    try {
      const { page } = await newPage(browser);
      await signInWith(page, email);
      await instrumentCamera(page);
      await page.goto(`/workout/${sessionId}`);
      await page.getByRole('button', { name: 'Start camera' }).click();
      const alert = page.getByRole('alert');
      await expect(alert).toContainText('No camera found');
      await expect(alert).toContainText(/connect a webcam/i);
      await expect(page.getByRole('button', { name: 'Start camera' })).toBeEnabled();
      expect(await trackStates(page)).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test('blocks the camera in an insecure context', async ({ request }) => {
    const { email, sessionId } = await seedSession(request);
    // `insecure.test` is not localhost, and plain http: Chrome does not treat it as a secure context.
    const browser = await launchChrome([`--host-resolver-rules=MAP insecure.test localhost`]);
    try {
      const url = `http://insecure.test:${WEB_PORT}/workout/${sessionId}`;
      const { page } = await newPage(browser, { baseURL: `http://insecure.test:${WEB_PORT}` });
      // The test runner cannot resolve insecure.test: sign in through localhost and hand the cookie to the browser.
      await signInOnHost(page.context(), request, email, 'insecure.test');
      await page.addInitScript(() => {
        // Even if the browser offered a camera API here, the app must not call it.
        const w = window as unknown as { __gumCalls: number };
        w.__gumCalls = 0;
        Object.defineProperty(navigator, 'mediaDevices', {
          configurable: true,
          value: {
            getUserMedia: () => ((w.__gumCalls += 1), Promise.reject(new Error('should not be called'))),
          },
        });
      });
      await page.goto(url);
      expect(await page.evaluate(() => window.isSecureContext)).toBe(false);
      await expect(page.getByRole('alert')).toContainText('Camera needs a secure (HTTPS) connection');
      await expect(page.getByRole('alert')).toContainText(url);
      await expect(page.getByRole('button', { name: 'Start camera' })).toHaveCount(0);
      expect(await page.evaluate(() => (window as unknown as { __gumCalls: number }).__gumCalls)).toBe(0);
    } finally {
      await browser.close();
    }
  });

  test('ends all media tracks on leave', async ({ page, request }) => {
    test.setTimeout(90_000);
    // Voice input on (the default): Start workout opens the camera and the microphone together.
    const { email, sessionId } = await seedSession(request, { voice: true });
    await signInWith(page, email);
    await instrumentCamera(page);
    await installFakeSpeech(page);
    await page.goto(`/workout/${sessionId}`);
    await page.getByRole('button', { name: 'Start workout' }).click();
    await expect(page.getByRole('button', { name: 'Stop camera' })).toBeVisible();
    expect(await page.evaluate(() => (window as unknown as { __gumCalls: number }).__gumCalls)).toBe(1);
    await expect.poll(() => trackStates(page)).toEqual(['live', 'live']);
    expect(
      await page.evaluate(() =>
        (window as unknown as { __streams: MediaStream[] }).__streams.flatMap((s) =>
          s.getTracks().map((t) => t.kind),
        ),
      ),
    ).toEqual(expect.arrayContaining(['audio', 'video']));
    await expect.poll(() => listening(page)).toBe(1);
    // The frame loop is running: a video-frame callback is always waiting. It starts only once the pose model has
    // loaded, which can take longer than the default 5 s on a busy machine.
    await expect
      .poll(
        () =>
          page.evaluate(
            () => (window as unknown as { __openFrameCallbacks: Set<number> }).__openFrameCallbacks.size,
          ),
        { timeout: 60_000 },
      )
      .toBeGreaterThan(0);

    await page.getByRole('button', { name: 'Leave workout' }).click(); // client-side navigation to Today
    await expect(page).toHaveURL(`${ORIGIN}/`);
    expect(await trackStates(page)).toEqual(['ended', 'ended']);
    expect(await listening(page)).toBe(0);
    expect(
      await page.evaluate(
        () => (window as unknown as { __openFrameCallbacks: Set<number> }).__openFrameCallbacks.size,
      ),
    ).toBe(0);
    await expect(page.locator('video')).toHaveCount(0);
  });

  test('stops the camera with Stop camera and starts it again', async ({ page, request }) => {
    const { email, sessionId } = await seedSession(request);
    await signInWith(page, email);
    await instrumentCamera(page);
    await page.goto(`/workout/${sessionId}`);
    await page.getByRole('button', { name: 'Start camera' }).click();
    await page.getByRole('button', { name: 'Stop camera' }).click();
    await expect(page.getByRole('button', { name: 'Start camera' })).toBeVisible();
    expect(await trackStates(page)).toEqual(['ended']);
    await page.getByRole('button', { name: 'Start camera' }).click();
    await expect(page.getByRole('button', { name: 'Stop camera' })).toBeVisible();
    expect(await trackStates(page)).toEqual(['ended', 'live']);
  });

  test('loads the pose model from the app origin', async ({ page, request }) => {
    test.setTimeout(90_000);
    const { email, sessionId } = await seedSession(request);
    await signInWith(page, email);
    // Every request the page makes, including failed and blocked ones.
    const requested: string[] = [];
    page.on('request', (req) => requested.push(req.url()));
    const seen: { url: string; status: number }[] = [];
    page.on('response', (res) => seen.push({ url: res.url(), status: res.status() }));
    const failed: string[] = [];
    page.on('requestfailed', (req) => failed.push(req.url()));
    const uploads: string[] = [];
    page.on('request', (req) => {
      if (req.method() !== 'GET' && (req.postDataBuffer()?.length ?? 0) > 50_000) uploads.push(req.url());
    });

    await page.goto(`/workout/${sessionId}`);
    await page.getByRole('switch', { name: 'Developer overlay' }).click();
    await page.getByRole('button', { name: 'Start camera' }).click();
    const overlay = page.getByRole('region', { name: 'Developer overlay' });
    // The delegate shows once the model is loaded: GPU where there is one, else the CPU fallback.
    await expect(overlay.locator('[data-metric="delegate"]')).toHaveText(/^(GPU|CPU)$/, { timeout: 60_000 });
    // Frames flow through the model.
    await expect(overlay.locator('[data-metric="inference"]')).toHaveText(/\d+(\.\d)? ms/, {
      timeout: 30_000,
    });

    const isLocalScheme = (u: string) => u.startsWith('blob:') || u.startsWith('data:');
    expect(requested.length).toBeGreaterThan(0);
    expect(
      requested.filter((u) => !isLocalScheme(u) && new URL(u).origin !== ORIGIN),
      'every request, failed or not, is same-origin',
    ).toEqual([]);
    expect(requested.some((u) => new URL(u).pathname.startsWith('/mediapipe/'))).toBe(true);
    const foreign = seen.filter(
      (r) => new URL(r.url).origin !== ORIGIN && !r.url.startsWith('blob:') && !r.url.startsWith('data:'),
    );
    expect(foreign, 'no third-party request').toEqual([]);
    const mediapipe = seen.filter((r) => new URL(r.url).pathname.startsWith('/mediapipe/'));
    const names = mediapipe.map((r) => new URL(r.url).pathname.replace('/mediapipe/', ''));
    expect(names).toContain(manifest.files.poseLandmarkerLite);
    expect(names).toContain(manifest.files.wasmBinary);
    expect(names).toContain(manifest.files.wasmLoader);
    for (const n of names) expect(n).toMatch(/\.[0-9a-f]{10}\.(task|wasm|js)$/);
    expect(mediapipe.every((r) => r.status === 200)).toBe(true);
    expect(failed.filter((u) => u.includes('/mediapipe/'))).toEqual([]);
    expect(uploads).toEqual([]);
    await page.screenshot({ path: '../.harness/screenshots/workout.png' });
  });

  test('loads MediaPipe under the production Content-Security-Policy', async ({ request }) => {
    test.setTimeout(120_000);
    expect(PRODUCTION_CSP, 'CSP parsed from security-headers.conf').toContain(
      "script-src 'self' 'wasm-unsafe-eval'",
    );
    const { email, sessionId } = await seedSession(request);
    const browser = await launchChrome();
    try {
      const { page } = await newPage(browser, { baseURL: CSP_ORIGIN });
      await signInWith(page, email);
      await page.addInitScript(() => {
        const w = window as unknown as { __violations: string[] };
        w.__violations = [];
        document.addEventListener('securitypolicyviolation', (e) => {
          w.__violations.push(
            `${e.violatedDirective} ${e.blockedURI} at ${e.sourceFile}:${e.lineNumber}:${e.columnNumber} ${e.sample}`,
          );
        });
      });
      const consoleErrors: string[] = [];
      page.on('console', (m) => {
        if (m.type() === 'error' && /content security policy/i.test(m.text())) consoleErrors.push(m.text());
      });
      const nav = await page.goto(`/workout/${sessionId}`);
      // The policy really is on the document, and it is the one nginx sends.
      expect(nav?.headers()['content-security-policy']).toBe(PRODUCTION_CSP);
      await page.getByRole('switch', { name: 'Developer overlay' }).click();
      // Page-load noise is not the model's: zod probes `Function('')` for its JIT and falls back when the policy
      // forbids it (one harmless `script-src eval` report). Only what happens from Start camera on counts here.
      await page.evaluate(() => ((window as unknown as { __violations: string[] }).__violations.length = 0));
      consoleErrors.length = 0;
      await page.getByRole('button', { name: 'Start camera' }).click();
      const overlay = page.getByRole('region', { name: 'Developer overlay' });
      await expect(overlay.locator('[data-metric="delegate"]')).toHaveText(/^(GPU|CPU)$/, {
        timeout: 60_000,
      });
      await expect(overlay.locator('[data-metric="inference"]')).toHaveText(/\d+(\.\d)? ms/, {
        timeout: 30_000,
      });
      expect(
        await page.evaluate(() => (window as unknown as { __violations: string[] }).__violations),
      ).toEqual([]);
      expect(consoleErrors).toEqual([]);
    } finally {
      await browser.close();
    }
  });

  test('fills the viewport and gates small screens', async ({ browser, request }) => {
    test.setTimeout(120_000);
    const { email, sessionId } = await seedSession(request);
    const checkShell = async (page: Page, width: number, height: number) => {
      await expectNoOverflow(page);
      const m = await page.evaluate(() => ({
        scrollH: document.documentElement.scrollHeight,
        scrollW: document.documentElement.scrollWidth,
        h: window.innerHeight,
        w: window.innerWidth,
        bottom: Math.max(
          ...Array.from(document.querySelectorAll('main, [data-testid="workout-stage"]')).map(
            (e) => e.getBoundingClientRect().bottom,
          ),
        ),
      }));
      expect(m.scrollH).toBeLessThanOrEqual(height);
      expect(m.scrollW).toBeLessThanOrEqual(width);
      expect(Math.round(m.bottom)).toBe(height); // the working area runs to the bottom edge
    };

    for (const theme of ['light', 'dark'] as const) {
      for (const vp of [
        { width: 1280, height: 720 },
        { width: 1440, height: 900 },
      ]) {
        const context = await browser.newContext({ baseURL: ORIGIN, viewport: vp, colorScheme: theme });
        const page = await context.newPage();
        try {
          await signInWith(page, email);
          await page.goto(`/workout/${sessionId}`);
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await expect(page.getByRole('button', { name: 'Start camera' })).toBeVisible();
          await checkShell(page, vp.width, vp.height);
          await axeNonVideo(page);
          await page.getByRole('switch', { name: 'Developer overlay' }).click();
          await page.getByRole('button', { name: 'Start camera' }).click();
          await expect(page.getByRole('button', { name: 'Stop camera' })).toBeVisible();
          await expect(page.locator('video')).toBeVisible();
          await checkShell(page, vp.width, vp.height);
          await axeNonVideo(page);
        } finally {
          await context.close();
        }
      }
    }

    // Under 768 px: only the laptop-needed message (FR-38), still a way back and no camera button.
    for (const vp of [
      { width: 375, height: 812 },
      { width: 767, height: 1024 },
    ]) {
      const context = await browser.newContext({ baseURL: ORIGIN, viewport: vp });
      const page = await context.newPage();
      try {
        await signInWith(page, email);
        await instrumentCamera(page);
        await page.goto(`/workout/${sessionId}`);
        await expect(page.getByText('Workouts need a laptop or desktop camera in v1')).toBeVisible();
        await expect(page.getByRole('button', { name: 'Start camera' })).toHaveCount(0);
        await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeAttached();
        await expectNoOverflow(page);
        await axeNonVideo(page);
        expect(await page.evaluate(() => (window as unknown as { __gumCalls: number }).__gumCalls)).toBe(0);
      } finally {
        await context.close();
      }
    }
  });
});

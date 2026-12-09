// @covers Landing, About, Privacy, Disclaimer, Credits, Today, Login, config, auth
import { chromium, expect, test, type Page } from '@playwright/test';
import { readFileSync } from 'node:fs';
import { signIn } from './helpers/auth';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

const GUEST_KEY = 'pulsewise.guest.v1';
const PRIVACY_LINE =
  'Video never leaves your browser; only numbers and the text of spoken answers reach the server';
const CSP_ORIGIN = `http://localhost:${Number(process.env.E2E_CSP_PORT ?? 5175)}`;
const securityHeaders = readFileSync(new URL('../security-headers.conf', import.meta.url), 'utf8');
const PRODUCTION_CSP = /add_header\s+Content-Security-Policy\s+"([^"]+)"/.exec(securityHeaders)?.[1] ?? '';

const PAGES = [
  { path: '/about', title: 'About', shot: 'about' },
  { path: '/privacy', title: 'Privacy', shot: 'privacy' },
  { path: '/disclaimer', title: 'Disclaimer', shot: 'disclaimer' },
  { path: '/credits', title: 'Credits', shot: 'credits' },
] as const;

/**
 * The API calls a page may make for a visitor who is not signed in: the app name, and the one refresh that finds
 * no session (401). Anything else would be a call that needs an account.
 */
const PUBLIC_CALLS = new Set(['GET /api/config', 'POST /api/auth/refresh']);

/** Every /api request the page makes, as "METHOD /path STATUS". */
function recordApiCalls(page: Page): { call: string; status: number }[] {
  const calls: { call: string; status: number }[] = [];
  page.on('response', (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith('/api/'))
      calls.push({ call: `${r.request().method()} ${url.pathname}`, status: r.status() });
  });
  return calls;
}

function expectOnlyPublicCalls(calls: { call: string; status: number }[]) {
  expect(calls.filter((c) => !PUBLIC_CALLS.has(c.call)).map((c) => c.call)).toEqual([]);
  // The refresh finds no session; nothing else answered 401, so no screen asked for an account.
  for (const c of calls) {
    if (c.call === 'POST /api/auth/refresh') expect(c.status).toBe(401);
    else expect(c.status).toBe(200);
  }
}

async function expectImageLoaded(page: Page) {
  const img = page.getByRole('img', { name: /workout screen counting squats/i });
  await expect(img).toBeVisible();
  await expect.poll(() => img.evaluate((el: HTMLImageElement) => el.complete && el.naturalWidth)).toBe(1280);
  // Self-hosted under the hashed build path, never another origin.
  const src = await img.evaluate((el: HTMLImageElement) => el.src);
  expect(new URL(src).origin).toBe(new URL(page.url()).origin);
}

test.describe('public landing page (CR-2.2)', () => {
  test('shows a new visitor what the app does, the privacy line and the way in, with no account call', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    const calls = recordApiCalls(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Pulsewise' })).toBeVisible();
    await expect(page).toHaveTitle('Pulsewise');
    await expect(page.getByRole('heading', { level: 2, name: PRIVACY_LINE })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'How it works' })).toBeVisible();
    await expectImageLoaded(page);
    await expect(page.getByText(/request an invite/i)).toHaveCount(0);
    // Meta tags carry the name (CR-2.1).
    await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /Pulsewise/);
    await expect(page.locator('meta[property="og:title"]')).toHaveAttribute('content', 'Pulsewise');
    await expect(page.locator('meta[property="og:site_name"]')).toHaveAttribute('content', 'Pulsewise');
    expectOnlyPublicCalls(calls);

    // Start a workout: the guest exercise picker, still with no account.
    await page.getByRole('link', { name: 'Start a workout' }).click();
    await expect(page).toHaveURL(/\/start$/);
    await expect(page.getByRole('heading', { name: 'Pick an exercise' })).toBeVisible();
    await expect(page).toHaveTitle('Today · Pulsewise');
    expectOnlyPublicCalls(calls);

    // Back on the landing page, Sign in opens the email sign-in.
    await page.goto('/');
    await page.getByRole('main').getByRole('link', { name: 'Sign in', exact: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await expect(page).toHaveTitle('Sign in · Pulsewise');
  });

  test('offers Continue to a visitor who already has workouts in this browser', async ({ page }) => {
    await page.addInitScript((key) => {
      localStorage.setItem(
        key,
        JSON.stringify({
          version: 1,
          safety: null,
          profile: null,
          settings: {},
          sessions: [
            {
              id: '00000000-0000-4000-8000-000000000001',
              status: 'completed',
              blocks: [{ exerciseId: 'squat', sets: 1, targetReps: 8, restSeconds: 60 }],
              sets: [],
              startedAt: '2026-12-08T10:00:00.000Z',
              completedAt: '2026-12-08T10:10:00.000Z',
              summary: null,
            },
          ],
        }),
      );
    }, GUEST_KEY);
    await page.goto('/');
    await expect(page.getByText('One workout is saved in this browser.')).toBeVisible();
    await expect(page.getByRole('link', { name: 'Start a workout' })).toHaveCount(0);
    await page.getByRole('link', { name: 'Continue' }).click();
    await expect(page).toHaveURL(/\/start$/);
    await expect(page.getByRole('heading', { name: 'Pick an exercise' })).toBeVisible();
  });

  test('still gives a signed-in user Today at /', async ({ page }) => {
    await signIn(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await expect(page).toHaveTitle('Today · Pulsewise');
    await expect(page.getByRole('heading', { level: 1, name: 'Pulsewise' })).toHaveCount(0);
    // The footer reaches the public pages from inside the app too.
    await page
      .getByRole('navigation', { name: 'About this site' })
      .getByRole('link', { name: 'Privacy' })
      .click();
    await expect(page.getByRole('heading', { level: 1, name: 'Privacy' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Sign out' }).filter({ visible: true })).toBeVisible();
  });

  test('passes axe and overflow in both themes at every viewport', async ({ page }) => {
    test.setTimeout(120_000);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const vp of VIEWPORTS) {
        await page.setViewportSize(vp);
        await page.goto('/');
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expectImageLoaded(page);
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
        if (vp.width === 1280) {
          await page.screenshot({
            path: `../.harness/screenshots/landing${theme === 'dark' ? '-dark' : ''}.png`,
            fullPage: true,
          });
        }
        if (theme === 'light' && vp.width === 375) {
          await page.screenshot({ path: '../.harness/screenshots/landing-375.png', fullPage: true });
        }
      }
    }
  });

  test('loads under the production Content-Security-Policy with the image from the app', async () => {
    test.setTimeout(240_000);
    const browser = await chromium.launch({
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || undefined,
    });
    try {
      const page = await browser.newPage({ baseURL: CSP_ORIGIN });
      await page.addInitScript(() => {
        const w = window as unknown as { __violations: string[] };
        w.__violations = [];
        document.addEventListener('securitypolicyviolation', (e) => {
          w.__violations.push(`${e.violatedDirective} ${e.blockedURI}`);
        });
      });
      // The production build's preview server can take a while to come up behind the dev servers.
      await expect
        .poll(async () => (await page.request.get('/').catch(() => null))?.status(), { timeout: 180_000 })
        .toBe(200);
      const nav = await page.goto('/');
      expect(nav?.headers()['content-security-policy']).toBe(PRODUCTION_CSP);
      await expect(page.getByRole('heading', { level: 1, name: 'Pulsewise' })).toBeVisible();
      await expectImageLoaded(page);
      for (const p of PAGES) {
        await page.goto(p.path);
        await expect(page.getByRole('heading', { level: 1, name: p.title })).toBeVisible();
      }
      // zod probes `Function('')` once and falls back when the policy forbids it (D-25); nothing else may be blocked.
      const violations = await page.evaluate(
        () => (window as unknown as { __violations: string[] }).__violations,
      );
      expect(violations.filter((v) => !/^script-src(-elem)? eval$/.test(v))).toEqual([]);
    } finally {
      await browser.close();
    }
  });
});

test.describe('About, Privacy, Disclaimer and Credits (CR-2.3)', () => {
  for (const p of PAGES) {
    test(`${p.title} opens without signing in and makes no call that needs an account`, async ({ page }) => {
      await page.setViewportSize({ width: 1280, height: 720 });
      const calls = recordApiCalls(page);
      await page.goto(p.path);
      await expect(page.getByRole('heading', { level: 1, name: p.title })).toBeVisible();
      await expect(page).toHaveTitle(`${p.title} · Pulsewise`);
      const footer = page.getByRole('navigation', { name: 'About this site' });
      for (const name of ['About', 'Privacy', 'Disclaimer', 'Credits']) {
        await expect(footer.getByRole('link', { name })).toBeVisible();
      }
      await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
      await page.screenshot({ path: `../.harness/screenshots/${p.shot}.png`, fullPage: true });
      expectOnlyPublicCalls(calls);
    });
  }

  test('the landing page footer reaches every public page', async ({ page }) => {
    await page.goto('/');
    const footer = page.getByRole('navigation', { name: 'About this site' });
    for (const p of PAGES) {
      await footer.getByRole('link', { name: p.title }).click();
      await expect(page).toHaveURL(new RegExp(`${p.path}$`));
      await expect(page.getByRole('heading', { level: 1, name: p.title })).toBeVisible();
    }
  });

  test('the Disclaimer shows the same safety text as onboarding', async ({ page }) => {
    await page.goto('/disclaimer');
    const items = page.getByRole('region', { name: 'Safety notice' }).getByRole('listitem');
    await expect(items).toHaveCount(3);
    const points = await items.allTextContents();
    await page.goto('/start');
    await page.getByRole('button', { name: 'Start workout' }).click();
    await expect(page.getByRole('heading', { level: 2, name: 'Safety notice' })).toBeVisible();
    for (const point of points) await expect(page.getByText(point, { exact: true })).toBeVisible();
  });

  test('About links the author and Credits serves the full licence text', async ({ page, request }) => {
    await page.goto('/about');
    await expect(page.getByText(/personal, non-commercial project made by Ankur Zilpelwar/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'zilpelwar.com' })).toHaveAttribute(
      'href',
      'https://zilpelwar.com',
    );
    await page.goto('/credits');
    await expect(page.getByLabel('MediaPipe licence notice')).toContainText('Apache License, Version 2.0');
    const href = await page.getByRole('link', { name: 'the third-party licences file' }).getAttribute('href');
    const res = await request.get(href!);
    expect(res.status()).toBe(200);
    expect(res.headers()['content-type']).toMatch(/^text\/plain/);
    const text = await res.text();
    expect(text).toContain('@mediapipe/tasks-vision 1.3.0 (Apache-2.0)');
    expect(text).toContain('Apache License');
    expect(text).toContain('MediaPipe Tasks Privacy Notice'); // the package's NOTICE file
    expect(text).toContain('SIL Open Font License');
    expect(text).toContain('Line Awesome');
  });

  test('pass axe and overflow in both themes at every viewport', async ({ page }) => {
    test.setTimeout(180_000);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const vp of VIEWPORTS) {
        await page.setViewportSize(vp);
        for (const p of PAGES) {
          await page.goto(p.path);
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await expect(page.getByRole('heading', { level: 1, name: p.title })).toBeVisible();
          await expectNoOverflow(page);
          await expectNoSeriousAxeViolations(page);
        }
      }
    }
  });
});

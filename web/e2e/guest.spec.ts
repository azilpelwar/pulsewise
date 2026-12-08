// @covers Today, Onboarding, Workout, SessionSummary, Plan, History, Settings, Login, import, auth, sessions, safety, config, Landing
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { uniqueEmail, waitForSignInMail } from './helpers/auth';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

const GUEST_KEY = 'pulsewise.guest.v1';
const FIXTURE = '?landmarkSource=fixture&fixtureReps=3';

/** Axe on everything but the camera picture, which is a live mirror with nothing to caption. */
async function expectNoSeriousAxeViolations(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  const results = await new AxeBuilder({ page }).exclude('video').exclude('canvas').analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad, JSON.stringify(bad.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.html) })))).toEqual([]);
}

/** Every /api request the page makes, as "METHOD /path". */
function recordApiCalls(page: Page): string[] {
  const calls: string[] = [];
  page.on('request', (r) => {
    const url = new URL(r.url());
    if (url.pathname.startsWith('/api/')) calls.push(`${r.method()} ${url.pathname}`);
  });
  return calls;
}

/**
 * The click-driven camera flow: voice input off in the guest's settings (the voice-first flow has its own specs in
 * workout-flow.spec.ts). Written once, before the first load, in the guest data format.
 */
async function guestWithoutVoice(page: Page) {
  await page.addInitScript((key) => {
    if (localStorage.getItem(key)) return;
    localStorage.setItem(
      key,
      JSON.stringify({
        version: 1,
        safety: null,
        profile: null,
        settings: { voiceInput: { enabled: false } },
        sessions: [],
      }),
    );
  }, GUEST_KEY);
}

/** The safety notice and readiness check, all answers no (the guest's only gate, FR-2, CR-1.18). */
async function acceptSafety(page: Page) {
  await expect(page.getByRole('heading', { level: 2, name: 'Safety notice' })).toBeVisible();
  await page.getByLabel('I understand and accept').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Readiness check' })).toBeVisible();
  for (const g of await page.getByRole('group').all()) await g.getByRole('radio', { name: 'No' }).check();
  await page.getByRole('button', { name: 'Continue' }).click();
}

async function guestData(page: Page) {
  return page.evaluate(
    (key) => JSON.parse(localStorage.getItem(key) ?? 'null') as unknown,
    GUEST_KEY,
  ) as Promise<{
    safety: unknown;
    sessions: {
      id: string;
      blocks: { exerciseId: string; sets: number; targetSeconds?: number }[];
      sets: unknown[];
    }[];
  } | null>;
}

test.describe('guest mode', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  test('starts a chosen exercise from home without signing in', async ({ page }) => {
    await page.goto('/start');
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Pick an exercise' })).toBeVisible();
    // Defaults shown, then edited: the plank takes a hold time instead of reps.
    await expect(page.getByLabel('Sets')).toHaveValue('3');
    await expect(page.getByLabel('Reps per set')).toHaveValue('8');
    await page.getByRole('radio', { name: 'Forearm plank' }).check();
    await expect(page.getByLabel('Hold time in seconds')).toHaveValue('20');
    await page.getByLabel('Sets').fill('2');
    await page.getByLabel('Hold time in seconds').fill('30');
    await page.getByRole('button', { name: 'Start workout' }).click();

    // The safety notice once, then the workout for that exercise; no profile, plan or login step.
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByText('Step 1 of 2')).toBeVisible();
    await acceptSafety(page);
    await expect(page).toHaveURL(/\/workout\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { name: 'Get ready: Forearm plank' })).toBeVisible();
    const data = await guestData(page);
    expect(data?.safety).not.toBeNull();
    expect(data?.sessions.at(-1)?.blocks).toEqual([
      expect.objectContaining({ exerciseId: 'plank', sets: 2, targetSeconds: 30 }),
    ]);

    // A second start skips the notice (accepted once, kept in the browser).
    await page.goto('/start');
    await page.getByRole('radio', { name: 'Bodyweight squat' }).check();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await expect(page).toHaveURL(/\/workout\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { name: 'Get ready: Bodyweight squat' })).toBeVisible();
  });

  test('does a starter workout as a guest without any API call but config', async ({ page }) => {
    const calls = recordApiCalls(page);
    await guestWithoutVoice(page);
    await page.goto('/start');
    await page.getByRole('button', { name: 'Start workout' }).click();
    await acceptSafety(page);
    await expect(page).toHaveURL(/\/workout\/[0-9a-f-]{36}$/);
    // Injected landmarks for the starter squat.
    await page.goto(page.url() + FIXTURE);
    await expect(page.getByRole('heading', { name: 'Get ready: Bodyweight squat' })).toBeVisible();
    await page.getByRole('button', { name: 'Start camera' }).click();
    const start = page.getByRole('button', { name: 'Start set' });
    await expect(start).toBeEnabled();
    await start.click();
    const panel = page.getByRole('region', { name: 'Set', exact: true });
    await expect(panel.getByText('Reps', { exact: true })).toBeVisible({ timeout: 20_000 });
    await expect(panel.getByText('3', { exact: true })).toBeVisible({ timeout: 30_000 });
    await page.getByRole('button', { name: 'End set' }).click();

    const dialog = page.getByRole('dialog', { name: 'Set done' });
    await dialog.getByRole('radio', { name: /^6 / }).check();
    await dialog.getByRole('radio', { name: 'None', exact: true }).check();
    await dialog.getByRole('button', { name: 'Continue' }).click();
    // The shared rules recommendation, worked out in the browser.
    const next = dialog.getByRole('region', { name: 'Next set' });
    await expect(next).toContainText('from rules');
    await expect(next).toContainText('reps');
    await expectNoSeriousAxeViolations(page);

    // The set is in the browser, after a reload too.
    await page.reload();
    const data = await guestData(page);
    expect(data?.sessions.at(-1)?.sets).toHaveLength(1);

    // The session summary reads the browser too, with the shared rules' summary.
    const id = new URL(page.url()).pathname.split('/').pop()!;
    await page.goto(`/sessions/${id}`);
    await expect(page.getByRole('heading', { level: 1, name: 'Session summary' })).toBeVisible();
    await expect(page.getByRole('list', { name: 'Coach summary' })).toBeVisible();
    await expect(page.getByText('Built-in rules')).toBeVisible();
    await expectNoSeriousAxeViolations(page);

    // Only the config and the refresh probe went to the API.
    const other = calls.filter((c) => c !== 'GET /api/config' && c !== 'POST /api/auth/refresh');
    expect(other).toEqual([]);
    expect(calls).toContain('POST /api/auth/refresh');
  });

  test('moves guest workouts to the account on first sign-in', async ({ page }) => {
    // Six finished guest workouts in the browser's guest key (the format guestStore writes).
    const set = (n: number) => ({
      id: crypto.randomUUID(),
      createdAt: new Date(Date.now() - n * 60_000).toISOString(),
      recommendation: null,
      exerciseId: 'squat',
      setNumber: 1,
      targetReps: 8,
      repsDone: 8,
      repsLeft: null,
      repsRight: null,
      partialReps: 0,
      holdSeconds: 0,
      avgRepMs: 2000,
      topFormIssue: null,
      reps: Array.from({ length: 8 }, () => ({ durationMs: 2000, minAngle: 80, maxAngle: 170, rules: [] })),
      rpe: 6,
      pain: 'none',
    });
    const sessions = Array.from({ length: 6 }, (_, i) => ({
      id: crypto.randomUUID(),
      status: 'completed',
      blocks: [{ exerciseId: 'squat', sets: 3, targetReps: 8, restSeconds: 60 }],
      startedAt: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(),
      completedAt: new Date(Date.now() - (i + 1) * 3_600_000 + 600_000).toISOString(),
      summary: null,
      sets: [set(i)],
    }));
    const answers = Object.fromEntries(
      [
        'heartCondition',
        'chestPain',
        'dizziness',
        'boneJointProblem',
        'bloodPressureMedication',
        'otherReason',
        'pregnant',
      ].map((k) => [k, false]),
    );
    await page.goto('/');
    await page.evaluate(([key, value]) => localStorage.setItem(key, value), [
      GUEST_KEY,
      JSON.stringify({
        version: 1,
        safety: { answers, clearanceAcknowledged: false, acceptedAt: new Date().toISOString() },
        profile: null,
        settings: {},
        sessions,
      }),
    ] as const);

    const imports: { sessions: unknown[] }[] = [];
    page.on('request', (r) => {
      if (r.url().endsWith('/api/me/import') && r.method() === 'POST')
        imports.push(r.postDataJSON() as { sessions: unknown[] });
    });

    // First sign-in with a new email.
    const email = uniqueEmail('import');
    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.getByRole('button', { name: 'Email me a code' }).click();
    const mail = await waitForSignInMail(email);
    await page.getByLabel('6-digit code').fill(mail.code);
    await page.getByRole('button', { name: 'Sign in' }).click();
    // The imported safety acceptance counts: onboarding resumes at the profile.
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByRole('heading', { level: 2, name: 'Your profile' })).toBeVisible();

    // Batches of at most 5 sessions, and the guest key is cleared.
    expect(imports.map((b) => b.sessions.length)).toEqual([5, 1]);
    expect(await page.evaluate((key) => localStorage.getItem(key), GUEST_KEY)).toBeNull();

    // The workouts are in History.
    await page.goto('/history');
    await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
    await expect(page.getByRole('table')).toBeVisible();
    await expect(page.getByRole('table').getByRole('row')).toHaveCount(7);

    // A reload imports nothing again.
    const before = imports.length;
    await page.reload();
    await expect(page.getByRole('table')).toBeVisible();
    expect(imports.length).toBe(before);
  });

  test('passes axe and overflow', async ({ page }) => {
    test.setTimeout(180_000);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const vp of VIEWPORTS) {
        await page.setViewportSize(vp);
        // Guest Today (/start, CR-2.2), then each sign-in prompt, then Login.
        await page.goto('/start');
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.getByRole('heading', { name: 'Pick an exercise' })).toBeVisible();
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
        if (theme === 'light' && vp === VIEWPORTS[0]) {
          await page.screenshot({ path: '../.harness/screenshots/guest-today.png', fullPage: true });
        }
        for (const [path, title] of [
          ['/plan', 'Plan'],
          ['/history', 'History'],
          ['/settings', 'Settings'],
        ] as const) {
          await page.goto(path);
          await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible();
          await expect(page.getByRole('heading', { level: 2, name: 'Sign in with email' })).toBeVisible();
          await expect(page.getByRole('link', { name: 'Sign in with email' })).toHaveCount(1);
          await expectNoOverflow(page);
          await expectNoSeriousAxeViolations(page);
        }
        await page.goto('/login');
        await expect(page.getByLabel('Email')).toBeVisible();
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
      }
    }
  });
});

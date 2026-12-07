// @covers SessionSummary, sessions, coach, plans, profile, auth
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { SESSION_KEY, apiRegister, completeOnboarding } from './helpers/auth';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

interface Block {
  exerciseId: string;
  sets: number;
  targetReps?: number;
  targetSeconds?: number;
}

/** A new user with a plan and one completed session holding one logged set, all through the real API. */
async function seedCompletedSession(request: APIRequestContext) {
  const user = await apiRegister(request);
  await completeOnboarding(request, user.token);
  const headers = { authorization: `Bearer ${user.token}` };
  const planRes = await request.post('/api/coach/plan', { headers });
  expect(planRes.status()).toBe(201);
  const plan = (await planRes.json()) as { id: string; weeks: { sessions: { blocks: Block[] }[] }[] };
  const sessionRes = await request.post('/api/sessions', {
    headers,
    data: { planId: plan.id, week: 1, sessionIndex: 0 },
  });
  expect(sessionRes.status()).toBe(201);
  const { id } = (await sessionRes.json()) as { id: string };
  const block = plan.weeks[0]!.sessions[0]!.blocks[0]!;
  const hold = block.targetSeconds !== undefined;
  const setRes = await request.post(`/api/sessions/${id}/sets`, {
    headers,
    data: {
      exerciseId: block.exerciseId,
      setNumber: 1,
      ...(hold ? { targetSeconds: block.targetSeconds } : { targetReps: block.targetReps }),
      repsDone: hold ? 0 : 9,
      partialReps: hold ? 0 : 1,
      holdSeconds: hold ? block.targetSeconds : 0,
      avgRepMs: hold ? 0 : 2000,
      topFormIssue: null,
      reps: [],
      rpe: 6,
      pain: 'none',
    },
  });
  expect(setRes.status(), await setRes.text()).toBe(201);
  const done = await request.post(`/api/sessions/${id}/complete`, { headers });
  expect(done.status()).toBe(200);
  return { user, id };
}

async function openSignedIn(page: Page, token: string, path: string) {
  const now = Date.now();
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, value);
    },
    [SESSION_KEY, JSON.stringify({ token, signedInAt: now, refreshedAt: now })] as const,
  );
  await page.goto(path);
}

async function check(page: Page) {
  await expectNoOverflow(page);
  await expectNoSeriousAxeViolations(page);
}

test.describe('session summary screen', () => {
  test('shows a real session summary', async ({ page }) => {
    const { user, id } = await seedCompletedSession(page.request);
    await openSignedIn(page, user.token, `/sessions/${id}`);

    await expect(page.getByRole('heading', { level: 1, name: 'Session summary' })).toBeVisible();
    await expect(page.getByText('Total reps')).toBeVisible();
    await expect(page.getByText(/1 set · /)).toBeVisible();
    await expect(page.getByRole('table', { name: 'Exercises in this session' })).toBeVisible();

    // The summary was generated on open by the e2e API's rules provider: 3-5 bullets, source shown.
    const bullets = page.getByRole('list', { name: 'Coach summary' }).getByRole('listitem');
    await expect(bullets.first()).toBeVisible();
    expect(await bullets.count()).toBeGreaterThanOrEqual(3);
    expect(await bullets.count()).toBeLessThanOrEqual(5);
    await expect(page.getByText('Built-in rules', { exact: true })).toBeVisible();
    await page.screenshot({ path: '../.harness/screenshots/session-summary.png', fullPage: true });

    // A reload shows the same stored summary (a completed session's summary is final).
    const text = await bullets.first().innerText();
    await page.reload();
    await expect(bullets.first()).toHaveText(text);

    // Delete: confirm, back to History, and the session is gone on the server.
    await page.getByRole('button', { name: 'Delete session' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete this session?' });
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await expect(page).toHaveURL(/\/history$/);
    await expect(page.getByText('Session deleted')).toBeVisible();
    const res = await page.request.get(`/api/sessions/${id}`, {
      headers: { authorization: `Bearer ${user.token}` },
    });
    expect(res.status()).toBe(404);
  });

  test('shows a not-found view for an unknown session', async ({ page }) => {
    const user = await apiRegister(page.request);
    await completeOnboarding(page.request, user.token);
    await openSignedIn(page, user.token, '/sessions/00000000-0000-4000-8000-000000000000');
    await expect(page.getByRole('heading', { name: 'Session not found' })).toBeVisible();
    await check(page);
  });

  test('passes axe and overflow', async ({ browser, baseURL }) => {
    test.setTimeout(300_000);
    for (const theme of ['light', 'dark'] as const) {
      for (const vp of VIEWPORTS) {
        // A fresh context per round: its own user and session.
        const context = await browser.newContext({
          baseURL,
          colorScheme: theme,
          viewport: vp,
          reducedMotion: 'reduce',
        });
        const page = await context.newPage();
        try {
          const { user, id } = await seedCompletedSession(page.request);
          // Loading / pending state: hold the summary request, check the page, then let it through.
          let release!: () => void;
          const gate = new Promise<void>((r) => (release = r));
          await page.route('**/api/coach/summary', async (route) => {
            await gate;
            await route.continue();
          });
          await openSignedIn(page, user.token, `/sessions/${id}`);
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await expect(page.getByRole('status', { name: 'Writing your summary' })).toBeVisible();
          // reducedMotion stops the skeleton shimmer, so axe can scan this state too.
          await check(page);
          release();
          await expect(page.getByRole('list', { name: 'Coach summary' })).toBeVisible();
          await check(page);
          await page.getByRole('button', { name: 'Delete session' }).click();
          await expect(page.getByRole('dialog', { name: 'Delete this session?' })).toBeVisible();
          await check(page);
        } finally {
          await context.close();
        }
      }
    }
  });
});

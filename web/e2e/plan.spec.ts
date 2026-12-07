// @covers Plan, plans, coach, auth
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { SESSION_KEY, apiRegister, completeOnboarding } from './helpers/auth';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

/** A new onboarded user, optionally with a plan made through the real API; the page starts signed in. */
async function start(page: Page, withPlan = true) {
  const user = await apiRegister(page.request);
  await completeOnboarding(page.request, user.token);
  let planId: string | null = null;
  if (withPlan) planId = (await createPlan(page.request, user.token)).id;
  const now = Date.now();
  await page.addInitScript(([key, value]) => sessionStorage.setItem(key, value), [
    SESSION_KEY,
    JSON.stringify({ token: user.token, signedInAt: now, refreshedAt: now }),
  ] as const);
  return { token: user.token, planId };
}

async function createPlan(request: APIRequestContext, token: string) {
  const res = await request.post('/api/coach/plan', { headers: { authorization: `Bearer ${token}` } });
  if (!res.ok()) throw new Error(`plan failed: ${res.status()} ${await res.text()}`);
  return (await res.json()) as { id: string };
}

async function activePlanId(request: APIRequestContext, token: string) {
  const res = await request.get('/api/plans/active', { headers: { authorization: `Bearer ${token}` } });
  expect(res.status()).toBe(200);
  return ((await res.json()) as { id: string }).id;
}

async function check(page: Page) {
  await expectNoOverflow(page);
  await expectNoSeriousAxeViolations(page);
}

test.describe('plan screen', () => {
  test('regenerates the plan after confirming', async ({ page }) => {
    const { token, planId } = await start(page);
    await page.goto('/plan');
    await expect(page.getByRole('heading', { level: 1, name: 'Plan' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: /Week 1/ })).toBeVisible();
    await expect(page.getByText('Template', { exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { level: 3, name: /Session 1.*Today/ })).toBeVisible();
    await expect(page.getByRole('table').first()).toBeVisible();
    await page.getByRole('button', { name: 'Week 3' }).click();
    await expect(page.getByRole('heading', { level: 2, name: /Week 3/ })).toBeVisible();
    await page.screenshot({ path: '../.harness/screenshots/plan.png', fullPage: true });

    // Cancel changes nothing.
    await page.getByRole('button', { name: 'Regenerate plan' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('replaces your current plan');
    await check(page);
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(dialog).toBeHidden();
    expect(await activePlanId(page.request, token)).toBe(planId);

    // Confirm: a new active plan, and the screen opens on its current week again.
    await page.getByRole('button', { name: 'Regenerate plan' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Replace plan' }).click();
    await expect(page.getByRole('dialog')).toBeHidden();
    await expect(page.getByRole('button', { name: /Week 1.*current/i })).toHaveAttribute(
      'aria-pressed',
      'true',
    );
    await expect(page.getByText('New plan created')).toBeVisible();
    expect(await activePlanId(page.request, token)).not.toBe(planId);
  });

  test('shows the empty state and an API error', async ({ page }) => {
    await start(page, false);
    await page.goto('/plan');
    await expect(page.getByRole('heading', { name: 'No plan yet' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Go to Today' })).toHaveAttribute('href', '/');

    await page.route('**/api/plans/active', (route) =>
      route.fulfill({
        status: 500,
        contentType: 'application/json',
        body: JSON.stringify({ error: { code: 'INTERNAL', message: 'Plan service is down', details: [] } }),
      }),
    );
    await page.reload();
    await expect(page.getByRole('alert')).toContainText('Plan service is down');
    await check(page);
  });

  test('passes axe and overflow', async ({ browser, baseURL }) => {
    test.setTimeout(240_000);
    for (const theme of ['light', 'dark'] as const) {
      for (const vp of VIEWPORTS) {
        // A fresh context per round: a new user with a plan, then one without, then one whose plan request fails.
        const context = await browser.newContext({ baseURL, colorScheme: theme, viewport: vp });
        const page = await context.newPage();
        try {
          await start(page);
          await page.goto('/plan');
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await expect(page.getByRole('heading', { level: 2, name: /Week 1/ })).toBeVisible();
          await check(page);
          await page.getByRole('button', { name: 'Regenerate plan' }).click();
          await expect(page.getByRole('dialog')).toBeVisible();
          await check(page);
        } finally {
          await context.close();
        }

        const emptyContext = await browser.newContext({ baseURL, colorScheme: theme, viewport: vp });
        const emptyPage = await emptyContext.newPage();
        try {
          await start(emptyPage, false);
          await emptyPage.goto('/plan');
          await expect(emptyPage.locator('html')).toHaveAttribute('data-theme', theme);
          await expect(emptyPage.getByRole('heading', { name: 'No plan yet' })).toBeVisible();
          await check(emptyPage);
        } finally {
          await emptyContext.close();
        }

        const errorContext = await browser.newContext({ baseURL, colorScheme: theme, viewport: vp });
        const errorPage = await errorContext.newPage();
        try {
          await start(errorPage);
          await errorPage.route('**/api/plans/active', (route) =>
            route.fulfill({
              status: 500,
              contentType: 'application/json',
              body: JSON.stringify({
                error: { code: 'INTERNAL', message: 'Plan service is down', details: [] },
              }),
            }),
          );
          await errorPage.goto('/plan');
          await expect(errorPage.locator('html')).toHaveAttribute('data-theme', theme);
          await expect(errorPage.getByRole('alert')).toContainText('Plan service is down');
          await check(errorPage);
        } finally {
          await errorContext.close();
        }
      }
    }
  });
});

// @covers Today, plans, sessions, coach, profile, auth
import { expect, test, type Page } from '@playwright/test';
import { SESSION_KEY, apiRegister, signIn } from './helpers/auth';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

test.describe('today screen', () => {
  test('starts a workout', async ({ page }) => {
    await signIn(page);
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'No plan yet' })).toBeVisible();

    await page.getByRole('button', { name: 'Create my plan' }).click();
    await expect(page.getByText('Week 1 · Session 1')).toBeVisible();
    // The e2e API runs the rules provider: the plan is the template.
    await expect(page.getByText('Template', { exact: true })).toBeVisible();
    await expect(page.getByText(/built-in template/i)).toBeVisible();
    const exercises = page.getByRole('list', { name: 'Exercises' }).getByRole('listitem');
    expect(await exercises.count()).toBeGreaterThan(0);
    await page.screenshot({ path: '../.harness/screenshots/today.png', fullPage: true });

    // A reload shows the same plan (it is stored), then Start workout opens the workout route.
    await page.reload();
    await expect(page.getByText('Week 1 · Session 1')).toBeVisible();
    await page.getByRole('button', { name: 'Start workout' }).click();
    await expect(page).toHaveURL(/\/workout\/[0-9a-f-]{36}$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Workout' })).toBeAttached();

    // The session really exists on the server.
    const id = new URL(page.url()).pathname.split('/').pop()!;
    const token = await page.evaluate(
      (k) => JSON.parse(sessionStorage.getItem(k) ?? '{}').token as string,
      SESSION_KEY,
    );
    const res = await page.request.get(`/api/sessions/${id}`, {
      headers: { authorization: `Bearer ${token}` },
    });
    expect(res.status()).toBe(200);
    expect(await res.json()).toMatchObject({ id, week: 1, sessionIndex: 0, status: 'in_progress' });
  });

  test('links to onboarding when safety is not accepted', async ({ page }) => {
    const user = await apiRegister(page.request);
    // A saved profile but no safety acceptance cannot happen through onboarding; the plan call needs only the profile.
    const put = await page.request.put('/api/me/profile', {
      headers: { authorization: `Bearer ${user.token}` },
      data: {
        displayName: 'E2E',
        experience: 'beginner',
        goal: 'general_fitness',
        daysPerWeek: 3,
        sessionMinutes: 30,
      },
    });
    expect(put.ok()).toBe(true);
    const now = Date.now();
    await page.addInitScript(([key, value]) => sessionStorage.setItem(key, value), [
      SESSION_KEY,
      JSON.stringify({ token: user.token, signedInAt: now, refreshedAt: now }),
    ] as const);
    await page.goto('/');
    await page.getByRole('button', { name: 'Create my plan' }).click();
    await expect(page.getByText('Week 1 · Session 1')).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start workout' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Finish setup' })).toHaveAttribute('href', '/onboarding');
  });

  test('shows the API error when the plan request fails', async ({ page }) => {
    await signIn(page);
    await page.route('**/api/coach/plan', (route) =>
      route.fulfill({
        status: 429,
        contentType: 'application/json',
        body: JSON.stringify({
          error: {
            code: 'RATE_LIMITED',
            message: 'Too many requests',
            details: [{ retryAfterSeconds: 600 }],
          },
        }),
      }),
    );
    await page.goto('/');
    await page.getByRole('button', { name: 'Create my plan' }).click();
    await expect(page.getByRole('alert')).toContainText('Try again in 10 minutes');
    await expect(page.getByRole('button', { name: 'Create my plan' })).toBeEnabled();
    await check(page);
  });

  test('passes axe and overflow', async ({ browser, baseURL }) => {
    test.setTimeout(240_000);
    for (const theme of ['light', 'dark'] as const) {
      for (const vp of VIEWPORTS) {
        // A fresh context per round: a new user, so every round sees the empty state and then a plan.
        const context = await browser.newContext({ baseURL, colorScheme: theme, viewport: vp });
        const page = await context.newPage();
        try {
          await signIn(page);
          await page.goto('/');
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await expect(page.getByRole('heading', { name: 'No plan yet' })).toBeVisible();
          await check(page);
          await page.getByRole('button', { name: 'Create my plan' }).click();
          await expect(page.getByRole('button', { name: 'Start workout' })).toBeVisible();
          await check(page);
        } finally {
          await context.close();
        }
      }
    }
  });
});

async function check(page: Page) {
  await expectNoOverflow(page);
  await expectNoSeriousAxeViolations(page);
}

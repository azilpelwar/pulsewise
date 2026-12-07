// @covers History, SessionSummary, sessions, plans, profile, auth
import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import { SESSION_KEY, apiRegister, completeOnboarding } from './helpers/auth';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

/** A new user with a plan and `count` sessions (started, not completed) created through the real API. */
async function seedSessions(request: APIRequestContext, count: number) {
  const user = await apiRegister(request);
  await completeOnboarding(request, user.token);
  const headers = { authorization: `Bearer ${user.token}` };
  if (count === 0) return { user, ids: [] as string[] };
  const planRes = await request.post('/api/coach/plan', { headers });
  expect(planRes.status()).toBe(201);
  const plan = (await planRes.json()) as { id: string };
  const ids: string[] = [];
  for (let i = 0; i < count; i++) {
    const res = await request.post('/api/sessions', {
      headers,
      data: { planId: plan.id, week: 1, sessionIndex: 0 },
    });
    expect(res.status(), await res.text()).toBe(201);
    ids.push(((await res.json()) as { id: string }).id);
  }
  return { user, ids };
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

test.describe('history screen', () => {
  test('paginates and opens sessions', async ({ page }) => {
    const { user, ids } = await seedSessions(page.request, 25);
    await openSignedIn(page, user.token, '/history');

    await expect(page.getByRole('heading', { level: 1, name: 'History' })).toBeVisible();
    const table = page.getByRole('table', { name: 'Past sessions' });
    await expect(table).toBeVisible();
    await expect(table.getByRole('row')).toHaveCount(21); // header + 20
    await expect(page.getByText('1–20 of 25')).toBeVisible();
    await page.screenshot({ path: '../.harness/screenshots/history.png', fullPage: true });

    await page.getByRole('button', { name: 'Next' }).click();
    await expect(page.getByText('21–25 of 25')).toBeVisible();
    await expect(table.getByRole('row')).toHaveCount(6); // header + 5
    await expect(page.getByRole('button', { name: 'Next' })).toBeDisabled();
    await page.getByRole('button', { name: 'Previous' }).click();
    await expect(page.getByText('1–20 of 25')).toBeVisible();

    // The newest session is first and its date opens the summary.
    await table.getByRole('row').nth(1).getByRole('link').click();
    await expect(page).toHaveURL(new RegExp(`/sessions/(${ids.join('|')})$`));
    await expect(page.getByRole('heading', { level: 1, name: 'Session summary' })).toBeVisible();
  });

  test('deletes a session after confirming', async ({ page }) => {
    const { user, ids } = await seedSessions(page.request, 2);
    await openSignedIn(page, user.token, '/history');
    const table = page.getByRole('table', { name: 'Past sessions' });
    await expect(table.getByRole('row')).toHaveCount(3);

    await table
      .getByRole('row')
      .nth(1)
      .getByRole('button', { name: /^Delete session/ })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Delete this session?' });
    await dialog.getByRole('button', { name: 'Cancel' }).click();
    await expect(table.getByRole('row')).toHaveCount(3);

    await table
      .getByRole('row')
      .nth(1)
      .getByRole('button', { name: /^Delete session/ })
      .click();
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await expect(page.getByText('Session deleted')).toBeVisible();
    await expect(table.getByRole('row')).toHaveCount(2);

    const gone = await Promise.all(
      ids.map((id) =>
        page.request.get(`/api/sessions/${id}`, { headers: { authorization: `Bearer ${user.token}` } }),
      ),
    );
    expect(gone.map((r) => r.status()).sort()).toEqual([200, 404]);
  });

  test('shows the API error when delete fails', async ({ page }) => {
    const { user, ids } = await seedSessions(page.request, 2);
    await openSignedIn(page, user.token, '/history');
    const table = page.getByRole('table', { name: 'Past sessions' });
    await expect(table.getByRole('row')).toHaveCount(3);
    // Newest first: the last created session is row 1. Remove it behind the UI's back.
    const newest = ids[ids.length - 1]!;
    const del = await page.request.delete(`/api/sessions/${newest}`, {
      headers: { authorization: `Bearer ${user.token}` },
    });
    expect(del.status()).toBe(204);

    await table
      .getByRole('row')
      .nth(1)
      .getByRole('button', { name: /^Delete session/ })
      .click();
    const dialog = page.getByRole('dialog', { name: 'Delete this session?' });
    await dialog.getByRole('button', { name: 'Delete' }).click();
    await expect(dialog.getByRole('alert')).toContainText(/not found/i);
    await expect(dialog).toBeVisible();
    await expect(page.getByText('Session deleted')).toHaveCount(0);
  });

  test('shows the empty state for a new user', async ({ page }) => {
    const { user } = await seedSessions(page.request, 0);
    await openSignedIn(page, user.token, '/history');
    await expect(page.getByRole('heading', { name: 'No workouts yet' })).toBeVisible();
    await page.getByRole('link', { name: 'Go to Today' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
  });

  test('passes axe and overflow', async ({ browser, baseURL, request }) => {
    test.setTimeout(300_000);
    // One user with two pages, seeded once (21 POSTs) and reused in every context.
    const { user: seeded } = await seedSessions(request, 21);
    for (const theme of ['light', 'dark'] as const) {
      for (const vp of VIEWPORTS) {
        const context = await browser.newContext({ baseURL, colorScheme: theme, viewport: vp });
        const page = await context.newPage();
        try {
          await openSignedIn(page, seeded.token, '/history');
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await expect(page.getByRole('table', { name: 'Past sessions' })).toBeVisible();
          await check(page);
          await page.getByRole('button', { name: 'Next' }).click();
          await expect(page.getByText('21–21 of 21')).toBeVisible();
          await check(page);
          await page.getByRole('button', { name: 'Previous' }).click();
          await expect(page.getByText('1–20 of 21')).toBeVisible();
          await page
            .getByRole('row')
            .nth(1)
            .getByRole('button', { name: /^Delete session/ })
            .click();
          await expect(page.getByRole('dialog', { name: 'Delete this session?' })).toBeVisible();
          await check(page);
          await page.getByRole('button', { name: 'Cancel' }).click();

          // Empty state for a user without sessions.
          const empty = await seedSessions(page.request, 0);
          await page.addInitScript(([key, value]) => sessionStorage.setItem(key, value), [
            SESSION_KEY,
            JSON.stringify({ token: empty.user.token, signedInAt: Date.now(), refreshedAt: Date.now() }),
          ] as const);
          await page.goto('/history');
          await expect(page.getByRole('heading', { name: 'No workouts yet' })).toBeVisible();
          await check(page);
        } finally {
          await context.close();
        }
      }
    }
  });
});

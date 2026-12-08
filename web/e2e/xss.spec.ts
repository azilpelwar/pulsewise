// @covers Settings, profile
import { createUser } from './helpers/auth';
import { expect, test } from '@playwright/test';

// ui.md Security: user content is rendered as text. A display name holding markup must never run.
test('shows a display name with markup as text and runs nothing', async ({ page }) => {
  const payload = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  // With page.request the browser is signed in too (refresh cookie).
  const user = await createUser(page.request);
  const put = await page.request.put('/api/me/profile', {
    headers: { authorization: `Bearer ${user.token}` },
    data: {
      displayName: payload.slice(0, 50),
      experience: 'beginner',
      goal: 'general_fitness',
      daysPerWeek: 3,
      sessionMinutes: 30,
    },
  });
  expect(put.ok(), await put.text()).toBe(true);

  const dialogs: string[] = [];
  page.on('dialog', async (d) => {
    dialogs.push(d.message());
    await d.dismiss();
  });
  await page.goto('/settings');
  await expect(page.getByLabel('Display name')).toHaveValue(payload.slice(0, 50));
  expect(await page.locator('img[src="x"]').count()).toBe(0);
  expect(dialogs).toEqual([]);
});

// @covers Settings, profile
import { SESSION_KEY, apiRegister, completeOnboarding } from './helpers/auth';
import { expect, test } from '@playwright/test';

// ui.md Security: user content is rendered as text. A display name holding markup must never run.
test('shows a display name with markup as text and runs nothing', async ({ page }) => {
  const payload = '<script>alert(1)</script><img src=x onerror=alert(2)>';
  const user = await apiRegister(page.request);
  await completeOnboarding(page.request, user.token);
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
  const now = Date.now();
  await page.addInitScript(([key, value]) => sessionStorage.setItem(key, value), [
    SESSION_KEY,
    JSON.stringify({ token: user.token, signedInAt: now, refreshedAt: now }),
  ] as const);
  await page.goto('/settings');
  await expect(page.getByLabel('Display name')).toHaveValue(payload.slice(0, 50));
  expect(await page.locator('img[src="x"]').count()).toBe(0);
  expect(dialogs).toEqual([]);
});

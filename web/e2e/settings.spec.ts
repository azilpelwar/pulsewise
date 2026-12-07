// @covers Settings, profile, coach, exercises, auth
import { expect, test } from '@playwright/test';
import { SESSION_KEY, apiRegister, completeOnboarding, signIn } from './helpers/auth';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

test.describe('settings screen', () => {
  test('saves profile and settings', async ({ page }) => {
    await signIn(page);
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.getByLabel('Display name')).toHaveValue('E2E');
    await expect(page.getByText('Built-in rules')).toBeVisible();
    await page.getByLabel('Display name').fill('Ana');
    await page.getByLabel('Push-up variant').selectOption('knees');
    await page.getByRole('button', { name: 'Save' }).click();
    await expect(page.getByText('Settings saved')).toBeVisible();
    await page.reload();
    await expect(page.getByLabel('Display name')).toHaveValue('Ana');
    await expect(page.getByLabel('Push-up variant')).toHaveValue('knees');
    await expect(page.getByRole('table', { name: /thresholds/i })).toBeVisible();
    await page.screenshot({ path: '../.harness/screenshots/settings.png', fullPage: true });
  });

  test('deletes the account', async ({ page, request }) => {
    const user = await apiRegister(page.request);
    await completeOnboarding(page.request, user.token);
    const now = Date.now();
    await page.addInitScript(
      ([key, value]) => {
        if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, value);
      },
      [SESSION_KEY, JSON.stringify({ token: user.token, signedInAt: now, refreshedAt: now })] as const,
    );
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Delete account' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete account' });
    await dialog.getByLabel('Password').fill('WrongPassw0rd!');
    await dialog.getByRole('button', { name: 'Delete my account' }).click();
    await expect(dialog.getByText('Password is incorrect')).toBeVisible();
    expect(await page.evaluate((k) => sessionStorage.getItem(k), SESSION_KEY)).not.toBeNull();
    await dialog.getByLabel('Password').fill(user.password);
    await dialog.getByRole('button', { name: 'Delete my account' }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(await page.evaluate((k) => sessionStorage.getItem(k), SESSION_KEY)).toBeNull();

    // The account is really gone: the old token and the old password are refused.
    const profile = await request.get('/api/me/profile', {
      headers: { authorization: `Bearer ${user.token}` },
    });
    expect(profile.status()).toBe(401);
    const login = await request.post('/api/auth/login', {
      data: { email: user.email, password: user.password },
    });
    expect(login.status()).toBe(401);
  });

  test('passes axe and overflow', async ({ page }) => {
    test.setTimeout(120_000);
    await signIn(page);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const vp of VIEWPORTS) {
        await page.setViewportSize(vp);
        await page.goto('/settings');
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expect(page.getByRole('table', { name: /thresholds/i })).toBeVisible();
        await expect(page.getByText('Built-in rules')).toBeVisible();
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
        await page.getByLabel('Display name').fill('');
        await page.getByRole('button', { name: 'Save' }).click();
        await expect(page.getByText('Enter your name')).toBeVisible();
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
        await page.getByRole('button', { name: 'Delete account' }).click();
        await expect(page.getByRole('dialog', { name: 'Delete account' })).toBeVisible();
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
      }
    }
  });
});

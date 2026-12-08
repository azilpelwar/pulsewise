// @covers Settings, profile, coach, exercises, auth, account, Landing
import { expect, test } from '@playwright/test';
import { signIn, waitForSignInMail } from './helpers/auth';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

/** The newest Mailpit message id for this address, so the dialog's email is told apart from the sign-in one. */
async function latestId(email: string): Promise<string | null> {
  const base = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025').replace(/\/+$/, '');
  const res = await fetch(`${base}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}&limit=1`);
  return ((await res.json()) as { messages: { ID: string }[] }).messages[0]?.ID ?? null;
}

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

  test('deletes the account with an emailed code', async ({ page, request }) => {
    const user = await signIn(page);
    await page.goto('/settings');
    await page.getByRole('button', { name: 'Delete account' }).click();
    const dialog = page.getByRole('dialog', { name: 'Delete account' });
    await expect(dialog.getByText(user.email)).toBeVisible();

    // Ask for a code: it goes to the account's address.
    const previous = await latestId(user.email);
    await dialog.getByRole('button', { name: 'Email me a code' }).click();
    const mail = await waitForSignInMail(user.email, previous);
    await expect(dialog.getByLabel('6-digit code')).toBeFocused();

    // A wrong code: the API's message, still signed in.
    await dialog.getByLabel('6-digit code').fill(mail.code === '000000' ? '111111' : '000000');
    await dialog.getByRole('button', { name: 'Delete my account' }).click();
    await expect(dialog.getByText(/code is not valid/i)).toBeVisible();
    await expect(dialog).toBeVisible();

    await dialog.getByLabel('6-digit code').fill(mail.code);
    await dialog.getByRole('button', { name: 'Delete my account' }).click();
    // Back to guest mode: the public landing page at / (CR-2.2).
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Pulsewise' })).toBeVisible();
    await page.reload();
    await expect(page.getByRole('heading', { level: 1, name: 'Pulsewise' })).toBeVisible();

    // The account is really gone: the old access token is refused.
    const profile = await request.get('/api/me/profile', {
      headers: { authorization: `Bearer ${user.token}` },
    });
    expect(profile.status()).toBe(401);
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

  test('offers sign-in to a guest', async ({ page }) => {
    await page.goto('/settings');
    await expect(page.getByRole('heading', { level: 1, name: 'Settings' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Sign in with email' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Delete account' })).toHaveCount(0);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const vp of VIEWPORTS) {
        await page.setViewportSize(vp);
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
      }
    }
    await page.getByRole('link', { name: 'Sign in with email' }).click();
    await expect(page).toHaveURL(/\/login$/);
  });
});

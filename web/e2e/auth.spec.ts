// @covers Login, LoginLink, Register, auth, config, profile, safety, import, Landing
import { expect, test, type Page } from '@playwright/test';
import { createUser, requestSignInMail, uniqueEmail, waitForSignInMail } from './helpers/auth';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

/** Every storage entry of the page, to prove no token is kept there (CR-1.4). */
async function storedValues(page: Page): Promise<string> {
  return page.evaluate(() =>
    [localStorage, sessionStorage]
      .flatMap((s) => Array.from({ length: s.length }, (_, i) => `${s.key(i)}=${s.getItem(s.key(i)!)}`))
      .join('\n'),
  );
}

async function enterEmail(page: Page, email: string) {
  await page.goto('/login');
  await page.getByLabel('Email').fill(email);
  await page.getByRole('button', { name: 'Email me a code' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Check your email' })).toBeVisible();
}

test.describe('auth screens', () => {
  test('signs in with the emailed code', async ({ page, request }) => {
    // A new email: the account is created and onboarding comes next.
    const email = uniqueEmail('code');
    await enterEmail(page, email);
    const mail = await waitForSignInMail(email);
    await expect(page.getByLabel('6-digit code')).toBeFocused();

    // A wrong code: "That code is not right", still on the code step.
    const wrong = mail.code === '000000' ? '111111' : '000000';
    await page.getByLabel('6-digit code').fill(wrong);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByText(/That code is not right/)).toBeVisible();
    await expectNoSeriousAxeViolations(page);

    await page.getByLabel('6-digit code').fill(mail.code);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/onboarding$/);

    // An account whose onboarding is complete goes to Today.
    const done = await createUser(request);
    await page.context().clearCookies();
    await enterEmail(page, done.email);
    const mail2 = await waitForSignInMail(done.email);
    await page.getByLabel('6-digit code').fill(mail2.code);
    await page.getByLabel('6-digit code').press('Enter');
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('button', { name: 'Sign out' }).filter({ visible: true })).toBeVisible();
  });

  test('signs in with the emailed link', async ({ page, request }) => {
    const user = await createUser(request);
    const mail = await requestSignInMail(request, user.email);
    expect(mail.link).toContain('/login/link#token=');
    await page.goto(mail.link.replace(/^https?:\/\/[^/]+/, ''));
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    // The token is gone from the address bar and from history.
    expect(page.url()).not.toContain('token');
    expect(await page.evaluate(() => window.location.hash)).toBe('');
    await expect(page.getByRole('button', { name: 'Sign out' }).filter({ visible: true })).toBeVisible();

    // The same link a second time is refused with a way back to sign in.
    await page.context().clearCookies();
    await page.goto(mail.link.replace(/^https?:\/\/[^/]+/, ''));
    await expect(page.getByText(/expired or was already used/)).toBeVisible();
    await expect(page.getByRole('link', { name: 'Sign in with email' })).toBeVisible();
  });

  test('stays signed in across a reload without a stored token', async ({ page, context, request }) => {
    const user = await createUser(request);
    await enterEmail(page, user.email);
    const mail = await waitForSignInMail(user.email);
    await page.getByLabel('6-digit code').fill(mail.code);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('button', { name: 'Sign out' }).filter({ visible: true })).toBeVisible();

    // Nothing that looks like a token is in localStorage or sessionStorage.
    const stored = await storedValues(page);
    expect(stored).not.toMatch(/eyJ[\w-]+\.[\w-]+/);
    expect(stored).not.toMatch(/token/i);

    // A reload and a second tab are signed in from the refresh cookie.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Sign out' }).filter({ visible: true })).toBeVisible();
    const tab = await context.newPage();
    await tab.goto('/settings');
    await expect(tab.getByLabel('Display name')).toHaveValue('E2E');
    expect(await storedValues(tab)).not.toMatch(/eyJ[\w-]+\.[\w-]+/);
    await tab.close();
  });

  test('signs out and returns to guest mode', async ({ page, request }) => {
    const user = await createUser(request);
    await enterEmail(page, user.email);
    const mail = await waitForSignInMail(user.email);
    await page.getByLabel('6-digit code').fill(mail.code);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/$/);

    const logout = page.waitForResponse((r) => r.url().endsWith('/api/auth/logout'));
    await page.getByRole('button', { name: 'Sign out' }).filter({ visible: true }).click();
    expect((await logout).status()).toBe(204);
    await page.reload();
    // Signed out at /: the public landing page (CR-2.2).
    await expect(page.getByRole('heading', { level: 1, name: 'Pulsewise' })).toBeVisible();
    // The shell's Sign in (the landing page has its own in the page header too).
    await expect(
      page.getByRole('banner').getByRole('link', { name: 'Sign in', exact: true }).filter({ visible: true }),
    ).toBeVisible();
  });

  test('redirects /register to the email sign-in', async ({ page }) => {
    await page.goto('/register');
    await expect(page).toHaveURL(/\/login$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Sign in' })).toBeVisible();
    await expect(page.getByLabel('Password')).toHaveCount(0);
  });

  test('passes axe and overflow', async ({ page }) => {
    test.setTimeout(120_000);
    const email = uniqueEmail('axe');
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const vp of VIEWPORTS) {
        await page.setViewportSize(vp);
        await page.goto('/login');
        await expect(page.getByLabel('Email')).toBeVisible();
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
        if (theme === 'light' && vp === VIEWPORTS[2]) {
          await page.screenshot({ path: '../.harness/screenshots/auth.png', fullPage: true });
        }
        // Field error showing.
        await page.getByRole('button', { name: 'Email me a code' }).click();
        await expect(page.getByText('Enter your email')).toBeVisible();
        await expect(page.getByLabel('Email')).toBeFocused();
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
      }
    }
    // The code step.
    await enterEmail(page, email);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const vp of VIEWPORTS) {
        await page.setViewportSize(vp);
        await expect(page.getByLabel('6-digit code')).toBeVisible();
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
      }
    }
  });

  test('shows a not-found view to guests', async ({ page }) => {
    await page.goto('/nope');
    await expect(page).toHaveURL(/\/nope$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      await expectNoOverflow(page);
    }
    await expectNoSeriousAxeViolations(page);
    await page.getByRole('link', { name: 'Sign in', exact: true }).filter({ visible: true }).click();
    await expect(page).toHaveURL(/\/login$/);
  });
});

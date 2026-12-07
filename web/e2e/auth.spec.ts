// @covers Login, Register, auth, config, profile, safety
import { expect, test } from '@playwright/test';
import { PASSWORD, SESSION_KEY, apiRegister, completeOnboarding, uniqueEmail } from './helpers/auth';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

test.describe('auth screens', () => {
  test('registers and signs in', async ({ page }) => {
    const email = uniqueEmail('reg');

    // Register by keyboard: label, tab, label, tab, Enter.
    await page.goto('/register');
    await expect(page.getByRole('heading', { level: 1, name: 'Create account' })).toBeVisible();
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByLabel('Password').press('Enter');
    await expect(page).toHaveURL(/\/onboarding$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Onboarding' })).toBeVisible();
    const stored = await page.evaluate((k) => sessionStorage.getItem(k), SESSION_KEY);
    expect(stored).toBeTruthy();
    const token = (JSON.parse(stored!) as { token: string }).token;

    // A reload keeps the session.
    await page.reload();
    await expect(page).toHaveURL(/\/onboarding$/);

    // Sign out and in again before onboarding is complete: back to /onboarding.
    await page.evaluate((k) => sessionStorage.removeItem(k), SESSION_KEY);
    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/onboarding$/);

    // Complete onboarding (API), sign out and in: now Today.
    await completeOnboarding(page.request, token);
    await page.evaluate((k) => sessionStorage.removeItem(k), SESSION_KEY);
    await page.goto('/login');
    await page.getByLabel('Email').fill(email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();

    // Log out goes to /login and drops the token.
    await page.getByRole('button', { name: 'Log out' }).filter({ visible: true }).click();
    await expect(page).toHaveURL(/\/login$/);
    expect(await page.evaluate((k) => sessionStorage.getItem(k), SESSION_KEY)).toBeNull();
  });

  test('sends signed-out visitors to Sign in and returns them after login', async ({ page, request }) => {
    const user = await apiRegister(request);
    await completeOnboarding(request, user.token);
    await page.goto('/history');
    await expect(page).toHaveURL(/\/login$/);
    await page.getByLabel('Email').fill(user.email);
    await page.getByLabel('Password').fill(user.password);
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/history$/);
  });

  test('shows a wrong-password error', async ({ page, request }) => {
    const user = await apiRegister(request);
    await page.goto('/login');
    await page.getByLabel('Email').fill(user.email);
    await page.getByLabel('Password').fill('WrongPassw0rd!');
    await page.getByRole('button', { name: 'Sign in' }).click();
    await expect(page.getByRole('alert')).toHaveText(/Email or password is incorrect/);
    await expect(page).toHaveURL(/\/login$/);
    await expectNoSeriousAxeViolations(page);
    await page.screenshot({ path: '../.harness/screenshots/auth-error.png', fullPage: true });
  });

  test('shows client and server field errors, and an existing email', async ({ page, request }) => {
    const user = await apiRegister(request);
    await page.goto('/register');
    await page.getByLabel('Email').fill('nope');
    await page.getByLabel('Password').fill('short');
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByText('Enter a valid email address')).toBeVisible();
    await expect(page.getByText('Password must be at least 8 characters')).toBeVisible();
    await page.getByLabel('Email').fill(user.email);
    await page.getByLabel('Password').fill(PASSWORD);
    await page.getByRole('button', { name: 'Create account' }).click();
    await expect(page.getByRole('alert')).toHaveText(/An account with this email already exists/);
  });

  test('passes axe and overflow', async ({ page }) => {
    test.setTimeout(90_000);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const route of ['/login', '/register']) {
        for (const vp of VIEWPORTS) {
          await page.setViewportSize(vp);
          await page.goto(route);
          await expect(page.getByLabel('Email')).toBeVisible();
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await expectNoOverflow(page);
          await expectNoSeriousAxeViolations(page);
          if (theme === 'light' && route === '/login' && vp === VIEWPORTS[2]) {
            await page.screenshot({ path: '../.harness/screenshots/auth.png', fullPage: true });
          }
        }
      }
    }
  });

  test('passes axe and overflow with field errors showing', async ({ page }) => {
    test.setTimeout(90_000);
    for (const theme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: theme });
      for (const [route, submit] of [
        ['/login', 'Sign in'],
        ['/register', 'Create account'],
      ] as const) {
        for (const vp of VIEWPORTS) {
          await page.setViewportSize(vp);
          await page.goto(route);
          await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
          await page.getByRole('button', { name: submit }).click();
          await expect(page.getByText('Enter your email')).toBeVisible();
          await expect(page.getByLabel('Email')).toBeFocused();
          await expectNoOverflow(page);
          await expectNoSeriousAxeViolations(page);
        }
      }
    }
  });

  test('shows a not-found view to signed-out visitors', async ({ page }) => {
    await page.goto('/nope');
    await expect(page).toHaveURL(/\/nope$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
    for (const vp of VIEWPORTS) {
      await page.setViewportSize(vp);
      await expectNoOverflow(page);
    }
    await expectNoSeriousAxeViolations(page);
    await page.getByRole('link', { name: 'Sign in' }).click();
    await expect(page).toHaveURL(/\/login$/);
  });
});

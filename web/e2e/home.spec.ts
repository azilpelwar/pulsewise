// @covers health, Home
import { expect, test } from '@playwright/test';
import { signIn } from './helpers/auth';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

test.describe('Home', () => {
  test.beforeEach(async ({ page }) => {
    await signIn(page);
  });

  test('loads the shell and shows ok from /api/healthz, with no serious axe violations', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();
    await expect(page.getByText('API:')).toBeVisible();
    await expect(page.getByText('ok', { exact: true })).toBeVisible();

    await expectNoSeriousAxeViolations(page);

    await page.screenshot({ path: '../.harness/screenshots/home.png', fullPage: true });
  });

  for (const vp of VIEWPORTS) {
    test(`has no horizontal overflow at ${vp.width}x${vp.height}`, async ({ page }) => {
      await page.setViewportSize(vp);
      await page.goto('/');
      await expect(page.getByText('ok', { exact: true })).toBeVisible();
      await expectNoOverflow(page);
    });
  }

  test('serves the theme script as an external file', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('html')).toHaveAttribute('data-theme', /^(light|dark)$/);
    await expect(page.locator('head script[src="/theme-init.js"]')).toHaveCount(1);
  });

  test('unknown route shows the not-found view', async ({ page }) => {
    await page.goto('/does-not-exist');
    await expect(page.getByRole('heading', { level: 1, name: 'Page not found' })).toBeVisible();
  });
});

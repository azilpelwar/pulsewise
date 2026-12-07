// @covers Home, theme
import { signIn } from './helpers/auth';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { expect, test } from '@playwright/test';

const html = (page: import('@playwright/test').Page) => page.locator('html');
const toggle = (page: import('@playwright/test').Page) =>
  page.getByRole('button', { name: /switch to (dark|light) theme/i }).filter({ visible: true });

test.describe('theme follows the system', () => {
  test('dark system loads dark', async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: 'dark' });
    const page = await ctx.newPage();
    await signIn(page);
    await page.goto('/');
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
    await ctx.close();
  });

  for (const scheme of ['light', 'no-preference'] as const) {
    test(`${scheme} system loads light`, async ({ browser }) => {
      const ctx = await browser.newContext({ colorScheme: scheme });
      const page = await ctx.newPage();
      await signIn(page);
      await page.goto('/');
      await expect(html(page)).toHaveAttribute('data-theme', 'light');
      await ctx.close();
    });
  }

  test('switching the system scheme while open re-themes the page', async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: 'light' });
    const page = await ctx.newPage();
    await signIn(page);
    await page.goto('/');
    await expect(html(page)).toHaveAttribute('data-theme', 'light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await expect(html(page)).toHaveAttribute('data-theme', 'light');
    await ctx.close();
  });
});

test.describe('theme toggle', () => {
  test('toggles, survives a reload, and returns to following the system', async ({ browser }) => {
    const ctx = await browser.newContext({ colorScheme: 'light' });
    const page = await ctx.newPage();
    await signIn(page);
    await page.goto('/');
    await toggle(page).click();
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
    await page.reload();
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');

    await toggle(page).click(); // back to the system's theme: stored choice cleared
    await expect(html(page)).toHaveAttribute('data-theme', 'light');
    expect(await page.evaluate(() => localStorage.getItem('theme'))).toBeNull();
    await page.emulateMedia({ colorScheme: 'dark' });
    await expect(html(page)).toHaveAttribute('data-theme', 'dark');
    await ctx.close();
  });

  for (const scheme of ['light', 'dark'] as const) {
    test(`axe passes in the ${scheme} theme`, async ({ browser }) => {
      const ctx = await browser.newContext({ colorScheme: scheme });
      const page = await ctx.newPage();
      await signIn(page);
      await page.goto('/');
      // Wait for Today to finish loading so axe scans the settled page.
      await expect(page.getByRole('heading', { name: 'No plan yet' })).toBeVisible();
      await expectNoSeriousAxeViolations(page);
      await ctx.close();
    });
  }
});

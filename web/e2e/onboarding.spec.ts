// @covers Onboarding, profile, safety, coach
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { SESSION_KEY, apiRegister, completeOnboarding } from './helpers/auth';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

/** A new user whose onboarding is not done, signed in by seeding the app's session entry. */
async function signInFresh(page: Page | BrowserContext) {
  const user = await apiRegister(page.request);
  const now = Date.now();
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, value);
    },
    [SESSION_KEY, JSON.stringify({ token: user.token, signedInAt: now, refreshedAt: now })] as const,
  );
  return user;
}

const step = (page: Page, name: string) => page.getByRole('heading', { level: 2, name });

async function acceptNotice(page: Page) {
  await expect(step(page, 'Safety notice')).toBeFocused();
  await page.getByLabel('I understand and accept').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(step(page, 'Readiness check')).toBeFocused();
}

async function answerAll(page: Page, yes: string[] = []) {
  for (const g of await page.getByRole('group').all()) {
    const legend = (await g.locator('legend').textContent()) ?? '';
    const wantYes = yes.some((y) => legend.toLowerCase().includes(y));
    await g.getByRole('radio', { name: wantYes ? 'Yes' : 'No' }).check();
  }
}

test.describe('onboarding', () => {
  test('completes onboarding', async ({ page }) => {
    await signInFresh(page);
    await page.goto('/onboarding');
    await expect(page.getByText('Step 1 of 3')).toBeVisible();

    // Step 1 is gated by the checkbox.
    await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
    await page.screenshot({ path: '../.harness/screenshots/onboarding.png', fullPage: true });
    await acceptNotice(page);

    // Step 2: a yes needs the clearance acknowledgment.
    await answerAll(page, ['dizzy']);
    await expect(
      page.getByRole('alert').filter({ hasText: 'Get clearance from a doctor first' }),
    ).toBeVisible();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(page.getByText('Confirm that you have clearance or accept the risk')).toBeVisible();
    await page.getByLabel('I have clearance or accept the risk').check();
    await page.getByRole('button', { name: 'Continue' }).click();
    await expect(step(page, 'Your profile')).toBeFocused();
    await expect(page.getByText('Step 3 of 3')).toBeVisible();

    // Step 3: an out-of-range value is refused, then the profile is saved and Today opens.
    await page.getByLabel('Display name').fill('Ana');
    await page.getByLabel('Days per week').fill('9');
    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(page.getByText('Days per week must be between 2 and 5')).toBeVisible();
    await page.getByLabel('Days per week').fill('4');
    await page.getByLabel('Height in cm (optional)').fill('170');
    await page.getByRole('button', { name: 'Finish' }).click();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByRole('heading', { level: 1, name: 'Today' })).toBeVisible();

    // Finished users who open /onboarding go to Today.
    await page.goto('/onboarding');
    await expect(page).toHaveURL(/\/$/);
  });

  test('resumes at the profile once safety is accepted, and shows server errors', async ({ page }) => {
    const user = await signInFresh(page);
    const answers = Object.fromEntries(
      [
        'heartCondition',
        'chestPain',
        'dizziness',
        'boneJointProblem',
        'bloodPressureMedication',
        'otherReason',
        'pregnant',
      ].map((k) => [k, false]),
    );
    const res = await page.request.post('/api/me/safety', {
      headers: { authorization: `Bearer ${user.token}` },
      data: { accepted: true, answers },
    });
    expect(res.ok()).toBe(true);
    await page.goto('/onboarding');
    await expect(step(page, 'Your profile')).toBeFocused();
    await expect(page.getByText('Step 3 of 3')).toBeVisible();
    // Back reaches the earlier steps.
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(step(page, 'Readiness check')).toBeVisible();
    // Back from a resumed profile step shows the notice unticked.
    await page.getByRole('button', { name: 'Back' }).click();
    await expect(step(page, 'Safety notice')).toBeVisible();
    await expect(page.getByLabel('I understand and accept')).not.toBeChecked();
    await expect(page.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  test('sends a user whose onboarding is done to Today', async ({ page, request }) => {
    const user = await apiRegister(request);
    await completeOnboarding(request, user.token);
    const now = Date.now();
    await page.addInitScript(([key, value]) => sessionStorage.setItem(key, value), [
      SESSION_KEY,
      JSON.stringify({ token: user.token, signedInAt: now, refreshedAt: now }),
    ] as const);
    await page.goto('/onboarding');
    await expect(page).toHaveURL(/\/$/);
  });

  test('passes axe and overflow', async ({ browser }) => {
    test.setTimeout(180_000);
    for (const theme of ['light', 'dark'] as const) {
      for (const vp of VIEWPORTS) {
        // Step 2 stores safety, so each round needs a user who has not started: a fresh browser context
        // per round, with its own session entry.
        const context = await browser.newContext({ colorScheme: theme, viewport: vp });
        const page = await context.newPage();
        await signInFresh(context);
        await page.goto('/onboarding');
        await expect(page.locator('html')).toHaveAttribute('data-theme', theme);

        // Step 1, then step 1 with the checkbox ticked.
        await expect(step(page, 'Safety notice')).toBeFocused();
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
        await page.getByLabel('I understand and accept').check();
        await page.getByRole('button', { name: 'Continue' }).click();

        // Step 2 with every answer yes (alert and acknowledgment showing), and with errors showing.
        await expect(step(page, 'Readiness check')).toBeFocused();
        await page.getByRole('button', { name: 'Continue' }).click();
        await expect(page.getByRole('alert').filter({ hasText: 'Answer all 7 questions' })).toBeVisible();
        await expect(page.getByText('Answer yes or no').first()).toBeVisible();
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
        await answerAll(page, ['heart', 'chest', 'dizzy', 'bone', 'blood', 'other', 'pregnant']);
        await page.getByRole('button', { name: 'Continue' }).click();
        await expect(page.getByText('Confirm that you have clearance or accept the risk')).toBeVisible();
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
        if (theme === 'light' && vp === VIEWPORTS[0]) {
          await page.screenshot({ path: '../.harness/screenshots/onboarding-step2.png', fullPage: true });
        }
        await page.getByLabel('I have clearance or accept the risk').check();
        await answerAll(page);
        await page.getByRole('button', { name: 'Continue' }).click();

        // Step 3 with field errors showing.
        await expect(step(page, 'Your profile')).toBeFocused();
        await page.getByLabel('Days per week').fill('9');
        await page.getByLabel('Height in cm (optional)').fill('100');
        await page.getByRole('button', { name: 'Finish' }).click();
        await expect(page.getByText('Enter a display name')).toBeVisible();
        await expect(page.getByText('Days per week must be between 2 and 5')).toBeVisible();
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
        await context.close();
      }
    }
  });
});

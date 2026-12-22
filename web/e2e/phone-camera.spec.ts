// @covers PhoneCamera, Workout, camera-link, vision-core
import { expect, test, type BrowserContext, type Page } from '@playwright/test';
import { expectNoSeriousAxeViolations } from './helpers/axe';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

const ORIGIN = `http://localhost:${Number(process.env.E2E_WEB_PORT ?? 5174)}`;
const PHONE_SCREEN = { width: 375, height: 812 };

/** A guest (no account) in a fresh squat workout, camera on. `person` is what this computer's camera sees. */
async function guestWorkout(page: Page, person: string) {
  // Before the camera opens: a later grant replaces the permissions there are, which would end the stream.
  await page.context().grantPermissions(['camera', 'clipboard-read', 'clipboard-write'], { origin: ORIGIN });
  await page.setViewportSize({ width: 1280, height: 720 });
  await page.addInitScript(() => {
    if (localStorage.getItem('pulsewise.guest.v1')) return;
    const settings = { voiceInput: { enabled: false } };
    localStorage.setItem(
      'pulsewise.guest.v1',
      JSON.stringify({ version: 1, safety: null, profile: null, settings, sessions: [] }),
    );
  });
  await page.goto('/start');
  await page.getByRole('button', { name: 'Start workout' }).click();
  await page.getByLabel('I understand and accept').check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page.getByRole('heading', { level: 2, name: 'Readiness check' })).toBeVisible();
  for (const g of await page.getByRole('group').all()) await g.getByRole('radio', { name: 'No' }).check();
  await page.getByRole('button', { name: 'Continue' }).click();
  await expect(page).toHaveURL(/\/workout\/[0-9a-f-]{36}$/);
  await page.goto(`${page.url()}?landmarkSource=fixture&${person}`);
  await page.getByRole('button', { name: 'Start camera' }).click();
  await expect(page.getByRole('button', { name: 'Start set' })).toBeEnabled();
}

/** Opens the QR dialog and returns the address the code holds. */
async function phoneAddress(page: Page): Promise<string> {
  await page.getByRole('button', { name: /phone camera/ }).click();
  await expect(page.getByRole('img', { name: /QR code/ })).toBeVisible();
  await page.getByRole('button', { name: 'Copy link' }).click();
  await expect(page.getByText('Link copied.')).toBeVisible();
  return page.evaluate(() => navigator.clipboard.readText());
}

/** A phone (its own browser context) that opened the address and started its camera. */
async function phone(context: BrowserContext, address: string, person: string): Promise<Page> {
  const page = await context.newPage();
  await page.setViewportSize(PHONE_SCREEN);
  const url = new URL(address);
  await page.goto(`${url.pathname}?landmarkSource=fixture&${person}${url.hash}`);
  await page.getByRole('button', { name: 'Start camera' }).click();
  return page;
}

test.describe('phones as extra cameras (CR-4)', () => {
  test('a phone at the side counts while the computer in front checks the knees', async ({
    page,
    browser,
  }) => {
    test.setTimeout(90_000);
    await guestWorkout(page, 'fixtureView=front&fixtureReps=3');
    const address = await phoneAddress(page);
    expect(address).toMatch(new RegExp(`^${ORIGIN}/camera#[\\w-]{43}$`));
    await expectNoOverflow(page);
    await expectNoSeriousAxeViolations(page);
    await page.screenshot({ path: '../.harness/screenshots/phone-camera-code.png' });

    const context = await browser.newContext({ baseURL: ORIGIN });
    const mobile = await phone(context, address, 'fixtureReps=3');
    await expect(mobile.getByText('Connected as phone 1')).toBeVisible({ timeout: 15_000 });
    await expect(mobile.getByText(/Side view/)).toBeVisible();
    for (const viewport of [...VIEWPORTS, { width: 812, height: 375 }]) {
      await mobile.setViewportSize(viewport);
      await expectNoOverflow(mobile);
    }
    await mobile.setViewportSize(PHONE_SCREEN);
    await expectNoSeriousAxeViolations(mobile);
    await mobile.screenshot({ path: '../.harness/screenshots/phone-camera.png' });

    const phones = page.getByRole('list', { name: 'Connected phones' });
    await expect(phones).toContainText('Side view');
    await page.getByRole('button', { name: 'Done' }).click();
    await page.getByRole('button', { name: 'Start set' }).click();
    const panel = page.getByRole('region', { name: 'Set', exact: true });
    await expect(panel.getByText('Reps', { exact: true })).toBeVisible({ timeout: 25_000 });
    await expect(mobile.getByText('Set running')).toBeVisible();
    await expect(phones).toContainText('Side view, counting');
    // Knees cave in on the computer's front view; the count comes from the phone.
    await expect(page.getByText('Push your knees out').first()).toBeAttached({ timeout: 20_000 });
    await page.screenshot({ path: '../.harness/screenshots/phone-camera-workout.png' });
    await expect(panel.getByText('3', { exact: true })).toBeVisible({ timeout: 30_000 });
    for (const viewport of VIEWPORTS.slice(1)) {
      await page.setViewportSize(viewport);
      await expectNoOverflow(page);
    }
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.getByRole('button', { name: 'End set' }).click();
    await expect(page.getByRole('dialog', { name: 'Set done' })).toBeVisible();
    await context.close();
  });

  test('takes two phones and no third; a removed phone turns its camera off', async ({ page, browser }) => {
    test.setTimeout(90_000);
    await guestWorkout(page, 'fixtureReps=1');
    const address = await phoneAddress(page);
    const contexts = await Promise.all([1, 2, 3].map(() => browser.newContext({ baseURL: ORIGIN })));
    const one = await phone(contexts[0]!, address, 'fixtureReps=1');
    await expect(one.getByText('Connected as phone 1')).toBeVisible({ timeout: 15_000 });
    const two = await phone(contexts[1]!, address, 'fixtureView=front');
    await expect(two.getByText('Connected as phone 2')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('dialog')).toContainText('2 phones are connected');
    const three = await phone(contexts[2]!, address, 'fixtureReps=1');
    await expect(three.getByRole('alert')).toContainText('already has 2 phones');
    await expectNoOverflow(three);

    await page.getByRole('button', { name: 'Remove phone 1' }).click();
    await expect(one.getByRole('heading', { name: 'This phone was removed' })).toBeVisible();
    await three.getByRole('button', { name: 'Start camera' }).click();
    await expect(three.getByText('Connected as phone 1')).toBeVisible({ timeout: 15_000 });

    // A reload of either end keeps the connection.
    await two.reload();
    await two.getByRole('button', { name: 'Start camera' }).click();
    await expect(two.getByText('Connected as phone 2')).toBeVisible({ timeout: 15_000 });
    await page.reload();
    await expect(page.getByRole('list', { name: 'Connected phones' })).toContainText('Front view');
    await Promise.all(contexts.map((c) => c.close()));
  });

  test('without a code or with an old one, the phone page says what to do', async ({ page }) => {
    await page.setViewportSize(PHONE_SCREEN);
    await page.goto('/camera');
    await expect(page.getByRole('heading', { name: 'Scan the code on your computer' })).toBeVisible();
    await expectNoSeriousAxeViolations(page);
    await expectNoOverflow(page);
    await page.goto(`/camera?old#${'x'.repeat(43)}`);
    await page.getByRole('button', { name: 'Start camera' }).click();
    await expect(page.getByRole('alert')).toContainText('no longer valid');
    await expectNoSeriousAxeViolations(page);
  });
});

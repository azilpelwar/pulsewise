// @covers Workout, vision-core, sessions, exercises, plans, coach, profile, auth
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page, type Request } from '@playwright/test';
import { SESSION_KEY, apiRegister, completeOnboarding } from './helpers/auth';
import { expectNoOverflow } from './helpers/layout';

interface Block {
  exerciseId: string;
  sets: number;
  targetReps?: number;
  targetSeconds?: number;
}

/** A signed-in user with an in-progress session, created through the real API. */
async function seedSession(request: APIRequestContext) {
  const user = await apiRegister(request);
  await completeOnboarding(request, user.token);
  const headers = { authorization: `Bearer ${user.token}` };
  const planRes = await request.post('/api/coach/plan', { headers });
  expect(planRes.ok()).toBe(true);
  const plan = (await planRes.json()) as { id: string; progress: { todaySessionIndex: number | null } };
  const sessionRes = await request.post('/api/sessions', {
    headers,
    data: { planId: plan.id, week: 1, sessionIndex: plan.progress.todaySessionIndex ?? 0 },
  });
  expect(sessionRes.ok()).toBe(true);
  const session = (await sessionRes.json()) as { id: string; blocks: Block[] };
  const exercisesRes = await request.get('/api/exercises', { headers });
  const { items } = (await exercisesRes.json()) as { items: { id: string; name: string }[] };
  const first = session.blocks[0]!;
  const firstName = items.find((e) => e.id === first.exerciseId)?.name ?? first.exerciseId;
  // The landmark fixture performs squats only, so the flow tests need a plan that starts with one.
  expect(first.exerciseId, 'the injected landmarks are a squat').toBe('squat');
  return {
    token: user.token,
    sessionId: session.id,
    blocks: session.blocks,
    headers,
    firstName,
    firstSets: first.sets,
  };
}

async function signInWith(page: Page, token: string) {
  const now = Date.now();
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, value);
    },
    [SESSION_KEY, JSON.stringify({ token, signedInAt: now, refreshedAt: now })] as const,
  );
}

/** Axe on everything but the camera picture, which is a live mirror with nothing to caption. */
async function expectNoSeriousAxeViolations(page: Page) {
  await page.waitForFunction(() => document.getAnimations().every((a) => a.playState !== 'running'));
  const results = await new AxeBuilder({ page }).exclude('video').exclude('canvas').analyze();
  const bad = results.violations.filter((v) => v.impact === 'serious' || v.impact === 'critical');
  expect(bad, JSON.stringify(bad.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.html) })))).toEqual([]);
}

const FIXTURE = (reps: number) => `?landmarkSource=fixture&fixtureReps=${reps}`;

/**
 * Intro -> camera -> Start set -> setup check -> calibration -> counting, with the injected landmark person doing
 * `reps` squats. Returns once the screen shows that many reps.
 */
async function countReps(page: Page, reps: number, firstName: string) {
  await expect(page.getByRole('heading', { name: `Get ready: ${firstName}` })).toBeVisible();
  await page.getByRole('button', { name: 'Start camera' }).click();
  const start = page.getByRole('button', { name: 'Start set' });
  await expect(start).toBeEnabled();
  await start.click();
  // The setup check passes, then calibration, then counting starts (FR-12, FR-14).
  await expect(page.getByRole('list', { name: 'Setup check' })).toBeVisible();
  await expect(page.getByText('Stand still for two seconds')).toBeVisible({ timeout: 15_000 });
  const panel = page.getByRole('region', { name: 'Set', exact: true });
  await expect(panel.getByText('Reps', { exact: true })).toBeVisible({ timeout: 15_000 });
  await expect(panel.getByText(String(reps), { exact: true })).toBeVisible({ timeout: 30_000 });
}

async function answerFeedback(page: Page, rpe: number, pain: string) {
  const dialog = page.getByRole('dialog', { name: 'Set done' });
  await expect(dialog).toBeVisible();
  await dialog.getByRole('radio', { name: new RegExp(`^${rpe} `) }).check();
  await dialog.getByRole('radio', { name: pain, exact: true }).check();
  return dialog;
}

test.describe('workout set flow', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
  });

  test('runs a full set with injected landmarks', async ({ page, request }) => {
    const { token, sessionId, headers, firstName, firstSets } = await seedSession(request);
    await signInWith(page, token);
    await page.goto(`/workout/${sessionId}${FIXTURE(3)}`);
    await expectNoOverflow(page);
    await countReps(page, 3, firstName);
    await expectNoOverflow(page);
    await page.screenshot({ path: '../.harness/screenshots/workout-flow-counting.png' });

    await page.getByRole('button', { name: 'End set' }).click();
    const dialog = await answerFeedback(page, 6, 'None');
    await expect(dialog).toContainText('Partial reps');
    await expectNoSeriousAxeViolations(page);

    const saved = page.waitForResponse(
      (r) => r.url().includes(`/api/sessions/${sessionId}/sets`) && r.request().method() === 'POST',
    );
    const recommended = page.waitForResponse((r) => r.url().includes('/api/coach/next-set'));
    await dialog.getByRole('button', { name: 'Continue' }).click();

    const savedRes = await saved;
    expect(savedRes.status()).toBe(201);
    const body = savedRes.request().postDataJSON() as Record<string, unknown>;
    expect(body).toMatchObject({ exerciseId: 'squat', setNumber: 1, repsDone: 3, rpe: 6, pain: 'none' });
    expect((body.reps as unknown[]).length).toBe(3);
    expect((await recommended).status()).toBe(200);

    // The rules recommendation (COACH_PROVIDERS=rules) is shown with its source.
    const next = dialog.getByRole('region', { name: 'Next set' });
    await expect(next).toContainText('from rules');
    await expect(next).toContainText('reps');
    await expectNoOverflow(page);
    await page.screenshot({ path: '../.harness/screenshots/workout-flow.png' });
    await page.setViewportSize({ width: 1440, height: 900 });
    await expectNoOverflow(page);

    const stored = await request.get(`/api/sessions/${sessionId}`, { headers });
    const detail = (await stored.json()) as { sets: { repsDone: number; setNumber: number }[] };
    expect(detail.sets).toHaveLength(1);
    expect(detail.sets[0]).toMatchObject({ repsDone: 3, setNumber: 1 });

    // Rest, then the next set of the same exercise (no intro again).
    await dialog.getByRole('button', { name: 'Start rest' }).click();
    await expect(page.getByRole('timer')).toBeVisible();
    await page.getByRole('button', { name: 'Skip rest' }).click();
    if (firstSets >= 2) await expect(page.getByText(`Set 2 of ${firstSets}`)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start set' })).toBeEnabled();
    await expect(page.getByRole('heading', { name: /Get ready/ })).toHaveCount(0);
  });

  test('Set feedback dialog passes axe and fits the screen in the dark theme (AC-18)', async ({
    page,
    request,
  }) => {
    const { token, sessionId, firstName } = await seedSession(request);
    await signInWith(page, token);
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(`/workout/${sessionId}${FIXTURE(3)}`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await countReps(page, 3, firstName);
    await page.getByRole('button', { name: 'End set' }).click();
    const dialog = await answerFeedback(page, 6, 'None');
    await expect(dialog).toContainText('Partial reps');
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expectNoSeriousAxeViolations(page);
    await expectNoOverflow(page);
  });

  test('sends no media and no large bodies', async ({ page, request }) => {
    const { token, sessionId, firstName } = await seedSession(request);
    await signInWith(page, token);
    const requests: Request[] = [];
    page.on('request', (r) => requests.push(r));
    await page.goto(`/workout/${sessionId}${FIXTURE(2)}`);
    await countReps(page, 2, firstName);
    await page.getByRole('button', { name: 'End set' }).click();
    const dialog = await answerFeedback(page, 5, 'None');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(dialog.getByRole('region', { name: 'Next set' })).toBeVisible();

    const writes = requests.filter((r) => ['POST', 'PUT', 'PATCH'].includes(r.method()));
    expect(writes.some((r) => r.url().includes(`/api/sessions/${sessionId}/sets`))).toBe(true);
    for (const r of requests) {
      const data = r.postDataBuffer();
      const size = data?.length ?? 0;
      expect(size, `${r.method()} ${r.url()} body is ${size} bytes`).toBeLessThanOrEqual(50 * 1024);
      const type = (await r.allHeaders())['content-type'] ?? '';
      expect(type, `${r.url()} content-type`).not.toMatch(/^(image|video|audio)\/|multipart|octet-stream/);
      if (data) {
        const text = data.toString('utf8');
        expect(text, `${r.url()} body`).not.toMatch(/data:(image|video|audio)|;base64,|blob:/i);
      }
      expect(r.url(), 'no media is uploaded to another origin').toMatch(/^(http:\/\/localhost|data:|blob:)/);
    }
  });

  test('stops the exercise after a pain answer and moves on', async ({ page, request }) => {
    const { token, sessionId, blocks, firstName } = await seedSession(request);
    await signInWith(page, token);
    await page.goto(`/workout/${sessionId}${FIXTURE(2)}`);
    await countReps(page, 2, firstName);
    await page.getByRole('button', { name: 'End set' }).click();
    const dialog = await answerFeedback(page, 7, 'Pain');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    const next = dialog.getByRole('region', { name: 'Next set' });
    await expect(next).toContainText('This exercise is stopped for today.');
    await expect(next).not.toContainText(/Rest \d+ s/);

    const more = blocks.length > 1;
    await dialog.getByRole('button', { name: more ? 'Start rest' : 'Finish workout' }).click();
    if (more) {
      await page.getByRole('button', { name: 'Skip rest' }).click();
      // The other sets of the stopped exercise are skipped: the next exercise's intro comes next (FR-39).
      await expect(page.getByRole('heading', { name: /Get ready:/ })).not.toContainText(firstName);
    } else {
      await expect(page.getByText('All sets done')).toBeVisible();
    }
  });

  test('lets the user end the set with a command button and keeps the pain answer', async ({
    page,
    request,
  }) => {
    const { token, sessionId, firstName } = await seedSession(request);
    await signInWith(page, token);
    await page.goto(`/workout/${sessionId}${FIXTURE(3)}`);
    await countReps(page, 1, firstName);
    await page.getByRole('button', { name: 'Pain' }).click();
    const dialog = page.getByRole('dialog', { name: 'Set done' });
    await expect(dialog.getByRole('radio', { name: 'Pain', exact: true })).toBeChecked();
    // Nothing is sent until the user confirms with Continue.
    await expect(dialog.getByRole('button', { name: 'Continue' })).toBeDisabled();
  });

  test('keeps a set when the save fails, shows the unsaved banner and stores it once the connection is back', async ({
    page,
    request,
  }) => {
    const { token, sessionId, headers, firstName } = await seedSession(request);
    await signInWith(page, token);
    let offline = true;
    await page.route('**/api/sessions/*/sets', (route) => (offline ? route.abort() : route.continue()));
    await page.goto(`/workout/${sessionId}${FIXTURE(2)}`);
    await countReps(page, 2, firstName);
    await page.getByRole('button', { name: 'End set' }).click();
    const dialog = await answerFeedback(page, 6, 'None');
    await dialog.getByRole('button', { name: 'Continue' }).click();
    await expect(dialog.getByRole('alert')).toContainText('kept on this device');
    await dialog.getByRole('button', { name: 'Continue without saving now' }).click();

    const banner = page.getByText(/1 set waiting to be saved/);
    await expect(banner).toBeVisible();
    await expectNoOverflow(page);
    const none = await request.get(`/api/sessions/${sessionId}`, { headers });
    expect(((await none.json()) as { sets: unknown[] }).sets).toHaveLength(0);

    offline = false;
    await page.getByRole('button', { name: 'Retry now' }).click();
    await expect(banner).toHaveCount(0);
    await expect
      .poll(async () => {
        const res = await request.get(`/api/sessions/${sessionId}`, { headers });
        return ((await res.json()) as { sets: { setNumber: number; repsDone: number }[] }).sets;
      })
      .toMatchObject([{ setNumber: 1, repsDone: 2 }]);
  });
});

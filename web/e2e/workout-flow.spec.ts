// @covers Workout, vision-core, sessions, exercises, plans, coach, profile, auth
import AxeBuilder from '@axe-core/playwright';
import { expect, test, type APIRequestContext, type Page, type Request } from '@playwright/test';
import { createUser, signInAs } from './helpers/auth';
import { expectSpoken, hear, installFakeSpeech, setVoiceInput, spoken } from './helpers/fakeSpeech';
import { VIEWPORTS, expectNoOverflow } from './helpers/layout';

interface Block {
  exerciseId: string;
  sets: number;
  targetReps?: number;
  targetSeconds?: number;
}

/**
 * A signed-in user with an in-progress session, created through the real API. `voice: false` (the default here) turns
 * voice input off for the click-flow tests; the voice-first tests keep the new default (on).
 */
async function seedSession(request: APIRequestContext, { voice = false } = {}) {
  const user = await createUser(request);
  if (!voice) await setVoiceInput(request, user.token, false);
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
    email: user.email,
    token: user.token,
    sessionId: session.id,
    blocks: session.blocks,
    headers,
    firstName,
    firstSets: first.sets,
  };
}

/** Signs the browser in as `email` through the email flow (the refresh cookie lands in its jar). */
async function signInWith(page: Page, email: string) {
  await signInAs(page, email);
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
    const { email, sessionId, headers, firstName, firstSets } = await seedSession(request);
    await signInWith(page, email);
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
    const { email, sessionId, firstName } = await seedSession(request);
    await signInWith(page, email);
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

  test('stops the exercise after a pain answer and moves on', async ({ page, request }) => {
    const { email, sessionId, blocks, firstName } = await seedSession(request);
    await signInWith(page, email);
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
    const { email, sessionId, firstName } = await seedSession(request);
    await signInWith(page, email);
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
    const { email, sessionId, headers, firstName } = await seedSession(request);
    await signInWith(page, email);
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

/** One tap on Start workout, then the voice-first set runs by itself: checklist, 3-2-1, `reps` squats, auto-end. */
async function voiceSet(page: Page, reps: number) {
  await page.getByRole('button', { name: 'Start workout' }).click();
  const panel = page.getByRole('region', { name: 'Set', exact: true });
  await expect(panel.getByText(String(reps), { exact: true })).toBeVisible({ timeout: 45_000 });
  // 3 s without movement after the last rep ends the set: the coach asks.
  const coach = page.getByRole('region', { name: 'Coach question' });
  await expect(coach.getByRole('status')).toContainText(`You did ${reps} reps. How hard was that`, {
    timeout: 15_000,
  });
  return coach;
}

const isSetPost = (sessionId: string) => (r: { url(): string; request(): Request }) =>
  r.url().includes(`/api/sessions/${sessionId}/sets`) && r.request().method() === 'POST';

test.describe('voice-first workout', () => {
  test.beforeEach(async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 720 });
    await installFakeSpeech(page);
  });

  test('starts the set by itself after one tap', async ({ page, request }) => {
    const { email, sessionId } = await seedSession(request, { voice: true });
    await signInWith(page, email);
    await page.goto(`/workout/${sessionId}${FIXTURE(3)}`);
    // Voice input is on for a new profile, with the vendor note before the first start.
    await expect(page.getByRole('switch', { name: 'Voice input' })).toHaveAttribute('aria-checked', 'true');
    await expect(page.getByRole('note', { name: 'Voice input' })).toContainText('browser vendor');
    await page.getByRole('button', { name: 'Start workout' }).click();

    // The checklist is spoken, then 3-2-1 (calibration inside), then counting, with no further touch.
    await expectSpoken(page, /Get into position\.$/);
    const panel = page.getByRole('region', { name: 'Set', exact: true });
    await expect(panel.getByText('3', { exact: true })).toBeVisible({ timeout: 45_000 });
    const said = await spoken(page);
    const at = (t: string) => said.indexOf(t);
    expect(at('3')).toBeGreaterThan(-1);
    expect(at('3')).toBeLessThan(at('2'));
    expect(at('2')).toBeLessThan(at('1'));
    expect(at('1')).toBeLessThan(at('Go'));
    await expect(page.getByRole('button', { name: 'Start set' })).toHaveCount(0);
    await page.screenshot({ path: '../.harness/screenshots/workout-voice-counting.png' });

    // It ends by itself after 3 s without movement and asks how hard it was.
    const coach = page.getByRole('region', { name: 'Coach question' });
    await expect(coach.getByRole('status')).toContainText(
      'You did 3 reps. How hard was that, from 1 to 10?',
      {
        timeout: 15_000,
      },
    );
    await expectSpoken(page, 'You did 3 reps. How hard was that, from 1 to 10?');
    // The note is not shown again once a workout was started with it.
    await page.reload();
    await expect(page.getByRole('button', { name: 'Start workout' })).toBeVisible();
    await expect(page.getByRole('note', { name: 'Voice input' })).toHaveCount(0);
  });

  test('runs the post-set conversation by voice', async ({ page, request }) => {
    const { email, sessionId, firstSets } = await seedSession(request, { voice: true });
    await signInWith(page, email);
    await page.goto(`/workout/${sessionId}${FIXTURE(2)}`);
    const coach = await voiceSet(page, 2);

    await hear(page, 'seven');
    await expect(coach.getByRole('status')).toContainText('Any pain?');
    const saved = page.waitForResponse(isSetPost(sessionId));
    const recommended = page.waitForResponse((r) => r.url().includes('/api/coach/next-set'));
    await hear(page, 'a bit sore');

    const savedRes = await saved;
    expect(savedRes.status()).toBe(201);
    expect(savedRes.request().postDataJSON()).toMatchObject({
      exerciseId: 'squat',
      setNumber: 1,
      repsDone: 2,
      rpe: 7,
      pain: 'mild_discomfort',
    });
    const rec = (await (await recommended).json()) as { message: string };
    // The recommendation is spoken and shown, then the next question.
    await expectSpoken(page, rec.message);
    await expect(coach.getByRole('status')).toContainText(rec.message);
    await expect(coach.getByRole('status')).toContainText('Another set, or stop here?');
    await page.screenshot({ path: '../.harness/screenshots/workout-voice-dialog.png' });

    expect(firstSets, 'the plan gives the first exercise at least two sets').toBeGreaterThanOrEqual(2);
    await hear(page, 'another set');
    await expect(page.getByRole('timer')).toBeVisible();
    await expectSpoken(page, /^Rest \d+ seconds/);
    // "skip" by voice ends the rest; the next set starts by itself (setup check, no Start set).
    await hear(page, 'skip');
    await expect(page.getByText(`Set 2 of ${firstSets}`)).toBeVisible();
    await expect(page.getByRole('list', { name: 'Setup check' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Start set' })).toHaveCount(0);
  });

  test('stops the exercise after a spoken pain answer', async ({ page, request }) => {
    const { email, sessionId, blocks, firstName } = await seedSession(request, { voice: true });
    await signInWith(page, email);
    await page.goto(`/workout/${sessionId}${FIXTURE(2)}`);
    const coach = await voiceSet(page, 2);
    await hear(page, 'six');
    await expect(coach.getByRole('status')).toContainText('Any pain?');
    const saved = page.waitForResponse(isSetPost(sessionId));
    await hear(page, 'it hurts');
    expect((await saved).request().postDataJSON()).toMatchObject({ rpe: 6, pain: 'pain' });

    // FR-31's stop message is spoken and shown; only next exercise or finish are offered.
    const stop = /^Stop this exercise for today and rest\./;
    await expectSpoken(page, stop);
    await expect(coach.getByRole('status')).toContainText('Stop this exercise for today and rest.');
    await expect(coach.getByRole('status')).toContainText('Next exercise, or finish?');
    await expect(coach.getByRole('button', { name: 'Another set' })).toHaveCount(0);

    if (blocks.length > 1) {
      await hear(page, 'next exercise');
      await expect(page.getByRole('timer')).toBeVisible();
      await hear(page, 'skip');
      // The other sets of the stopped exercise are skipped: the next exercise's intro comes next (FR-39).
      await expect(page.getByRole('heading', { name: /Get ready:/ })).toBeVisible();
      await expect(page.getByRole('heading', { name: /Get ready:/ })).not.toContainText(firstName);
    } else {
      await hear(page, 'finish');
      await expect(page).toHaveURL(new RegExp(`/sessions/${sessionId}$`));
    }
  });

  test('sends no media and no large bodies', async ({ page, request }) => {
    const { email, sessionId } = await seedSession(request, { voice: true });
    await signInWith(page, email);
    const requests: Request[] = [];
    page.on('request', (r) => requests.push(r));
    await page.goto(`/workout/${sessionId}${FIXTURE(2)}`);
    const coach = await voiceSet(page, 2);
    await hear(page, 'five');
    const recommended = page.waitForResponse((r) => r.url().includes('/api/coach/next-set'));
    await hear(page, 'no pain');
    await recommended;
    await expect(coach.getByRole('status')).toContainText('Another set, or stop here?');
    await hear(page, 'finish');
    await expect(page).toHaveURL(new RegExp(`/sessions/${sessionId}$`), { timeout: 15_000 });

    const writes = requests.filter((r) => ['POST', 'PUT', 'PATCH'].includes(r.method()));
    expect(writes.some((r) => r.url().includes(`/api/sessions/${sessionId}/sets`))).toBe(true);
    expect(writes.some((r) => r.url().includes(`/api/sessions/${sessionId}/complete`))).toBe(true);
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

  test('passes axe and overflow with captions', async ({ page, request }) => {
    const { email, sessionId } = await seedSession(request, { voice: true });
    await signInWith(page, email);
    await page.goto(`/workout/${sessionId}${FIXTURE(2)}`);
    const coach = await voiceSet(page, 2);
    const wide = VIEWPORTS.filter((v) => v.width >= 768);
    for (const scheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme: scheme });
      await expect(page.locator('html')).toHaveAttribute('data-theme', scheme);
      for (const v of wide) {
        await page.setViewportSize(v);
        await expect(coach.getByRole('group', { name: 'Answers' })).toBeVisible();
        await expectNoOverflow(page);
        await expectNoSeriousAxeViolations(page);
      }
    }
    // The pain question and the recommendation with the next question, in the dark theme.
    await hear(page, 'seven');
    await expect(coach.getByRole('status')).toContainText('Any pain?');
    await expectNoOverflow(page);
    await expectNoSeriousAxeViolations(page);
    await hear(page, 'none');
    await expect(coach.getByRole('status')).toContainText('Another set, or stop here?');
    for (const v of wide) {
      await page.setViewportSize(v);
      await expectNoOverflow(page);
      await expectNoSeriousAxeViolations(page);
    }
  });
});

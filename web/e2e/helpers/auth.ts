import type { APIRequestContext, Page } from '@playwright/test';

export const SESSION_KEY = 'pulsewise.session';
export const PASSWORD = 'Passw0rd!';

export function uniqueEmail(tag = 'e2e'): string {
  return `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

/** Registers a fresh user through the real API (via the web server's /api proxy). */
export async function apiRegister(request: APIRequestContext, email = uniqueEmail()) {
  const res = await request.post('/api/auth/register', { data: { email, password: PASSWORD } });
  if (!res.ok()) throw new Error(`register failed: ${res.status()} ${await res.text()}`);
  const body = (await res.json()) as { token: string };
  return { email, password: PASSWORD, token: body.token };
}

/** Marks onboarding complete through the API, so a later login goes straight to Today. */
export async function completeOnboarding(request: APIRequestContext, token: string) {
  const headers = { authorization: `Bearer ${token}` };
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
  const safety = await request.post('/api/me/safety', { headers, data: { accepted: true, answers } });
  if (!safety.ok()) throw new Error(`safety failed: ${safety.status()} ${await safety.text()}`);
  const profile = await request.put('/api/me/profile', {
    headers,
    data: {
      displayName: 'E2E',
      experience: 'beginner',
      goal: 'general_fitness',
      daysPerWeek: 3,
      sessionMinutes: 30,
    },
  });
  if (!profile.ok()) throw new Error(`profile failed: ${profile.status()} ${await profile.text()}`);
}

/** Starts the page signed in (a new user, onboarding complete) by seeding the app's sessionStorage entry. */
export async function signIn(page: Page): Promise<void> {
  const user = await apiRegister(page.request);
  await completeOnboarding(page.request, user.token);
  const now = Date.now();
  await page.addInitScript(
    ([key, value]) => {
      if (!sessionStorage.getItem(key)) sessionStorage.setItem(key, value);
    },
    [SESSION_KEY, JSON.stringify({ token: user.token, signedInAt: now, refreshedAt: now })] as const,
  );
}

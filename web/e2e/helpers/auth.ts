import type { APIRequestContext, BrowserContext, Page } from '@playwright/test';
import { parseSignInMail, type SignInMail } from './mailpit';

/**
 * Sign-in for e2e specs through the real email flow (CR-1.2, D-46): POST /api/auth/email/start, the email read from
 * Mailpit, POST /api/auth/email/verify. Calls go through the web server's /api proxy, so the HttpOnly `pw_refresh`
 * cookie lands in the request context's cookie jar. `page.request` and `context.request` share the browser's jar,
 * so the next page load is signed in from the cookie, exactly like a real browser. No token is ever stored in the page.
 */

const MAILPIT_URL = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025').replace(/\/+$/, '');

export const SAFETY_KEYS = [
  'heartCondition',
  'chestPain',
  'dizziness',
  'boneJointProblem',
  'bloodPressureMedication',
  'otherReason',
  'pregnant',
] as const;

export function uniqueEmail(tag = 'e2e'): string {
  return `${tag}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
}

interface Search {
  messages: { ID: string }[];
}

async function newestMailId(email: string): Promise<string | null> {
  const res = await fetch(
    `${MAILPIT_URL}/api/v1/search?query=${encodeURIComponent(`to:"${email}"`)}&limit=1`,
  );
  if (!res.ok)
    throw new Error(`mailpit search failed: HTTP ${res.status} (is Mailpit running on ${MAILPIT_URL}?)`);
  return ((await res.json()) as Search).messages[0]?.ID ?? null;
}

/** The sign-in email that arrives for `email` after the one with id `previous` (polls Mailpit). */
async function nextSignInMail(
  email: string,
  previous: string | null,
  timeoutMs = 10_000,
): Promise<SignInMail> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const id = await newestMailId(email);
    if (id && id !== previous) {
      const msg = await fetch(`${MAILPIT_URL}/api/v1/message/${encodeURIComponent(id)}`);
      if (!msg.ok) throw new Error(`mailpit message failed: HTTP ${msg.status}`);
      return parseSignInMail(((await msg.json()) as { Text: string }).Text);
    }
    if (Date.now() > deadline) throw new Error(`no new sign-in email for ${email} in Mailpit`);
    await new Promise((r) => setTimeout(r, 150));
  }
}

/**
 * Asks for a sign-in email (POST /api/auth/email/start) and returns it once Mailpit has it. Use it when the browser
 * enters the code or opens the link itself.
 */
export async function requestSignInMail(
  request: APIRequestContext,
  email: string,
  inviteCode?: string,
): Promise<SignInMail> {
  const previous = await newestMailId(email);
  const res = await request.post('/api/auth/email/start', {
    data: { email, ...(inviteCode ? { inviteCode } : {}) },
  });
  if (res.status() !== 202) throw new Error(`email start failed: ${res.status()} ${await res.text()}`);
  return nextSignInMail(email, previous);
}

/** Waits for the sign-in email the page itself asked for (the user typed the email and pressed the button). */
export async function waitForSignInMail(email: string, previous: string | null = null): Promise<SignInMail> {
  return nextSignInMail(email, previous);
}

export interface TestUser {
  email: string;
  /** An access token for seeding data through the API (Bearer). The browser gets its own from the cookie. */
  token: string;
  created: boolean;
}

/**
 * Signs in (creating the account on first use) through the email flow with `request`. With `page.request` or
 * `context.request` the browser is signed in too (the refresh cookie is in its jar).
 */
export async function apiSignIn(request: APIRequestContext, email = uniqueEmail()): Promise<TestUser> {
  const mail = await requestSignInMail(request, email);
  const res = await request.post('/api/auth/email/verify', { data: { email, code: mail.code } });
  if (!res.ok()) throw new Error(`email verify failed: ${res.status()} ${await res.text()}`);
  const body = (await res.json()) as { token: string; created: boolean };
  return { email, token: body.token, created: body.created };
}

/** Marks onboarding complete through the API, so the next sign-in goes straight to Today. */
export async function completeOnboarding(request: APIRequestContext, token: string) {
  const headers = { authorization: `Bearer ${token}` };
  const answers = Object.fromEntries(SAFETY_KEYS.map((k) => [k, false]));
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

/** Signs the browser in as an existing (or new) account: a fresh email code for this page's cookie jar. */
export async function signInAs(target: Page | BrowserContext, email: string): Promise<TestUser> {
  return apiSignIn(target.request, email);
}

/** Starts the browser signed in as a new user whose onboarding is complete. */
export async function signIn(target: Page | BrowserContext): Promise<TestUser> {
  const user = await apiSignIn(target.request);
  await completeOnboarding(target.request, user.token);
  return user;
}

/** Creates an account with onboarding complete through a separate request context (the browser stays a guest). */
export async function createUser(request: APIRequestContext, email = uniqueEmail()): Promise<TestUser> {
  const user = await apiSignIn(request, email);
  await completeOnboarding(request, user.token);
  return user;
}

/**
 * Signs a browser context in on another host name (one only the browser can resolve, e.g. through
 * `--host-resolver-rules`): the email flow runs through `request` (localhost), and its refresh cookie is copied to
 * `host` in the context's jar.
 */
export async function signInOnHost(
  context: BrowserContext,
  request: APIRequestContext,
  email: string,
  host: string,
): Promise<TestUser> {
  const user = await apiSignIn(request, email);
  const cookie = (await request.storageState()).cookies.find((c) => c.name === 'pw_refresh');
  if (!cookie) throw new Error('no pw_refresh cookie after verify');
  await context.addCookies([{ ...cookie, domain: host }]);
  return user;
}

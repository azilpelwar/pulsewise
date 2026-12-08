/**
 * Reads sign-in emails from Mailpit's HTTP API (D-46): docker-compose.yml runs Mailpit, docker-compose.dev.yml
 * publishes its SMTP port for an API on the host. Base URL from MAILPIT_URL (default http://127.0.0.1:8025).
 */
const MAILPIT_URL = (process.env.MAILPIT_URL ?? 'http://127.0.0.1:8025').replace(/\/+$/, '');

export interface SignInMail {
  code: string;
  /** The link token (the part after `#token=`). */
  token: string;
  link: string;
  text: string;
}

interface SearchResult {
  messages: { ID: string; Created: string }[];
}

/** Parses the code and link out of a sign-in email's text part. */
export function parseSignInMail(text: string): SignInMail {
  const code = /\b(\d{6})\b/.exec(text)?.[1];
  const link = /(\S+\/login\/link#token=[A-Za-z0-9_-]+)/.exec(text)?.[1];
  if (!code || !link) throw new Error('not a sign-in email');
  return { code, link, token: link.split('#token=')[1]!, text };
}

/**
 * The newest sign-in email to `email` that arrived after `since` (default: any), polling until `timeoutMs`.
 * Pass `since` = the time just before the start call so an older email is never picked up.
 */
export async function latestSignInMail(
  email: string,
  opts: { since?: Date; timeoutMs?: number } = {},
): Promise<SignInMail> {
  const deadline = Date.now() + (opts.timeoutMs ?? 10_000);
  const query = encodeURIComponent(`to:"${email}"`);
  for (;;) {
    const res = await fetch(`${MAILPIT_URL}/api/v1/search?query=${query}&limit=1`);
    if (!res.ok) throw new Error(`mailpit search failed: HTTP ${res.status}`);
    const found = ((await res.json()) as SearchResult).messages[0];
    if (found && (!opts.since || new Date(found.Created) >= opts.since)) {
      const msg = await fetch(`${MAILPIT_URL}/api/v1/message/${encodeURIComponent(found.ID)}`);
      if (!msg.ok) throw new Error(`mailpit message failed: HTTP ${msg.status}`);
      return parseSignInMail(((await msg.json()) as { Text: string }).Text);
    }
    if (Date.now() > deadline) throw new Error(`no sign-in email for ${email} in Mailpit`);
    await new Promise((r) => setTimeout(r, 200));
  }
}

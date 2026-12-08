import type { MailMessage, Mailer } from '../../src/modules/auth/mailer/index.js';

/** An in-process outbox: pass `outbox.mailer` to `buildApp({ mailer })` and read what the app sent. */
export interface Outbox {
  mailer: Mailer;
  messages: MailMessage[];
  /** Every message sent to `to` (case-insensitive), oldest first. */
  to(to: string): MailMessage[];
  /** The 6-digit code in the newest message to `to`. Throws when there is none. */
  codeFor(to: string): string;
  /** The link token in the newest message to `to`. Throws when there is none. */
  tokenFor(to: string): string;
  /** The sign-in link in the newest message to `to`. */
  linkFor(to: string): string;
}

export function createOutbox(): Outbox {
  const messages: MailMessage[] = [];
  const to = (addr: string) => messages.filter((m) => m.to.toLowerCase() === addr.toLowerCase());
  const newest = (addr: string) => {
    const list = to(addr);
    const m = list[list.length - 1];
    if (!m) throw new Error(`no email sent to ${addr}`);
    return m;
  };
  const linkFor = (addr: string) => {
    const m = /(\S+\/login\/link#token=[A-Za-z0-9_-]+)/.exec(newest(addr).text);
    if (!m) throw new Error('no sign-in link in the email');
    return m[1]!;
  };
  return {
    messages,
    mailer: {
      async send(msg) {
        messages.push(msg);
      },
    },
    to,
    codeFor(addr) {
      const m = /\b(\d{6})\b/.exec(newest(addr).text);
      if (!m) throw new Error('no code in the email');
      return m[1]!;
    },
    tokenFor(addr) {
      return linkFor(addr).split('#token=')[1]!;
    },
    linkFor,
  };
}

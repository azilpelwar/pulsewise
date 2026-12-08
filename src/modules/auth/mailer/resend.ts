import type { MailMessage, Mailer } from './index.js';

/** Resend's HTTPS API with plain fetch (D-46). The key is sent only in the Authorization header, never logged. */
export function resendMailer(opts: { apiKey: string; url: string; from: string }): Mailer {
  return {
    async send(msg: MailMessage) {
      let res: Response;
      try {
        res = await fetch(opts.url, {
          method: 'POST',
          headers: { authorization: `Bearer ${opts.apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({
            from: opts.from,
            to: [msg.to],
            subject: msg.subject,
            text: msg.text,
            html: msg.html,
          }),
          signal: AbortSignal.timeout(10_000),
        });
      } catch {
        throw new Error('resend send failed (network)');
      }
      // Drain the body so the connection is reused; its content is not trusted or logged.
      await res.text().catch(() => '');
      if (!res.ok) throw new Error(`resend send failed (HTTP ${res.status})`);
    },
  };
}

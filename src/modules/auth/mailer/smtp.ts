import nodemailer from 'nodemailer';
import type { MailMessage, Mailer } from './index.js';

/** SMTP through nodemailer (D-46): Mailpit in the local compose files, any SMTP server elsewhere. */
export function smtpMailer(url: string, from: string): Mailer {
  const transport = nodemailer.createTransport({
    url,
    connectionTimeout: 10_000,
    greetingTimeout: 10_000,
    socketTimeout: 15_000,
  });
  return {
    async send(msg: MailMessage) {
      try {
        await transport.sendMail({ from, to: msg.to, subject: msg.subject, text: msg.text, html: msg.html });
      } catch (err) {
        // Never pass on the original error: it can carry the SMTP URL (credentials) or the message.
        const code = (err as { code?: unknown; responseCode?: unknown } | null) ?? {};
        // eslint-disable-next-line preserve-caught-error -- the cause can carry the SMTP URL (password)
        throw new Error(`smtp send failed (${String(code.responseCode ?? code.code ?? 'error')})`);
      }
    },
  };
}

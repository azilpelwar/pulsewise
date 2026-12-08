import type { Config } from '../../../config.js';
import { consoleMailer, type MailLogger } from './console.js';
import { resendMailer } from './resend.js';
import { smtpMailer } from './smtp.js';

/** One outgoing email. Subject and body come from templates.ts only (no user free text, abuse.md). */
export interface MailMessage {
  to: string;
  subject: string;
  text: string;
  html: string;
}

/** The only way the app sends email (CR-1.6). Tests inject an in-process outbox through `buildApp({ mailer })`. */
export interface Mailer {
  send(msg: MailMessage): Promise<void>;
}

export type MailConfig = Pick<
  Config,
  'MAIL_TRANSPORT' | 'MAIL_FROM' | 'MAIL_SMTP_URL' | 'MAIL_RESEND_API_KEY' | 'MAIL_RESEND_URL'
>;

/**
 * The transport chosen by MAIL_TRANSPORT. loadConfig already refused console in production and checked each
 * transport's settings; an unset transport here means production without one, which must not start.
 */
export function createMailer(config: MailConfig, log: MailLogger): Mailer {
  switch (config.MAIL_TRANSPORT) {
    case 'console':
      return consoleMailer(log);
    case 'smtp':
      return smtpMailer(config.MAIL_SMTP_URL!, config.MAIL_FROM);
    case 'resend':
      return resendMailer({
        apiKey: config.MAIL_RESEND_API_KEY!,
        url: config.MAIL_RESEND_URL!,
        from: config.MAIL_FROM,
      });
    default:
      throw new Error('MAIL_TRANSPORT must be smtp or resend when NODE_ENV=production (see docs/DEPLOY.md)');
  }
}

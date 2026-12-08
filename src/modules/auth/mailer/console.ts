import type { MailMessage, Mailer } from './index.js';

export interface MailLogger {
  info(obj: object, msg?: string): void;
}

/**
 * Development only (refused in production by loadConfig): prints the whole message, sign-in code and link included,
 * to the app log at info level, once per email. This is the one log line allowed to hold a code (D-46).
 */
export function consoleMailer(log: MailLogger): Mailer {
  return {
    async send(msg: MailMessage) {
      log.info({ mail: { to: msg.to, subject: msg.subject, text: msg.text } }, 'email (console transport)');
    },
  };
}

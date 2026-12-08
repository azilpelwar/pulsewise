/** Fixed sign-in email (CR-1.1). Only server values go in: app name, code, link built from PUBLIC_BASE_URL, TTL. */
export interface LoginEmailInput {
  appName: string;
  code: string;
  link: string;
  ttlMinutes: number;
}

const escapeHtml = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

export function loginEmail(input: LoginEmailInput): { subject: string; text: string; html: string } {
  const { appName, code, link, ttlMinutes } = input;
  const subject = `Your ${appName} sign-in code`;
  const text = [
    `Your ${appName} sign-in code is ${code}`,
    '',
    `Or open this link to sign in: ${link}`,
    '',
    `The code and the link work once and expire in ${ttlMinutes} minutes.`,
    'If you did not ask to sign in, ignore this email.',
  ].join('\n');
  const a = escapeHtml(appName);
  const html = [
    '<!doctype html><html><body style="font-family:Inter,Arial,sans-serif;font-size:15px;color:#111">',
    `<p>Your ${a} sign-in code is</p>`,
    `<p style="font-size:28px;letter-spacing:4px;font-weight:500">${escapeHtml(code)}</p>`,
    `<p><a href="${escapeHtml(link)}">Sign in to ${a}</a></p>`,
    `<p style="color:#555">The code and the link work once and expire in ${ttlMinutes} minutes. `,
    'If you did not ask to sign in, ignore this email.</p>',
    '</body></html>',
  ].join('');
  return { subject, text, html };
}

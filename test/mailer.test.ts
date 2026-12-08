// @covers auth, deployment
import { createServer as createHttpServer, type Server } from 'node:http';
import { createServer as createTcpServer, type Server as TcpServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';
import { createMailer } from '../src/modules/auth/mailer/index.js';
import { loginEmail } from '../src/modules/auth/mailer/templates.js';
import { makeApp } from './helpers/app.js';
import { randomIp, uniqueEmail } from './helpers/auth.js';
import { closeTestPool, resetDb } from './helpers/db.js';

const GOOD_SECRET = 'x'.repeat(16) + 'Rand0mProductionSecret-abc';
const silent = { info: () => undefined };

beforeAll(async () => {
  await resetDb();
});
afterAll(async () => {
  await closeTestPool();
});

describe('console transport', () => {
  it('logs the link and the code once at info level', async () => {
    const lines: string[] = [];
    const app = await makeApp(
      { RATE_LIMIT_MAX: '100000', LOG_LEVEL: 'info', MAIL_TRANSPORT: 'console' },
      { logStream: { write: (m) => lines.push(m) } },
    );
    try {
      const email = uniqueEmail('console');
      const res = await app.inject({
        method: 'POST',
        url: '/api/auth/email/start',
        remoteAddress: randomIp(),
        payload: { email },
      });
      expect(res.statusCode).toBe(202);
      const hits = lines.filter((l) => l.includes('/login/link#token='));
      expect(hits).toHaveLength(1);
      const entry = JSON.parse(hits[0]!) as { level: number; mail: { to: string; text: string } };
      expect(entry.level).toBe(30);
      expect(entry.mail.to).toBe(email);
      expect(entry.mail.text).toMatch(/\b\d{6}\b/);
      expect(entry.mail.text).toMatch(/http:\/\/localhost:8080\/login\/link#token=[A-Za-z0-9_-]{43}/);
    } finally {
      await app.close();
    }
  });

  it('refuses the console transport in production', () => {
    expect(() =>
      loadConfig({ NODE_ENV: 'production', JWT_SECRET: GOOD_SECRET, MAIL_TRANSPORT: 'console' }),
    ).toThrow(/MAIL_TRANSPORT/);
    // Unset in production: config loads (scripts need it), but the app refuses to build a mailer.
    const cfg = loadConfig({ NODE_ENV: 'production', JWT_SECRET: GOOD_SECRET });
    expect(cfg.MAIL_TRANSPORT).toBeUndefined();
    expect(() => createMailer(cfg, silent)).toThrow(/MAIL_TRANSPORT/);
    // Outside production the default is console.
    expect(loadConfig({}).MAIL_TRANSPORT).toBe('console');
    // smtp and resend need their settings.
    expect(() => loadConfig({ MAIL_TRANSPORT: 'smtp' })).toThrow(/MAIL_SMTP_URL/);
    expect(() => loadConfig({ MAIL_TRANSPORT: 'resend' })).toThrow(/MAIL_RESEND_API_KEY/);
    expect(() => loadConfig({ MAIL_TRANSPORT: 'resend', MAIL_RESEND_API_KEY: 'k' })).toThrow(
      /MAIL_RESEND_URL/,
    );
    // Blank values (compose's ${VAR:-}) count as unset.
    expect(loadConfig({ MAIL_TRANSPORT: '' }).MAIL_TRANSPORT).toBe('console');
  });
});

describe('resend and smtp transports', () => {
  let http: Server;
  let smtp: TcpServer;
  const posts: { auth: string | undefined; type: string | undefined; body: string; path: string }[] = [];
  const smtpLog: string[] = [];
  let httpStatus = 200;

  beforeAll(async () => {
    http = createHttpServer((req, res) => {
      let body = '';
      req.on('data', (c: Buffer) => (body += c.toString('utf8')));
      req.on('end', () => {
        posts.push({
          auth: req.headers.authorization,
          type: req.headers['content-type'],
          body,
          path: req.url ?? '',
        });
        res.writeHead(httpStatus, { 'content-type': 'application/json' }).end('{"id":"stub"}');
      });
    });
    await new Promise<void>((r) => http.listen(0, '127.0.0.1', r));

    // A minimal SMTP server: enough of RFC 5321 for one message.
    smtp = createTcpServer((sock) => {
      let inData = false;
      let buf = '';
      sock.write('220 stub ESMTP\r\n');
      sock.on('data', (chunk: Buffer) => {
        buf += chunk.toString('utf8');
        for (;;) {
          if (inData) {
            const end = buf.indexOf('\r\n.\r\n');
            if (end < 0) return;
            smtpLog.push(`DATA ${buf.slice(0, end)}`);
            buf = buf.slice(end + 5);
            inData = false;
            sock.write('250 queued\r\n');
            continue;
          }
          const nl = buf.indexOf('\r\n');
          if (nl < 0) return;
          const line = buf.slice(0, nl);
          buf = buf.slice(nl + 2);
          smtpLog.push(line);
          const verb = line.slice(0, 4).toUpperCase();
          if (verb === 'EHLO' || verb === 'HELO') sock.write('250 stub\r\n');
          else if (verb === 'DATA') {
            inData = true;
            sock.write('354 go\r\n');
          } else if (verb === 'QUIT') sock.end('221 bye\r\n');
          else sock.write('250 ok\r\n');
        }
      });
    });
    await new Promise<void>((r) => smtp.listen(0, '127.0.0.1', r));
  });

  afterAll(async () => {
    await new Promise((r) => http.close(r));
    await new Promise((r) => smtp.close(r));
  });

  it('sends through the resend and smtp transports', async () => {
    const msg = {
      to: 'someone@example.com',
      ...loginEmail({
        appName: 'Pulsewise',
        code: '123456',
        link: 'http://x/login/link#token=abc',
        ttlMinutes: 10,
      }),
    };

    const resendCfg = loadConfig({
      MAIL_TRANSPORT: 'resend',
      MAIL_RESEND_API_KEY: 're_test_key',
      MAIL_RESEND_URL: `http://127.0.0.1:${(http.address() as AddressInfo).port}/emails`,
      MAIL_FROM: 'Pulsewise <no-reply@example.com>',
    });
    await createMailer(resendCfg, silent).send(msg);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.path).toBe('/emails');
    expect(posts[0]!.auth).toBe('Bearer re_test_key');
    expect(posts[0]!.type).toMatch(/application\/json/);
    expect(JSON.parse(posts[0]!.body)).toEqual({
      from: 'Pulsewise <no-reply@example.com>',
      to: ['someone@example.com'],
      subject: msg.subject,
      text: msg.text,
      html: msg.html,
    });

    // A provider error is an error, and never echoes the key.
    httpStatus = 422;
    const err = await createMailer(resendCfg, silent)
      .send(msg)
      .then(
        () => null,
        (e: Error) => e,
      );
    expect(err).toBeInstanceOf(Error);
    expect(err!.message).toMatch(/422/);
    expect(err!.message).not.toContain('re_test_key');

    const smtpCfg = loadConfig({
      MAIL_TRANSPORT: 'smtp',
      MAIL_SMTP_URL: `smtp://127.0.0.1:${(smtp.address() as AddressInfo).port}`,
      MAIL_FROM: 'no-reply@example.com',
    });
    await createMailer(smtpCfg, silent).send(msg);
    expect(smtpLog.some((l) => /^MAIL FROM:<no-reply@example\.com>/i.test(l))).toBe(true);
    expect(smtpLog.some((l) => /^RCPT TO:<someone@example\.com>/i.test(l))).toBe(true);
    const data = smtpLog.find((l) => l.startsWith('DATA '))!;
    expect(data).toContain(`Subject: ${msg.subject}`);
    expect(data).toContain('123456');
  });
});

describe('templates', () => {
  it('puts the code, the link and the expiry in both parts and escapes the HTML', () => {
    const m = loginEmail({
      appName: 'A<b>',
      code: '654321',
      link: 'https://x/login/link#token=a"b',
      ttlMinutes: 10,
    });
    expect(m.subject).toBe('Your A<b> sign-in code');
    expect(m.text).toContain('654321');
    expect(m.text).toContain('https://x/login/link#token=a"b');
    expect(m.text).toContain('10 minutes');
    expect(m.html).toContain('A&lt;b&gt;');
    expect(m.html).toContain('a&quot;b');
    expect(m.html).not.toContain('<b>');
  });
});

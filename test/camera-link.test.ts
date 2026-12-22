// @covers camera-link
/** CR-4: pairing phones with a workout screen and relaying their body points. Real sockets on a loopback port. */
import { createHash } from 'node:crypto';
import type { AddressInfo } from 'node:net';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { FRAME_VALUES, LINK_CLOSE } from '../shared/camera-link.js';
import { makeApp } from './helpers/app.js';
import { randomIp } from './helpers/auth.js';
import { closeTestPool, resetDb, testPool } from './helpers/db.js';

type Msg = Record<string, unknown> & { t: string };

/** A socket client that keeps every message, so a test can wait for one without racing. */
class Client {
  readonly got: Msg[] = [];
  closed: number | null = null;
  private waiters: (() => void)[] = [];
  private constructor(readonly ws: WebSocket) {
    ws.addEventListener('message', (e) => {
      this.got.push(JSON.parse(String(e.data)) as Msg);
      this.wake();
    });
    ws.addEventListener('close', (e) => {
      this.closed = e.code;
      this.wake();
    });
  }
  static async open(base: string): Promise<Client> {
    const ws = new WebSocket(`${base.replace('http', 'ws')}/api/camera-links/socket`);
    const c = new Client(ws);
    clients.push(c);
    await new Promise<void>((ok) => {
      ws.addEventListener('open', () => ok());
      ws.addEventListener('close', () => ok());
    });
    return c;
  }
  private wake() {
    for (const w of this.waiters.splice(0)) w();
  }
  send(msg: unknown) {
    this.ws.send(typeof msg === 'string' ? msg : JSON.stringify(msg));
  }
  async until<T>(find: () => T | undefined | null | false, what: string): Promise<T> {
    const end = Date.now() + 3000;
    for (;;) {
      const v = find();
      if (v) return v;
      const left = end - Date.now();
      if (left <= 0) throw new Error(`timed out waiting for ${what}; got ${JSON.stringify(this.got)}`);
      await new Promise<void>((ok) => {
        const id = setTimeout(ok, left);
        this.waiters.push(() => (clearTimeout(id), ok()));
      });
    }
  }
  next(t: string, where: (m: Msg) => boolean = () => true) {
    return this.until(() => this.got.find((m) => m.t === t && where(m)), t);
  }
  closeCode() {
    return this.until(() => this.closed, 'close');
  }
}

const clients: Client[] = [];
const apps: FastifyInstance[] = [];
let clock = new Date('2026-12-22T10:00:00Z');

async function start(env: NodeJS.ProcessEnv = {}) {
  const app = await makeApp(
    { RATE_LIMIT_MAX: '100000', TRUST_PROXY_HOPS: '1', ...env },
    { now: () => clock },
  );
  apps.push(app);
  await app.listen({ host: '127.0.0.1', port: 0 });
  return { app, base: `http://127.0.0.1:${(app.server.address() as AddressInfo).port}` };
}

const post = (app: FastifyInstance, url: string, payload?: unknown, ip = randomIp()) =>
  app.inject({ method: 'POST', url, headers: { 'x-forwarded-for': ip }, payload: payload as object });

async function newLink(app: FastifyInstance) {
  const res = await post(app, '/api/camera-links');
  expect(res.statusCode).toBe(201);
  return res.json<{ hostToken: string; joinToken: string; maxPhones: number; expiresAt: string }>();
}
async function join(app: FastifyInstance, joinToken: string) {
  const res = await post(app, '/api/camera-links/join', { joinToken });
  expect(res.statusCode).toBe(201);
  return res.json<{ phoneToken: string; slot: number; expiresAt: string }>();
}
async function connect(base: string, role: 'host' | 'phone', token: string) {
  const c = await Client.open(base);
  c.send({ t: 'hello', role, token });
  return { c, ready: await c.next('ready') };
}
const frame = (ts = 1, over: Record<string, unknown> = {}) => ({
  t: 'frame',
  ts,
  a: 0.5625,
  n: 1,
  b: 500,
  p: Array.from({ length: FRAME_VALUES }, () => 500),
  ...over,
});

let app: FastifyInstance;
let base: string;
beforeAll(async () => {
  await resetDb();
  ({ app, base } = await start());
});
afterEach(() => {
  for (const c of clients.splice(0)) c.ws.close();
  clock = new Date('2026-12-22T10:00:00Z');
});
afterAll(async () => {
  for (const a of apps) await a.close();
  await closeTestPool();
});

describe('POST /camera-links', () => {
  it('opens a link without an account and stores only token hashes', async () => {
    const link = await newLink(app);
    expect(Object.keys(link).sort()).toEqual(['expiresAt', 'hostToken', 'joinToken', 'maxPhones']);
    expect(link.maxPhones).toBe(2);
    expect(link.expiresAt).toBe('2026-12-22T13:00:00.000Z');
    expect(link.hostToken).toMatch(/^[\w-]{43}$/);
    expect(link.joinToken).not.toBe(link.hostToken);
    const { rows } = await testPool().query('SELECT row_to_json(l)::text AS j FROM camera_links l');
    for (const r of rows as { j: string }[]) {
      expect(r.j).not.toContain(link.hostToken);
      expect(r.j).not.toContain(link.joinToken);
    }
  });

  it('limits links per address and says when to try again', async () => {
    const { app: small } = await start({ CAMERA_LINK_CREATE_IP_LIMIT_PER_HOUR: '2' });
    const ip = randomIp();
    for (let i = 0; i < 2; i++)
      expect((await post(small, '/api/camera-links', undefined, ip)).statusCode).toBe(201);
    const res = await post(small, '/api/camera-links', undefined, ip);
    expect(res.statusCode).toBe(429);
    expect(res.json().error.code).toBe('RATE_LIMITED');
    expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('removes expired links and their phones', async () => {
    const link = await newLink(app);
    await join(app, link.joinToken);
    clock = new Date('2026-12-22T13:00:01Z');
    await newLink(app);
    const { rows } = await testPool().query(
      'SELECT count(*)::int AS n FROM camera_link_phones p JOIN camera_links l ON l.id = p.link_id WHERE l.expires_at <= $1',
      [clock],
    );
    expect(rows[0].n).toBe(0);
  });
});

describe('POST /camera-links/join', () => {
  it('gives two phones their own slot and refuses a third', async () => {
    const link = await newLink(app);
    const a = await join(app, link.joinToken);
    const b = await join(app, link.joinToken);
    expect([a.slot, b.slot]).toEqual([1, 2]);
    expect(Object.keys(a).sort()).toEqual(['expiresAt', 'phoneToken', 'slot']);
    const third = await post(app, '/api/camera-links/join', { joinToken: link.joinToken });
    expect(third.statusCode).toBe(409);
    expect(third.json().error.code).toBe('CAMERA_LINK_FULL');
  });

  it('never lets more than two in when many phones join at once', async () => {
    const link = await newLink(app);
    const all = await Promise.all(
      Array.from({ length: 20 }, () => post(app, '/api/camera-links/join', { joinToken: link.joinToken })),
    );
    expect(
      all
        .filter((r) => r.statusCode === 201)
        .map((r) => r.json().slot)
        .sort(),
    ).toEqual([1, 2]);
    expect(all.filter((r) => r.statusCode === 409)).toHaveLength(18);
  });

  it('answers 404 for an unknown, an expired and a host token, 400 for a malformed one', async () => {
    const link = await newLink(app);
    const unknown = await post(app, '/api/camera-links/join', { joinToken: 'A'.repeat(43) });
    const host = await post(app, '/api/camera-links/join', { joinToken: link.hostToken });
    clock = new Date('2026-12-22T13:00:00Z');
    const expired = await post(app, '/api/camera-links/join', { joinToken: link.joinToken });
    for (const r of [unknown, host, expired]) {
      expect(r.statusCode).toBe(404);
      expect(r.json().error.code).toBe('NOT_FOUND');
    }
    for (const body of [{}, { joinToken: 'short' }, { joinToken: 5 }]) {
      const r = await post(app, '/api/camera-links/join', body);
      expect(r.statusCode).toBe(400);
      expect(r.json().error.code).toBe('VALIDATION_ERROR');
    }
  });

  it('limits attempts per address', async () => {
    const { app: small } = await start({ CAMERA_LINK_JOIN_IP_LIMIT_PER_HOUR: '2' });
    const ip = randomIp();
    const codes: number[] = [];
    for (let i = 0; i < 3; i++)
      codes.push((await post(small, '/api/camera-links/join', { joinToken: 'A'.repeat(43) }, ip)).statusCode);
    expect(codes).toEqual([404, 404, 429]);
  });
});

describe('GET /camera-links/socket', () => {
  it('passes a phone frame to its workout screen, and only there', async () => {
    const link = await newLink(app);
    const other = await newLink(app);
    const host = await connect(base, 'host', link.hostToken);
    const stranger = await connect(base, 'host', other.hostToken);
    expect(host.ready).toEqual({ t: 'ready', role: 'host', phones: [] });
    const { phoneToken } = await join(app, link.joinToken);
    await host.c.next('phones', (m) => JSON.stringify(m.phones) === '[{"slot":1,"online":false}]');
    const phone = await connect(base, 'phone', phoneToken);
    expect(phone.ready).toEqual({ t: 'ready', role: 'phone', slot: 1, hostOnline: true, phase: 'idle' });
    await host.c.next('phones', (m) => JSON.stringify(m.phones) === '[{"slot":1,"online":true}]');
    phone.c.send(frame(7, { extra: 'dropped' }));
    expect(await host.c.next('frame')).toEqual({ ...frame(7), slot: 1 });
    phone.c.send(frame(8, { p: null, n: 0, b: null }));
    expect(await host.c.next('frame', (m) => m.ts === 8)).toMatchObject({ p: null, n: 0 });
    expect(stranger.c.got.filter((m) => m.t === 'frame')).toEqual([]);
  });

  it('tells phones what the workout is doing and when its screen goes away', async () => {
    const link = await newLink(app);
    const host = await connect(base, 'host', link.hostToken);
    const phone = await connect(base, 'phone', (await join(app, link.joinToken)).phoneToken);
    host.c.send({ t: 'status', phase: 'counting' });
    expect(await phone.c.next('status')).toEqual({ t: 'status', phase: 'counting' });
    host.c.ws.close();
    expect(await phone.c.next('host')).toEqual({ t: 'host', online: false });
    // The same tokens work again: a reload or a dropped network is not the end of the link.
    await connect(base, 'host', link.hostToken);
    await phone.c.next('host', (m) => m.online === true);
  });

  it('keeps the newest connection when a token connects twice', async () => {
    const link = await newLink(app);
    const first = await connect(base, 'host', link.hostToken);
    const second = await connect(base, 'host', link.hostToken);
    expect(await first.c.closeCode()).toBe(LINK_CLOSE.replaced);
    const { phoneToken } = await join(app, link.joinToken);
    const p1 = await connect(base, 'phone', phoneToken);
    const p2 = await connect(base, 'phone', phoneToken);
    expect(await p1.c.closeCode()).toBe(LINK_CLOSE.replaced);
    p2.c.send(frame(3));
    expect(await second.c.next('frame')).toMatchObject({ ts: 3, slot: 1 });
    expect(second.c.closed).toBeNull();
  });

  it('removes a phone, frees its slot and rejects its token', async () => {
    const link = await newLink(app);
    const host = await connect(base, 'host', link.hostToken);
    const { phoneToken } = await join(app, link.joinToken);
    const phone = await connect(base, 'phone', phoneToken);
    host.c.send({ t: 'remove', slot: 1 });
    expect(await phone.c.closeCode()).toBe(LINK_CLOSE.removed);
    await host.c.next('phones', (m) => (m.phones as unknown[]).length === 0);
    const hash = createHash('sha256').update(phoneToken).digest();
    await expect
      .poll(async () => {
        const { rows } = await testPool().query('SELECT 1 FROM camera_link_phones WHERE token_hash = $1', [
          hash,
        ]);
        return rows.length;
      })
      .toBe(0);
    const again = await Client.open(base);
    again.send({ t: 'hello', role: 'phone', token: phoneToken });
    expect(await again.closeCode()).toBe(LINK_CLOSE.unauthorized);
    expect((await join(app, link.joinToken)).slot).toBe(1);
  });

  it('frees the slot when a phone leaves by itself', async () => {
    const link = await newLink(app);
    const host = await connect(base, 'host', link.hostToken);
    const phone = await connect(base, 'phone', (await join(app, link.joinToken)).phoneToken);
    phone.c.send({ t: 'leave' });
    await phone.c.closeCode();
    await host.c.next('phones', (m) => (m.phones as unknown[]).length === 0);
  });

  it('ends the link for everyone', async () => {
    const link = await newLink(app);
    const host = await connect(base, 'host', link.hostToken);
    const phone = await connect(base, 'phone', (await join(app, link.joinToken)).phoneToken);
    host.c.send({ t: 'end' });
    expect(await phone.c.closeCode()).toBe(LINK_CLOSE.ended);
    await expect
      .poll(async () => (await post(app, '/api/camera-links/join', { joinToken: link.joinToken })).statusCode)
      .toBe(404);
  });

  it('refuses unknown, swapped and expired tokens', async () => {
    const link = await newLink(app);
    const { phoneToken } = await join(app, link.joinToken);
    const tries: [string, string][] = [
      ['host', 'A'.repeat(43)],
      ['host', link.joinToken],
      ['host', phoneToken],
      ['phone', link.joinToken],
      ['phone', link.hostToken],
    ];
    for (const [role, token] of tries) {
      const c = await Client.open(base);
      c.send({ t: 'hello', role, token });
      expect(await c.closeCode()).toBe(LINK_CLOSE.unauthorized);
    }
    clock = new Date('2026-12-22T13:00:00Z');
    const late = await Client.open(base);
    late.send({ t: 'hello', role: 'host', token: link.hostToken });
    expect(await late.closeCode()).toBe(LINK_CLOSE.unauthorized);
  });

  it('closes on anything that is not in the protocol', async () => {
    const link = await newLink(app);
    const first: unknown[] = [
      'not json',
      { t: 'frame' },
      { t: 'hello', role: 'admin', token: 'A'.repeat(43) },
    ];
    for (const msg of first) {
      const c = await Client.open(base);
      c.send(msg);
      expect(await c.closeCode()).toBe(LINK_CLOSE.badMessage);
    }
    const host = await connect(base, 'host', link.hostToken);
    const { phoneToken } = await join(app, link.joinToken);
    const bad: unknown[] = [
      { ...frame(), p: [1, 2, 3] },
      { ...frame(), p: Array.from({ length: FRAME_VALUES }, () => 0.5) },
      { ...frame(), p: Array.from({ length: FRAME_VALUES }, () => 2000) },
      { ...frame(), a: 0 },
      { ...frame(), n: 9 },
      { t: 'remove', slot: 1 },
      { t: 'end' },
    ];
    for (const msg of bad) {
      const { c } = await connect(base, 'phone', phoneToken);
      c.send(msg);
      expect(await c.closeCode()).toBe(LINK_CLOSE.badMessage);
    }
    expect(host.c.got.filter((m) => m.t === 'frame')).toEqual([]);
    const { c: big } = await connect(base, 'phone', phoneToken);
    big.send('x'.repeat(5000));
    expect(await big.closeCode()).toBe(1009);
  });

  it('drops frames above the rate and closes a flood', async () => {
    const link = await newLink(app);
    const host = await connect(base, 'host', link.hostToken);
    const { c } = await connect(base, 'phone', (await join(app, link.joinToken)).phoneToken);
    for (let i = 0; i < 600; i++) c.send(frame(i));
    expect(await c.closeCode()).toBe(LINK_CLOSE.tooMany);
    expect(host.c.got.filter((m) => m.t === 'frame').length).toBeLessThan(150);
  });

  it('closes a steady flood too, and leaves the app’s own rate alone', async () => {
    const link = await newLink(app);
    const { c: flood } = await connect(base, 'phone', (await join(app, link.joinToken)).phoneToken);
    const { c: normal } = await connect(base, 'phone', (await join(app, link.joinToken)).phoneToken);
    const fast = setInterval(() => {
      for (let i = 0; i < 10; i++) if (flood.closed === null) flood.send(frame(i));
    }, 20);
    const slow = setInterval(() => normal.send(frame()), 50);
    try {
      expect(await flood.closeCode()).toBe(LINK_CLOSE.tooMany);
      expect(normal.closed).toBeNull();
    } finally {
      clearInterval(fast);
      clearInterval(slow);
    }
  });

  it('never lets a phone back in that connects while it is being removed, or while the link ends', async () => {
    for (const msg of [{ t: 'remove', slot: 1 }, { t: 'end' }]) {
      const link = await newLink(app);
      const host = await connect(base, 'host', link.hostToken);
      const { phoneToken } = await join(app, link.joinToken);
      await connect(base, 'phone', phoneToken);
      const racers = await Promise.all([1, 2, 3, 4].map(() => Client.open(base)));
      racers.forEach((r, i) => {
        if (i === 2) host.c.send(msg);
        r.send({ t: 'hello', role: 'phone', token: phoneToken });
      });
      // Each is refused, replaced, removed or ended; none stays connected.
      for (const r of racers) expect(await r.closeCode()).toBeGreaterThanOrEqual(4400);
    }
  });

  it('closes a socket that never says hello, and caps sockets per address', async () => {
    const { base: b } = await start({
      CAMERA_LINK_HELLO_TIMEOUT_MS: '100',
      CAMERA_LINK_MAX_SOCKETS_PER_IP: '2',
    });
    const [one, two, three] = [await Client.open(b), await Client.open(b), await Client.open(b)];
    expect(await three.closeCode()).toBe(LINK_CLOSE.tooMany);
    expect(await one.closeCode()).toBe(LINK_CLOSE.helloTimeout);
    expect(await two.closeCode()).toBe(LINK_CLOSE.helloTimeout);
    const again = await Client.open(b);
    expect(again.closed).toBeNull();
  });

  it('never logs tokens or body points', async () => {
    const lines: string[] = [];
    const logged = await makeApp(
      { LOG_LEVEL: 'trace', TRUST_PROXY_HOPS: '1' },
      { logStream: { write: (m) => void lines.push(m) } },
    );
    apps.push(logged);
    await logged.listen({ host: '127.0.0.1', port: 0 });
    const url = `http://127.0.0.1:${(logged.server.address() as AddressInfo).port}`;
    const link = await newLink(logged);
    const { phoneToken } = await join(logged, link.joinToken);
    const host = await connect(url, 'host', link.hostToken);
    const phone = await connect(url, 'phone', phoneToken);
    phone.c.send(frame());
    await host.c.next('frame');
    const all = lines.join('');
    expect(all).toContain('/api/camera-links/socket');
    for (const t of [link.hostToken, link.joinToken, phoneToken, '500,500']) expect(all).not.toContain(t);
  });
});

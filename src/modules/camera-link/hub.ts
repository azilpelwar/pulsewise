import type { FastifyBaseLogger } from 'fastify';
import type pg from 'pg';
import type { WebSocket } from 'ws';
import {
  LINK_CLOSE,
  type LinkPhase,
  type PhoneSlot,
  type PhoneState,
  type ServerToHost,
  type ServerToPhone,
} from '../../../shared/camera-link.js';
import { ipKey } from '../../lib/rate-limit.js';
import * as repo from './repo.js';
import { hello, hostMessage, phoneMessage } from './schema.js';
import { hashToken, type CameraLinkOptions } from './service.js';

/** A host that cannot keep up loses frames instead of filling the server's memory: only the newest pose matters. */
const MAX_BUFFERED_BYTES = 64 * 1024;
/** Messages per second one socket may send (the app's phone page sends at most 20), and the burst above it. */
const RATE_PER_SECOND = 40;
const RATE_BURST = 60;
/** Refused messages add one, accepted ones take one off: only a sender far above the rate gets here (200/s: about 3 s). */
const FLOOD_LIMIT = 400;
const HEARTBEAT_MS = 20_000;
const REVOKED_KEEP_MS = 60_000;

interface Room {
  expiresAt: number;
  host: WebSocket | null;
  phones: Map<PhoneSlot, WebSocket | null>;
  phase: LinkPhase;
}

interface HubDeps {
  db: pg.Pool;
  now: () => Date;
  log: FastifyBaseLogger;
  opts: CameraLinkOptions;
}

/**
 * The live side of camera links: who is connected, and passing a phone's body points to its workout screen. Links and
 * slots live in Postgres, so a restart only drops the sockets and both ends reconnect with their tokens. The sockets
 * themselves are this process's: with several app instances a link's two ends must reach the same one (D-51).
 */
export class CameraLinkHub {
  private readonly rooms = new Map<string, Room>();
  private readonly perIp = new Map<string, number>();
  private readonly alive = new WeakMap<WebSocket, boolean>();
  private readonly sockets = new Set<WebSocket>();
  private readonly heartbeat: NodeJS.Timeout;
  /**
   * Links and phones taken away, by when (a counter): a hello whose token lookup started before that may have read a
   * row that is gone now, and is refused.
   */
  private readonly revoked = new Map<string, { seq: number; at: number }>();
  private seq = 0;

  constructor(private readonly deps: HubDeps) {
    this.heartbeat = setInterval(() => this.beat(), HEARTBEAT_MS);
    this.heartbeat.unref();
  }

  close(): void {
    clearInterval(this.heartbeat);
    for (const s of this.sockets) s.terminate();
  }

  /** A slot was taken over HTTP: the workout screen sees the phone before its socket opens. */
  phoneJoined(linkId: string, slot: PhoneSlot): void {
    const room = this.rooms.get(linkId);
    if (!room || room.phones.has(slot)) return;
    room.phones.set(slot, null);
    this.tellPhones(room);
  }

  /** Takes a new socket. Its first message must be a hello with a token; until then nothing else is read. */
  accept(socket: WebSocket, ip: string): void {
    const key = ipKey(ip);
    const mine = this.perIp.get(key) ?? 0;
    socket.on('error', () => socket.terminate());
    if (this.sockets.size >= this.deps.opts.maxSockets || mine >= this.deps.opts.maxSocketsPerIp) {
      socket.close(LINK_CLOSE.tooMany, 'too many connections');
      return;
    }
    this.sockets.add(socket);
    this.perIp.set(key, mine + 1);
    this.alive.set(socket, true);
    socket.on('pong', () => this.alive.set(socket, true));

    const timer = setTimeout(
      () => socket.close(LINK_CLOSE.helloTimeout, 'no hello'),
      this.deps.opts.helloTimeoutMs,
    );
    let handler: ((msg: unknown) => void) | null = null;
    let greeting = false;
    let gone = false;
    let onGone: (() => void) | null = null;
    const allow = bucket();
    let refused = 0;

    socket.on('close', () => {
      gone = true;
      clearTimeout(timer);
      this.sockets.delete(socket);
      const left = (this.perIp.get(key) ?? 1) - 1;
      if (left > 0) this.perIp.set(key, left);
      else this.perIp.delete(key);
      onGone?.();
    });

    socket.on('message', (data, isBinary) => {
      if (socket.readyState !== socket.OPEN) return;
      if (!allow()) {
        if (++refused >= FLOOD_LIMIT) socket.close(LINK_CLOSE.tooMany, 'too many messages');
        return;
      }
      refused = Math.max(0, refused - 1);
      const msg = isBinary ? undefined : parseJson(String(data));
      if (handler) return handler(msg);
      if (greeting) return; // still checking the token
      const hi = hello.safeParse(msg);
      if (!hi.success) return socket.close(LINK_CLOSE.badMessage, 'expected hello');
      greeting = true;
      clearTimeout(timer);
      const { role, token } = hi.data;
      const enter = role === 'host' ? this.enterHost(socket, token) : this.enterPhone(socket, token);
      enter.then(
        (session) => {
          if (!session) return socket.close(LINK_CLOSE.unauthorized, 'unknown token');
          handler = session.onMessage;
          onGone = session.onGone;
          if (gone) onGone();
        },
        (err: unknown) => {
          this.deps.log.error({ err }, 'camera link hello failed');
          socket.close(1011, 'error');
        },
      );
    });
  }

  private async enterHost(socket: WebSocket, token: string) {
    const started = ++this.seq;
    const found = await repo.findHost(this.deps.db, hashToken(token), this.deps.now());
    if (!found || socket.readyState !== socket.OPEN) return null;
    const { linkId } = found;
    if (this.revokedSince(started, linkId)) return null;
    const room = this.room(linkId, found.expiresAt);
    room.host?.close(LINK_CLOSE.replaced, 'opened elsewhere');
    room.host = socket;
    for (const slot of found.slots) if (!room.phones.has(slot)) room.phones.set(slot, null);
    this.toHost(room, { t: 'ready', role: 'host', phones: states(room) });
    for (const phone of room.phones.values()) send(phone, { t: 'host', online: true });
    return {
      onMessage: (msg: unknown) => {
        const m = hostMessage.safeParse(msg);
        if (!m.success) return socket.close(LINK_CLOSE.badMessage, 'bad message');
        if (room.host !== socket) return;
        if (m.data.t === 'status') {
          room.phase = m.data.phase;
          for (const phone of room.phones.values()) send(phone, { t: 'status', phase: room.phase });
        } else if (m.data.t === 'remove') {
          const { slot } = m.data;
          this.revoke(slotKey(linkId, slot), repo.deletePhone(this.deps.db, linkId, slot));
          const phone = room.phones.get(slot);
          room.phones.delete(slot);
          phone?.close(LINK_CLOSE.removed, 'removed');
          this.tellPhones(room);
        } else {
          this.revoke(linkId, repo.deleteLink(this.deps.db, linkId));
          this.endRoom(linkId, room);
        }
      },
      onGone: () => {
        if (room.host !== socket) return;
        room.host = null;
        room.phase = 'idle';
        for (const phone of room.phones.values()) send(phone, { t: 'host', online: false });
        this.dropIfEmpty(linkId, room);
      },
    };
  }

  private async enterPhone(socket: WebSocket, token: string) {
    const started = ++this.seq;
    const found = await repo.findPhone(this.deps.db, hashToken(token), this.deps.now());
    // A socket that closed meanwhile must not push out a newer one.
    if (!found || socket.readyState !== socket.OPEN) return null;
    const { linkId, slot } = found;
    if (this.revokedSince(started, linkId, slotKey(linkId, slot))) return null;
    const room = this.room(linkId, found.expiresAt);
    room.phones.get(slot)?.close(LINK_CLOSE.replaced, 'opened elsewhere');
    room.phones.set(slot, socket);
    send(socket, { t: 'ready', role: 'phone', slot, hostOnline: room.host !== null, phase: room.phase });
    this.tellPhones(room);
    return {
      onMessage: (msg: unknown) => {
        const m = phoneMessage.safeParse(msg);
        if (!m.success) return socket.close(LINK_CLOSE.badMessage, 'bad message');
        if (room.phones.get(slot) !== socket) return;
        if (m.data.t === 'frame') {
          if (room.host && room.host.bufferedAmount < MAX_BUFFERED_BYTES)
            this.toHost(room, { ...m.data, slot });
          return;
        }
        this.revoke(slotKey(linkId, slot), repo.deletePhone(this.deps.db, linkId, slot));
        room.phones.delete(slot);
        socket.close(1000, 'left');
        this.tellPhones(room);
        this.dropIfEmpty(linkId, room);
      },
      onGone: () => {
        if (room.phones.get(slot) !== socket) return;
        room.phones.set(slot, null);
        this.tellPhones(room);
        this.dropIfEmpty(linkId, room);
      },
    };
  }

  private room(linkId: string, expiresAt: Date): Room {
    let room = this.rooms.get(linkId);
    if (!room) {
      room = { expiresAt: expiresAt.getTime(), host: null, phones: new Map(), phase: 'idle' };
      this.rooms.set(linkId, room);
    }
    return room;
  }

  private dropIfEmpty(linkId: string, room: Room) {
    if (!room.host && [...room.phones.values()].every((p) => p === null) && this.rooms.get(linkId) === room)
      this.rooms.delete(linkId);
  }

  private endRoom(linkId: string, room: Room) {
    this.rooms.delete(linkId);
    const { host, phones } = room;
    room.host = null;
    room.phones = new Map();
    host?.close(LINK_CLOSE.ended, 'ended');
    for (const phone of phones.values()) phone?.close(LINK_CLOSE.ended, 'ended');
  }

  private beat() {
    const now = this.deps.now().getTime();
    for (const [id, room] of this.rooms) if (room.expiresAt <= now) this.endRoom(id, room);
    // No lookup takes this long (statement timeout).
    const old = performance.now() - REVOKED_KEEP_MS;
    for (const [key, r] of this.revoked) if (r.at < old) this.revoked.delete(key);
    for (const s of this.sockets) {
      if (!this.alive.get(s)) {
        s.terminate();
        continue;
      }
      this.alive.set(s, false);
      if (s.readyState === s.OPEN) s.ping();
    }
  }

  private tellPhones(room: Room) {
    this.toHost(room, { t: 'phones', phones: states(room) });
  }

  private toHost(room: Room, msg: ServerToHost) {
    send(room.host, msg);
  }

  /** Takes a link or a phone away: refused while the row is being deleted, and for lookups that started before it was. */
  private revoke(key: string, deleted: Promise<void>) {
    const mark = (seq: number) => this.revoked.set(key, { seq, at: performance.now() });
    mark(Infinity);
    deleted.then(
      () => mark(++this.seq),
      (err: unknown) => {
        mark(++this.seq);
        this.deps.log.error({ err }, 'camera link write failed');
      },
    );
  }

  private revokedSince(started: number, ...keys: string[]): boolean {
    return keys.some((k) => (this.revoked.get(k)?.seq ?? 0) > started);
  }
}

const slotKey = (linkId: string, slot: PhoneSlot) => `${linkId}:${slot}`;

function states(room: Room): PhoneState[] {
  return [...room.phones].map(([slot, s]) => ({ slot, online: s !== null })).sort((a, b) => a.slot - b.slot);
}

function send(socket: WebSocket | null | undefined, msg: ServerToHost | ServerToPhone) {
  if (socket && socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
}

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/** Token bucket: true while the sender stays under RATE_PER_SECOND (with RATE_BURST spare). */
function bucket(): () => boolean {
  let tokens = RATE_BURST;
  let last = performance.now();
  return () => {
    const t = performance.now();
    tokens = Math.min(RATE_BURST, tokens + ((t - last) / 1000) * RATE_PER_SECOND);
    last = t;
    if (tokens < 1) return false;
    tokens -= 1;
    return true;
  };
}

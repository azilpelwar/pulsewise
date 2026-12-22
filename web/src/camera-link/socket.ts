// CR-4: the socket to the camera-link relay, for both ends. It says hello with its token, reconnects when the network
// drops (the server keeps the link), and stops when the server says the link is over.
import { LINK_CLOSE, type HostMessage, type PhoneMessage } from '@shared/camera-link';

export type LinkEnd = 'ended' | 'removed' | 'replaced' | 'unauthorized' | 'refused';

const FINAL: Record<number, LinkEnd> = {
  [LINK_CLOSE.ended]: 'ended',
  [LINK_CLOSE.removed]: 'removed',
  [LINK_CLOSE.replaced]: 'replaced',
  [LINK_CLOSE.unauthorized]: 'unauthorized',
  [LINK_CLOSE.badMessage]: 'refused',
};
const RETRY_MIN_MS = 500;
const RETRY_MAX_MS = 8000;
/** How long `finish` keeps trying to deliver its message. */
const FINISH_MS = 5 * 60_000;
/** Frames wait nowhere: with this much still unsent, the newest pose is the only one worth sending, and later. */
const MAX_UNSENT_BYTES = 16 * 1024;

export interface LinkSocketOptions<In> {
  hello: Extract<HostMessage | PhoneMessage, { t: 'hello' }>;
  onMessage: (msg: In) => void;
  /** Connected (after the server's `ready`) or waiting to reconnect. */
  onOnline: (online: boolean) => void;
  /** The link is over; no reconnect follows. */
  onEnd: (why: LinkEnd) => void;
  url?: string;
  create?: (url: string) => WebSocket;
}

export function linkSocketUrl(location: Pick<Location, 'protocol' | 'host'> = window.location): string {
  return `${location.protocol === 'https:' ? 'wss' : 'ws'}://${location.host}/api/camera-links/socket`;
}

export class LinkSocket<In extends { t: string }, Out extends HostMessage | PhoneMessage> {
  private ws: WebSocket | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private giveUp: ReturnType<typeof setTimeout> | null = null;
  private delay = RETRY_MIN_MS;
  private done = false;
  private ready = false;
  /** The last message to deliver before closing (see `finish`). */
  private last: Out | null = null;

  constructor(private readonly o: LinkSocketOptions<In>) {
    this.connect();
  }

  /** Sends when connected; returns false (and drops the message) when not. */
  send(msg: Out): boolean {
    const ws = this.ws;
    if (!ws || !this.ready || ws.readyState !== 1) return false;
    if (msg.t === 'frame' && ws.bufferedAmount > MAX_UNSENT_BYTES) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }

  /** Sends one last message, now or as soon as the connection is back, and closes. Tells nobody anything any more. */
  finish(msg: Out): void {
    if (this.done) return;
    if (this.send(msg)) return this.close();
    this.last = msg;
    this.giveUp = setTimeout(() => {
      this.last = null;
      this.close();
    }, FINISH_MS);
  }

  /** Stops for good without ending the link: the same token can connect again. */
  close(): void {
    if (this.last) return; // still delivering
    if (this.giveUp !== null) clearTimeout(this.giveUp);
    this.done = true;
    if (this.timer !== null) clearTimeout(this.timer);
    this.ws?.close();
    this.ws = null;
    this.ready = false;
  }

  private connect() {
    const url = this.o.url ?? linkSocketUrl();
    const ws = (this.o.create ?? ((u: string) => new WebSocket(u)))(url);
    this.ws = ws;
    ws.onopen = () => ws.send(JSON.stringify(this.o.hello));
    ws.onmessage = (e: MessageEvent) => {
      if (this.ws !== ws) return;
      let msg: In;
      try {
        msg = JSON.parse(String(e.data)) as In;
      } catch {
        return;
      }
      if (msg.t === 'ready') {
        this.ready = true;
        this.delay = RETRY_MIN_MS;
        if (this.last) {
          this.send(this.last);
          this.last = null;
          this.close();
          return;
        }
        this.o.onOnline(true);
      }
      if (!this.last) this.o.onMessage(msg);
    };
    ws.onclose = (e: CloseEvent) => {
      if (this.done || this.ws !== ws) return;
      this.ws = null;
      this.ready = false;
      const why = FINAL[e.code];
      if (why) {
        this.done = true;
        if (this.last) {
          this.last = null;
          this.close();
          return;
        }
        this.o.onEnd(why);
        return;
      }
      if (!this.last) this.o.onOnline(false);
      this.timer = setTimeout(() => this.connect(), this.delay);
      this.delay = Math.min(this.delay * 2, RETRY_MAX_MS);
    };
  }
}

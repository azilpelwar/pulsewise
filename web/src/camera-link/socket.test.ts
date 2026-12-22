// @covers Workout, PhoneCamera, camera-link
import { LINK_CLOSE, type PhoneMessage, type ServerToPhone } from '@shared/camera-link';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LinkSocket, linkSocketUrl } from './socket';
import { TestSocket } from './testSocket';

const frame = { t: 'frame', ts: 1, a: 1, n: 0, b: null, p: null } as const;

function make() {
  const o = { onMessage: vi.fn(), onOnline: vi.fn(), onEnd: vi.fn() };
  const link = new LinkSocket<ServerToPhone, PhoneMessage>({
    hello: { t: 'hello', role: 'phone', token: 'tok' },
    ...o,
  });
  return { link, ...o };
}

beforeEach(() => {
  vi.useFakeTimers();
  TestSocket.install();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('LinkSocket', () => {
  it('uses the page’s own host and security', () => {
    expect(linkSocketUrl({ protocol: 'https:', host: 'a.example' })).toBe(
      'wss://a.example/api/camera-links/socket',
    );
    expect(linkSocketUrl({ protocol: 'http:', host: 'localhost:5173' })).toBe(
      'ws://localhost:5173/api/camera-links/socket',
    );
  });

  it('sends the token in the first message, never in the address, and nothing before the server is ready', () => {
    const { link, onOnline } = make();
    const ws = TestSocket.last;
    expect(ws.url).not.toContain('tok');
    ws.open();
    expect(ws.sent).toEqual([{ t: 'hello', role: 'phone', token: 'tok' }]);
    expect(link.send(frame)).toBe(false);
    ws.receive({ t: 'ready' });
    expect(onOnline).toHaveBeenLastCalledWith(true);
    expect(link.send(frame)).toBe(true);
  });

  it('drops poses while the network is behind, but not other messages', () => {
    const { link } = make();
    const ws = TestSocket.last;
    ws.open({});
    ws.bufferedAmount = 100_000;
    expect(link.send(frame)).toBe(false);
    expect(link.send({ t: 'leave' })).toBe(true);
  });

  it('reconnects with growing waits when the network drops, and starts over once connected', () => {
    const { onOnline, onEnd } = make();
    TestSocket.last.open({});
    TestSocket.last.drop();
    expect(onOnline).toHaveBeenLastCalledWith(false);
    vi.advanceTimersByTime(500);
    expect(TestSocket.all).toHaveLength(2);
    TestSocket.last.drop();
    vi.advanceTimersByTime(500);
    expect(TestSocket.all).toHaveLength(2);
    vi.advanceTimersByTime(500);
    expect(TestSocket.all).toHaveLength(3);
    TestSocket.last.open({});
    TestSocket.last.drop();
    vi.advanceTimersByTime(500);
    expect(TestSocket.all).toHaveLength(4);
    expect(onEnd).not.toHaveBeenCalled();
  });

  it.each([
    [LINK_CLOSE.ended, 'ended'],
    [LINK_CLOSE.removed, 'removed'],
    [LINK_CLOSE.replaced, 'replaced'],
    [LINK_CLOSE.unauthorized, 'unauthorized'],
    [LINK_CLOSE.badMessage, 'refused'],
  ])('stops for good on close code %i', (code, why) => {
    const { onEnd } = make();
    TestSocket.last.open({});
    TestSocket.last.drop(code);
    vi.advanceTimersByTime(60_000);
    expect(onEnd).toHaveBeenCalledExactlyOnceWith(why);
    expect(TestSocket.all).toHaveLength(1);
  });

  it('finish() delivers its message after a reconnect, even if closed meanwhile, then stops', () => {
    const { link, onMessage } = make();
    TestSocket.last.open({});
    TestSocket.last.drop();
    onMessage.mockClear();
    link.finish({ t: 'leave' });
    link.close();
    vi.advanceTimersByTime(500);
    const ws = TestSocket.last;
    ws.open({});
    expect(ws.sent.at(-1)).toEqual({ t: 'leave' });
    expect(ws.readyState).toBe(3);
    expect(onMessage).not.toHaveBeenCalled();
    vi.advanceTimersByTime(600_000);
    expect(TestSocket.all).toHaveLength(2);
  });

  it('finish() gives up after a while', () => {
    const { link } = make();
    link.finish({ t: 'leave' });
    for (let i = 0; i < 100; i++) {
      TestSocket.last.drop();
      vi.advanceTimersByTime(8000);
    }
    const n = TestSocket.all.length;
    TestSocket.last.drop();
    vi.advanceTimersByTime(60_000);
    expect(TestSocket.all).toHaveLength(n);
  });

  it('close() stops the retries', () => {
    const { link } = make();
    TestSocket.last.drop();
    link.close();
    vi.advanceTimersByTime(60_000);
    expect(TestSocket.all).toHaveLength(1);
  });
});

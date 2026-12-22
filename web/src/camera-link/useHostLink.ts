import { useCallback, useEffect, useRef, useState } from 'react';
import type { HostMessage, LinkPhase, PhoneSlot, PhoneState, ServerToHost } from '@shared/camera-link';
import { ApiError, api } from '@/api/client';
import { PhoneClock, decodeFrame, type DecodedFrame } from './frames';
import { LinkSocket } from './socket';

export interface PhoneFrame extends DecodedFrame {
  /** On this computer's `performance.now()` clock. */
  tMs: number;
}

interface Stored {
  hostToken: string;
  joinToken: string;
  expiresAt: string;
}

export type HostLinkStatus = 'off' | 'opening' | 'on' | 'reconnecting';

const key = (sessionId: string) => `camera-link:${sessionId}`;

/** This tab's link for the workout, so a reload keeps the phones (sessionStorage, like the sign-in rule in ui.md). */
function stored(sessionId: string): Stored | null {
  try {
    const s = JSON.parse(sessionStorage.getItem(key(sessionId)) ?? 'null') as Stored | null;
    return s && Date.parse(s.expiresAt) > Date.now() ? s : null;
  } catch {
    return null;
  }
}
function store(sessionId: string, link: Stored | null) {
  try {
    if (link) sessionStorage.setItem(key(sessionId), JSON.stringify(link));
    else sessionStorage.removeItem(key(sessionId));
  } catch {
    // storage blocked: a reload then needs a new code
  }
}

/** The phone page's address. The token is after `#`, which browsers never send to a server. */
export const joinUrl = (joinToken: string, origin = window.location.origin) =>
  `${origin}/camera#${joinToken}`;

/**
 * CR-4: the workout screen's side of its phones. `onFrame` runs for every pose a phone sends (never through React
 * state); it is held in a ref, so changing it restarts nothing.
 */
export function useHostLink(sessionId: string, onFrame: (slot: PhoneSlot, frame: PhoneFrame) => void) {
  const [link, setLink] = useState<Stored | null>(() => stored(sessionId));
  const [online, setOnline] = useState(false);
  const [opening, setOpening] = useState(false);
  const [phones, setPhones] = useState<PhoneState[]>([]);
  const [error, setError] = useState<string | null>(null);
  const socketRef = useRef<LinkSocket<ServerToHost, HostMessage> | null>(null);
  const phaseRef = useRef<LinkPhase>('idle');
  const onFrameRef = useRef(onFrame);
  useEffect(() => {
    onFrameRef.current = onFrame;
  });

  useEffect(() => {
    if (!link) return;
    const clocks = new Map<PhoneSlot, PhoneClock>();
    const socket = new LinkSocket<ServerToHost, HostMessage>({
      hello: { t: 'hello', role: 'host', token: link.hostToken },
      onOnline: setOnline,
      onMessage: (msg) => {
        if (msg.t === 'frame') {
          let clock = clocks.get(msg.slot);
          if (!clock) clocks.set(msg.slot, (clock = new PhoneClock()));
          onFrameRef.current(msg.slot, {
            ...decodeFrame(msg),
            tMs: clock.toLocal(msg.ts, performance.now()),
          });
          return;
        }
        setPhones(msg.phones);
        for (const slot of clocks.keys())
          if (!msg.phones.some((p) => p.slot === slot && p.online)) clocks.delete(slot);
        if (msg.t === 'ready') socket.send({ t: 'status', phase: phaseRef.current });
      },
      onEnd: (why) => {
        store(sessionId, null);
        setLink(null);
        if (why === 'replaced') setError('This workout was opened in another tab, which has the phones now.');
        else if (why !== 'ended') setError('The phone link stopped working. Show a new code to go on.');
        else setError('The phone link ran out. Show a new code to go on.');
      },
    });
    socketRef.current = socket;
    return () => {
      socket.close();
      if (socketRef.current === socket) socketRef.current = null;
      setOnline(false);
      setPhones([]);
    };
  }, [link, sessionId]);

  /** Opens a link (or keeps the one there is), so the code can be shown. */
  const open = useCallback(async () => {
    if (link) return;
    setOpening(true);
    setError(null);
    try {
      const { hostToken, joinToken, expiresAt } = await api.createCameraLink();
      const next = { hostToken, joinToken, expiresAt };
      store(sessionId, next);
      setLink(next);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'The phone link could not be opened.');
    } finally {
      setOpening(false);
    }
  }, [link, sessionId]);

  const remove = useCallback((slot: PhoneSlot) => {
    socketRef.current?.send({ t: 'remove', slot });
  }, []);

  /**
   * The workout is over: phones turn their cameras off and the code stops working. Delivered once the connection is
   * back when it is down right now (as long as the page is open).
   */
  const end = useCallback(() => {
    socketRef.current?.finish({ t: 'end' });
    store(sessionId, null);
    setLink(null);
  }, [sessionId]);

  const setPhase = useCallback((phase: LinkPhase) => {
    if (phaseRef.current === phase) return;
    phaseRef.current = phase;
    socketRef.current?.send({ t: 'status', phase });
  }, []);

  const status: HostLinkStatus = !link ? (opening ? 'opening' : 'off') : online ? 'on' : 'reconnecting';
  return {
    status,
    url: link ? joinUrl(link.joinToken) : null,
    phones,
    error,
    open,
    remove,
    end,
    setPhase,
  };
}

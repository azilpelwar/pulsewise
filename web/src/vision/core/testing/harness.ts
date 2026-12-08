// Test helpers that drive a SetSession with synthetic frames.
import type { SessionEvent, SetSession } from '../setFlow';
import type { Frame } from './synth';

/** Feed every frame (with its `paused` flag, when set) to the session and collect all events in order. */
export function runSession(session: SetSession, frames: readonly Frame[]): SessionEvent[] {
  const events: SessionEvent[] = [];
  for (const f of frames)
    events.push(...session.update({ tMs: f.tMs, pose: f.pose, paused: f.paused }).events);
  return events;
}

export function ofType<T extends SessionEvent['type']>(events: readonly SessionEvent[], type: T) {
  return events.filter((e): e is Extract<SessionEvent, { type: T }> => e.type === type);
}

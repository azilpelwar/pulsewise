// Extra camera angles (CR-4): the messages between a workout screen (host), the server's relay and up to two phones.
// Read by the API (src/modules/camera-link) and by web/ (alias @shared). Only body-point numbers travel: there is no
// message that could carry a picture.

/** A workout takes at most this many phones beside its own camera. */
export const MAX_PHONES = 2;
export type PhoneSlot = 1 | 2;

/** MediaPipe Pose landmarks per person. */
export const FRAME_LANDMARKS = 33;
/** x, y and visibility per landmark, as integers in thousandths. */
export const FRAME_VALUES = FRAME_LANDMARKS * 3;
export const FRAME_SCALE = 1000;
/** Landmarks may lie outside the picture; anything further than this is not a pose (thousandths). */
export const FRAME_COORD_MIN = -2000;
export const FRAME_COORD_MAX = 3000;

/** One processed video frame of a phone. */
export interface LinkFrame {
  /** The phone's own monotonic clock, ms. Only differences between frames mean anything to the host. */
  ts: number;
  /** Frame width / height. */
  a: number;
  /** People in view (0-2). */
  n: number;
  /** Average brightness in thousandths, or null when not measured. */
  b: number | null;
  /** The first person's landmarks: x, y, visibility per landmark (FRAME_VALUES integers), or null when nobody is in view. */
  p: number[] | null;
}

/** What the workout screen is doing, so a phone can say what to do. */
export const LINK_PHASES = ['idle', 'setup', 'calibrating', 'counting', 'ended'] as const;
export type LinkPhase = (typeof LINK_PHASES)[number];

export interface PhoneState {
  slot: PhoneSlot;
  online: boolean;
}

export type HostMessage =
  | { t: 'hello'; role: 'host'; token: string }
  | { t: 'status'; phase: LinkPhase }
  | { t: 'remove'; slot: PhoneSlot }
  | { t: 'end' };

export type PhoneMessage =
  { t: 'hello'; role: 'phone'; token: string } | ({ t: 'frame' } & LinkFrame) | { t: 'leave' };

export type ServerToHost =
  | { t: 'ready'; role: 'host'; phones: PhoneState[] }
  | { t: 'phones'; phones: PhoneState[] }
  | ({ t: 'frame'; slot: PhoneSlot } & LinkFrame);

export type ServerToPhone =
  | { t: 'ready'; role: 'phone'; slot: PhoneSlot; hostOnline: boolean; phase: LinkPhase }
  | { t: 'host'; online: boolean }
  | { t: 'status'; phase: LinkPhase };

/** WebSocket close codes of the relay (4000-4999 are the application's own). */
export const LINK_CLOSE = {
  /** A message that is not in the protocol. */
  badMessage: 4400,
  /** Unknown, expired or removed token. */
  unauthorized: 4401,
  /** The workout removed this phone. */
  removed: 4403,
  /** No hello in time. */
  helloTimeout: 4408,
  /** The same token connected again; the newer connection stays. */
  replaced: 4409,
  /** The workout ended the link, or it expired. */
  ended: 4410,
  tooMany: 4429,
} as const;

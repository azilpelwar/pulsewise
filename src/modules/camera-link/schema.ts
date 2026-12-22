import { z } from 'zod';
import {
  FRAME_COORD_MAX,
  FRAME_COORD_MIN,
  FRAME_SCALE,
  FRAME_VALUES,
  LINK_PHASES,
} from '../../../shared/camera-link.js';

/** 256 random bits, base64url. */
const token = z.string().regex(/^[A-Za-z0-9_-]{43}$/);

export const createResponse = z.object({
  /** Keeps the workout screen's side of the link. Never leaves that browser. */
  hostToken: z.string(),
  /** Goes into the QR code. */
  joinToken: z.string(),
  maxPhones: z.number().int(),
  expiresAt: z.string(),
});

export const joinBody = z.object({ joinToken: token });
export const joinResponse = z.object({
  phoneToken: z.string(),
  slot: z.union([z.literal(1), z.literal(2)]),
  expiresAt: z.string(),
});

const landmarkValues = z
  .array(z.number().int().min(FRAME_COORD_MIN).max(FRAME_COORD_MAX))
  .length(FRAME_VALUES)
  .refine((v) => v.every((n, i) => i % 3 !== 2 || (n >= 0 && n <= FRAME_SCALE)), 'visibility out of range');

export const hello = z.object({ t: z.literal('hello'), role: z.enum(['host', 'phone']), token });

export const hostMessage = z.discriminatedUnion('t', [
  z.object({ t: z.literal('status'), phase: z.enum(LINK_PHASES) }),
  z.object({ t: z.literal('remove'), slot: z.union([z.literal(1), z.literal(2)]) }),
  z.object({ t: z.literal('end') }),
]);

export const phoneMessage = z.discriminatedUnion('t', [
  z.object({
    t: z.literal('frame'),
    ts: z.number().min(0).max(1e12),
    a: z.number().min(0.2).max(5),
    n: z.number().int().min(0).max(2),
    b: z.number().int().min(0).max(FRAME_SCALE).nullable(),
    p: landmarkValues.nullable(),
  }),
  z.object({ t: z.literal('leave') }),
]);

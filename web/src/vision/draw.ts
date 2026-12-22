// Canvas drawing over the video (FR-9: never through React state). Mirroring happens only here (D-28): the core
// and the model always see the unmirrored frame; a front-camera "mirror" view flips x when drawing.
import { LM, VISIBILITY_MIN, type Pose } from './core';
import type { Ghost } from './core';
import type { Palette } from '@/design/tokens';

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Where a `videoW`x`videoH` picture lands inside a `boxW`x`boxH` box with `object-fit: contain`. */
export function containRect(videoW: number, videoH: number, boxW: number, boxH: number): Rect {
  if (videoW <= 0 || videoH <= 0 || boxW <= 0 || boxH <= 0) return { x: 0, y: 0, w: boxW, h: boxH };
  const scale = Math.min(boxW / videoW, boxH / videoH);
  const w = videoW * scale;
  const h = videoH * scale;
  return { x: (boxW - w) / 2, y: (boxH - h) / 2, w, h };
}

/** Normalised (0..1) point to canvas pixels inside `rect`, flipping x when `mirror`. */
export function toCanvas(p: { x: number; y: number }, rect: Rect, mirror: boolean): { x: number; y: number } {
  const nx = mirror ? 1 - p.x : p.x;
  return { x: rect.x + nx * rect.w, y: rect.y + p.y * rect.h };
}

/** MediaPipe's body connections (face detail left out: the exercises need shoulders down). */
export const POSE_BONES: ReadonlyArray<readonly [number, number]> = [
  [LM.leftShoulder, LM.rightShoulder],
  [LM.leftShoulder, LM.leftElbow],
  [LM.leftElbow, LM.leftWrist],
  [LM.rightShoulder, LM.rightElbow],
  [LM.rightElbow, LM.rightWrist],
  [LM.leftShoulder, LM.leftHip],
  [LM.rightShoulder, LM.rightHip],
  [LM.leftHip, LM.rightHip],
  [LM.leftHip, LM.leftKnee],
  [LM.leftKnee, LM.leftAnkle],
  [LM.rightHip, LM.rightKnee],
  [LM.rightKnee, LM.rightAnkle],
  [LM.leftAnkle, LM.leftHeel],
  [LM.leftHeel, LM.leftFootIndex],
  [LM.rightAnkle, LM.rightHeel],
  [LM.rightHeel, LM.rightFootIndex],
];

export interface DrawOptions {
  rect: Rect;
  mirror: boolean;
  palette: Pick<Palette, 'accent' | 'accentText' | 'card'>;
}

/** Clears the canvas (the whole backing store, whatever transform is set). */
export function clearCanvas(ctx: CanvasRenderingContext2D): void {
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
  ctx.restore();
}

function line(ctx: CanvasRenderingContext2D, a: { x: number; y: number }, b: { x: number; y: number }) {
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
}

/** The live skeleton: bones and joints whose visibility is at least 0.5 (FR-10), on a light outline so it reads on any video. */
export function drawPose(
  ctx: CanvasRenderingContext2D,
  pose: Pose,
  { rect, mirror, palette }: DrawOptions,
): void {
  const pt = (i: number) => {
    const l = pose[i];
    return l && l.visibility >= VISIBILITY_MIN ? toCanvas(l, rect, mirror) : null;
  };
  ctx.lineCap = 'round';
  for (const [stroke, width] of [
    [palette.card, 6],
    [palette.accent, 3],
  ] as const) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    for (const [a, b] of POSE_BONES) {
      const pa = pt(a);
      const pb = pt(b);
      if (pa && pb) line(ctx, pa, pb);
    }
  }
  for (const i of Object.values(LM)) {
    const p = pt(i);
    if (!p) continue;
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = palette.card;
    ctx.fill();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 3, 0, Math.PI * 2);
    ctx.fillStyle = palette.accent;
    ctx.fill();
  }
}

/** The target-pose ghost from `buildGhost` (joints in normalised image coordinates), dashed so it reads as a guide. */
export function drawGhost(
  ctx: CanvasRenderingContext2D,
  ghost: Ghost,
  { rect, mirror, palette }: DrawOptions,
): void {
  ctx.save();
  ctx.lineCap = 'round';
  ctx.setLineDash([8, 6]);
  ctx.lineWidth = 3;
  ctx.strokeStyle = palette.accentText;
  for (const [a, b] of ghost.bones) {
    line(ctx, toCanvas(ghost.joints[a], rect, mirror), toCanvas(ghost.joints[b], rect, mirror));
  }
  ctx.restore();
}

export interface FailingJointMark {
  /** Normalised image coordinates of the joint. */
  point: { x: number; y: number };
  /** The cue text: colour is never the only signal (FR-16). */
  label: string;
}

/**
 * Joints involved in a rule that is failing right now: a danger-coloured marker and a text label beside it that
 * repeats the cue. Labels stay inside the picture and are nudged apart so they do not overlap.
 */
export function drawFailingJoints(
  ctx: CanvasRenderingContext2D,
  marks: readonly FailingJointMark[],
  {
    rect,
    mirror,
    palette,
    labels = true,
  }: {
    rect: Rect;
    mirror: boolean;
    palette: Pick<Palette, 'danger' | 'card'>;
    /** False on a picture too small for text; the main picture and the cue line carry the words. */
    labels?: boolean;
  },
): void {
  ctx.save();
  ctx.font = '500 14px Inter, system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  const PAD = 6;
  const BOX_H = 24;
  const taken: { x: number; y: number; w: number }[] = [];
  for (const m of marks) {
    const p = toCanvas(m.point, rect, mirror);
    // Marker: a danger ring with a solid centre, on a card-coloured halo so it reads on any video.
    ctx.beginPath();
    ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
    ctx.lineWidth = 6;
    ctx.strokeStyle = palette.card;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 11, 0, Math.PI * 2);
    ctx.lineWidth = 3;
    ctx.strokeStyle = palette.danger;
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(p.x, p.y, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = palette.danger;
    ctx.fill();

    if (!labels) continue;
    const boxW = ctx.measureText(m.label).width + 2 * PAD;
    let x = p.x + 16;
    if (x + boxW > rect.x + rect.w) x = p.x - 16 - boxW;
    x = Math.min(Math.max(x, rect.x + 2), rect.x + rect.w - boxW - 2);
    let y = p.y - BOX_H / 2;
    while (taken.some((t) => x < t.x + t.w && t.x < x + boxW && Math.abs(y - t.y) < BOX_H + 2))
      y += BOX_H + 4;
    y = Math.min(Math.max(y, rect.y + 2), rect.y + rect.h - BOX_H - 2);
    taken.push({ x, y, w: boxW });
    ctx.fillStyle = palette.card;
    ctx.fillRect(x, y, boxW, BOX_H);
    ctx.fillStyle = palette.danger;
    ctx.fillRect(x, y, 3, BOX_H); // a hairline edge in the danger colour; the words carry the meaning
    ctx.fillText(m.label, x + PAD + 2, y + BOX_H / 2);
  }
  ctx.restore();
}

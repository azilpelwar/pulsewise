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

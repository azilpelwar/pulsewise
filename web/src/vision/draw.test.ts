// @covers vision-core
import { describe, expect, it, vi } from 'vitest';
import { LM, type Landmark } from './core';
import { buildGhost } from './core';
import { containRect, drawFailingJoints, drawGhost, drawPose, toCanvas } from './draw';

describe('draw', () => {
  it('letterboxes the video the way object-fit: contain does', () => {
    expect(containRect(1280, 720, 800, 800)).toEqual({ x: 0, y: (800 - 450) / 2, w: 800, h: 450 });
    expect(containRect(1280, 720, 1600, 600)).toEqual({
      x: (1600 - 1066.6666666666667) / 2,
      y: 0,
      w: 1066.6666666666667,
      h: 600,
    });
    expect(containRect(0, 0, 300, 200)).toEqual({ x: 0, y: 0, w: 300, h: 200 });
  });

  it('mirrors only when drawing: x flips, y never does', () => {
    const rect = { x: 10, y: 20, w: 100, h: 50 };
    expect(toCanvas({ x: 0.25, y: 0.5 }, rect, false)).toEqual({ x: 35, y: 45 });
    expect(toCanvas({ x: 0.25, y: 0.5 }, rect, true)).toEqual({ x: 85, y: 45 });
  });

  it('draws only landmarks that are visible (FR-10) and never mutates the pose', () => {
    const pose: Landmark[] = Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, z: 0, visibility: 0.1 }));
    pose[LM.leftShoulder] = { x: 0.4, y: 0.3, z: 0, visibility: 0.9 };
    pose[LM.leftHip] = { x: 0.4, y: 0.6, z: 0, visibility: 0.9 };
    const before = JSON.stringify(pose);
    const ctx = {
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(),
      arc: vi.fn(),
      fill: vi.fn(),
      lineCap: '',
      lineWidth: 0,
      strokeStyle: '',
      fillStyle: '',
    } as unknown as CanvasRenderingContext2D;
    drawPose(ctx, pose, {
      rect: { x: 0, y: 0, w: 100, h: 100 },
      mirror: true,
      palette: { accent: '#2563eb', accentText: '#2563eb', card: '#fff' },
    });
    // One visible bone (shoulder-hip), drawn as outline + line, and two joint dots (outline + fill each).
    expect(vi.mocked(ctx.moveTo)).toHaveBeenCalledTimes(2);
    expect(vi.mocked(ctx.moveTo).mock.calls[0]).toEqual([60, 30]); // mirrored x: 1 - 0.4
    expect(vi.mocked(ctx.arc)).toHaveBeenCalledTimes(4);
    expect(JSON.stringify(pose)).toBe(before);
  });

  it('draws ghost skeleton and failing joints with labels', () => {
    const calls: string[] = [];
    const texts: [string, number, number][] = [];
    const fills: string[] = [];
    const lineDash: number[][] = [];
    const ctx = {
      save: vi.fn(),
      restore: vi.fn(),
      beginPath: vi.fn(),
      moveTo: vi.fn(),
      lineTo: vi.fn(),
      stroke: vi.fn(() => void calls.push('stroke')),
      arc: vi.fn(),
      fill: vi.fn(() => void fills.push(ctx.fillStyle as string)),
      fillRect: vi.fn(),
      measureText: vi.fn((t: string) => ({ width: t.length * 7 })),
      fillText: vi.fn((t: string, x: number, y: number) => void texts.push([t, x, y])),
      setLineDash: vi.fn((d: number[]) => void lineDash.push(d)),
      lineCap: '',
      lineWidth: 0,
      strokeStyle: '',
      fillStyle: '',
      font: '',
      textBaseline: '',
    } as unknown as CanvasRenderingContext2D;
    const palette = {
      accent: '#2563eb',
      accentText: '#1d4ed8',
      card: '#ffffff',
      danger: '#b91c1c',
      text: '#14161a',
    };
    const rect = { x: 0, y: 0, w: 200, h: 100 };

    // The ghost: dashed accent outline, one stroke per bone, mirrored x when drawing only.
    const ghost = buildGhost({
      segments: { upperArm: 0.12, forearm: 0.11, torso: 0.21, thigh: 0.16, shin: 0.154 },
      keyframe: { torsoLean: 10, hip: 120, knee: 100 },
      anchor: { x: 0.5, y: 0.5 },
    });
    drawGhost(ctx, ghost, { rect, mirror: false, palette });
    expect(vi.mocked(ctx.stroke)).toHaveBeenCalledTimes(ghost.bones.length);
    expect(lineDash[0]!.length).toBeGreaterThan(0);

    // Failing joints: a danger-coloured marker and a text label that repeats the cue (never colour alone).
    drawFailingJoints(
      ctx,
      [
        { point: { x: 0.25, y: 0.5 }, label: 'Chest up' },
        { point: { x: 0.9, y: 0.2 }, label: 'Heels down' },
      ],
      { rect, mirror: true, palette },
    );
    expect(fills).toContain(palette.danger);
    expect(texts.map((t) => t[0])).toEqual(['Chest up', 'Heels down']);
    // Mirrored x: 1 - 0.25 = 0.75 of 200 px (the label sits beside that point), and every label stays inside the
    // picture, even next to the edge.
    expect(Math.abs(texts[0]![1] - 150)).toBeLessThan(100);
    for (const [label, x] of texts) {
      expect(x).toBeGreaterThanOrEqual(0);
      expect(x + label.length * 7).toBeLessThanOrEqual(rect.w);
    }
  });
});

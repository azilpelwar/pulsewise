// @covers vision-core
import { describe, expect, it, vi } from 'vitest';
import { LM, type Landmark } from './core';
import { containRect, drawPose, toCanvas } from './draw';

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
});

import { averageBrightness } from '@/vision/core';

/**
 * Average brightness (0..1) of the video, from a tiny downscaled copy, at most every `everyMs` (FR-12 lighting item).
 * Reads pixels in memory only: nothing is stored or sent. Returns null when it cannot be measured (the item then
 * passes).
 */
export function createBrightnessSampler(everyMs = 500) {
  let canvas: HTMLCanvasElement | null = null;
  let last: number | null = null;
  let at = -Infinity;
  return (video: HTMLVideoElement, nowMs: number): number | null => {
    if (nowMs - at < everyMs) return last;
    at = nowMs;
    try {
      canvas ??= Object.assign(document.createElement('canvas'), { width: 32, height: 18 });
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (!ctx) return (last = null);
      ctx.drawImage(video, 0, 0, 32, 18);
      last = averageBrightness(ctx.getImageData(0, 0, 32, 18).data);
    } catch {
      last = null;
    }
    return last;
  };
}

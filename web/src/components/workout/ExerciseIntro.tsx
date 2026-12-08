import { useEffect, useRef, type ReactNode } from 'react';
import type { ExerciseDefinition, Keyframe } from '@shared/exercises';
import { getPalette, type ThemeName } from '@/design/tokens';
import { buildGhost, type Ghost } from '@/vision/core';
import { drawGhost, clearCanvas } from '@/vision/draw';

/** One loop of the demo: top, down to the bottom keyframe, back up. */
export const DEMO_CYCLE_MS = 4000;

/** Default proportions in frame heights (FR-39: the demo uses default proportions, not the user's). */
const DEFAULT_SEGMENTS = { upperArm: 0.12, forearm: 0.11, torso: 0.21, thigh: 0.16, shin: 0.154 };
const KEYS = ['torsoLean', 'hip', 'knee', 'shoulder', 'elbow'] as const;

/** The keyframe the demo shows `tMs` into the loop: top at 0, bottom at half a cycle, smooth in between. */
export function demoKeyframe(def: ExerciseDefinition, tMs: number): Keyframe {
  const phase = (((tMs % DEMO_CYCLE_MS) + DEMO_CYCLE_MS) % DEMO_CYCLE_MS) / DEMO_CYCLE_MS;
  const w = (1 - Math.cos(2 * Math.PI * phase)) / 2;
  const { top, bottom } = def.keyframes;
  const out: Keyframe = {};
  for (const k of KEYS) {
    const a = top[k];
    const b = bottom[k];
    if (a === undefined && b === undefined) continue;
    out[k] = (a ?? b!) + ((b ?? a!) - (a ?? b!)) * w;
  }
  return out;
}

/** The demo figure at `tMs`, centred in the picture and pinned by the exercise's anchor joint. */
export function demoGhost(def: ExerciseDefinition, tMs: number, aspect: number): Ghost {
  const base = { segments: DEFAULT_SEGMENTS, anchorJoint: def.anchor, aspect };
  // Centre the whole figure once, from the top keyframe, so the pinned joint never moves while the limbs do.
  const probe = buildGhost({ ...base, keyframe: def.keyframes.top, anchor: { x: 0, y: 0 } });
  const pts = Object.values(probe.joints);
  const cx = (Math.min(...pts.map((p) => p.x)) + Math.max(...pts.map((p) => p.x))) / 2;
  const cy = (Math.min(...pts.map((p) => p.y)) + Math.max(...pts.map((p) => p.y))) / 2;
  return buildGhost({ ...base, keyframe: demoKeyframe(def, tMs), anchor: { x: 0.5 - cx, y: 0.5 - cy } });
}

const VIEW_TEXT: Record<ExerciseDefinition['view'], string> = {
  side: 'Side view: turn sideways to the camera so your whole body is in the picture.',
};

const W = 320;
const H = 240;

function GhostDemo({ def }: { def: ExerciseDefinition }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const theme: ThemeName =
      document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light';
    const palette = getPalette(theme);
    const dpr = window.devicePixelRatio || 1;
    canvas.width = W * dpr;
    canvas.height = H * dpr;
    const frame = (tMs: number) => {
      clearCanvas(ctx);
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      drawGhost(ctx, demoGhost(def, tMs, W / H), {
        rect: { x: 0, y: 0, w: W, h: H },
        mirror: false,
        palette,
      });
    };
    // Reduced motion: one still frame (the bottom position), no loop.
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      frame(DEMO_CYCLE_MS / 2);
      return;
    }
    let id = 0;
    let start: number | null = null;
    const tick = (now: number) => {
      start ??= now;
      frame(now - start);
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, [def]);
  return (
    <canvas
      ref={ref}
      role="img"
      aria-label={`Animated demonstration of ${def.name}: the target pose moves between the start and the lowest position`}
      className="aspect-[4/3] w-full rounded-ds-md border border-ds-border bg-ds-canvas"
    />
  );
}

/** FR-39: before the first set of an exercise: the movement as a looping ghost, the camera view, 2-3 form points. */
export function ExerciseIntro({
  exercise,
  children,
}: {
  exercise: ExerciseDefinition;
  children?: ReactNode;
}) {
  return (
    <div className="space-y-4">
      <h2 className="text-lg font-medium tracking-tight text-ds-text">Get ready: {exercise.name}</h2>
      <GhostDemo def={exercise} />
      <p className="text-sm text-ds-muted">{VIEW_TEXT[exercise.view]}</p>
      <div>
        <p className="text-[13px] font-medium text-ds-muted">Key form points</p>
        <ul aria-label="Key form points" className="mt-1 list-disc space-y-1 pl-5 text-[15px] text-ds-text">
          {exercise.formPoints.map((p) => (
            <li key={p}>{p}</li>
          ))}
        </ul>
      </div>
      {children}
    </div>
  );
}

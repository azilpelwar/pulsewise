import type { PhoneSlot, PhoneState } from '@shared/camera-link';
import { getPalette, type Palette } from '@/design/tokens';
import type { PhoneFrame } from '@/camera-link/useHostLink';
import { clearCanvas, containRect, drawFailingJoints, drawGhost, drawPose } from '@/vision/draw';
import type { FrameResult } from './setEngine';
import type { ViewState } from './multiView';

/** Draws a phone's skeleton (its video never leaves the phone) with the target pose and the joints to fix. */
export function drawInset(
  canvas: HTMLCanvasElement,
  frame: Pick<PhoneFrame, 'pose' | 'aspect'>,
  result: FrameResult,
  show: { skeleton: boolean; ghost: boolean },
  palette: Palette = getPalette(
    document.documentElement.getAttribute('data-theme') === 'dark' ? 'dark' : 'light',
  ),
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const dpr = window.devicePixelRatio || 1;
  const w = Math.round(canvas.clientWidth * dpr);
  const h = Math.round(canvas.clientHeight * dpr);
  if (canvas.width !== w || canvas.height !== h) {
    canvas.width = w;
    canvas.height = h;
  }
  clearCanvas(ctx);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const rect = containRect(frame.aspect, 1, canvas.clientWidth, canvas.clientHeight);
  const draw = { rect, mirror: false, palette };
  if (show.ghost && result.ghost) drawGhost(ctx, result.ghost, draw);
  if (frame.pose && show.skeleton) drawPose(ctx, frame.pose, draw);
  if (show.skeleton && result.failing.length)
    drawFailingJoints(ctx, result.failing, { ...draw, labels: false });
}

/** Small pictures of what each connected phone sees, over the main camera. `canvasRef` hands each canvas out for drawing. */
export function PhoneInsets({
  phones,
  views,
  canvasRef,
}: {
  phones: PhoneState[];
  views: ViewState[];
  canvasRef: (slot: PhoneSlot, el: HTMLCanvasElement | null) => void;
}) {
  const online = phones.filter((p) => p.online);
  if (!online.length) return null;
  return (
    <div className="pointer-events-none absolute left-3 top-3 z-10 flex flex-col gap-3">
      {online.map(({ slot }) => {
        const view = views.find((v) => v.id === slot);
        return (
          <figure
            key={slot}
            className={`w-44 overflow-hidden rounded-ds-md border bg-ds-card ${view?.lead ? 'border-ds-accent' : 'border-ds-border'}`}
          >
            <canvas ref={(el) => canvasRef(slot, el)} aria-hidden="true" className="h-44 w-full" />
            <figcaption className="border-t border-ds-border px-2 py-1 text-[13px] font-medium text-ds-text">
              Phone {slot}
              {view?.lead ? ' · counting' : view?.front ? ' · checking form' : ''}
            </figcaption>
          </figure>
        );
      })}
    </div>
  );
}

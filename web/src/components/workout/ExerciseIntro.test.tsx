// @covers Workout, exercises, vision-core
import { render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { getExercise } from '@shared/exercises';
import { DEMO_CYCLE_MS, ExerciseIntro, demoGhost, demoKeyframe } from './ExerciseIntro';

afterEach(() => vi.restoreAllMocks());

function stubCanvas() {
  const moves: [number, number][] = [];
  const ctx = new Proxy(
    {},
    {
      get: (_t, key) =>
        key === 'moveTo' ? (x: number, y: number) => moves.push([x, y]) : key === 'canvas' ? {} : vi.fn(),
      set: () => true,
    },
  ) as unknown as CanvasRenderingContext2D;
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(ctx as never);
  return moves;
}

describe('ExerciseIntro', () => {
  it('shows the exercise intro', () => {
    stubCanvas();
    const squat = getExercise('squat')!;
    render(
      <ExerciseIntro exercise={squat}>
        <button type="button">Start camera</button>
      </ExerciseIntro>,
    );
    expect(screen.getByRole('heading', { name: /Bodyweight squat/ })).toBeInTheDocument();
    // The required camera view and 2-3 form points, as text (FR-39).
    expect(screen.getByText(/Side view/)).toBeInTheDocument();
    const points = within(screen.getByRole('list', { name: 'Key form points' })).getAllByRole('listitem');
    expect(points.length).toBeGreaterThanOrEqual(2);
    expect(points.length).toBeLessThanOrEqual(3);
    expect(points.map((p) => p.textContent)).toEqual(squat.formPoints);
    // The animated demonstration is an image with a text name, and the actions are the caller's.
    expect(
      screen.getByRole('img', { name: /Animated demonstration of Bodyweight squat/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start camera' })).toBeInTheDocument();
  });

  it('loops the ghost demo through the exercise keyframes', () => {
    const squat = getExercise('squat')!;
    const k = (t: number) => demoKeyframe(squat, t);
    expect(k(0)).toEqual(squat.keyframes.top);
    expect(k(DEMO_CYCLE_MS / 2)).toEqual(squat.keyframes.bottom);
    expect(k(DEMO_CYCLE_MS)).toEqual(squat.keyframes.top); // and round again
    const mid = k(DEMO_CYCLE_MS / 4);
    expect(mid.knee).toBeLessThan(squat.keyframes.top.knee!);
    expect(mid.knee).toBeGreaterThan(squat.keyframes.bottom.knee!);
    // Default proportions: the hip stays where it is anchored while the knee moves.
    const a = demoGhost(squat, 0, 4 / 3);
    const b = demoGhost(squat, DEMO_CYCLE_MS / 2, 4 / 3);
    expect(a.joints.hip).toEqual(b.joints.hip);
    expect(a.joints.knee).not.toEqual(b.joints.knee);
  });

  it('draws different frames as time passes', () => {
    const moves = stubCanvas();
    const queue: FrameRequestCallback[] = [];
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation((cb) => queue.push(cb));
    vi.spyOn(window, 'cancelAnimationFrame').mockImplementation(() => undefined);
    render(<ExerciseIntro exercise={getExercise('squat')!} />);
    queue.shift()!(0);
    const first = moves.splice(0);
    queue.shift()!(DEMO_CYCLE_MS / 2);
    const later = moves.splice(0);
    expect(first.length).toBeGreaterThan(0);
    expect(later).not.toEqual(first);
  });

  it('works for a hold exercise and says what the view means', () => {
    stubCanvas();
    render(<ExerciseIntro exercise={getExercise('plank')!} />);
    expect(screen.getByRole('heading', { name: /Forearm plank/ })).toBeInTheDocument();
    expect(screen.getByText(/turn sideways to the camera/i)).toBeInTheDocument();
  });
});

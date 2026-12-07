// @covers vision-core
import { describe, expect, it } from 'vitest';
import { LM } from './pose';
import { SetupChecker, averageBrightness, type SetupStatus } from './setupCheck';
import { getExercise } from '@shared/exercises';
import { frameTimes, greyFrame, horizontalPose, standingPose, withVisibility } from './testing/synth';

const REQUIRED = [LM.leftShoulder, LM.rightShoulder, LM.leftHip, LM.rightHip, LM.leftKnee, LM.leftAnkle];
const ALL_REQUIRED = [
  LM.leftShoulder,
  LM.rightShoulder,
  LM.leftElbow,
  LM.rightElbow,
  LM.leftWrist,
  LM.rightWrist,
  LM.leftHip,
  LM.rightHip,
  LM.leftKnee,
  LM.rightKnee,
  LM.leftAnkle,
  LM.rightAnkle,
];
const make = (orientation: 'side' | 'front' = 'side') =>
  new SetupChecker({ requiredLandmarks: REQUIRED, orientation });
const item = (s: SetupStatus, id: string) => s.items.find((i) => i.id === id)!;

describe('SetupChecker', () => {
  it('passes only after 1.5 s of all items', () => {
    const c = make();
    const pose = standingPose({ view: 'side', heightFrac: 0.7 });
    let status!: SetupStatus;
    for (const t of frameTimes(1000, 1400, 30)) status = c.update({ tMs: t, poses: [pose], brightness: 0.5 });
    expect(status.items).toHaveLength(5);
    expect(status.items.every((i) => i.ok)).toBe(true);
    expect(status.allOk).toBe(true);
    expect(status.passed).toBe(false);
    expect(status.holdMs).toBe(1400);
    status = c.update({ tMs: 2500, poses: [pose], brightness: 0.5 });
    expect(status.holdMs).toBe(1500);
    expect(status.passed).toBe(true);
    // A single failing frame restarts the hold.
    status = c.update({ tMs: 2533, poses: [pose], brightness: 0.01 });
    expect(status.passed).toBe(false);
    status = c.update({ tMs: 2566, poses: [pose], brightness: 0.5 });
    expect(status.holdMs).toBe(0);
    expect(status.passed).toBe(false);

    // Each failing item reports its cue (ST-09.4).
    const good = pose;
    const run = (
      poses: ReturnType<typeof standingPose>[],
      opts?: { brightness?: number; orientation?: 'side' | 'front' },
    ) => make(opts?.orientation).update({ tMs: 0, poses, brightness: opts?.brightness ?? 0.5 });

    const two = run([good, good]);
    expect(item(two, 'one-person')).toMatchObject({ ok: false, cue: 'Ask others to step out of frame' });

    const none = run([]);
    expect(item(none, 'one-person').ok).toBe(false);

    const missing = run([withVisibility(good, [LM.leftAnkle, LM.rightAnkle], 0.2)]);
    expect(item(missing, 'landmarks')).toMatchObject({ ok: false });
    expect(item(missing, 'landmarks').cue).toMatch(/whole body/i);

    expect(item(run([standingPose({ heightFrac: 0.4 })]), 'distance')).toMatchObject({
      ok: false,
      cue: 'Step closer',
    });
    expect(item(run([standingPose({ heightFrac: 0.95 })]), 'distance')).toMatchObject({
      ok: false,
      cue: 'Step back',
    });
    expect(item(run([standingPose({ heightFrac: 0.5 })]), 'distance').ok).toBe(true);
    expect(item(run([standingPose({ heightFrac: 0.9 })]), 'distance').ok).toBe(true);

    const front = standingPose({ view: 'front' });
    expect(item(run([front]), 'orientation')).toMatchObject({
      ok: false,
      cue: 'Turn sideways to the camera',
    });
    expect(item(run([good], { orientation: 'front' }), 'orientation')).toMatchObject({
      ok: false,
      cue: 'Face the camera',
    });
    expect(item(run([front], { orientation: 'front' }), 'orientation').ok).toBe(true);

    expect(item(run([good], { brightness: 0.05 }), 'lighting')).toMatchObject({
      ok: false,
      cue: "It's too dark",
    });
  });

  it('fails when a second person appears', () => {
    const c = make();
    const pose = standingPose({ view: 'side' });
    c.update({ tMs: 0, poses: [pose], brightness: 0.5 });
    const s = c.update({ tMs: 1600, poses: [pose], brightness: 0.5 });
    expect(s.passed).toBe(true);
    const s2 = c.update({ tMs: 1633, poses: [pose, standingPose({ cx: 0.2 })], brightness: 0.5 });
    expect(item(s2, 'one-person').ok).toBe(false);
    expect(s2.allOk).toBe(false);
    expect(s2.passed).toBe(false);
  });

  it('computes average brightness from RGBA pixels', () => {
    expect(averageBrightness(greyFrame(0))).toBeCloseTo(0, 5);
    expect(averageBrightness(greyFrame(255))).toBeCloseTo(1, 5);
    expect(averageBrightness(greyFrame(128))).toBeCloseTo(128 / 255, 3);
  });

  it('side view needs only one full side: a far side at visibility 0.2 still passes setup', () => {
    const far = standingPose({ view: 'side', heightFrac: 0.7, farSideVisibility: 0.2 });
    expect(far[LM.rightKnee]?.visibility).toBe(0.2);
    expect(far[LM.leftKnee]?.visibility).toBe(1);
    const c = new SetupChecker({ requiredLandmarks: ALL_REQUIRED, orientation: 'side' });
    let status!: SetupStatus;
    for (const t of frameTimes(0, 1500, 30)) status = c.update({ tMs: t, poses: [far], brightness: 0.5 });
    expect(status.items.map((i) => [i.id, i.ok])).toEqual([
      ['one-person', true],
      ['landmarks', true],
      ['distance', true],
      ['orientation', true],
      ['lighting', true],
    ]);
    expect(status.passed).toBe(true);
    // Either side will do: hiding the left instead is fine too.
    const nearRight = standingPose({
      view: 'side',
      heightFrac: 0.7,
      farSideVisibility: 0.2,
      farSide: 'left',
    });
    expect(item(make().update({ tMs: 0, poses: [nearRight], brightness: 0.5 }), 'landmarks').ok).toBe(true);
    // But a side with a missing joint on BOTH sides fails.
    const noKnees = withVisibility(far, [LM.leftKnee, LM.rightKnee], 0.2);
    expect(item(make().update({ tMs: 0, poses: [noKnees], brightness: 0.5 }), 'landmarks').ok).toBe(false);
    // Half of each side visible (left ankle, right knee gone) is not "one full side".
    const split = withVisibility(standingPose({ view: 'side' }), [LM.leftAnkle, LM.rightKnee], 0.2);
    expect(item(make().update({ tMs: 0, poses: [split], brightness: 0.5 }), 'landmarks').ok).toBe(false);
  });

  it('distance uses the larger of vertical and horizontal extent, so a plank spanning 70% of the width passes', () => {
    const plank = horizontalPose({ span: 0.7 });
    const c = new SetupChecker({ requiredLandmarks: ALL_REQUIRED, orientation: 'side' });
    const s = c.update({ tMs: 0, poses: [plank], brightness: 0.5 });
    expect(item(s, 'distance')).toMatchObject({ ok: true, cue: null });
    expect(item(s, 'landmarks').ok).toBe(true);
    expect(item(s, 'orientation').ok).toBe(true);
    const run = (span: number, aspect: number) =>
      item(
        new SetupChecker({ requiredLandmarks: ALL_REQUIRED, orientation: 'side', aspect }).update({
          tMs: 0,
          poses: [horizontalPose({ span, footX: 0.1 })],
          brightness: 0.5,
        }),
        'distance',
      );
    expect(run(0.3, 1)).toMatchObject({ ok: false, cue: 'Step closer' });
    expect(run(0.95, 1)).toMatchObject({ ok: false, cue: 'Step back' });
    // Horizontal extent is a fraction of the frame width whatever the aspect (D-28).
    expect(run(0.4, 16 / 9)).toMatchObject({ ok: false, cue: 'Step closer' });
    expect(run(0.7, 16 / 9)).toMatchObject({ ok: true, cue: null });
  });

  it('accepts landmark names from the catalogue as well as indices', () => {
    const c = new SetupChecker({
      requiredLandmarks: getExercise('squat')!.requiredLandmarks,
      orientation: 'side',
    });
    const s = c.update({
      tMs: 0,
      poses: [standingPose({ view: 'side', farSideVisibility: 0.2 })],
      brightness: 0.5,
    });
    expect(item(s, 'landmarks').ok).toBe(true);
  });
});

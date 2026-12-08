// @covers vision-core
import { describe, expect, it } from 'vitest';
import { SetSession } from './setFlow';
import { ofType, runSession } from './testing/harness';
import { LM } from './pose';
import {
  after,
  framesFrom,
  pausedBetween,
  plankPose,
  profile,
  repSteps,
  squatPose,
  withVisibility,
  type Frame,
} from './testing/synth';

const squat = (n: number) => framesFrom(profile(175, repSteps(n, 175, 90)), (k) => squatPose({ knee: k }));
/** `from`..`to` inclusive at 40 ms with no person. */
const absent = (from: number, to: number): Frame[] => {
  const out: Frame[] = [];
  for (let t = from; t <= to; t += 40) out.push({ tMs: t, pose: null });
  return out;
};
const standing = (from: number, to: number): Frame[] => {
  const out: Frame[] = [];
  for (let t = from; t <= to; t += 40) out.push({ tMs: t, pose: squatPose({ knee: 175 }) });
  return out;
};

describe('SetSession', () => {
  it('ends sets on target or 10 s absence', () => {
    // Target reps reached: one set-end, immediately on the last rep; nothing after it.
    const a = new SetSession({ exercise: 'squat', targetReps: 3 });
    const ea = runSession(a, squat(5));
    const ends = ofType(ea, 'set-end');
    expect(ends).toHaveLength(1);
    expect(ends[0]).toMatchObject({ reason: 'target-reps' });
    expect(ofType(ea, 'rep')).toHaveLength(3);
    expect(a.state.status).toBe('ended');
    expect(a.state.endReason).toBe('target-reps');
    expect(a.update({ tMs: 999_999, pose: squatPose({ knee: 90 }) }).events).toEqual([]);

    // Hold target reached.
    const h = new SetSession({ exercise: 'plank', targetHoldMs: 3000 });
    const eh = runSession(
      h,
      framesFrom(profile(180, [{ hold: 5000 }]), () => plankPose(180)),
    );
    expect(ofType(eh, 'set-end')).toHaveLength(1);
    expect(ofType(eh, 'set-end')[0]).toMatchObject({ reason: 'hold-target' });
    expect(ofType(eh, 'set-end')[0]!.summary.holdSeconds).toBe(3);

    // 10 s out of frame: a confirmation request, not an end.
    const s = new SetSession({ exercise: 'squat', targetReps: 10 });
    runSession(s, standing(0, 1000));
    const gone = runSession(s, absent(1040, 11_000)); // first absent frame 1040, so 10 s is at 11 040
    expect(gone).toEqual([]);
    expect(runSession(s, absent(11_040, 11_040))).toEqual([{ type: 'auto-end-prompt', tMs: 11_040 }]);
    expect(s.state.autoEndPending).toBe(true);
    expect(s.state.status).toBe('running');

    // Returning before confirming resumes the set.
    const back = runSession(s, standing(11_080, 11_200));
    expect(ofType(back, 'auto-end-cancelled')).toHaveLength(1);
    expect(s.state.autoEndPending).toBe(false);

    // A second absence prompts again; confirming ends the set.
    runSession(s, absent(11_240, 21_240));
    expect(s.state.autoEndPending).toBe(true);
    const confirmed = s.confirmAutoEnd(21_300);
    expect(ofType(confirmed.events, 'set-end')[0]).toMatchObject({ reason: 'out-of-frame' });
    expect(s.state.status).toBe('ended');
  });

  it('ends on the user pressing End set', () => {
    const s = new SetSession({ exercise: 'squat' });
    runSession(s, squat(2));
    const end = ofType(s.endSet(50_000).events, 'set-end');
    expect(end).toHaveLength(1);
    expect(end[0]).toMatchObject({ reason: 'user' });
    expect(end[0]!.summary.repsDone).toBe(2);
    expect(ofType(s.endSet(50_100).events, 'set-end')).toEqual([]);
  });

  it('counts nothing while tracking is paused and resumes after', () => {
    // squat(4): rep k runs 1000 + 3400 (k-1) .. 1000 + 3400 k ms. Pausing all of rep 2 leaves 3 reps.
    const frames = squat(4);
    expect(ofType(runSession(new SetSession({ exercise: 'squat' }), frames), 'rep')).toHaveLength(4);

    const s = new SetSession({ exercise: 'squat' });
    const out = runSession(s, pausedBetween(frames, 4400, 7800));
    expect(ofType(out, 'rep')).toHaveLength(3);
    expect(s.state.reps).toBe(3);
    expect(ofType(out, 'rep').map((e) => e.count)).toEqual([1, 2, 3]);
  });

  it('counts nothing while the required landmarks are missing', () => {
    const frames = squat(4);
    // No person at all during rep 2.
    const gone = new SetSession({ exercise: 'squat' });
    runSession(
      gone,
      frames.map((f) => (f.tMs >= 4400 && f.tMs < 7800 ? { ...f, pose: null } : f)),
    );
    expect(gone.state.reps).toBe(3);
    // A pose with the required landmarks hidden during rep 3.
    const hidden = new SetSession({ exercise: 'squat' });
    const hide = [LM.leftKnee, LM.rightKnee, LM.leftAnkle, LM.rightAnkle];
    runSession(
      hidden,
      frames.map((f) =>
        f.tMs >= 7800 && f.tMs < 11_200 && f.pose ? { ...f, pose: withVisibility(f.pose, hide, 0) } : f,
      ),
    );
    expect(hidden.state.reps).toBe(3);
  });

  it('does not run hold rules before the hold has started', () => {
    // Sagging from the first frame: the hold timer never starts, so no hold rule may fire.
    const sag = framesFrom(profile(150, [{ hold: 3000 }]), () => plankPose(150));
    const idle = new SetSession({ exercise: 'plank' });
    const out = runSession(idle, sag);
    expect(ofType(out, 'rule')).toEqual([]);
    expect(idle.state.holdState).toBe('idle');
    expect(idle.state.active).toEqual([]);
    // Once the hold runs, sagging for more than 1 s fires.
    const run = new SetSession({ exercise: 'plank' });
    const good = framesFrom(profile(180, [{ hold: 1000 }]), () => plankPose(180));
    const out2 = runSession(run, [...good, ...after(good, sag)]);
    expect(ofType(out2, 'hold-started')).toHaveLength(1);
    expect(ofType(out2, 'rule').map((r) => r.ruleId)).toEqual(['hips_sagging']);
  });

  it('waits for Continue after a stop rule and then counts again', () => {
    const s = new SetSession({ exercise: 'squat' });
    const fast = framesFrom(profile(175, repSteps(1, 175, 90, { ramp: 250 })), (k) => squatPose({ knee: k }));
    const out = runSession(s, fast);
    expect(ofType(out, 'set-paused')).toHaveLength(1);
    expect(s.state.status).toBe('paused');
    const repsAtPause = s.state.reps;
    runSession(s, after(fast, squat(1)));
    expect(s.state.reps).toBe(repsAtPause); // frozen until the user decides
    s.continueSet(200_000);
    expect(s.state.status).toBe('running');
    const slow = after(
      [{ tMs: 200_000, pose: null }],
      framesFrom(profile(175, repSteps(2, 175, 90)), (k) => squatPose({ knee: k })),
    );
    const resumed = runSession(s, slow);
    expect(ofType(resumed, 'rep')).toHaveLength(2);
    expect(ofType(resumed, 'rule')).toEqual([]);
  });
});

// @covers Workout, vision-core
import { describe, expect, it } from 'vitest';
import { LM, type Pose, type SpokenCue } from '@/vision/core';
import { frameTimes, profile, repSteps, squatPose, type Frame } from '@/vision/core/testing/synth';
import { SetEngine, type EngineOptions } from './setEngine';

function make(over: Partial<EngineOptions> = {}) {
  const spoken: SpokenCue[] = [];
  const engine = new SetEngine({
    exerciseId: 'squat',
    aspect: 1,
    repVoice: true,
    speak: (c) => spoken.push(c),
    ...over,
  });
  return { engine, spoken };
}

/** The standing frames used for the setup check and calibration. */
const still = (fromMs: number, ms: number, pose: Pose = squatPose({ knee: 175 })) =>
  frameTimes(fromMs, ms).map((t) => ({ tMs: t, pose }) as Frame);

function run(engine: SetEngine, frames: Frame[]) {
  let last = null as ReturnType<SetEngine['frame']> | null;
  for (const f of frames) last = engine.frame({ tMs: f.tMs, pose: f.pose });
  return last!;
}

/** Frames for n squat reps after a settle, starting at `startMs`. */
function squatReps(startMs: number, n: number): Frame[] {
  const series = profile(175, repSteps(n, 175, 90, { ramp: 700, top: 300, bottom: 200 }), { startMs });
  return series.map((s) => ({ tMs: s.tMs, pose: squatPose({ knee: s.value }) }));
}

describe('SetEngine', () => {
  it('goes setup check, calibration, then counting', () => {
    const { engine } = make();
    expect(engine.snapshot.phase).toBe('idle');
    engine.begin();
    run(engine, still(0, 800));
    expect(engine.snapshot.phase).toBe('setup');
    expect(engine.snapshot.setup?.items).toHaveLength(5);
    run(engine, still(840, 1200)); // 1.5 s of everything ok
    expect(engine.snapshot.phase).toBe('calibrating');
    run(engine, still(2100, 1000));
    expect(engine.snapshot.phase).toBe('calibrating');
    expect(engine.snapshot.calibrationMs).toBeGreaterThan(500);
    run(engine, still(3100, 1500));
    expect(engine.snapshot.phase).toBe('counting');
    expect(engine.snapshot.status).toBe('running');
  });

  it('keeps the setup check failing, with a cue, when nobody is in view', () => {
    const { engine } = make();
    engine.begin();
    run(
      engine,
      frameTimes(0, 2000).map((t) => ({ tMs: t, pose: null })),
    );
    expect(engine.snapshot.phase).toBe('setup');
    expect(engine.snapshot.setup?.allOk).toBe(false);
    expect(engine.snapshot.setup?.items[0]?.cue).toBe('Step into view of the camera');
  });

  it('fails setup item 1 with a cue when a second person is in frame, and pauses counting mid-set', () => {
    const { engine } = make();
    engine.begin();
    const me = squatPose({ knee: 175 });
    const other = squatPose({ knee: 175 });
    for (const t of frameTimes(0, 1000)) engine.frame({ tMs: t, pose: me, poses: [me, other] });
    expect(engine.snapshot.phase).toBe('setup');
    const one = engine.snapshot.setup?.items.find((i) => i.id === 'one-person');
    expect(one).toMatchObject({ ok: false, cue: 'Ask others to step out of frame' });

    // A clean start, counting, then a second person walks in.
    const clean = make().engine;
    clean.begin();
    run(clean, still(0, 4800));
    expect(clean.snapshot.phase).toBe('counting');
    for (const t of frameTimes(4840, 1500)) clean.frame({ tMs: t, pose: me, poses: [me, other] });
    expect(clean.snapshot.status).toBe('paused');
    expect(clean.snapshot.pauseReason).toBe('multiple-people');
  });

  it('counts reps, speaks the numbers and draws a ghost that follows the user', () => {
    const { engine, spoken } = make();
    engine.begin();
    run(engine, still(0, 4800));
    expect(engine.snapshot.phase).toBe('counting');
    let sawGhost = false;
    for (const f of squatReps(4840, 3)) {
      const r = engine.frame({ tMs: f.tMs, pose: f.pose });
      if (r.ghost) {
        sawGhost = true;
        const hip = r.ghost.joints.hip;
        const live = f.pose![LM.leftHip]!;
        expect(hip.x).toBeCloseTo(live.x, 1); // anchored at the live hip (FR-15)
        expect(hip.y).toBeCloseTo(live.y, 1);
      }
    }
    expect(sawGhost).toBe(true);
    expect(engine.snapshot.reps).toBe(3);
    expect(spoken.filter((s) => s.kind === 'rep').map((s) => s.text)).toEqual(['1', '2', '3']);
    expect(engine.angle).not.toBeNull();
    expect(engine.visibility).toBeGreaterThan(0.9);
  });

  it('ends the set at the target reps with a summary', () => {
    const { engine } = make({ targetReps: 2 });
    engine.begin();
    run(engine, still(0, 4800));
    run(engine, squatReps(4840, 3));
    const s = engine.snapshot;
    expect(s.phase).toBe('ended');
    expect(s.endReason).toBe('target-reps');
    expect(s.summary?.repsDone).toBe(2);
  });

  it('ends the set on request with whatever was counted', () => {
    const { engine } = make();
    engine.begin();
    run(engine, still(0, 4800));
    run(engine, squatReps(4840, 1));
    engine.endSet(9000);
    expect(engine.snapshot.phase).toBe('ended');
    expect(engine.snapshot.endReason).toBe('user');
    expect(engine.snapshot.summary?.repsDone).toBe(1);
    // Ending twice changes nothing.
    engine.endSet(9100);
    expect(engine.snapshot.summary?.repsDone).toBe(1);
  });

  it('can end a set before counting started (nothing counted)', () => {
    const { engine } = make();
    engine.begin();
    run(engine, still(0, 500));
    engine.endSet(600);
    expect(engine.snapshot.phase).toBe('ended');
    expect(engine.snapshot.summary?.repsDone).toBe(0);
  });

  it('pauses counting on request', () => {
    const { engine } = make();
    engine.begin();
    run(engine, still(0, 4800));
    engine.pause();
    expect(engine.snapshot.status).toBe('paused');
    expect(engine.snapshot.pauseReason).toBe('manual');
    run(engine, squatReps(4840, 2));
    expect(engine.snapshot.reps).toBe(0);
    engine.resume();
    expect(engine.snapshot.status).toBe('running');
  });

  it('asks before ending when the user is out of frame for 10 s (EC-6) and resumes if they return', () => {
    const { engine } = make();
    engine.begin();
    run(engine, still(0, 4800));
    run(
      engine,
      frameTimes(4840, 10_500).map((t) => ({ tMs: t, pose: null })),
    );
    expect(engine.snapshot.autoEndPending).toBe(true);
    expect(engine.snapshot.pauseReason).toBe('tracking-lost');
    run(engine, still(15_400, 400));
    expect(engine.snapshot.autoEndPending).toBe(false);
    expect(engine.snapshot.status).toBe('running');

    run(
      engine,
      frameTimes(15_900, 10_500).map((t) => ({ tMs: t, pose: null })),
    );
    expect(engine.snapshot.autoEndPending).toBe(true);
    engine.confirmAutoEnd(26_500);
    expect(engine.snapshot.phase).toBe('ended');
    expect(engine.snapshot.endReason).toBe('out-of-frame');
  });

  it('pauses on a stop rule and carries on after Continue', () => {
    const { engine, spoken } = make();
    engine.begin();
    run(engine, still(0, 4800));
    // A very fast drop trips jerky_movement (stop severity).
    const fast = profile(175, [{ hold: 400 }, { ramp: 120, to: 90 }, { hold: 400 }], { startMs: 4840 });
    run(
      engine,
      fast.map((s) => ({ tMs: s.tMs, pose: squatPose({ knee: s.value }) })),
    );
    expect(engine.snapshot.status).toBe('paused');
    expect(engine.snapshot.pauseReason).toBe('stop-rule');
    expect(engine.snapshot.stopCue).toBeTruthy();
    expect(spoken.some((s) => s.interrupt)).toBe(true);
    engine.continueSet(9000);
    expect(engine.snapshot.status).toBe('running');
    expect(engine.snapshot.pauseReason).toBeNull();
  });

  it('mirrors every spoken cue into the cue text', () => {
    const { engine, spoken } = make();
    engine.begin();
    run(engine, still(0, 4800));
    // Heels lifting: a warn cue after the person is counting.
    const series = profile(175, [{ hold: 300 }, { ramp: 900, to: 90 }, { hold: 1500 }], { startMs: 4840 });
    run(
      engine,
      series.map((s) => ({ tMs: s.tMs, pose: squatPose({ knee: s.value, torso: 68 }) })),
    );
    const cues = spoken.filter((s) => s.kind === 'cue');
    expect(cues.length).toBeGreaterThan(0);
    expect(engine.snapshot.cue).toBe(cues.at(-1)!.text);
    expect(engine.snapshot.failing.length).toBeGreaterThan(0);
    expect(engine.snapshot.failing[0]!.cue).toBeTruthy();
  });

  it('can restart a set after cancel, and stop speaking rep numbers on request', () => {
    const { engine, spoken } = make();
    engine.begin();
    run(engine, still(0, 1000));
    engine.cancel();
    expect(engine.snapshot.phase).toBe('idle');
    engine.begin();
    run(engine, still(2000, 4800));
    expect(engine.snapshot.phase).toBe('counting');
    engine.setRepVoice(false);
    run(engine, squatReps(6900, 1));
    expect(spoken.filter((s) => s.kind === 'rep')).toHaveLength(0);
    expect(engine.snapshot.reps).toBe(1);
  });

  it('keeps the same snapshot object while nothing visible changes, so React is not woken per frame', () => {
    const { engine } = make();
    engine.begin();
    run(engine, still(0, 4800));
    const before = engine.snapshot;
    run(engine, still(4840, 800));
    expect(engine.snapshot).toBe(before);
    expect(engine.snapshot.version).toBe(before.version);
    run(engine, squatReps(5700, 1));
    expect(engine.snapshot).not.toBe(before);
    expect(engine.snapshot.version).toBeGreaterThan(before.version);
  });
  it('ends the set after 3 s without movement only after a rep', () => {
    // Standing still before the first rep never ends the set (CR-1.11 EC).
    const { engine } = make({ autoEndStill: true });
    engine.begin();
    run(engine, still(0, 4800));
    expect(engine.snapshot.phase).toBe('counting');
    run(engine, still(4840, 6000));
    expect(engine.snapshot.phase).toBe('counting');
    // One rep, then still: under 3 s keeps counting, 3 s ends it.
    const reps = squatReps(10_900, 1);
    run(engine, reps);
    expect(engine.snapshot.reps).toBe(1);
    const after = reps.at(-1)!.tMs + 40;
    run(engine, still(after, 2500));
    expect(engine.snapshot.phase).toBe('counting');
    run(engine, still(after + 2540, 1000));
    expect(engine.snapshot.phase).toBe('ended');
    expect(engine.snapshot.endCause).toBe('still');
    expect(engine.snapshot.summary?.repsDone).toBe(1);

    // Without the option (voice off) the set never ends by itself.
    const off = make().engine;
    off.begin();
    run(off, still(0, 4800));
    const r = squatReps(4840, 1);
    run(off, r);
    run(off, still(r.at(-1)!.tMs + 40, 5000));
    expect(off.snapshot.phase).toBe('counting');
  });

  it('keeps counting while small movements stay within 10 degrees, and ends on "stop" by voice', () => {
    const { engine } = make({ autoEndStill: true });
    engine.begin();
    run(engine, still(0, 4800));
    const reps = squatReps(4840, 1);
    run(engine, reps);
    // Sway of ±5° around standing for 4 s is not movement: the set ends.
    const t0 = reps.at(-1)!.tMs + 40;
    run(
      engine,
      frameTimes(t0, 4000).map((t, i) => ({ tMs: t, pose: squatPose({ knee: 172 + (i % 2) * 5 }) })),
    );
    expect(engine.snapshot.phase).toBe('ended');

    const voice = make({ autoEndStill: true }).engine;
    voice.begin();
    run(voice, still(0, 4800));
    voice.endSet(5000, 'user', 'voice');
    expect(voice.snapshot.endCause).toBe('voice');
  });

  it('speaks 3, 2, 1 across calibration and Go when counting starts', () => {
    const { engine, spoken } = make({ countdown: true });
    engine.begin();
    run(engine, still(0, 4800));
    expect(engine.snapshot.phase).toBe('counting');
    expect(spoken.filter((s) => s.kind === 'cue').map((s) => s.text)).toEqual(['3', '2', '1', 'Go']);
  });
});

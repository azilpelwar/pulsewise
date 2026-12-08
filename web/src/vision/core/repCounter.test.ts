// @covers vision-core
import { describe, expect, it } from 'vitest';
import { getExercise, type ExerciseId } from '@shared/exercises';
import { RepCounter, PARTIAL_REP_CUE } from './repCounter';
import { SetSession } from './setFlow';
import { ofType, runSession } from './testing/harness';
import {
  bridgePose,
  framesFrom,
  lungePose,
  makeRng,
  profile,
  pushupPose,
  repSteps,
  squatPose,
  after,
  type Frame,
} from './testing/synth';

const REPS_EXERCISES = ['squat', 'pushup', 'lunge', 'glute_bridge'] as const satisfies readonly ExerciseId[];

/** Feed angles at 25 fps (40 ms) and collect the counter's events. */
function feed(counter: RepCounter, angles: number[], startMs = 0) {
  return angles.flatMap((a, i) => counter.update(a, startMs + i * 40));
}
const rep = (n: number, a: number) => Array<number>(n).fill(a);

describe('RepCounter', () => {
  it('counts clean reps exactly for every exercise', () => {
    const N = 5;
    for (const id of REPS_EXERCISES) {
      const def = getExercise(id)!;
      const { down, up } = def.primaryAngle!;
      // Raw angle level: N cosine-eased reps between clear top and bottom values.
      const counter = new RepCounter({ down, up });
      const series = profile(up + 12, repSteps(N, up + 12, down - 12));
      const events = series.flatMap((s) => counter.update(s.value, s.tMs));
      expect(ofType2(events, 'rep'), id).toHaveLength(N);
      expect(ofType2(events, 'partial'), id).toHaveLength(0);
      expect(counter.reps, id).toBe(N);
    }

    // Whole pipeline on synthetic poses: exactly N reps, no rule, no partial, no pause.
    const make: Record<(typeof REPS_EXERCISES)[number], () => Frame[]> = {
      squat: () => framesFrom(profile(175, repSteps(N, 175, 90)), (k) => squatPose({ knee: k })),
      pushup: () => framesFrom(profile(170, repSteps(N, 170, 80)), (e) => pushupPose({ elbow: e })),
      lunge: () => framesFrom(profile(0, repSteps(N, 0, 1)), (d) => lungePose({ depth: d })),
      glute_bridge: () => framesFrom(profile(185, repSteps(N, 185, 120)), (h) => bridgePose({ hip: h })),
    };
    for (const id of REPS_EXERCISES) {
      const session = new SetSession({ exercise: id });
      const events = runSession(session, make[id]());
      expect(ofType(events, 'rep'), id).toHaveLength(N);
      expect(session.state.reps, id).toBe(N);
      expect(ofType(events, 'rule'), id).toEqual([]);
      expect(ofType(events, 'partial-rep'), id).toEqual([]);
      expect(ofType(events, 'set-paused'), id).toEqual([]);
      for (const r of ofType(events, 'rep')) {
        expect(r.rep.rules).toEqual([]);
        expect(r.rep.durationMs).toBeGreaterThan(1500);
        expect(r.rep.maxAngle).toBeGreaterThan(r.rep.minAngle);
      }
    }
  });

  it('debounces state changes over 3 frames', () => {
    const c = new RepCounter({ down: 100, up: 160 });
    // Settle at the top, then a 2-frame dip below the down threshold: no state change.
    feed(c, [...rep(5, 175), ...rep(2, 90), ...rep(5, 175)]);
    expect(c.phase).toBe('top');
    expect(c.reps).toBe(0);
    expect(c.partials).toBe(0);
    // Exactly 3 frames below: bottom.
    feed(c, rep(3, 90), 1000);
    expect(c.phase).toBe('bottom');
    // 2 frames above the up threshold: still bottom, no rep; 3: a rep.
    feed(c, rep(2, 175), 1200);
    expect(c.phase).toBe('bottom');
    expect(c.reps).toBe(0);
    feed(c, rep(3, 175), 1300);
    expect(c.phase).toBe('top');
    expect(c.reps).toBe(1);
    // Chatter around the down threshold never changes state (no double count).
    const chatter = Array.from({ length: 40 }, (_, i) => (i % 2 ? 99 : 101));
    feed(c, [...rep(5, 175), ...chatter, ...rep(5, 175)], 2000);
    expect(c.reps).toBe(1);
  });

  it('never counts reps from noise', () => {
    for (let seed = 1; seed <= 200; seed++) {
      const rng = makeRng(seed);
      const id = REPS_EXERCISES[seed % REPS_EXERCISES.length]!;
      const { down, up } = getExercise(id)!.primaryAngle!;
      const steady = 10 + rng() * 170; // any steady angle, including right on a threshold
      const counter = new RepCounter({ down, up });
      const angles = Array.from({ length: 300 }, () => steady + (rng() * 2 - 1) * 5);
      const events = feed(counter, angles);
      expect(ofType2(events, 'rep'), `seed ${seed} ${id} @${steady.toFixed(1)}`).toHaveLength(0);
      expect(counter.reps).toBe(0);
    }
    // Same through the thresholds themselves.
    for (const id of REPS_EXERCISES) {
      const { down, up } = getExercise(id)!.primaryAngle!;
      for (const steady of [down, up]) {
        const rng = makeRng(steady);
        const counter = new RepCounter({ down, up });
        feed(
          counter,
          Array.from({ length: 500 }, () => steady + (rng() * 2 - 1) * 5),
        );
        expect(counter.reps, `${id} @${steady}`).toBe(0);
      }
    }
  });

  it('logs partial reps and cues once', () => {
    // Counter level: two dips to within 30 degrees of the down threshold that return.
    const c = new RepCounter({ down: 100, up: 160 });
    const events = feed(c, [...rep(5, 175), ...rep(8, 120), ...rep(5, 175), ...rep(8, 125), ...rep(5, 175)]);
    expect(ofType2(events, 'partial').map((e) => e.minAngle)).toEqual([120, 125]);
    expect(c.reps).toBe(0);
    expect(c.partials).toBe(2);
    // A dip that stays further than 30 degrees away is not a partial rep.
    const far = new RepCounter({ down: 100, up: 160 });
    feed(far, [...rep(5, 175), ...rep(8, 140), ...rep(5, 175)]);
    expect(far.partials).toBe(0);

    // Session level: the cue text is attached to the first partial only, and spoken at most once.
    const dip = (to: number) => framesFrom(profile(175, repSteps(1, 175, to)), (k) => squatPose({ knee: k }));
    let frames = dip(120);
    for (let i = 0; i < 2; i++) frames = [...frames, ...after(frames, dip(120))];
    const session = new SetSession({ exercise: 'squat' });
    const out = runSession(session, frames);
    const partials = ofType(out, 'partial-rep');
    expect(partials).toHaveLength(3);
    expect(partials.map((p) => p.cue)).toEqual([PARTIAL_REP_CUE, null, null]);
    expect(PARTIAL_REP_CUE).toBe('Not quite deep enough');
    expect(session.state.reps).toBe(0);
    expect(session.state.partialReps).toBe(3);
    // Spoken exactly once, although shallow_rep fires on the same frames (one cue per frame, the partial first).
    expect(ofType(out, 'speak').filter((s) => s.text === PARTIAL_REP_CUE)).toHaveLength(1);
  });

  it('does not count a phantom rep when the set starts at the bottom', () => {
    // Squat: knee 90 first, then standing -> no rep (only a bridge starts at the bottom).
    const c = new RepCounter({ down: 100, up: 160 });
    expect(ofType2(feed(c, [...rep(10, 90), ...rep(10, 175)]), 'rep')).toHaveLength(0);
    expect(c.reps).toBe(0);
    const session = new SetSession({ exercise: 'squat' });
    const out = runSession(
      session,
      framesFrom(profile(90, [{ hold: 600 }, { ramp: 1200, to: 175 }, { hold: 1500 }]), (k) =>
        squatPose({ knee: k }),
      ),
    );
    expect(ofType(out, 'rep')).toEqual([]);
    expect(session.state.reps).toBe(0);
    // A real rep afterwards still counts.
    const next = runSession(
      session,
      after(
        [{ tMs: 4000, pose: null }],
        framesFrom(profile(175, repSteps(1, 175, 90)), (k) => squatPose({ knee: k })),
      ),
    );
    expect(ofType(next, 'rep')).toHaveLength(1);
    // The bridge starts at the bottom: its first rep counts.
    const bridge = new SetSession({ exercise: 'glute_bridge' });
    const b = runSession(
      bridge,
      framesFrom(profile(120, [{ hold: 600 }, { ramp: 1200, to: 185 }, { hold: 1000 }]), (h) =>
        bridgePose({ hip: h }),
      ),
    );
    expect(ofType(b, 'rep')).toHaveLength(1);
    expect(new RepCounter({ down: 130, up: 165, startsAt: 'bottom' }).phase).toBe('unknown');
  });

  it('counts lunges per side', () => {
    const fronts = ['left', 'right', 'left', 'right', 'left'] as const;
    let frames: Frame[] = [];
    for (const front of fronts) {
      const f = framesFrom(profile(0, repSteps(1, 0, 1)), (d) => lungePose({ depth: d, front }));
      frames = frames.length ? [...frames, ...after(frames, f)] : f;
    }
    const session = new SetSession({ exercise: 'lunge' });
    const out = runSession(session, frames);
    expect(ofType(out, 'rep').map((r) => r.rep.side)).toEqual(['left', 'right', 'left', 'right', 'left']);
    expect(session.state.sides).toEqual({ left: 3, right: 2 });
    expect(session.state.reps).toBe(5);
    expect(ofType(out, 'rule')).toEqual([]);
  });
});

type CounterEvent = ReturnType<RepCounter['update']>[number];
function ofType2<T extends CounterEvent['type']>(events: CounterEvent[], type: T) {
  return events.filter((e): e is Extract<CounterEvent, { type: T }> => e.type === type);
}

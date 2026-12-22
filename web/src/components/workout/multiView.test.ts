// @covers Workout, vision-core
import { describe, expect, it } from 'vitest';
import type { Pose, SpokenCue } from '@/vision/core';
import { frontSquatPose, squatPose } from '@/vision/core/testing/synth';
import { MultiView, type ViewId } from './multiView';
import { SetEngine } from './setEngine';

type Person = { knee: number; depth: number };
type Camera = (p: Person) => Pose | null;
const side: Camera = ({ knee }) => squatPose({ knee });
const front: Camera = ({ depth }) => frontSquatPose({ depth });
const caving: Camera = ({ depth }) => frontSquatPose({ depth, kneeRatio: 1.1 - 0.6 * depth });
const nobody: Camera = () => null;

/** A person doing squats in front of several cameras; `cams` can be changed between runs. */
function scene(cams: Partial<Record<ViewId, Camera>>) {
  const spoken: SpokenCue[] = [];
  const engine = new SetEngine({
    exerciseId: 'squat',
    aspect: 1,
    repVoice: true,
    speak: (c) => spoken.push(c),
  });
  const views = new MultiView();
  let t = 1000;
  const start = () => {
    engine.begin();
    views.use(engine, { exerciseId: 'squat', kneesDown: false });
  };
  const run = (ms: number, person: (sinceMs: number) => Person = () => ({ knee: 175, depth: 0 })) => {
    const from = t;
    for (; t < from + ms; t += 40) {
      const p = person(t - from);
      for (const id of ['main', 1, 2] as const) {
        const cam = cams[id];
        if (cam) views.frame(id, { tMs: t, pose: cam(p), aspect: 1 });
      }
    }
  };
  const PERIOD = 2000;
  const squat = (sinceMs: number): Person => {
    const u = (sinceMs % PERIOD) / PERIOD;
    const depth = (1 - Math.cos(2 * Math.PI * u)) / 2;
    return { knee: 175 - 85 * depth, depth };
  };
  const reps = (n: number) =>
    run(n * PERIOD + 200, (s) => (s >= n * PERIOD ? { knee: 175, depth: 0 } : squat(s)));
  return { cams, engine, views, spoken, start, run, reps, now: () => t };
}

describe('MultiView', () => {
  it('counts from the main camera when there is no phone', () => {
    const s = scene({ main: side });
    s.start();
    s.run(5000);
    s.reps(3);
    expect(s.engine.snapshot).toMatchObject({ phase: 'counting', reps: 3 });
    expect(s.views.lead).toBe('main');
  });

  it('lets a phone at the side count while the computer in front checks the knees', () => {
    const s = scene({ main: caving, 1: side });
    s.start();
    s.run(6000);
    expect(s.views.lead).toBe(1);
    s.reps(3);
    expect(s.engine.snapshot.reps).toBe(3);
    expect(s.views.states(s.now())).toEqual([
      { id: 'main', view: 'front', lead: false, front: true },
      { id: 1, view: 'side', lead: true, front: false },
    ]);
    expect(s.spoken.some((c) => c.text === 'Push your knees out')).toBe(true);
    s.engine.endSet();
    expect(s.engine.snapshot.summary?.topFormIssue).toBe('knees_caving');
  });

  it('says nothing about knees that stay over the feet', () => {
    const s = scene({ main: side, 1: front });
    s.start();
    s.run(5000);
    s.reps(3);
    expect(s.views.lead).toBe('main');
    s.engine.endSet();
    expect(s.engine.snapshot.reps).toBe(3);
    expect(s.engine.snapshot.summary?.topFormIssue).toBeNull();
  });

  it('hands over when the leading camera loses the person, and the count carries on', () => {
    const s = scene({ main: side, 1: side });
    s.start();
    s.run(5000);
    s.reps(2);
    s.cams.main = nobody;
    s.run(1000);
    expect(s.views.lead).toBe(1);
    expect(s.engine.snapshot.status).toBe('running');
    s.reps(2);
    expect(s.engine.snapshot.reps).toBe(4);
  });

  it('hands over when the leading phone goes silent', () => {
    const s = scene({ main: front, 1: side, 2: side });
    s.start();
    s.run(6000);
    expect(s.views.lead).toBe(1);
    s.reps(1);
    delete s.cams[1];
    s.run(1500);
    expect(s.views.lead).toBe(2);
    s.reps(1);
    expect(s.engine.snapshot.reps).toBe(2);
    expect(s.views.states(s.now()).map((v) => v.id)).toEqual(['main', 2]);
  });

  it('pauses when the only side view goes silent, instead of freezing', () => {
    const s = scene({ main: front, 1: side });
    s.start();
    s.run(6000);
    delete s.cams[1];
    s.run(3000);
    expect(s.engine.snapshot).toMatchObject({ status: 'paused', pauseReason: 'tracking-lost' });
    s.cams[1] = side;
    s.run(2000);
    expect(s.engine.snapshot.status).toBe('running');
  });

  it('never hands a set to a camera that only sees the front', () => {
    const s = scene({ main: side, 1: front });
    s.start();
    s.run(5000);
    s.cams.main = nobody;
    s.run(1500);
    expect(s.views.lead).toBe('main');
    expect(s.engine.snapshot.status).toBe('paused');
  });

  it('starts the next set on the camera that led the last one, and on the computer once that phone is gone', () => {
    const s = scene({ main: front, 1: side });
    s.start();
    s.run(6000);
    s.engine.endSet();
    s.views.use(null);
    expect(s.views.states(s.now()).some((v) => v.lead)).toBe(false);
    s.start();
    expect(s.views.lead).toBe(1);
    s.views.use(null);
    s.views.drop(1);
    s.start();
    expect(s.views.lead).toBe('main');
  });

  /** A set where frames arrive when `arrival` says, each camera on its own (converted) clock. */
  function delayed(lead: Camera, main: Camera, delayOf: (i: number) => number) {
    const s = scene({ main, 1: lead });
    s.start();
    s.run(6000);
    const from = s.now();
    const PERIOD = 1500;
    const at = (ms: number) => {
      const u = Math.min(ms, 5 * PERIOD) / PERIOD;
      const depth = (1 - Math.cos(2 * Math.PI * u)) / 2;
      return { knee: 175 - 85 * depth, depth };
    };
    const events: { arrive: number; order: number; id: ViewId; t: number }[] = [];
    let last = 0;
    for (let i = 0, ms = 0; ms < 5 * PERIOD + 1500; i++, ms += 50) {
      last = Math.max(last, ms + delayOf(i)); // a socket keeps the order
      events.push({ arrive: last, order: i, id: 1, t: ms });
      events.push({ arrive: ms, order: i, id: 'main', t: ms });
    }
    events.sort((a, b) => a.arrive - b.arrive || a.order - b.order);
    for (const e of events) {
      const pose = (e.id === 1 ? lead : main)(at(e.t));
      s.views.frame(e.id, { tMs: from + e.t, pose, aspect: 1 });
    }
    return s.engine.snapshot;
  }

  it('does not read late frames of the leading phone as jerky movement', () => {
    const snap = delayed(side, caving, (i) => (i % 9 === 4 ? 300 : 20));
    expect(snap).toMatchObject({ status: 'running', reps: 5, stopCue: null });
    expect(snap.pauseReason).toBeNull();
  });

  it('survives a stall and the burst after it', () => {
    const snap = delayed(side, front, (i) => (i === 40 || i === 95 ? 900 : 20));
    expect(snap).toMatchObject({ status: 'running', stopCue: null, reps: 5 });
  });

  it('takes a front warning back when that camera goes away', () => {
    const s = scene({ main: side, 1: () => frontSquatPose({ depth: 1, kneeRatio: 0.5 }) });
    s.start();
    s.run(5000);
    s.run(900, (ms) => ({ knee: 175 - Math.min(85, ms / 8), depth: 1 }));
    expect(s.engine.snapshot.failing.map((f) => f.ruleId)).toContain('knees_caving');
    delete s.cams[1];
    s.views.drop(1);
    s.run(200, () => ({ knee: 90, depth: 1 }));
    expect(s.engine.snapshot.failing.map((f) => f.ruleId)).not.toContain('knees_caving');
  });

  it('takes a front warning back while the set is paused', () => {
    let bad = true;
    const s = scene({ main: side, 1: () => frontSquatPose({ depth: 1, kneeRatio: bad ? 0.5 : 1.1 }) });
    s.start();
    s.run(5000);
    s.run(900, (ms) => ({ knee: 175 - Math.min(85, ms / 8), depth: 1 }));
    s.engine.pause();
    bad = false;
    s.run(400, () => ({ knee: 90, depth: 1 }));
    s.engine.resume();
    s.run(100, () => ({ knee: 90, depth: 1 }));
    expect(s.engine.snapshot.failing.map((f) => f.ruleId)).not.toContain('knees_caving');
  });

  it('a phone that joins during the set checks the knees at once', () => {
    const s = scene({ main: side });
    s.start();
    s.run(5000);
    s.cams[1] = caving;
    s.reps(2);
    expect(s.views.states(s.now()).find((v) => v.id === 1)?.front).toBe(true);
    s.engine.endSet();
    expect(s.engine.snapshot.summary?.topFormIssue).toBe('knees_caving');
  });

  it('does not claim to check the front in an exercise without front rules', () => {
    const s = scene({ main: side, 1: front });
    s.engine.begin();
    s.views.use(s.engine, { exerciseId: 'glute_bridge', kneesDown: false });
    s.run(6000);
    expect(s.engine.snapshot.phase).toBe('counting');
    expect(s.views.states(s.now()).some((v) => v.front)).toBe(false);
  });

  it('watches without a set: the screen can say what each camera sees', () => {
    const s = scene({ main: side, 2: front });
    s.run(1000);
    expect(s.views.states(s.now())).toEqual([
      { id: 'main', view: 'side', lead: false, front: false },
      { id: 2, view: 'front', lead: false, front: false },
    ]);
  });
});

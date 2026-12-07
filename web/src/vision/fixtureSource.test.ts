// @covers Workout, vision-core
import { describe, expect, it } from 'vitest';
import { SetupChecker, SetSession, missingRequired } from './core';
import { getExercise } from '@shared/exercises';
import { FixtureSource, fixtureEnabled, fixtureReps } from './fixtureSource';

describe('fixtureEnabled', () => {
  it('needs ?landmarkSource=fixture and a dev or e2e build (D-16)', () => {
    expect(fixtureEnabled('?landmarkSource=fixture', { dev: true })).toBe(true);
    expect(fixtureEnabled('?landmarkSource=fixture', { e2e: '1' })).toBe(true);
    expect(fixtureEnabled('?landmarkSource=fixture', { dev: false, e2e: undefined })).toBe(false);
    expect(fixtureEnabled('?landmarkSource=camera', { dev: true })).toBe(false);
    expect(fixtureEnabled('', { dev: true })).toBe(false);
  });

  it('reads the rep count from ?fixtureReps, bounded', () => {
    expect(fixtureReps('?landmarkSource=fixture&fixtureReps=4')).toBe(4);
    expect(fixtureReps('?fixtureReps=0')).toBe(3);
    expect(fixtureReps('?fixtureReps=999')).toBe(3);
    expect(fixtureReps('')).toBe(3);
  });
});

describe('FixtureSource', () => {
  it('stands still until motion starts, and passes the setup check for every exercise', async () => {
    for (const id of ['squat', 'pushup', 'lunge', 'glute_bridge', 'plank'] as const) {
      const def = getExercise(id)!;
      const source = await FixtureSource.create(id);
      const checker = new SetupChecker({ requiredLandmarks: def.requiredLandmarks, orientation: def.view });
      let passed = false;
      for (let t = 0; t <= 2200; t += 40) {
        const pose = source.poseAt(t);
        expect(pose).not.toBeNull();
        expect(missingRequired(pose!, def.requiredLandmarks), id).toEqual([]);
        passed = checker.update({ tMs: t, poses: [pose!] }).passed;
      }
      expect(passed, `${id} setup check`).toBe(true);
    }
  });

  it('performs the requested number of squat reps once motion starts', async () => {
    const source = await FixtureSource.create('squat', { reps: 3 });
    const session = new SetSession({ exercise: 'squat' });
    source.startMotion(1000);
    let reps = 0;
    let ended = false;
    for (let t = 1000; t < 1000 + 12_000; t += 40) {
      const u = session.update({ tMs: t, pose: source.poseAt(t) });
      reps = u.state.reps;
      ended ||= u.state.status === 'ended';
    }
    expect(reps).toBe(3);
    expect(ended).toBe(false); // it stands still afterwards: the user (or target) ends the set
    // Rep motion never trips a stop rule such as jerky_movement.
    expect(session.state.status).toBe('running');
  });

  it('counts reps for push-up, lunge and glute bridge, and holds a plank', async () => {
    for (const id of ['pushup', 'lunge', 'glute_bridge'] as const) {
      const source = await FixtureSource.create(id, { reps: 2 });
      const session = new SetSession({ exercise: id });
      source.startMotion(0);
      for (let t = 0; t < 14_000; t += 40) session.update({ tMs: t, pose: source.poseAt(t) });
      expect(session.state.reps, id).toBe(2);
      expect(session.state.status, id).toBe('running');
    }
    const plank = await FixtureSource.create('plank', { reps: 1 });
    const session = new SetSession({ exercise: 'plank' });
    plank.startMotion(0);
    for (let t = 0; t < 8000; t += 40) session.update({ tMs: t, pose: plank.poseAt(t) });
    expect(session.state.holdMs).toBeGreaterThan(4000);
    expect(session.state.status).toBe('running');
  });

  it('can leave the frame: poseAt is null while absent', async () => {
    const source = await FixtureSource.create('squat');
    source.setAbsent(true);
    expect(source.poseAt(0)).toBeNull();
    source.setAbsent(false);
    expect(source.poseAt(0)).not.toBeNull();
  });
});

// @covers vision-core
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { summariseSet, toSetLogBody } from './setSummary';
import { SetSession } from './setFlow';
import { ofType, runSession } from './testing/harness';
import { after, framesFrom, lungePose, profile, repSteps, squatPose } from './testing/synth';

describe('summariseSet', () => {
  it('summarises a set', () => {
    const s = summariseSet({
      exerciseId: 'squat',
      mode: 'reps',
      reps: [
        { durationMs: 2000, minAngle: 92.5, maxAngle: 171, rules: ['shallow_rep'] },
        { durationMs: 2400, minAngle: 88, maxAngle: 170, rules: ['forward_lean', 'heels_lifting'] },
        { durationMs: 2200, minAngle: 90, maxAngle: 172, rules: ['forward_lean'] },
      ],
      partialReps: 2,
      ruleFirings: [
        { ruleId: 'shallow_rep', tMs: 1000 },
        { ruleId: 'forward_lean', tMs: 5000 },
        { ruleId: 'heels_lifting', tMs: 5100 },
        { ruleId: 'forward_lean', tMs: 9000 },
      ],
    });
    expect(s.repsDone).toBe(3);
    expect(s.partialReps).toBe(2);
    expect(s.avgRepMs).toBe(2200);
    expect(s.reps).toHaveLength(3);
    expect(s.reps[1]).toEqual({
      durationMs: 2400,
      minAngle: 88,
      maxAngle: 170,
      rules: ['forward_lean', 'heels_lifting'],
    });
    expect(s.topFormIssue).toBe('forward_lean');
    expect(s.repsLeft).toBeNull();
    expect(s.repsRight).toBeNull();
    expect(s.holdSeconds).toBe(0);

    // Ties go to the issue that fired first; no firings -> no issue; no reps -> no average.
    expect(
      summariseSet({
        exerciseId: 'squat',
        mode: 'reps',
        reps: [],
        partialReps: 0,
        ruleFirings: [
          { ruleId: 'heels_lifting', tMs: 10 },
          { ruleId: 'forward_lean', tMs: 20 },
        ],
      }).topFormIssue,
    ).toBe('heels_lifting');
    const empty = summariseSet({
      exerciseId: 'squat',
      mode: 'reps',
      reps: [],
      partialReps: 0,
      ruleFirings: [],
    });
    expect(empty.topFormIssue).toBeNull();
    expect(empty.avgRepMs).toBeNull();

    // Lunges carry the per-side split; holds carry whole seconds.
    const lunge = summariseSet({
      exerciseId: 'lunge',
      mode: 'reps',
      reps: [],
      partialReps: 0,
      ruleFirings: [],
      sides: { left: 3, right: 2 },
    });
    expect([lunge.repsLeft, lunge.repsRight]).toEqual([3, 2]);
    const hold = summariseSet({
      exerciseId: 'plank',
      mode: 'hold',
      reps: [],
      partialReps: 0,
      ruleFirings: [],
      holdMs: 45_600,
    });
    expect(hold.holdSeconds).toBe(46);
  });

  it('is what the session hands over when the set ends', () => {
    const session = new SetSession({ exercise: 'squat', targetReps: 3 });
    const out = runSession(
      session,
      framesFrom(profile(175, repSteps(4, 175, 90)), (k) => squatPose({ knee: k })),
    );
    const end = ofType(out, 'set-end');
    expect(end).toHaveLength(1);
    expect(end[0]!.summary.repsDone).toBe(3);
    expect(end[0]!.summary.reps).toHaveLength(3);
    expect(end[0]!.summary.avgRepMs).toBeGreaterThan(1500);
  });

  it("keeps a partial rep's rules out of the next full rep", () => {
    // A dip to 120 (shallow_rep fires, partial) then one full rep to 90: the full rep has no rules.
    const dip = framesFrom(profile(175, repSteps(1, 175, 120)), (k) => squatPose({ knee: k }));
    const full = framesFrom(profile(175, repSteps(1, 175, 90)), (k) => squatPose({ knee: k }));
    const session = new SetSession({ exercise: 'squat' });
    const out = runSession(session, [...dip, ...after(dip, full)]);
    expect(ofType(out, 'partial-rep')).toHaveLength(1);
    expect(ofType(out, 'rule').map((r) => r.ruleId)).toEqual(['shallow_rep']);
    const reps = ofType(out, 'rep');
    expect(reps).toHaveLength(1);
    expect(reps[0]!.rep.rules).toEqual([]);
    expect(session.summary().reps[0]!.rules).toEqual([]);
  });

  it('produces exactly the docs/API.md set-log body', () => {
    // The POST /api/sessions/:id/sets request, written from docs/API.md (strict: no extra keys). The limits are
    // copied from src/modules/sessions/schema.ts (setLogBody); web does not import server files (Node-side zod
    // schema pulling server modules), so keep the two in step.
    const ruleId = z.enum([
      'forward_lean',
      'heels_lifting',
      'shallow_rep',
      'hips_sagging',
      'hips_piking',
      'head_dropping',
      'torso_leaning',
      'knee_past_toes',
      'over_arching',
      'hips_too_high',
      'jerky_movement',
    ]);
    const count = z.number().int().min(0).max(200);
    const setLog = z
      .object({
        exerciseId: z.enum(['squat', 'pushup', 'lunge', 'glute_bridge', 'plank']),
        setNumber: z.number().int().min(1).max(5),
        targetReps: z.number().int().min(3).max(20).optional(),
        targetSeconds: z.number().int().min(10).max(90).optional(),
        repsDone: count,
        repsLeft: count.nullable(),
        repsRight: count.nullable(),
        partialReps: count,
        holdSeconds: z.number().int().min(0).max(600),
        avgRepMs: z.number().min(0).max(60_000),
        topFormIssue: ruleId.nullable(),
        reps: z
          .array(
            z
              .object({
                durationMs: z.number().min(0),
                minAngle: z.number().min(0).max(360),
                maxAngle: z.number().min(0).max(360),
                rules: z.array(ruleId).max(12),
              })
              .strict(),
          )
          .max(200),
        rpe: z.number().int().min(1).max(10),
        pain: z.enum(['none', 'mild_discomfort', 'pain']),
      })
      .strict();

    const lunge = new SetSession({ exercise: 'lunge', targetReps: 4 });
    const lungeOut = runSession(
      lunge,
      framesFrom(profile(0, repSteps(4, 0, 1)), (d) => lungePose({ depth: d })),
    );
    const summary = ofType(lungeOut, 'set-end')[0]!.summary;
    expect(summary.reps.length).toBeGreaterThan(0);
    expect(summary.reps[0]).toHaveProperty('side'); // the summary keeps the side for the UI ...
    const body = toSetLogBody(summary, { setNumber: 1, targetReps: 4, rpe: 6, pain: 'none' });
    expect(setLog.parse(body)).toEqual(body); // ... the API body does not
    expect(Object.keys(body.reps[0]!).sort()).toEqual(['durationMs', 'maxAngle', 'minAngle', 'rules']);

    // Reps set without reps and hold set: zeros, no nulls where the API has a number.
    const none = summariseSet({
      exerciseId: 'squat',
      mode: 'reps',
      reps: [],
      partialReps: 1,
      ruleFirings: [],
    });
    const noneBody = toSetLogBody(none, { setNumber: 2, targetReps: 8, rpe: 3, pain: 'mild_discomfort' });
    expect(setLog.parse(noneBody)).toEqual(noneBody);
    expect(noneBody).toMatchObject({ holdSeconds: 0, avgRepMs: 0, repsLeft: null, repsRight: null });
    const plank = summariseSet({
      exerciseId: 'plank',
      mode: 'hold',
      reps: [],
      partialReps: 0,
      ruleFirings: [{ ruleId: 'hips_sagging', tMs: 5 }],
      holdMs: 31_400,
    });
    const plankBody = toSetLogBody(plank, { setNumber: 1, targetSeconds: 30, rpe: 7, pain: 'none' });
    expect(setLog.parse(plankBody)).toEqual(plankBody);
    expect(plankBody).toMatchObject({ holdSeconds: 31, topFormIssue: 'hips_sagging', reps: [] });
    expect(plankBody).not.toHaveProperty('targetReps');
  });

  it('clamps a long rep, a long hold and oversized counts so the API accepts the body', () => {
    const setLog = z.object({
      exerciseId: z.string(),
      setNumber: z.number().int().min(1).max(5),
      targetReps: z.number().int().min(3).max(20).optional(),
      targetSeconds: z.number().int().min(10).max(90).optional(),
      repsDone: z.number().int().min(0).max(200),
      repsLeft: z.number().int().min(0).max(200).nullable(),
      repsRight: z.number().int().min(0).max(200).nullable(),
      partialReps: z.number().int().min(0).max(200),
      holdSeconds: z.number().int().min(0).max(600),
      avgRepMs: z.number().int().min(0).max(60_000), // copied from src/modules/sessions/schema.ts
      topFormIssue: z.string().nullable(),
      reps: z
        .array(
          z.object({
            durationMs: z.number().min(0).max(600_000),
            minAngle: z.number(),
            maxAngle: z.number(),
            rules: z.array(z.string()),
          }),
        )
        .max(200),
      rpe: z.number().int().min(1).max(10),
      pain: z.enum(['none', 'mild_discomfort', 'pain']),
    });
    const slow = summariseSet({
      exerciseId: 'squat',
      mode: 'reps',
      reps: [{ durationMs: 70_000, minAngle: 90, maxAngle: 170, rules: [] }],
      partialReps: 250,
      ruleFirings: [],
    });
    const slowBody = toSetLogBody(slow, { setNumber: 1, targetReps: 5, rpe: 5, pain: 'none' });
    expect(slow.avgRepMs).toBe(70_000);
    expect(slowBody.avgRepMs).toBe(60_000);
    expect(slowBody.partialReps).toBe(200);
    expect(setLog.safeParse(slowBody).success).toBe(true);

    const many = summariseSet({
      exerciseId: 'squat',
      mode: 'reps',
      reps: Array.from({ length: 230 }, () => ({ durationMs: 2000, minAngle: 90, maxAngle: 170, rules: [] })),
      partialReps: 0,
      ruleFirings: [],
    });
    const manyBody = toSetLogBody(many, { setNumber: 1, targetReps: 5, rpe: 5, pain: 'none' });
    expect(manyBody.reps).toHaveLength(200);
    expect(manyBody.repsDone).toBe(200);
    expect(setLog.safeParse(manyBody).success).toBe(true);

    const hold = summariseSet({
      exerciseId: 'plank',
      mode: 'hold',
      reps: [],
      partialReps: 0,
      ruleFirings: [],
      holdMs: 700_000,
    });
    const holdBody = toSetLogBody(hold, { setNumber: 1, targetSeconds: 30, rpe: 5, pain: 'none' });
    expect(hold.holdSeconds).toBe(700);
    expect(holdBody.holdSeconds).toBe(600);
    expect(setLog.safeParse(holdBody).success).toBe(true);
  });
});

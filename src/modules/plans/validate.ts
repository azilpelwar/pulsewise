/**
 * Plan validation and repair (FR-27, FR-28, FR-31, LLM-1). Runs on every plan before it is stored, whatever
 * produced it (a model, or the template): the model's answer is untrusted.
 *
 * Structural problems (wrong week or session count, too many blocks, unknown exercise, wrong target kind, a number
 * outside the FR-31 bounds) cannot be repaired honestly: `validatePlan` throws and the caller uses the template.
 * The one thing it repairs is week-over-week progression: a target that moves more than 20% from the same
 * exercise in the same session one week earlier is pulled to the nearest allowed value (D-33).
 */
import { getExercise } from '../../../shared/exercises/index.js';
import type { PlanInput, PlanOutput } from '../coach/schemas.js';
import type { PlanBlock, PlanWeeks } from './schema.js';

export class PlanInvalidError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'PlanInvalidError';
  }
}

const inRange = (n: unknown, lo: number, hi: number): n is number =>
  typeof n === 'number' && Number.isInteger(n) && n >= lo && n <= hi;

const targetOf = (b: PlanBlock): number => (b.targetSeconds ?? b.targetReps) as number;

/** Allowed range for a target one week after `prev`: within 20% (integer maths), then the FR-31 bounds. */
export function progressionRange(prev: number, hold: boolean): [number, number] {
  const [min, max] = hold ? [10, 90] : [3, 20];
  const lo = Math.max(min, Math.ceil((prev * 4) / 5));
  const hi = Math.min(max, Math.floor((prev * 6) / 5));
  // prev is in bounds, so lo <= prev <= hi always holds.
  return [lo, hi];
}

/** Returns the plan weeks in FR-27 shape (sessions get their `index`), repaired; throws PlanInvalidError. */
export function validatePlan(out: PlanOutput, input: PlanInput): PlanWeeks {
  const maxBlocks = Math.max(1, Math.floor(input.sessionMinutes / 5));
  if (out.weeks.length !== 4) throw new PlanInvalidError('a plan has exactly 4 weeks');
  const weeks: PlanWeeks = out.weeks.map((w, wi) => {
    if (w.week !== wi + 1) throw new PlanInvalidError('weeks must be numbered 1..4');
    if (w.sessions.length !== input.daysPerWeek) throw new PlanInvalidError('wrong number of sessions');
    return {
      week: w.week,
      sessions: w.sessions.map((s, index) => {
        if (s.blocks.length < 1 || s.blocks.length > maxBlocks)
          throw new PlanInvalidError('block count does not fit the session length');
        return { index, blocks: s.blocks.map((b) => checkBlock(b)) };
      }),
    };
  });
  // Progression: repair week by week against the already repaired previous week.
  for (let w = 1; w < weeks.length; w++) {
    weeks[w]!.sessions.forEach((s, i) => {
      const prevBlocks = weeks[w - 1]!.sessions[i]!.blocks;
      const used = new Set<PlanBlock>();
      for (const b of s.blocks) {
        const prev = prevBlocks.find((p) => p.exerciseId === b.exerciseId && !used.has(p));
        if (!prev) continue;
        used.add(prev);
        const hold = b.targetSeconds !== undefined;
        const [lo, hi] = progressionRange(targetOf(prev), hold);
        const fixed = Math.min(hi, Math.max(lo, targetOf(b)));
        if (hold) b.targetSeconds = fixed;
        else b.targetReps = fixed;
      }
    });
  }
  return weeks;
}

function checkBlock(b: PlanBlock): PlanBlock {
  const ex = getExercise(b.exerciseId);
  if (!ex) throw new PlanInvalidError('unknown exercise');
  if (!inRange(b.sets, 1, 5) || !inRange(b.restSeconds, 30, 180))
    throw new PlanInvalidError('sets or rest out of bounds');
  const hold = ex.mode === 'hold';
  if (hold) {
    if (b.targetReps !== undefined || !inRange(b.targetSeconds, 10, 90))
      throw new PlanInvalidError('hold target out of bounds');
    return {
      exerciseId: b.exerciseId,
      sets: b.sets,
      targetSeconds: b.targetSeconds,
      restSeconds: b.restSeconds,
    };
  }
  if (b.targetSeconds !== undefined || !inRange(b.targetReps, 3, 20))
    throw new PlanInvalidError('reps target out of bounds');
  return { exerciseId: b.exerciseId, sets: b.sets, targetReps: b.targetReps, restSeconds: b.restSeconds };
}

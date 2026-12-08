// Set summary (SPEC FR-22): rep count, partial reps, average rep duration, per-rep min/max angle and rules, top form
// issue. Field names match the POST set-log body in docs/API.md; toSetLogBody() builds exactly that body.
import type { ExerciseId, RuleId } from '@shared/exercises';

/** One completed rep (FR-22). */
export interface RepRecord {
  durationMs: number;
  minAngle: number;
  maxAngle: number;
  /** Rules that fired during the rep. */
  rules: RuleId[];
  /** Lunge only. Not part of the API rep item. */
  side?: 'left' | 'right';
}

export interface SetSummaryInput {
  exerciseId: ExerciseId;
  mode: 'reps' | 'hold';
  reps: readonly RepRecord[];
  partialReps: number;
  /** Every rule firing in the set, in order (also those not tied to a rep). */
  ruleFirings: readonly { ruleId: RuleId; tMs: number }[];
  /** Lunge: reps per side. */
  sides?: { left: number; right: number } | null;
  /** Hold exercises: time held, ms. */
  holdMs?: number;
}

export interface SetSummary {
  exerciseId: ExerciseId;
  repsDone: number;
  partialReps: number;
  repsLeft: number | null;
  repsRight: number | null;
  /** Whole seconds; 0 for reps exercises (docs/API.md). */
  holdSeconds: number;
  /** Rounded to whole ms; null with no reps. */
  avgRepMs: number | null;
  reps: RepRecord[];
  /** The rule that fired most often; ties go to the one that fired first. */
  topFormIssue: RuleId | null;
}

export function summariseSet(input: SetSummaryInput): SetSummary {
  const reps = input.reps.map((r) => ({ ...r, rules: [...r.rules] }));
  const counts = new Map<RuleId, number>();
  for (const f of input.ruleFirings) counts.set(f.ruleId, (counts.get(f.ruleId) ?? 0) + 1);
  let top: RuleId | null = null;
  let best = 0;
  for (const [id, n] of counts) {
    // Map keeps first-fired order, so a tie keeps the earlier rule.
    if (n > best) {
      best = n;
      top = id;
    }
  }
  return {
    exerciseId: input.exerciseId,
    repsDone: reps.length,
    partialReps: input.partialReps,
    repsLeft: input.sides ? input.sides.left : null,
    repsRight: input.sides ? input.sides.right : null,
    holdSeconds: input.mode === 'hold' ? Math.round((input.holdMs ?? 0) / 1000) : 0,
    avgRepMs: reps.length ? Math.round(reps.reduce((s, r) => s + r.durationMs, 0) / reps.length) : null,
    reps,
    topFormIssue: top,
  };
}

/** What the screen adds to a summary to log the set (docs/API.md POST /api/sessions/:id/sets). */
export interface SetLogMeta {
  /** 1-5. */
  setNumber: number;
  /** Reps exercises (3-20). Give exactly one of targetReps / targetSeconds. */
  targetReps?: number;
  /** Hold exercises (10-90). */
  targetSeconds?: number;
  /** 1-10. */
  rpe: number;
  pain: 'none' | 'mild_discomfort' | 'pain';
}

export interface SetLogBody {
  exerciseId: ExerciseId;
  setNumber: number;
  targetReps?: number;
  targetSeconds?: number;
  repsDone: number;
  repsLeft: number | null;
  repsRight: number | null;
  partialReps: number;
  holdSeconds: number;
  /** 0 when the set has no reps. */
  avgRepMs: number;
  topFormIssue: RuleId | null;
  reps: { durationMs: number; minAngle: number; maxAngle: number; rules: RuleId[] }[];
  rpe: number;
  pain: SetLogMeta['pain'];
}

const clamp = (n: number, max: number) => Math.min(max, Math.max(0, n));

/**
 * The POST set-log request body: the summary's API fields plus the screen's, without the UI-only rep `side`.
 * Values are clamped to the server's limits (docs/API.md: avgRepMs <= 60000, holdSeconds <= 600, counts <= 200,
 * reps <= 200 items) so a long rep or hold never makes the API reject, and so lose, a finished set.
 */
export function toSetLogBody(summary: SetSummary, meta: SetLogMeta): SetLogBody {
  return {
    exerciseId: summary.exerciseId,
    setNumber: meta.setNumber,
    ...(meta.targetReps !== undefined ? { targetReps: meta.targetReps } : {}),
    ...(meta.targetSeconds !== undefined ? { targetSeconds: meta.targetSeconds } : {}),
    repsDone: clamp(summary.repsDone, 200),
    repsLeft: summary.repsLeft === null ? null : clamp(summary.repsLeft, 200),
    repsRight: summary.repsRight === null ? null : clamp(summary.repsRight, 200),
    partialReps: clamp(summary.partialReps, 200),
    holdSeconds: clamp(summary.holdSeconds, 600),
    avgRepMs: clamp(summary.avgRepMs ?? 0, 60_000),
    topFormIssue: summary.topFormIssue,
    reps: summary.reps.slice(0, 200).map((r) => ({
      durationMs: r.durationMs,
      minAngle: r.minAngle,
      maxAngle: r.maxAngle,
      rules: [...r.rules],
    })),
    rpe: meta.rpe,
    pain: meta.pain,
  };
}

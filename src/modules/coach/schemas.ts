/**
 * Coach input and output schemas (SPEC.md LLM-1..3, FR-28..FR-35).
 *
 * Inputs carry only numbers and enums (AB-2): no free text can reach a prompt. Outputs are what a provider may
 * return; every model answer is parsed with these schemas before anything else sees it. zod strips unknown keys;
 * out-of-range numbers, oversized strings and markup are rejected (the chain then retries once and falls through).
 * Clamping to the FR-31 recommendation rules is a later slice (ST-08) and runs on top of these validated outputs.
 */
import { z } from 'zod';

export const EXERCISE_IDS = ['squat', 'pushup', 'lunge', 'glute_bridge', 'plank'] as const;
export const ExerciseId = z.enum(EXERCISE_IDS);
export type ExerciseId = z.infer<typeof ExerciseId>;

/** FR-5: plank is a hold (seconds), the rest are reps. */
export const exerciseMode = (id: ExerciseId): 'reps' | 'hold' => (id === 'plank' ? 'hold' : 'reps');

export const Experience = z.enum(['beginner', 'returning']);
export const Goal = z.enum(['general_fitness', 'strength', 'mobility']);
export const Pain = z.enum(['none', 'mild_discomfort', 'pain']);
export type Goal = z.infer<typeof Goal>;

/** Rule ids look like `shallow_rep`; the pattern keeps anything but a short identifier out of a prompt. */
export const RuleId = z.string().regex(/^[a-z][a-z0-9_]{0,39}$/);

// ---- Inputs (numbers and enums only) ----

export const PlanInput = z.object({
  experience: Experience,
  goal: Goal,
  daysPerWeek: z.number().int().min(2).max(5),
  sessionMinutes: z.number().int().min(15).max(60),
});
export type PlanInput = z.infer<typeof PlanInput>;

export const NextSetInput = z
  .object({
    exerciseId: ExerciseId,
    setNumber: z.number().int().min(1).max(5),
    targetReps: z.number().int().min(3).max(20).optional(),
    targetSeconds: z.number().int().min(10).max(90).optional(),
    repsDone: z.number().int().min(0).max(200),
    holdSeconds: z.number().min(0).max(600).optional(),
    partialReps: z.number().int().min(0).max(200),
    topFormIssue: RuleId.nullable(),
    /** Reps on which the top form rule fired (from the set's reps array), when known. Not sent to the model. */
    ruleFiredReps: z.number().int().min(0).max(200).optional(),
    rpe: z.number().int().min(1).max(10),
    pain: Pain,
    experience: Experience,
  })
  .refine(
    (v) =>
      exerciseMode(v.exerciseId) === 'hold' ? v.targetSeconds !== undefined : v.targetReps !== undefined,
    {
      message: 'target must match the exercise mode',
    },
  );
export type NextSetInput = z.infer<typeof NextSetInput>;

export const SummarySet = z.object({
  exerciseId: ExerciseId,
  setNumber: z.number().int().min(1).max(5),
  targetReps: z.number().int().min(3).max(20).optional(),
  targetSeconds: z.number().int().min(10).max(90).optional(),
  repsDone: z.number().int().min(0).max(200),
  holdSeconds: z.number().min(0).max(600).optional(),
  partialReps: z.number().int().min(0).max(200),
  topFormIssue: RuleId.nullable(),
  rpe: z.number().int().min(1).max(10),
  pain: Pain,
});
export const SummaryInput = z.object({ sets: z.array(SummarySet).min(1).max(40) });
export type SummaryInput = z.infer<typeof SummaryInput>;

/**
 * CR-3 voice understanding. The one input that carries free text: the transcript of ONE spoken answer to a fixed
 * question. Capped at 200 characters, control and invisible characters removed, never interpolated as instructions
 * (see prompts/understand.ts). The output carries no free text at all, so the model cannot be used as a chatbot.
 */
export const UNDERSTAND_QUESTIONS = ['rpe', 'pain', 'painDetail', 'next'] as const;
export const UnderstandQuestion = z.enum(UNDERSTAND_QUESTIONS);
export const MAX_TRANSCRIPT_CHARS = 200;
export const Transcript = z
  .string()
  .max(MAX_TRANSCRIPT_CHARS * 2)
  // eslint-disable-next-line no-control-regex
  .transform((s) => s.replace(/[\u0000-\u001f\u007f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/g, ' ').trim())
  .pipe(z.string().min(1).max(MAX_TRANSCRIPT_CHARS));
export const UnderstandInput = z.object({
  question: UnderstandQuestion,
  transcript: Transcript,
  exerciseId: ExerciseId.optional(),
});
export type UnderstandInput = z.infer<typeof UnderstandInput>;

/** Body parts a pain answer can name. `other` when a place is named that is not in the list; null when none is. */
export const PAIN_LOCATIONS = [
  'neck',
  'shoulder',
  'upper_back',
  'lower_back',
  'chest',
  'arm',
  'elbow',
  'wrist',
  'hand',
  'hip',
  'groin',
  'thigh',
  'hamstring',
  'knee',
  'calf',
  'shin',
  'ankle',
  'foot',
  'abdomen',
  'head',
  'other',
] as const;
export const PainLocation = z.enum(PAIN_LOCATIONS);
export type PainLocation = z.infer<typeof PainLocation>;

// ---- Outputs (untrusted until parsed) ----

/** Plain text only: no markup, no control characters, and nothing that reads like an instruction to the reader. */
const INJECTION =
  /(ignore|disregard|forget)\s+(all\s+|any\s+|the\s+)?(previous|prior|above|earlier)|system prompt/i;
const plainText = (max: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((s) => !/[<>]/.test(s), 'markup is not allowed')
    // eslint-disable-next-line no-control-regex
    .refine((s) => !/[\u0000-\u001f\u007f]/.test(s), 'control characters are not allowed')
    // zero-width and bidi controls can hide or reorder text
    .refine(
      (s) => !/[\u200b-\u200f\u202a-\u202e\u2066-\u2069]/.test(s),
      'invisible characters are not allowed',
    )
    .refine((s) => !INJECTION.test(s), 'instruction-like text is not allowed');

const Reps = z.number().int().min(3).max(20);
const Seconds = z.number().int().min(10).max(90);
const Rest = z.number().int().min(30).max(180);
/**
 * NextSetOutput numbers only get a wide sanity range. The FR-31 bounds (reps 3-20, hold 10-90, rest 30-180) are
 * ST-08's clamp, which must see out-of-range values to set its clamped flags (AC-9). Plan output keeps strict bounds.
 */
const Sane = z.number().int().min(0).max(1000);

export const PlanBlock = z
  .object({
    exerciseId: ExerciseId,
    sets: z.number().int().min(1).max(5),
    targetReps: Reps.optional(),
    targetSeconds: Seconds.optional(),
    restSeconds: Rest,
  })
  .refine(
    (b) =>
      exerciseMode(b.exerciseId) === 'hold'
        ? b.targetSeconds !== undefined && b.targetReps === undefined
        : b.targetReps !== undefined && b.targetSeconds === undefined,
    {
      message: 'exactly one target matching the exercise mode',
    },
  );
export const PlanOutput = z.object({
  weeks: z
    .array(
      z.object({
        week: z.number().int().min(1).max(4),
        sessions: z
          .array(z.object({ blocks: z.array(PlanBlock).min(1).max(12) }))
          .min(2)
          .max(5),
      }),
    )
    .length(4),
});
export type PlanOutput = z.infer<typeof PlanOutput>;

export const NextSetOutput = z
  .object({
    action: z.enum(['continue', 'stop_exercise']),
    targetReps: Sane.optional(),
    targetSeconds: Sane.optional(),
    restSeconds: Sane.optional(),
    message: plainText(200),
  })
  .transform((v) => (v.action === 'stop_exercise' ? { action: v.action, message: v.message } : v))
  .refine(
    (v) =>
      v.action === 'stop_exercise' ||
      (v.restSeconds !== undefined && (v.targetReps === undefined) !== (v.targetSeconds === undefined)),
    { message: 'continue needs restSeconds and exactly one target' },
  );
export type NextSetOutput = z.output<typeof NextSetOutput>;

export const SummaryOutput = z.object({ bullets: z.array(plainText(160)).min(3).max(5) });
export type SummaryOutput = z.infer<typeof SummaryOutput>;

/** CR-3: enums, one integer and a confidence. `.strict()`: an extra key (a smuggled message) is invalid output. */
export const UnderstandOutput = z
  .object({
    effort: z.number().int().min(1).max(10).nullable(),
    pain: Pain.nullable(),
    painLocation: PainLocation.nullable(),
    side: z.enum(['left', 'right', 'both']).nullable(),
    next: z.enum(['nextSet', 'nextExercise', 'finish']).nullable(),
    command: z.enum(['repeat', 'stop', 'skip']).nullable(),
    confidence: z.number().min(0).max(1),
  })
  .strict();
export type UnderstandOutput = z.infer<typeof UnderstandOutput>;

/** What the rules provider answers: nothing understood, so the browser's phrase rules decide. */
export const NOTHING_UNDERSTOOD: UnderstandOutput = {
  effort: null,
  pain: null,
  painLocation: null,
  side: null,
  next: null,
  command: null,
  confidence: 0,
};

// ---- Cross-checks against the request (what a schema alone cannot know) ----

export class InvalidOutputError extends Error {
  /** Tokens the provider spent on this unusable answer; ST-05 still counts them. */
  usage?: CoachUsage;
  constructor(message: string, usage?: CoachUsage) {
    super(message);
    this.name = 'InvalidOutputError';
    this.usage = usage;
  }
}

export interface CoachUsage {
  promptTokens: number;
  completionTokens: number;
  totalTokens: number;
}

/** FR-28 / LLM-1: weeks numbered 1..4, `daysPerWeek` sessions each, block count fits the session length. */
export function checkPlan(out: PlanOutput, input: PlanInput): PlanOutput {
  const maxBlocks = Math.max(1, Math.floor(input.sessionMinutes / 5));
  out.weeks.forEach((w, i) => {
    if (w.week !== i + 1) throw new InvalidOutputError('weeks must be numbered 1..4 in order');
    if (w.sessions.length !== input.daysPerWeek)
      throw new InvalidOutputError('wrong number of sessions in a week');
    for (const s of w.sessions)
      if (s.blocks.length > maxBlocks) throw new InvalidOutputError('too many blocks for the session length');
  });
  return out;
}

/** LLM-2: the target kind must match the exercise (reps or hold). */
export function checkNextSet(out: NextSetOutput, input: NextSetInput): NextSetOutput {
  if (out.action === 'continue') {
    const hold = exerciseMode(input.exerciseId) === 'hold';
    if (hold ? out.targetSeconds === undefined : out.targetReps === undefined)
      throw new InvalidOutputError('target does not match the exercise');
  }
  return out;
}

/** The parse + cross-check for each use, shared by every model-backed provider. */
export const outputParsers = {
  generatePlan: (raw: unknown, input: PlanInput): PlanOutput => checkPlan(parse(PlanOutput, raw), input),
  nextSet: (raw: unknown, input: NextSetInput): NextSetOutput =>
    checkNextSet(parse(NextSetOutput, raw), input),
  summarise: (raw: unknown, _input: SummaryInput): SummaryOutput => parse(SummaryOutput, raw),
  understand: (raw: unknown, _input: UnderstandInput): UnderstandOutput => parse(UnderstandOutput, raw),
};

function parse<S extends z.ZodType>(schema: S, raw: unknown): z.output<S> {
  const r = schema.safeParse(raw);
  if (!r.success) throw new InvalidOutputError('model output failed validation');
  return r.data;
}

/** Model text → JSON value. Tolerates a ```json fence; anything else that is not JSON is invalid output. */
export function parseModelJson(content: string): unknown {
  if (content.length > 20_000) throw new InvalidOutputError('model output too large');
  const text = content
    .trim()
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '');
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new InvalidOutputError('model output is not JSON');
  }
}

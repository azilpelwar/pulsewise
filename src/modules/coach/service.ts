/**
 * Coach next-set and summary (API-14, API-15; FR-30..FR-32). Order of checks: ownership (404), business rules
 * (422), and only then the coach call, so a refused request never uses up the user's coach quota or a model call.
 * The model's answer is untrusted: next-set runs through the FR-31 clamp before anything is stored or returned.
 */
import type { Queryable } from '../../db/pool.js';
import { appError } from '../../lib/errors.js';
import { getProfile } from '../profile/service.js';
import {
  getSessionForCoach,
  getSetForCoach,
  listSessionSets,
  saveSessionSummary,
  saveSetRecommendation,
} from '../sessions/service.js';
import type { SetLog } from '../sessions/schema.js';
import type { CoachCall } from './limits.js';
import { clampRecommendation, type Recommendation } from './guardrails.js';
import { PAIN_STOP_MESSAGE } from './templates/messages.js';
import {
  exerciseMode,
  ExerciseId,
  NOTHING_UNDERSTOOD,
  type NextSetInput,
  type SummaryInput,
  type UnderstandInput,
  type UnderstandOutput,
} from './schemas.js';

export interface CoachServiceDeps {
  db: Queryable;
  coachCall: CoachCall;
}

export interface NextSetRequest {
  sessionId: string;
  exerciseId: string;
  setNumber: number;
}
export type NextSetResponse = Recommendation & { clamped: boolean; clampedBy: string[]; source: string };
export interface SummaryResponse {
  bullets: string[];
  source: string;
}

/** Most sets a summary request can carry (SummaryInput limit). A longer session sends its latest sets. */
const MAX_SUMMARY_SETS = 40;

/** Highest number of reps (or one-second hold windows) any single rule fired on, from the logged reps array. */
function firedCount(set: SetLog): number {
  const counts = new Map<string, number>();
  for (const r of set.reps) for (const id of new Set(r.rules)) counts.set(id, (counts.get(id) ?? 0) + 1);
  return Math.max(0, ...counts.values());
}

/** Form-rule share computed server-side (D-8): the client's topFormIssue and repsDone are not trusted for it. */
function serverRuleShare(set: SetLog, hold: boolean): number {
  const total = hold ? Math.round(set.holdSeconds) : set.reps.length;
  return Math.min(1, firedCount(set) / Math.max(1, total));
}

/** FR-30: numbers and enums only. Ids, names, emails and free text never enter this object. */
function toNextSetInput(set: SetLog, experience: NextSetInput['experience']): NextSetInput {
  const exerciseId = ExerciseId.parse(set.exerciseId);
  const hold = exerciseMode(exerciseId) === 'hold';
  return {
    exerciseId,
    setNumber: set.setNumber,
    ...(hold ? { targetSeconds: set.targetSeconds } : { targetReps: set.targetReps }),
    repsDone: set.repsDone,
    ...(hold ? { holdSeconds: set.holdSeconds } : {}),
    partialReps: set.partialReps,
    topFormIssue: set.topFormIssue,
    ruleFiredReps: firedCount(set),
    rpe: set.rpe,
    pain: set.pain,
    experience,
  };
}

export async function nextSet(
  deps: CoachServiceDeps,
  userId: string,
  req: NextSetRequest,
  opts: { signal?: AbortSignal } = {},
): Promise<NextSetResponse> {
  const set = await getSetForCoach(deps.db, userId, req.sessionId, req.exerciseId, req.setNumber);
  if (!set) throw appError('NOT_FOUND', 'Set not found');

  // EC-13: once an exercise got stop_exercise or a set of it logged pain, later sets of it get no recommendation.
  const sets = await listSessionSets(deps.db, userId, req.sessionId);
  const earlier = sets.filter((s) => s.exerciseId === req.exerciseId && s.setNumber < req.setNumber);
  if (earlier.some((s) => s.pain === 'pain' || s.recommendation?.action === 'stop_exercise'))
    throw appError('EXERCISE_STOPPED', 'This exercise was stopped for today');

  const profile = await getProfile(deps.db, userId);
  const input = toNextSetInput(set, profile.experience ?? 'beginner');
  const hold = exerciseMode(input.exerciseId) === 'hold';

  // Step reference: set 1 steps from the plan block; later sets from the previous set's stored (clamped)
  // recommendation, else the plan block. Never the target the client logged.
  const session = await getSessionForCoach(deps.db, userId, req.sessionId);
  const block = session?.blocks.find((b) => b.exerciseId === req.exerciseId);
  const planTarget = hold ? block?.targetSeconds : block?.targetReps;
  const previous = earlier.find((s) => s.setNumber === req.setNumber - 1)?.recommendation;
  const storedTarget =
    previous?.action === 'continue' ? previous[hold ? 'targetSeconds' : 'targetReps'] : undefined;
  const previousTarget = req.setNumber > 1 && typeof storedTarget === 'number' ? storedTarget : undefined;
  const prevTarget = previousTarget ?? planTarget;
  // The coach sees the same reference target the guardrails step from (D-43), so a correct answer is not clamped.
  if (prevTarget !== undefined) {
    if (hold) input.targetSeconds = prevTarget;
    else input.targetReps = prevTarget;
  }

  // FR-31: pain is answered by code alone. It never reaches the coach, so it cannot be refused by a limit (429)
  // or lost to a model failure, and it does not count toward any limit.
  if (input.pain === 'pain') {
    const stop = clampRecommendation(input, { action: 'stop_exercise', message: PAIN_STOP_MESSAGE });
    const response: NextSetResponse = {
      ...stop.recommendation,
      clamped: stop.clamped,
      clampedBy: stop.clampedBy,
      source: 'rules',
    };
    await saveSetRecommendation(deps.db, userId, set.id, response as unknown as Record<string, unknown>);
    return response;
  }

  const answer = await deps.coachCall(userId, 'nextSet', (coach) =>
    coach.nextSet(input, { signal: opts.signal }),
  );
  if (opts.signal?.aborted) throw abortError(opts.signal);

  const { recommendation, clamped, clampedBy } = clampRecommendation(input, answer.result, {
    ...(prevTarget === undefined ? {} : { prevTarget }),
    ruleShare: serverRuleShare(set, hold),
  });
  const response: NextSetResponse = { ...recommendation, clamped, clampedBy, source: answer.source };
  await saveSetRecommendation(deps.db, userId, set.id, response as unknown as Record<string, unknown>);
  return response;
}

/** The client hung up while the coach was answering: nothing is stored and nobody is waiting for the answer. */
function abortError(signal: AbortSignal): Error {
  return signal.reason instanceof Error ? signal.reason : new Error('Request aborted');
}

export async function summarise(
  deps: CoachServiceDeps,
  userId: string,
  req: { sessionId: string },
  opts: { signal?: AbortSignal } = {},
): Promise<SummaryResponse> {
  const session = await getSessionForCoach(deps.db, userId, req.sessionId);
  if (!session) throw appError('NOT_FOUND', 'Session not found');
  // A completed session cannot gain sets (422 SESSION_COMPLETED), so its stored summary is final: no new call.
  if (session.status === 'completed' && session.summary) return session.summary;

  const sets = await listSessionSets(deps.db, userId, req.sessionId);
  if (sets.length === 0) throw appError('NO_SETS', 'Log at least one set before asking for a summary');

  const input: SummaryInput = {
    sets: sets.slice(-MAX_SUMMARY_SETS).map((s) => {
      const hold = exerciseMode(ExerciseId.parse(s.exerciseId)) === 'hold';
      return {
        exerciseId: ExerciseId.parse(s.exerciseId),
        setNumber: s.setNumber,
        ...(s.targetReps === undefined ? {} : { targetReps: s.targetReps }),
        ...(s.targetSeconds === undefined ? {} : { targetSeconds: s.targetSeconds }),
        repsDone: s.repsDone,
        ...(hold ? { holdSeconds: s.holdSeconds } : {}),
        partialReps: s.partialReps,
        topFormIssue: s.topFormIssue,
        rpe: s.rpe,
        pain: s.pain,
      };
    }),
  };
  const answer = await deps.coachCall(userId, 'summarise', (coach) =>
    coach.summarise(input, { signal: opts.signal }),
  );
  if (opts.signal?.aborted) throw abortError(opts.signal);
  const summary = { bullets: answer.result.bullets, source: answer.source };
  await saveSessionSummary(deps.db, userId, req.sessionId, summary);
  return summary;
}

export interface UnderstandDeps extends CoachServiceDeps {
  /** False when the kill switch is off or the understanding chain has no model provider. */
  understands: () => boolean;
  log?: { info(obj: Record<string, unknown>, msg: string): void };
}

/**
 * CR-3: one spoken answer → enums. When the feature is off (kill switch, or rules only) the answer is "nothing
 * understood" at once, without counting toward any limit, so the browser falls back to its phrase rules. The model
 * never decides an outcome: the browser keeps the most cautious pain reading of the model and its own rules, and
 * FR-31 still stops the exercise on any pain. Logs carry the user id, source and latency, never the transcript.
 */
export async function understand(
  deps: UnderstandDeps,
  userId: string,
  ip: string,
  input: UnderstandInput,
  opts: { signal?: AbortSignal } = {},
): Promise<UnderstandOutput & { source: string }> {
  if (!deps.understands()) return { ...NOTHING_UNDERSTOOD, source: 'rules' };
  const started = Date.now();
  const answer = await deps.coachCall(userId, 'understand', (coach) => coach.understand(input, opts), { ip });
  if (opts.signal?.aborted) throw abortError(opts.signal);
  deps.log?.info(
    {
      use: 'understand',
      userId,
      question: input.question,
      chars: input.transcript.length,
      source: answer.source,
      latencyMs: Date.now() - started,
    },
    'coach understand',
  );
  return { ...answer.result, source: answer.source };
}

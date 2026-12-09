// Post-set conversation state machine (CR-1.12). Pure and synchronous: the caller feeds it events (the set result,
// transcripts, taps, elapsed listening time, the coach's recommendation) and gets events back to speak, show, listen
// for and store. It owns no timers, no clock and no speech APIs; ST-26 wires those. Framework-free.
import { parseEffort, type AnswerKind, type NextAnswer, type PainAnswer } from './grammar';
import { resolveAnswer, type ModelReading, type PainSpot } from './understand';
import { render, type MessageChoice, type MessageId, type MessageParams } from './messages.en';

/** What the user did in the set that just ended: reps for rep exercises, seconds for holds. */
export type SetResult = { reps: number; holdSeconds?: undefined } | { holdSeconds: number; reps?: undefined };

export type NextStep = NextAnswer;

/** The coach's answer for this set, supplied by the caller once RPE and pain are known. */
export interface Recommendation {
  /** What to say and show (the coach's message, or the rules template). */
  message: string;
  /** True when the coach says stop this exercise (FR-31): only "next exercise" or "finish" are offered. */
  stop?: boolean;
}

export type DialogEvent =
  | { type: 'say'; key: MessageId; params: MessageParams; text: string }
  | {
      type: 'show';
      key: MessageId;
      params: MessageParams;
      prompt: string;
      choices: readonly MessageChoice[];
      rpe?: number | null;
      /** CR-3: where it hurts, on the pain stop, when the model heard a body part. */
      painLocation?: PainSpot;
    }
  | { type: 'listen'; kind: AnswerKind }
  /** Prompting stopped (two silences or misses): the screen waits for a tap. A late voice answer still counts. */
  | { type: 'waitForTap' }
  /** RPE and pain are known: the caller computes the recommendation and calls `recommend`. */
  | { type: 'needRecommendation'; rpe: number | null; pain: PainAnswer | null; painLocation?: PainSpot }
  | { type: 'result'; rpe: number | null; pain: PainAnswer | null; next: NextStep; painLocation?: PainSpot };

export interface SetDialogOptions {
  /** Silence that counts as no answer. Default 8000 ms. */
  silenceMs?: number;
}

export interface SetDialog {
  /** The set ended: asks for RPE. */
  start(set: SetResult): DialogEvent[];
  /**
   * A transcript from the recogniser (final results only). `model` is the coach model's reading of it (CR-3), when
   * one was asked for and arrived in time; the phrase rules decide alone without it.
   */
  hear(transcript: string, model?: ModelReading | null): DialogEvent[];
  /** A button tap: `choice` is the choice id ("7", "mild_discomfort", "nextSet", ...). */
  tap(choice: string): DialogEvent[];
  /** Listening time that passed with no speech. Call only while the microphone is listening and the coach is silent. */
  tick(ms: number): DialogEvent[];
  /** The coach's recommendation (after `needRecommendation`). */
  recommend(rec: Recommendation): DialogEvent[];
  /** Every event emitted so far, in order. */
  readonly events: readonly DialogEvent[];
}

type Phase = 'idle' | 'rpe' | 'pain' | 'painDetail' | 'recommendation' | 'next' | 'done';

const DEFAULT_SILENCE_MS = 8000;

export function createSetDialog(opts: SetDialogOptions = {}): SetDialog {
  const silenceMs = opts.silenceMs ?? DEFAULT_SILENCE_MS;
  const log: DialogEvent[] = [];
  let out: DialogEvent[] = [];

  let phase: Phase = 'idle';
  let rpe: number | null = null;
  let pain: PainAnswer | null = null;
  let spot: PainSpot | null = null;
  let noMoreSets = false;
  let question: { key: MessageId; params: MessageParams } | null = null;
  let failures = 0;
  let silent = 0;
  let waitingForTap = false;

  const push = (e: DialogEvent) => {
    out.push(e);
    log.push(e);
  };

  const say = (key: MessageId, params: MessageParams = {}) =>
    push({ type: 'say', key, params, text: render(key, params).say });

  const show = (key: MessageId, params: MessageParams = {}) => {
    const m = render(key, params);
    // The pain stop carries the effort known so far, so the caller can save the set at once.
    push({
      type: 'show',
      key,
      params,
      prompt: m.caption,
      choices: m.choices,
      ...(key === 'painStop' ? { rpe, ...(spot ? { painLocation: spot } : {}) } : {}),
    });
  };

  const kindOf = (p: Phase): AnswerKind | null =>
    p === 'rpe' || p === 'pain' || p === 'painDetail' || p === 'next' ? p : null;

  const ask = (p: Phase, key: MessageId, params: MessageParams = {}) => {
    phase = p;
    question = { key, params };
    failures = 0;
    silent = 0;
    waitingForTap = false;
    say(key, params);
    show(key, params);
    push({ type: 'listen', kind: kindOf(p)! });
  };

  const finish = (next: NextStep) => {
    phase = 'done';
    question = null;
    push({ type: 'result', rpe, pain, next, ...(spot ? { painLocation: spot } : {}) });
  };

  const askNext = () => ask('next', noMoreSets ? 'nextAfterStopQuestion' : 'nextQuestion');

  const afterPain = () => {
    if (pain === 'pain') {
      // FR-31: fixed stop message, no "another set" for this exercise.
      noMoreSets = true;
      say('painStop');
      show('painStop');
      askNext();
      return;
    }
    phase = 'recommendation';
    question = null;
    push({ type: 'needRecommendation', rpe, pain, ...(spot ? { painLocation: spot } : {}) });
  };

  const answerRpe = (value: number | null) => {
    rpe = value;
    ask('pain', 'painQuestion');
  };

  const answerPain = (value: PainAnswer | null) => {
    pain = value;
    afterPain();
  };

  const answerNext = (value: NextStep) => {
    if (value === 'nextSet' && noMoreSets) return false;
    say(value === 'nextSet' ? 'nextSetAck' : value === 'nextExercise' ? 'nextExerciseAck' : 'finishAck');
    finish(value);
    return true;
  };

  /** Repeats the last question; does not count as a miss. */
  const repeat = () => {
    if (!question) return;
    silent = 0;
    say(question.key, question.params);
    push({ type: 'listen', kind: kindOf(phase)! });
  };

  /** A miss or a silence: one re-prompt, then wait for a tap. */
  const fail = () => {
    failures += 1;
    silent = 0;
    if (!question) return;
    if (failures === 1) {
      say('reprompt', { prompt: render(question.key, question.params).say });
      push({ type: 'listen', kind: kindOf(phase)! });
    } else if (!waitingForTap) {
      waitingForTap = true;
      say('tapPrompt');
      push({ type: 'waitForTap' });
    }
  };

  const stopAll = () => {
    say('stopping');
    finish('finish');
  };

  const take = (fn: () => void): DialogEvent[] => {
    out = [];
    fn();
    return out;
  };

  return {
    get events() {
      return log;
    },

    start(set) {
      return take(() => {
        rpe = null;
        pain = null;
        spot = null;
        noMoreSets = false;
        const hold = set.holdSeconds !== undefined;
        const n = hold ? set.holdSeconds : set.reps;
        const base = hold ? 'setEndedHold' : 'setEndedReps';
        ask('rpe', n === 1 ? (`${base}One` as MessageId) : (base as MessageId), { n: n ?? 0 });
      });
    },

    hear(transcript, model = null) {
      return take(() => {
        const kind = kindOf(phase);
        if (!kind) return;
        const u = resolveAnswer(kind, transcript, model);
        const a = u.answer;
        if (!a) return fail();
        if (u.spot) spot = u.spot;
        // Pain at the effort or next question jumps to the pain answer (FR-31); "seven, it hurts" keeps the 7.
        if (a.type === 'pain' && (phase === 'rpe' || phase === 'next')) {
          if (phase === 'rpe') rpe = parseEffort(transcript) ?? u.effort;
          return answerPain(a.value);
        }
        if (a.type === 'command') {
          if (a.command === 'repeat') return repeat();
          if (a.command === 'stop' || a.command === 'finish') return stopAll();
          // skip: leaves RPE or pain unanswered; not allowed at the pain clarification.
          if (phase === 'rpe') return answerRpe(null);
          if (phase === 'pain') return answerPain(null);
          return fail();
        }
        if (a.type === 'clarify') {
          return ask('painDetail', 'painClarify');
        }
        if (a.type === 'rpe' && phase === 'rpe') return answerRpe(a.value);
        if (a.type === 'pain' && (phase === 'pain' || phase === 'painDetail')) return answerPain(a.value);
        if (a.type === 'next' && phase === 'next') {
          if (!answerNext(a.value)) fail();
          return;
        }
        fail();
      });
    },

    tap(choice) {
      return take(() => {
        if (phase === 'rpe') {
          if (/^(10|[1-9])$/.test(choice)) answerRpe(Number(choice));
        } else if (phase === 'pain') {
          if (choice === 'none' || choice === 'mild_discomfort' || choice === 'pain') answerPain(choice);
        } else if (phase === 'painDetail') {
          if (choice === 'mild_discomfort' || choice === 'pain') answerPain(choice);
        } else if (phase === 'next') {
          if (choice === 'nextSet' || choice === 'nextExercise' || choice === 'finish') answerNext(choice);
        }
      });
    },

    tick(ms) {
      return take(() => {
        if (!kindOf(phase) || waitingForTap || !(ms > 0)) return;
        silent += ms;
        if (silent >= silenceMs) fail();
      });
    },

    recommend(rec) {
      return take(() => {
        if (phase !== 'recommendation') return;
        say('recommendation', { message: rec.message });
        show('recommendation', { message: rec.message });
        if (rec.stop) noMoreSets = true;
        askNext();
      });
    },
  };
}

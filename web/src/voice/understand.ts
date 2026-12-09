// CR-3: combines the model's reading of a free spoken answer with the phrase rules (grammar.ts). Framework-free and
// deterministic: the model's answer is an input, never a decision. The rules stay the first reader and the fallback:
//   - The model is asked only when the phrase rules did not understand, or the answer is a longer sentence where a
//     body part or a nuance may hide ("my left knee felt a bit off on the last few").
//   - Pain: the more cautious of the two readings wins. The model can turn "none" into "mild discomfort" or "pain",
//     never the other way round, and a pain word the rules see is never overruled. Any pain still stops the
//     exercise in code (FR-31).
//   - Effort, next step and commands: the phrase rules win when they understood; the model fills the gap only when
//     it is confident enough. A model that is off, slow or unsure leaves the rules' answer as it was.
import {
  mentionsPain,
  normalise,
  parseAnswer,
  type Answer,
  type AnswerKind,
  type PainAnswer,
} from './grammar';

/** The answer of POST /api/coach/understand (without `source`). */
export interface ModelReading {
  effort: number | null;
  pain: PainAnswer | null;
  painLocation: string | null;
  side: 'left' | 'right' | 'both' | null;
  next: 'nextSet' | 'nextExercise' | 'finish' | null;
  command: 'repeat' | 'stop' | 'skip' | null;
  confidence: number;
}

/** Where it hurts, when the model heard a body part. */
export interface PainSpot {
  location: string;
  side: 'left' | 'right' | 'both' | null;
}

export interface Understood {
  answer: Answer | null;
  /** Effort given in the same breath as a pain answer at the effort question ("seven, but my knee hurts"). */
  effort: number | null;
  spot: PainSpot | null;
}

/** Below this the model's effort, next step and commands are ignored. */
export const MIN_CONFIDENCE = 0.6;
/** A pain reading counts from this lower level: when in doubt about pain, be cautious. */
export const MIN_PAIN_CONFIDENCE = 0.3;
/** Answers this short that the rules understood ("seven", "no", "next set") never go to the model. */
const SHORT_ANSWER_WORDS = 3;

const SEVERITY: Record<PainAnswer, number> = { none: 0, mild_discomfort: 1, pain: 2 };
const moreCautious = (a: PainAnswer | null, b: PainAnswer | null): PainAnswer | null =>
  a === null ? b : b === null ? a : SEVERITY[a] >= SEVERITY[b] ? a : b;

/** True when the model may add something the phrase rules cannot: they did not understand, or the answer is long. */
export function shouldAskModel(kind: AnswerKind, transcript: string): boolean {
  const text = normalise(transcript);
  if (text === '') return false;
  const rules = parseAnswer(kind, transcript);
  // A pain word the rules caught is already the most cautious answer: never wait for a model on it.
  if (rules?.type === 'pain' && rules.value === 'pain') return false;
  if (rules?.type === 'command') return false;
  if (rules === null) return true;
  return text.split(' ').length > SHORT_ANSWER_WORDS;
}

/**
 * The answer for the question `kind`, from the phrase rules and (when given) the model's reading. Returns
 * `answer: null` when neither understood: the dialog then re-prompts as before.
 */
export function resolveAnswer(kind: AnswerKind, transcript: string, model: ModelReading | null): Understood {
  const rules = parseAnswer(kind, transcript);
  const sureModel = model !== null && model.confidence >= MIN_CONFIDENCE ? model : null;
  const painModel = model !== null && model.confidence >= MIN_PAIN_CONFIDENCE ? model : null;
  const modelPain = painModel?.pain ?? null;
  const spotOf = (pain: PainAnswer | null): PainSpot | null =>
    painModel?.painLocation && pain !== null && pain !== 'none'
      ? { location: painModel.painLocation, side: painModel.side }
      : null;
  const effortOf = () => {
    const ruled = rules?.type === 'rpe' ? rules.value : null;
    return ruled ?? sureModel?.effort ?? null;
  };

  const rulesPain: PainAnswer | null =
    rules?.type === 'pain' ? rules.value : mentionsPain(normalise(transcript)) ? 'pain' : null;

  // Pain at any question: the more cautious reading. "pain" jumps to the pain stop from the effort or next question.
  if (rulesPain === 'pain' || modelPain === 'pain') {
    return {
      answer: { type: 'pain', value: 'pain' },
      effort: kind === 'rpe' ? effortOf() : null,
      spot: spotOf('pain'),
    };
  }

  if (kind === 'pain' || kind === 'painDetail') {
    // A bare "yes" is a clarify; the model may settle it ("yes, a bit tight" → mild discomfort).
    const fromRules = rules?.type === 'pain' ? rules.value : null;
    const pain = moreCautious(fromRules, modelPain);
    // At "Mild discomfort or pain?" a "none" is not an answer: ask the clarifying question again (as the rules do).
    if (kind === 'painDetail' && pain === 'none')
      return { answer: { type: 'clarify' }, effort: null, spot: null };
    if (pain !== null) return { answer: { type: 'pain', value: pain }, effort: null, spot: spotOf(pain) };
    if (rules) return { answer: rules, effort: null, spot: null };
    // The pain question is a safety question: the model may ask to hear it again, never skip or stop past it.
    const cmd = commandFrom(sureModel);
    return {
      answer: cmd?.type === 'command' && cmd.command === 'repeat' ? cmd : null,
      effort: null,
      spot: null,
    };
  }

  if (rules) return { answer: rules, effort: null, spot: null };

  if (kind === 'rpe' && sureModel?.effort != null)
    return { answer: { type: 'rpe', value: sureModel.effort }, effort: null, spot: null };
  if (kind === 'next' && sureModel?.next != null)
    return { answer: { type: 'next', value: sureModel.next }, effort: null, spot: null };
  return { answer: commandFrom(sureModel), effort: null, spot: null };
}

function commandFrom(model: ModelReading | null): Answer | null {
  return model?.command ? { type: 'command', command: model.command } : null;
}

/** "left knee", "both shoulders", "lower back". For captions only. */
export function describeSpot(spot: PainSpot): string {
  const place = spot.location.replace(/_/g, ' ');
  if (spot.side === 'both') return `both sides, ${place}`;
  return spot.side ? `${spot.side} ${place}` : place;
}

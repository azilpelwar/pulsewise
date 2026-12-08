// English answer grammar for the after-set voice dialog (CR-1.13). A fixed set of rules, not a model: the same words
// always give the same answer. Framework-free: a transcript string in, an answer or null out.

export type AnswerKind = 'rpe' | 'pain' | 'painDetail' | 'next';
export type PainAnswer = 'none' | 'mild_discomfort' | 'pain';
export type NextAnswer = 'nextSet' | 'nextExercise' | 'finish';
export type Command = 'repeat' | 'stop' | 'skip' | 'finish';

export type Answer =
  | { type: 'rpe'; value: number }
  | { type: 'pain'; value: PainAnswer }
  /** A bare "yes" to "Any pain?": ask "Mild discomfort or pain?". */
  | { type: 'clarify' }
  | { type: 'next'; value: NextAnswer }
  | { type: 'command'; command: Command };

const FILLERS = new Set([
  'um',
  'uh',
  'uhm',
  'umm',
  'er',
  'erm',
  'hmm',
  'mm',
  'ah',
  'oh',
  'well',
  'so',
  'like',
  'please',
  'actually',
  'just',
  'okay',
  'ok',
  'the',
  'i',
  'im',
  'it',
  'its',
  'was',
  'is',
  'that',
  'thats',
  'would',
  'say',
  'id',
  'ill',
  'think',
  'guess',
  'maybe',
  'probably',
  'about',
  'around',
  'roughly',
  'approximately',
  'a',
  'an',
  'of',
  'to',
  'be',
  'felt',
]);

/** Lowercase, drop punctuation (apostrophes vanish: "it's" → "its"), collapse spaces. Keeps digits. */
export function normalise(transcript: string): string {
  return transcript
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function tokens(text: string): string[] {
  return text === '' ? [] : text.split(' ');
}

function stripFillers(text: string): string {
  return tokens(text)
    .filter((t) => !FILLERS.has(t))
    .join(' ');
}

const NUMBER_WORDS: Record<string, number> = {
  zero: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  twenty: 20,
};

const COMMANDS: Record<Command, string[]> = {
  repeat: [
    'repeat',
    'repeat that',
    'say again',
    'say it again',
    'say that again',
    'repeat it',
    'what',
    'come again',
    'pardon',
  ],
  stop: [
    'stop',
    'stop here',
    'stop now',
    'stop it',
    'stop workout',
    'stop the workout',
    'stop there',
    'lets stop',
    'lets stop here',
    'enough',
    'thats enough',
    'quit',
  ],
  skip: ['skip', 'skip it', 'skip this', 'skip that', 'pass'],
  finish: [
    'finish',
    'finish it',
    'finish up',
    'finish workout',
    'finish the workout',
    'done',
    'all done',
    'im done',
    'thats it',
    'finished',
    'end',
    'end workout',
    'end the workout',
  ],
};

const COMMAND_LOOKUP = new Map<string, Command>();
for (const [cmd, phrases] of Object.entries(COMMANDS) as [Command, string[]][]) {
  for (const p of phrases) COMMAND_LOOKUP.set(normalise(p), cmd);
}

function parseCommand(text: string): Command | null {
  // Match on the raw normalised text first ("im done"), then with fillers removed ("um stop").
  return COMMAND_LOOKUP.get(text) ?? COMMAND_LOOKUP.get(stripFillers(text)) ?? null;
}

const YES = [
  'yes',
  'yeah',
  'yep',
  'yup',
  'sure',
  'correct',
  'affirmative',
  'yes please',
  'definitely',
  'absolutely',
];
const NO = ['no', 'nope', 'nah', 'negative', 'no thanks', 'no thank you', 'not really'];

function isIn(list: string[], text: string): boolean {
  return list.includes(text) || list.includes(stripFillers(text));
}

// ---- RPE (1–10) ----

const EFFORT: [RegExp, number][] = [
  [/\b(max|maximum|all out|maxed out|absolute max)\b/, 10],
  [/\b(very hard|really hard|super hard|extremely hard|very tough|really tough)\b/, 9],
  [/\b(easy|light|effortless)\b/, 3],
  [/\b(moderate|medium)\b/, 5],
  [/\b(hard|tough|heavy)\b/, 7],
];

function parseRpe(text: string): Answer | null {
  // "7 out of 10" → "7"
  const cleaned = text.replace(/\bout of (10|ten)\b/g, '');
  const numbers: number[] = [];
  for (const t of tokens(cleaned)) {
    if (/^\d{1,3}$/.test(t)) numbers.push(Number(t));
    else if (t in NUMBER_WORDS) numbers.push(NUMBER_WORDS[t]!);
  }
  if (numbers.length > 1) return null; // "six or seven" is not one answer
  if (numbers.length === 1) {
    const n = numbers[0]!;
    return n >= 1 && n <= 10 ? { type: 'rpe', value: n } : null;
  }
  if (/\bnot\b/.test(cleaned)) return null; // "not hard": do not guess
  for (const [re, value] of EFFORT) if (re.test(cleaned)) return { type: 'rpe', value };
  return null;
}

// ---- Pain ----

const NEGATED_PAIN_RE =
  /\b(no|not|without|zero|nothing|none)( any| really)? (pain|pains|discomfort|hurt|hurting|sore|soreness)\b|\bpain free\b/g;
/** "not much pain": some discomfort, not none. */
const FAINT_PAIN_RE = /\bnot (very )?much (pain|pains|discomfort|hurt|hurting|sore|soreness)\b/g;
const PAIN_WORDS =
  /\b(hurt|hurts|hurting|pain|pains|painful|sharp|stabbing|injured|injury|ouch|ow|agony|burning|pinch|pinching|twinge)\b/;
const MILD_WORDS =
  /\b(sore|soreness|little|slight|slightly|mild|bit|tight|tightness|uncomfortable|discomfort|ache|achy|aching|twinge)\b/;
const NONE_WORDS =
  /^(no|nope|nah|none|nothing|fine|good|great|all good|all fine|ok|okay|not at all|negative|no problem|no problems|none at all)$/;

/** True when a pain word is left after the negated phrases ("no pain in my knee but my back hurts") are removed. */
export function mentionsPain(text: string): boolean {
  return PAIN_WORDS.test(text.replace(NEGATED_PAIN_RE, ' ').replace(FAINT_PAIN_RE, ' '));
}

function parsePain(text: string, allowClarify: boolean): Answer | null {
  const t = text;
  const negated = NEGATED_PAIN_RE.test(t);
  const faint = FAINT_PAIN_RE.test(t);
  NEGATED_PAIN_RE.lastIndex = 0;
  FAINT_PAIN_RE.lastIndex = 0;
  if (negated || faint) {
    const rest = t.replace(NEGATED_PAIN_RE, ' ').replace(FAINT_PAIN_RE, ' ');
    // Safety first: a pain or mild word that is not negated decides, otherwise "no pain" means none.
    if (PAIN_WORDS.test(rest)) return { type: 'pain', value: 'pain' };
    if (faint || MILD_WORDS.test(rest)) return { type: 'pain', value: 'mild_discomfort' };
    return { type: 'pain', value: 'none' };
  }
  // Safety first: any pain word wins over a softer word ("a bit of pain" is pain).
  if (PAIN_WORDS.test(t)) return { type: 'pain', value: 'pain' };
  if (/\bnot (good|fine|great|ok|okay)\b/.test(t)) return null;
  if (MILD_WORDS.test(t)) return { type: 'pain', value: 'mild_discomfort' };
  const bare = stripFillers(t);
  if (
    NONE_WORDS.test(t) ||
    NONE_WORDS.test(bare) ||
    /^(all good|all fine|no thanks|im fine|i am fine)\b/.test(t)
  ) {
    return { type: 'pain', value: 'none' };
  }
  if (/^(no|nope|nah)\b/.test(t)) return { type: 'pain', value: 'none' };
  if (allowClarify && isIn(YES, t)) return { type: 'clarify' };
  return null;
}

// ---- Next step ----

const NEXT_SET = /\b(another|one more|again|next set|go again|keep going|more|continue|carry on)\b/;
const NEXT_EXERCISE = /\b(next exercise|next one|move on|next)\b/;
const FINISH_PHRASE = /\b(stop|finish|finished|done|end|quit|enough)\b/;

function parseNext(text: string): Answer | null {
  if (/\bnext set\b/.test(text) && !FINISH_PHRASE.test(text)) return { type: 'next', value: 'nextSet' };
  if (NEXT_EXERCISE.test(text)) return { type: 'next', value: 'nextExercise' };
  if (NEXT_SET.test(text) && !FINISH_PHRASE.test(text)) return { type: 'next', value: 'nextSet' };
  if (isIn(YES, text)) return { type: 'next', value: 'nextSet' };
  if (isIn(NO, text) || FINISH_PHRASE.test(text)) return { type: 'next', value: 'finish' };
  return null;
}

/** Commands allowed per question; "done" is a `finish` command everywhere. */
function parseWithCommands(kind: AnswerKind, text: string): Answer | null {
  if (kind === 'next') {
    if (mentionsPain(text)) return { type: 'pain', value: 'pain' };
    const cmd = parseCommand(text);
    if (cmd === 'repeat') return { type: 'command', command: 'repeat' };
    if (cmd === 'skip') return { type: 'next', value: 'nextExercise' };
    if (cmd === 'stop' || cmd === 'finish') return { type: 'next', value: 'finish' };
    return parseNext(text);
  }
  // Pain and effort words win over command words ("stop, it hurts" is a pain answer), in every phase.
  if (kind === 'rpe' && mentionsPain(text)) return { type: 'pain', value: 'pain' };
  const direct = kind === 'rpe' ? parseRpe(text) : parsePain(text, kind === 'pain');
  if (direct?.type === 'pain' && direct.value === 'none' && kind === 'painDetail') return { type: 'clarify' };
  if (direct) return direct;
  const cmd = parseCommand(text);
  return cmd ? { type: 'command', command: cmd } : null;
}

/**
 * Reads one spoken answer. `kind` is the question being asked. Returns null when the words are not understood:
 * empty, unknown, ambiguous ("six or seven") or out of range ("eleven", "zero").
 */
export function parseAnswer(kind: AnswerKind, transcript: string): Answer | null {
  const text = normalise(transcript);
  if (text === '') return null;
  return parseWithCommands(kind, text);
}

/** The effort (1-10) in a transcript, ignoring any pain words ("seven, it hurts" is 7). */
export function parseEffort(transcript: string): number | null {
  const text = normalise(transcript);
  const a = text === '' ? null : parseRpe(text);
  return a?.type === 'rpe' ? a.value : null;
}

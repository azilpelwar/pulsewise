// English message table for the after-set voice dialog (CR-1.16). Every spoken and shown string lives here, keyed by id,
// so another language is one more table with the same keys. `{name}` placeholders are filled by `render`.
// Framework-free: no React, no DOM, no speech APIs.
import { PAIN_STOP_MESSAGE } from '@shared/coach';

export interface MessageChoice {
  /** The value `tap(id)` takes and the dialog result uses. */
  id: string;
  /** Button label. */
  label: string;
}

export interface Message {
  /** What the coach says. */
  say: string;
  /** What the screen shows for the same prompt. */
  caption: string;
  /** Buttons that answer the question (same choices as the spoken answers). */
  choices?: readonly MessageChoice[];
}

const RPE_CHOICES: readonly MessageChoice[] = Array.from({ length: 10 }, (_, i) => ({
  id: String(i + 1),
  label: String(i + 1),
}));

const PAIN_CHOICES: readonly MessageChoice[] = [
  { id: 'none', label: 'No pain' },
  { id: 'mild_discomfort', label: 'Mild discomfort' },
  { id: 'pain', label: 'Pain' },
];

const PAIN_DETAIL_CHOICES: readonly MessageChoice[] = [
  { id: 'mild_discomfort', label: 'Mild discomfort' },
  { id: 'pain', label: 'Pain' },
];

const NEXT_CHOICES: readonly MessageChoice[] = [
  { id: 'nextSet', label: 'Another set' },
  { id: 'nextExercise', label: 'Next exercise' },
  { id: 'finish', label: 'Finish' },
];

const NEXT_AFTER_STOP_CHOICES: readonly MessageChoice[] = [
  { id: 'nextExercise', label: 'Next exercise' },
  { id: 'finish', label: 'Finish' },
];

export const messages = {
  setEndedReps: {
    say: 'You did {n} reps. How hard was that, from 1 to 10?',
    caption: 'You did {n} reps. How hard was that, from 1 to 10?',
    choices: RPE_CHOICES,
  },
  setEndedRepsOne: {
    say: 'You did 1 rep. How hard was that, from 1 to 10?',
    caption: 'You did 1 rep. How hard was that, from 1 to 10?',
    choices: RPE_CHOICES,
  },
  setEndedHold: {
    say: 'You held for {n} seconds. How hard was that, from 1 to 10?',
    caption: 'You held for {n} seconds. How hard was that, from 1 to 10?',
    choices: RPE_CHOICES,
  },
  setEndedHoldOne: {
    say: 'You held for 1 second. How hard was that, from 1 to 10?',
    caption: 'You held for 1 second. How hard was that, from 1 to 10?',
    choices: RPE_CHOICES,
  },
  painQuestion: {
    say: 'Any pain?',
    caption: 'Any pain?',
    choices: PAIN_CHOICES,
  },
  painClarify: {
    say: 'Mild discomfort or pain?',
    caption: 'Mild discomfort or pain?',
    choices: PAIN_DETAIL_CHOICES,
  },
  /** The coach's recommendation text (written by the coach or the rules, not by this table). */
  recommendation: {
    say: '{message}',
    caption: '{message}',
  },
  /** FR-31 fixed stop message, spoken and shown when the user reports pain: the coach's own words, verbatim. */
  painStop: {
    say: PAIN_STOP_MESSAGE,
    caption: PAIN_STOP_MESSAGE,
  },
  nextQuestion: {
    say: 'Another set, or stop here?',
    caption: 'Another set, or stop here?',
    choices: NEXT_CHOICES,
  },
  nextAfterStopQuestion: {
    say: 'Next exercise, or finish?',
    caption: 'Next exercise, or finish?',
    choices: NEXT_AFTER_STOP_CHOICES,
  },
  reprompt: {
    say: "Sorry, I didn't get that. {prompt}",
    caption: "Sorry, I didn't get that.",
  },
  tapPrompt: {
    say: 'Please tap an answer on the screen.',
    caption: 'Tap an answer below.',
  },
  stopping: {
    say: "Okay, we'll stop here.",
    caption: "Okay, we'll stop here.",
  },
  nextSetAck: {
    say: 'Okay, another set.',
    caption: 'Another set.',
  },
  nextExerciseAck: {
    say: 'Okay, next exercise.',
    caption: 'Next exercise.',
  },
  finishAck: {
    say: 'Okay, finishing the workout.',
    caption: 'Finishing the workout.',
  },
} as const satisfies Record<string, Message>;

export type MessageId = keyof typeof messages;

export type MessageParams = Record<string, string | number>;

/** Fills `{name}` placeholders. A placeholder with no value is left as it is. */
export function interpolate(template: string, params: MessageParams = {}): string {
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => {
    const v = params[name];
    return v === undefined ? whole : String(v);
  });
}

export interface RenderedMessage {
  key: MessageId;
  say: string;
  caption: string;
  choices: readonly MessageChoice[];
}

/** One message with its placeholders filled. */
export function render(key: MessageId, params: MessageParams = {}): RenderedMessage {
  const m: Message = messages[key];
  return {
    key,
    say: interpolate(m.say, params),
    caption: interpolate(m.caption, params),
    choices: m.choices ?? [],
  };
}

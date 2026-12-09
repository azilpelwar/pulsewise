// Runs the post-set dialog (ST-24's createSetDialog) against real time: speech is awaited in order, `listen` opens
// the answer window, a recommendation is fetched when the dialog asks for one, and the result is handed over once
// everything before it has been said. No React, no browser APIs: the caller passes `say` and the callbacks.
import {
  createSetDialog,
  describeSpot,
  messages,
  shouldAskModel,
  type AnswerKind,
  type DialogEvent,
  type ModelReading,
  type PainSpot,
  type MessageChoice,
  type NextStep,
  type PainAnswer,
  type Recommendation,
  type SetDialog,
  type SetResult,
} from '@/voice';

export interface CaptionState {
  /** The latest statement without choices: the recommendation, or the pain stop message. */
  note: string | null;
  /** The question waiting for an answer. */
  prompt: string | null;
  choices: readonly MessageChoice[];
  /** Two misses or silences: the coach stopped asking and waits for a tap (a late spoken answer still counts). */
  waitingForTap: boolean;
  /** Shown when waiting for a tap. */
  tapHint: string;
}

export interface ConversationResult {
  rpe: number | null;
  pain: PainAnswer | null;
  next: NextStep;
  /** CR-3: where it hurts, when the coach model heard a body part. */
  painLocation?: PainSpot;
}

export interface ConversationHooks {
  /** Speaks one line; resolves when it has been said. */
  say: (text: string) => Promise<void>;
  onCaption: (caption: CaptionState) => void;
  /** RPE and pain are known (no pain): save the set and return what the coach says next. Must not reject. */
  recommend: (rpe: number | null, pain: PainAnswer | null) => Promise<Recommendation>;
  onResult: (result: ConversationResult) => void;
  /**
   * Pain was reported (FR-31): called as soon as the stop message is given, before the next-step question, so the
   * set can be saved at once. `rpe` is the answer given before it (null when skipped).
   */
  onPainStop?: (rpe: number | null) => void;
  /**
   * CR-3: the coach model's reading of a free answer, or null (off, slow, refused, unsure). Only signed-in users
   * with a model configured get one; without this hook the phrase rules decide alone. Must not reject, and should
   * give up after a short timeout: the conversation waits for it before answering.
   */
  understand?: (kind: AnswerKind, transcript: string) => Promise<ModelReading | null>;
}

const EMPTY: CaptionState = {
  note: null,
  prompt: null,
  choices: [],
  waitingForTap: false,
  tapHint: messages.tapPrompt.caption,
};

export class PostSetConversation {
  private readonly dialog: SetDialog;
  private chain: Promise<void> = Promise.resolve();
  private speaking = 0;
  private expecting = false;
  private closed = false;
  private caption: CaptionState = EMPTY;
  /** The question the last `listen` opened (a late answer after `waitForTap` still counts). */
  private kind: AnswerKind | null = null;
  /** Bumped by every transcript and tap: a model reading that arrives after a newer input is dropped. */
  private turn = 0;
  private thinking = false;
  /** Answers heard while the model reads an earlier one: handled in order once it is back (none is dropped). */
  private queued: string[] = [];

  constructor(
    private readonly hooks: ConversationHooks,
    dialog: SetDialog = createSetDialog(),
  ) {
    this.dialog = dialog;
  }

  start(set: SetResult): void {
    this.setCaption(EMPTY);
    this.feed(this.dialog.start(set));
  }

  /** A final transcript from the recogniser. */
  hear(transcript: string): void {
    if (this.closed) return;
    if (this.thinking) {
      this.queued.push(transcript);
      return;
    }
    const turn = ++this.turn;
    const kind = this.kind;
    if (!this.hooks.understand || !kind || !shouldAskModel(kind, transcript)) {
      this.thinking = false;
      this.feed(this.dialog.hear(transcript));
      return;
    }
    // Free answer: ask the model, then let the dialog combine its reading with the phrase rules.
    this.thinking = true;
    void this.hooks
      .understand(kind, transcript)
      .catch(() => null)
      .then((reading) => {
        if (this.closed || turn !== this.turn) return;
        this.thinking = false;
        this.feed(this.dialog.hear(transcript, reading));
        const next = this.queued.shift();
        if (next !== undefined) this.hear(next);
      });
  }

  /** A button: the choice id. */
  tap(choice: string): void {
    if (this.closed) return;
    // A tap is the user's explicit answer: it replaces a reading still on its way and anything said meanwhile.
    this.turn++;
    this.thinking = false;
    this.queued = [];
    this.feed(this.dialog.tap(choice));
  }

  /**
   * Silent listening time. Counts only while an answer is expected and nothing is being said; the caller calls it
   * only while the microphone hears.
   */
  tick(ms: number): void {
    if (this.closed || this.speaking > 0 || !this.expecting || this.thinking) return;
    this.feed(this.dialog.tick(ms));
  }

  /** True while the coach is still saying something. */
  get busy(): boolean {
    return this.speaking > 0;
  }

  /** Stops everything still queued (leaving the screen). */
  close(): void {
    this.closed = true;
  }

  private setCaption(next: CaptionState) {
    this.caption = next;
    this.hooks.onCaption(next);
  }

  private then(fn: () => void | Promise<void>) {
    this.chain = this.chain
      .then(async () => {
        if (!this.closed) await fn();
      })
      .catch(() => undefined); // one failed step never blocks the rest of the conversation
  }

  private feed(events: DialogEvent[]): void {
    if (events.length > 0) this.expecting = false;
    for (const e of events) {
      switch (e.type) {
        case 'show':
          if (e.key === 'painStop') this.hooks.onPainStop?.(e.rpe ?? null);
          if (e.choices.length > 0)
            this.setCaption({ ...this.caption, prompt: e.prompt, choices: e.choices, waitingForTap: false });
          else
            this.setCaption({
              ...this.caption,
              note: e.painLocation ? `${e.prompt} Noted: ${describeSpot(e.painLocation)}.` : e.prompt,
            });
          break;
        case 'say':
          this.speaking++;
          this.then(() => this.hooks.say(e.text).finally(() => void this.speaking--));
          break;
        case 'listen':
          this.expecting = true;
          this.kind = e.kind;
          break;
        case 'waitForTap':
          this.expecting = true;
          this.setCaption({ ...this.caption, waitingForTap: true });
          break;
        case 'needRecommendation': {
          this.kind = null;
          const { rpe, pain } = e;
          this.then(async () => {
            const rec = await this.hooks.recommend(rpe, pain);
            if (!this.closed) this.feed(this.dialog.recommend(rec));
          });
          break;
        }
        case 'result': {
          this.kind = null;
          const { rpe, pain, next, painLocation } = e;
          this.then(() =>
            this.hooks.onResult({ rpe, pain, next, ...(painLocation ? { painLocation } : {}) }),
          );
          break;
        }
      }
    }
  }
}

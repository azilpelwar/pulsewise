// Runs the post-set dialog (ST-24's createSetDialog) against real time: speech is awaited in order, `listen` opens
// the answer window, a recommendation is fetched when the dialog asks for one, and the result is handed over once
// everything before it has been said. No React, no browser APIs: the caller passes `say` and the callbacks.
import {
  createSetDialog,
  messages,
  type DialogEvent,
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
    this.feed(this.dialog.hear(transcript));
  }

  /** A button: the choice id. */
  tap(choice: string): void {
    if (this.closed) return;
    this.feed(this.dialog.tap(choice));
  }

  /**
   * Silent listening time. Counts only while an answer is expected and nothing is being said; the caller calls it
   * only while the microphone hears.
   */
  tick(ms: number): void {
    if (this.closed || this.speaking > 0 || !this.expecting) return;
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
          else this.setCaption({ ...this.caption, note: e.prompt });
          break;
        case 'say':
          this.speaking++;
          this.then(() => this.hooks.say(e.text).finally(() => void this.speaking--));
          break;
        case 'listen':
          this.expecting = true;
          break;
        case 'waitForTap':
          this.expecting = true;
          this.setCaption({ ...this.caption, waitingForTap: true });
          break;
        case 'needRecommendation': {
          const { rpe, pain } = e;
          this.then(async () => {
            const rec = await this.hooks.recommend(rpe, pain);
            if (!this.closed) this.feed(this.dialog.recommend(rec));
          });
          break;
        }
        case 'result': {
          const { rpe, pain, next } = e;
          this.then(() => this.hooks.onResult({ rpe, pain, next }));
          break;
        }
      }
    }
  }
}

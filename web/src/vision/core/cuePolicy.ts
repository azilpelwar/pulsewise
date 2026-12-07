// Spoken-cue pacing (SPEC FR-24). Pure: time comes from tMs. The screen speaks what it returns.
//  - at most one cue every 3 s; a given cue at most once every 10 s (dropped cues are not queued: they would be stale)
//  - `stop` cues interrupt whatever is playing and ignore both limits (they still use up the 3 s slot)
//  - rep numbers are spoken on each completed rep unless turned off; they do not use up the cue slot

export interface Cue {
  /** Stable id (rule id, `partial_rep`): the 10 s limit is per id. */
  id: string;
  text: string;
  severity: 'warn' | 'stop';
}

export interface SpokenCue {
  kind: 'cue' | 'rep';
  id: string;
  text: string;
  /** Cut off anything currently being spoken. */
  interrupt: boolean;
  tMs: number;
}

export interface CuePolicyOptions {
  /** Speak rep numbers. Default true. */
  repVoice?: boolean;
  /** Minimum gap between any two cues. Default 3000. */
  minGapMs?: number;
  /** Minimum gap between the same cue. Default 10000. */
  sameCueMs?: number;
}

export class CuePolicy {
  private repVoice: boolean;
  private readonly minGapMs: number;
  private readonly sameCueMs: number;
  private lastAny: number | null = null;
  private readonly lastById = new Map<string, number>();

  constructor(opts: CuePolicyOptions = {}) {
    this.repVoice = opts.repVoice ?? true;
    this.minGapMs = opts.minGapMs ?? 3000;
    this.sameCueMs = opts.sameCueMs ?? 10_000;
  }

  /** A cue wants to be spoken: the cue to speak now, or null when pacing drops it. */
  offer(cue: Cue, tMs: number): SpokenCue | null {
    const isStop = cue.severity === 'stop';
    if (!isStop) {
      if (this.lastAny !== null && tMs - this.lastAny < this.minGapMs) return null;
      const last = this.lastById.get(cue.id);
      if (last !== undefined && tMs - last < this.sameCueMs) return null;
    }
    this.lastAny = tMs;
    this.lastById.set(cue.id, tMs);
    return { kind: 'cue', id: cue.id, text: cue.text, interrupt: isStop, tMs };
  }

  /** A rep was completed: its number, or null when rep voice is off. */
  repCompleted(count: number, tMs: number): SpokenCue | null {
    if (!this.repVoice) return null;
    return { kind: 'rep', id: 'rep', text: String(count), interrupt: false, tMs };
  }

  setRepVoice(on: boolean): void {
    this.repVoice = on;
  }

  reset(): void {
    this.lastAny = null;
    this.lastById.clear();
  }
}

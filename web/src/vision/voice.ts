// Speech out (FR-24, FR-25) and optional speech in (FR-26). Thin wrappers over the browser's speechSynthesis and
// SpeechRecognition, so the screen and the tests never touch the globals directly. No audio is recorded or sent by us.
import type { ProfileSettings } from '@/api/types';

export interface VoiceSettings {
  muted: boolean;
  /** 0..1. */
  volume: number;
  /** A voice name from the browser, or null for its default. */
  voiceName: string | null;
  /** Speak rep numbers (FR-24). */
  speakReps: boolean;
}

export const DEFAULT_VOICE_SETTINGS: VoiceSettings = {
  muted: false,
  volume: 1,
  voiceName: null,
  speakReps: true,
};

/** The profile's `settings.voice` with defaults filled in and the volume clamped. */
export function readVoiceSettings(v: ProfileSettings['voice'] | undefined): VoiceSettings {
  const volume = typeof v?.volume === 'number' && Number.isFinite(v.volume) ? v.volume : 1;
  return {
    muted: v?.muted ?? false,
    volume: Math.min(1, Math.max(0, volume)),
    voiceName: v?.voiceName ? v.voiceName : null,
    speakReps: v?.speakReps ?? true,
  };
}

/** The part of `speechSynthesis` the Speaker uses. */
export interface SynthLike {
  speaking: boolean;
  pending: boolean;
  speak(utterance: SpeechSynthesisUtterance): void;
  cancel(): void;
  getVoices(): SpeechSynthesisVoice[];
}

export interface SpeakRequest {
  text: string;
  /** A stop cue: cut off whatever is playing (FR-24). */
  interrupt?: boolean;
  kind?: 'cue' | 'rep';
}

function browserSynth(): SynthLike | null {
  return typeof window !== 'undefined' && 'speechSynthesis' in window ? window.speechSynthesis : null;
}

/**
 * An utterance whose end event never comes (some browsers drop it) is treated as finished after an estimate of how
 * long it takes to say: base + 90 ms per character still to say. The estimate restarts when the utterance actually
 * starts (it may wait in the queue behind others) and on every word boundary (from the boundary's character index), so
 * a slow voice is never cut short. When the estimate runs out while the engine still reports speech (speaking or
 * pending), it waits END_FALLBACK_BASE_MS more, at most END_FALLBACK_MAX_EXTENSIONS times, so the microphone never
 * opens on the app's own prompt, yet a lost end event cannot keep it closed for good.
 */
const END_FALLBACK_BASE_MS = 2000;
const END_FALLBACK_PER_CHAR_MS = 90;
const END_FALLBACK_MAX_EXTENSIONS = 15;

export class Speaker {
  private readonly synth: SynthLike | null;
  private readonly make: (text: string) => SpeechSynthesisUtterance;
  private settings: VoiceSettings = DEFAULT_VOICE_SETTINGS;
  /** Utterances queued or playing that have not ended yet. */
  private open = 0;
  private readonly listeners = new Set<(speaking: boolean) => void>();

  constructor(
    opts: { synth?: SynthLike | null; makeUtterance?: (text: string) => SpeechSynthesisUtterance } = {},
  ) {
    this.synth = opts.synth === undefined ? browserSynth() : opts.synth;
    this.make = opts.makeUtterance ?? ((text) => new SpeechSynthesisUtterance(text));
  }

  get supported(): boolean {
    return this.synth !== null;
  }

  configure(settings: VoiceSettings): void {
    this.settings = settings;
  }

  /** The browser's voices (they can arrive late: listen for `voiceschanged` and call this again). */
  voices(): SpeechSynthesisVoice[] {
    try {
      return this.synth?.getVoices() ?? [];
    } catch {
      return [];
    }
  }

  /** True while one of our utterances is queued or playing (the microphone must not hear it). */
  get speaking(): boolean {
    return this.open > 0;
  }

  /** Called with true when speech starts and false when the last utterance ended. Returns an unsubscribe. */
  onActivity(fn: (speaking: boolean) => void): () => void {
    this.listeners.add(fn);
    return () => void this.listeners.delete(fn);
  }

  /** Speaks `req`. Returns false when it was not spoken (muted, no speech, a rep number that would queue). */
  speak(req: SpeakRequest): boolean {
    return this.utter(req, () => undefined);
  }

  /** Speaks `req` and resolves when it has ended (at once when it was not spoken). Never rejects. */
  say(req: SpeakRequest | string): Promise<void> {
    const r = typeof req === 'string' ? { text: req } : req;
    return new Promise((resolve) => {
      if (!this.utter(r, resolve)) resolve();
    });
  }

  private setOpen(n: number) {
    const was = this.open > 0;
    this.open = Math.max(0, n);
    const now = this.open > 0;
    if (was !== now) for (const fn of [...this.listeners]) fn(now);
  }

  private utter(req: SpeakRequest, done: () => void): boolean {
    const synth = this.synth;
    if (!synth || this.settings.muted) return false;
    const kind = req.kind ?? 'cue';
    if (kind === 'rep' && !this.settings.speakReps) return false;
    // A rep number is stale a second later: never queue it behind other speech.
    if (kind === 'rep' && (synth.speaking || synth.pending)) return false;
    try {
      const u = this.make(req.text);
      u.volume = this.settings.volume;
      const name = this.settings.voiceName;
      if (name) {
        const voice = this.voices().find((v) => v.name === name);
        if (voice) u.voice = voice;
      }
      let ended = false;
      let fallback: ReturnType<typeof setTimeout> | null = null;
      let extensions = 0;
      const end = () => {
        if (ended) return;
        ended = true;
        if (fallback) clearTimeout(fallback);
        fallback = null;
        this.setOpen(this.open - 1);
        done();
      };
      const estimate = (charsLeft: number) =>
        END_FALLBACK_BASE_MS + Math.max(0, charsLeft) * END_FALLBACK_PER_CHAR_MS;
      const arm = (ms: number) => {
        if (ended) return;
        if (fallback) clearTimeout(fallback);
        fallback = setTimeout(onFallback, ms);
      };
      const onFallback = () => {
        fallback = null;
        let busy: boolean;
        try {
          busy = synth.speaking || synth.pending;
        } catch {
          busy = false;
        }
        if (busy && extensions < END_FALLBACK_MAX_EXTENSIONS) {
          extensions++;
          arm(END_FALLBACK_BASE_MS);
          return;
        }
        end();
      };
      const onStart = () => arm(estimate(req.text.length));
      const onBoundary = (e: Event) => {
        const at = (e as Partial<SpeechSynthesisEvent>).charIndex;
        arm(estimate(req.text.length - (typeof at === 'number' ? at : 0)));
      };
      if (typeof u.addEventListener === 'function') {
        u.addEventListener('end', end);
        u.addEventListener('error', end);
        u.addEventListener('start', onStart);
        u.addEventListener('boundary', onBoundary);
      } else {
        u.onend = end;
        u.onerror = end;
        u.onstart = onStart;
        u.onboundary = onBoundary;
      }
      if (req.interrupt) synth.cancel();
      this.setOpen(this.open + 1);
      arm(estimate(req.text.length));
      try {
        synth.speak(u);
      } catch {
        end();
        return false;
      }
      return true;
    } catch {
      return false; // speech failing must never stop a set
    }
  }

  cancel(): void {
    try {
      this.synth?.cancel();
    } catch {
      // nothing to cancel
    }
  }
}

// ---- voice input (FR-26) ----

export type VoiceCommand = 'pause' | 'resume' | 'end-set' | 'too-easy' | 'too-hard' | 'pain';

/** The fixed command set; each also has an on-screen button. */
export const COMMAND_PHRASES: Record<VoiceCommand, string[]> = {
  pause: ['pause'],
  resume: ['resume'],
  'end-set': ['end set', 'end the set'],
  'too-easy': ['too easy'],
  'too-hard': ['too hard'],
  pain: ['pain'],
};

const normalise = (s: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

/** The one command a transcript contains (whole words), or null for anything else or more than one. */
export function parseVoiceCommand(transcript: string): VoiceCommand | null {
  const text = ` ${normalise(transcript)} `;
  const found = (Object.keys(COMMAND_PHRASES) as VoiceCommand[]).filter((c) =>
    COMMAND_PHRASES[c].some((p) => text.includes(` ${p} `)),
  );
  return found.length === 1 ? found[0]! : null;
}

/** Words that end a set while it runs (CR-1.11), besides FR-26's "end set". */
const END_WORDS = /\b(stop|done|end set|end the set|finished)\b/;

/**
 * A command spoken during a set in the voice-first workout: FR-26's commands, plus "stop" and "done" ending the set
 * (CR-1.11). Null for anything else.
 */
export function parseSetCommand(transcript: string): VoiceCommand | null {
  const command = parseVoiceCommand(transcript);
  if (command) return command;
  return END_WORDS.test(normalise(transcript)) ? 'end-set' : null;
}

/** The browser's SpeechRecognition constructor (prefixed in Chrome). */
export interface RecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: RecognitionResultEvent) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort?(): void;
}
export type RecognitionCtor = new () => RecognitionLike;
interface RecognitionResultEvent {
  resultIndex: number;
  results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }>;
}

export function browserRecognition(): RecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const w = window as unknown as {
    SpeechRecognition?: RecognitionCtor;
    webkitSpeechRecognition?: RecognitionCtor;
  };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

/** Restart delay after `no-speech` / `aborted`: 1 s, doubling to 30 s, so a failing recogniser cannot spin. */
const RESTART_MIN_MS = 1000;
const RESTART_MAX_MS = 30_000;

export interface RecognitionOptions {
  /** FR-26 commands found in what was heard. */
  onCommand?: (command: VoiceCommand, transcript: string) => void;
  /** Every final transcript, as heard (the voice-first workout parses it itself). */
  onTranscript?: (transcript: string) => void;
  onError?: (kind: 'denied' | 'unavailable' | 'network') => void;
  /** Defaults to the browser's. `null` = none. */
  ctor?: RecognitionCtor | null;
}

export interface RecognitionHandle {
  stop(): void;
  /** Stops hearing until `resume` (the app is speaking): results that arrive meanwhile are dropped. */
  pause(): void;
  resume(): void;
}

/** Starts listening (this is when the browser asks for the microphone). Null when there is no recognition. */
export function startRecognition(opts: RecognitionOptions): RecognitionHandle | null {
  const Ctor = opts.ctor === undefined ? browserRecognition() : opts.ctor;
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = 'en-US';
  rec.continuous = true;
  rec.interimResults = false;
  let active = true;
  let paused = false;
  let running = false;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let backoff = RESTART_MIN_MS;
  let waitBeforeRestart = false;
  const begin = () => {
    try {
      rec.start();
      running = true;
    } catch {
      // still stopping: onend starts it again
    }
  };
  rec.onresult = (e) => {
    backoff = RESTART_MIN_MS; // the recogniser is working again
    if (paused) return; // our own voice, or something said over it
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const text = e.results[i]?.[0]?.transcript ?? '';
      if (!text.trim()) continue;
      opts.onTranscript?.(text);
      if (opts.onCommand) {
        const command = parseVoiceCommand(text);
        if (command) opts.onCommand(command, text);
      }
    }
  };
  rec.onerror = (e) => {
    if (e.error === 'not-allowed' || e.error === 'service-not-allowed') {
      active = false; // blocked: do not loop on a refused microphone
      opts.onError?.('denied');
    } else if (e.error === 'audio-capture') {
      active = false;
      opts.onError?.('unavailable');
    } else if (e.error === 'network') {
      active = false; // the vendor's service cannot be reached: restarting would only loop
      opts.onError?.('network');
    } else if (e.error === 'no-speech' || e.error === 'aborted') {
      waitBeforeRestart = true; // the session ends right after this; start again, but not at once
    }
  };
  // The browser ends a session after silence: start again while the user still wants it.
  rec.onend = () => {
    running = false;
    if (!active || paused) return;
    const restart = () => {
      timer = null;
      if (!active || paused || running) return;
      try {
        rec.start();
        running = true;
      } catch {
        active = false;
      }
    };
    if (waitBeforeRestart) {
      waitBeforeRestart = false;
      timer = setTimeout(restart, backoff);
      backoff = Math.min(backoff * 2, RESTART_MAX_MS);
    } else restart();
  };
  try {
    rec.start();
    running = true;
  } catch {
    return null;
  }
  const halt = () => {
    if (timer) clearTimeout(timer);
    timer = null;
    try {
      if (rec.abort) rec.abort();
      else rec.stop();
    } catch {
      // already stopped
    }
  };
  return {
    stop() {
      active = false;
      if (timer) clearTimeout(timer);
      timer = null;
      try {
        rec.stop();
      } catch {
        // already stopped
      }
    },
    pause() {
      if (!active || paused) return;
      paused = true;
      halt();
    },
    resume() {
      if (!active || !paused) return;
      paused = false;
      if (!running) begin();
    },
  };
}

export interface VoiceSessionOptions {
  speaker: Speaker;
  onTranscript: (transcript: string) => void;
  onError?: (kind: 'denied' | 'unavailable' | 'network') => void;
  ctor?: RecognitionCtor | null;
}

/**
 * The voice-first workout's one microphone (CR-1.12, ST-26): a single recognition that is paused while the speaker
 * talks, so it never hears its own prompts, and resumes when speech ends. `listening` is true only while it hears.
 */
export class VoiceSession {
  private handle: RecognitionHandle | null = null;
  private unsubscribe: (() => void) | null = null;
  private failed = false;

  constructor(private readonly opts: VoiceSessionOptions) {}

  /** Starts listening. False when the browser has no recognition. */
  start(): boolean {
    if (this.handle) return true;
    this.failed = false;
    this.handle = startRecognition({
      ctor: this.opts.ctor,
      onTranscript: (t) => this.opts.onTranscript(t),
      onError: (kind) => {
        this.failed = true;
        this.opts.onError?.(kind);
      },
    });
    if (!this.handle) return false;
    if (this.opts.speaker.speaking) this.handle.pause();
    this.unsubscribe = this.opts.speaker.onActivity((speaking) => {
      if (speaking) this.handle?.pause();
      else this.handle?.resume();
    });
    return true;
  }

  /** Hearing now: started, not failed, and the app is not speaking. */
  get listening(): boolean {
    return !!this.handle && !this.failed && !this.opts.speaker.speaking;
  }

  stop(): void {
    this.unsubscribe?.();
    this.unsubscribe = null;
    this.handle?.stop();
    this.handle = null;
  }
}

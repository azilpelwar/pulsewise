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

export class Speaker {
  private readonly synth: SynthLike | null;
  private readonly make: (text: string) => SpeechSynthesisUtterance;
  private settings: VoiceSettings = DEFAULT_VOICE_SETTINGS;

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

  /** Speaks `req`. Returns false when it was not spoken (muted, no speech, a rep number that would queue). */
  speak(req: SpeakRequest): boolean {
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
      if (req.interrupt) synth.cancel();
      synth.speak(u);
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
  onCommand: (command: VoiceCommand, transcript: string) => void;
  onError?: (kind: 'denied' | 'unavailable' | 'network') => void;
  /** Defaults to the browser's. `null` = none. */
  ctor?: RecognitionCtor | null;
}

/** Starts listening (this is when the browser asks for the microphone). Null when there is no recognition. */
export function startRecognition(opts: RecognitionOptions): { stop(): void } | null {
  const Ctor = opts.ctor === undefined ? browserRecognition() : opts.ctor;
  if (!Ctor) return null;
  const rec = new Ctor();
  rec.lang = 'en-US';
  rec.continuous = true;
  rec.interimResults = false;
  let active = true;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let backoff = RESTART_MIN_MS;
  let waitBeforeRestart = false;
  rec.onresult = (e) => {
    backoff = RESTART_MIN_MS; // the recogniser is working again
    for (let i = e.resultIndex; i < e.results.length; i++) {
      const text = e.results[i]?.[0]?.transcript ?? '';
      const command = parseVoiceCommand(text);
      if (command) opts.onCommand(command, text);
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
    if (!active) return;
    const restart = () => {
      timer = null;
      if (!active) return;
      try {
        rec.start();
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
  } catch {
    return null;
  }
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
  };
}

// @covers Workout, profile
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_VOICE_SETTINGS,
  Speaker,
  VoiceSession,
  parseVoiceCommand,
  readVoiceSettings,
  startRecognition,
  type RecognitionCtor,
} from './voice';

function fakeSynth(voices: { name: string }[] = [{ name: 'Alex' }, { name: 'Samantha' }]) {
  return {
    speaking: false,
    pending: false,
    speak: vi.fn(),
    cancel: vi.fn(),
    getVoices: () => voices as SpeechSynthesisVoice[],
  };
}
const utterance = (text: string) => ({ text, volume: 1, voice: null as unknown }) as SpeechSynthesisUtterance;

describe('Speaker', () => {
  it('speaks with the volume and voice from the settings', () => {
    const synth = fakeSynth();
    const speaker = new Speaker({ synth, makeUtterance: utterance });
    speaker.configure({ muted: false, volume: 0.4, voiceName: 'Samantha', speakReps: true });
    expect(speaker.speak({ text: 'Chest up' })).toBe(true);
    const u = synth.speak.mock.calls[0]![0] as { text: string; volume: number; voice: { name: string } };
    expect(u.text).toBe('Chest up');
    expect(u.volume).toBe(0.4);
    expect(u.voice.name).toBe('Samantha');
  });

  it('says nothing when muted or when the browser has no speech', () => {
    const synth = fakeSynth();
    const speaker = new Speaker({ synth, makeUtterance: utterance });
    speaker.configure({ ...DEFAULT_VOICE_SETTINGS, muted: true });
    expect(speaker.speak({ text: 'Chest up' })).toBe(false);
    expect(synth.speak).not.toHaveBeenCalled();
    const none = new Speaker({ synth: null });
    expect(none.supported).toBe(false);
    expect(none.speak({ text: 'x' })).toBe(false);
    expect(none.voices()).toEqual([]);
  });

  it('cuts off what is playing for an interrupting (stop) cue', () => {
    const synth = fakeSynth();
    const speaker = new Speaker({ synth, makeUtterance: utterance });
    speaker.speak({ text: 'Stop', interrupt: true });
    expect(synth.cancel).toHaveBeenCalledBefore(synth.speak);
    speaker.speak({ text: 'Chest up' });
    expect(synth.cancel).toHaveBeenCalledTimes(1);
  });

  it('drops a rep number instead of queueing it behind speech', () => {
    const synth = fakeSynth();
    const speaker = new Speaker({ synth, makeUtterance: utterance });
    synth.speaking = true;
    expect(speaker.speak({ text: '3', kind: 'rep' })).toBe(false);
    synth.speaking = false;
    expect(speaker.speak({ text: '4', kind: 'rep' })).toBe(true);
  });

  it('skips rep numbers when "speak rep numbers" is off', () => {
    const speaker = new Speaker({ synth: fakeSynth(), makeUtterance: utterance });
    speaker.configure({ ...DEFAULT_VOICE_SETTINGS, speakReps: false });
    expect(speaker.speak({ text: '2', kind: 'rep' })).toBe(false);
    expect(speaker.speak({ text: 'Chest up', kind: 'cue' })).toBe(true);
  });

  it('keeps going when the browser throws', () => {
    const synth = fakeSynth();
    synth.speak.mockImplementation(() => {
      throw new Error('boom');
    });
    expect(new Speaker({ synth, makeUtterance: utterance }).speak({ text: 'x' })).toBe(false);
  });
});

describe('readVoiceSettings', () => {
  it('fills defaults and clamps what the profile holds', () => {
    expect(readVoiceSettings(undefined)).toEqual(DEFAULT_VOICE_SETTINGS);
    expect(readVoiceSettings({ muted: true, volume: 7, voiceName: '', speakReps: false })).toEqual({
      muted: true,
      volume: 1,
      voiceName: null,
      speakReps: false,
    });
    expect(readVoiceSettings({ volume: -1 }).volume).toBe(0);
  });
});

describe('parseVoiceCommand', () => {
  it('maps the fixed command set (FR-26)', () => {
    const cases: [string, ReturnType<typeof parseVoiceCommand>][] = [
      ['pause', 'pause'],
      ['Resume.', 'resume'],
      ['end set', 'end-set'],
      ['End the set', 'end-set'],
      ['too easy', 'too-easy'],
      ['that was too hard', 'too-hard'],
      ['PAIN', 'pain'],
      ['okay pause now', 'pause'],
    ];
    for (const [said, command] of cases) expect(parseVoiceCommand(said), said).toBe(command);
  });

  it('ignores anything else and ambiguous phrases', () => {
    expect(parseVoiceCommand('hello there')).toBeNull();
    expect(parseVoiceCommand('')).toBeNull();
    expect(parseVoiceCommand('pause and resume')).toBeNull();
    expect(parseVoiceCommand('painting')).toBeNull();
  });
});

describe('startRecognition', () => {
  class Fake {
    static last: Fake;
    lang = '';
    continuous = false;
    interimResults = false;
    onresult: ((e: unknown) => void) | null = null;
    onerror: ((e: { error: string }) => void) | null = null;
    onend: (() => void) | null = null;
    start = vi.fn();
    stop = vi.fn();
    abort = vi.fn();
    constructor() {
      Fake.last = this;
    }
  }
  const result = (text: string) => ({ resultIndex: 0, results: [[{ transcript: text }]] });

  it('starts listening, reports commands, and stops', () => {
    const onCommand = vi.fn();
    const handle = startRecognition({ onCommand, ctor: Fake as unknown as RecognitionCtor })!;
    expect(Fake.last.start).toHaveBeenCalledTimes(1);
    Fake.last.onresult!(result('end set'));
    Fake.last.onresult!(result('blah'));
    expect(onCommand).toHaveBeenCalledTimes(1);
    expect(onCommand).toHaveBeenCalledWith('end-set', 'end set');
    handle.stop();
    expect(Fake.last.stop).toHaveBeenCalled();
    Fake.last.onend!(); // after stop it does not restart
    expect(Fake.last.start).toHaveBeenCalledTimes(1);
  });

  it('restarts when the browser ends the session, and reports a blocked microphone', () => {
    const onError = vi.fn();
    startRecognition({ onCommand: vi.fn(), onError, ctor: Fake as unknown as RecognitionCtor });
    Fake.last.onend!();
    expect(Fake.last.start).toHaveBeenCalledTimes(2);
    Fake.last.onerror!({ error: 'not-allowed' });
    expect(onError).toHaveBeenCalledWith('denied');
    Fake.last.onend!(); // blocked: no restart loop
    expect(Fake.last.start).toHaveBeenCalledTimes(2);
  });

  it('does not restart in a tight loop after a network error, and backs off after no-speech', () => {
    vi.useFakeTimers();
    try {
      const onError = vi.fn();
      startRecognition({ onCommand: vi.fn(), onError, ctor: Fake as unknown as RecognitionCtor });
      Fake.last.onerror!({ error: 'network' });
      Fake.last.onend!();
      vi.advanceTimersByTime(120_000);
      expect(onError).toHaveBeenCalledWith('network');
      expect(Fake.last.start).toHaveBeenCalledTimes(1);

      startRecognition({ onCommand: vi.fn(), ctor: Fake as unknown as RecognitionCtor });
      Fake.last.onerror!({ error: 'no-speech' });
      Fake.last.onend!();
      expect(Fake.last.start).toHaveBeenCalledTimes(1); // not at once
      vi.advanceTimersByTime(1000);
      expect(Fake.last.start).toHaveBeenCalledTimes(2);
      Fake.last.onerror!({ error: 'no-speech' });
      Fake.last.onend!();
      vi.advanceTimersByTime(1000);
      expect(Fake.last.start).toHaveBeenCalledTimes(2); // the delay doubled
      vi.advanceTimersByTime(1000);
      expect(Fake.last.start).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns null when the browser has no speech recognition', () => {
    expect(startRecognition({ onCommand: vi.fn(), ctor: null })).toBeNull();
  });
});

describe('VoiceSession', () => {
  class Rec {
    static last: Rec;
    lang = '';
    continuous = false;
    interimResults = false;
    onresult: ((e: unknown) => void) | null = null;
    onerror: ((e: { error: string }) => void) | null = null;
    onend: (() => void) | null = null;
    running = false;
    start = vi.fn(() => {
      if (this.running) throw new Error('InvalidStateError');
      this.running = true;
    });
    stop = vi.fn(() => this.end());
    abort = vi.fn(() => this.end());
    constructor() {
      Rec.last = this;
    }
    private end() {
      if (!this.running) return;
      this.running = false;
      queueMicrotask(() => this.onend?.());
    }
    hear(text: string) {
      this.onresult?.({ resultIndex: 0, results: [[{ transcript: text }]] });
    }
  }
  /** An utterance the test finishes by hand. */
  class Utterance extends EventTarget {
    volume = 1;
    voice: unknown = null;
    constructor(public text: string) {
      super();
    }
  }

  it('pauses recognition while speaking', async () => {
    const spoken: Utterance[] = [];
    const synth = { ...fakeSynth(), speak: vi.fn((u: Utterance) => void spoken.push(u)) };
    const speaker = new Speaker({
      synth: synth as never,
      makeUtterance: (t) => new Utterance(t) as unknown as SpeechSynthesisUtterance,
    });
    const heard: string[] = [];
    const session = new VoiceSession({
      speaker,
      ctor: Rec as unknown as RecognitionCtor,
      onTranscript: (t) => heard.push(t),
    });
    expect(session.start()).toBe(true);
    const rec = Rec.last;
    expect(rec.running).toBe(true);
    expect(session.listening).toBe(true);

    // The coach speaks: recognition stops, and its own words are never heard.
    const said = speaker.say('How hard was that, from 1 to 10?');
    expect(rec.abort).toHaveBeenCalledTimes(1);
    expect(session.listening).toBe(false);
    rec.hear('How hard was that from 1 to 10');
    await Promise.resolve();
    expect(rec.running).toBe(false);
    expect(heard).toEqual([]);

    // Speech ends: recognition starts again and hears the answer.
    spoken[0]!.dispatchEvent(new Event('end'));
    await said;
    await Promise.resolve();
    expect(rec.running).toBe(true);
    expect(rec.start).toHaveBeenCalledTimes(2);
    expect(session.listening).toBe(true);
    rec.hear('seven');
    expect(heard).toEqual(['seven']);

    // Rep numbers and cues during a set pause it too; stopping ends it for good.
    speaker.speak({ text: '3', kind: 'rep' });
    expect(session.listening).toBe(false);
    spoken[1]!.dispatchEvent(new Event('end'));
    await Promise.resolve();
    expect(session.listening).toBe(true);
    session.stop();
    expect(rec.stop).toHaveBeenCalled();
    speaker.speak({ text: 'Go' });
    spoken[2]!.dispatchEvent(new Event('end'));
    await Promise.resolve();
    expect(rec.start).toHaveBeenCalledTimes(3); // the restart after "3" only, nothing after stop
  });

  it('keeps the microphone closed while the engine is still speaking, even past the end fallback', async () => {
    vi.useFakeTimers();
    try {
      const spoken: Utterance[] = [];
      const synth = { ...fakeSynth(), speak: vi.fn((u: Utterance) => void spoken.push(u)) };
      const speaker = new Speaker({
        synth: synth as never,
        makeUtterance: (t) => new Utterance(t) as unknown as SpeechSynthesisUtterance,
      });
      const session = new VoiceSession({
        speaker,
        ctor: Rec as unknown as RecognitionCtor,
        onTranscript: () => undefined,
      });
      session.start();
      const text = 'You did 4 reps. How hard was that, from 1 to 10?';
      const fallback = 2000 + text.length * 90;
      void speaker.say(text);
      synth.speaking = true;
      // Queued behind other speech: it starts late, so the estimate restarts from the start event.
      await vi.advanceTimersByTimeAsync(fallback - 100);
      spoken[0]!.dispatchEvent(new Event('start'));
      await vi.advanceTimersByTimeAsync(fallback - 100);
      expect(session.listening).toBe(false);
      // A slow voice: each word boundary moves the deadline on.
      for (let i = 0; i < 5; i++) {
        spoken[0]!.dispatchEvent(Object.assign(new Event('boundary'), { charIndex: 10 }));
        await vi.advanceTimersByTimeAsync(fallback - 100);
        expect(speaker.speaking).toBe(true);
      }
      // No more events, but the engine still says it is speaking: wait on.
      await vi.advanceTimersByTimeAsync(fallback + 4000);
      expect(speaker.speaking).toBe(true);
      // The engine fell silent and the end event was lost: the fallback ends it and the microphone opens again.
      synth.speaking = false;
      await vi.advanceTimersByTimeAsync(2000);
      expect(speaker.speaking).toBe(false);
      await vi.advanceTimersByTimeAsync(0);
      expect(session.listening).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it('still ends a stuck utterance when the engine never stops reporting speech', async () => {
    vi.useFakeTimers();
    try {
      const synth = { ...fakeSynth(), speak: vi.fn() };
      const speaker = new Speaker({
        synth: synth as never,
        makeUtterance: (t) => new Utterance(t) as unknown as SpeechSynthesisUtterance,
      });
      void speaker.say('Hi');
      synth.speaking = true;
      await vi.advanceTimersByTimeAsync(2000 + 2 * 90 + 15 * 2000 + 10);
      expect(speaker.speaking).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });
});

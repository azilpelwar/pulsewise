// @covers Workout, profile
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_VOICE_SETTINGS,
  Speaker,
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

// @covers Workout
import { describe, expect, it } from 'vitest';
import { createSetDialog } from './dialog';
import { describeSpot, resolveAnswer, shouldAskModel, type ModelReading } from './understand';

const reading = (o: Partial<ModelReading> = {}): ModelReading => ({
  effort: null,
  pain: null,
  painLocation: null,
  side: null,
  next: null,
  command: null,
  confidence: 0.9,
  ...o,
});

describe('shouldAskModel', () => {
  it.each([
    ['rpe', 'seven', false],
    ['pain', 'no', false],
    ['next', 'next set', false],
    ['rpe', 'stop, it hurts', false], // a pain word the rules caught: never wait
    ['rpe', 'repeat that', false],
    ['rpe', 'could have done a couple more', true], // not understood by the rules
    ['pain', 'my left knee felt a bit off on the last few', true], // understood (mild) but long: may name a place
    ['pain', '', false],
  ] as const)('%s "%s" → %s', (kind, transcript, ask) => {
    expect(shouldAskModel(kind, transcript)).toBe(ask);
  });
});

describe('resolveAnswer', () => {
  it('keeps the rules answer when there is no model reading', () => {
    expect(resolveAnswer('rpe', 'seven', null).answer).toEqual({ type: 'rpe', value: 7 });
    expect(resolveAnswer('rpe', 'could have done a couple more', null).answer).toBeNull();
  });

  it('fills an effort the rules did not understand when the model is confident', () => {
    const u = resolveAnswer('rpe', 'could have done a couple more', reading({ effort: 6 }));
    expect(u.answer).toEqual({ type: 'rpe', value: 6 });
  });

  it('ignores an unsure model for effort, next step and commands', () => {
    const unsure = reading({ effort: 6, next: 'finish', command: 'stop', confidence: 0.4 });
    expect(resolveAnswer('rpe', 'hmm whatever', unsure).answer).toBeNull();
    expect(resolveAnswer('next', 'hmm whatever', unsure).answer).toBeNull();
  });

  it('never lets the model overrule an effort number the rules heard', () => {
    expect(resolveAnswer('rpe', 'it was a solid eight', reading({ effort: 3 })).answer).toEqual({
      type: 'rpe',
      value: 8,
    });
  });

  it('takes the more cautious pain reading: the model can raise mild to pain, with the place', () => {
    const u = resolveAnswer(
      'pain',
      'my left knee felt a bit off on the last few',
      reading({ pain: 'pain', painLocation: 'knee', side: 'left' }),
    );
    expect(u.answer).toEqual({ type: 'pain', value: 'pain' });
    expect(u.spot).toEqual({ location: 'knee', side: 'left' });
  });

  it('never lowers a pain the rules heard, whatever the model says', () => {
    const u = resolveAnswer('pain', 'yes it hurts a lot', reading({ pain: 'none', confidence: 1 }));
    expect(u.answer).toEqual({ type: 'pain', value: 'pain' });
    const m = resolveAnswer('pain', 'a little sore', reading({ pain: 'none', confidence: 1 }));
    expect(m.answer).toEqual({ type: 'pain', value: 'mild_discomfort' });
  });

  it('counts a pain reading from a lower confidence than other fields', () => {
    const u = resolveAnswer('pain', 'my wrist felt weird', reading({ pain: 'pain', confidence: 0.35 }));
    expect(u.answer).toEqual({ type: 'pain', value: 'pain' });
    expect(
      resolveAnswer('pain', 'my wrist felt weird', reading({ pain: 'pain', confidence: 0.1 })).answer,
    ).toBeNull();
  });

  it('jumps to pain from the effort question and keeps an effort said in the same breath', () => {
    const u = resolveAnswer(
      'rpe',
      'about a six but my shoulder felt off',
      reading({ effort: 6, pain: 'pain', painLocation: 'shoulder' }),
    );
    expect(u.answer).toEqual({ type: 'pain', value: 'pain' });
    expect(u.effort).toBe(6);
    expect(u.spot).toEqual({ location: 'shoulder', side: null });
  });

  it('settles a "yes" at the pain question when the model hears mild discomfort', () => {
    expect(resolveAnswer('pain', 'yes', null).answer).toEqual({ type: 'clarify' });
    expect(
      resolveAnswer('pain', 'yeah my calves are a bit tight', reading({ pain: 'mild_discomfort' })).answer,
    ).toEqual({
      type: 'pain',
      value: 'mild_discomfort',
    });
  });

  it('never lets the model skip or stop past the pain question; it may only ask to repeat it', () => {
    expect(resolveAnswer('pain', 'move on knee is iffy', reading({ command: 'skip' })).answer).toBeNull();
    expect(resolveAnswer('pain', 'move on knee is iffy', reading({ command: 'stop' })).answer).toBeNull();
    expect(resolveAnswer('painDetail', 'whatever move on', reading({ command: 'skip' })).answer).toBeNull();
    expect(resolveAnswer('pain', 'say that once more', reading({ command: 'repeat' })).answer).toEqual({
      type: 'command',
      command: 'repeat',
    });
  });

  it('treats "none" at "Mild discomfort or pain?" as not an answer', () => {
    expect(resolveAnswer('painDetail', 'it was nothing really', reading({ pain: 'none' })).answer).toEqual({
      type: 'clarify',
    });
  });

  it('reads a free next-step answer and a command', () => {
    expect(resolveAnswer('next', 'let us call it a day', reading({ next: 'finish' })).answer).toEqual({
      type: 'next',
      value: 'finish',
    });
    expect(
      resolveAnswer('rpe', 'sorry could you ask me that again', reading({ command: 'repeat' })).answer,
    ).toEqual({
      type: 'command',
      command: 'repeat',
    });
  });

  it('pain from the model at the next question jumps to pain', () => {
    const u = resolveAnswer(
      'next',
      'I think my lower back is not happy',
      reading({ pain: 'pain', painLocation: 'lower_back' }),
    );
    expect(u.answer).toEqual({ type: 'pain', value: 'pain' });
  });
});

describe('createSetDialog with a model reading', () => {
  it('stops the exercise on pain the model heard and carries where it hurts', () => {
    const d = createSetDialog();
    d.start({ reps: 10 });
    d.hear('seven');
    const e = d.hear(
      'my left knee felt a bit off on the last few',
      reading({ pain: 'pain', painLocation: 'knee', side: 'left' }),
    );
    const stop = e.find((x) => x.type === 'show' && x.key === 'painStop');
    expect(stop).toMatchObject({ rpe: 7, painLocation: { location: 'knee', side: 'left' } });
    const r = d.hear('finish');
    expect(r.at(-1)).toEqual({
      type: 'result',
      rpe: 7,
      pain: 'pain',
      next: 'finish',
      painLocation: { location: 'knee', side: 'left' },
    });
  });

  it('re-prompts as before when neither the rules nor the model understood', () => {
    const d = createSetDialog();
    d.start({ reps: 10 });
    const e = d.hear('banana', reading({ confidence: 0.2 }));
    expect(e.find((x) => x.type === 'say')).toMatchObject({ key: 'reprompt' });
  });
});

describe('describeSpot', () => {
  it('names the side and place', () => {
    expect(describeSpot({ location: 'lower_back', side: null })).toBe('lower back');
    expect(describeSpot({ location: 'knee', side: 'left' })).toBe('left knee');
    expect(describeSpot({ location: 'shoulder', side: 'both' })).toBe('both sides, shoulder');
  });
});

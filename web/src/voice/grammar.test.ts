// @covers Workout
import { describe, expect, it } from 'vitest';
import { parseAnswer, parseEffort } from './grammar';

const rpe = (v: number) => ({ type: 'rpe', value: v });
const pain = (v: string) => ({ type: 'pain', value: v });
const next = (v: string) => ({ type: 'next', value: v });
const cmd = (v: string) => ({ type: 'command', command: v });

describe('parseAnswer', () => {
  it('understands numbers, effort words and pain phrases', () => {
    const rpeCases: [string, number | null][] = [
      ['7', 7],
      ['seven', 7],
      ['a seven', 7],
      ['about 7', 7],
      ['about a six', 6],
      ['10', 10],
      ['ten', 10],
      ['one', 1],
      ['Um, like, a seven.', 7],
      ['SEVEN!', 7],
      ['  7  ', 7],
      ['it was a 7 out of 10', 7],
      ['easy', 3],
      ['moderate', 5],
      ['hard', 7],
      ['very hard', 9],
      ['really hard', 9],
      ['max', 10],
      ['Pretty hard, I guess.', 7],
      ['eleven', null],
      ['11', null],
      ['zero', null],
      ['0', null],
      ['six or seven', null],
      ['6 7', null],
      ['not hard', null],
      ['banana', null],
      ['', null],
      ['   ', null],
      ['...', null],
    ];
    for (const [text, want] of rpeCases) {
      expect(parseAnswer('rpe', text), `rpe: "${text}"`).toEqual(want === null ? null : rpe(want));
    }
  });

  it('reads pain answers with no pain before pain', () => {
    const cases: [string, ReturnType<typeof pain> | { type: string } | null][] = [
      ['no', pain('none')],
      ['No.', pain('none')],
      ['none', pain('none')],
      ['no pain', pain('none')],
      ['No pain at all', pain('none')],
      ['nope', pain('none')],
      ['all good', pain('none')],
      ["I'm fine", pain('none')],
      ['a bit sore', pain('mild_discomfort')],
      ['um, a bit sore', pain('mild_discomfort')],
      ['a little', pain('mild_discomfort')],
      ['mild', pain('mild_discomfort')],
      ['mild discomfort', pain('mild_discomfort')],
      ['slightly tight', pain('mild_discomfort')],
      ['it hurts', pain('pain')],
      ['It hurts!', pain('pain')],
      ['pain', pain('pain')],
      ['sharp pain', pain('pain')],
      ['a bit of pain', pain('pain')],
      ['ow', pain('pain')],
      ['stop, it hurts', pain('pain')],
      ['yes', { type: 'clarify' }],
      ['yeah', { type: 'clarify' }],
      ['not good', null],
      ['purple', null],
      ['', null],
    ];
    for (const [text, want] of cases) {
      expect(parseAnswer('pain', text), `pain: "${text}"`).toEqual(want);
    }
  });

  it('does not let a negation hide pain elsewhere in the sentence', () => {
    const cases: [string, ReturnType<typeof pain> | { type: string }][] = [
      ['no pain in my knee but my back hurts', pain('pain')],
      ['no pain but it hurts a bit', pain('pain')],
      ['not much pain', pain('mild_discomfort')],
      ['not very much pain', pain('mild_discomfort')],
      ['no pain, just a little tight', pain('mild_discomfort')],
      ['no pain at all', pain('none')],
      ['pain free', pain('none')],
    ];
    for (const [text, want] of cases) {
      expect(parseAnswer('pain', text), `pain: "${text}"`).toEqual(want);
    }
  });

  it('re-prompts a bare no at the pain clarification', () => {
    expect(parseAnswer('painDetail', 'no')).toEqual({ type: 'clarify' });
    expect(parseAnswer('painDetail', 'no pain')).toEqual({ type: 'clarify' });
    expect(parseAnswer('painDetail', 'not much pain')).toEqual(pain('mild_discomfort'));
  });

  it('hears pain words at the effort and next questions', () => {
    for (const kind of ['rpe', 'next'] as const) {
      expect(parseAnswer(kind, 'stop, it hurts'), kind).toEqual(pain('pain'));
      expect(parseAnswer(kind, 'it hurts'), kind).toEqual(pain('pain'));
      expect(parseAnswer(kind, 'ow'), kind).toEqual(pain('pain'));
    }
    expect(parseAnswer('rpe', '7, it hurts')).toEqual(pain('pain'));
    expect(parseAnswer('rpe', '7, no pain')).toEqual({ type: 'rpe', value: 7 });
    expect(parseEffort('seven, it hurts')).toBe(7);
    expect(parseEffort('stop it hurts')).toBeNull();
  });

  it('does not ask to clarify a bare yes at the clarification itself', () => {
    expect(parseAnswer('painDetail', 'yes')).toBeNull();
    expect(parseAnswer('painDetail', 'mild')).toEqual(pain('mild_discomfort'));
    expect(parseAnswer('painDetail', 'discomfort')).toEqual(pain('mild_discomfort'));
    expect(parseAnswer('painDetail', 'pain')).toEqual(pain('pain'));
    expect(parseAnswer('painDetail', 'it hurts')).toEqual(pain('pain'));
  });

  it('maps yes, no and the command words', () => {
    // Commands at the effort and pain questions.
    for (const kind of ['rpe', 'pain'] as const) {
      expect(parseAnswer(kind, 'repeat')).toEqual(cmd('repeat'));
      expect(parseAnswer(kind, 'Repeat that, please')).toEqual(cmd('repeat'));
      expect(parseAnswer(kind, 'stop')).toEqual(cmd('stop'));
      expect(parseAnswer(kind, 'Um, stop.')).toEqual(cmd('stop'));
      expect(parseAnswer(kind, 'skip')).toEqual(cmd('skip'));
      expect(parseAnswer(kind, 'finish')).toEqual(cmd('finish'));
      expect(parseAnswer(kind, 'done')).toEqual(cmd('finish'));
      expect(parseAnswer(kind, "I'm done")).toEqual(cmd('finish'));
    }
    expect(parseAnswer('painDetail', 'stop')).toEqual(cmd('stop'));
    expect(parseAnswer('painDetail', 'repeat')).toEqual(cmd('repeat'));

    // The next-step question.
    const nextCases: [string, ReturnType<typeof next> | ReturnType<typeof cmd> | null][] = [
      ['another set', next('nextSet')],
      ['Another set, please', next('nextSet')],
      ['one more', next('nextSet')],
      ['next set', next('nextSet')],
      ['go again', next('nextSet')],
      ['yes', next('nextSet')],
      ['yeah', next('nextSet')],
      ['next exercise', next('nextExercise')],
      ['next', next('nextExercise')],
      ['move on', next('nextExercise')],
      ['skip', next('nextExercise')],
      ['stop', next('finish')],
      ['stop here', next('finish')],
      ['finish', next('finish')],
      ['done', next('finish')],
      ['no', next('finish')],
      ['nope', next('finish')],
      ['repeat', cmd('repeat')],
      ['purple', null],
    ];
    for (const [text, want] of nextCases) {
      expect(parseAnswer('next', text), `next: "${text}"`).toEqual(want);
    }
  });
});

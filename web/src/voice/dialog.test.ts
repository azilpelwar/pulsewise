// @covers Workout
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { PAIN_STOP_MESSAGE } from '@shared/coach';
import { describe, expect, it } from 'vitest';
import { createSetDialog, type DialogEvent } from './dialog';

const says = (events: readonly DialogEvent[]) => events.flatMap((e) => (e.type === 'say' ? [e.text] : []));
const types = (events: readonly DialogEvent[]) => events.map((e) => e.type);
const last = <T>(a: readonly T[]) => a[a.length - 1]!;

describe('createSetDialog', () => {
  it('runs RPE, pain, recommendation and next step in order', () => {
    const d = createSetDialog();
    const e1 = d.start({ reps: 10 });
    expect(says(e1)).toEqual(['You did 10 reps. How hard was that, from 1 to 10?']);
    expect(types(e1)).toEqual(['say', 'show', 'listen']);
    const show = e1.find((e) => e.type === 'show');
    expect(show && show.type === 'show' && show.choices.map((c) => c.id)).toEqual([
      '1',
      '2',
      '3',
      '4',
      '5',
      '6',
      '7',
      '8',
      '9',
      '10',
    ]);
    expect(last(e1)).toEqual({ type: 'listen', kind: 'rpe' });

    const e2 = d.hear('about a seven');
    expect(says(e2)).toEqual(['Any pain?']);
    expect(last(e2)).toEqual({ type: 'listen', kind: 'pain' });

    const e3 = d.hear('no pain');
    expect(e3).toEqual([{ type: 'needRecommendation', rpe: 7, pain: 'none' }]);

    const e4 = d.recommend({ message: 'Next set: 12 reps.' });
    expect(says(e4)).toEqual(['Next set: 12 reps.', 'Another set, or stop here?']);
    expect(last(e4)).toEqual({ type: 'listen', kind: 'next' });

    const e5 = d.hear('another set');
    expect(last(e5)).toEqual({ type: 'result', rpe: 7, pain: 'none', next: 'nextSet' });
    expect(d.events.filter((e) => e.type === 'result')).toHaveLength(1);
  });

  it('says holds in seconds and singular counts correctly', () => {
    expect(says(createSetDialog().start({ holdSeconds: 45 }))[0]).toBe(
      'You held for 45 seconds. How hard was that, from 1 to 10?',
    );
    expect(says(createSetDialog().start({ holdSeconds: 1 }))[0]).toBe(
      'You held for 1 second. How hard was that, from 1 to 10?',
    );
    expect(says(createSetDialog().start({ reps: 1 }))[0]).toBe(
      'You did 1 rep. How hard was that, from 1 to 10?',
    );
  });

  it('asks a clarifying question for a bare yes to pain', () => {
    const d = createSetDialog();
    d.start({ reps: 5 });
    d.hear('6');
    const e = d.hear('yes');
    expect(says(e)).toEqual(['Mild discomfort or pain?']);
    expect(last(e)).toEqual({ type: 'listen', kind: 'painDetail' });
    expect(last(d.hear('mild'))).toEqual({ type: 'needRecommendation', rpe: 6, pain: 'mild_discomfort' });
  });

  it('treats "stop it hurts" at the effort question as the pain stop, with no effort', () => {
    const d = createSetDialog();
    d.start({ reps: 5 });
    const e = d.hear('stop it hurts');
    expect(says(e)).toEqual([PAIN_STOP_MESSAGE, 'Next exercise, or finish?']);
    const stop = e.find((x) => x.type === 'show' && x.key === 'painStop');
    expect(stop && stop.type === 'show' && stop.rpe).toBeNull();
    expect(last(d.hear('finish'))).toEqual({ type: 'result', rpe: null, pain: 'pain', next: 'finish' });
  });

  it('keeps a spoken effort that came with the pain', () => {
    const d = createSetDialog();
    d.start({ reps: 5 });
    const e = d.hear('seven, it hurts');
    const stop = e.find((x) => x.type === 'show' && x.key === 'painStop');
    expect(stop && stop.type === 'show' && stop.rpe).toBe(7);
  });

  it('hears pain at the next-step question and stops further sets', () => {
    const d = createSetDialog();
    d.start({ reps: 5 });
    d.hear('6');
    d.hear('no');
    d.recommend({ message: 'Nice.' });
    const e = d.hear('it hurts');
    expect(says(e)).toEqual([PAIN_STOP_MESSAGE, 'Next exercise, or finish?']);
    expect(last(d.hear('finish'))).toEqual({ type: 'result', rpe: 6, pain: 'pain', next: 'finish' });
  });

  it('gives the pain stop message and no further set', () => {
    const d = createSetDialog();
    d.start({ reps: 5 });
    d.hear('8');
    const e = d.hear('it hurts');
    expect(types(e)).not.toContain('needRecommendation');
    expect(says(e)).toEqual([PAIN_STOP_MESSAGE, 'Next exercise, or finish?']);
    const choices = e
      .filter((x) => x.type === 'show')
      .flatMap((x) => (x.type === 'show' ? x.choices.map((c) => c.id) : []));
    expect(choices).toEqual(['nextExercise', 'finish']);
    // "another set" is refused: counts as a miss and re-prompts.
    const again = d.hear('another set');
    expect(types(again)).not.toContain('result');
    expect(says(again)[0]).toMatch(/^Sorry, I didn't get that\./);
    expect(last(d.hear('next exercise'))).toEqual({
      type: 'result',
      rpe: 8,
      pain: 'pain',
      next: 'nextExercise',
    });
  });

  it('offers only next exercise or finish when the coach says stop', () => {
    const d = createSetDialog();
    d.start({ reps: 5 });
    d.tap('9');
    d.tap('none');
    const e = d.recommend({ message: 'Rest here.', stop: true });
    expect(says(e)).toEqual(['Rest here.', 'Next exercise, or finish?']);
    expect(last(d.tap('finish'))).toEqual({ type: 'result', rpe: 9, pain: 'none', next: 'finish' });
  });

  it('re-prompts once and then waits for a tap', () => {
    // Two misses.
    const d = createSetDialog();
    d.start({ reps: 10 });
    const first = d.hear('banana');
    expect(says(first)).toEqual([
      "Sorry, I didn't get that. You did 10 reps. How hard was that, from 1 to 10?",
    ]);
    expect(last(first)).toEqual({ type: 'listen', kind: 'rpe' });
    const second = d.hear('eleven');
    expect(types(second)).toEqual(['say', 'waitForTap']);
    expect(says(second)).toEqual(['Please tap an answer on the screen.']);
    // Further misses add nothing; a late voice answer still counts.
    expect(d.hear('purple')).toEqual([]);
    expect(says(d.hear('seven'))).toEqual(['Any pain?']);

    // Two silences of 8 s each.
    const s = createSetDialog();
    s.start({ reps: 10 });
    expect(s.tick(7000)).toEqual([]);
    const s1 = s.tick(1000);
    expect(says(s1)[0]).toMatch(/^Sorry, I didn't get that\./);
    expect(s.tick(7999)).toEqual([]);
    const s2 = s.tick(1);
    expect(types(s2)).toEqual(['say', 'waitForTap']);
    // No more prompting while waiting.
    expect(s.tick(60000)).toEqual([]);
    expect(last(s.tap('4'))).toEqual({ type: 'listen', kind: 'pain' });

    // One miss and one silence also fall back to a tap; counters reset for the next question.
    const m = createSetDialog();
    m.start({ reps: 10 });
    m.hear('banana');
    expect(types(m.tick(8000))).toEqual(['say', 'waitForTap']);
    m.hear('5');
    expect(says(m.hear('banana'))[0]).toMatch(/^Sorry/);
  });

  it('repeats the last prompt', () => {
    const d = createSetDialog();
    d.start({ reps: 10 });
    d.hear('banana'); // one miss
    const r = d.hear('repeat');
    expect(says(r)).toEqual(['You did 10 reps. How hard was that, from 1 to 10?']);
    expect(last(r)).toEqual({ type: 'listen', kind: 'rpe' });
    // Repeating many times never reaches the tap fallback, and the miss count is untouched (one more miss: tap).
    for (let i = 0; i < 4; i++) expect(types(d.hear('say that again'))).not.toContain('waitForTap');
    expect(types(d.hear('banana'))).toContain('waitForTap');

    const p = createSetDialog();
    p.start({ reps: 3 });
    p.hear('4');
    expect(says(p.hear('repeat'))).toEqual(['Any pain?']);
  });

  it('accepts a tap as the answer', () => {
    const d = createSetDialog();
    d.start({ reps: 10 });
    expect(says(d.tap('7'))).toEqual(['Any pain?']);
    // An unknown choice is ignored.
    expect(d.tap('banana')).toEqual([]);
    expect(last(d.tap('mild_discomfort'))).toEqual({
      type: 'needRecommendation',
      rpe: 7,
      pain: 'mild_discomfort',
    });
    // Taps are ignored while the caller computes the recommendation.
    expect(d.tap('nextSet')).toEqual([]);
    d.recommend({ message: 'Ok.' });
    expect(last(d.tap('nextExercise'))).toEqual({
      type: 'result',
      rpe: 7,
      pain: 'mild_discomfort',
      next: 'nextExercise',
    });
    expect(d.tap('finish')).toEqual([]);

    const p = createSetDialog();
    p.start({ reps: 10 });
    p.tap('3');
    p.tap('pain');
    expect(last(p.tap('finish'))).toEqual({ type: 'result', rpe: 3, pain: 'pain', next: 'finish' });
  });

  it('handles stop, finish and skip commands', () => {
    const a = createSetDialog();
    a.start({ reps: 10 });
    const e = a.hear('stop');
    expect(says(e)).toEqual(["Okay, we'll stop here."]);
    expect(last(e)).toEqual({ type: 'result', rpe: null, pain: null, next: 'finish' });

    const b = createSetDialog();
    b.start({ reps: 10 });
    expect(says(b.hear('skip'))).toEqual(['Any pain?']);
    expect(last(b.hear('skip'))).toEqual({ type: 'needRecommendation', rpe: null, pain: null });

    const c = createSetDialog();
    c.start({ holdSeconds: 30 });
    c.hear('6');
    c.hear('no');
    c.recommend({ message: 'Good.' });
    expect(last(c.hear("I'm done"))).toEqual({ type: 'result', rpe: 6, pain: 'none', next: 'finish' });
  });

  it('ignores speech before start and after the result', () => {
    const d = createSetDialog();
    expect(d.hear('seven')).toEqual([]);
    expect(d.tick(10000)).toEqual([]);
    d.start({ reps: 4 });
    d.hear('stop');
    expect(d.hear('seven')).toEqual([]);
  });

  it('stays framework-free', () => {
    const dir = __dirname;
    const files = readdirSync(dir).filter((f) => /\.(ts|tsx)$/.test(f) && !/\.test\./.test(f));
    expect(files.length).toBeGreaterThan(3);
    for (const f of files) {
      const src = readFileSync(join(dir, f), 'utf8')
        .split('\n')
        .filter((l) => !l.trim().startsWith('//'))
        .join('\n');
      expect(src, f).not.toMatch(/from ['"](react|react-dom)(\/|['"])/);
      expect(src, f).not.toMatch(
        /\b(window|document|navigator|speechSynthesis|SpeechRecognition|webkitSpeechRecognition)\b/,
      );
    }
  });
});

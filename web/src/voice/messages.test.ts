// @covers Workout
import { describe, expect, it } from 'vitest';
import { PAIN_STOP_MESSAGE } from '@shared/coach';
import { createSetDialog, type DialogEvent } from './dialog';
import { interpolate, messages, render, type MessageId } from './messages.en';

/** Every event of a long conversation that touches every message key. */
function allEvents(): DialogEvent[] {
  const events: DialogEvent[] = [];
  const run = (d: ReturnType<typeof createSetDialog>, fn: () => DialogEvent[]) => events.push(...fn());
  const d = createSetDialog({ silenceMs: 100 });
  run(d, () => d.start({ reps: 10 }));
  run(d, () => d.hear('blah'));
  run(d, () => d.hear('blah'));
  run(d, () => d.hear('seven'));
  run(d, () => d.hear('yes'));
  run(d, () => d.hear('mild'));
  run(d, () => d.recommend({ message: 'Try 12 reps next time.' }));
  run(d, () => d.hear('another set'));
  for (const start of [{ reps: 1 }, { holdSeconds: 30 }, { holdSeconds: 1 }]) {
    const e = createSetDialog();
    run(e, () => e.start(start));
  }
  const p = createSetDialog();
  run(p, () => p.start({ reps: 8 }));
  run(p, () => p.hear('5'));
  run(p, () => p.hear('it hurts'));
  run(p, () => p.hear('next exercise'));
  const f = createSetDialog();
  run(f, () => f.start({ reps: 8 }));
  run(f, () => f.hear('stop'));
  const g = createSetDialog();
  run(g, () => g.start({ reps: 8 }));
  run(g, () => g.tap('5'));
  run(g, () => g.tap('none'));
  run(g, () => g.recommend({ message: 'Same again.' }));
  run(g, () => g.tap('finish'));
  return events;
}

describe('messages', () => {
  it('takes every dialog string from the English table', () => {
    const events = allEvents();
    const said = new Set<MessageId>();
    for (const e of events) {
      if (e.type === 'say') {
        expect(e.key in messages).toBe(true);
        expect(e.text).toBe(interpolate(messages[e.key].say, e.params));
        said.add(e.key);
      }
      if (e.type === 'show') {
        const m = messages[e.key];
        expect(e.prompt).toBe(interpolate(m.caption, e.params));
        expect(e.choices).toEqual('choices' in m ? m.choices : []);
      }
    }
    // The conversation reached every key.
    for (const key of Object.keys(messages) as MessageId[]) expect(said.has(key), key).toBe(true);
  });

  it('gives every key a caption and every choice a label', () => {
    for (const [key, m] of Object.entries(messages)) {
      expect(m.say, key).not.toBe('');
      expect(m.caption, key).not.toBe('');
      for (const c of ('choices' in m ? m.choices : []) as readonly { id: string; label: string }[]) {
        expect(c.id).not.toBe('');
        expect(c.label).not.toBe('');
      }
    }
  });

  it('interpolates placeholders and leaves unknown ones', () => {
    expect(render('setEndedReps', { n: 12 }).say).toBe('You did 12 reps. How hard was that, from 1 to 10?');
    expect(interpolate('a {x} b {y}', { x: 1 })).toBe('a 1 b {y}');
    expect(render('setEndedReps', { n: 12 }).choices.map((c) => c.id)).toEqual([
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
  });

  it('says and shows the shared FR-31 pain stop message verbatim', () => {
    expect(messages.painStop.say).toBe(PAIN_STOP_MESSAGE);
    expect(messages.painStop.caption).toBe(PAIN_STOP_MESSAGE);
    expect(render('painStop').say).toBe(PAIN_STOP_MESSAGE);
  });
});

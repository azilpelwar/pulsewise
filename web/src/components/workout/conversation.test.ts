// @covers Workout
import { PAIN_STOP_MESSAGE } from '@shared/coach';
import { describe, expect, it, vi } from 'vitest';
import { PostSetConversation, type CaptionState, type ConversationHooks } from './conversation';

function make(over: Partial<ConversationHooks> = {}) {
  const said: string[] = [];
  let finishSpeech: (() => void) | null = null;
  const captions: CaptionState[] = [];
  const hooks: ConversationHooks = {
    say: vi.fn(
      (text: string) =>
        new Promise<void>((resolve) => {
          said.push(text);
          finishSpeech = resolve;
        }),
    ),
    onCaption: (c) => void captions.push(c),
    recommend: vi.fn(async () => ({ message: 'Try 9 reps next set.' })),
    onResult: vi.fn(),
    onPainStop: vi.fn(),
    ...over,
  };
  const conv = new PostSetConversation(hooks);
  /** Ends every line being said, one after the other, until the coach is quiet. */
  const quiet = async () => {
    for (let i = 0; i < 20; i++) {
      await Promise.resolve();
      await Promise.resolve();
      if (finishSpeech) {
        const f = finishSpeech;
        finishSpeech = null;
        f();
      }
    }
  };
  return { conv, hooks, said, captions, quiet, last: () => captions.at(-1)! };
}

describe('PostSetConversation', () => {
  it('speaks in order, asks for the recommendation and hands over the result', async () => {
    const { conv, hooks, said, last, quiet } = make();
    conv.start({ reps: 8 });
    expect(last().prompt).toBe('You did 8 reps. How hard was that, from 1 to 10?');
    expect(last().choices).toHaveLength(10);
    await quiet();
    conv.hear('seven');
    expect(last().prompt).toBe('Any pain?');
    conv.tap('none');
    await quiet();
    expect(hooks.recommend).toHaveBeenCalledWith(7, 'none');
    expect(last().note).toBe('Try 9 reps next set.');
    expect(last().prompt).toBe('Another set, or stop here?');
    conv.hear('one more');
    await quiet();
    expect(hooks.onResult).toHaveBeenCalledWith({ rpe: 7, pain: 'none', next: 'nextSet' });
    expect(said).toEqual([
      'You did 8 reps. How hard was that, from 1 to 10?',
      'Any pain?',
      'Try 9 reps next set.',
      'Another set, or stop here?',
      'Okay, another set.',
    ]);
  });

  it('reports a pain answer at once with the RPE given before it', async () => {
    const { conv, hooks, last, quiet } = make();
    conv.start({ reps: 5 });
    conv.tap('8');
    conv.hear('it hurts');
    expect(hooks.onPainStop).toHaveBeenCalledWith(8);
    expect(hooks.recommend).not.toHaveBeenCalled();
    expect(last().note).toBe(PAIN_STOP_MESSAGE);
    expect(last().choices.map((c) => c.id)).toEqual(['nextExercise', 'finish']);
    await quiet();
  });

  it('counts silence only while the coach is quiet and an answer is expected', async () => {
    const { conv, said, last, quiet } = make();
    conv.start({ reps: 3 });
    expect(conv.busy).toBe(true);
    conv.tick(9000); // still speaking the question: ignored
    await quiet();
    expect(said).toHaveLength(1);
    conv.tick(8000);
    await quiet();
    expect(said.at(-1)).toMatch(/^Sorry, I didn't get that\./);
    conv.tick(8000);
    await quiet();
    expect(last().waitingForTap).toBe(true);
  });
});

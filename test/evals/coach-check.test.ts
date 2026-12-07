// @covers evals, coach
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { loadConfig } from '../../src/config.js';
import { buildChain } from '../../src/modules/coach/chain.js';
import type { FakeScript } from '../../src/modules/coach/providers/fake.js';
import type { NextSetInput } from '../../src/modules/coach/schemas.js';
import { loadHistories, runCoachCheck } from '../../evals/lib/coach-check.js';

const base: NextSetInput = {
  exerciseId: 'squat',
  setNumber: 1,
  targetReps: 10,
  repsDone: 10,
  partialReps: 0,
  topFormIssue: null,
  rpe: 5,
  pain: 'none',
  experience: 'beginner',
};
const reply = (o: object) =>
  JSON.stringify({
    action: 'continue',
    targetReps: 12,
    restSeconds: 60,
    message: 'Good set. Go again.',
    ...o,
  });

describe('coach check', () => {
  it('reports coach quality metrics', async () => {
    // Synthetic inputs and a scripted fake provider: this tests the report, not any real model.
    const histories = [
      { id: 'h1', input: base },
      { id: 'h2', input: { ...base, setNumber: 2 } },
      { id: 'h3', input: { ...base, setNumber: 3 } },
      { id: 'h4', input: { ...base, setNumber: 4 } },
    ];
    const script: FakeScript = [
      { content: reply({}) }, // h1: valid, within bounds
      { content: reply({ targetReps: 20 }) }, // h2: valid, +100%: clamped
      { content: 'not json' }, // h3: invalid twice (one retry), falls to rules
      { content: 'still not json' },
      { content: reply({ message: 'Nice work, keep it up.' }) }, // h4: valid
    ];
    const chain = buildChain(loadConfig({ COACH_PROVIDERS: 'fake,rules' }).coach, {
      fakeScripts: { fake: script },
    });
    const report = await runCoachCheck(chain, histories, { providers: ['fake', 'rules'] });

    expect(report.total).toBe(4);
    expect(report.modelAnswered).toBe(3);
    expect(report.schemaValidRate).toBeCloseTo(0.75);
    expect(report.invalidOutputFallbacks).toBe(1);
    expect(report.clampRate).toBeCloseTo(1 / 3);
    expect(report.clampedBy).toEqual({ max_step_reps: 1 });
    expect(report.bySource).toEqual({ fake: 3, rules: 1 });
    expect(report.items.map((i) => i.id)).toEqual(['h1', 'h2', 'h3', 'h4']);
    expect(report.items[1]).toMatchObject({ source: 'fake', clamped: true, clampedBy: ['max_step_reps'] });
    expect(report.items[3]!.message).toBe('Nice work, keep it up.');
    expect(report.items[2]).toMatchObject({ source: 'rules', modelAnswered: false });
    // messages are listed for human review, with the input that produced each
    for (const i of report.items) {
      expect(i.message.length).toBeGreaterThan(0);
      expect(i.input.exerciseId).toBe('squat');
    }
  });

  it('does not count a timeout as a schema failure', async () => {
    const chain = buildChain(loadConfig({ COACH_PROVIDERS: 'fake,rules', COACH_TIMEOUT_MS: '50' }).coach, {
      fakeScripts: { fake: [{ hang: true }, { content: reply({}) }] },
    });
    const report = await runCoachCheck(
      chain,
      [
        { id: 'h1', input: base },
        { id: 'h2', input: { ...base, setNumber: 2 } },
      ],
      { providers: ['fake', 'rules'] },
    );
    expect(report.timeouts).toBe(1);
    expect(report.invalidOutputFallbacks).toBe(0);
    expect(report.schemaValidRate).toBe(1);
    expect(report.items[0]).toMatchObject({ source: 'rules', fallbackReasons: ['timeout'] });
  });

  it('reports no model rates when only the rules provider is configured', async () => {
    const chain = buildChain(loadConfig({ COACH_PROVIDERS: 'rules' }).coach);
    const report = await runCoachCheck(chain, [{ id: 'h1', input: base }], { providers: ['rules'] });
    expect(report.modelConfigured).toBe(false);
    expect(report.schemaValidRate).toBeNull();
    expect(report.clampRate).toBeNull();
    expect(report.items[0]!.source).toBe('rules');
  });

  it('does not send a pain answer to the coach', async () => {
    const chain = buildChain(loadConfig({ COACH_PROVIDERS: 'fake,rules' }).coach, {
      fakeScripts: { fake: [{ error: 'must not be called' }] },
    });
    const report = await runCoachCheck(chain, [{ id: 'p', input: { ...base, pain: 'pain' } }], {
      providers: ['fake', 'rules'],
    });
    expect(report.items[0]).toMatchObject({ skipped: 'pain', source: 'rules' });
    expect(report.modelAnswered).toBe(0);
  });

  it('ships about 20 synthetic histories that all parse', () => {
    const histories = loadHistories(
      new URL('../../evals/fixtures/coach-histories.json', import.meta.url).pathname,
    );
    expect(histories.length).toBeGreaterThanOrEqual(18);
    expect(histories.length).toBeLessThanOrEqual(24);
    expect(new Set(histories.map((h) => h.id)).size).toBe(histories.length);
    expect(
      readFileSync(new URL('../../evals/fixtures/coach-histories.json', import.meta.url), 'utf8'),
    ).toContain('synthetic');
  });
});

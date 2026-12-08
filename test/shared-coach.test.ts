// @covers coach
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  clampRecommendation,
  HOLD_BOUNDS,
  REPS_BOUNDS,
  REST_BOUNDS,
  rulesNextSet,
  rulesSummary,
  STARTER_SESSION,
  type NextSetInput,
  type SummaryInput,
} from '../shared/coach/index.js';
import { EXERCISES } from '../shared/exercises/index.js';
import { createRulesProvider } from '../src/modules/coach/providers/rules.js';

const signal = new AbortController().signal;

describe('shared/coach', () => {
  it('gives the same recommendation as the server before the move', () => {
    // Recorded from the pre-move server code (HEAD before ST-23): pain, mild discomfort, RPE 1/6/9/10,
    // rule shares 0/0.4/0.6, reps 3/10/20, holds 10/30/90.
    const table = JSON.parse(readFileSync(join(__dirname, 'fixtures/shared-coach-before.json'), 'utf8')) as {
      input: NextSetInput;
      rules: unknown;
      clamp: unknown;
    }[];
    expect(table.length).toBe(216);
    for (const row of table) {
      const rules = rulesNextSet(row.input);
      expect(rules).toEqual(row.rules);
      expect(clampRecommendation(row.input, rules)).toEqual(row.clamp);
    }
  });

  it('imports nothing outside shared', () => {
    const dir = join(__dirname, '../shared/coach');
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    expect(files.length).toBeGreaterThan(0);
    for (const f of files) {
      const src = readFileSync(join(dir, f), 'utf8');
      const specs = [...src.matchAll(/(?:from|import)\s*\(?\s*'([^']+)'/g)].map((m) => m[1]!);
      for (const s of specs) {
        expect(s.startsWith('./') || s.startsWith('../exercises/'), `${f} imports ${s}`).toBe(true);
        expect(s).not.toMatch(/src\/|web\/|^node:|fastify|^pg|react/);
      }
      expect(src, f).not.toMatch(/\b(window|document|navigator|localStorage|process|Buffer)\b\./);
    }
  });

  it('keeps the starter session inside the guardrail bounds', () => {
    const ids = new Set(EXERCISES.map((e) => e.id));
    expect(STARTER_SESSION.length).toBeGreaterThan(0);
    for (const b of STARTER_SESSION) {
      expect(ids.has(b.exerciseId)).toBe(true);
      if (b.exerciseId === 'plank') {
        expect(b.targetReps).toBeUndefined();
        expect(b.targetSeconds).toBeGreaterThanOrEqual(HOLD_BOUNDS.min);
        expect(b.targetSeconds).toBeLessThanOrEqual(HOLD_BOUNDS.max);
      } else {
        expect(b.targetSeconds).toBeUndefined();
        expect(b.targetReps).toBeGreaterThanOrEqual(REPS_BOUNDS.min);
        expect(b.targetReps).toBeLessThanOrEqual(REPS_BOUNDS.max);
      }
      expect(b.restSeconds).toBeGreaterThanOrEqual(REST_BOUNDS.min);
      expect(b.restSeconds).toBeLessThanOrEqual(REST_BOUNDS.max);
    }
  });

  it('summarises a session like the server rules provider', async () => {
    const base = { partialReps: 0, pain: 'none' as const };
    const inputs: SummaryInput[] = [
      {
        sets: [
          {
            ...base,
            exerciseId: 'squat',
            setNumber: 1,
            targetReps: 8,
            repsDone: 8,
            topFormIssue: null,
            rpe: 5,
          },
        ],
      },
      {
        sets: [
          {
            ...base,
            exerciseId: 'squat',
            setNumber: 1,
            targetReps: 8,
            repsDone: 8,
            topFormIssue: 'shallow_rep',
            rpe: 7,
          },
          {
            ...base,
            exerciseId: 'plank',
            setNumber: 1,
            targetSeconds: 20,
            repsDone: 0,
            topFormIssue: 'hips_sagging',
            rpe: 8,
            pain: 'mild_discomfort',
          },
          {
            ...base,
            exerciseId: 'squat',
            setNumber: 2,
            targetReps: 8,
            repsDone: 7,
            topFormIssue: 'shallow_rep',
            rpe: 9,
          },
        ],
      },
    ];
    for (const input of inputs) {
      const shared = rulesSummary(input);
      expect(shared.bullets.length).toBeGreaterThanOrEqual(3);
      expect(shared.bullets.length).toBeLessThanOrEqual(5);
      const server = await createRulesProvider().summarise(input, { signal } as never);
      expect(server.result).toEqual(shared);
    }
  });
});

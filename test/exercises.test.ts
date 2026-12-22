// @covers exercises
import { readFileSync } from 'node:fs';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { EXERCISES } from '../shared/exercises/index.js';
import { makeApp } from './helpers/app.js';
import { authHeader, createUser } from './helpers/auth.js';
import { closeTestPool } from './helpers/db.js';

let app: FastifyInstance;
let token: string;
beforeAll(async () => {
  app = await makeApp();
  token = (await createUser(app)).token;
});
afterAll(async () => {
  await app.close();
  await closeTestPool();
});

interface Item {
  id: string;
  name: string;
  view: string;
  mode: string;
  primaryAngle?: { joints: string[]; down: number; up: number };
  hold?: { metric: string; min: number; max: number };
  rules: {
    id: string;
    threshold: number;
    thresholdMax?: number;
    severity: string;
    cue: string;
    metric: string;
    op: string;
    phase: string;
    minDurationMs: number;
  }[];
}

async function getItems(): Promise<Item[]> {
  const res = await app.inject({ method: 'GET', url: '/api/exercises', headers: authHeader(token) });
  expect(res.statusCode).toBe(200);
  return (res.json() as { items: Item[] }).items;
}

describe('GET /api/exercises', () => {
  it('serves exactly the five FR-5 exercises', async () => {
    const items = await getItems();
    expect(items.map((i) => i.id)).toEqual(['squat', 'pushup', 'lunge', 'glute_bridge', 'plank']);
    expect(items.map((i) => [i.name, i.view, i.mode])).toEqual([
      ['Bodyweight squat', 'side', 'reps'],
      ['Push-up (knees allowed)', 'side', 'reps'],
      ['Forward lunge (alternating)', 'side', 'reps'],
      ['Glute bridge', 'side', 'reps'],
      ['Forearm plank', 'side', 'hold'],
    ]);
    const by = Object.fromEntries(items.map((i) => [i.id, i]));
    expect(by.squat?.primaryAngle).toEqual({ joints: ['hip', 'knee', 'ankle'], down: 100, up: 160 });
    expect(by.pushup?.primaryAngle).toEqual({ joints: ['shoulder', 'elbow', 'wrist'], down: 90, up: 155 });
    expect(by.lunge?.primaryAngle).toEqual({ joints: ['hip', 'knee', 'ankle'], down: 100, up: 160 });
    expect(by.glute_bridge?.primaryAngle).toEqual({
      joints: ['shoulder', 'hip', 'knee'],
      down: 130,
      up: 165,
    });
    expect(by.plank?.hold).toEqual({ metric: 'body_line', min: 160, max: 195 });
    expect(by.plank?.primaryAngle).toBeUndefined();
  });

  it('encodes every FR-6 rule with threshold severity and cue', async () => {
    const items = await getItems();
    // [id, op, threshold, cue, metric, phase, minDurationMs] per ST-03.2 / FR-6.
    const expected: Record<string, [string, string, number, string][]> = {
      squat: [
        ['forward_lean', '>', 50, 'Chest up'],
        ['heels_lifting', '>', 3, 'Keep your heels down'],
        ['shallow_rep', 'between', 100, 'A bit deeper if it feels okay'],
      ],
      pushup: [
        ['hips_sagging', '<', 160, 'Squeeze your glutes, hips up'],
        ['hips_piking', '>', 195, 'Lower your hips'],
        ['head_dropping', '>', 5, 'Look slightly ahead'],
      ],
      lunge: [
        ['torso_leaning', '>', 20, 'Stay tall'],
        ['knee_past_toes', '>', 8, 'Step a little longer'],
      ],
      glute_bridge: [['over_arching', '>', 195, "Don't over-arch, ribs down"]],
      plank: [
        ['hips_sagging', '<', 160, 'Lift your hips'],
        ['hips_too_high', '>', 195, 'Lower your hips a little'],
      ],
    };
    const detail: Record<string, Record<string, [string, string, number]>> = {
      squat: {
        forward_lean: ['torso_from_vertical', 'bottom', 0],
        heels_lifting: ['heel_rise_pct_body_height', 'any', 0],
        shallow_rep: ['min_knee_angle', 'bottom', 0],
      },
      pushup: {
        hips_sagging: ['body_line', 'any', 0],
        hips_piking: ['body_line', 'any', 0],
        head_dropping: ['ear_below_shoulder_pct_body_height', 'any', 0],
      },
      lunge: {
        torso_leaning: ['torso_from_vertical', 'any', 0],
        knee_past_toes: ['front_knee_past_toe_pct_body_height', 'bottom', 0],
      },
      glute_bridge: { over_arching: ['shoulder_hip_knee_angle', 'top', 0] },
      // Plank rules hold for more than 1 s (FR-6): served on the response, not read from EXERCISES.
      plank: {
        hips_sagging: ['body_line', 'hold', 1000],
        hips_too_high: ['body_line', 'hold', 1000],
      },
    };
    for (const item of items) {
      const want = expected[item.id] ?? [];
      const own = item.rules.filter((r) => r.id !== 'jerky_movement');
      expect(own.map((r) => [r.id, r.op, r.threshold, r.cue])).toEqual(want);
      expect(own.every((r) => r.severity === 'warn')).toBe(true);
      expect(own.map((r) => [r.id, ...(detail[item.id]?.[r.id] ?? [])])).toEqual(
        own.map((r) => [r.id, r.metric, r.phase, r.minDurationMs]),
      );
      const jerky = item.rules.filter((r) => r.id === 'jerky_movement');
      expect(jerky).toHaveLength(1);
      expect(jerky[0]).toMatchObject({
        metric: 'primary_angle_velocity',
        op: '>',
        threshold: 250,
        phase: 'any',
        minDurationMs: 0,
        severity: 'stop',
        cue: 'Slow down and control the movement',
      });
    }
    const shallow = items[0]?.rules.find((r) => r.id === 'shallow_rep');
    expect(shallow?.thresholdMax).toBe(130);
    const plank = items.find((i) => i.id === 'plank');
    expect(plank?.rules.filter((r) => r.id !== 'jerky_movement').map((r) => r.minDurationMs)).toEqual([
      1000, 1000,
    ]);
  });

  it('adds the front-view rules to squat and lunge only (CR-4)', async () => {
    const items = (await getItems()) as (Item & { frontRules?: Item['rules'] })[];
    const front = Object.fromEntries(
      items.map((i) => [
        i.id,
        i.frontRules?.map((r) => [r.id, r.metric, r.op, r.threshold, r.phase, r.severity]),
      ]),
    );
    const leaning = ['leaning_sideways', 'side_lean', '>', 10, 'any', 'warn'];
    expect(front).toEqual({
      squat: [['knees_caving', 'knee_ankle_width_ratio', '<', 0.8, 'bottom', 'warn'], leaning],
      pushup: undefined,
      lunge: [leaning],
      glute_bridge: undefined,
      plank: undefined,
    });
  });

  it('serves the shared catalogue unchanged', async () => {
    const res = await app.inject({ method: 'GET', url: '/api/exercises', headers: authHeader(token) });
    expect(res.json()).toEqual({ items: JSON.parse(JSON.stringify(EXERCISES)) });
    // The fixture the web test compares against must match the live response too (FR-41).
    const fixture = JSON.parse(
      readFileSync(new URL('../web/src/vision/fixtures/exercises-response.json', import.meta.url), 'utf8'),
    ) as unknown;
    expect(res.json()).toEqual(fixture);
  });

  it('requires auth', async () => {
    const none = await app.inject({ method: 'GET', url: '/api/exercises' });
    expect(none.statusCode).toBe(401);
    expect((none.json() as { error: { code: string } }).error.code).toBe('UNAUTHENTICATED');
    const bad = await app.inject({
      method: 'GET',
      url: '/api/exercises',
      headers: authHeader('not.a.token'),
    });
    expect(bad.statusCode).toBe(401);
  });
});

/**
 * Clip evaluation (AC-3, AC-4, NFR-4, NFR-5). Pure and framework-free: it reads human-owned label files, asks an
 * injected `analyse` function what the vision core observed on each clip's landmark sequence, scores the result and
 * writes `evals/results/<date>-clips.json`. `evals/run-clips.ts` wires `analyse` to the real vision core.
 *
 * Nothing here invents ground truth: with no label files the run says `needs-human-data` and writes nothing.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { EXERCISES, getExercise } from '../../shared/exercises/index.js';

/** NFR-4 and NFR-5 (SPEC.md). A threshold change is a spec change, not an eval tweak. */
export const THRESHOLDS = {
  nfr4: { exactShare: 0.9, maxOff: 1 },
  nfr5: { recall: 0.8, falseCuesPerMin: 1 },
  /** AC-3: per exercise. */
  coverage: { clean: 2, faulty: 2 },
} as const;

/** A rule firing within this many seconds of a labelled fault window counts as detecting it (D-40). */
export const MATCH_SLACK_S = 1;

const exerciseIds = EXERCISES.map((e) => e.id) as [string, ...string[]];

/** SPEC.md 8b: `{"exercise","view","reps","partials","faults":[{"rule","t":[start,end]}]}`; `t` is in seconds. */
export const LabelSchema = z
  .object({
    exercise: z.enum(exerciseIds),
    view: z.string().min(1),
    reps: z.number().int().min(0).max(500),
    partials: z.number().int().min(0).max(500),
    faults: z.array(
      z.object({
        rule: z.string().min(1),
        t: z
          .tuple([z.number().min(0), z.number().min(0)])
          .refine(([a, b]) => b >= a, 't must be [start, end]'),
      }),
    ),
  })
  .superRefine((v, ctx) => {
    const ids = new Set(getExercise(v.exercise as never)?.rules.map((r) => r.id));
    v.faults.forEach((f, i) => {
      if (!ids.has(f.rule as never))
        ctx.addIssue({
          code: 'custom',
          path: ['faults', i, 'rule'],
          message: `unknown rule "${f.rule}" for ${v.exercise}`,
        });
    });
  });
export type Label = z.infer<typeof LabelSchema>;

export const LandmarksSchema = z.object({
  version: z.literal(1),
  fps: z.number().positive(),
  /** Frame width / height of the video the landmarks were extracted from (default 1280x720). */
  aspect: z
    .number()
    .positive()
    .default(16 / 9),
  /** Pose model file the landmarks came from, recorded in the results. */
  model: z.string().min(1),
  frames: z
    .array(
      z.object({
        tMs: z.number().min(0),
        /** 33 [x, y, z, visibility] rows, or null when nobody was detected. */
        landmarks: z
          .array(z.tuple([z.number(), z.number(), z.number(), z.number()]))
          .length(33)
          .nullable(),
      }),
    )
    .min(1),
});
export type Landmarks = z.infer<typeof LandmarksSchema>;

/** What the vision core saw on one clip. */
export interface Observed {
  reps: number;
  partials: number;
  firings: { ruleId: string; tMs: number }[];
  durationMs: number;
}

export type Analyse = (label: Label, landmarks: Landmarks, name: string) => Promise<Observed>;

export class LabelError extends Error {
  constructor(file: string, detail: string) {
    super(`${file}: ${detail}`);
    this.name = 'LabelError';
  }
}

export function validateLabel(file: string, text: string): Label {
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new LabelError(file, 'not valid JSON');
  }
  const parsed = LabelSchema.safeParse(json);
  if (!parsed.success)
    throw new LabelError(
      file,
      parsed.error.issues.map((i) => `${i.path.join('.') || '(root)'}: ${i.message}`).join('; '),
    );
  return parsed.data;
}

export interface ClipResult {
  name: string;
  exercise: string;
  status: 'scored' | 'needs-landmarks' | 'excluded';
  clean: boolean;
  labelledReps: number;
  observedReps?: number;
  /** observed - labelled; null for hold exercises (no rep count). */
  repError?: number | null;
  partials?: { labelled: number; observed: number };
  faults?: { rule: string; detected: boolean }[];
  /** Rule firings that match no labelled fault window of the same rule, per minute of clip. */
  falseCuesPerMin?: number;
  durationS?: number;
  model?: string;
}

export function scoreClip(name: string, label: Label, observed: Observed, model?: string): ClipResult {
  const def = getExercise(label.exercise as never)!;
  const near = (tS: number, [a, b]: [number, number]) => tS >= a - MATCH_SLACK_S && tS <= b + MATCH_SLACK_S;
  const faults = label.faults.map((f) => ({
    rule: f.rule,
    detected: observed.firings.some((x) => x.ruleId === f.rule && near(x.tMs / 1000, f.t)),
  }));
  const unmatched = observed.firings.filter(
    (x) => !label.faults.some((f) => f.rule === x.ruleId && near(x.tMs / 1000, f.t)),
  );
  const minutes = Math.max(observed.durationMs, 1) / 60_000;
  return {
    name,
    exercise: label.exercise,
    status: 'scored',
    clean: label.faults.length === 0,
    labelledReps: label.reps,
    observedReps: observed.reps,
    repError: def.mode === 'hold' ? null : observed.reps - label.reps,
    partials: { labelled: label.partials, observed: observed.partials },
    faults,
    falseCuesPerMin: round(unmatched.length / minutes),
    durationS: round(observed.durationMs / 1000),
    model,
  };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

export interface ClipsReport {
  date: string;
  status: 'pass' | 'fail' | 'incomplete';
  /** Every exercise has its AC-3 clips and every clip was scored. */
  complete: boolean;
  thresholds: typeof THRESHOLDS;
  coverage: Record<string, { clean: number; faulty: number; ok: boolean }>;
  nfr4: {
    threshold: typeof THRESHOLDS.nfr4;
    clips: number;
    exactShare: number | null;
    maxOff: number | null;
    pass: boolean | null;
  };
  nfr5: {
    threshold: typeof THRESHOLDS.nfr5;
    recallByRule: Record<string, { detected: number; labelled: number; recall: number }>;
    worstCleanFalseCuesPerMin: number | null;
    pass: boolean | null;
  };
  clips: ClipResult[];
}

export type RunResult = { status: 'needs-human-data'; message: string } | (ClipsReport & { file: string });

export interface RunOptions {
  /** Where the human's label files live (evals/ground-truth/clips). Read only. */
  clipsDir: string;
  /** Extracted landmark sequences, `<clip name>.json` (evals/landmarks). */
  landmarksDir: string;
  resultsDir: string;
  analyse: Analyse;
  /** Tests only: score clips whose landmarks say model 'synthetic' instead of excluding them. */
  allowSynthetic?: boolean;
  /** YYYY-MM-DD, default today (UTC). */
  date?: string;
}

export const needsHumanData = (clipsDir: string) =>
  `needs-human-data: no labelled clips in ${clipsDir}. Record clips and label files (SPEC.md 8b, evals/README.md); NFR-4, NFR-5, AC-3 and AC-4 stay needs-human-data.`;

function labelFiles(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir)
    .filter((f) => f.endsWith('.json') && !f.startsWith('.'))
    .sort();
}

export async function runClips(opts: RunOptions): Promise<RunResult> {
  const files = labelFiles(opts.clipsDir);
  if (files.length === 0) return { status: 'needs-human-data', message: needsHumanData(opts.clipsDir) };

  // Validate every label before doing any work or writing anything.
  const labels = files.map((f) => ({
    name: f.replace(/\.json$/, ''),
    label: validateLabel(f, readFileSync(path.join(opts.clipsDir, f), 'utf8')),
  }));

  const clips: ClipResult[] = [];
  for (const { name, label } of labels) {
    const lmFile = path.join(opts.landmarksDir, `${name}.json`);
    if (!existsSync(lmFile)) {
      clips.push({
        name,
        exercise: label.exercise,
        status: 'needs-landmarks',
        clean: label.faults.length === 0,
        labelledReps: label.reps,
      });
      continue;
    }
    const lm = LandmarksSchema.safeParse(JSON.parse(readFileSync(lmFile, 'utf8')));
    if (!lm.success)
      throw new LabelError(
        `${name}.json (landmarks)`,
        lm.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; '),
      );
    if (lm.data.model === 'synthetic' && !opts.allowSynthetic) {
      // Synthetic landmarks (evals/tools/synth-clips.ts) are never evidence (harness/rules/evals.md).
      clips.push({
        name,
        exercise: label.exercise,
        status: 'excluded',
        clean: label.faults.length === 0,
        labelledReps: label.reps,
        model: lm.data.model,
      });
      continue;
    }
    const observed = await opts.analyse(label, lm.data, name);
    clips.push(scoreClip(name, label, observed, lm.data.model));
  }
  const report = buildReport(opts.date ?? new Date().toISOString().slice(0, 10), clips, labels);
  mkdirSync(opts.resultsDir, { recursive: true });
  const file = path.join(opts.resultsDir, `${report.date}-clips.json`);
  writeFileSync(file, JSON.stringify(report, null, 2) + '\n');
  return { ...report, file };
}

function buildReport(
  date: string,
  clips: ClipResult[],
  labels: { name: string; label: Label }[],
): ClipsReport {
  const coverage: ClipsReport['coverage'] = {};
  for (const e of EXERCISES) {
    const excluded = new Set(clips.filter((c) => c.status === 'excluded').map((c) => c.name));
    const mine = labels.filter((l) => l.label.exercise === e.id && !excluded.has(l.name));
    const clean = mine.filter((l) => l.label.faults.length === 0).length;
    const faulty = mine.length - clean;
    coverage[e.id] = {
      clean,
      faulty,
      ok: clean >= THRESHOLDS.coverage.clean && faulty >= THRESHOLDS.coverage.faulty,
    };
  }
  const scored = clips.filter((c) => c.status === 'scored');
  const repClips = scored.filter((c) => c.repError !== null && c.repError !== undefined);
  const exact = repClips.filter((c) => c.repError === 0).length;
  const maxOff = repClips.reduce((m, c) => Math.max(m, Math.abs(c.repError!)), 0);
  const nfr4pass =
    repClips.length === 0
      ? null
      : exact / repClips.length >= THRESHOLDS.nfr4.exactShare && maxOff <= THRESHOLDS.nfr4.maxOff;

  // Keyed `<exercise>/<rule>`: rule ids repeat across exercises (hips_sagging).
  const recallByRule: ClipsReport['nfr5']['recallByRule'] = {};
  for (const c of scored) {
    const def = getExercise(c.exercise as never)!;
    for (const f of c.faults ?? []) {
      if (def.rules.find((r) => r.id === f.rule)?.severity !== 'warn') continue;
      const key = `${c.exercise}/${f.rule}`;
      const r = (recallByRule[key] ??= { detected: 0, labelled: 0, recall: 0 });
      r.labelled += 1;
      if (f.detected) r.detected += 1;
      r.recall = round(r.detected / r.labelled);
    }
  }
  const cleanClips = scored.filter((c) => c.clean);
  const worst = cleanClips.length ? Math.max(...cleanClips.map((c) => c.falseCuesPerMin ?? 0)) : null;
  const recalls = Object.values(recallByRule);
  const nfr5pass =
    recalls.length === 0 && worst === null
      ? null
      : recalls.every((r) => r.recall >= THRESHOLDS.nfr5.recall) &&
        (worst === null || worst < THRESHOLDS.nfr5.falseCuesPerMin);

  const complete = Object.values(coverage).every((c) => c.ok) && scored.length === clips.length;
  const failed = nfr4pass === false || nfr5pass === false;
  return {
    date,
    status: failed ? 'fail' : complete && nfr4pass === true && nfr5pass === true ? 'pass' : 'incomplete',
    complete,
    thresholds: THRESHOLDS,
    coverage,
    nfr4: {
      threshold: THRESHOLDS.nfr4,
      clips: repClips.length,
      exactShare: repClips.length ? round(exact / repClips.length) : null,
      maxOff: repClips.length ? maxOff : null,
      pass: nfr4pass,
    },
    nfr5: { threshold: THRESHOLDS.nfr5, recallByRule, worstCleanFalseCuesPerMin: worst, pass: nfr5pass },
    clips,
  };
}

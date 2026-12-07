// @covers evals
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { runClips, type Observed } from '../../evals/lib/clips.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

// These labels and observations are synthetic inputs for testing the runner's code. They are not ground truth and
// never evidence for NFR-4 / NFR-5 (harness/rules/evals.md).
function workspace() {
  const root = mkdtempSync(path.join(tmpdir(), 'clip-runner-'));
  const dirs = {
    clipsDir: path.join(root, 'clips'),
    landmarksDir: path.join(root, 'landmarks'),
    resultsDir: path.join(root, 'results'),
  };
  for (const d of Object.values(dirs)) mkdirSync(d);
  return dirs;
}
const label = (o: object) =>
  JSON.stringify({ exercise: 'squat', view: 'side', reps: 5, partials: 0, faults: [], ...o });
const landmarks = (durationMs: number) =>
  JSON.stringify({
    version: 1,
    fps: 30,
    model: 'test',
    frames: [
      { tMs: 0, landmarks: null },
      { tMs: durationMs, landmarks: null },
    ],
  });

describe('clip runner', () => {
  it('reports per-clip results against NFR-4 and NFR-5', async () => {
    const w = workspace();
    const names = ['clean-a', 'clean-b', 'faulty-a', 'faulty-b'];
    writeFileSync(path.join(w.clipsDir, 'clean-a.json'), label({}));
    writeFileSync(path.join(w.clipsDir, 'clean-b.json'), label({ reps: 6 }));
    writeFileSync(
      path.join(w.clipsDir, 'faulty-a.json'),
      label({ faults: [{ rule: 'forward_lean', t: [2, 4] }] }),
    );
    writeFileSync(
      path.join(w.clipsDir, 'faulty-b.json'),
      label({
        faults: [
          { rule: 'forward_lean', t: [2, 4] },
          { rule: 'heels_lifting', t: [6, 8] },
        ],
      }),
    );
    for (const n of names) writeFileSync(path.join(w.landmarksDir, `${n}.json`), landmarks(60_000));

    const observed: Record<string, Observed> = {
      'clean-a': { reps: 5, partials: 0, firings: [], durationMs: 60_000 },
      'clean-b': {
        reps: 7,
        partials: 0,
        firings: [{ ruleId: 'forward_lean', tMs: 30_000 }],
        durationMs: 60_000,
      },
      'faulty-a': {
        reps: 5,
        partials: 0,
        firings: [{ ruleId: 'forward_lean', tMs: 3_000 }],
        durationMs: 60_000,
      },
      'faulty-b': {
        reps: 3,
        partials: 0,
        firings: [{ ruleId: 'forward_lean', tMs: 3_500 }],
        durationMs: 60_000,
      },
    };
    const report = await runClips({
      ...w,
      date: '2026-01-02',
      analyse: async (_label, _lm, name) => observed[name]!,
    });

    expect(report.status).toBe('fail');
    const file = path.join(w.resultsDir, '2026-01-02-clips.json');
    expect(readdirSync(w.resultsDir)).toEqual(['2026-01-02-clips.json']);
    const written = JSON.parse(readFileSync(file, 'utf8'));
    expect(written.clips.map((c: { name: string }) => c.name)).toEqual(names.slice().sort());
    const byName = Object.fromEntries(written.clips.map((c: { name: string }) => [c.name, c]));
    expect(byName['clean-a']).toMatchObject({ repError: 0, falseCuesPerMin: 0, clean: true });
    expect(byName['clean-b']).toMatchObject({ repError: 1, falseCuesPerMin: 1, clean: true });
    expect(byName['faulty-b'].repError).toBe(-2);
    expect(byName['faulty-b'].faults).toEqual([
      { rule: 'forward_lean', detected: true },
      { rule: 'heels_lifting', detected: false },
    ]);

    // NFR-4: 2 of 4 clips exact (50% < 90%), and faulty-b is off by 2.
    expect(written.nfr4).toMatchObject({
      threshold: { exactShare: 0.9, maxOff: 1 },
      exactShare: 0.5,
      maxOff: 2,
      pass: false,
    });
    // NFR-5: forward_lean 2/2, heels_lifting 0/1 (< 80%); the clean clip with a cue per minute is not < 1.
    expect(written.nfr5.recallByRule['squat/forward_lean']).toEqual({ detected: 2, labelled: 2, recall: 1 });
    expect(written.nfr5.recallByRule['squat/heels_lifting']).toEqual({ detected: 0, labelled: 1, recall: 0 });
    expect(written.nfr5.worstCleanFalseCuesPerMin).toBe(1);
    expect(written.nfr5.pass).toBe(false);
    // AC-3 coverage: one exercise with 2 clean + 2 faulty clips, the other four missing.
    expect(written.coverage.squat).toEqual({ clean: 2, faulty: 2, ok: true });
    expect(written.coverage.pushup).toEqual({ clean: 0, faulty: 0, ok: false });
    expect(written.complete).toBe(false);
  });

  it('reports needs-human-data without clips', async () => {
    const w = workspace();
    writeFileSync(path.join(w.clipsDir, '.gitkeep'), '');
    const report = await runClips({
      ...w,
      date: '2026-01-02',
      analyse: async () => {
        throw new Error('must not run');
      },
    });
    expect(report.status).toBe('needs-human-data');
    expect(readdirSync(w.resultsDir)).toEqual([]);
    // a missing clips directory is the same state, not an error
    const missing = await runClips({
      ...w,
      clipsDir: path.join(w.clipsDir, 'nope'),
      analyse: async () => ({ reps: 0, partials: 0, firings: [], durationMs: 1 }),
    });
    expect(missing.status).toBe('needs-human-data');
  });

  it('validates label files', async () => {
    const w = workspace();
    writeFileSync(
      path.join(w.clipsDir, 'bad-clip.json'),
      JSON.stringify({ exercise: 'squat', view: 'side', partials: 0, faults: [] }),
    );
    const run = runClips({
      ...w,
      analyse: async () => ({ reps: 0, partials: 0, firings: [], durationMs: 1 }),
    });
    await expect(run).rejects.toThrow(/bad-clip\.json/);
    await expect(run).rejects.toThrow(/reps/);
    expect(readdirSync(w.resultsDir)).toEqual([]);

    writeFileSync(
      path.join(w.clipsDir, 'bad-clip.json'),
      label({ faults: [{ rule: 'forward_lean', t: [4, 2] }] }),
    );
    await expect(
      runClips({ ...w, analyse: async () => ({ reps: 0, partials: 0, firings: [], durationMs: 1 }) }),
    ).rejects.toThrow(/bad-clip\.json/);
    writeFileSync(path.join(w.clipsDir, 'bad-clip.json'), '{not json');
    await expect(
      runClips({ ...w, analyse: async () => ({ reps: 0, partials: 0, firings: [], durationMs: 1 }) }),
    ).rejects.toThrow(/bad-clip\.json/);
  });

  it('marks a labelled clip without extracted landmarks as needing extraction', async () => {
    const w = workspace();
    writeFileSync(path.join(w.clipsDir, 'only-label.json'), label({}));
    const report = await runClips({
      ...w,
      date: '2026-01-02',
      analyse: async () => {
        throw new Error('no');
      },
    });
    expect(report.status).toBe('incomplete');
    const written = JSON.parse(readFileSync(path.join(w.resultsDir, '2026-01-02-clips.json'), 'utf8'));
    expect(written.clips[0]).toMatchObject({ name: 'only-label', status: 'needs-landmarks' });
  });
});

describe('clip runner pipeline', () => {
  it('runs landmark sequences through the real vision core', () => {
    // A synthetic 5-rep squat from the vision core's own generator. It proves the wiring (smoothing, SetSession,
    // scoring), not accuracy: it is never evidence for NFR-4 / NFR-5.
    const w = workspace();
    const tsx = ['tsx', '--tsconfig', 'evals/tsconfig.json'];
    execFileSync('npx', [...tsx, 'evals/tools/synth-clips.ts', w.clipsDir, w.landmarksDir], { cwd: root });
    const out = execFileSync(
      'npx',
      [
        ...tsx,
        'evals/run-clips.ts',
        '--clips-dir',
        w.clipsDir,
        '--landmarks-dir',
        w.landmarksDir,
        '--results-dir',
        w.resultsDir,
        '--allow-synthetic', // wiring test only: without it synthetic clips are excluded
      ],
      { cwd: root, encoding: 'utf8' },
    );
    expect(out).toContain('synthetic-squat');
    const [file] = readdirSync(w.resultsDir);
    const written = JSON.parse(readFileSync(path.join(w.resultsDir, file!), 'utf8'));
    expect(written.clips[0]).toMatchObject({
      name: 'synthetic-squat',
      status: 'scored',
      observedReps: 5,
      repError: 0,
      falseCuesPerMin: 0,
      model: 'synthetic',
    });
    expect(written.complete).toBe(false); // one clip is far from the AC-3 set
  }, 60_000);

  it('excludes synthetic-model clips from scoring and never passes them', () => {
    const w = workspace();
    const tsx = ['tsx', '--tsconfig', 'evals/tsconfig.json'];
    execFileSync('npx', [...tsx, 'evals/tools/synth-clips.ts', w.clipsDir, w.landmarksDir], { cwd: root });
    const out = execFileSync(
      'npx',
      [
        ...tsx,
        'evals/run-clips.ts',
        '--clips-dir',
        w.clipsDir,
        '--landmarks-dir',
        w.landmarksDir,
        '--results-dir',
        w.resultsDir,
      ],
      { cwd: root, encoding: 'utf8' },
    );
    expect(out).toContain('excluded');
    const [file] = readdirSync(w.resultsDir);
    const written = JSON.parse(readFileSync(path.join(w.resultsDir, file!), 'utf8'));
    expect(written.clips[0]).toMatchObject({ name: 'synthetic-squat', status: 'excluded' });
    expect(written.status).not.toBe('pass');
    expect(written.nfr4.clips).toBe(0);
  }, 60_000);

  it('refuses to write synthetic clips under a ground-truth directory', () => {
    const w = workspace();
    const bad = path.join(w.clipsDir, 'ground-truth', 'clips');
    expect(() =>
      execFileSync(
        'npx',
        ['tsx', '--tsconfig', 'evals/tsconfig.json', 'evals/tools/synth-clips.ts', bad, w.landmarksDir],
        {
          cwd: root,
          stdio: 'pipe',
        },
      ),
    ).toThrow();
    expect(existsSync(bad)).toBe(false);
  }, 60_000);

  it('make eval fails loudly with the file name when a label is bad', () => {
    const w = workspace();
    writeFileSync(path.join(w.clipsDir, 'bad-label.json'), label({ reps: 'many' }));
    let status = 0;
    let output = '';
    try {
      execFileSync('make', ['eval'], {
        cwd: root,
        encoding: 'utf8',
        stdio: 'pipe',
        env: {
          ...process.env,
          EVAL_CLIPS_DIR: w.clipsDir,
          EVAL_LANDMARKS_DIR: w.landmarksDir,
          EVAL_RESULTS_DIR: w.resultsDir,
        },
      });
    } catch (e) {
      const err = e as { status: number; stdout: string; stderr: string };
      status = err.status;
      output = `${err.stdout}${err.stderr}`;
    }
    expect(status).not.toBe(0);
    expect(output).toContain('bad-label.json');
  }, 60_000);

  it('exits cleanly with needs-human-data when the clips folder has no labels', () => {
    const w = workspace();
    const out = execFileSync(
      'npx',
      [
        'tsx',
        '--tsconfig',
        'evals/tsconfig.json',
        'evals/run-clips.ts',
        '--clips-dir',
        w.clipsDir,
        '--results-dir',
        w.resultsDir,
      ],
      { cwd: root, encoding: 'utf8' },
    );
    expect(out).toContain('needs-human-data');
    expect(readdirSync(w.resultsDir)).toEqual([]);
  }, 60_000);
});

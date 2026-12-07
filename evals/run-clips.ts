/**
 * `make eval` (AC-4): labelled clips through the real vision core.
 *
 * A clip is two files (D-40): the human's label file `evals/ground-truth/clips/<name>.json` (SPEC.md 8b) and the
 * landmark sequence extracted from its video, `evals/landmarks/<name>.json` (see evals/README.md for how to make it
 * with the real MediaPipe model in the browser). This runner feeds the landmarks frame by frame through the same
 * pipeline the Workout screen uses (One Euro smoothing, then SetSession) and compares the observed rep count, rule
 * firings and false cues with the label. NFR-4 and NFR-5 are checked in evals/lib/clips.ts.
 *
 * Run through tsx with evals/tsconfig.json (the web core uses the @shared alias): `npm run eval`.
 */
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PoseSmoother, SetSession, type Pose } from '../web/src/vision/core/index';
import { runClips, type Analyse, type Observed } from './lib/clips';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Same frame loop as the Workout screen, without the camera. A stop rule pauses the set: the clip carries on. */
export const analyse: Analyse = async (label, landmarks) => {
  const session = new SetSession({ exercise: label.exercise as never, aspect: landmarks.aspect });
  const smoother = new PoseSmoother();
  const observed: Observed = { reps: 0, partials: 0, firings: [], durationMs: 0 };
  const last = landmarks.frames[landmarks.frames.length - 1]!.tMs;
  const first = landmarks.frames[0]!.tMs;
  for (const f of landmarks.frames) {
    const pose: Pose | null = f.landmarks
      ? smoother.smooth(
          f.landmarks.map(([x, y, z, visibility]) => ({ x, y, z, visibility })),
          f.tMs,
        )
      : null;
    const { events } = session.update({ tMs: f.tMs, pose });
    for (const e of events) {
      if (e.type === 'rep') observed.reps = e.count;
      else if (e.type === 'partial-rep') observed.partials += 1;
      else if (e.type === 'rule') observed.firings.push({ ruleId: e.ruleId, tMs: e.tMs - first });
      else if (e.type === 'set-paused') {
        observed.firings.push({ ruleId: e.ruleId, tMs: e.tMs - first });
        session.continueSet(e.tMs);
      }
    }
    if (session.state.status === 'ended') break;
  }
  if (session.state.status !== 'ended') session.endSet(last);
  const end = session.summary();
  observed.reps = end.repsDone;
  observed.partials = end.partialReps;
  observed.durationMs = last - first;
  return observed;
};

/**
 * `--clips-dir`, `--landmarks-dir`, `--results-dir` (or EVAL_CLIPS_DIR, EVAL_LANDMARKS_DIR, EVAL_RESULTS_DIR, which
 * `make eval` passes through) override the defaults; used by tests with temp directories.
 */
function arg(name: string, fallback: string): string {
  const i = process.argv.indexOf(`--${name}`);
  if (i >= 0 && process.argv[i + 1]) return path.resolve(process.argv[i + 1]!);
  const env = process.env[`EVAL_${name.replace('-dir', '').toUpperCase()}_DIR`];
  return env ? path.resolve(env) : fallback;
}

async function main() {
  const result = await runClips({
    clipsDir: arg('clips-dir', path.join(root, 'evals/ground-truth/clips')),
    landmarksDir: arg('landmarks-dir', path.join(root, 'evals/landmarks')),
    resultsDir: arg('results-dir', path.join(root, 'evals/results')),
    analyse,
    allowSynthetic: process.argv.includes('--allow-synthetic'),
  });
  if (result.status === 'needs-human-data') {
    console.log(result.message);
    return;
  }
  for (const c of result.clips) {
    console.log(
      c.status === 'needs-landmarks'
        ? `- ${c.name}: needs-landmarks (extract evals/landmarks/${c.name}.json, see evals/README.md)`
        : c.status === 'excluded'
          ? `- ${c.name}: excluded (synthetic landmarks are not evidence)`
          : `- ${c.name} (${c.exercise}${c.clean ? ', clean' : ''}): reps ${c.observedReps}/${c.labelledReps} (error ${c.repError ?? 'n/a'}), ` +
            `faults ${(c.faults ?? []).filter((f) => f.detected).length}/${(c.faults ?? []).length}, false cues ${c.falseCuesPerMin}/min`,
    );
  }
  const pct = (n: number | null) => (n === null ? 'n/a' : `${(n * 100).toFixed(0)}%`);
  console.log(
    `NFR-4 rep counts: exact on ${pct(result.nfr4.exactShare)} (need >= 90%), worst error ${result.nfr4.maxOff ?? 'n/a'} (need <= 1): ${result.nfr4.pass === null ? 'n/a' : result.nfr4.pass ? 'pass' : 'FAIL'}`,
  );
  for (const [k, r] of Object.entries(result.nfr5.recallByRule))
    console.log(`NFR-5 recall ${k}: ${r.detected}/${r.labelled} (need >= 80%)`);
  console.log(
    `NFR-5 worst false cues on clean clips: ${result.nfr5.worstCleanFalseCuesPerMin ?? 'n/a'}/min (need < 1): ${result.nfr5.pass === null ? 'n/a' : result.nfr5.pass ? 'pass' : 'FAIL'}`,
  );
  const gaps = Object.entries(result.coverage)
    .filter(([, c]) => !c.ok)
    .map(([k, c]) => `${k} (${c.clean} clean, ${c.faulty} faulty)`);
  if (gaps.length)
    console.log(`AC-3 coverage incomplete, need 2 clean + 2 faulty per exercise: ${gaps.join('; ')}`);
  console.log(`status: ${result.status}; written ${path.relative(root, result.file)}`);
}

// Only when run directly (the module is also imported by evals/tools).
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e: unknown) => {
    console.error(e instanceof Error ? e.message : e);
    process.exit(1);
  });
}

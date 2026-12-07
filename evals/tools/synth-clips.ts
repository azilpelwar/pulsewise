/**
 * Writes a synthetic squat clip (label + landmark sequence) into the given directories, to smoke-test the
 * clip-runner pipeline end to end. SYNTHETIC: never put these in evals/ground-truth and never quote their result as
 * NFR-4 / NFR-5 evidence (harness/rules/evals.md). Used by test/evals/clip-runner.test.ts with temp directories.
 *
 *   tsx --tsconfig evals/tsconfig.json evals/tools/synth-clips.ts <clips-dir> <landmarks-dir>
 */
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { framesFrom, profile, repSteps, squatPose } from '../../web/src/vision/core/testing/synth';

const [clipsDir, landmarksDir] = process.argv.slice(2);
if (!clipsDir || !landmarksDir) throw new Error('usage: synth-clips.ts <clips-dir> <landmarks-dir>');
for (const d of [clipsDir, landmarksDir])
  if (path.resolve(d).split(path.sep).includes('ground-truth'))
    throw new Error(`refusing to write synthetic clips under a ground-truth directory: ${d}`);
mkdirSync(clipsDir, { recursive: true });
mkdirSync(landmarksDir, { recursive: true });

const REPS = 5;
const frames = framesFrom(profile(175, repSteps(REPS, 175, 90)), (k) => squatPose({ knee: k }));
writeFileSync(
  path.join(clipsDir, 'synthetic-squat.json'),
  JSON.stringify({ exercise: 'squat', view: 'side', reps: REPS, partials: 0, faults: [] }),
);
writeFileSync(
  path.join(landmarksDir, 'synthetic-squat.json'),
  JSON.stringify({
    version: 1,
    fps: 25,
    aspect: 1, // the generator works in a square frame
    model: 'synthetic',
    frames: frames.map((f) => ({
      tMs: f.tMs,
      landmarks: f.pose ? f.pose.map((l) => [l.x, l.y, l.z, l.visibility]) : null,
    })),
  }),
);

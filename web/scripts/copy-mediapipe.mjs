// Self-hosts the MediaPipe runtime (FR-8, NFR-12, D-33): copies the WASM runtime from node_modules, gets the pose
// model, and writes both into public/mediapipe/ under content-hashed names, plus src/vision/mediapipe.manifest.json
// (the names the app imports). public/mediapipe/ is generated and gitignored; the manifest is committed.
//
// The model (~5.8 MB) is not committed: it is downloaded once from a VERSIONED url (cached in .cache/mediapipe/)
// and checked against MODEL_SHA256; a model whose hash differs always fails (also one given by
// MEDIAPIPE_MODEL_FILE). The WASM files are not pinned here: they come from the exact-pinned npm package
// (package-lock integrity), and their hashed names go into the manifest. A normal run REWRITES the manifest when
// it differs from what was generated, so a changed file shows up as a manifest diff in review. To make that a
// hard failure (CI), run `node scripts/copy-mediapipe.mjs --check`: it writes nothing and exits 1 if the manifest
// would change.
//
// Offline or behind a TLS-intercepting proxy: set MEDIAPIPE_MODEL_FILE to a local copy, or NODE_EXTRA_CA_CERTS
// (the Docker build passes its `extra_ca` / `pose_model` secrets that way).
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, '..');
const outDir = path.join(webDir, 'public', 'mediapipe');
const cacheDir = path.join(webDir, '.cache', 'mediapipe');
const manifestPath = path.join(webDir, 'src', 'vision', 'mediapipe.manifest.json');
const pkgDir = path.join(webDir, 'node_modules', '@mediapipe', 'tasks-vision');

export const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task';
/** SHA-256 of the pinned `lite` model (Apache-2.0). Bump together with the manifest when upgrading on purpose. */
export const MODEL_SHA256 = '59929e1d1ee95287735ddd833b19cf4ac46d29bc7afddbbf6753c459690d574a';

const sha = (buf) => createHash('sha256').update(buf).digest('hex');

function hashedName(file, buf) {
  const ext = path.extname(file);
  return `${path.basename(file, ext)}.${sha(buf).slice(0, 10)}${ext}`;
}

/** Throws unless `buf` is the pinned model. */
export function verifyModel(buf, source = 'pose model') {
  const actual = sha(buf);
  if (actual !== MODEL_SHA256) {
    throw new Error(`${source}: sha256 ${actual} does not match the pinned ${MODEL_SHA256}`);
  }
  return buf;
}

async function fetchModel() {
  const local = process.env.MEDIAPIPE_MODEL_FILE;
  if (local) return verifyModel(await readFile(local), `MEDIAPIPE_MODEL_FILE ${local}`);
  const cached = path.join(cacheDir, 'pose_landmarker_lite.task');
  if (existsSync(cached)) {
    const buf = await readFile(cached);
    if (sha(buf) === MODEL_SHA256) return buf;
  }
  const res = await fetch(MODEL_URL, { signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`model download failed: HTTP ${res.status} (${MODEL_URL})`);
  const buf = verifyModel(Buffer.from(await res.arrayBuffer()), MODEL_URL);
  await mkdir(cacheDir, { recursive: true });
  await writeFile(cached, buf);
  return buf;
}

/**
 * Idempotent: returns the manifest, rewriting public/mediapipe/ only when it is missing or stale.
 * With `check`, writes nothing and throws if the committed manifest differs from the generated one.
 */
export async function ensureMediapipe({ quiet = false, check = false } = {}) {
  const pkg = JSON.parse(await readFile(path.join(pkgDir, 'package.json'), 'utf8'));
  const sources = [
    { key: 'wasmLoader', file: path.join(pkgDir, 'wasm', 'vision_wasm_internal.js') },
    { key: 'wasmBinary', file: path.join(pkgDir, 'wasm', 'vision_wasm_internal.wasm') },
  ];
  const files = {};
  const payload = new Map();
  for (const { key, file } of sources) {
    const buf = await readFile(file);
    files[key] = hashedName(file, buf);
    payload.set(files[key], buf);
  }
  const model = verifyModel(await fetchModel());
  files.poseLandmarkerLite = hashedName('pose_landmarker_lite.task', model);
  payload.set(files.poseLandmarkerLite, model);

  const manifest = { tasksVisionVersion: pkg.version, baseUrl: '/mediapipe/', files };
  const manifestJson = `${JSON.stringify(manifest, null, 2)}\n`;

  const old = existsSync(manifestPath) ? await readFile(manifestPath, 'utf8') : '';
  if (check) {
    if (old !== manifestJson)
      throw new Error('src/vision/mediapipe.manifest.json is out of date: run `npm run copy-mediapipe`');
    return manifest;
  }

  const present = existsSync(outDir) ? new Set(await readdir(outDir)) : new Set();
  const upToDate = [...payload.keys()].every((n) => present.has(n)) && present.size === payload.size;
  if (!upToDate) {
    await rm(outDir, { recursive: true, force: true });
    await mkdir(outDir, { recursive: true });
    for (const [name, buf] of payload) await writeFile(path.join(outDir, name), buf);
    if (!quiet) console.log(`mediapipe: wrote ${payload.size} files to public/mediapipe/`);
  }
  if (old !== manifestJson) {
    await writeFile(manifestPath, manifestJson);
    if (!quiet) console.log('mediapipe: manifest updated');
  }
  return manifest;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureMediapipe({ check: process.argv.includes('--check') }).catch((err) => {
    console.error(`copy-mediapipe: ${err.message}`);
    process.exit(1);
  });
}

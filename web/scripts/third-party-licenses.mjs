// Writes public/licenses/third-party.txt (CR-2.3): the licence and NOTICE text of every package the web app ships,
// that is web/package.json `dependencies` and their own dependencies, read from node_modules. Generated at build
// and dev-server start (vite.config.ts), gitignored, served as a static file and linked from the Credits page.
// Apache-2.0 (MediaPipe) asks for the licence and the NOTICE file to go with the distributed work; MIT and the SIL
// OFL (Inter) ask for the copyright and licence text.
import { existsSync } from 'node:fs';
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const webDir = path.resolve(here, '..');
export const LICENSES_FILE = path.join(webDir, 'public', 'licenses', 'third-party.txt');

/** Assets whose licence text is not in node_modules: named with their licence and where the text lives. */
const EXTRA = [
  {
    name: 'Line Awesome icons (Icons8), shipped through react-icons',
    license: 'MIT',
    text: 'The icons come from Line Awesome 1.3.1 by Icons8, licensed MIT, as listed in the react-icons README.\nLicence text: https://github.com/icons8/line-awesome/blob/master/LICENSE.md',
  },
];

async function findFile(dir, pattern) {
  const names = await readdir(dir);
  const hit = names.find((n) => pattern.test(n));
  return hit ? path.join(dir, hit) : null;
}

/** Every runtime package, breadth first from web/package.json `dependencies`, sorted by name. */
async function runtimePackages() {
  const root = JSON.parse(await readFile(path.join(webDir, 'package.json'), 'utf8'));
  const queue = Object.keys(root.dependencies ?? {});
  const seen = new Map();
  while (queue.length) {
    const name = queue.shift();
    if (seen.has(name)) continue;
    const dir = path.join(webDir, 'node_modules', name);
    if (!existsSync(path.join(dir, 'package.json'))) throw new Error(`${name} is not installed: run npm ci`);
    const pkg = JSON.parse(await readFile(path.join(dir, 'package.json'), 'utf8'));
    seen.set(name, { dir, pkg });
    queue.push(...Object.keys(pkg.dependencies ?? {}));
  }
  return [...seen.entries()].sort(([a], [b]) => a.localeCompare(b));
}

export async function buildThirdPartyLicenses() {
  const parts = [
    'Third-party software in the Pulsewise web app',
    '',
    'Each package the browser app ships, with its licence and notice files as published in the package.',
    '',
  ];
  for (const [name, { dir, pkg }] of await runtimePackages()) {
    const license = typeof pkg.license === 'string' ? pkg.license : 'see below';
    parts.push('='.repeat(78), `${name} ${pkg.version} (${license})`, '='.repeat(78), '');
    const licenseFile = await findFile(dir, /^(licen[cs]e|copying)(\.[a-z]+)?$/i);
    parts.push(
      licenseFile ? (await readFile(licenseFile, 'utf8')).trim() : `No licence file in the package.`,
    );
    const notice = await findFile(dir, /^notice(\.[a-z]+)?$/i);
    if (notice)
      parts.push(
        '',
        '-'.repeat(30) + ' NOTICE ' + '-'.repeat(30),
        '',
        (await readFile(notice, 'utf8')).trim(),
      );
    parts.push('');
  }
  for (const extra of EXTRA) {
    parts.push('='.repeat(78), `${extra.name} (${extra.license})`, '='.repeat(78), '', extra.text, '');
  }
  return `${parts.join('\n')}\n`;
}

/** Idempotent: rewrites the file only when its content changed. */
export async function ensureThirdPartyLicenses({ quiet = false } = {}) {
  const text = await buildThirdPartyLicenses();
  const old = existsSync(LICENSES_FILE) ? await readFile(LICENSES_FILE, 'utf8') : '';
  if (old === text) return;
  await mkdir(path.dirname(LICENSES_FILE), { recursive: true });
  await writeFile(LICENSES_FILE, text);
  if (!quiet) console.log('licenses: wrote public/licenses/third-party.txt');
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  ensureThirdPartyLicenses().catch((err) => {
    console.error(`third-party-licenses: ${err.message}`);
    process.exit(1);
  });
}

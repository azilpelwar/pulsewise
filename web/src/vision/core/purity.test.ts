// @covers vision-core
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) return sourceFiles(full);
    return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [full] : [];
  });
}

const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

describe('vision core purity', () => {
  it('has no DOM or React imports', () => {
    const files = sourceFiles(here);
    expect(files.length).toBeGreaterThan(5);
    for (const file of files) {
      const code = stripComments(readFileSync(file, 'utf8'));
      const rel = path.relative(here, file);
      expect(code, `${rel} imports react`).not.toMatch(/from\s+['"]react(-dom)?(\/[^'"]*)?['"]/);
      expect(code, `${rel} requires react`).not.toMatch(/require\(\s*['"]react/);
      expect(code, `${rel} touches window`).not.toMatch(/\bwindow\b/);
      expect(code, `${rel} touches document`).not.toMatch(/\bdocument\b/);
      expect(code, `${rel} touches navigator`).not.toMatch(/\bnavigator\b/);
      expect(code, `${rel} uses a DOM-only API`).not.toMatch(
        /\b(requestAnimationFrame|localStorage|HTMLCanvasElement|HTMLVideoElement)\b/,
      );
    }
  });
});

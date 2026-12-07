// @covers vision-core
// @vitest-environment node
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MODEL_SHA256, MODEL_URL, ensureMediapipe, verifyModel } from '../../scripts/copy-mediapipe.mjs';

afterEach(() => vi.unstubAllEnvs());

describe('copy-mediapipe', () => {
  it('pins a versioned model url', () => {
    expect(MODEL_URL).toMatch(/\/float16\/1\/pose_landmarker_lite\.task$/);
    expect(MODEL_URL).not.toContain('latest');
  });

  it('throws when the model hash does not match the pin', () => {
    expect(() => verifyModel(Buffer.from('not the model'))).toThrow(/does not match the pinned/);
    expect(MODEL_SHA256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('rejects a MEDIAPIPE_MODEL_FILE with the wrong hash, in normal and --check mode', async () => {
    const file = path.join(mkdtempSync(path.join(tmpdir(), 'mp-')), 'model.task');
    writeFileSync(file, 'tampered');
    vi.stubEnv('MEDIAPIPE_MODEL_FILE', file);
    await expect(ensureMediapipe({ quiet: true })).rejects.toThrow(/does not match the pinned/);
    await expect(ensureMediapipe({ quiet: true, check: true })).rejects.toThrow(/does not match the pinned/);
  });

  it('--check passes when the committed manifest is current', async () => {
    await expect(ensureMediapipe({ quiet: true, check: true })).resolves.toMatchObject({
      baseUrl: '/mediapipe/',
    });
  });
});

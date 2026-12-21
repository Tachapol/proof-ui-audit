import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { loadFrozenFixtures, manifest, verifyFixtureBytes } from '../fixtures';

it('fails closed on missing configuration and missing pages', async () => {
  await expect(loadFrozenFixtures('')).rejects.toMatchObject({ code: 'frozen_fixture_unavailable' });
  const dir = await mkdtemp(path.join(tmpdir(), 'proofui-fixture-negative-'));
  try {
    await writeFile(path.join(dir, 'fixture-freeze.json'), '{}');
    await expect(loadFrozenFixtures(dir)).rejects.toMatchObject({
      code: 'frozen_fixture_unavailable', message: expect.stringContaining('index.html'),
    });
    await writeFile(path.join(dir, 'index.html'), 'modified');
    await expect(loadFrozenFixtures(dir)).rejects.toMatchObject({ code: 'frozen_fixture_integrity_mismatch' });
  } finally { await rm(dir, { recursive: true, force: true }); }
});

it('rejects changed bytes even if the length matches the manifest', () => {
  const item = manifest.pages[0];
  expect(() => verifyFixtureBytes(item, Buffer.alloc(item.bytes))).toThrow(item.filename);
});

import { createHash } from 'node:crypto';
import { lstat, readFile, realpath } from 'node:fs/promises';
import path from 'node:path';
import manifest from '../../../../artifacts/fixtures/ecommerce-bench-v1/fixture-freeze.json';

export { manifest };
export const fixtureRoute = '/fixtures/ecommerce-bench/';
export const sha256 = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');

type ManifestPage = (typeof manifest.pages)[number];
export type FrozenPage = Omit<ManifestPage, 'bytes'> & { bytes: Buffer };

export class FrozenFixtureError extends Error {
  constructor(readonly code: 'frozen_fixture_unavailable' | 'frozen_fixture_integrity_mismatch', message: string) {
    super(message);
  }
}

export function verifyFixtureBytes(entry: ManifestPage, bytes: Buffer) {
  if (bytes.length !== entry.bytes || sha256(bytes) !== entry.sha256) {
    throw new FrozenFixtureError('frozen_fixture_integrity_mismatch', `Frozen bytes mismatch for ${entry.filename}.`);
  }
}

export async function loadFrozenFixtures(directory = process.env.PROOFUI_FROZEN_FIXTURE_DIR): Promise<FrozenPage[]> {
  if (!directory || !path.isAbsolute(directory)) {
    throw new FrozenFixtureError('frozen_fixture_unavailable', 'Set PROOFUI_FROZEN_FIXTURE_DIR to an absolute directory.');
  }
  const root = await realpath(directory).catch(() => {
    throw new FrozenFixtureError('frozen_fixture_unavailable', 'Frozen fixture directory is inaccessible.');
  });
  const pages: FrozenPage[] = [];
  for (const entry of manifest.pages) {
    const file = path.join(root, entry.filename);
    let bytes: Buffer;
    try {
      if (path.dirname(file) !== root || !(await lstat(file)).isFile()) throw new Error('Not a regular file');
      bytes = await readFile(file);
    } catch {
      throw new FrozenFixtureError('frozen_fixture_unavailable', `Frozen page unavailable: ${entry.filename}.`);
    }
    verifyFixtureBytes(entry, bytes);
    pages.push({ ...entry, bytes });
  }
  if (sha256(pages.map(p => `${p.filename}:${sha256(p.bytes)}`).join('\n')) !== manifest.bundleSha256) {
    throw new FrozenFixtureError('frozen_fixture_integrity_mismatch', 'Frozen bundle digest mismatch.');
  }
  return pages;
}

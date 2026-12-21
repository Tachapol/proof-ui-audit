import { linkSync } from 'node:fs';
import { lstat, mkdir, open, readFile, realpath, rm, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import type { z } from 'zod';
import { ProjectStore, type ProjectSnapshot } from '../backend/store';
import { CaptureSetSchema, ScopeSchema, SetIdSchema, slotKey, type CaptureSet, type Observation, type Slot } from './contract';
import { fixtureRoute, manifest, sha256 } from './fixtures';
import { normalizeBackground } from './capture';

type Scope = z.infer<typeof ScopeSchema>;
type SourceManifest = Pick<typeof manifest, 'bundleSha256' | 'pages'>;

export const observationIdentity = (captureId: string, key: string | undefined) =>
  'obs_' + sha256(JSON.stringify([captureId, key ?? null, 'background-color']));

export function pngDimensions(bytes: Buffer) {
  if (bytes.length < 45 || !bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) ||
      bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR' ||
      !bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'))) {
    throw new Error('Artifact integrity mismatch: invalid viewport PNG.');
  }
  return { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
}

function verifyArtifact(o: Observation, bytes: Buffer | undefined, limit: number) {
  const artifact = o.artifact;
  if (!artifact || !bytes || bytes.length > limit || bytes.length !== artifact.byteLength ||
      sha256(bytes) !== artifact.sha256) throw new Error('Artifact integrity mismatch: bytes, hash, or size.');
  const { width, height } = pngDimensions(bytes);
  if (width !== artifact.width || height !== artifact.height) throw new Error('Artifact integrity mismatch: PNG viewport.');
}

export function validateRevisionSlot(snapshot: ProjectSnapshot, scope: Scope, slot: Slot, trusted: SourceManifest = manifest) {
  const { project, htmlByPage } = snapshot;
  const entry = project.revision.contentManifest.find(p => p.pageId === slot.pageId);
  const graphPage = project.graph.pages.find(p => p.pageId === slot.pageId);
  const fixture = trusted.pages.find(p => p.filename === slot.filename);
  const html = htmlByPage[slot.pageId];
  if (project.projectId !== scope.projectId || project.revision.revisionId !== scope.revisionId ||
      project.revision.projectId !== scope.projectId || !project.revision.lockedAt ||
      !['locked', 'approved'].includes(project.revision.status) ||
      project.graph.ownership.projectId !== scope.projectId || project.graph.ownership.revisionId !== scope.revisionId ||
      !entry || !graphPage || !fixture || html === undefined ||
      entry.filename !== slot.filename || entry.routePath !== slot.route || graphPage.routePath !== slot.route ||
      graphPage.contentHash !== slot.sourceContentSha256 || entry.contentHash !== slot.sourceContentSha256 ||
      fixture.sha256 !== slot.sourceContentSha256 || fixture.bytes !== entry.byteLength ||
      sha256(html) !== slot.sourceContentSha256 || Buffer.byteLength(html) !== fixture.bytes) {
    throw new Error('Capture identity mismatch: page bytes or ownership do not match the project revision.');
  }
}

function validateSet(set: CaptureSet, snapshot: ProjectSnapshot, trusted: SourceManifest) {
  if (set.bundleSha256 !== trusted.bundleSha256) throw new Error('Frozen bundle identity mismatch.');
  const slots = new Map<string, Slot>();
  for (const slot of set.slots) {
    if (slots.has(slotKey(slot))) throw new Error('Duplicate capture slot.');
    validateRevisionSlot(snapshot, set, slot, trusted);
    slots.set(slotKey(slot), slot);
  }
  const captures = new Set<string>();
  const artifacts = new Set<string>();
  const environments = new Set(set.observations.flatMap(o => o.renderEnvironment ? [o.renderEnvironment.version] : []));
  const verifiedCount = set.observations.filter(o => o.evaluationStatus === 'verified').length;
  if (environments.size > 1 || set.timings.attemptedSlots > slots.size ||
      verifiedCount > set.timings.attemptedSlots || (verifiedCount > 0 && set.timings.chromiumLaunches !== 1)) {
    throw new Error('Capture identity mismatch: inconsistent render environment or slot counts.');
  }
  for (const o of set.observations) {
    const slot = slots.get(slotKey(o));
    if (!slot || captures.has(o.captureId) || o.projectId !== set.projectId || o.revisionId !== set.revisionId ||
        o.captureSetId !== set.captureSetId || o.bundleSha256 !== set.bundleSha256 || o.stateId !== set.stateId ||
        o.renderMode !== set.renderMode || o.route !== slot.route || o.sourceContentSha256 !== slot.sourceContentSha256 ||
        o.observationId !== observationIdentity(o.captureId, o.element?.key)) {
      throw new Error('Capture identity mismatch: observation does not belong to its declared slot.');
    }
    if (o.url) {
      const url = new URL(o.url);
      if (url.protocol !== 'http:' || url.hostname !== '127.0.0.1' || !url.port || url.username || url.password ||
          url.hash || url.pathname !== fixtureRoute + slot.filename || url.search !== '?reset=1&seed=default') {
        throw new Error('Capture identity mismatch: unexpected served URL.');
      }
    }
    if (o.stateFingerprint && o.stateFingerprint !== sha256(JSON.stringify(o.stateDefinition))) {
      throw new Error('Capture identity mismatch: state fingerprint.');
    }
    if (o.evaluationStatus === 'verified' && o.element && o.color) {
      const { x, y, width, height } = o.element.bounds;
      if (x < 0 || y < 0 || x + width > slot.viewport.width || y + height > slot.viewport.height ||
          o.element.key !== slot.pageId + ':' + o.element.selector || !o.element.selector.startsWith('#') ||
          normalizeBackground(o.color.computed) !== o.color.normalized) {
        throw new Error('Capture identity mismatch: invalid element or color evidence.');
      }
    }
    if (o.artifact) {
      if (artifacts.has(o.artifact.id)) throw new Error('Duplicate artifact ID.');
      artifacts.add(o.artifact.id);
    }
    slots.delete(slotKey(o));
    captures.add(o.captureId);
  }
  if (slots.size) throw new Error('Missing declared capture slot results.');
  return artifacts;
}

async function syncDirectory(directory: string) {
  const handle = await open(directory, 'r');
  try { await handle.sync(); } finally { await handle.close(); }
}

async function readRegularFile(file: string, limit: number) {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > limit) throw new Error('Artifact integrity mismatch: unexpected local file.');
  return readFile(file);
}

export class IntentCaptureStore {
  readonly directory: string;
  constructor(
    private readonly projects: ProjectStore,
    directory = process.env.PROOFUI_INTENT_ARTIFACT_DIR ?? path.join(projects.directory, '..', 'intent'),
    private readonly trustedManifest: SourceManifest = manifest,
  ) {
    this.directory = path.resolve(directory);
  }

  async publish(input: CaptureSet, blobs: ReadonlyMap<string, Buffer>) {
    const set = CaptureSetSchema.parse(input);
    const ids = validateSet(set, await this.projects.read(set.projectId), this.trustedManifest);
    if (ids.size !== blobs.size) throw new Error('Artifact integrity mismatch: incorrect number of PNGs.');
    for (const o of set.observations) if (o.artifact) verifyArtifact(o, blobs.get(o.artifact.id), set.screenshotLimitBytes);
    const parent = await this.scopeDirectory(set, true);
    const directory = path.join(parent, set.captureSetId);
    await mkdir(directory, { mode: 0o700 }); // exclusive, even for a concurrent publisher
    const temporary = path.join(directory, '.receipt.tmp');
    const receipt = path.join(directory, 'receipt.json');
    let published = false;
    try {
      for (const observation of set.observations) {
        const { artifact, captureId } = observation;
        if (!artifact) continue;
        const captureDir = path.join(directory, captureId);
        const bytes = Buffer.from(blobs.get(artifact.id)!);
        // Check the exact immutable copy, even if the caller changed its buffer.
        verifyArtifact(observation, bytes, set.screenshotLimitBytes);
        await mkdir(captureDir, { mode: 0o700 });
        await writeFile(path.join(captureDir, artifact.id + '.png'), bytes, { flag: 'wx', mode: 0o600, flush: true });
        await syncDirectory(captureDir);
      }
      await writeFile(temporary, JSON.stringify(set, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true });
      await syncDirectory(directory);
      await syncDirectory(parent);
      // Serialize only the final revision check with the existing project lock.
      await this.projects.update(set.projectId, snapshot => {
        validateSet(set, snapshot, this.trustedManifest);
        linkSync(temporary, receipt);
        published = true;
        return { value: undefined, changed: false };
      });
      await unlink(temporary);
      await syncDirectory(directory);
      return receipt;
    } finally {
      if (!published) await rm(directory, { recursive: true, force: true });
    }
  }

  async read(scope: Scope, id: string): Promise<CaptureSet> {
    const directory = path.join(await this.scopeDirectory(scope, false), SetIdSchema.parse(id));
    if (!(await lstat(directory)).isDirectory()) throw new Error('Capture directory is not a regular directory.');
    const set = CaptureSetSchema.parse(JSON.parse((await readRegularFile(path.join(directory, 'receipt.json'), 256_000)).toString()));
    if (set.projectId !== scope.projectId || set.revisionId !== scope.revisionId || set.captureSetId !== id) {
      throw new Error('Capture identity mismatch: receipt ownership.');
    }
    validateSet(set, await this.projects.read(scope.projectId), this.trustedManifest);
    for (const o of set.observations) {
      if (!o.artifact) continue;
      const child = path.join(directory, o.captureId);
      if (!(await lstat(child)).isDirectory()) throw new Error('Artifact integrity mismatch: capture directory.');
      verifyArtifact(o, await readRegularFile(path.join(child, o.artifact.id + '.png'),
        Math.min(set.screenshotLimitBytes, o.artifact.byteLength)), set.screenshotLimitBytes);
    }
    return set;
  }

  private async scopeDirectory(input: Scope, create: boolean) {
    const scope = ScopeSchema.parse(input);
    if (create) await mkdir(this.directory, { recursive: true, mode: 0o700 });
    let directory = await realpath(this.directory);
    for (const name of [scope.projectId, scope.revisionId]) {
      directory = path.join(directory, name);
      if (create) await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      });
      if (!(await lstat(directory)).isDirectory()) throw new Error('Capture storage path must be a regular directory.');
      if (create) await syncDirectory(path.dirname(directory));
    }
    return directory;
  }
}

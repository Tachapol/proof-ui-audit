import { linkSync } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readdir,
  readFile,
  realpath,
  rm,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import type { ProjectSnapshot, ProjectStore } from '../backend/store';
import { ScopeSchema } from '../intent/contract';
import { manifest as defaultManifest, sha256 } from '../intent/fixtures';
import { pngDimensions, validateRevisionSlot } from '../intent/store';
import {
  JourneyArtifactIdSchema,
  JourneyRunIdSchema,
  JourneyRunReceiptSchema,
  journeyViewportKey,
  type JourneyIntegrityFailure,
  type JourneyRunReceipt,
  type JourneyStepArtifact,
  type ViewportJourneyRun,
} from './contract';

type SourceManifest = Pick<typeof defaultManifest, 'bundleSha256' | 'pages'>;
type Scope = { projectId: string; revisionId: string };

export type JourneyStoreErrorCode =
  | 'not_found'
  | 'artifact_integrity_mismatch'
  | 'journey_identity_mismatch';

export class JourneyStoreError extends Error {
  constructor(
    readonly code: JourneyStoreErrorCode,
    message: string,
    readonly artifactReasonCode?: 'screenshot_missing' | 'artifact_integrity_mismatch',
  ) {
    super(message);
  }
}

export interface InspectedJourneyRun {
  receipt: JourneyRunReceipt;
  integrityFailures: JourneyIntegrityFailure[];
}

export interface VerifiedJourneyArtifactRead {
  bytes: Buffer;
  mimeType: 'image/png';
  sha256: string;
  byteLength: number;
  width: number;
  height: number;
}

function isEnoent(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

async function syncDirectory(directory: string) {
  const handle = await open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

async function readRegularFile(file: string, limit: number): Promise<Buffer> {
  const stat = await lstat(file);
  if (!stat.isFile() || stat.size > limit) {
    throw new Error('Artifact integrity mismatch: unexpected local file.');
  }
  return readFile(file);
}

function verifyArtifactBlob(
  artifact: JourneyStepArtifact,
  vpRun: ViewportJourneyRun,
  bytes: Buffer | undefined,
  limit: number,
) {
  if (
    !bytes ||
    bytes.length > limit ||
    bytes.length !== artifact.byteLength ||
    sha256(bytes) !== artifact.sha256
  ) {
    throw new Error('Artifact integrity mismatch: bytes, hash, or size limit.');
  }
  const dims = pngDimensions(bytes);
  if (
    dims.width !== artifact.width ||
    dims.height !== artifact.height ||
    dims.width !== vpRun.viewport.width ||
    dims.height !== vpRun.viewport.height
  ) {
    throw new Error('Artifact integrity mismatch: PNG dimensions do not match viewport.');
  }
}

function validateReceiptOwnership(
  receipt: JourneyRunReceipt,
  snapshot: ProjectSnapshot,
  trustedManifest: SourceManifest,
  allowHistoricalRevision: boolean,
) {
  if (snapshot.project.projectId !== receipt.projectId) {
    throw new Error('Journey receipt project ownership mismatch.');
  }
  if (receipt.bundleSha256 !== trustedManifest.bundleSha256) {
    throw new Error('Journey receipt bundle SHA-256 does not match trusted manifest.');
  }
  const isCurrentRevision = snapshot.project.revision.revisionId === receipt.revisionId;
  if (!isCurrentRevision && !allowHistoricalRevision) {
    throw new Error('Journey receipt revision does not match the current locked revision.');
  }
  if (isCurrentRevision) {
    if (
      !snapshot.project.revision.lockedAt ||
      !['locked', 'approved'].includes(snapshot.project.revision.status)
    ) {
      throw new Error('Journey receipt requires a locked or approved project revision.');
    }
    for (const fixture of trustedManifest.pages) {
      const entry = snapshot.project.revision.contentManifest.find(
        (p) => p.filename === fixture.filename,
      );
      if (!entry) {
        throw new Error(`Revision is missing trusted benchmark page ${fixture.filename}.`);
      }
      validateRevisionSlot(
        snapshot,
        { projectId: receipt.projectId, revisionId: receipt.revisionId },
        {
          pageId: entry.pageId,
          route: entry.routePath,
          filename: fixture.filename,
          sourceContentSha256: fixture.sha256,
          viewport: receipt.viewports[0],
        },
        trustedManifest,
      );
    }
  }

  const seenArtifacts = new Set<string>();
  const seenViewports = new Set<string>();
  for (const vpRun of receipt.viewportRuns) {
    const key = journeyViewportKey(vpRun.viewport);
    if (seenViewports.has(key)) {
      throw new Error(`Duplicate viewport run entry for ${key}.`);
    }
    seenViewports.add(key);
    for (const artifact of vpRun.artifacts) {
      if (seenArtifacts.has(artifact.artifactId)) {
        throw new Error(`Duplicate journey artifact ID ${artifact.artifactId}.`);
      }
      seenArtifacts.add(artifact.artifactId);
    }
  }
}

export class JourneyRunStore {
  readonly directory: string;

  constructor(
    private readonly projects: ProjectStore,
    directory = process.env.PROOFUI_JOURNEY_ARTIFACT_DIR ??
      path.join(projects.directory, '..', 'journeys'),
    private readonly trustedManifest: SourceManifest = defaultManifest,
  ) {
    this.directory = path.resolve(directory);
  }

  async publish(input: JourneyRunReceipt, blobs: ReadonlyMap<string, Buffer>): Promise<string> {
    const receipt = JourneyRunReceiptSchema.parse(input);
    const snapshot = await this.projects.read(receipt.projectId);
    validateReceiptOwnership(receipt, snapshot, this.trustedManifest, false);

    let expectedArtifactCount = 0;
    for (const vpRun of receipt.viewportRuns) {
      for (const artifact of vpRun.artifacts) {
        expectedArtifactCount++;
        verifyArtifactBlob(artifact, vpRun, blobs.get(artifact.artifactId), receipt.screenshotLimitBytes);
      }
    }
    if (expectedArtifactCount !== blobs.size) {
      throw new Error('Artifact integrity mismatch: incorrect number of PNG blobs.');
    }

    const parent = await this.scopeDirectory(
      { projectId: receipt.projectId, revisionId: receipt.revisionId },
      true,
    );
    const runDir = path.join(parent, receipt.runId);
    await mkdir(runDir, { mode: 0o700 });
    const temporary = path.join(runDir, '.receipt.tmp');
    const receiptPath = path.join(runDir, 'receipt.json');
    let published = false;

    try {
      for (const vpRun of receipt.viewportRuns) {
        if (vpRun.artifacts.length === 0) continue;
        const vpDir = path.join(runDir, journeyViewportKey(vpRun.viewport));
        await mkdir(vpDir, { mode: 0o700 });
        for (const artifact of vpRun.artifacts) {
          const bytes = Buffer.from(blobs.get(artifact.artifactId)!);
          verifyArtifactBlob(artifact, vpRun, bytes, receipt.screenshotLimitBytes);
          await writeFile(path.join(vpDir, `${artifact.artifactId}.png`), bytes, {
            flag: 'wx',
            mode: 0o600,
            flush: true,
          });
        }
        await syncDirectory(vpDir);
      }

      await writeFile(temporary, JSON.stringify(receipt, null, 2) + '\n', {
        flag: 'wx',
        mode: 0o600,
        flush: true,
      });
      await syncDirectory(runDir);
      await syncDirectory(parent);

      // Re-verify locked revision ownership under existing ProjectStore lock without mutating project JSON.
      await this.projects.update(receipt.projectId, (latestSnapshot) => {
        validateReceiptOwnership(receipt, latestSnapshot, this.trustedManifest, false);
        linkSync(temporary, receiptPath);
        published = true;
        return { value: undefined, changed: false };
      });

      await unlink(temporary);
      await syncDirectory(runDir);
      return receiptPath;
    } finally {
      if (!published) {
        await rm(runDir, { recursive: true, force: true });
      }
    }
  }

  async listRunIds(input: Scope): Promise<string[]> {
    const scope = ScopeSchema.parse(input);
    let scopeDir: string;
    try {
      scopeDir = await this.scopeDirectory(scope, false);
    } catch (error) {
      if (isEnoent(error)) return [];
      throw error;
    }
    let entries: string[];
    try {
      entries = await readdir(scopeDir);
    } catch (error) {
      if (isEnoent(error)) return [];
      throw error;
    }
    const found: string[] = [];
    for (const entry of entries.sort()) {
      if (!JourneyRunIdSchema.safeParse(entry).success) continue;
      try {
        if ((await lstat(path.join(scopeDir, entry, 'receipt.json'))).isFile()) {
          found.push(entry);
        }
      } catch (error) {
        if (!isEnoent(error)) throw error;
      }
    }
    return found;
  }

  async inspect(input: Scope, runId: string): Promise<InspectedJourneyRun> {
    const scope = ScopeSchema.parse(input);
    const validRunId = JourneyRunIdSchema.parse(runId);
    const snapshot = await this.projects.read(scope.projectId);
    const { runDir, receipt } = await this.readAndValidateReceipt(scope, validRunId, snapshot);

    const integrityFailures: JourneyIntegrityFailure[] = [];
    for (const vpRun of receipt.viewportRuns) {
      for (const artifact of vpRun.artifacts) {
        try {
          await this.readStoredArtifact(runDir, vpRun, artifact, receipt.screenshotLimitBytes);
        } catch (error) {
          integrityFailures.push({
            viewportRunId: vpRun.viewportRunId,
            artifactId: artifact.artifactId,
            stepNumber: artifact.stepNumber,
            code: isEnoent(error) ? 'screenshot_missing' : 'artifact_integrity_mismatch',
            detail: isEnoent(error)
              ? 'The stored journey screenshot is missing.'
              : 'The stored journey screenshot failed integrity verification.',
          });
        }
      }
    }

    return { receipt, integrityFailures };
  }

  async readArtifact(
    input: Scope,
    runId: string,
    artifactId: string,
  ): Promise<VerifiedJourneyArtifactRead> {
    const scope = ScopeSchema.parse(input);
    const validRunId = JourneyRunIdSchema.parse(runId);
    const validArtifactId = JourneyArtifactIdSchema.parse(artifactId);
    const snapshot = await this.projects.read(scope.projectId);
    const { runDir, receipt } = await this.readAndValidateReceipt(scope, validRunId, snapshot);

    let foundVpRun: ViewportJourneyRun | undefined;
    let foundArtifact: JourneyStepArtifact | undefined;
    for (const vpRun of receipt.viewportRuns) {
      const candidate = vpRun.artifacts.find((a) => a.artifactId === validArtifactId);
      if (candidate) {
        foundVpRun = vpRun;
        foundArtifact = candidate;
        break;
      }
    }
    if (!foundVpRun || !foundArtifact) {
      throw new JourneyStoreError('not_found', 'Journey artifact does not exist in this run scope.');
    }

    try {
      const bytes = await this.readStoredArtifact(
        runDir,
        foundVpRun,
        foundArtifact,
        receipt.screenshotLimitBytes,
      );
      return {
        bytes,
        mimeType: 'image/png',
        sha256: foundArtifact.sha256,
        byteLength: foundArtifact.byteLength,
        width: foundArtifact.width,
        height: foundArtifact.height,
      };
    } catch (error) {
      const code = isEnoent(error) ? 'screenshot_missing' : 'artifact_integrity_mismatch';
      throw new JourneyStoreError(
        'artifact_integrity_mismatch',
        code === 'screenshot_missing'
          ? 'The stored journey screenshot is missing.'
          : 'The stored journey screenshot failed integrity verification.',
        code,
      );
    }
  }

  async cleanupStaging(
    input: Scope,
    activeRunIds: ReadonlySet<string> = new Set(),
  ): Promise<{ removed: string[] }> {
    const scope = ScopeSchema.parse(input);
    let scopeDir: string;
    try {
      scopeDir = await this.scopeDirectory(scope, false);
    } catch (error) {
      if (isEnoent(error)) return { removed: [] };
      throw error;
    }
    let entries: string[];
    try {
      entries = await readdir(scopeDir);
    } catch (error) {
      if (isEnoent(error)) return { removed: [] };
      throw error;
    }
    const removed: string[] = [];
    for (const entry of entries.sort()) {
      const fullPath = path.join(scopeDir, entry);
      const stat = await lstat(fullPath).catch((error: unknown) => {
        if (isEnoent(error)) return null;
        throw error;
      });
      if (!stat) continue;
      if (stat.isFile() && entry.endsWith('.tmp')) {
        await unlink(fullPath);
        removed.push(entry);
        continue;
      }
      if (stat.isDirectory() && !activeRunIds.has(entry)) {
        const hasReceipt = await lstat(path.join(fullPath, 'receipt.json'))
          .then((s) => s.isFile())
          .catch((error: unknown) => {
            if (isEnoent(error)) return false;
            throw error;
          });
        if (!hasReceipt) {
          await rm(fullPath, { recursive: true, force: true });
          removed.push(entry);
        }
      }
    }
    return { removed };
  }

  private async readAndValidateReceipt(
    scope: Scope,
    runId: string,
    snapshot: ProjectSnapshot,
  ): Promise<{ runDir: string; receipt: JourneyRunReceipt }> {
    let scopeDir: string;
    try {
      scopeDir = await this.scopeDirectory(scope, false);
    } catch (error) {
      if (isEnoent(error)) {
        throw new JourneyStoreError('not_found', 'Journey run does not exist.');
      }
      throw new JourneyStoreError('artifact_integrity_mismatch', 'Journey storage path is invalid.');
    }

    const runDir = path.join(scopeDir, runId);
    try {
      if (!(await lstat(runDir)).isDirectory()) {
        throw new JourneyStoreError('artifact_integrity_mismatch', 'Journey run directory is invalid.');
      }
    } catch (error) {
      if (error instanceof JourneyStoreError) throw error;
      if (isEnoent(error)) {
        throw new JourneyStoreError('not_found', 'Journey run does not exist.');
      }
      throw new JourneyStoreError('artifact_integrity_mismatch', 'Journey run directory is unreadable.');
    }

    let receipt: JourneyRunReceipt;
    try {
      const raw = await readRegularFile(path.join(runDir, 'receipt.json'), 512_000);
      receipt = JourneyRunReceiptSchema.parse(JSON.parse(raw.toString('utf8')));
    } catch (error) {
      if (isEnoent(error)) {
        throw new JourneyStoreError('not_found', 'Journey receipt does not exist.');
      }
      throw new JourneyStoreError('artifact_integrity_mismatch', 'Journey receipt is missing or corrupted.');
    }

    if (
      receipt.projectId !== scope.projectId ||
      receipt.revisionId !== scope.revisionId ||
      receipt.runId !== runId
    ) {
      throw new JourneyStoreError(
        'journey_identity_mismatch',
        'Journey receipt ownership does not match the requested scope.',
      );
    }

    try {
      validateReceiptOwnership(receipt, snapshot, this.trustedManifest, true);
    } catch {
      throw new JourneyStoreError(
        'journey_identity_mismatch',
        'Journey receipt failed ownership or provenance validation.',
      );
    }

    return { runDir, receipt };
  }

  private async readStoredArtifact(
    runDir: string,
    vpRun: ViewportJourneyRun,
    artifact: JourneyStepArtifact,
    limit: number,
  ): Promise<Buffer> {
    const realRunDir = await realpath(runDir);
    const vpDir = path.join(runDir, journeyViewportKey(vpRun.viewport));
    if (!(await lstat(vpDir)).isDirectory()) {
      throw new Error('Journey artifact viewport directory is invalid.');
    }
    const file = path.join(vpDir, `${artifact.artifactId}.png`);
    if (!(await lstat(file)).isFile()) {
      throw new Error('Journey artifact is not a regular file.');
    }
    const realFile = await realpath(file);
    if (!realFile.startsWith(realRunDir + path.sep)) {
      throw new Error('Journey artifact path escapes run directory.');
    }
    const bytes = await readRegularFile(file, Math.min(limit, artifact.byteLength));
    verifyArtifactBlob(artifact, vpRun, bytes, limit);
    return bytes;
  }

  private async scopeDirectory(input: Scope, create: boolean): Promise<string> {
    const scope = ScopeSchema.parse(input);
    if (create) await mkdir(this.directory, { recursive: true, mode: 0o700 });
    let directory = await realpath(this.directory);
    for (const segment of [scope.projectId, scope.revisionId]) {
      directory = path.join(directory, segment);
      if (create) {
        await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error;
        });
      }
      if (!(await lstat(directory)).isDirectory()) {
        throw new Error('Journey storage path must be a regular directory.');
      }
      if (create) await syncDirectory(path.dirname(directory));
    }
    return directory;
  }
}

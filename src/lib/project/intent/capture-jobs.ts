import { randomUUID } from 'node:crypto';
import { lstat, mkdir, open, readFile, realpath, rename, unlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { ProjectIdSchema, RevisionIdSchema } from '../ids';
import { ProjectApiError } from '../backend/contracts';
import type { ProjectStore } from '../backend/store';
import { runFrozenCapture, screenshotLimit } from './benchmark';
import { SetIdSchema, stateId, viewports, type CaptureViewport } from './contract';
import { FrozenFixtureError, loadFrozenFixtures, sha256 } from './fixtures';
import type { CaptureSetLifecycleStatus, CreateCaptureSetRequest } from './policy-contract';
import { IntentStoreError, validateRevisionSlot, type IntentCaptureStore } from './store';
import { manifest } from './fixtures';

type SourceManifest = Pick<typeof manifest, 'bundleSha256' | 'pages'>;

const CaptureRequestRecordSchema = z.object({
  captureSetId: SetIdSchema,
  projectId: ProjectIdSchema,
  revisionId: RevisionIdSchema,
  idempotencyKey: z.string().min(8).max(128),
  requestScopeHash: z.string().regex(/^[a-f0-9]{64}$/),
  mode: z.enum(['pair', 'all']),
  pageIds: z.array(z.string().min(1)).min(1),
  viewports: z.array(z.object({
    width: z.number().int().positive(),
    height: z.number().int().positive(),
    deviceScaleFactor: z.number().int().positive(),
  })).min(1),
  stateId: z.literal(stateId),
  renderMode: z.literal('frozen_original_http'),
  verifiedPairCaptureSetId: SetIdSchema.nullable(),
  status: z.enum(['queued', 'running', 'completed', 'partial', 'failed', 'interrupted']),
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
  completedAt: z.string().datetime().nullable(),
  error: z.object({ code: z.string().min(1), message: z.string().min(1) }).nullable(),
}).strict();

export type CaptureRequestRecord = z.infer<typeof CaptureRequestRecordSchema>;

const LedgerSchema = z.object({
  projectId: ProjectIdSchema,
  requests: z.array(CaptureRequestRecordSchema),
}).strict();

type Ledger = z.infer<typeof LedgerSchema>;

export type CaptureRunner = (
  request:
    | { mode: 'pair'; scope: { projectId: string; revisionId: string }; captureSetId: string }
    | {
        mode: 'all';
        scope: { projectId: string; revisionId: string };
        verifiedPairCaptureSetId: string;
        captureSetId: string;
      },
  projects: ProjectStore,
  store: IntentCaptureStore,
) => Promise<{
  set: {
    observations: Array<{ evaluationStatus: 'verified' | 'needs_review' | 'not_evaluated' }>;
  };
}>;

type ActiveEntry = {
  projectId: string;
  revisionId: string;
  captureSetId: string;
};

const managerGlobals = globalThis as typeof globalThis & {
  proofuiIntentLedgerLocks?: Map<string, Promise<unknown>>;
  proofuiIntentActiveCaptures?: Map<string, ActiveEntry>;
};
const ledgerLocks = managerGlobals.proofuiIntentLedgerLocks ??= new Map();
const activeCaptures = managerGlobals.proofuiIntentActiveCaptures ??= new Map();

function isEnoent(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

function viewportKey(vp: CaptureViewport) {
  return `${vp.width}x${vp.height}@${vp.deviceScaleFactor}`;
}

function canonicalScopeHash(projectId: string, request: CreateCaptureSetRequest) {
  return sha256(
    JSON.stringify({
      projectId,
      revisionId: request.revisionId,
      pageIds: [...request.pageIds].sort(),
      stateId: request.stateId,
      viewports: [...request.viewports].map(viewportKey).sort(),
      renderMode: request.renderMode,
      verifiedPairCaptureSetId: request.verifiedPairCaptureSetId ?? null,
    }),
  );
}

function captureSetLocation(projectId: string, revisionId: string, captureSetId: string) {
  return `/api/projects/${encodeURIComponent(projectId)}/intent/capture-sets/${encodeURIComponent(captureSetId)}?revisionId=${encodeURIComponent(revisionId)}`;
}

async function syncDirectory(directory: string) {
  const handle = await open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export class IntentCaptureManager {
  readonly directory: string;
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly projects: ProjectStore,
    private readonly captureStore: IntentCaptureStore,
    private readonly runner: CaptureRunner = runFrozenCapture,
    private readonly fixtureLoader: () => ReturnType<typeof loadFrozenFixtures> = () => loadFrozenFixtures(),
    private readonly limitReader: () => number = () => screenshotLimit(),
    private readonly trustedManifest: SourceManifest = manifest,
  ) {
    this.directory = captureStore.directory;
  }

  activeCaptureSetIds(): Set<string> {
    return new Set(activeCaptures.keys());
  }

  async waitForIdle() {
    while (this.pending.size > 0) {
      await Promise.allSettled([...this.pending.values()]);
    }
  }

  async enqueueCaptureSet(
    projectId: string,
    request: CreateCaptureSetRequest,
  ): Promise<{ created: boolean; record: CaptureRequestRecord; location: string }> {
    const validProjectId = ProjectIdSchema.parse(projectId);
    const snapshot = await this.projects.read(validProjectId);

    if (
      snapshot.project.revision.revisionId !== request.revisionId ||
      !snapshot.project.revision.lockedAt ||
      !['locked', 'approved'].includes(snapshot.project.revision.status)
    ) {
      throw new ProjectApiError(
        'conflict',
        'Requested revision does not match the current locked project revision.',
      );
    }

    const requestScopeHash = canonicalScopeHash(validProjectId, request);

    // Check idempotency ledger before active session guard so replays preserve identity.
    const existingLedger = await this.readLedger(validProjectId);
    const existingByKey = existingLedger.requests.find((r) => r.idempotencyKey === request.idempotencyKey);
    if (existingByKey) {
      if (existingByKey.requestScopeHash !== requestScopeHash) {
        throw new ProjectApiError(
          'conflict',
          'Idempotency key was already used with a different capture scope.',
        );
      }
      const effective = this.resolveLifecycle(existingByKey);
      return {
        created: false,
        record: effective,
        location: captureSetLocation(validProjectId, effective.revisionId, effective.captureSetId),
      };
    }

    // Enforce one active intent capture session locally.
    const activeIterator = activeCaptures.values().next();
    if (!activeIterator.done) {
      const active = activeIterator.value;
      const activeLocation = captureSetLocation(active.projectId, active.revisionId, active.captureSetId);
      throw new ProjectApiError(
        'active_capture_conflict',
        'Another intent capture session is already active.',
        undefined,
        { activeCaptureSetId: active.captureSetId, revisionId: active.revisionId },
        activeLocation,
      );
    }

    // Validate requested viewport coverage (both prescribed viewports required in M2).
    const requestedVpKeys = new Set(request.viewports.map(viewportKey));
    const expectedVpKeys = new Set(viewports.map(viewportKey));
    if (
      requestedVpKeys.size !== expectedVpKeys.size ||
      [...expectedVpKeys].some((k) => !requestedVpKeys.has(k))
    ) {
      throw new ProjectApiError(
        'invalid_request',
        'Both prescribed viewports (1280x800@1 and 320x640@1) are required.',
      );
    }

    // Map requested pages to supported M1 modes.
    const requestedEntries = request.pageIds.map((pageId) => {
      const entry = snapshot.project.revision.contentManifest.find((e) => e.pageId === pageId);
      if (!entry) {
        throw new ProjectApiError('invalid_request', 'One or more pageIds do not belong to the locked revision.');
      }
      return entry;
    });
    const filenames = new Set(requestedEntries.map((e) => e.filename));
    let mode: 'pair' | 'all';
    if (filenames.size === 2 && filenames.has('cart.html') && filenames.has('checkout.html')) {
      mode = 'pair';
      if (request.verifiedPairCaptureSetId) {
        throw new ProjectApiError(
          'invalid_request',
          'verifiedPairCaptureSetId is only allowed when capturing all five frozen pages.',
        );
      }
    } else if (
      filenames.size === 5 &&
      filenames.has('index.html') &&
      filenames.has('products.html') &&
      filenames.has('product-detail.html') &&
      filenames.has('cart.html') &&
      filenames.has('checkout.html')
    ) {
      mode = 'all';
      if (!request.verifiedPairCaptureSetId) {
        throw new ProjectApiError(
          'invalid_request',
          'verifiedPairCaptureSetId is required when capturing all five frozen pages.',
        );
      }
    } else {
      throw new ProjectApiError(
        'invalid_request',
        'Only the Cart+Checkout pair or all five frozen pages are supported.',
      );
    }

    // Frozen fixture gate MUST pass before scheduling any capture.
    let pages;
    try {
      pages = await this.fixtureLoader();
    } catch (error) {
      if (error instanceof FrozenFixtureError) {
        throw new ProjectApiError(error.code, error.message);
      }
      throw new ProjectApiError('frozen_fixture_unavailable', 'Frozen fixture inputs are unavailable.');
    }

    try {
      this.limitReader();
    } catch {
      throw new ProjectApiError('frozen_fixture_unavailable', 'Screenshot byte limit configuration is invalid.');
    }

    // Verify requested revision page hashes against the frozen manifest.
    for (const entry of requestedEntries) {
      const fixturePage = pages.find((p) => p.filename === entry.filename);
      if (!fixturePage) {
        throw new ProjectApiError('frozen_fixture_unavailable', `Frozen page unavailable: ${entry.filename}.`);
      }
      for (const vp of viewports) {
        try {
          validateRevisionSlot(
            snapshot,
            { projectId: validProjectId, revisionId: request.revisionId },
            {
              pageId: entry.pageId,
              route: entry.routePath,
              filename: entry.filename,
              sourceContentSha256: fixturePage.sha256,
              viewport: vp,
            },
            this.trustedManifest,
          );
        } catch {
          throw new ProjectApiError(
            'capture_identity_mismatch',
            'Project revision page bytes or ownership do not match the frozen manifest.',
          );
        }
      }
    }

    // For five-page runs, confirm the prerequisite verified four-slot pair.
    if (mode === 'all') {
      try {
        const pair = await this.captureStore.inspect(
          { projectId: validProjectId, revisionId: request.revisionId },
          request.verifiedPairCaptureSetId!,
        );
        const pairRoutes = new Set(pair.set.slots.map((s) => s.filename));
        if (
          pair.integrityFailures.length > 0 ||
          pair.set.slots.length !== 4 ||
          !pairRoutes.has('cart.html') ||
          !pairRoutes.has('checkout.html') ||
          pair.observations.some((o) => o.evaluationStatus !== 'verified')
        ) {
          throw new ProjectApiError(
            'conflict',
            'The five-page capture requires a verified four-slot Cart and Checkout capture set for this revision.',
          );
        }
      } catch (error) {
        if (error instanceof ProjectApiError) throw error;
        if (error instanceof IntentStoreError) {
          if (error.code === 'not_found') throw new ProjectApiError('not_found', error.message);
          throw new ProjectApiError('conflict', 'Prerequisite Cart and Checkout capture set failed integrity verification.');
        }
        throw error;
      }
    }

    const captureSetId = 'set_' + randomUUID();
    const now = new Date().toISOString();
    const record: CaptureRequestRecord = {
      captureSetId,
      projectId: validProjectId,
      revisionId: request.revisionId,
      idempotencyKey: request.idempotencyKey,
      requestScopeHash,
      mode,
      pageIds: [...request.pageIds],
      viewports: [...request.viewports],
      stateId: request.stateId,
      renderMode: request.renderMode,
      verifiedPairCaptureSetId: request.verifiedPairCaptureSetId ?? null,
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      error: null,
    };

    const reserved = await this.updateLedger(validProjectId, (ledger) => {
      const dupe = ledger.requests.find((r) => r.idempotencyKey === request.idempotencyKey);
      if (dupe) {
        if (dupe.requestScopeHash !== requestScopeHash) {
          throw new ProjectApiError(
            'conflict',
            'Idempotency key was already used with a different capture scope.',
          );
        }
        return { created: false as const, record: this.resolveLifecycle(dupe) };
      }
      const live = activeCaptures.values().next();
      if (!live.done) {
        const active = live.value;
        throw new ProjectApiError(
          'active_capture_conflict',
          'Another intent capture session is already active.',
          undefined,
          { activeCaptureSetId: active.captureSetId, revisionId: active.revisionId },
          captureSetLocation(active.projectId, active.revisionId, active.captureSetId),
        );
      }
      ledger.requests.push(record);
      activeCaptures.set(captureSetId, {
        projectId: validProjectId,
        revisionId: request.revisionId,
        captureSetId,
      });
      return { created: true as const, record };
    });

    if (reserved.created) {
      const task = this.executeCapture(record).finally(() => {
        activeCaptures.delete(captureSetId);
        this.pending.delete(captureSetId);
      });
      this.pending.set(captureSetId, task);
    }

    return {
      created: reserved.created,
      record: reserved.record,
      location: captureSetLocation(validProjectId, reserved.record.revisionId, reserved.record.captureSetId),
    };
  }

  async getRequestRecord(
    scope: { projectId: string; revisionId: string },
    captureSetId: string,
  ): Promise<CaptureRequestRecord | null> {
    const ledger = await this.readLedger(scope.projectId);
    const found = ledger.requests.find(
      (r) => r.captureSetId === captureSetId && r.revisionId === scope.revisionId,
    );
    return found ? this.resolveLifecycle(found) : null;
  }

  async listRequestRecords(scope: { projectId: string; revisionId: string }): Promise<CaptureRequestRecord[]> {
    const ledger = await this.readLedger(scope.projectId);
    return ledger.requests
      .filter((r) => r.revisionId === scope.revisionId)
      .map((r) => this.resolveLifecycle(r));
  }

  private resolveLifecycle(record: CaptureRequestRecord): CaptureRequestRecord {
    if (
      (record.status === 'queued' || record.status === 'running') &&
      !activeCaptures.has(record.captureSetId)
    ) {
      return {
        ...record,
        status: 'interrupted',
        error: record.error ?? {
          code: 'capture_interrupted',
          message: 'Capture session was interrupted before receipt publication.',
        },
      };
    }
    return record;
  }

  private async executeCapture(record: CaptureRequestRecord) {
    const markRunningAt = new Date().toISOString();
    await this.updateLedger(record.projectId, (ledger) => {
      const target = ledger.requests.find((r) => r.captureSetId === record.captureSetId);
      if (target) {
        target.status = 'running';
        target.updatedAt = markRunningAt;
      }
      return undefined;
    }).catch(() => undefined);

    const scope = { projectId: record.projectId, revisionId: record.revisionId };
    try {
      const result = await this.runner(
        record.mode === 'pair'
          ? { mode: 'pair', scope, captureSetId: record.captureSetId }
          : {
              mode: 'all',
              scope,
              verifiedPairCaptureSetId: record.verifiedPairCaptureSetId!,
              captureSetId: record.captureSetId,
            },
        this.projects,
        this.captureStore,
      );
      const observations = result.set.observations;
      const verified = observations.filter((o) => o.evaluationStatus === 'verified').length;
      let status: CaptureSetLifecycleStatus;
      if (verified === observations.length && observations.length > 0) {
        status = 'completed';
      } else if (verified === 0 && observations.every((o) => o.evaluationStatus === 'not_evaluated')) {
        status = 'failed';
      } else {
        status = 'partial';
      }
      const doneAt = new Date().toISOString();
      await this.updateLedger(record.projectId, (ledger) => {
        const target = ledger.requests.find((r) => r.captureSetId === record.captureSetId);
        if (target) {
          target.status = status;
          target.updatedAt = doneAt;
          target.completedAt = doneAt;
          target.error = null;
        }
        return undefined;
      });
    } catch (error) {
      const failAt = new Date().toISOString();
      const code =
        error instanceof FrozenFixtureError
          ? error.code
          : error instanceof IntentStoreError
            ? error.code
            : 'capture_failed';
      const message =
        error instanceof FrozenFixtureError || error instanceof IntentStoreError
          ? error.message
          : 'Intent capture session failed before receipt publication.';
      await this.updateLedger(record.projectId, (ledger) => {
        const target = ledger.requests.find((r) => r.captureSetId === record.captureSetId);
        if (target) {
          target.status = 'failed';
          target.updatedAt = failAt;
          target.completedAt = failAt;
          target.error = { code, message };
        }
        return undefined;
      }).catch(() => undefined);
    }
  }

  private ledgerFile(projectId: string) {
    return path.join(this.directory, ProjectIdSchema.parse(projectId), 'capture-requests.json');
  }

  private async readLedger(projectId: string): Promise<Ledger> {
    const file = this.ledgerFile(projectId);
    try {
      const stat = await lstat(file);
      if (!stat.isFile()) return { projectId, requests: [] };
      const parsed = LedgerSchema.parse(JSON.parse(await readFile(file, 'utf8')));
      if (parsed.projectId !== projectId) {
        throw new ProjectApiError('capture_identity_mismatch', 'Capture request ledger ownership mismatch.');
      }
      return parsed;
    } catch (error) {
      if (isEnoent(error)) return { projectId, requests: [] };
      if (error instanceof ProjectApiError) throw error;
      throw new ProjectApiError('artifact_integrity_mismatch', 'Capture request ledger could not be read.');
    }
  }

  private async updateLedger<T>(projectId: string, change: (ledger: Ledger) => T): Promise<T> {
    const file = this.ledgerFile(projectId);
    const previous = ledgerLocks.get(file) ?? Promise.resolve();
    const next = previous.catch(() => undefined).then(async () => {
      const ledger = await this.readLedger(projectId);
      const value = change(ledger);
      await mkdir(this.directory, { recursive: true, mode: 0o700 });
      const root = await realpath(this.directory);
      const projectDir = path.join(root, projectId);
      await mkdir(projectDir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
        if (error.code !== 'EEXIST') throw error;
      });
      const targetFile = path.join(projectDir, 'capture-requests.json');
      const tempFile = path.join(projectDir, `.capture-requests.${randomUUID()}.tmp`);
      try {
        await writeFile(tempFile, JSON.stringify(ledger, null, 2) + '\n', {
          flag: 'wx',
          mode: 0o600,
          flush: true,
        });
        await rename(tempFile, targetFile);
        await syncDirectory(projectDir);
      } finally {
        await unlink(tempFile).catch((error: unknown) => {
          if (!isEnoent(error)) throw error;
        });
      }
      return value;
    });
    ledgerLocks.set(file, next);
    try {
      return await next;
    } finally {
      if (ledgerLocks.get(file) === next) ledgerLocks.delete(file);
    }
  }
}

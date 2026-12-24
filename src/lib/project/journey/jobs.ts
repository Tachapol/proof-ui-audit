import { randomUUID } from 'node:crypto';
import {
  lstat,
  mkdir,
  open,
  readFile,
  realpath,
  rename,
  unlink,
  writeFile,
} from 'node:fs/promises';
import path from 'node:path';
import { z } from 'zod';
import { ProjectIdSchema, RevisionIdSchema } from '../ids';
import { ProjectApiError } from '../backend/contracts';
import type { ProjectStore } from '../backend/store';
import {
  FrozenFixtureError,
  loadFrozenFixtures,
  manifest as defaultManifest,
  sha256,
} from '../intent/fixtures';
import { FrozenRevisionPageError, frozenRevisionSlots } from '../intent/store';
import {
  CHECKOUT_JOURNEY_ID,
  JourneyRunIdSchema,
  JourneyViewportSchema,
  journeyViewportKey,
  prescribedJourneyViewports,
  type CreateJourneyRunRequest,
  type JourneyRunLifecycleStatus,
  type JourneyRunReceipt,
} from './contract';
import { getApprovedJourneyDefinition } from './definitions';
import { runScriptedJourney, type RunScriptedJourneyOptions } from './runner';
import type { JourneyRunStore } from './store';

type SourceManifest = Pick<typeof defaultManifest, 'bundleSha256' | 'pages'>;

const JourneyRequestRecordSchema = z
  .object({
    runId: JourneyRunIdSchema,
    projectId: ProjectIdSchema,
    revisionId: RevisionIdSchema,
    journeyId: z.string().min(1),
    idempotencyKey: z.string().min(8).max(128),
    requestScopeHash: z.string().regex(/^[a-f0-9]{64}$/),
    viewports: z.array(JourneyViewportSchema).min(1).max(2),
    maxIntentionalClicks: z.number().int().positive(),
    captureScreenshots: z.boolean(),
    renderMode: z.literal('frozen_original_http'),
    status: z.enum([
      'queued',
      'running',
      'completed',
      'completed_failed',
      'partial',
      'not_evaluated',
      'interrupted',
    ]),
    createdAt: z.string().datetime(),
    updatedAt: z.string().datetime(),
    completedAt: z.string().datetime().nullable(),
    error: z.object({ code: z.string().min(1), message: z.string().min(1) }).nullable(),
  })
  .strict();

export type JourneyRequestRecord = z.infer<typeof JourneyRequestRecordSchema>;

const LedgerSchema = z
  .object({
    projectId: ProjectIdSchema,
    requests: z.array(JourneyRequestRecordSchema),
  })
  .strict();

type Ledger = z.infer<typeof LedgerSchema>;

export type JourneyRunnerFn = (
  options: RunScriptedJourneyOptions,
  projects: ProjectStore,
  store: JourneyRunStore,
) => Promise<{ receipt: JourneyRunReceipt }>;

type ActiveJourneyEntry = {
  projectId: string;
  revisionId: string;
  runId: string;
  controller: AbortController;
};

const managerGlobals = globalThis as typeof globalThis & {
  proofuiJourneyAdmission?: Promise<void>;
  proofuiJourneyLedgerLocks?: Map<string, Promise<unknown>>;
  proofuiJourneyActiveRuns?: Map<string, ActiveJourneyEntry>;
};
const ledgerLocks = (managerGlobals.proofuiJourneyLedgerLocks ??= new Map());
const activeRuns = (managerGlobals.proofuiJourneyActiveRuns ??= new Map());

function isEnoent(error: unknown) {
  return (error as NodeJS.ErrnoException)?.code === 'ENOENT';
}

function canonicalScopeHash(projectId: string, request: CreateJourneyRunRequest) {
  return sha256(
    JSON.stringify({
      projectId,
      revisionId: request.revisionId,
      journeyId: request.journeyId,
      viewports: [...request.viewports].map(journeyViewportKey).sort(),
      maxIntentionalClicks: request.maxIntentionalClicks,
      captureScreenshots: request.captureScreenshots,
      renderMode: 'frozen_original_http',
    }),
  );
}

function journeyRunLocation(projectId: string, revisionId: string, runId: string) {
  return `/api/projects/${encodeURIComponent(projectId)}/journeys/runs/${encodeURIComponent(runId)}?revisionId=${encodeURIComponent(revisionId)}`;
}

async function syncDirectory(directory: string) {
  const handle = await open(directory, 'r');
  try {
    await handle.sync();
  } finally {
    await handle.close();
  }
}

export function deriveReceiptLifecycleStatus(receipt: JourneyRunReceipt): JourneyRunLifecycleStatus {
  const statuses = receipt.viewportRuns.map((v) => v.overallStatus);
  if (statuses.every((s) => s === 'passed')) return 'completed';
  if (statuses.every((s) => s === 'not_evaluated')) return 'not_evaluated';
  if (statuses.every((s) => s === 'failed')) return 'completed_failed';
  return 'partial';
}

export class JourneyJobManager {
  readonly directory: string;
  private readonly pending = new Map<string, Promise<void>>();

  constructor(
    private readonly projects: ProjectStore,
    private readonly journeyStore: JourneyRunStore,
    private readonly runner: JourneyRunnerFn = runScriptedJourney,
    private readonly fixtureLoader: () => ReturnType<typeof loadFrozenFixtures> = () =>
      loadFrozenFixtures(),
    private readonly trustedManifest: SourceManifest = defaultManifest,
  ) {
    this.directory = journeyStore.directory;
  }

  activeRunIds(): Set<string> {
    return new Set(activeRuns.keys());
  }

  async waitForIdle() {
    while (this.pending.size > 0) {
      await Promise.allSettled([...this.pending.values()]);
    }
  }

  cancelRun(runId: string): boolean {
    const entry = activeRuns.get(runId);
    if (!entry) return false;
    entry.controller.abort();
    return true;
  }

  async enqueueRun(
    projectId: string,
    request: CreateJourneyRunRequest,
  ): Promise<{ created: boolean; record: JourneyRequestRecord; location: string }> {
    const previous = managerGlobals.proofuiJourneyAdmission ?? Promise.resolve();
    const admission = previous.then(() => this.admitRun(projectId, request));
    managerGlobals.proofuiJourneyAdmission = admission.then(
      () => undefined,
      () => undefined,
    );
    return admission;
  }

  private async admitRun(
    projectId: string,
    request: CreateJourneyRunRequest,
  ): Promise<{ created: boolean; record: JourneyRequestRecord; location: string }> {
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

    // Check idempotency ledger before active run conflict guard.
    const existingLedger = await this.readLedger(validProjectId);
    const existingByKey = existingLedger.requests.find(
      (r) => r.idempotencyKey === request.idempotencyKey,
    );
    if (existingByKey) {
      if (existingByKey.requestScopeHash !== requestScopeHash) {
        throw new ProjectApiError(
          'conflict',
          'Idempotency key was already used with a different journey scope.',
        );
      }
      const effective = this.resolveLifecycle(existingByKey);
      return {
        created: false,
        record: effective,
        location: journeyRunLocation(validProjectId, effective.revisionId, effective.runId),
      };
    }

    // Bounded concurrency: max 1 active journey run process-wide.
    const activeIterator = activeRuns.values().next();
    if (!activeIterator.done) {
      const active = activeIterator.value;
      const activeLocation = journeyRunLocation(active.projectId, active.revisionId, active.runId);
      throw new ProjectApiError(
        'active_journey_conflict',
        'Another journey execution run is already active.',
        undefined,
        { activeRunId: active.runId, revisionId: active.revisionId },
        activeLocation,
      );
    }

    const definition = getApprovedJourneyDefinition(request.journeyId);
    if (!definition || request.journeyId !== CHECKOUT_JOURNEY_ID) {
      throw new ProjectApiError('invalid_request', `Unsupported journeyId: ${request.journeyId}.`);
    }

    // Require unique prescribed viewports.
    const allowedKeys = new Set(prescribedJourneyViewports.map(journeyViewportKey));
    const seenKeys = new Set<string>();
    for (const vp of request.viewports) {
      const key = journeyViewportKey(vp);
      if (!allowedKeys.has(key)) {
        throw new ProjectApiError(
          'invalid_request',
          `Unsupported viewport ${key}. Only 1280x800@1 and 320x640@1 are supported.`,
        );
      }
      if (seenKeys.has(key)) {
        throw new ProjectApiError('invalid_request', `Duplicate viewport ${key}.`);
      }
      seenKeys.add(key);
    }

    // Frozen fixture integrity gate MUST pass before scheduling execution.
    try {
      await this.fixtureLoader();
    } catch (error) {
      if (error instanceof FrozenFixtureError) {
        throw new ProjectApiError(error.code, error.message);
      }
      throw new ProjectApiError('frozen_fixture_unavailable', 'Frozen fixture inputs are unavailable.');
    }

    // Verify locked revision carries original frozen pages matching trusted manifest.
    try {
      frozenRevisionSlots(
        snapshot,
        { projectId: validProjectId, revisionId: request.revisionId },
        this.trustedManifest,
      );
    } catch (error) {
      if (!(error instanceof FrozenRevisionPageError)) throw error;
      throw new ProjectApiError(
        'frozen_revision_prerequisite',
        `Journey execution requires a locked revision with the verified benchmark pages. Check ${error.filename}.`,
        undefined,
        { filename: error.filename, reason: error.reason },
      );
    }

    const runId = `jrun_${randomUUID()}`;
    const now = new Date().toISOString();
    const record: JourneyRequestRecord = {
      runId,
      projectId: validProjectId,
      revisionId: request.revisionId,
      journeyId: request.journeyId,
      idempotencyKey: request.idempotencyKey,
      requestScopeHash,
      viewports: [...request.viewports],
      maxIntentionalClicks: request.maxIntentionalClicks,
      captureScreenshots: request.captureScreenshots,
      renderMode: 'frozen_original_http',
      status: 'queued',
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      error: null,
    };

    const controller = new AbortController();
    activeRuns.set(runId, {
      projectId: validProjectId,
      revisionId: request.revisionId,
      runId,
      controller,
    });

    try {
      await this.updateLedger(validProjectId, (ledger) => {
        ledger.requests.push(record);
      });
    } catch (error) {
      activeRuns.delete(runId);
      throw error;
    }

    const task = this.executeRun(record, controller.signal).finally(() => {
      activeRuns.delete(runId);
      this.pending.delete(runId);
    });
    this.pending.set(runId, task);

    return {
      created: true,
      record,
      location: journeyRunLocation(validProjectId, record.revisionId, record.runId),
    };
  }

  async getRequestRecord(
    scope: { projectId: string; revisionId: string },
    runId: string,
  ): Promise<JourneyRequestRecord | null> {
    const ledger = await this.readLedger(scope.projectId);
    const found = ledger.requests.find(
      (r) => r.runId === runId && r.revisionId === scope.revisionId,
    );
    return found ? this.resolveLifecycle(found) : null;
  }

  async listRequestRecords(scope: {
    projectId: string;
    revisionId: string;
  }): Promise<JourneyRequestRecord[]> {
    const ledger = await this.readLedger(scope.projectId);
    return ledger.requests
      .filter((r) => r.revisionId === scope.revisionId)
      .map((r) => this.resolveLifecycle(r));
  }

  private resolveLifecycle(record: JourneyRequestRecord): JourneyRequestRecord {
    if (
      (record.status === 'queued' || record.status === 'running') &&
      !activeRuns.has(record.runId)
    ) {
      return {
        ...record,
        status: 'interrupted',
        error: record.error ?? {
          code: 'execution_interrupted',
          message: 'Journey run was interrupted before receipt publication.',
        },
      };
    }
    return record;
  }

  private async executeRun(record: JourneyRequestRecord, abortSignal: AbortSignal) {
    const markRunningAt = new Date().toISOString();
    await this.updateLedger(record.projectId, (ledger) => {
      const target = ledger.requests.find((r) => r.runId === record.runId);
      if (target) {
        target.status = 'running';
        target.updatedAt = markRunningAt;
      }
    }).catch(() => undefined);

    const definition = getApprovedJourneyDefinition(record.journeyId);
    try {
      const result = await this.runner(
        {
          scope: { projectId: record.projectId, revisionId: record.revisionId },
          runId: record.runId,
          viewports: record.viewports,
          maxIntentionalClicks: record.maxIntentionalClicks,
          captureScreenshots: record.captureScreenshots,
          definition,
          fixtureLoader: this.fixtureLoader,
          trustedManifest: this.trustedManifest,
          abortSignal,
        },
        this.projects,
        this.journeyStore,
      );
      const status = deriveReceiptLifecycleStatus(result.receipt);
      const doneAt = new Date().toISOString();
      await this.updateLedger(record.projectId, (ledger) => {
        const target = ledger.requests.find((r) => r.runId === record.runId);
        if (target) {
          target.status = status;
          target.updatedAt = doneAt;
          target.completedAt = doneAt;
          target.error = null;
        }
      });
    } catch (error) {
      const failAt = new Date().toISOString();
      const code =
        error instanceof FrozenFixtureError
          ? error.code
          : abortSignal.aborted
            ? 'execution_interrupted'
            : 'execution_failed';
      const message =
        error instanceof FrozenFixtureError
          ? error.message
          : abortSignal.aborted
            ? 'Journey execution was interrupted.'
            : 'Journey execution failed before receipt publication.';
      await this.updateLedger(record.projectId, (ledger) => {
        const target = ledger.requests.find((r) => r.runId === record.runId);
        if (target) {
          target.status = abortSignal.aborted ? 'interrupted' : 'not_evaluated';
          target.updatedAt = failAt;
          target.completedAt = failAt;
          target.error = { code, message };
        }
      }).catch(() => undefined);
    }
  }

  private ledgerFile(projectId: string) {
    return path.join(this.directory, ProjectIdSchema.parse(projectId), 'journey-requests.json');
  }

  private async readLedger(projectId: string): Promise<Ledger> {
    const file = this.ledgerFile(projectId);
    try {
      const stat = await lstat(file);
      if (!stat.isFile()) return { projectId, requests: [] };
      const parsed = LedgerSchema.parse(JSON.parse(await readFile(file, 'utf8')));
      if (parsed.projectId !== projectId) {
        throw new ProjectApiError(
          'journey_identity_mismatch',
          'Journey request ledger ownership mismatch.',
        );
      }
      return parsed;
    } catch (error) {
      if (isEnoent(error)) return { projectId, requests: [] };
      if (error instanceof ProjectApiError) throw error;
      throw new ProjectApiError(
        'artifact_integrity_mismatch',
        'Journey request ledger could not be read.',
      );
    }
  }

  private async updateLedger<T>(projectId: string, change: (ledger: Ledger) => T): Promise<T> {
    const file = this.ledgerFile(projectId);
    const previous = ledgerLocks.get(file) ?? Promise.resolve();
    const next = previous
      .catch(() => undefined)
      .then(async () => {
        const ledger = await this.readLedger(projectId);
        const value = change(ledger);
        await mkdir(this.directory, { recursive: true, mode: 0o700 });
        const root = await realpath(this.directory);
        const projectDir = path.join(root, projectId);
        await mkdir(projectDir, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'EEXIST') throw error;
        });
        const targetFile = path.join(projectDir, 'journey-requests.json');
        const tempFile = path.join(projectDir, `.journey-requests.${randomUUID()}.tmp`);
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

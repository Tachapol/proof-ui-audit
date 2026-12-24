import { RevisionIdSchema } from '../ids';
import { ProjectApiError } from '../backend/contracts';
import { json, parse, parseBody } from '../backend/http';
import { ProjectStore } from '../backend/store';
import {
  ApiJourneyRunResponseSchema,
  CreateJourneyRunRequestSchema,
  DEFERRED_JOURNEY_METRICS,
  JOURNEY_CONTRACT_VERSION,
  JOURNEY_RUNNER_VERSION,
  JourneyArtifactIdSchema,
  JourneyRunIdSchema,
  journeyViewportKey,
  type ApiJourneyRunResponse,
} from './contract';
import {
  APPROVED_JOURNEY_DEFINITIONS,
  resolveJourneyManifestForRevision,
} from './definitions';
import {
  deriveReceiptLifecycleStatus,
  JourneyJobManager,
  type JourneyRequestRecord,
} from './jobs';
import { JourneyRunStore, JourneyStoreError, type InspectedJourneyRun } from './store';

export interface JourneyApiDependencies {
  projects: ProjectStore;
  journeyStore: JourneyRunStore;
  journeyManager: JourneyJobManager;
}

function defaultDeps(): JourneyApiDependencies {
  const projects = new ProjectStore();
  const journeyStore = new JourneyRunStore(projects);
  const journeyManager = new JourneyJobManager(projects, journeyStore);
  return { projects, journeyStore, journeyManager };
}

function notFound(): never {
  throw new ProjectApiError('not_found', 'Journey resource does not exist.');
}

function mapJourneyError(error: unknown): never {
  if (error instanceof ProjectApiError) throw error;
  if (error instanceof JourneyStoreError) {
    throw new ProjectApiError(
      error.code,
      error.message,
      undefined,
      error.artifactReasonCode ? { reasonCode: error.artifactReasonCode } : undefined,
    );
  }
  throw error;
}

function artifactUrl(projectId: string, revisionId: string, runId: string, artifactId: string) {
  return `/api/projects/${encodeURIComponent(projectId)}/journeys/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(artifactId)}?revisionId=${encodeURIComponent(revisionId)}`;
}

function formatPublishedRun(
  inspected: InspectedJourneyRun,
  record: JourneyRequestRecord | null,
): ApiJourneyRunResponse {
  const { receipt, integrityFailures } = inspected;
  const failedArtifactIds = new Set(integrityFailures.map((f) => f.artifactId));
  let status = deriveReceiptLifecycleStatus(receipt);
  if (integrityFailures.length > 0 && status === 'completed') {
    status = 'partial';
  }

  return ApiJourneyRunResponseSchema.parse({
    contractVersion: receipt.contractVersion,
    runnerVersion: receipt.runnerVersion,
    projectId: receipt.projectId,
    revisionId: receipt.revisionId,
    runId: receipt.runId,
    journeyId: receipt.journeyId,
    manifestVersion: receipt.manifestVersion,
    status,
    bundleSha256: receipt.bundleSha256,
    renderMode: receipt.renderMode,
    configuredClickBudget: receipt.configuredClickBudget,
    captureScreenshots: receipt.captureScreenshots,
    isWcagResult: false,
    constraintsOptimization: false,
    isScriptedAutomationTiming: true,
    claimsGlobalOptimalPath: false,
    deferredMetrics: receipt.deferredMetrics,
    viewports: receipt.viewports,
    viewportRuns: receipt.viewportRuns.map((vpRun) => ({
      ...vpRun,
      viewportKey: journeyViewportKey(vpRun.viewport),
      artifacts: vpRun.artifacts
        .filter((a) => !failedArtifactIds.has(a.artifactId))
        .map((a) => ({
          ...a,
          artifactUrl: artifactUrl(receipt.projectId, receipt.revisionId, receipt.runId, a.artifactId),
        })),
    })),
    integrityFailures,
    timings: receipt.timings,
    error: record?.error ?? null,
    createdAt: record?.createdAt ?? receipt.createdAt,
    updatedAt: record?.updatedAt ?? receipt.completedAt,
    completedAt: record?.completedAt ?? receipt.completedAt,
  });
}

function formatPendingRun(record: JourneyRequestRecord): ApiJourneyRunResponse {
  return ApiJourneyRunResponseSchema.parse({
    contractVersion: JOURNEY_CONTRACT_VERSION,
    runnerVersion: JOURNEY_RUNNER_VERSION,
    projectId: record.projectId,
    revisionId: record.revisionId,
    runId: record.runId,
    journeyId: record.journeyId,
    manifestVersion: null,
    status: record.status,
    bundleSha256: null,
    renderMode: record.renderMode,
    configuredClickBudget: record.maxIntentionalClicks,
    captureScreenshots: record.captureScreenshots,
    isWcagResult: false,
    constraintsOptimization: false,
    isScriptedAutomationTiming: true,
    claimsGlobalOptimalPath: false,
    deferredMetrics: [...DEFERRED_JOURNEY_METRICS],
    viewports: record.viewports,
    viewportRuns: [],
    integrityFailures: [],
    timings: null,
    error: record.error,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    completedAt: record.completedAt,
  });
}

export async function handleJourneyGet(
  request: Request,
  projectId: string,
  journeyParts: string[],
  deps: JourneyApiDependencies = defaultDeps(),
): Promise<Response> {
  const url = new URL(request.url);
  const [section, runParam, subResource, artifactParam, ...extra] = journeyParts;
  if (extra.length > 0) return notFound();

  try {
    // 1. GET /journeys/manifests?revisionId=...
    if (section === 'manifests' && !runParam) {
      const revisionId = parse(RevisionIdSchema, url.searchParams.get('revisionId'));
      const snapshot = await deps.projects.read(projectId);
      if (snapshot.project.revision.revisionId !== revisionId) {
        throw new ProjectApiError(
          'conflict',
          'Requested revisionId does not match the current project revision.',
        );
      }
      const manifests = Object.values(APPROVED_JOURNEY_DEFINITIONS).map((definition) => {
        try {
          return resolveJourneyManifestForRevision(snapshot, definition);
        } catch {
          return null;
        }
      }).filter((item) => item !== null);
      return json({
        contractVersion: JOURNEY_CONTRACT_VERSION,
        projectId,
        revisionId,
        manifests,
      });
    }

    // 2. GET /journeys/runs?revisionId=...
    if (section === 'runs' && !runParam) {
      const revisionId = parse(RevisionIdSchema, url.searchParams.get('revisionId'));
      await deps.projects.read(projectId);
      const scope = { projectId, revisionId };
      const [publishedIds, records] = await Promise.all([
        deps.journeyStore.listRunIds(scope),
        deps.journeyManager.listRequestRecords(scope),
      ]);
      const recordById = new Map(records.map((r) => [r.runId, r]));
      const publishedSet = new Set(publishedIds);
      const allIds = [...new Set([...publishedIds, ...records.map((r) => r.runId)])].sort();
      const runs: ApiJourneyRunResponse[] = [];
      for (const runId of allIds) {
        if (publishedSet.has(runId)) {
          const inspected = await deps.journeyStore.inspect(scope, runId);
          runs.push(formatPublishedRun(inspected, recordById.get(runId) ?? null));
        } else {
          runs.push(formatPendingRun(recordById.get(runId)!));
        }
      }
      return json({
        contractVersion: JOURNEY_CONTRACT_VERSION,
        projectId,
        revisionId,
        state: runs.length === 0 ? 'empty' : 'available',
        runs,
      });
    }

    // 3. GET /journeys/runs/{runId}?revisionId=...
    if (section === 'runs' && runParam && !subResource) {
      const runId = parse(JourneyRunIdSchema, runParam);
      const revisionId = parse(RevisionIdSchema, url.searchParams.get('revisionId'));
      await deps.projects.read(projectId);
      const scope = { projectId, revisionId };
      const record = await deps.journeyManager.getRequestRecord(scope, runId);
      try {
        const inspected = await deps.journeyStore.inspect(scope, runId);
        return json(formatPublishedRun(inspected, record));
      } catch (error) {
        if (error instanceof JourneyStoreError && error.code === 'not_found' && record) {
          return json(formatPendingRun(record));
        }
        throw error;
      }
    }

    // 4. GET /journeys/runs/{runId}/artifacts/{artifactId}?revisionId=...
    if (section === 'runs' && runParam && subResource === 'artifacts' && artifactParam) {
      const runId = parse(JourneyRunIdSchema, runParam);
      const artifactId = parse(JourneyArtifactIdSchema, artifactParam);
      const revisionId = parse(RevisionIdSchema, url.searchParams.get('revisionId'));
      const artifact = await deps.journeyStore.readArtifact(
        { projectId, revisionId },
        runId,
        artifactId,
      );
      return new Response(new Uint8Array(artifact.bytes), {
        status: 200,
        headers: {
          'Content-Type': artifact.mimeType,
          'Content-Length': String(artifact.byteLength),
          'Cache-Control': 'no-store',
          'X-Content-Type-Options': 'nosniff',
          ETag: `"${artifact.sha256}"`,
        },
      });
    }

    return notFound();
  } catch (error) {
    return mapJourneyError(error);
  }
}

export async function handleJourneyPost(
  request: Request,
  projectId: string,
  journeyParts: string[],
  deps: JourneyApiDependencies = defaultDeps(),
): Promise<Response> {
  const [section, ...rest] = journeyParts;
  if (rest.length > 0) return notFound();

  try {
    // 1. POST /journeys/runs
    if (section === 'runs') {
      const input = await parseBody(request, CreateJourneyRunRequestSchema, 16 * 1024);
      const { created, record, location } = await deps.journeyManager.enqueueRun(projectId, input);
      return json(
        {
          contractVersion: JOURNEY_CONTRACT_VERSION,
          projectId: record.projectId,
          revisionId: record.revisionId,
          runId: record.runId,
          journeyId: record.journeyId,
          status: record.status,
          configuredClickBudget: record.maxIntentionalClicks,
          viewports: record.viewports,
          renderMode: record.renderMode,
          location,
          created,
          error: record.error,
        },
        created ? 202 : 200,
        location,
      );
    }

    return notFound();
  } catch (error) {
    return mapJourneyError(error);
  }
}

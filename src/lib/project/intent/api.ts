import { timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { RevisionIdSchema } from '../ids';
import { ProjectApiError } from '../backend/contracts';
import { json, parse, parseBody } from '../backend/http';
import { ProjectStore } from '../backend/store';
import { IntentCaptureManager, type CaptureRequestRecord } from './capture-jobs';
import { contractVersion, SetIdSchema, stateId } from './contract';
import { evaluateCaptureSet, toApiObservation } from './evaluate';
import {
  CreateCaptureSetRequestSchema,
  PolicyDecisionRequestSchema,
  type ApiCaptureSetResponse,
  type CaptureSetLifecycleStatus,
} from './policy-contract';
import { IntentPolicyError, IntentPolicyStore } from './policy-store';
import { IntentCaptureStore, IntentStoreError, type InspectedCaptureSet } from './store';
import { WORKFLOW_MAPPING_VERSION } from './workflow-action';

const CaptureIdParamSchema = z.string().regex(/^cap_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
const ArtifactIdParamSchema = z.string().regex(/^art_[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);

export type IntentApiDependencies = {
  projects: ProjectStore;
  captureStore: IntentCaptureStore;
  policyStore: IntentPolicyStore;
  captureManager: IntentCaptureManager;
};

function defaultDeps(): IntentApiDependencies {
  const projects = new ProjectStore();
  const captureStore = new IntentCaptureStore(projects);
  const policyStore = new IntentPolicyStore(projects, captureStore.directory);
  const captureManager = new IntentCaptureManager(projects, captureStore);
  return { projects, captureStore, policyStore, captureManager };
}

function notFound(): never {
  throw new ProjectApiError('not_found', 'Intent resource does not exist.');
}

function mapStoreError(error: unknown): never {
  if (error instanceof ProjectApiError) throw error;
  if (error instanceof IntentStoreError) {
    throw new ProjectApiError(
      error.code,
      error.message,
      undefined,
      error.artifactReasonCode ? { reasonCode: error.artifactReasonCode } : undefined,
    );
  }
  if (error instanceof IntentPolicyError) {
    throw new ProjectApiError(error.code, error.message, undefined, error.details);
  }
  throw error;
}

function requirePositiveIntParam(raw: string | null, name: string): number {
  if (!raw || !/^[1-9]\d*$/.test(raw)) {
    throw new ProjectApiError('invalid_request', `${name} must be a positive integer.`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new ProjectApiError('invalid_request', `${name} must be a valid positive integer.`);
  }
  return value;
}

function resolveActor(request: Request): { actorId: string; authMode: 'local_workspace' | 'token_authenticated' } {
  const configuredToken = process.env.PROOFUI_INTENT_AUTH_TOKEN;
  const reviewerId = process.env.PROOFUI_INTENT_REVIEWER_ID?.trim() || 'local-designer';
  if (configuredToken && configuredToken.length > 0) {
    const header = request.headers.get('authorization') ?? '';
    const prefix = 'Bearer ';
    if (!header.startsWith(prefix)) {
      throw new ProjectApiError('unauthorized', 'Bearer authorization token is required for policy decisions.');
    }
    const provided = Buffer.from(header.slice(prefix.length), 'utf8');
    const expected = Buffer.from(configuredToken, 'utf8');
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
      throw new ProjectApiError('unauthorized', 'Invalid authorization token.');
    }
    return { actorId: reviewerId, authMode: 'token_authenticated' };
  }
  return { actorId: reviewerId, authMode: 'local_workspace' };
}

function formatPublishedResponse(
  inspected: InspectedCaptureSet,
  record: CaptureRequestRecord | null,
): ApiCaptureSetResponse {
  const { set, observations, integrityFailures } = inspected;
  const apiObservations = observations.map((obs) =>
    toApiObservation(obs, {
      projectId: set.projectId,
      revisionId: set.revisionId,
      captureSetId: set.captureSetId,
    }),
  );
  const verified = apiObservations.filter((o) => o.evaluationStatus === 'verified').length;
  const needsReview = apiObservations.filter((o) => o.evaluationStatus === 'needs_review').length;
  const notEvaluated = apiObservations.filter((o) => o.evaluationStatus === 'not_evaluated').length;

  let status: CaptureSetLifecycleStatus;
  if (integrityFailures.length > 0) {
    status = verified > 0 ? 'partial' : 'failed';
  } else if (verified === set.slots.length && set.slots.length > 0) {
    status = 'completed';
  } else if (verified === 0 && needsReview === 0) {
    status = 'failed';
  } else {
    status = 'partial';
  }

  return {
    contractVersion,
    projectId: set.projectId,
    revisionId: set.revisionId,
    captureSetId: set.captureSetId,
    status,
    bundleSha256: set.bundleSha256,
    stateId: set.stateId,
    renderMode: set.renderMode,
    screenshotLimitBytes: set.screenshotLimitBytes,
    producerVersions: [...new Set(set.observations.map((o) => o.provenance.producerVersion))].sort(),
    workflowMappingVersion: WORKFLOW_MAPPING_VERSION,
    isWcagResult: false,
    constraintsOptimization: false,
    summary: {
      planned: set.slots.length,
      attempted: set.timings.attemptedSlots,
      verified,
      needsReview,
      notEvaluated,
      integrityFailures: integrityFailures.length,
    },
    observations: apiObservations,
    integrityFailures,
    timings: set.timings,
    error: record?.error ?? null,
    createdAt: record?.createdAt ?? null,
    updatedAt: record?.updatedAt ?? null,
    completedAt: record?.completedAt ?? null,
  };
}

function formatPendingResponse(record: CaptureRequestRecord): ApiCaptureSetResponse {
  return {
    contractVersion,
    projectId: record.projectId,
    revisionId: record.revisionId,
    captureSetId: record.captureSetId,
    status: record.status,
    bundleSha256: null,
    stateId: record.stateId,
    renderMode: record.renderMode,
    screenshotLimitBytes: null,
    producerVersions: [],
    workflowMappingVersion: WORKFLOW_MAPPING_VERSION,
    isWcagResult: false,
    constraintsOptimization: false,
    summary: {
      planned: record.pageIds.length * record.viewports.length,
      attempted: 0,
      verified: 0,
      needsReview: 0,
      notEvaluated: 0,
      integrityFailures: 0,
    },
    observations: [],
    integrityFailures: [],
    timings: null,
    error: record.error,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    completedAt: record.completedAt,
  };
}

export async function handleIntentGet(
  request: Request,
  projectId: string,
  intentParts: string[],
  deps: IntentApiDependencies = defaultDeps(),
): Promise<Response> {
  const url = new URL(request.url);
  const [section, itemParam, ...rest] = intentParts;
  if (rest.length > 0) return notFound();

  try {
    // 1. GET /intent/capture-sets?revisionId=...
    if (section === 'capture-sets' && !itemParam) {
      const revisionId = parse(RevisionIdSchema, url.searchParams.get('revisionId'));
      await deps.projects.read(projectId);
      const scope = { projectId, revisionId };
      const [publishedIds, records] = await Promise.all([
        deps.captureStore.listCaptureSetIds(scope),
        deps.captureManager.listRequestRecords(scope),
      ]);
      const recordById = new Map(records.map((r) => [r.captureSetId, r]));
      const allIds = [...new Set([...publishedIds, ...records.map((r) => r.captureSetId)])].sort();
      const items: ApiCaptureSetResponse[] = [];
      for (const setId of allIds) {
        if (publishedIds.includes(setId)) {
          const inspected = await deps.captureStore.inspect(scope, setId);
          items.push(formatPublishedResponse(inspected, recordById.get(setId) ?? null));
        } else {
          items.push(formatPendingResponse(recordById.get(setId)!));
        }
      }
      return json({
        contractVersion,
        workflowMappingVersion: WORKFLOW_MAPPING_VERSION,
        projectId,
        revisionId,
        state: items.length === 0 ? 'empty' : 'available',
        captureSets: items,
      });
    }

    // 2. GET /intent/capture-sets/{captureSetId}?revisionId=...
    if (section === 'capture-sets' && itemParam) {
      const captureSetId = parse(SetIdSchema, itemParam);
      const revisionId = parse(RevisionIdSchema, url.searchParams.get('revisionId'));
      await deps.projects.read(projectId);
      const scope = { projectId, revisionId };
      const record = await deps.captureManager.getRequestRecord(scope, captureSetId);
      try {
        const inspected = await deps.captureStore.inspect(scope, captureSetId);
        return json(formatPublishedResponse(inspected, record));
      } catch (error) {
        if (error instanceof IntentStoreError && error.code === 'not_found' && record) {
          return json(formatPendingResponse(record));
        }
        throw error;
      }
    }

    // 3. GET /intent/artifacts/{artifactId}?revisionId=...&captureSetId=...&captureId=...
    if (section === 'artifacts' && itemParam) {
      const artifactId = parse(ArtifactIdParamSchema, itemParam);
      const revisionId = parse(RevisionIdSchema, url.searchParams.get('revisionId'));
      const captureSetId = parse(SetIdSchema, url.searchParams.get('captureSetId'));
      const captureId = parse(CaptureIdParamSchema, url.searchParams.get('captureId'));
      const artifact = await deps.captureStore.readArtifact(
        { projectId, revisionId },
        captureSetId,
        captureId,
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

    // 4. GET /intent/evaluations?revisionId=...&captureSetId=...[&policyVersion=...]
    if (section === 'evaluations' && !itemParam) {
      const revisionId = parse(RevisionIdSchema, url.searchParams.get('revisionId'));
      const captureSetId = parse(SetIdSchema, url.searchParams.get('captureSetId'));
      const rawPolicyVersion = url.searchParams.get('policyVersion');
      const policyVersion =
        rawPolicyVersion === null ? null : requirePositiveIntParam(rawPolicyVersion, 'policyVersion');

      const scope = { projectId, revisionId };
      let inspected: InspectedCaptureSet;
      try {
        inspected = await deps.captureStore.inspect(scope, captureSetId);
      } catch (error) {
        if (error instanceof IntentStoreError && error.code === 'not_found') {
          const record = await deps.captureManager.getRequestRecord(scope, captureSetId);
          if (record) {
            throw new ProjectApiError(
              'conflict',
              `Capture set is not yet published (status: ${record.status}).`,
              undefined,
              { status: record.status },
            );
          }
        }
        throw error;
      }

      const policy =
        policyVersion === null ? null : await deps.policyStore.readVersion(projectId, policyVersion);
      return json(evaluateCaptureSet(inspected, policy));
    }

    // 5. GET /intent/policy-decisions
    if (section === 'policy-decisions' && !itemParam) {
      const versions = await deps.policyStore.listVersions(projectId);
      return json({
        contractVersion,
        projectId,
        latestVersion: versions.length > 0 ? versions[versions.length - 1].policyVersion : 0,
        constraintsOptimization: false,
        versions,
      });
    }

    // 6. GET /intent/policy-decisions/{policyVersion}
    if (section === 'policy-decisions' && itemParam) {
      const version = requirePositiveIntParam(itemParam, 'policyVersion');
      const policy = await deps.policyStore.readVersion(projectId, version);
      return json(policy);
    }

    return notFound();
  } catch (error) {
    return mapStoreError(error);
  }
}

export async function handleIntentPost(
  request: Request,
  projectId: string,
  intentParts: string[],
  deps: IntentApiDependencies = defaultDeps(),
): Promise<Response> {
  const [section, ...rest] = intentParts;
  if (rest.length > 0) return notFound();

  try {
    // 1. POST /intent/capture-sets
    if (section === 'capture-sets') {
      const input = await parseBody(request, CreateCaptureSetRequestSchema, 16 * 1024);
      const { created, record, location } = await deps.captureManager.enqueueCaptureSet(projectId, input);
      return json(
        {
          contractVersion,
          projectId: record.projectId,
          revisionId: record.revisionId,
          captureSetId: record.captureSetId,
          status: record.status,
          stateId: stateId,
          renderMode: record.renderMode,
          location,
          created,
          error: record.error,
        },
        created ? 202 : 200,
        location,
      );
    }

    // 2. POST /intent/policy-decisions
    if (section === 'policy-decisions') {
      if (process.env.PROOFUI_INTENT_POLICY_WRITES_ENABLED !== '1') {
        throw new ProjectApiError(
          'policy_writes_disabled',
          'M4 policy writes are disabled. Use the read-only intent endpoints until the server operator authorizes M4 policy writes.',
        );
      }
      const actor = resolveActor(request);
      const input = await parseBody(request, PolicyDecisionRequestSchema, 64 * 1024);
      const decision = await deps.policyStore.recordDecision(projectId, input, actor, deps.captureStore);
      const location = `/api/projects/${encodeURIComponent(projectId)}/intent/policy-decisions/${decision.policyVersion}`;
      return json(decision, 201, location);
    }

    return notFound();
  } catch (error) {
    return mapStoreError(error);
  }
}

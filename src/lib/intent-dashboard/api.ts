import type {
  ApiCaptureSetResponse,
  ApiObservation,
  CaptureSetListResponse,
  IntentEvaluationResponse,
  IntentProjectSummary,
} from './types';

export class IntentDashboardError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
  ) {
    super(message);
  }
}

export interface ArtifactHrefScope {
  projectId: string;
  revisionId: string;
  captureSetId: string;
  captureId: string;
  artifactId: string;
}

export interface ObservationScope {
  projectId: string;
  revisionId: string;
  captureSetId: string;
}

export function isSafeArtifactHref(href: string, expectedScope?: ArtifactHrefScope): boolean {
  if (typeof href !== 'string' || !href.startsWith('/api/projects/')) return false;
  if (href.startsWith('//')) return false;
  if (/[\\\r\n]/.test(href)) return false;

  let url: URL;
  try {
    url = new URL(href, 'http://proofui.local');
  } catch {
    return false;
  }
  if (url.origin !== 'http://proofui.local') return false;

  const segments = url.pathname.split('/');
  if (segments.length !== 7) return false;
  if (
    segments[0] !== '' ||
    segments[1] !== 'api' ||
    segments[2] !== 'projects' ||
    segments[4] !== 'intent' ||
    segments[5] !== 'artifacts'
  ) {
    return false;
  }

  const rawProjectId = segments[3];
  const rawArtifactId = segments[6];
  if (!rawProjectId || !rawArtifactId) return false;

  let projectId: string;
  let artifactId: string;
  try {
    projectId = decodeURIComponent(rawProjectId);
    artifactId = decodeURIComponent(rawArtifactId);
  } catch {
    return false;
  }
  if (
    !projectId ||
    !artifactId ||
    projectId === '.' ||
    projectId === '..' ||
    artifactId === '.' ||
    artifactId === '..' ||
    projectId.includes('/') ||
    artifactId.includes('/') ||
    projectId.includes('\\') ||
    artifactId.includes('\\')
  ) {
    return false;
  }

  const revisionIds = url.searchParams.getAll('revisionId');
  const captureSetIds = url.searchParams.getAll('captureSetId');
  const captureIds = url.searchParams.getAll('captureId');
  if (revisionIds.length !== 1 || captureSetIds.length !== 1 || captureIds.length !== 1) {
    return false;
  }

  const revisionId = revisionIds[0];
  const captureSetId = captureSetIds[0];
  const captureId = captureIds[0];
  if (!revisionId || !captureSetId || !captureId) return false;

  if (expectedScope) {
    return (
      projectId === expectedScope.projectId &&
      artifactId === expectedScope.artifactId &&
      revisionId === expectedScope.revisionId &&
      captureSetId === expectedScope.captureSetId &&
      captureId === expectedScope.captureId
    );
  }

  return true;
}

export function isObservationBoundToScope(
  obs: ApiObservation,
  expectedScope: ObservationScope,
): boolean {
  return (
    obs.projectId === expectedScope.projectId &&
    obs.revisionId === expectedScope.revisionId &&
    obs.captureSetId === expectedScope.captureSetId &&
    typeof obs.captureId === 'string' &&
    obs.captureId.length > 0 &&
    typeof obs.observationId === 'string' &&
    obs.observationId.length > 0
  );
}

export function isArtifactBoundToObservation(obs: ApiObservation): boolean {
  if (!obs.artifact) return true;
  if (obs.artifact.captureId !== obs.captureId) return false;
  return isSafeArtifactHref(obs.artifact.href, {
    projectId: obs.projectId,
    revisionId: obs.revisionId,
    captureSetId: obs.captureSetId,
    captureId: obs.captureId,
    artifactId: obs.artifact.id,
  });
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeObservation(
  obs: ApiObservation,
  expectedScope: ObservationScope,
  status: number,
): ApiObservation {
  if (!isObservationBoundToScope(obs, expectedScope)) {
    throw new IntentDashboardError(
      'Observation scope does not match the selected capture set.',
      status,
      'response_scope_mismatch',
    );
  }
  if (!obs.artifact) return obs;
  if (!isArtifactBoundToObservation(obs)) {
    return {
      ...obs,
      artifact: null,
      evaluationStatus: 'not_evaluated',
      color: obs.color ? { property: 'background-color', computed: obs.color.computed, normalized: null } : null,
      reason: {
        code: 'artifact_integrity_mismatch',
        detail: 'Artifact handle failed scope and same-origin validation.',
      },
    };
  }
  return obs;
}

function sanitizeCaptureSet(
  raw: unknown,
  status: number,
  expected?: { projectId: string; revisionId: string; captureSetId?: string },
): ApiCaptureSetResponse {
  if (
    !isPlainRecord(raw) ||
    typeof raw.contractVersion !== 'string' ||
    typeof raw.projectId !== 'string' ||
    typeof raw.revisionId !== 'string' ||
    typeof raw.captureSetId !== 'string' ||
    typeof raw.status !== 'string' ||
    !Array.isArray(raw.observations) ||
    !Array.isArray(raw.integrityFailures) ||
    !isPlainRecord(raw.summary)
  ) {
    throw new IntentDashboardError('The server returned a malformed capture set response.', status);
  }
  const set = raw as unknown as ApiCaptureSetResponse;
  if (
    expected &&
    (set.projectId !== expected.projectId ||
      set.revisionId !== expected.revisionId ||
      (expected.captureSetId !== undefined && set.captureSetId !== expected.captureSetId))
  ) {
    throw new IntentDashboardError(
      'Capture set response does not match the requested project, revision, and capture set.',
      status,
      'response_scope_mismatch',
    );
  }
  const scope: ObservationScope = {
    projectId: set.projectId,
    revisionId: set.revisionId,
    captureSetId: set.captureSetId,
  };
  return {
    ...set,
    observations: set.observations.map((obs) => sanitizeObservation(obs, scope, status)),
  };
}

function sanitizeEvaluation(
  raw: unknown,
  status: number,
  expected: { projectId: string; revisionId: string; captureSetId: string },
): IntentEvaluationResponse {
  if (
    !isPlainRecord(raw) ||
    typeof raw.contractVersion !== 'string' ||
    typeof raw.projectId !== 'string' ||
    typeof raw.revisionId !== 'string' ||
    typeof raw.captureSetId !== 'string' ||
    !Array.isArray(raw.viewports) ||
    !Array.isArray(raw.excludedSlots) ||
    !Array.isArray(raw.integrityFailures)
  ) {
    throw new IntentDashboardError('The server returned a malformed intent evaluation response.', status);
  }
  const evaluation = raw as unknown as IntentEvaluationResponse;
  if (
    evaluation.projectId !== expected.projectId ||
    evaluation.revisionId !== expected.revisionId ||
    evaluation.captureSetId !== expected.captureSetId ||
    evaluation.policyVersion !== null ||
    evaluation.policyStatus !== null ||
    evaluation.viewports.some((vp) => vp.approved !== null)
  ) {
    throw new IntentDashboardError(
      'Intent evaluation response does not match the requested capture set or read-only policy mode.',
      status,
      'response_scope_mismatch',
    );
  }
  return {
    ...evaluation,
    viewports: evaluation.viewports.map((vp) => ({
      ...vp,
      observed: {
        ...vp.observed,
        slots: vp.observed.slots.map((obs) => sanitizeObservation(obs, expected, status)),
      },
    })),
  };
}

async function readJson(url: string, signal?: AbortSignal): Promise<{ status: number; body: unknown }> {
  const response = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    signal,
  });

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const errorObj = isPlainRecord(body) && isPlainRecord(body.error) ? body.error : undefined;
    const code = typeof errorObj?.code === 'string' ? errorObj.code : undefined;
    const message =
      typeof errorObj?.message === 'string'
        ? errorObj.message
        : `Request failed with status ${response.status}.`;
    throw new IntentDashboardError(message, response.status, code);
  }

  return { status: response.status, body };
}

export async function fetchProjects(signal?: AbortSignal): Promise<IntentProjectSummary[]> {
  const { status, body } = await readJson('/api/projects', signal);
  if (!isPlainRecord(body) || !Array.isArray(body.projects)) {
    throw new IntentDashboardError('The server returned a malformed project list.', status);
  }
  const projects: IntentProjectSummary[] = [];
  for (const item of body.projects) {
    if (
      !isPlainRecord(item) ||
      typeof item.projectId !== 'string' ||
      typeof item.projectName !== 'string' ||
      typeof item.revisionId !== 'string' ||
      typeof item.pageCount !== 'number'
    ) {
      throw new IntentDashboardError('The server returned a malformed project entry.', status);
    }
    projects.push({
      projectId: item.projectId,
      projectName: item.projectName,
      revisionId: item.revisionId,
      pageCount: item.pageCount,
    });
  }
  return projects;
}

export async function fetchCaptureSets(
  projectId: string,
  revisionId: string,
  signal?: AbortSignal,
): Promise<CaptureSetListResponse> {
  const params = new URLSearchParams({ revisionId });
  const url = `/api/projects/${encodeURIComponent(projectId)}/intent/capture-sets?${params.toString()}`;
  const { status, body } = await readJson(url, signal);
  if (
    !isPlainRecord(body) ||
    typeof body.contractVersion !== 'string' ||
    typeof body.workflowMappingVersion !== 'string' ||
    typeof body.projectId !== 'string' ||
    typeof body.revisionId !== 'string' ||
    (body.state !== 'empty' && body.state !== 'available') ||
    !Array.isArray(body.captureSets)
  ) {
    throw new IntentDashboardError('The server returned a malformed capture set list.', status);
  }
  if (body.projectId !== projectId || body.revisionId !== revisionId) {
    throw new IntentDashboardError(
      'Capture set list response does not match the requested project and revision.',
      status,
      'response_scope_mismatch',
    );
  }
  return {
    contractVersion: body.contractVersion,
    workflowMappingVersion: body.workflowMappingVersion,
    projectId: body.projectId,
    revisionId: body.revisionId,
    state: body.state,
    captureSets: body.captureSets.map((item) =>
      sanitizeCaptureSet(item, status, { projectId, revisionId }),
    ),
  };
}

export async function fetchCaptureSetDetail(
  projectId: string,
  revisionId: string,
  captureSetId: string,
  signal?: AbortSignal,
): Promise<ApiCaptureSetResponse> {
  const params = new URLSearchParams({ revisionId });
  const url = `/api/projects/${encodeURIComponent(projectId)}/intent/capture-sets/${encodeURIComponent(captureSetId)}?${params.toString()}`;
  const { status, body } = await readJson(url, signal);
  return sanitizeCaptureSet(body, status, { projectId, revisionId, captureSetId });
}

export async function fetchIntentEvaluation(
  projectId: string,
  revisionId: string,
  captureSetId: string,
  signal?: AbortSignal,
): Promise<IntentEvaluationResponse> {
  // Intentionally omits policyVersion: M3 is read-only observed and candidate intent only.
  const params = new URLSearchParams({ revisionId, captureSetId });
  const url = `/api/projects/${encodeURIComponent(projectId)}/intent/evaluations?${params.toString()}`;
  const { status, body } = await readJson(url, signal);
  return sanitizeEvaluation(body, status, { projectId, revisionId, captureSetId });
}

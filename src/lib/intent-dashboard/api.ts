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

export function isSafeArtifactHref(href: string): boolean {
  if (typeof href !== 'string' || !href.startsWith('/api/projects/')) return false;
  if (href.startsWith('//')) return false;
  if (/[\\\r\n]/.test(href)) return false;
  return href.includes('/intent/artifacts/');
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeObservation(obs: ApiObservation): ApiObservation {
  if (!obs.artifact) return obs;
  if (!isSafeArtifactHref(obs.artifact.href)) {
    return {
      ...obs,
      artifact: null,
      evaluationStatus: 'not_evaluated',
      color: obs.color ? { property: 'background-color', computed: obs.color.computed, normalized: null } : null,
      reason: {
        code: 'artifact_integrity_mismatch',
        detail: 'Artifact handle failed safe same-origin validation.',
      },
    };
  }
  return obs;
}

function sanitizeCaptureSet(raw: unknown, status: number): ApiCaptureSetResponse {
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
  return {
    ...set,
    observations: set.observations.map((obs) => sanitizeObservation(obs)),
  };
}

function sanitizeEvaluation(raw: unknown, status: number): IntentEvaluationResponse {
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
  return {
    ...evaluation,
    viewports: evaluation.viewports.map((vp) => ({
      ...vp,
      observed: {
        ...vp.observed,
        slots: vp.observed.slots.map((obs) => sanitizeObservation(obs)),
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
  return {
    contractVersion: body.contractVersion,
    workflowMappingVersion: body.workflowMappingVersion,
    projectId: body.projectId,
    revisionId: body.revisionId,
    state: body.state,
    captureSets: body.captureSets.map((item) => sanitizeCaptureSet(item, status)),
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
  return sanitizeCaptureSet(body, status);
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
  return sanitizeEvaluation(body, status);
}

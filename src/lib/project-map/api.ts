import type {
  AuditCheckpoint,
  EvidenceRecord,
  PageCoverageSummary,
  ProjectGraph,
  ProjectJobRecord,
  ProjectWorkspaceDocument,
} from '@/lib/project';
import type { ProjectSummary } from '@/lib/project/backend/measurements';
import type { JobAvailabilityDiagnostics, WorkerHealth } from '@/lib/project/backend/worker-health';
import type { ChecklistSummary } from '@/lib/checklist/types';

export interface ProjectListItem {
  projectId: string;
  projectName: string;
  revisionId: string;
  pageCount: number;
}

export interface AuditSelection {
  revisionId: string;
  activeJobId: string | null;
  defaultJobId: string | null;
}

export interface WorkspaceResponse {
  project: ProjectWorkspaceDocument;
  auditSelection?: AuditSelection;
}

export interface JobResponse {
  job: ProjectJobRecord;
  jobUrl?: string;
  cancelUrl?: string;
  progress: { totalPages: number; finishedPages: number; percent: number };
  pages: {
    pageId: string;
    status: ProjectJobRecord['tasks'][number]['status'];
    attemptCount: number;
    coverage?: PageCoverageSummary;
    checkpoint?: AuditCheckpoint | null;
    resultsUrl?: string;
  }[];
  location?: string;
  worker?: WorkerHealth;
  diagnostics?: JobAvailabilityDiagnostics;
}

export interface PageResult {
  pageId: string;
  summary: ChecklistSummary | ProjectSummary;
  coverage: PageCoverageSummary;
  checkpoint?: AuditCheckpoint | null;
  evidence?: EvidenceRecord[] | null;
}

export interface ActiveJobConflictRef {
  jobId: string;
  revisionId?: string;
  url?: string;
}

export const projectsPath = '/api/projects';
export const projectPath = (id: string) => `${projectsPath}/${encodeURIComponent(id)}`;
export const jobPath = (projectId: string, jobId: string) =>
  `${projectPath(projectId)}/jobs/${encodeURIComponent(jobId)}`;

export const isActiveJob = (job?: ProjectJobRecord) =>
  job?.status === 'queued' || job?.status === 'running';

export const isTerminalJob = (job?: ProjectJobRecord) =>
  job?.status === 'completed' ||
  job?.status === 'completed_partial' ||
  job?.status === 'failed' ||
  job?.status === 'cancelled';

export function jobCheckpointFingerprint(response: JobResponse): string {
  const { job, pages } = response;
  const pageSig = pages
    .map(
      (page) =>
        `${page.pageId}:${page.status}:${page.attemptCount}:${page.checkpoint?.completedAt ?? ''}:${page.resultsUrl ?? ''}`
    )
    .join(',');
  return `${job.jobId}|${job.status}|${job.cancellationRequestedAt ?? ''}|${pageSig}`;
}

export class ProjectRequestError extends Error {
  constructor(
    message: string,
    readonly status?: number,
    readonly code?: string,
    readonly activeJob?: ActiveJobConflictRef
  ) {
    super(message);
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function malformedResponse(status?: number): never {
  throw new ProjectRequestError('The project server returned a malformed response.', status);
}

function isValidCheckpoint(value: unknown): value is AuditCheckpoint {
  return (
    isPlainRecord(value) &&
    typeof value.jobId === 'string' &&
    typeof value.revisionId === 'string' &&
    typeof value.completedAt === 'string'
  );
}

export function assertProjectListResponse(body: unknown, status?: number): { projects: ProjectListItem[] } {
  if (!isPlainRecord(body) || !Array.isArray(body.projects)) malformedResponse(status);
  for (const item of body.projects) {
    if (
      !isPlainRecord(item) ||
      typeof item.projectId !== 'string' ||
      typeof item.projectName !== 'string' ||
      typeof item.revisionId !== 'string' ||
      typeof item.pageCount !== 'number'
    ) {
      malformedResponse(status);
    }
  }
  return body as { projects: ProjectListItem[] };
}

export function assertWorkspaceResponse(
  body: unknown,
  expectedProjectId?: string,
  status?: number
): WorkspaceResponse {
  if (
    !isPlainRecord(body) ||
    !isPlainRecord(body.project) ||
    typeof body.project.projectId !== 'string' ||
    !isPlainRecord(body.project.revision) ||
    !isPlainRecord(body.project.graph) ||
    !Array.isArray(body.project.graph.pages) ||
    !Array.isArray(body.project.jobs)
  ) {
    malformedResponse(status);
  }
  if (expectedProjectId && body.project.projectId !== expectedProjectId) {
    throw new ProjectRequestError('Returned project ID does not match the requested project.', status);
  }
  if (body.auditSelection !== undefined) {
    const sel = body.auditSelection;
    if (
      !isPlainRecord(sel) ||
      typeof sel.revisionId !== 'string' ||
      (sel.activeJobId !== null && typeof sel.activeJobId !== 'string') ||
      (sel.defaultJobId !== null && typeof sel.defaultJobId !== 'string')
    ) {
      malformedResponse(status);
    }
  }
  return body as unknown as WorkspaceResponse;
}

export function assertGraphResponse(
  body: unknown,
  expectedProjectId?: string,
  status?: number
): { graph: ProjectGraph } {
  if (
    !isPlainRecord(body) ||
    !isPlainRecord(body.graph) ||
    !Array.isArray(body.graph.pages) ||
    !Array.isArray(body.graph.edges) ||
    typeof body.graph.graphVersion !== 'number'
  ) {
    malformedResponse(status);
  }
  if (
    expectedProjectId &&
    (!isPlainRecord(body.graph.ownership) || body.graph.ownership.projectId !== expectedProjectId)
  ) {
    throw new ProjectRequestError('Returned graph ownership does not match the requested project.', status);
  }
  return body as { graph: ProjectGraph };
}

function isWorkerHealth(value: unknown): value is WorkerHealth {
  return isPlainRecord(value) &&
    (value.status === 'disabled' || value.status === 'starting' || value.status === 'ready' || value.status === 'unavailable') &&
    ['reason', 'phase', 'startedAt', 'lastHeartbeatAt', 'lastProbeAt', 'lastSuccessfulProbeAt']
      .every((key) => value[key] === null || typeof value[key] === 'string');
}

function isJobDiagnostics(value: unknown): value is JobAvailabilityDiagnostics {
  return isPlainRecord(value) &&
    (value.code === null || value.code === 'worker_not_ready' || value.code === 'page_attempt_stalled') &&
    typeof value.stalled === 'boolean' &&
    (value.lastProgressAt === null || typeof value.lastProgressAt === 'string') &&
    (value.pageId === null || typeof value.pageId === 'string') &&
    typeof value.pollAfterMs === 'number' && Number.isFinite(value.pollAfterMs) &&
    value.pollAfterMs >= 1000 && value.pollAfterMs <= 8000;
}

export function assertJobResponse(
  body: unknown,
  expectedProjectId?: string,
  status?: number
): JobResponse {
  if (
    !isPlainRecord(body) ||
    !isPlainRecord(body.job) ||
    typeof body.job.jobId !== 'string' ||
    typeof body.job.status !== 'string' ||
    !isPlainRecord(body.job.ownership) ||
    typeof body.job.ownership.projectId !== 'string' ||
    !isPlainRecord(body.progress) ||
    typeof body.progress.totalPages !== 'number' ||
    typeof body.progress.finishedPages !== 'number' ||
    !Array.isArray(body.pages) ||
    (body.jobUrl !== undefined && typeof body.jobUrl !== 'string') ||
    (body.cancelUrl !== undefined && typeof body.cancelUrl !== 'string')
  ) {
    malformedResponse(status);
  }
  if (expectedProjectId && body.job.ownership.projectId !== expectedProjectId) {
    throw new ProjectRequestError('Returned job does not belong to the requested project.', status);
  }
  for (const page of body.pages) {
    if (!isPlainRecord(page) || typeof page.pageId !== 'string' || typeof page.status !== 'string') {
      malformedResponse(status);
    }
    if (page.checkpoint !== undefined && page.checkpoint !== null && !isValidCheckpoint(page.checkpoint)) {
      malformedResponse(status);
    }
  }
  // Optional health metadata must never prevent an older client from tracking the audit.
  const { worker, diagnostics, ...envelope } = body;
  return {
    ...(envelope as unknown as JobResponse),
    ...(isWorkerHealth(worker) ? { worker } : {}),
    ...(isJobDiagnostics(diagnostics) ? { diagnostics } : {}),
  };
}

export function assertPageResultResponse(body: unknown, status?: number): PageResult {
  if (
    !isPlainRecord(body) ||
    typeof body.pageId !== 'string' ||
    !isPlainRecord(body.summary) ||
    !Array.isArray(body.summary.items) ||
    !isPlainRecord(body.coverage)
  ) {
    malformedResponse(status);
  }
  if (body.checkpoint !== undefined && body.checkpoint !== null && !isValidCheckpoint(body.checkpoint)) {
    malformedResponse(status);
  }
  if (body.evidence !== undefined && body.evidence !== null && !Array.isArray(body.evidence)) {
    malformedResponse(status);
  }
  return body as unknown as PageResult;
}

export function normalizeSameOriginLocation(rawLocation: string | null | undefined): string | undefined {
  if (!rawLocation) return undefined;
  const trimmed = rawLocation.trim();
  if (trimmed.startsWith('/api/')) return trimmed;
  try {
    if (typeof window !== 'undefined') {
      const parsed = new URL(trimmed, window.location.origin);
      if (parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/')) {
        return `${parsed.pathname}${parsed.search}`;
      }
    }
  } catch {
    return undefined;
  }
  return undefined;
}

async function rawRequestWithMeta<T>(
  url: string,
  options?: RequestInit
): Promise<{ body: T; status: number; location?: string }> {
  const response = await fetch(url, { cache: 'no-store', ...options }).catch((error: unknown) => {
    if (options?.signal?.aborted) throw error;
    throw new ProjectRequestError('Could not reach the project server. Check your connection and try again.');
  });
  const location = normalizeSameOriginLocation(response.headers.get('Location'));
  const body = await response.json().catch(() => undefined);
  if (!response.ok || !body) {
    const errorRecord = isPlainRecord(body) && isPlainRecord(body.error) ? body.error : undefined;
    const message =
      errorRecord && typeof errorRecord.message === 'string'
        ? errorRecord.message
        : 'The project server returned an unexpected response.';
    const code =
      errorRecord && typeof errorRecord.code === 'string' ? errorRecord.code : undefined;
    const activeJobId =
      errorRecord && typeof errorRecord.activeJobId === 'string'
        ? errorRecord.activeJobId
        : undefined;
    const revisionId =
      errorRecord && typeof errorRecord.revisionId === 'string'
        ? errorRecord.revisionId
        : undefined;
    const activeJob: ActiveJobConflictRef | undefined =
      activeJobId || location
        ? {
            jobId: activeJobId ?? '',
            revisionId,
            url: location,
          }
        : undefined;

    throw new ProjectRequestError(message, response.status, code, activeJob);
  }
  return {
    body: body as T,
    status: response.status,
    location,
  };
}

export async function projectRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const { body } = await rawRequestWithMeta<T>(url, options);
  return body;
}

export async function getProjects(signal?: AbortSignal): Promise<ProjectListItem[]> {
  const { body, status } = await rawRequestWithMeta<unknown>(projectsPath, { signal });
  return assertProjectListResponse(body, status).projects;
}

export async function getWorkspace(id: string, signal?: AbortSignal): Promise<WorkspaceResponse> {
  const { body, status } = await rawRequestWithMeta<unknown>(projectPath(id), { signal });
  return assertWorkspaceResponse(body, id, status);
}

export async function getGraph(id: string, signal?: AbortSignal): Promise<ProjectGraph> {
  const { body, status } = await rawRequestWithMeta<unknown>(`${projectPath(id)}/graph`, { signal });
  return assertGraphResponse(body, id, status).graph;
}

export async function getWorkerHealth(signal?: AbortSignal): Promise<WorkerHealth> {
  const { body, status } = await rawRequestWithMeta<unknown>(`${projectsPath}/worker`, { signal });
  if (!isPlainRecord(body) || !isWorkerHealth(body.worker)) malformedResponse(status);
  return body.worker;
}

export async function getJobStatus(
  urlOrProjectId: string,
  jobId?: string,
  signal?: AbortSignal,
  expectedProjectId?: string
): Promise<JobResponse> {
  const url = jobId ? jobPath(urlOrProjectId, jobId) : urlOrProjectId;
  const projectScope = jobId ? urlOrProjectId : expectedProjectId;
  const { body, status, location } = await rawRequestWithMeta<unknown>(url, { signal });
  const parsed = assertJobResponse(body, projectScope, status);
  const pollUrl = normalizeSameOriginLocation(parsed.jobUrl) ?? location;
  return pollUrl ? { ...parsed, location: pollUrl } : parsed;
}

export async function getPageResult(url: string, signal?: AbortSignal): Promise<PageResult> {
  const { body, status } = await rawRequestWithMeta<unknown>(url, { signal });
  return assertPageResultResponse(body, status);
}

export async function postProjectJob(
  projectId: string,
  payload: { revisionId: string; idempotencyKey: string; pageIds?: string[] },
  signal?: AbortSignal
): Promise<JobResponse> {
  const { body, status, location } = await rawRequestWithMeta<unknown>(
    `${projectPath(projectId)}/jobs`,
    { ...jsonPost(payload), signal }
  );
  const parsed = assertJobResponse(body, projectId, status);
  const pollUrl = normalizeSameOriginLocation(parsed.jobUrl) ?? location;
  return pollUrl ? { ...parsed, location: pollUrl } : parsed;
}

export async function postCancelJob(
  projectId: string,
  jobId: string,
  signal?: AbortSignal,
  cancelUrl?: string
): Promise<JobResponse> {
  const targetUrl =
    normalizeSameOriginLocation(cancelUrl) ?? `${jobPath(projectId, jobId)}/cancel`;
  const { body, status, location } = await rawRequestWithMeta<unknown>(targetUrl, {
    method: 'POST',
    signal,
  });
  const parsed = assertJobResponse(body, projectId, status);
  const pollUrl = normalizeSameOriginLocation(parsed.jobUrl) ?? location;
  return pollUrl ? { ...parsed, location: pollUrl } : parsed;
}

export function jsonPost(value: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
}

import type {
  PageCoverageSummary,
  ProjectGraph,
  ProjectJobRecord,
  ProjectWorkspaceDocument,
} from '@/lib/project';
import type { ProjectSummary } from '@/lib/project/backend/measurements';
import type { ChecklistSummary } from '@/lib/checklist/types';

export interface ProjectListItem {
  projectId: string;
  projectName: string;
  revisionId: string;
  pageCount: number;
}

export interface JobResponse {
  job: ProjectJobRecord;
  progress: { totalPages: number; finishedPages: number; percent: number };
  pages: {
    pageId: string;
    status: ProjectJobRecord['tasks'][number]['status'];
    attemptCount: number;
    coverage?: PageCoverageSummary;
    resultsUrl?: string;
  }[];
  location?: string;
}

export interface PageResult {
  pageId: string;
  summary: ChecklistSummary | ProjectSummary;
  coverage: PageCoverageSummary;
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
        `${page.pageId}:${page.status}:${page.attemptCount}:${page.resultsUrl ?? ''}`
    )
    .join(',');
  return `${job.jobId}|${job.status}|${job.cancellationRequestedAt ?? ''}|${pageSig}`;
}

export class ProjectRequestError extends Error {
  constructor(message: string, readonly status?: number) {
    super(message);
  }
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function malformedResponse(status?: number): never {
  throw new ProjectRequestError('The project server returned a malformed response.', status);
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
): { project: ProjectWorkspaceDocument } {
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
  return body as { project: ProjectWorkspaceDocument };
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
    !Array.isArray(body.pages)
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
  }
  return body as unknown as JobResponse;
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
  return body as unknown as PageResult;
}

function normalizeSameOriginLocation(rawLocation: string | null): string | undefined {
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
  const body = await response.json().catch(() => undefined);
  if (!response.ok || !body) {
    throw new ProjectRequestError(
      body?.error?.message ?? 'The project server returned an unexpected response.',
      response.status
    );
  }
  return {
    body: body as T,
    status: response.status,
    location: normalizeSameOriginLocation(response.headers.get('Location')),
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

export async function getWorkspace(id: string, signal?: AbortSignal): Promise<ProjectWorkspaceDocument> {
  const { body, status } = await rawRequestWithMeta<unknown>(projectPath(id), { signal });
  return assertWorkspaceResponse(body, id, status).project;
}

export async function getGraph(id: string, signal?: AbortSignal): Promise<ProjectGraph> {
  const { body, status } = await rawRequestWithMeta<unknown>(`${projectPath(id)}/graph`, { signal });
  return assertGraphResponse(body, id, status).graph;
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
  return location ? { ...parsed, location } : parsed;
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
  return location ? { ...parsed, location } : parsed;
}

export async function postCancelJob(
  projectId: string,
  jobId: string,
  signal?: AbortSignal
): Promise<JobResponse> {
  const { body, status, location } = await rawRequestWithMeta<unknown>(
    `${jobPath(projectId, jobId)}/cancel`,
    { method: 'POST', signal }
  );
  const parsed = assertJobResponse(body, projectId, status);
  return location ? { ...parsed, location } : parsed;
}

export function jsonPost(value: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
}

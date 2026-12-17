import type { ProjectGraph, ProjectJobRecord, ProjectWorkspaceDocument, PageCoverageSummary } from '@/lib/project';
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
}

export interface PageResult {
  pageId: string;
  summary: ChecklistSummary | ProjectSummary;
  coverage: PageCoverageSummary;
}

export const projectsPath = '/api/projects';
export const projectPath = (id: string) => `${projectsPath}/${encodeURIComponent(id)}`;
export const jobPath = (projectId: string, jobId: string) => `${projectPath(projectId)}/jobs/${encodeURIComponent(jobId)}`;
export const isActiveJob = (job?: ProjectJobRecord) => job?.status === 'queued' || job?.status === 'running';

export class ProjectRequestError extends Error {
  constructor(message: string, readonly status?: number) { super(message); }
}

export async function projectRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...options }).catch((error: unknown) => {
    if (options?.signal?.aborted) throw error;
    throw new ProjectRequestError('Could not reach the project server. Check your connection and try again.');
  });
  const body = await response.json().catch(() => undefined);
  if (!response.ok || !body) {
    throw new ProjectRequestError(body?.error?.message ?? 'The project server returned an unexpected response.', response.status);
  }
  return body as T;
}

export async function getWorkspace(id: string, signal?: AbortSignal) {
  const { project } = await projectRequest<{ project: ProjectWorkspaceDocument }>(projectPath(id), { signal });
  return project;
}

export async function getGraph(id: string, signal?: AbortSignal) {
  const { graph } = await projectRequest<{ graph: ProjectGraph }>(`${projectPath(id)}/graph`, { signal });
  return graph;
}

export function jsonPost(value: unknown): RequestInit {
  return { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(value) };
}

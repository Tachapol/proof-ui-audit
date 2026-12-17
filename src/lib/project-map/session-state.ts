import type {
  EvidenceRecord,
  ProjectJobRecord,
  ProjectWorkspaceDocument,
} from '@/lib/project';
import { isActiveJob, isTerminalJob, type JobResponse } from './api';

export type EvidenceOrigin =
  | 'current_job_checkpoint'
  | 'retained_previous_run'
  | 'never_audited';

export interface AuditOutcomeCounts {
  total: number;
  completed: number;
  failed: number;
  cancelled: number;
  running: number;
  pending: number;
  finished: number;
}

export function countAuditOutcomes(job: JobResponse): AuditOutcomeCounts {
  let completed = 0;
  let failed = 0;
  let cancelled = 0;
  let running = 0;
  let pending = 0;

  for (const page of job.pages) {
    if (page.status === 'completed') completed += 1;
    else if (page.status === 'failed') failed += 1;
    else if (page.status === 'cancelled' || page.status === 'skipped') cancelled += 1;
    else if (page.status === 'running') running += 1;
    else pending += 1;
  }

  return {
    total: job.pages.length,
    completed,
    failed,
    cancelled,
    running,
    pending,
    finished: completed + failed + cancelled,
  };
}

/**
 * Resolves which job should be inspected when loading a project.
 * Matches backend worker FIFO execution order (`createdAt` ascending) instead of LIFO `findLast`.
 */
export function pickDeterministicFallbackJob(
  jobs: ProjectJobRecord[],
  preferredJobIds: (string | undefined)[]
): ProjectJobRecord | undefined {
  for (const preferredId of preferredJobIds) {
    if (!preferredId) continue;
    const matched = jobs.find((item) => item.jobId === preferredId);
    if (matched) return matched;
  }

  // FIFO: select oldest queued/running job first, matching worker queue order in jobs.ts
  const activeHead = jobs.find(isActiveJob);
  if (activeHead) return activeHead;

  // Otherwise choose most recently completed/created terminal job
  if (jobs.length === 0) return undefined;
  return [...jobs].sort((a, b) => {
    const aTime = a.completedAt ?? a.createdAt;
    const bTime = b.completedAt ?? b.createdAt;
    return bTime.localeCompare(aTime);
  })[0];
}

/**
 * Incrementally applies JobResponse page coverage onto the in-memory ProjectWorkspaceDocument
 * so polling never needs redundant full-workspace GET transfers for unchanged/mid-run ticks (M1).
 */
export function applyJobCoverageToDocument(
  doc: ProjectWorkspaceDocument,
  jobResponse: JobResponse
): ProjectWorkspaceDocument {
  const coverageByPage = new Map(
    jobResponse.pages
      .filter((page) => Boolean(page.coverage))
      .map((page) => [page.pageId, page.coverage!])
  );

  const existingIndex = doc.jobs.findIndex((item) => item.jobId === jobResponse.job.jobId);
  const nextJobs =
    existingIndex >= 0
      ? doc.jobs.map((item, idx) => (idx === existingIndex ? jobResponse.job : item))
      : [...doc.jobs, jobResponse.job];

  if (coverageByPage.size === 0) {
    return { ...doc, jobs: nextJobs };
  }

  let anyPageChanged = false;
  const nextPages = doc.graph.pages.map((page) => {
    const nextCov = coverageByPage.get(page.pageId);
    if (!nextCov) return page;
    anyPageChanged = true;
    return { ...page, coverage: nextCov };
  });

  if (!anyPageChanged) {
    return { ...doc, jobs: nextJobs };
  }

  return {
    ...doc,
    jobs: nextJobs,
    graph: {
      ...doc.graph,
      pages: nextPages,
    },
  };
}

export function resolveEvidenceOrigin(input: {
  selectedJob?: JobResponse;
  auditPage?: JobResponse['pages'][number];
  pageEvidence: EvidenceRecord[];
}): {
  origin: EvidenceOrigin;
  latestRecordedAt?: string;
} {
  const { selectedJob, auditPage, pageEvidence } = input;
  const latestRecordedAt = pageEvidence.reduce<string | undefined>((latest, ev) => {
    const ts = ev.provenance.recordedAt;
    if (!latest || ts > latest) return ts;
    return latest;
  }, undefined);

  if (selectedJob && auditPage?.status === 'completed' && auditPage.resultsUrl) {
    return {
      origin: 'current_job_checkpoint',
      latestRecordedAt,
    };
  }

  if (pageEvidence.length > 0) {
    return {
      origin: 'retained_previous_run',
      latestRecordedAt,
    };
  }

  return {
    origin: 'never_audited',
    latestRecordedAt: undefined,
  };
}

export interface ProjectSessionState {
  projectId: string;
  document?: ProjectWorkspaceDocument;
  job?: JobResponse;
  trackedJobId?: string;
  jobPollUrl?: string;
  busy: boolean;
  loadError?: string;
  actionError?: string;
  pollError?: string;
  latestLoadSeq: number;
  latestPollSeq: number;
}

export type ProjectSessionAction =
  | {
      type: 'RESET_FOR_PROJECT';
      projectId: string;
      preferredJobId?: string;
    }
  | {
      type: 'LOAD_SUCCEEDED';
      seq: number;
      projectId: string;
      document: ProjectWorkspaceDocument;
      job?: JobResponse;
      pollUrl?: string;
      reconciledPendingKey: boolean;
      clearActionError: boolean;
    }
  | {
      type: 'LOAD_FAILED';
      seq: number;
      projectId: string;
      message: string;
    }
  | {
      type: 'POLL_SUCCEEDED';
      seq: number;
      projectId: string;
      job: JobResponse;
    }
  | {
      type: 'POLL_FAILED';
      seq: number;
      projectId: string;
      jobId: string;
      message: string;
    }
  | {
      type: 'MUTATE_STARTED';
      projectId: string;
    }
  | {
      type: 'MUTATE_SUCCEEDED';
      projectId: string;
      job: JobResponse;
      pollUrl?: string;
    }
  | {
      type: 'MUTATE_FAILED';
      projectId: string;
      message: string;
    }
  | {
      type: 'SELECT_JOB';
      projectId: string;
      job: JobResponse;
      pollUrl?: string;
    };

export function createInitialSessionState(
  projectId: string,
  preferredJobId?: string
): ProjectSessionState {
  return {
    projectId,
    trackedJobId: preferredJobId,
    busy: false,
    latestLoadSeq: 0,
    latestPollSeq: 0,
  };
}

function shouldAcceptJobUpdate(
  current: JobResponse | undefined,
  incoming: JobResponse
): boolean {
  if (!current || current.job.jobId !== incoming.job.jobId) return true;

  // Monotonic terminal lock: never regress a terminal job back to queued/running
  if (isTerminalJob(current.job) && !isTerminalJob(incoming.job)) {
    return false;
  }

  // Within the same job, reject out-of-order lower finished page counts unless moving to terminal
  if (!isTerminalJob(incoming.job) && incoming.progress.finishedPages < current.progress.finishedPages) {
    return false;
  }

  return true;
}

export function projectSessionReducer(
  state: ProjectSessionState,
  action: ProjectSessionAction
): ProjectSessionState {
  switch (action.type) {
    case 'RESET_FOR_PROJECT':
      return createInitialSessionState(action.projectId, action.preferredJobId);

    case 'LOAD_SUCCEEDED': {
      if (action.projectId !== state.projectId || action.seq < state.latestLoadSeq) {
        return state;
      }

      const incomingJob = action.job;
      const keepExistingJob =
        incomingJob &&
        state.job &&
        incomingJob.job.jobId === state.job.job.jobId &&
        !shouldAcceptJobUpdate(state.job, incomingJob);

      const nextJob = keepExistingJob ? state.job : incomingJob;
      const nextDoc = nextJob
        ? applyJobCoverageToDocument(action.document, nextJob)
        : action.document;

      return {
        ...state,
        latestLoadSeq: action.seq,
        document: nextDoc,
        job: nextJob,
        trackedJobId: nextJob?.job.jobId ?? state.trackedJobId,
        jobPollUrl: action.pollUrl ?? nextJob?.location ?? state.jobPollUrl,
        loadError: undefined,
        pollError: undefined,
        actionError:
          action.clearActionError || action.reconciledPendingKey ? undefined : state.actionError,
      };
    }

    case 'LOAD_FAILED':
      if (action.projectId !== state.projectId || action.seq < state.latestLoadSeq) {
        return state;
      }
      return {
        ...state,
        latestLoadSeq: action.seq,
        loadError: action.message,
      };

    case 'POLL_SUCCEEDED': {
      if (
        action.projectId !== state.projectId ||
        action.seq < state.latestPollSeq ||
        (state.trackedJobId && action.job.job.jobId !== state.trackedJobId)
      ) {
        return state;
      }

      if (!shouldAcceptJobUpdate(state.job, action.job)) {
        return state;
      }

      const nextDoc = state.document
        ? applyJobCoverageToDocument(state.document, action.job)
        : undefined;

      return {
        ...state,
        latestPollSeq: action.seq,
        document: nextDoc,
        job: action.job,
        trackedJobId: action.job.job.jobId,
        jobPollUrl: action.job.location ?? state.jobPollUrl,
        pollError: undefined,
      };
    }

    case 'POLL_FAILED':
      if (
        action.projectId !== state.projectId ||
        action.seq < state.latestPollSeq ||
        (state.trackedJobId && action.jobId !== state.trackedJobId)
      ) {
        return state;
      }
      return {
        ...state,
        latestPollSeq: action.seq,
        pollError: action.message,
      };

    case 'MUTATE_STARTED':
      if (action.projectId !== state.projectId) return state;
      return {
        ...state,
        busy: true,
        actionError: undefined,
      };

    case 'MUTATE_SUCCEEDED': {
      if (action.projectId !== state.projectId) return state;
      const nextDoc = state.document
        ? applyJobCoverageToDocument(state.document, action.job)
        : undefined;
      return {
        ...state,
        busy: false,
        document: nextDoc,
        job: action.job,
        trackedJobId: action.job.job.jobId,
        jobPollUrl: action.pollUrl ?? action.job.location ?? state.jobPollUrl,
        actionError: undefined,
        pollError: undefined,
      };
    }

    case 'MUTATE_FAILED':
      if (action.projectId !== state.projectId) return state;
      return {
        ...state,
        busy: false,
        actionError: action.message,
      };

    case 'SELECT_JOB': {
      if (action.projectId !== state.projectId) return state;
      const nextDoc = state.document
        ? applyJobCoverageToDocument(state.document, action.job)
        : undefined;
      return {
        ...state,
        document: nextDoc,
        job: action.job,
        trackedJobId: action.job.job.jobId,
        jobPollUrl: action.pollUrl ?? action.job.location,
        pollError: undefined,
      };
    }
  }
}

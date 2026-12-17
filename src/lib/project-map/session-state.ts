import type {
  AuditCheckpoint,
  EvidenceRecord,
  ProjectJobRecord,
  ProjectPageNode,
  ProjectWorkspaceDocument,
} from '@/lib/project';
import {
  isActiveJob,
  isTerminalJob,
  normalizeSameOriginLocation,
  type AuditSelection,
  type JobResponse,
} from './api';

export type EvidenceOrigin =
  | 'current_job_checkpoint'
  | 'retained_previous_run'
  | 'never_audited';

export type EvidenceProvenanceMode =
  | 'current_result'
  | 'archived_result'
  | 'retained_previous_evidence'
  | 'never_audited';

export interface EvidenceProvenanceInfo {
  mode: EvidenceProvenanceMode;
  sourceJobId?: string;
  revisionId?: string;
  completedAt?: string;
  isLegacyUnknownProvenance: boolean;
  newerJobId?: string;
  newerCompletedAt?: string;
}

export interface AuditOutcomeCounts {
  total: number;
  completed: number;
  failed: number;
  cancelled: number;
  running: number;
  pending: number;
  finished: number;
}

export interface ConflictNotice {
  code: 'active_job_conflict' | 'conflict';
  message: string;
  activeJobId?: string;
  activeJobUrl?: string;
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

export function formatActiveJobConflictMessage(jobResponse: JobResponse): string {
  const { scope, jobId } = jobResponse.job;
  const pageCount =
    scope.targetType === 'selected_pages'
      ? scope.pageIds.length
      : jobResponse.progress.totalPages;
  const scopeLabel =
    scope.targetType === 'selected_pages'
      ? `selected pages (${pageCount} ${pageCount === 1 ? 'page' : 'pages'})`
      : scope.targetType === 'selected_journey'
        ? `selected journey (${scope.journeyIds.length})`
        : `full project (${pageCount} ${pageCount === 1 ? 'page' : 'pages'})`;

  return `No new audit was created — an audit is already active (${jobId.slice(0, 14)}, scope: ${scopeLabel}). Showing the existing active run.`;
}

/**
 * Resolves which job should be inspected when loading a project.
 * Respects explicit URL/tab selections on the current revision first, then backend
 * `auditSelection`, then FIFO active queue order.
 */
export function pickDeterministicFallbackJob(
  jobs: ProjectJobRecord[],
  preferredJobIds: (string | undefined)[],
  options?: {
    revisionId?: string;
    auditSelection?: AuditSelection;
  }
): ProjectJobRecord | undefined {
  const revisionId = options?.revisionId;
  const auditSelection = options?.auditSelection;
  const matchesRevision = (job: ProjectJobRecord) =>
    !revisionId || job.lockedRevisionId === revisionId;

  for (const preferredId of preferredJobIds) {
    if (!preferredId) continue;
    const matched = jobs.find((item) => item.jobId === preferredId && matchesRevision(item));
    if (matched) return matched;
  }

  const serverPreferredIds = [auditSelection?.defaultJobId, auditSelection?.activeJobId];
  for (const serverId of serverPreferredIds) {
    if (!serverId) continue;
    const matched = jobs.find((item) => item.jobId === serverId && matchesRevision(item));
    if (matched) return matched;
  }

  // FIFO: select oldest queued/running job on current revision first, matching backend jobs.ts
  const activeHead = [...jobs]
    .filter((job) => matchesRevision(job) && isActiveJob(job))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  if (activeHead) return activeHead;

  const anyActiveHead = [...jobs]
    .filter(isActiveJob)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0];
  if (anyActiveHead) return anyActiveHead;

  // Otherwise choose most recently submitted/completed job on current revision (or overall)
  const revisionJobs = jobs.filter(matchesRevision);
  const pool = revisionJobs.length > 0 ? revisionJobs : jobs;
  if (pool.length === 0) return undefined;
  return [...pool].sort((a, b) => {
    const aTime = a.completedAt ?? a.createdAt;
    const bTime = b.completedAt ?? b.createdAt;
    return bTime.localeCompare(aTime);
  })[0];
}

function isNewerOrEqualCheckpoint(
  incoming: AuditCheckpoint | undefined | null,
  existing: AuditCheckpoint | undefined
): boolean {
  if (!existing) return true;
  if (!incoming) return false;
  if (incoming.jobId === existing.jobId) return true;
  return incoming.completedAt >= existing.completedAt;
}

/**
 * Incrementally applies JobResponse page coverage onto the in-memory ProjectWorkspaceDocument
 * without allowing older archived jobs to overwrite newer `latestAuditCheckpoint` graph state.
 */
export function applyJobCoverageToDocument(
  doc: ProjectWorkspaceDocument,
  jobResponse: JobResponse
): ProjectWorkspaceDocument {
  const pageUpdateById = new Map(
    jobResponse.pages
      .filter((page) => Boolean(page.coverage))
      .map((page) => [page.pageId, page])
  );

  const existingIndex = doc.jobs.findIndex((item) => item.jobId === jobResponse.job.jobId);
  const nextJobs =
    existingIndex >= 0
      ? doc.jobs.map((item, idx) => (idx === existingIndex ? jobResponse.job : item))
      : [...doc.jobs, jobResponse.job];

  if (pageUpdateById.size === 0) {
    return { ...doc, jobs: nextJobs };
  }

  let anyPageChanged = false;
  const nextPages = doc.graph.pages.map((page) => {
    const update = pageUpdateById.get(page.pageId);
    if (!update?.coverage) return page;
    if (!isNewerOrEqualCheckpoint(update.checkpoint, page.latestAuditCheckpoint)) {
      return page;
    }
    anyPageChanged = true;
    return {
      ...page,
      coverage: update.coverage,
      ...(update.checkpoint ? { latestAuditCheckpoint: update.checkpoint } : {}),
    };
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
    const ts = ev.auditCheckpoint?.completedAt ?? ev.provenance.recordedAt;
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

/**
 * Classifies per-page evidence provenance per H3 backend contract:
 * - `current_result`: selected job holds a committed checkpoint matching latest page checkpoint
 * - `archived_result`: selected job holds a committed checkpoint superseded by a newer job
 * - `retained_previous_evidence`: selected job has no checkpoint for this page, falling back to latest project evidence
 * - `never_audited`: no committed checkpoint or retained evidence exists for this page
 */
export function resolveEvidenceProvenance(input: {
  page: ProjectPageNode;
  selectedJob?: JobResponse;
  auditPage?: JobResponse['pages'][number];
  pageEvidence: EvidenceRecord[];
  resultCheckpoint?: AuditCheckpoint | null;
}): EvidenceProvenanceInfo {
  const { page, selectedJob, auditPage, pageEvidence, resultCheckpoint } = input;
  const hasSelectedCheckpoint = Boolean(
    selectedJob &&
      auditPage?.status === 'completed' &&
      (auditPage.checkpoint || auditPage.resultsUrl || resultCheckpoint)
  );

  if (hasSelectedCheckpoint && selectedJob) {
    const selectedTask = selectedJob.job.tasks.find(
      (task) => task.targetId === page.pageId
    );
    const matchingWorkspaceEvidenceCp = pageEvidence.find(
      (ev) => ev.auditCheckpoint?.jobId === selectedJob.job.jobId
    )?.auditCheckpoint;
    const resolvedCheckpoint =
      auditPage?.checkpoint ??
      resultCheckpoint ??
      matchingWorkspaceEvidenceCp ??
      (selectedTask?.completedAt
        ? {
            jobId: selectedJob.job.jobId,
            revisionId: selectedJob.job.lockedRevisionId,
            completedAt: selectedTask.completedAt,
          }
        : undefined);

    const sourceJobId = resolvedCheckpoint?.jobId ?? selectedJob.job.jobId;
    const revisionId =
      resolvedCheckpoint?.revisionId ?? selectedJob.job.lockedRevisionId;
    const completedAt = resolvedCheckpoint?.completedAt;
    const latestCp = page.latestAuditCheckpoint;

    if (latestCp && latestCp.jobId !== sourceJobId) {
      return {
        mode: 'archived_result',
        sourceJobId,
        revisionId,
        completedAt,
        isLegacyUnknownProvenance: !resolvedCheckpoint,
        newerJobId: latestCp.jobId,
        newerCompletedAt: latestCp.completedAt,
      };
    }

    return {
      mode: 'current_result',
      sourceJobId,
      revisionId,
      completedAt,
      isLegacyUnknownProvenance: !resolvedCheckpoint,
    };
  }

  const retainedCheckpoint =
    page.latestAuditCheckpoint ??
    pageEvidence.find((ev) => ev.auditCheckpoint)?.auditCheckpoint;

  if (retainedCheckpoint) {
    return {
      mode: 'retained_previous_evidence',
      sourceJobId: retainedCheckpoint.jobId,
      revisionId: retainedCheckpoint.revisionId,
      completedAt: retainedCheckpoint.completedAt,
      isLegacyUnknownProvenance: false,
    };
  }

  if (pageEvidence.length > 0) {
    const recordedAt = pageEvidence.reduce<string | undefined>((latest, ev) => {
      const ts = ev.provenance.recordedAt;
      if (!latest || ts > latest) return ts;
      return latest;
    }, undefined);
    return {
      mode: 'retained_previous_evidence',
      completedAt: recordedAt,
      isLegacyUnknownProvenance: true,
    };
  }

  return {
    mode: 'never_audited',
    isLegacyUnknownProvenance: false,
  };
}

export interface ProjectSessionState {
  projectId: string;
  document?: ProjectWorkspaceDocument;
  auditSelection?: AuditSelection;
  job?: JobResponse;
  trackedJobId?: string;
  jobPollUrl?: string;
  cancelUrl?: string;
  busy: boolean;
  loadError?: string;
  actionError?: string;
  pollError?: string;
  conflictNotice?: ConflictNotice;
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
      auditSelection?: AuditSelection;
      job?: JobResponse;
      pollUrl?: string;
      cancelUrl?: string;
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
      cancelUrl?: string;
    }
  | {
      type: 'MUTATE_FAILED';
      projectId: string;
      message: string;
      conflict?: ConflictNotice;
    }
  | {
      type: 'ACTIVE_CONFLICT_ATTACHED';
      projectId: string;
      job: JobResponse;
      pollUrl?: string;
      cancelUrl?: string;
      message: string;
    }
  | {
      type: 'DISMISS_CONFLICT_NOTICE';
      projectId: string;
    }
  | {
      type: 'SELECT_JOB';
      projectId: string;
      job: JobResponse;
      pollUrl?: string;
      cancelUrl?: string;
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

function syncAuditSelectionWithJob(
  current: AuditSelection | undefined,
  jobResponse: JobResponse | undefined,
  revisionId?: string
): AuditSelection | undefined {
  const rev = current?.revisionId ?? revisionId ?? jobResponse?.job.lockedRevisionId;
  if (!rev) return current;
  const base: AuditSelection = current ?? {
    revisionId: rev,
    activeJobId: null,
    defaultJobId: null,
  };
  if (!jobResponse) return base;
  if (isActiveJob(jobResponse.job) && jobResponse.job.lockedRevisionId === rev) {
    return {
      ...base,
      activeJobId: jobResponse.job.jobId,
      defaultJobId: jobResponse.job.jobId,
    };
  }
  if (isTerminalJob(jobResponse.job) && base.activeJobId === jobResponse.job.jobId) {
    return {
      ...base,
      activeJobId: null,
    };
  }
  return base;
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
      const nextPollUrl =
        action.pollUrl ??
        normalizeSameOriginLocation(nextJob?.jobUrl) ??
        nextJob?.location ??
        state.jobPollUrl;
      const nextCancelUrl =
        action.cancelUrl ??
        normalizeSameOriginLocation(nextJob?.cancelUrl) ??
        state.cancelUrl;

      const clearTransient = action.clearActionError || action.reconciledPendingKey;

      return {
        ...state,
        latestLoadSeq: action.seq,
        document: nextDoc,
        auditSelection: syncAuditSelectionWithJob(
          action.auditSelection ?? state.auditSelection,
          nextJob,
          action.document.revision.revisionId
        ),
        job: nextJob,
        trackedJobId: nextJob?.job.jobId ?? state.trackedJobId,
        jobPollUrl: nextPollUrl,
        cancelUrl: nextCancelUrl,
        loadError: undefined,
        pollError: undefined,
        actionError: clearTransient ? undefined : state.actionError,
        conflictNotice:
          clearTransient || (nextJob && isTerminalJob(nextJob.job))
            ? undefined
            : state.conflictNotice,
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
        auditSelection: syncAuditSelectionWithJob(state.auditSelection, action.job),
        job: action.job,
        trackedJobId: action.job.job.jobId,
        jobPollUrl:
          normalizeSameOriginLocation(action.job.jobUrl) ??
          action.job.location ??
          state.jobPollUrl,
        cancelUrl: normalizeSameOriginLocation(action.job.cancelUrl) ?? state.cancelUrl,
        pollError: undefined,
        conflictNotice: isTerminalJob(action.job.job) ? undefined : state.conflictNotice,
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
        auditSelection: syncAuditSelectionWithJob(state.auditSelection, action.job),
        job: action.job,
        trackedJobId: action.job.job.jobId,
        jobPollUrl:
          action.pollUrl ??
          normalizeSameOriginLocation(action.job.jobUrl) ??
          action.job.location ??
          state.jobPollUrl,
        cancelUrl: normalizeSameOriginLocation(action.job.cancelUrl) ?? state.cancelUrl,
        actionError: undefined,
        pollError: undefined,
        conflictNotice: undefined,
      };
    }

    case 'MUTATE_FAILED':
      if (action.projectId !== state.projectId) return state;
      return {
        ...state,
        busy: false,
        actionError: action.message,
        conflictNotice: action.conflict ?? state.conflictNotice,
      };

    case 'ACTIVE_CONFLICT_ATTACHED': {
      if (action.projectId !== state.projectId) return state;
      const nextDoc = state.document
        ? applyJobCoverageToDocument(state.document, action.job)
        : undefined;
      const pollUrl =
        action.pollUrl ??
        normalizeSameOriginLocation(action.job.jobUrl) ??
        action.job.location;
      return {
        ...state,
        busy: false,
        document: nextDoc,
        auditSelection: syncAuditSelectionWithJob(state.auditSelection, action.job),
        job: action.job,
        trackedJobId: action.job.job.jobId,
        jobPollUrl: pollUrl,
        cancelUrl: normalizeSameOriginLocation(action.job.cancelUrl) ?? action.cancelUrl,
        actionError: undefined,
        pollError: undefined,
        conflictNotice: {
          code: 'active_job_conflict',
          message: action.message,
          activeJobId: action.job.job.jobId,
          activeJobUrl: pollUrl,
        },
      };
    }

    case 'DISMISS_CONFLICT_NOTICE':
      if (action.projectId !== state.projectId) return state;
      return {
        ...state,
        conflictNotice: undefined,
      };

    case 'SELECT_JOB': {
      if (action.projectId !== state.projectId) return state;
      const nextDoc = state.document
        ? applyJobCoverageToDocument(state.document, action.job)
        : undefined;
      return {
        ...state,
        document: nextDoc,
        auditSelection: syncAuditSelectionWithJob(state.auditSelection, action.job),
        job: action.job,
        trackedJobId: action.job.job.jobId,
        jobPollUrl:
          action.pollUrl ??
          normalizeSameOriginLocation(action.job.jobUrl) ??
          action.job.location,
        cancelUrl: normalizeSameOriginLocation(action.job.cancelUrl),
        pollError: undefined,
        conflictNotice: undefined,
      };
    }
  }
}

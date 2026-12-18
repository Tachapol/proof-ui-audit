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
  jobPath,
  normalizeSameOriginLocation,
  type AuditSelection,
  type JobResponse,
  type PageResult,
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
  expectedCheckpoint?: AuditCheckpoint;
}

export type BoundEvidenceResolution =
  | {
      status: 'bound';
      records: EvidenceRecord[];
      summaryItems?: PageResult['summary']['items'];
      checkpoint?: AuditCheckpoint | null;
      isLegacySummaryOnly: boolean;
      isLegacyUnknownProvenance: boolean;
    }
  | {
      status: 'needs_checkpoint_fetch';
      fetchUrl: string;
      expectedCheckpoint?: AuditCheckpoint;
    }
  | {
      status: 'unavailable';
      reason: string;
      fetchUrl?: string;
    };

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
 * Reconciled lost-submission recovery takes highest priority on the matching revision,
 * followed by explicit URL/tab selections on the current revision, backend `auditSelection`,
 * and FIFO active queue order.
 */
export function pickDeterministicFallbackJob(
  jobs: ProjectJobRecord[],
  preferredJobIds: (string | undefined)[],
  options?: {
    revisionId?: string;
    auditSelection?: AuditSelection;
    reconciledJobId?: string;
  }
): ProjectJobRecord | undefined {
  const revisionId = options?.revisionId;
  const auditSelection = options?.auditSelection;
  const reconciledJobId = options?.reconciledJobId;
  const matchesRevision = (job: ProjectJobRecord) =>
    !revisionId || job.lockedRevisionId === revisionId;

  if (reconciledJobId) {
    const recovered = jobs.find(
      (item) => item.jobId === reconciledJobId && matchesRevision(item)
    );
    if (recovered) return recovered;
  }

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

export function matchesAuditCheckpoint(
  actual: AuditCheckpoint | null | undefined,
  expected: AuditCheckpoint
): boolean {
  if (!actual) return false;
  return (
    actual.jobId === expected.jobId &&
    actual.revisionId === expected.revisionId &&
    actual.completedAt === expected.completedAt
  );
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
 * - `retained_previous_evidence`: selected job has no checkpoint for this page, falling back to latest checkpoint/evidence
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
        expectedCheckpoint: resolvedCheckpoint,
      };
    }

    return {
      mode: 'current_result',
      sourceJobId,
      revisionId,
      completedAt,
      isLegacyUnknownProvenance: !resolvedCheckpoint,
      expectedCheckpoint: resolvedCheckpoint,
    };
  }

  if (page.latestAuditCheckpoint) {
    const cp = page.latestAuditCheckpoint;
    return {
      mode: 'retained_previous_evidence',
      sourceJobId: cp.jobId,
      revisionId: cp.revisionId,
      completedAt: cp.completedAt,
      isLegacyUnknownProvenance: false,
      expectedCheckpoint: cp,
    };
  }

  const evidenceCheckpoints = pageEvidence
    .map((ev) => ev.auditCheckpoint)
    .filter((cp): cp is AuditCheckpoint => Boolean(cp));

  if (evidenceCheckpoints.length > 0) {
    const first = evidenceCheckpoints[0];
    const uniform =
      evidenceCheckpoints.length === pageEvidence.length &&
      evidenceCheckpoints.every((cp) => matchesAuditCheckpoint(cp, first));
    if (uniform) {
      return {
        mode: 'retained_previous_evidence',
        sourceJobId: first.jobId,
        revisionId: first.revisionId,
        completedAt: first.completedAt,
        isLegacyUnknownProvenance: false,
        expectedCheckpoint: first,
      };
    }
    return {
      mode: 'retained_previous_evidence',
      isLegacyUnknownProvenance: true,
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

/**
 * Strictly binds displayed evidence records to their actual job, revision, page, and
 * checkpoint completion timestamp so stale workspace records are never relabeled under
 * newer checkpoint metadata.
 */
export function bindEvidenceRecordsToCheckpoint(input: {
  projectId: string;
  pageId: string;
  provenanceMode: EvidenceProvenanceMode;
  expectedCheckpoint?: AuditCheckpoint;
  resultsUrl?: string;
  workspaceEvidence: EvidenceRecord[];
  pageResult?: PageResult;
  pageResultError?: string;
}): BoundEvidenceResolution {
  const {
    projectId,
    pageId,
    provenanceMode,
    expectedCheckpoint,
    resultsUrl,
    workspaceEvidence,
    pageResult,
    pageResultError,
  } = input;

  if (provenanceMode === 'never_audited') {
    return {
      status: 'bound',
      records: [],
      isLegacySummaryOnly: false,
      isLegacyUnknownProvenance: false,
    };
  }

  const normalizedResultsUrl = normalizeSameOriginLocation(resultsUrl);
  const fetchUrl =
    normalizedResultsUrl ??
    (expectedCheckpoint
      ? `${jobPath(projectId, expectedCheckpoint.jobId)}/results/${encodeURIComponent(pageId)}`
      : undefined);

  const validatePageResult = (result: PageResult): BoundEvidenceResolution => {
    if (result.pageId !== pageId) {
      return {
        status: 'unavailable',
        reason: `Returned checkpoint belongs to page ${result.pageId} instead of ${pageId}.`,
        fetchUrl,
      };
    }

    if (
      expectedCheckpoint &&
      result.checkpoint &&
      !matchesAuditCheckpoint(result.checkpoint, expectedCheckpoint)
    ) {
      return {
        status: 'unavailable',
        reason: 'Returned checkpoint metadata does not match the expected job, revision, or completion timestamp.',
        fetchUrl,
      };
    }

    if (result.evidence === null) {
      return {
        status: 'bound',
        records: [],
        summaryItems: result.summary.items,
        checkpoint: result.checkpoint,
        isLegacySummaryOnly: true,
        isLegacyUnknownProvenance: !result.checkpoint,
      };
    }

    if (Array.isArray(result.evidence)) {
      const targetCp = expectedCheckpoint ?? result.checkpoint ?? undefined;
      for (const item of result.evidence) {
        if (item.pageId !== pageId) {
          return {
            status: 'unavailable',
            reason: `Returned evidence belongs to page ${item.pageId} instead of ${pageId}.`,
            fetchUrl,
          };
        }
        if (targetCp && !matchesAuditCheckpoint(item.auditCheckpoint, targetCp)) {
          return {
            status: 'unavailable',
            reason:
              'Returned checkpoint evidence does not match the expected job, revision, and completion timestamp.',
            fetchUrl,
          };
        }
      }
      return {
        status: 'bound',
        records: result.evidence,
        summaryItems: result.summary.items,
        checkpoint: result.checkpoint,
        isLegacySummaryOnly: false,
        isLegacyUnknownProvenance: !result.checkpoint,
      };
    }

    return {
      status: 'unavailable',
      reason: 'Checkpoint response omitted attributable per-job evidence records.',
      fetchUrl,
    };
  };

  if (provenanceMode === 'current_result' || provenanceMode === 'archived_result') {
    if (pageResult) {
      return validatePageResult(pageResult);
    }
    if (pageResultError) {
      return {
        status: 'unavailable',
        reason: pageResultError,
        fetchUrl,
      };
    }
    if (fetchUrl) {
      return {
        status: 'needs_checkpoint_fetch',
        fetchUrl,
        expectedCheckpoint,
      };
    }
    return {
      status: 'unavailable',
      reason: 'Checkpoint result URL is unavailable for the selected job.',
    };
  }

  // retained_previous_evidence
  const pageScoped = workspaceEvidence.filter((item) => item.pageId === pageId);

  if (expectedCheckpoint) {
    if (
      pageScoped.length > 0 &&
      pageScoped.every((item) => matchesAuditCheckpoint(item.auditCheckpoint, expectedCheckpoint))
    ) {
      return {
        status: 'bound',
        records: pageScoped,
        checkpoint: expectedCheckpoint,
        isLegacySummaryOnly: false,
        isLegacyUnknownProvenance: false,
      };
    }

    if (pageResult) {
      return validatePageResult(pageResult);
    }
    if (pageResultError) {
      return {
        status: 'unavailable',
        reason: pageResultError,
        fetchUrl,
      };
    }
    if (fetchUrl) {
      return {
        status: 'needs_checkpoint_fetch',
        fetchUrl,
        expectedCheckpoint,
      };
    }
    return {
      status: 'unavailable',
      reason:
        'Workspace evidence does not match the latest committed checkpoint and no immutable checkpoint URL is available.',
    };
  }

  // Legacy workspace snapshot with no `latestAuditCheckpoint`
  const withCp = pageScoped.filter((item) => Boolean(item.auditCheckpoint));
  if (withCp.length > 0 && withCp.length !== pageScoped.length) {
    return {
      status: 'unavailable',
      reason: 'Retained workspace evidence mixes attributable and legacy records.',
    };
  }
  if (withCp.length > 0) {
    const firstCp = withCp[0].auditCheckpoint!;
    if (!withCp.every((item) => matchesAuditCheckpoint(item.auditCheckpoint, firstCp))) {
      return {
        status: 'unavailable',
        reason: 'Retained workspace evidence contains conflicting checkpoint metadata.',
      };
    }
    return {
      status: 'bound',
      records: pageScoped,
      checkpoint: firstCp,
      isLegacySummaryOnly: false,
      isLegacyUnknownProvenance: false,
    };
  }

  return {
    status: 'bound',
    records: pageScoped,
    isLegacySummaryOnly: false,
    isLegacyUnknownProvenance: true,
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
  activeMutationId?: number;
  activeMutationKind?: 'start' | 'cancel';
  activeMutationTargetJobId?: string;
  activeMutationCanSelect?: boolean;
  latestMutationId: number;
  loadError?: string;
  actionError?: string;
  pollError?: string;
  conflictNotice?: ConflictNotice;
  latestLoadSeq: number;
  latestPollSeq: number;
  latestSeq: number;
  selectionEpoch: number;
  pendingSelectionJobId?: string;
  pollResumeNonce: number;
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
      selectionEpoch?: number;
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
      selectionEpoch?: number;
      projectId: string;
      message: string;
    }
  | {
      type: 'POLL_SUCCEEDED';
      seq: number;
      selectionEpoch?: number;
      projectId: string;
      job: JobResponse;
    }
  | {
      type: 'POLL_FAILED';
      seq: number;
      selectionEpoch?: number;
      projectId: string;
      jobId: string;
      message: string;
    }
  | {
      type: 'TERMINAL_SYNC_SUCCEEDED';
      seq: number;
      selectionEpoch?: number;
      projectId: string;
      document: ProjectWorkspaceDocument;
      auditSelection?: AuditSelection;
      job: JobResponse;
      pollUrl?: string;
      cancelUrl?: string;
    }
  | {
      type: 'MUTATE_STARTED';
      projectId: string;
      mutationId?: number;
      kind?: 'start' | 'cancel';
      targetJobId?: string;
      selectionEpoch?: number;
      seq?: number;
    }
  | {
      type: 'MUTATE_SUCCEEDED';
      seq?: number;
      selectionEpoch?: number;
      startedSelectionEpoch?: number;
      mutationId?: number;
      kind?: 'start' | 'cancel';
      projectId: string;
      document?: ProjectWorkspaceDocument;
      auditSelection?: AuditSelection;
      job: JobResponse;
      pollUrl?: string;
      cancelUrl?: string;
    }
  | {
      type: 'MUTATE_FAILED';
      seq?: number;
      selectionEpoch?: number;
      startedSelectionEpoch?: number;
      mutationId?: number;
      kind?: 'start' | 'cancel';
      projectId: string;
      message: string;
      conflict?: ConflictNotice;
    }
  | {
      type: 'ACTIVE_CONFLICT_ATTACHED';
      seq?: number;
      selectionEpoch?: number;
      startedSelectionEpoch?: number;
      mutationId?: number;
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
      type: 'SELECT_JOB_STARTED';
      seq: number;
      selectionEpoch: number;
      projectId: string;
      jobId: string;
    }
  | {
      type: 'SELECT_JOB';
      seq?: number;
      selectionEpoch?: number;
      projectId: string;
      job: JobResponse;
      pollUrl?: string;
      cancelUrl?: string;
    }
  | {
      type: 'SELECT_JOB_FAILED';
      seq?: number;
      selectionEpoch?: number;
      projectId: string;
      message: string;
    }
  | {
      type: 'RESUME_POLLING';
      projectId: string;
      selectionEpoch?: number;
      seq?: number;
    };

export function createInitialSessionState(
  projectId: string,
  preferredJobId?: string
): ProjectSessionState {
  return {
    projectId,
    trackedJobId: preferredJobId,
    busy: false,
    latestMutationId: 0,
    latestLoadSeq: 0,
    latestPollSeq: 0,
    latestSeq: 0,
    selectionEpoch: 0,
    pollResumeNonce: 0,
  };
}

function isStaleMutationSettlement(
  state: ProjectSessionState,
  action: { mutationId?: number; selectionEpoch?: number; seq?: number }
): boolean {
  if (action.mutationId !== undefined) {
    return action.mutationId !== state.activeMutationId;
  }
  if (state.activeMutationId !== undefined) return true;
  const epoch = action.selectionEpoch ?? state.selectionEpoch;
  const seq = action.seq ?? state.latestSeq;
  return epoch < state.selectionEpoch || seq < state.latestSeq;
}

function canSelectMutationResult(
  state: ProjectSessionState,
  action: { selectionEpoch?: number; startedSelectionEpoch?: number },
): boolean {
  const startedEpoch = action.startedSelectionEpoch ?? action.selectionEpoch ?? state.selectionEpoch;
  return state.activeMutationCanSelect !== false &&
    !state.pendingSelectionJobId && startedEpoch >= state.selectionEpoch;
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

function recordUnselectedJob(state: ProjectSessionState, result: JobResponse) {
  const document = state.document;
  const previous = document?.jobs.find((job) => job.jobId === result.job.jobId);
  if (previous && isTerminalJob(previous) && !isTerminalJob(result.job)) {
    return { document, auditSelection: state.auditSelection };
  }
  return {
    document: document ? applyJobCoverageToDocument(document, { ...result, pages: [] }) : undefined,
    auditSelection: syncAuditSelectionWithJob(state.auditSelection, result),
  };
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
      const epoch = action.selectionEpoch ?? state.selectionEpoch;
      if (
        action.projectId !== state.projectId ||
        state.pendingSelectionJobId !== undefined ||
        epoch < state.selectionEpoch ||
        action.seq < state.latestLoadSeq ||
        action.seq < state.latestSeq
      ) {
        return state;
      }

      const incomingJob = action.job;
      const keepExistingJob =
        incomingJob &&
        state.job &&
        incomingJob.job.jobId === state.job.job.jobId &&
        !shouldAcceptJobUpdate(state.job, incomingJob);

      const nextJob = keepExistingJob ? state.job : incomingJob;
      const sameJob = nextJob && nextJob.job.jobId === state.job?.job.jobId;
      const nextDoc = nextJob
        ? applyJobCoverageToDocument(action.document, nextJob)
        : action.document;
      const nextPollUrl =
        (keepExistingJob ? state.jobPollUrl : action.pollUrl) ??
        normalizeSameOriginLocation(nextJob?.jobUrl) ??
        nextJob?.location ??
        (sameJob ? state.jobPollUrl : undefined);
      const nextCancelUrl =
        (keepExistingJob ? state.cancelUrl : action.cancelUrl) ??
        normalizeSameOriginLocation(nextJob?.cancelUrl) ??
        (sameJob ? state.cancelUrl : undefined);

      const clearTransient = action.clearActionError || action.reconciledPendingKey;

      return {
        ...state,
        latestLoadSeq: action.seq,
        latestSeq: action.seq,
        selectionEpoch: epoch,
        document: nextDoc,
        auditSelection: syncAuditSelectionWithJob(
          action.auditSelection ?? state.auditSelection,
          nextJob,
          action.document.revision.revisionId
        ),
        job: nextJob,
        trackedJobId: nextJob?.job.jobId,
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

    case 'LOAD_FAILED': {
      const epoch = action.selectionEpoch ?? state.selectionEpoch;
      if (
        action.projectId !== state.projectId ||
        epoch < state.selectionEpoch ||
        action.seq < state.latestLoadSeq ||
        action.seq < state.latestSeq
      ) {
        return state;
      }
      return {
        ...state,
        latestLoadSeq: action.seq,
        latestSeq: action.seq,
        loadError: action.message,
      };
    }

    case 'POLL_SUCCEEDED': {
      const epoch = action.selectionEpoch ?? state.selectionEpoch;
      if (
        action.projectId !== state.projectId ||
        state.pendingSelectionJobId !== undefined ||
        epoch !== state.selectionEpoch ||
        action.seq < state.latestPollSeq ||
        action.job.job.jobId !== state.job?.job.jobId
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
        latestSeq: Math.max(state.latestSeq, action.seq),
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

    case 'POLL_FAILED': {
      const epoch = action.selectionEpoch ?? state.selectionEpoch;
      if (
        action.projectId !== state.projectId ||
        state.pendingSelectionJobId !== undefined ||
        epoch !== state.selectionEpoch ||
        action.seq < state.latestPollSeq ||
        action.jobId !== state.job?.job.jobId
      ) {
        return state;
      }
      return {
        ...state,
        latestPollSeq: action.seq,
        latestSeq: Math.max(state.latestSeq, action.seq),
        pollError: action.message,
      };
    }

    case 'TERMINAL_SYNC_SUCCEEDED': {
      const epoch = action.selectionEpoch ?? state.selectionEpoch;
      if (
        action.projectId !== state.projectId ||
        state.pendingSelectionJobId !== undefined ||
        epoch !== state.selectionEpoch ||
        action.seq < state.latestSeq ||
        action.job.job.jobId !== state.job?.job.jobId
      ) {
        return state;
      }
      const nextDoc = applyJobCoverageToDocument(action.document, action.job);
      return {
        ...state,
        latestLoadSeq: Math.max(state.latestLoadSeq, action.seq),
        latestSeq: action.seq,
        document: nextDoc,
        auditSelection: syncAuditSelectionWithJob(
          action.auditSelection ?? state.auditSelection,
          action.job,
          action.document.revision.revisionId
        ),
        job: action.job,
        trackedJobId: action.job.job.jobId,
        jobPollUrl:
          action.pollUrl ??
          normalizeSameOriginLocation(action.job.jobUrl) ??
          action.job.location ??
          state.jobPollUrl,
        cancelUrl: normalizeSameOriginLocation(action.job.cancelUrl) ?? state.cancelUrl,
        loadError: undefined,
        pollError: undefined,
        actionError: undefined,
        conflictNotice: undefined,
      };
    }

    case 'MUTATE_STARTED': {
      if (action.projectId !== state.projectId) return state;
      const mutationId = action.mutationId ?? state.latestMutationId + 1;
      if (mutationId <= state.latestMutationId) return state;
      const nextEpoch =
        action.selectionEpoch !== undefined && action.selectionEpoch >= state.selectionEpoch
          ? action.selectionEpoch
          : state.selectionEpoch;
      const nextSeq =
        action.seq !== undefined ? Math.max(state.latestSeq, action.seq) : state.latestSeq;
      return {
        ...state,
        busy: true,
        activeMutationId: mutationId,
        activeMutationKind: action.kind,
        activeMutationTargetJobId: action.targetJobId,
        activeMutationCanSelect: !state.pendingSelectionJobId,
        latestMutationId: mutationId,
        selectionEpoch: nextEpoch,
        latestSeq: nextSeq,
        actionError: undefined,
      };
    }

    case 'MUTATE_SUCCEEDED': {
      if (action.projectId !== state.projectId || isStaleMutationSettlement(state, action)) {
        return state;
      }
      const applyToSelection =
        action.kind === 'cancel'
          ? state.job?.job.jobId === action.job.job.jobId
          : canSelectMutationResult(state, action);

      const nextMutationId =
        action.mutationId !== undefined
          ? Math.max(state.latestMutationId, action.mutationId)
          : state.latestMutationId;

      if (!applyToSelection) {
        // Reconcile the operation in the job list without replacing the
        // committed job's workspace snapshot, evidence or polling URLs.
        return {
          ...state,
          ...recordUnselectedJob(state, action.job),
          busy: false,
          activeMutationId: undefined,
          activeMutationKind: undefined,
          activeMutationTargetJobId: undefined,
          activeMutationCanSelect: undefined,
          latestMutationId: nextMutationId,
          pollResumeNonce: state.pollResumeNonce + 1,
        };
      }

      const epoch = Math.max(state.selectionEpoch, action.selectionEpoch ?? state.selectionEpoch);
      const seq = Math.max(state.latestSeq, action.seq ?? state.latestSeq);
      const acceptJob = shouldAcceptJobUpdate(state.job, action.job);
      const nextJob = acceptJob ? action.job : state.job;
      const sameJob = nextJob?.job.jobId === state.job?.job.jobId;
      const baseDoc = action.document ?? state.document;
      return {
        ...state,
        busy: false,
        activeMutationId: undefined,
        activeMutationKind: undefined,
        activeMutationTargetJobId: undefined,
        activeMutationCanSelect: undefined,
        latestMutationId: nextMutationId,
        latestSeq: seq,
        selectionEpoch: epoch,
        document: acceptJob && baseDoc ? applyJobCoverageToDocument(baseDoc, action.job) : state.document,
        auditSelection: acceptJob ? syncAuditSelectionWithJob(
          action.auditSelection ?? state.auditSelection, action.job, baseDoc?.revision.revisionId,
        ) : state.auditSelection,
        job: nextJob,
        trackedJobId: nextJob?.job.jobId ?? action.job.job.jobId,
        jobPollUrl:
          (acceptJob ? action.pollUrl : state.jobPollUrl) ??
          normalizeSameOriginLocation(nextJob?.jobUrl) ??
          nextJob?.location ??
          (sameJob ? state.jobPollUrl : undefined),
        cancelUrl:
          normalizeSameOriginLocation(nextJob?.cancelUrl) ??
          (acceptJob ? action.cancelUrl : undefined) ??
          (sameJob ? state.cancelUrl : undefined),
        actionError: undefined,
        pollError: undefined,
        conflictNotice: undefined,
        pollResumeNonce: state.pollResumeNonce + 1,
      };
    }

    case 'MUTATE_FAILED': {
      if (action.projectId !== state.projectId || isStaleMutationSettlement(state, action)) {
        return state;
      }
      const nextMutationId =
        action.mutationId !== undefined
          ? Math.max(state.latestMutationId, action.mutationId)
          : state.latestMutationId;
      const startedEpoch = action.startedSelectionEpoch ?? action.selectionEpoch;
      const selectionMovedAway =
        startedEpoch !== undefined && startedEpoch < state.selectionEpoch;
      return {
        ...state,
        busy: false,
        activeMutationId: undefined,
        activeMutationKind: undefined,
        activeMutationTargetJobId: undefined,
        activeMutationCanSelect: undefined,
        latestMutationId: nextMutationId,
        latestSeq: selectionMovedAway
          ? state.latestSeq
          : Math.max(state.latestSeq, action.seq ?? state.latestSeq),
        selectionEpoch: selectionMovedAway
          ? state.selectionEpoch
          : Math.max(state.selectionEpoch, action.selectionEpoch ?? state.selectionEpoch),
        actionError: action.message,
        conflictNotice: action.conflict ?? state.conflictNotice,
        pollResumeNonce: state.pollResumeNonce + 1,
      };
    }

    case 'ACTIVE_CONFLICT_ATTACHED': {
      if (action.projectId !== state.projectId || isStaleMutationSettlement(state, action)) {
        return state;
      }
      const nextMutationId =
        action.mutationId !== undefined
          ? Math.max(state.latestMutationId, action.mutationId)
          : state.latestMutationId;
      const applyToSelection = canSelectMutationResult(state, action);
      const pollUrl =
        action.pollUrl ??
        normalizeSameOriginLocation(action.job.jobUrl) ??
        action.job.location;
      const conflictNotice: ConflictNotice = {
        code: 'active_job_conflict',
        message: action.message,
        activeJobId: action.job.job.jobId,
        activeJobUrl: pollUrl,
      };

      if (!applyToSelection) {
        return {
          ...state,
          ...recordUnselectedJob(state, action.job),
          busy: false,
          activeMutationId: undefined,
          activeMutationKind: undefined,
          activeMutationTargetJobId: undefined,
          activeMutationCanSelect: undefined,
          latestMutationId: nextMutationId,
          conflictNotice,
          pollResumeNonce: state.pollResumeNonce + 1,
        };
      }

      const epoch = Math.max(state.selectionEpoch, action.selectionEpoch ?? state.selectionEpoch);
      const seq = Math.max(state.latestSeq, action.seq ?? state.latestSeq);
      return {
        ...state,
        busy: false,
        activeMutationId: undefined,
        activeMutationKind: undefined,
        activeMutationTargetJobId: undefined,
        activeMutationCanSelect: undefined,
        latestMutationId: nextMutationId,
        latestSeq: seq,
        selectionEpoch: epoch,
        document: state.document ? applyJobCoverageToDocument(state.document, action.job) : undefined,
        auditSelection: syncAuditSelectionWithJob(state.auditSelection, action.job),
        job: action.job,
        trackedJobId: action.job.job.jobId,
        jobPollUrl: pollUrl,
        cancelUrl: normalizeSameOriginLocation(action.job.cancelUrl) ?? action.cancelUrl,
        actionError: undefined,
        pollError: undefined,
        conflictNotice,
        pollResumeNonce: state.pollResumeNonce + 1,
      };
    }

    case 'DISMISS_CONFLICT_NOTICE':
      if (action.projectId !== state.projectId) return state;
      return {
        ...state,
        conflictNotice: undefined,
      };

    case 'SELECT_JOB_STARTED':
      if (action.projectId !== state.projectId || action.selectionEpoch <= state.selectionEpoch) {
        return state;
      }
      return {
        ...state,
        pendingSelectionJobId: action.jobId,
        selectionEpoch: action.selectionEpoch,
        latestSeq: Math.max(state.latestSeq, action.seq),
      };

    case 'SELECT_JOB': {
      const epoch = action.selectionEpoch ?? state.selectionEpoch;
      const seq = action.seq ?? state.latestSeq;
      if (
        action.projectId !== state.projectId ||
        epoch < state.selectionEpoch ||
        (state.pendingSelectionJobId
          ? epoch !== state.selectionEpoch || state.pendingSelectionJobId !== action.job.job.jobId
          : seq < state.latestSeq)
      ) {
        return state;
      }
      const nextDoc = state.document
        ? applyJobCoverageToDocument(state.document, action.job)
        : undefined;
      return {
        ...state,
        latestSeq: Math.max(state.latestSeq, seq),
        selectionEpoch: epoch,
        pendingSelectionJobId: undefined,
        document: nextDoc,
        auditSelection: syncAuditSelectionWithJob(state.auditSelection, action.job),
        job: action.job,
        trackedJobId: action.job.job.jobId,
        jobPollUrl:
          action.pollUrl ??
          normalizeSameOriginLocation(action.job.jobUrl) ??
          action.job.location,
        cancelUrl: action.cancelUrl ?? normalizeSameOriginLocation(action.job.cancelUrl),
        actionError: undefined,
        pollError: undefined,
        conflictNotice: undefined,
      };
    }

    case 'SELECT_JOB_FAILED': {
      const epoch = action.selectionEpoch ?? state.selectionEpoch;
      const seq = action.seq ?? state.latestSeq;
      if (
        action.projectId !== state.projectId ||
        epoch < state.selectionEpoch ||
        (state.pendingSelectionJobId ? epoch !== state.selectionEpoch : seq < state.latestSeq)
      ) {
        return state;
      }
      return {
        ...state,
        latestSeq: Math.max(state.latestSeq, seq),
        selectionEpoch: epoch,
        pendingSelectionJobId: undefined,
        actionError: action.message,
        pollResumeNonce: state.pollResumeNonce + 1,
      };
    }

    case 'RESUME_POLLING': {
      if (action.projectId !== state.projectId) return state;
      if (action.selectionEpoch !== undefined && action.selectionEpoch < state.selectionEpoch) {
        return state;
      }
      return {
        ...state,
        pendingSelectionJobId: undefined,
        selectionEpoch: action.selectionEpoch ?? state.selectionEpoch,
        latestSeq:
          action.seq !== undefined ? Math.max(state.latestSeq, action.seq) : state.latestSeq,
        pollResumeNonce: state.pollResumeNonce + 1,
      };
    }
  }
}

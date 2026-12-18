import { describe, expect, it } from 'vitest';
import type { ProjectJobRecord } from '@/lib/project';
import type { JobResponse } from '../api';
import {
  createInitialSessionState,
  projectSessionReducer,
} from '../session-state';
import { getValidatedMockEcommerceWorkspace } from './fixtures/mock-ecommerce-workspace';

function makeJobResponse(
  baseJob: ProjectJobRecord,
  jobId: string,
  status: ProjectJobRecord['status'],
  completedAt: string,
  finishedCount = 5
): JobResponse {
  const rev = baseJob.lockedRevisionId;
  const pageIds = [
    'page_home',
    'page_products',
    'page_product_detail',
    'page_cart',
    'page_checkout',
  ];
  const pages: JobResponse['pages'] = pageIds.map((pageId, idx) => ({
    pageId,
    status: idx < finishedCount ? 'completed' : status === 'cancelled' ? 'cancelled' : 'running',
    attemptCount: idx < finishedCount ? 1 : 0,
    checkpoint: idx < finishedCount ? { jobId, revisionId: rev, completedAt } : undefined,
    resultsUrl:
      idx < finishedCount
        ? `/api/projects/${baseJob.ownership.projectId}/jobs/${jobId}/results/${pageId}`
        : undefined,
  }));
  return {
    job: {
      ...baseJob,
      jobId,
      status,
      completedAt: status === 'queued' || status === 'running' ? undefined : completedAt,
    },
    jobUrl: `/api/projects/${baseJob.ownership.projectId}/jobs/${jobId}`,
    cancelUrl: `/api/projects/${baseJob.ownership.projectId}/jobs/${jobId}/cancel`,
    progress: {
      totalPages: pages.length,
      finishedPages: finishedCount,
      percent: Math.floor((finishedCount * 100) / pages.length),
    },
    pages,
  };
}

describe('HIGH-01 & HIGH-02 synchronization regressions', () => {
  it('HIGH-01a: RESUME_POLLING synchronizes selectionEpoch so subsequent progress and terminal polling updates are accepted', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const baseJob = doc.jobs[0];

    const running1 = makeJobResponse(baseJob, 'job_active', 'running', '2026-12-18T10:00:00.000Z', 1);
    const running3 = makeJobResponse(baseJob, 'job_active', 'running', '2026-12-18T10:00:10.000Z', 3);
    const completed5 = makeJobResponse(baseJob, 'job_active', 'completed', '2026-12-18T10:00:20.000Z', 5);

    let state = projectSessionReducer(createInitialSessionState(projectId, 'job_active'), {
      type: 'LOAD_SUCCEEDED',
      seq: 1,
      selectionEpoch: 0,
      projectId,
      document: doc,
      job: running1,
      reconciledPendingKey: false,
      clearActionError: false,
    });

    // User started switching to another job (in-flight epoch 1), then reselected active job (advancing to epoch 2, seq 2)
    state = projectSessionReducer(state, {
      type: 'RESUME_POLLING',
      projectId,
      selectionEpoch: 2,
      seq: 2,
    } as Parameters<typeof projectSessionReducer>[1]);

    expect(state.selectionEpoch).toBe(2);

    // Poll emitted from the resumed effect at epoch 2 MUST be accepted
    state = projectSessionReducer(state, {
      type: 'POLL_SUCCEEDED',
      seq: 3,
      selectionEpoch: 2,
      projectId,
      job: running3,
    });
    expect(state.job?.progress.finishedPages).toBe(3);

    // Terminal sync at epoch 2 MUST transition job to completed
    state = projectSessionReducer(state, {
      type: 'TERMINAL_SYNC_SUCCEEDED',
      seq: 4,
      selectionEpoch: 2,
      projectId,
      document: doc,
      job: completed5,
    });
    expect(state.job?.job.status).toBe('completed');
    expect(state.job?.progress.finishedPages).toBe(5);
  });

  it('HIGH-01b: aborted SELECT_JOB from an older epoch still cannot overwrite a newer RESUME_POLLING selection', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const baseJob = doc.jobs[0];
    const activeJob = makeJobResponse(baseJob, 'job_active', 'running', '2026-12-18T10:00:00.000Z', 1);
    const otherJob = makeJobResponse(baseJob, 'job_other', 'completed', '2026-12-18T09:50:00.000Z', 5);

    let state = projectSessionReducer(createInitialSessionState(projectId, 'job_active'), {
      type: 'LOAD_SUCCEEDED',
      seq: 1,
      selectionEpoch: 0,
      projectId,
      document: doc,
      job: activeJob,
      reconciledPendingKey: false,
      clearActionError: false,
    });

    state = projectSessionReducer(state, {
      type: 'RESUME_POLLING',
      projectId,
      selectionEpoch: 2,
      seq: 3,
    } as Parameters<typeof projectSessionReducer>[1]);

    // Late SELECT_JOB from aborted epoch 1 arrives after RESUME_POLLING at epoch 2 -> must be ignored
    state = projectSessionReducer(state, {
      type: 'SELECT_JOB',
      projectId,
      job: otherJob,
      seq: 2,
      selectionEpoch: 1,
    });

    expect(state.trackedJobId).toBe('job_active');
    expect(state.job?.job.jobId).toBe('job_active');
  });

  it('HIGH-02a: switching jobs during cancellation clears busy, updates cancelled job record, and keeps new selection', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const baseJob = doc.jobs[0];

    const jobA = makeJobResponse(baseJob, 'job_a', 'running', '2026-12-18T10:00:00.000Z', 1);
    const jobACancelled = makeJobResponse(baseJob, 'job_a', 'cancelled', '2026-12-18T10:00:05.000Z', 1);
    const jobB = makeJobResponse(baseJob, 'job_b', 'completed', '2026-12-18T09:55:00.000Z', 5);

    let state = projectSessionReducer(createInitialSessionState(projectId, 'job_a'), {
      type: 'LOAD_SUCCEEDED',
      seq: 1,
      selectionEpoch: 0,
      projectId,
      document: { ...doc, jobs: [jobB.job, jobA.job] },
      job: jobA,
      reconciledPendingKey: false,
      clearActionError: false,
    });

    state = projectSessionReducer(state, {
      type: 'MUTATE_STARTED',
      projectId,
      mutationId: 1,
      kind: 'cancel',
      targetJobId: 'job_a',
      selectionEpoch: 0,
      seq: 2,
    } as Parameters<typeof projectSessionReducer>[1]);
    expect(state.busy).toBe(true);

    // User switches to job_b while cancel on job_a is still in flight
    state = projectSessionReducer(state, {
      type: 'SELECT_JOB',
      projectId,
      job: jobB,
      selectionEpoch: 1,
      seq: 3,
    });
    expect(state.trackedJobId).toBe('job_b');
    expect(state.busy).toBe(true);

    // Cancel settles later with startedSelectionEpoch 0 (< state.selectionEpoch 1)
    const prevNonce = state.pollResumeNonce;
    state = projectSessionReducer(state, {
      type: 'MUTATE_SUCCEEDED',
      projectId,
      mutationId: 1,
      kind: 'cancel',
      startedSelectionEpoch: 0,
      selectionEpoch: 0,
      seq: 2,
      job: jobACancelled,
    } as Parameters<typeof projectSessionReducer>[1]);

    expect(state.busy).toBe(false);
    expect(state.trackedJobId).toBe('job_b');
    expect(state.job?.job.jobId).toBe('job_b');
    expect(state.document?.jobs.find((j) => j.jobId === 'job_a')?.status).toBe('cancelled');
    expect(state.pollResumeNonce).toBe(prevNonce + 1);
  });

  it('HIGH-02b: switching jobs during failed cancellation clears busy, surfaces error, and preserves new selection', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const baseJob = doc.jobs[0];

    const jobA = makeJobResponse(baseJob, 'job_a', 'running', '2026-12-18T10:00:00.000Z', 1);
    const jobB = makeJobResponse(baseJob, 'job_b', 'running', '2026-12-18T10:01:00.000Z', 2);

    let state = projectSessionReducer(createInitialSessionState(projectId, 'job_a'), {
      type: 'LOAD_SUCCEEDED',
      seq: 1,
      selectionEpoch: 0,
      projectId,
      document: { ...doc, jobs: [jobA.job, jobB.job] },
      job: jobA,
      reconciledPendingKey: false,
      clearActionError: false,
    });

    state = projectSessionReducer(state, {
      type: 'MUTATE_STARTED',
      projectId,
      mutationId: 1,
      kind: 'cancel',
      targetJobId: 'job_a',
      selectionEpoch: 0,
      seq: 2,
    } as Parameters<typeof projectSessionReducer>[1]);

    state = projectSessionReducer(state, {
      type: 'SELECT_JOB',
      projectId,
      job: jobB,
      selectionEpoch: 1,
      seq: 3,
    });

    const prevNonce = state.pollResumeNonce;
    state = projectSessionReducer(state, {
      type: 'MUTATE_FAILED',
      projectId,
      mutationId: 1,
      kind: 'cancel',
      startedSelectionEpoch: 0,
      selectionEpoch: 0,
      seq: 2,
      message: 'Cancel request timed out.',
    } as Parameters<typeof projectSessionReducer>[1]);

    expect(state.busy).toBe(false);
    expect(state.trackedJobId).toBe('job_b');
    expect(state.job?.job.jobId).toBe('job_b');
    expect(state.actionError).toBe('Cancel request timed out.');
    expect(state.pollResumeNonce).toBe(prevNonce + 1);
  });

  it('HIGH-02c: switching jobs during start submission clears busy, merges submitted job, and preserves selected job', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const baseJob = doc.jobs[0];

    const jobOld = makeJobResponse(baseJob, 'job_old', 'completed', '2026-12-18T09:50:00.000Z', 5);
    const jobOther = makeJobResponse(baseJob, 'job_other', 'completed', '2026-12-18T09:55:00.000Z', 5);
    const jobNew = makeJobResponse(baseJob, 'job_new', 'queued', '2026-12-18T10:02:00.000Z', 0);

    let state = projectSessionReducer(createInitialSessionState(projectId, 'job_old'), {
      type: 'LOAD_SUCCEEDED',
      seq: 1,
      selectionEpoch: 0,
      projectId,
      document: { ...doc, jobs: [jobOld.job, jobOther.job] },
      job: jobOld,
      reconciledPendingKey: false,
      clearActionError: false,
    });

    state = projectSessionReducer(state, {
      type: 'MUTATE_STARTED',
      projectId,
      mutationId: 1,
      kind: 'start',
      selectionEpoch: 1,
      seq: 2,
    } as Parameters<typeof projectSessionReducer>[1]);

    // User switches to job_other while POST /jobs is still pending
    state = projectSessionReducer(state, {
      type: 'SELECT_JOB',
      projectId,
      job: jobOther,
      selectionEpoch: 2,
      seq: 3,
    });

    const prevNonce = state.pollResumeNonce;
    state = projectSessionReducer(state, {
      type: 'MUTATE_SUCCEEDED',
      projectId,
      mutationId: 1,
      kind: 'start',
      startedSelectionEpoch: 1,
      selectionEpoch: 1,
      seq: 2,
      job: jobNew,
    } as Parameters<typeof projectSessionReducer>[1]);

    expect(state.busy).toBe(false);
    expect(state.trackedJobId).toBe('job_other');
    expect(state.job?.job.jobId).toBe('job_other');
    expect(state.document?.jobs.some((j) => j.jobId === 'job_new')).toBe(true);
    expect(state.auditSelection?.activeJobId).toBe('job_new');
    expect(state.pollResumeNonce).toBe(prevNonce + 1);
  });

  it('HIGH-02d: switching jobs during 409 active_job_conflict clears busy, preserves selected job, and exposes conflict notice', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const baseJob = doc.jobs[0];

    const jobOld = makeJobResponse(baseJob, 'job_old', 'completed', '2026-12-18T09:50:00.000Z', 5);
    const jobOther = makeJobResponse(baseJob, 'job_other', 'completed', '2026-12-18T09:55:00.000Z', 5);
    const jobRunningElsewhere = makeJobResponse(
      baseJob,
      'job_active_conflict',
      'running',
      '2026-12-18T10:02:00.000Z',
      1
    );

    let state = projectSessionReducer(createInitialSessionState(projectId, 'job_old'), {
      type: 'LOAD_SUCCEEDED',
      seq: 1,
      selectionEpoch: 0,
      projectId,
      document: { ...doc, jobs: [jobOld.job, jobOther.job] },
      job: jobOld,
      reconciledPendingKey: false,
      clearActionError: false,
    });

    state = projectSessionReducer(state, {
      type: 'MUTATE_STARTED',
      projectId,
      mutationId: 1,
      kind: 'start',
      selectionEpoch: 1,
      seq: 2,
    } as Parameters<typeof projectSessionReducer>[1]);

    state = projectSessionReducer(state, {
      type: 'SELECT_JOB',
      projectId,
      job: jobOther,
      selectionEpoch: 2,
      seq: 3,
    });

    state = projectSessionReducer(state, {
      type: 'ACTIVE_CONFLICT_ATTACHED',
      projectId,
      mutationId: 1,
      startedSelectionEpoch: 1,
      selectionEpoch: 1,
      seq: 2,
      job: jobRunningElsewhere,
      message: 'An audit is already active.',
    } as Parameters<typeof projectSessionReducer>[1]);

    expect(state.busy).toBe(false);
    expect(state.trackedJobId).toBe('job_other');
    expect(state.job?.job.jobId).toBe('job_other');
    expect(state.conflictNotice?.activeJobId).toBe('job_active_conflict');
  });

  it('HIGH-02e: LOAD_SUCCEEDED with higher seq does not drop active mutation completion, and stale mutationId cannot clear newer mutation', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const baseJob = doc.jobs[0];

    const jobOld = makeJobResponse(baseJob, 'job_old', 'completed', '2026-12-18T09:50:00.000Z', 5);
    const jobNew = makeJobResponse(baseJob, 'job_new', 'running', '2026-12-18T10:02:00.000Z', 1);

    let state = projectSessionReducer(createInitialSessionState(projectId, 'job_old'), {
      type: 'LOAD_SUCCEEDED',
      seq: 1,
      selectionEpoch: 0,
      projectId,
      document: { ...doc, jobs: [jobOld.job] },
      job: jobOld,
      reconciledPendingKey: false,
      clearActionError: false,
    });

    // Mutation 1 starts at seq 2
    state = projectSessionReducer(state, {
      type: 'MUTATE_STARTED',
      projectId,
      mutationId: 1,
      kind: 'start',
      selectionEpoch: 1,
      seq: 2,
    } as Parameters<typeof projectSessionReducer>[1]);

    // Overlapping workspace load arrives with seq 5 while mutation 1 is still in flight
    state = projectSessionReducer(state, {
      type: 'LOAD_SUCCEEDED',
      seq: 5,
      selectionEpoch: 1,
      projectId,
      document: { ...doc, jobs: [jobOld.job] },
      job: jobOld,
      reconciledPendingKey: false,
      clearActionError: false,
    });
    expect(state.busy).toBe(true);

    // Mutation 1 completes with its starting seq 2 (< state.latestSeq 5) -> MUST still release busy and apply
    state = projectSessionReducer(state, {
      type: 'MUTATE_SUCCEEDED',
      projectId,
      mutationId: 1,
      kind: 'start',
      startedSelectionEpoch: 1,
      selectionEpoch: 1,
      seq: 2,
      job: jobNew,
    } as Parameters<typeof projectSessionReducer>[1]);
    expect(state.busy).toBe(false);
    expect(state.trackedJobId).toBe('job_new');

    // Mutation 2 starts -> stale settlement for mutation 1 MUST be ignored and keep busy=true for mutation 2
    state = projectSessionReducer(state, {
      type: 'MUTATE_STARTED',
      projectId,
      mutationId: 2,
      kind: 'cancel',
      targetJobId: 'job_new',
      selectionEpoch: 1,
      seq: 6,
    } as Parameters<typeof projectSessionReducer>[1]);

    state = projectSessionReducer(state, {
      type: 'MUTATE_FAILED',
      projectId,
      mutationId: 1,
      kind: 'start',
      startedSelectionEpoch: 1,
      selectionEpoch: 1,
      seq: 2,
      message: 'Stale error from mutation 1',
    } as Parameters<typeof projectSessionReducer>[1]);

    expect(state.busy).toBe(true);
    expect(state.actionError).toBeUndefined();
  });

  it('ignores every stale settlement while a newer mutation owns the busy state', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const job = makeJobResponse(doc.jobs[0], 'job_earlier', 'running', '2026-12-18T10:02:00.000Z', 1);
    const state = projectSessionReducer(createInitialSessionState(projectId), {
      type: 'MUTATE_STARTED', projectId, mutationId: 2, kind: 'start', selectionEpoch: 2, seq: 2,
    });
    const stale = { projectId, mutationId: 1, selectionEpoch: 1, seq: 1 };
    expect(projectSessionReducer(state, { ...stale, type: 'MUTATE_SUCCEEDED', job })).toBe(state);
    expect(projectSessionReducer(state, {
      ...stale, type: 'ACTIVE_CONFLICT_ATTACHED', job, message: 'Earlier operation conflict',
    })).toBe(state);
    expect(projectSessionReducer(state, {
      ...stale, type: 'MUTATE_FAILED', message: 'Earlier operation failed',
    })).toBe(state);
    expect(projectSessionReducer(state, {
      type: 'MUTATE_FAILED', projectId, message: 'No mutation ownership',
    })).toBe(state);

    const settlement = {
      type: 'MUTATE_SUCCEEDED' as const, projectId, mutationId: 2, selectionEpoch: 2, seq: 2, job,
    };
    const settled = projectSessionReducer(state, settlement);
    expect(settled.busy).toBe(false);
    expect(settled.job).toBe(job);
    expect(projectSessionReducer(settled, settlement)).toBe(settled);
  });
});

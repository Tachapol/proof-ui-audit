import { describe, expect, it } from 'vitest';
import type { AuditCheckpoint, ProjectJobRecord } from '@/lib/project';
import type { JobResponse } from '../api';
import {
  bindEvidenceRecordsToCheckpoint,
  createInitialSessionState,
  matchesAuditCheckpoint,
  pickDeterministicFallbackJob,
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
    status: idx < finishedCount ? 'completed' : 'running',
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

describe('H3/M1 & H3/M2 Blocker Reproduction & Regressions', () => {
  it('Blocker B: delayed LOAD_SUCCEEDED cannot clobber a newer user SELECT_JOB or submission', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const baseJob = doc.jobs[0];
    const job1 = makeJobResponse(baseJob, 'job_1', 'completed', '2026-12-17T10:00:00.000Z');
    const job2 = makeJobResponse(baseJob, 'job_2', 'completed', '2026-12-17T10:05:00.000Z');

    const initial = createInitialSessionState(projectId, 'job_1');

    // User switches to job_2 (advances selection epoch / seq)
    const afterSelect2 = projectSessionReducer(initial, {
      type: 'SELECT_JOB',
      projectId,
      job: job2,
      seq: 2,
      selectionEpoch: 1,
    } as Parameters<typeof projectSessionReducer>[1]);

    expect(afterSelect2.trackedJobId).toBe('job_2');

    // Earlier load (seq 1, selectionEpoch 0) completes late with job_1 -> MUST be discarded
    const afterDelayedLoad = projectSessionReducer(afterSelect2, {
      type: 'LOAD_SUCCEEDED',
      seq: 1,
      selectionEpoch: 0,
      projectId,
      document: doc,
      job: job1,
      reconciledPendingKey: false,
      clearActionError: false,
    } as Parameters<typeof projectSessionReducer>[1]);

    expect(afterDelayedLoad.trackedJobId).toBe('job_2');
    expect(afterDelayedLoad.job?.job.jobId).toBe('job_2');
  });

  it('Blocker C: failed SELECT_JOB keeps active job and increments pollResumeNonce so polling resumes', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const baseJob = doc.jobs[0];
    const activeJob = makeJobResponse(baseJob, 'job_running', 'running', '2026-12-17T10:00:00.000Z', 1);

    const state1 = projectSessionReducer(createInitialSessionState(projectId), {
      type: 'MUTATE_SUCCEEDED',
      projectId,
      job: activeJob,
    });
    const prevNonce = (state1 as { pollResumeNonce?: number }).pollResumeNonce ?? 0;

    // Dispatch SELECT_JOB_FAILED (does not exist on untouched e79703a -> prevNonce check catches it)
    const afterFailedSwitch = projectSessionReducer(state1, {
      type: 'SELECT_JOB_FAILED',
      projectId,
      seq: 2,
      selectionEpoch: 1,
      message: 'Failed to load job_other',
    } as Parameters<typeof projectSessionReducer>[1]);

    expect(afterFailedSwitch.trackedJobId).toBe('job_running');
    expect(afterFailedSwitch.actionError).toBe('Failed to load job_other');
    expect((afterFailedSwitch as { pollResumeNonce?: number }).pollResumeNonce).toBe(
      prevNonce + 1
    );
  });

  it('Blocker D: reconciled pendingKey recovers newly submitted job even when prior job is selected', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const rev = doc.revision.revisionId;
    const baseJob = doc.jobs[0];
    const jobs: ProjectJobRecord[] = [
      {
        ...baseJob,
        jobId: 'job_prior_1',
        status: 'completed',
        lockedRevisionId: rev,
        createdAt: '2026-12-17T09:00:00.000Z',
      },
      {
        ...baseJob,
        jobId: 'job_recovered_2',
        status: 'queued',
        lockedRevisionId: rev,
        idempotencyKey: 'lost_submit_key_1234',
        createdAt: '2026-12-17T09:05:00.000Z',
      },
    ];

    const chosen = pickDeterministicFallbackJob(jobs, ['job_prior_1'], {
      revisionId: rev,
      reconciledJobId: 'job_recovered_2',
    } as Parameters<typeof pickDeterministicFallbackJob>[2]);

    expect(chosen?.jobId).toBe('job_recovered_2');
  });

  it('Blocker B2: stale POLL_SUCCEEDED from previous selectionEpoch is rejected even if trackedJobId briefly matches', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const baseJob = doc.jobs[0];
    const running1 = makeJobResponse(baseJob, 'job_running', 'running', '2026-12-17T10:00:00.000Z', 1);
    const otherJob = makeJobResponse(baseJob, 'job_other', 'completed', '2026-12-17T10:02:00.000Z', 5);

    let state = projectSessionReducer(createInitialSessionState(projectId), {
      type: 'MUTATE_SUCCEEDED',
      projectId,
      job: running1,
      seq: 1,
      selectionEpoch: 0,
    } as Parameters<typeof projectSessionReducer>[1]);

    // Switch away (epoch 1) and back to job_running (epoch 2), while epoch 0 poll with stale seq finishes
    state = projectSessionReducer(state, {
      type: 'SELECT_JOB',
      projectId,
      job: otherJob,
      seq: 2,
      selectionEpoch: 1,
    } as Parameters<typeof projectSessionReducer>[1]);

    state = projectSessionReducer(state, {
      type: 'SELECT_JOB',
      projectId,
      job: makeJobResponse(baseJob, 'job_running', 'running', '2026-12-17T10:00:00.000Z', 3),
      seq: 3,
      selectionEpoch: 2,
    } as Parameters<typeof projectSessionReducer>[1]);

    // Poll from epoch 0 carries finishedCount = 4 (higher count!) -> epoch check must reject it
    const stalePoll = makeJobResponse(baseJob, 'job_running', 'running', '2026-12-17T10:00:00.000Z', 4);
    const afterStalePoll = projectSessionReducer(state, {
      type: 'POLL_SUCCEEDED',
      seq: 4,
      selectionEpoch: 0,
      projectId,
      job: stalePoll,
    } as Parameters<typeof projectSessionReducer>[1]);

    expect(afterStalePoll.job?.progress.finishedPages).toBe(3);
  });

  it('Blocker A: binds evidence strictly to (jobId, revisionId, completedAt), refuses stale records, and rejects mismatches', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const rev = doc.revision.revisionId;
    const cp1: AuditCheckpoint = {
      jobId: 'job_1',
      revisionId: rev,
      completedAt: '2026-12-17T10:00:00.000Z',
    };
    const cp2: AuditCheckpoint = {
      jobId: 'job_2',
      revisionId: rev,
      completedAt: '2026-12-17T10:05:00.000Z',
    };

    expect(matchesAuditCheckpoint(cp1, cp1)).toBe(true);
    expect(matchesAuditCheckpoint(cp1, cp2)).toBe(false);
    expect(
      matchesAuditCheckpoint({ ...cp1, completedAt: '2026-12-17T10:00:01.000Z' }, cp1)
    ).toBe(false);

    const staleRecords = doc.evidence
      .filter((e) => e.pageId === 'page_home')
      .map((e) => ({ ...e, auditCheckpoint: cp1 }));

    // Retained mode expecting cp2 while workspace only has cp1 -> MUST request immutable checkpoint fetch
    const mismatchRes = bindEvidenceRecordsToCheckpoint({
      projectId,
      pageId: 'page_home',
      provenanceMode: 'retained_previous_evidence',
      expectedCheckpoint: cp2,
      workspaceEvidence: staleRecords,
    });
    expect(mismatchRes).toEqual({
      status: 'needs_checkpoint_fetch',
      fetchUrl: `/api/projects/${projectId}/jobs/job_2/results/page_home`,
      expectedCheckpoint: cp2,
    });

    // Rejects PageResult returning stale cp1 evidence when cp2 is expected
    const rejectedPageResult = bindEvidenceRecordsToCheckpoint({
      projectId,
      pageId: 'page_home',
      provenanceMode: 'retained_previous_evidence',
      expectedCheckpoint: cp2,
      workspaceEvidence: staleRecords,
      pageResult: {
        pageId: 'page_home',
        summary: {
          totalPassed: 1,
          totalFailed: 0,
          totalNeedsReview: 0,
          totalNotApplicable: 0,
          totalMetrics: 1,
          passRate: 100,
          ux: { passed: 1, total: 1 },
          ui: { passed: 0, total: 0 },
          pillars: [],
          items: [],
          priorityList: [],
        },
        coverage: doc.graph.pages[0].coverage,
        checkpoint: cp1,
        evidence: staleRecords,
      },
    });
    expect(rejectedPageResult.status).toBe('unavailable');

    // Accepts exact matching cp2 records cleanly
    const freshRecords = staleRecords.map((e) => ({ ...e, auditCheckpoint: cp2 }));
    const validRes = bindEvidenceRecordsToCheckpoint({
      projectId,
      pageId: 'page_home',
      provenanceMode: 'retained_previous_evidence',
      expectedCheckpoint: cp2,
      workspaceEvidence: freshRecords,
    });
    expect(validRes.status).toBe('bound');
    if (validRes.status === 'bound') {
      expect(validRes.records).toHaveLength(freshRecords.length);
      expect(validRes.isLegacyUnknownProvenance).toBe(false);
    }
  });
});

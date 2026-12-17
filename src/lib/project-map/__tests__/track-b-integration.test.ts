import { describe, expect, it, vi } from 'vitest';
import type { AuditCheckpoint, EvidenceRecord, ProjectJobRecord } from '@/lib/project';
import {
  assertJobResponse,
  assertPageResultResponse,
  assertWorkspaceResponse,
  jobCheckpointFingerprint,
  postProjectJob,
  ProjectRequestError,
  type AuditSelection,
  type JobResponse,
} from '../api';
import {
  applyJobCoverageToDocument,
  createInitialSessionState,
  formatActiveJobConflictMessage,
  pickDeterministicFallbackJob,
  projectSessionReducer,
  resolveEvidenceProvenance,
} from '../session-state';
import { getValidatedMockEcommerceWorkspace } from './fixtures/mock-ecommerce-workspace';

function makeJobResponse(
  baseJob: ProjectJobRecord,
  jobId: string,
  status: ProjectJobRecord['status'],
  completedAt: string,
  pageOverrides: (Partial<JobResponse['pages'][number]> | undefined)[] = []
): JobResponse {
  const rev = baseJob.lockedRevisionId;
  const pageIds = ['page_home', 'page_products', 'page_product_detail', 'page_cart', 'page_checkout'];
  const pages: JobResponse['pages'] = pageIds.map((pageId, idx) => ({
    pageId,
    status: 'completed',
    attemptCount: 1,
    checkpoint: { jobId, revisionId: rev, completedAt },
    resultsUrl: `/api/projects/${baseJob.ownership.projectId}/jobs/${jobId}/results/${pageId}`,
    ...pageOverrides[idx],
  }));
  const finishedPages = pages.filter(
    (p) => p.status === 'completed' || p.status === 'failed' || p.status === 'cancelled' || p.status === 'skipped'
  ).length;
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
      finishedPages,
      percent: Math.floor((finishedPages * 100) / pages.length),
    },
    pages,
  };
}

describe('Phase 2.1 Track B — H3 Backend Contract Integration', () => {
  it('validates auditSelection, checkpoint, and nullable per-job evidence in API assertions', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const auditSelection: AuditSelection = {
      revisionId: doc.revision.revisionId,
      activeJobId: null,
      defaultJobId: doc.jobs[0].jobId,
    };

    const parsedWs = assertWorkspaceResponse({ project: doc, auditSelection }, doc.projectId);
    expect(parsedWs.auditSelection).toEqual(auditSelection);

    expect(() =>
      assertWorkspaceResponse(
        { project: doc, auditSelection: { revisionId: 123, activeJobId: null, defaultJobId: null } },
        doc.projectId
      )
    ).toThrow();

    const jobResp = makeJobResponse(doc.jobs[0], 'job_b1', 'completed', '2026-12-17T10:00:00.000Z');
    expect(assertJobResponse(jobResp, doc.projectId).cancelUrl).toContain('/cancel');
    expect(jobCheckpointFingerprint(jobResp)).toContain('2026-12-17T10:00:00.000Z');

    const legacyResult = assertPageResultResponse({
      pageId: 'page_home',
      summary: { totalPassed: 10, totalFailed: 0, totalNeedsReview: 0, totalNotApplicable: 0, totalMetrics: 10, passRate: 100, ux: { passed: 5, total: 5 }, ui: { passed: 5, total: 5 }, pillars: [], items: [], priorityList: [] },
      coverage: doc.graph.pages[0].coverage,
      checkpoint: null,
      evidence: null,
    });
    expect(legacyResult.checkpoint).toBeNull();
    expect(legacyResult.evidence).toBeNull();
  });

  it('parses 409 active_job_conflict (with Location and activeJobId) distinctly from 409 conflict', async () => {
    const originalFetch = globalThis.fetch;
    try {
      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 'active_job_conflict',
              message: 'An audit is already active for this project revision.',
              activeJobId: 'job_live_1',
              revisionId: 'rev_1',
            },
          }),
          {
            status: 409,
            headers: {
              'Content-Type': 'application/json',
              Location: '/api/projects/prj_1/jobs/job_live_1',
            },
          }
        )
      ) as unknown as typeof fetch;

      await expect(
        postProjectJob('prj_1', { revisionId: 'rev_1', idempotencyKey: 'key_conflict_1' })
      ).rejects.toMatchObject({
        name: 'Error',
        status: 409,
        code: 'active_job_conflict',
        activeJob: {
          jobId: 'job_live_1',
          revisionId: 'rev_1',
          url: '/api/projects/prj_1/jobs/job_live_1',
        },
      });

      try {
        await postProjectJob('prj_1', { revisionId: 'rev_1', idempotencyKey: 'key_conflict_1' });
      } catch {
        // already covered above
      }

      globalThis.fetch = vi.fn().mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            error: {
              code: 'conflict',
              message: 'Idempotency key already used for a different revision or scope.',
              activeJobId: 'job_live_1',
              revisionId: 'rev_1',
            },
          }),
          {
            status: 409,
            headers: {
              'Content-Type': 'application/json',
              Location: '/api/projects/prj_1/jobs/job_live_1',
            },
          }
        )
      ) as unknown as typeof fetch;

      let captured: unknown;
      try {
        await postProjectJob('prj_1', { revisionId: 'rev_1', idempotencyKey: 'key_scope_reuse' });
      } catch (err) {
        captured = err;
      }
      expect(captured).toBeInstanceOf(ProjectRequestError);
      expect((captured as ProjectRequestError).code).toBe('conflict');
      expect((captured as ProjectRequestError).activeJob?.jobId).toBe('job_live_1');
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  it('respects explicit current-revision selection and backend auditSelection defaults', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const baseJob = doc.jobs[0];
    const rev = doc.revision.revisionId;

    const jobs: ProjectJobRecord[] = [
      { ...baseJob, jobId: 'job_r1_old', status: 'completed', lockedRevisionId: rev, createdAt: '2026-12-17T00:00:00.000Z' },
      { ...baseJob, jobId: 'job_r1_new', status: 'completed', lockedRevisionId: rev, createdAt: '2026-12-17T00:05:00.000Z' },
      { ...baseJob, jobId: 'job_other_rev', status: 'completed', lockedRevisionId: 'rev_stale_old', createdAt: '2026-12-17T00:10:00.000Z' },
    ];

    const sel: AuditSelection = {
      revisionId: rev,
      activeJobId: null,
      defaultJobId: 'job_r1_new',
    };

    // Valid explicit job on current revision stays pinned (even after terminal)
    expect(pickDeterministicFallbackJob(jobs, ['job_r1_old'], { revisionId: rev, auditSelection: sel })?.jobId).toBe(
      'job_r1_old'
    );
    // Foreign revision or unknown jobId falls back to auditSelection.defaultJobId
    expect(pickDeterministicFallbackJob(jobs, ['job_other_rev'], { revisionId: rev, auditSelection: sel })?.jobId).toBe(
      'job_r1_new'
    );
    expect(pickDeterministicFallbackJob(jobs, ['job_missing'], { revisionId: rev, auditSelection: sel })?.jobId).toBe(
      'job_r1_new'
    );
  });

  it('classifies current_result, archived_result, retained_previous_evidence, legacy unknown provenance, and never_audited', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const rev = doc.revision.revisionId;
    const baseJob = doc.jobs[0];
    const page = doc.graph.pages[0];

    const cp1: AuditCheckpoint = { jobId: 'job_1', revisionId: rev, completedAt: '2026-12-17T10:00:00.000Z' };
    const cp2: AuditCheckpoint = { jobId: 'job_2', revisionId: rev, completedAt: '2026-12-17T10:15:00.000Z' };

    const pageWithCp2 = { ...page, latestAuditCheckpoint: cp2 };
    const job1Resp = makeJobResponse(baseJob, 'job_1', 'completed', cp1.completedAt);
    const job2Resp = makeJobResponse(baseJob, 'job_2', 'completed', cp2.completedAt);
    const pageEvidence = doc.evidence.filter((e) => e.pageId === page.pageId);

    // Current result when viewing job_2 and latestAuditCheckpoint === job_2
    const currentProv = resolveEvidenceProvenance({
      page: pageWithCp2,
      selectedJob: job2Resp,
      auditPage: job2Resp.pages[0],
      pageEvidence,
    });
    expect(currentProv).toMatchObject({
      mode: 'current_result',
      sourceJobId: 'job_2',
      revisionId: rev,
      completedAt: cp2.completedAt,
      isLegacyUnknownProvenance: false,
    });

    // Archived result when viewing job_1 while latestAuditCheckpoint === job_2
    const archivedProv = resolveEvidenceProvenance({
      page: pageWithCp2,
      selectedJob: job1Resp,
      auditPage: job1Resp.pages[0],
      pageEvidence,
    });
    expect(archivedProv).toMatchObject({
      mode: 'archived_result',
      sourceJobId: 'job_1',
      revisionId: rev,
      completedAt: cp1.completedAt,
      newerJobId: 'job_2',
      newerCompletedAt: cp2.completedAt,
      isLegacyUnknownProvenance: false,
    });

    // Retained previous evidence when job_3 cancelled before checkpointing page_home
    const job3Cancelled = makeJobResponse(
      baseJob,
      'job_3_cancel',
      'cancelled',
      '2026-12-17T10:20:00.000Z',
      [{ status: 'cancelled', checkpoint: undefined, resultsUrl: undefined }]
    );
    const retainedProv = resolveEvidenceProvenance({
      page: pageWithCp2,
      selectedJob: job3Cancelled,
      auditPage: job3Cancelled.pages[0],
      pageEvidence,
    });
    expect(retainedProv).toMatchObject({
      mode: 'retained_previous_evidence',
      sourceJobId: 'job_2',
      revisionId: rev,
      completedAt: cp2.completedAt,
      isLegacyUnknownProvenance: false,
    });

    // Legacy workspace evidence without auditCheckpoint marks unknown job provenance
    const legacyEvidence: EvidenceRecord[] = pageEvidence.map((e) => ({ ...e, auditCheckpoint: undefined }));
    const legacyProv = resolveEvidenceProvenance({
      page: { ...page, latestAuditCheckpoint: undefined },
      selectedJob: job3Cancelled,
      auditPage: job3Cancelled.pages[0],
      pageEvidence: legacyEvidence,
    });
    expect(legacyProv.mode).toBe('retained_previous_evidence');
    expect(legacyProv.isLegacyUnknownProvenance).toBe(true);
    expect(legacyProv.sourceJobId).toBeUndefined();

    // Never audited
    expect(
      resolveEvidenceProvenance({
        page: { ...page, latestAuditCheckpoint: undefined },
        selectedJob: job3Cancelled,
        auditPage: job3Cancelled.pages[0],
        pageEvidence: [],
      }).mode
    ).toBe('never_audited');
  });

  it('prevents older archived job inspection from overwriting newer page latestAuditCheckpoint & coverage', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const rev = doc.revision.revisionId;
    const baseJob = doc.jobs[0];

    const newerCp: AuditCheckpoint = { jobId: 'job_new', revisionId: rev, completedAt: '2026-12-17T12:00:00.000Z' };
    const olderCp: AuditCheckpoint = { jobId: 'job_old', revisionId: rev, completedAt: '2026-12-17T10:00:00.000Z' };

    const docWithNew = {
      ...doc,
      graph: {
        ...doc.graph,
        pages: doc.graph.pages.map((p, idx) =>
          idx === 0
            ? { ...p, coverage: { ...p.coverage, passed: 35, failed: 0 }, latestAuditCheckpoint: newerCp }
            : p
        ),
      },
    };

    const olderResp = makeJobResponse(baseJob, 'job_old', 'completed', olderCp.completedAt, [
      { coverage: { ...doc.graph.pages[0].coverage, passed: 10, failed: 5 }, checkpoint: olderCp },
    ]);

    const afterSelectOld = applyJobCoverageToDocument(docWithNew, olderResp);
    expect(afterSelectOld.graph.pages[0].latestAuditCheckpoint?.jobId).toBe('job_new');
    expect(afterSelectOld.graph.pages[0].coverage.passed).toBe(35);
  });

  it('attaches to active job on ACTIVE_CONFLICT_ATTACHED and clears notice on terminal/dismiss', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const projectId = doc.projectId;
    const running = makeJobResponse(doc.jobs[0], 'job_active_conflict', 'running', '2026-12-17T11:00:00.000Z', [
      { status: 'running', resultsUrl: undefined, checkpoint: undefined },
    ]);

    const state0 = createInitialSessionState(projectId);
    const attached = projectSessionReducer(state0, {
      type: 'ACTIVE_CONFLICT_ATTACHED',
      projectId,
      job: running,
      pollUrl: running.jobUrl,
      cancelUrl: running.cancelUrl,
      message: 'Attached to live job.',
    });

    expect(attached.trackedJobId).toBe('job_active_conflict');
    expect(attached.jobPollUrl).toBe(running.jobUrl);
    expect(attached.cancelUrl).toBe(running.cancelUrl);
    expect(attached.conflictNotice?.code).toBe('active_job_conflict');
    expect(attached.auditSelection?.activeJobId).toBe('job_active_conflict');

    const dismissed = projectSessionReducer(attached, {
      type: 'DISMISS_CONFLICT_NOTICE',
      projectId,
    });
    expect(dismissed.conflictNotice).toBeUndefined();

    const completed = makeJobResponse(doc.jobs[0], 'job_active_conflict', 'completed', '2026-12-17T11:05:00.000Z');
    const afterTerminal = projectSessionReducer(attached, {
      type: 'POLL_SUCCEEDED',
      seq: 2,
      projectId,
      job: completed,
    });
    expect(afterTerminal.conflictNotice).toBeUndefined();
    expect(afterTerminal.auditSelection?.activeJobId).toBeNull();
  });

  it('formats active_job_conflict notices with existing job ID, scope, and no-new-audit phrasing', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const baseJob = doc.jobs[0];

    const fullRun = makeJobResponse(
      { ...baseJob, scope: { targetType: 'project', pageIds: [], journeyIds: [] } },
      'job_full_1',
      'running',
      '2026-12-17T12:00:00.000Z'
    );
    const fullMsg = formatActiveJobConflictMessage(fullRun);
    expect(fullMsg).toContain('No new audit was created');
    expect(fullMsg).toContain('job_full_1');
    expect(fullMsg).toContain('full project (5 pages)');

    const subsetRun = makeJobResponse(
      { ...baseJob, scope: { targetType: 'selected_pages', pageIds: ['page_home'], journeyIds: [] } },
      'job_sub_1',
      'running',
      '2026-12-17T12:00:00.000Z'
    );
    const subsetMsg = formatActiveJobConflictMessage(subsetRun);
    expect(subsetMsg).toContain('No new audit was created');
    expect(subsetMsg).toContain('selected pages (1 page)');
  });
});

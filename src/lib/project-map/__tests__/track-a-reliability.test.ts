import { describe, expect, it } from 'vitest';
import type { EvidenceRecord, ProjectGraph, ProjectJobRecord } from '@/lib/project';
import {
  assertGraphResponse,
  assertJobResponse,
  assertPageResultResponse,
  assertProjectListResponse,
  assertWorkspaceResponse,
  jobCheckpointFingerprint,
  type JobResponse,
} from '../api';
import { buildProjectGraphIndex } from '../graph-index';
import {
  applyJobCoverageToDocument,
  countAuditOutcomes,
  createInitialSessionState,
  pickDeterministicFallbackJob,
  projectSessionReducer,
  resolveEvidenceOrigin,
} from '../session-state';
import { getValidatedMockEcommerceWorkspace } from './fixtures/mock-ecommerce-workspace';

function buildJobResponse(
  baseJob: ProjectJobRecord,
  overrides: Partial<ProjectJobRecord> = {},
  pageOverrides: (Partial<JobResponse['pages'][number]> | undefined)[] = []
): JobResponse {
  const job: ProjectJobRecord = {
    ...baseJob,
    ...overrides,
  };
  const pages: JobResponse['pages'] = [
    { pageId: 'page_home', status: 'completed', attemptCount: 1, resultsUrl: '/api/projects/p/results/page_home', ...pageOverrides[0] },
    { pageId: 'page_products', status: 'completed', attemptCount: 1, resultsUrl: '/api/projects/p/results/page_products', ...pageOverrides[1] },
    { pageId: 'page_product_detail', status: 'pending', attemptCount: 0, ...pageOverrides[2] },
    { pageId: 'page_cart', status: 'pending', attemptCount: 0, ...pageOverrides[3] },
    { pageId: 'page_checkout', status: 'pending', attemptCount: 0, ...pageOverrides[4] },
  ];
  const finishedPages = pages.filter(
    (page) => page.status === 'completed' || page.status === 'failed' || page.status === 'cancelled' || page.status === 'skipped'
  ).length;
  return {
    job,
    progress: {
      totalPages: pages.length,
      finishedPages,
      percent: Math.round((finishedPages / pages.length) * 100),
    },
    pages,
    location: `/api/projects/${job.ownership.projectId}/jobs/${job.jobId}`,
  };
}

describe('Phase 2.1 Track A — Frontend Reliability & Scaling', () => {
  it('enforces monotonic job updates, seq checks, and L1 actionError clearing', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const baseJob = doc.jobs[0];
    const projectId = doc.projectId;

    const initial = createInitialSessionState(projectId, 'job_run_a');
    const queued = buildJobResponse(baseJob, { jobId: 'job_run_a', status: 'queued' }, [
      { status: 'pending', attemptCount: 0, resultsUrl: undefined },
      { status: 'pending', attemptCount: 0, resultsUrl: undefined },
    ]);

    const afterLoad = projectSessionReducer(initial, {
      type: 'LOAD_SUCCEEDED',
      seq: 2,
      projectId,
      document: doc,
      job: queued,
      reconciledPendingKey: false,
      clearActionError: false,
    });
    expect(afterLoad.trackedJobId).toBe('job_run_a');
    expect(afterLoad.job?.job.status).toBe('queued');

    // Stale load seq must be ignored
    const afterStaleLoad = projectSessionReducer(afterLoad, {
      type: 'LOAD_SUCCEEDED',
      seq: 1,
      projectId,
      document: doc,
      job: buildJobResponse(baseJob, { jobId: 'job_other', status: 'failed' }),
      reconciledPendingKey: false,
      clearActionError: true,
    });
    expect(afterStaleLoad.trackedJobId).toBe('job_run_a');

    // Advance poll to 2/5 completed running
    const running2 = buildJobResponse(baseJob, { jobId: 'job_run_a', status: 'running' });
    const afterPoll2 = projectSessionReducer(afterLoad, {
      type: 'POLL_SUCCEEDED',
      seq: 5,
      projectId,
      job: running2,
    });
    expect(afterPoll2.job?.progress.finishedPages).toBe(2);

    // Out-of-order delayed poll with lower finishedPages (1/5) or older seq must be discarded
    const delayedRunning1 = buildJobResponse(
      baseJob,
      { jobId: 'job_run_a', status: 'running' },
      [undefined, { status: 'pending', attemptCount: 0, resultsUrl: undefined }]
    );
    const afterHigherSeqLowerFinished = projectSessionReducer(afterPoll2, {
      type: 'POLL_SUCCEEDED',
      seq: 6,
      projectId,
      job: delayedRunning1,
    });
    expect(afterHigherSeqLowerFinished.job?.progress.finishedPages).toBe(2);

    // Terminal latch: once cancelled, an out-of-order running response cannot reopen it
    const cancelledTerminal = buildJobResponse(
      baseJob,
      { jobId: 'job_run_a', status: 'cancelled', cancellationRequestedAt: '2026-12-17T00:00:05.000Z' },
      [
        { status: 'completed' },
        { status: 'cancelled' },
        { status: 'cancelled' },
        { status: 'cancelled' },
        { status: 'cancelled' },
      ]
    );
    const afterCancel = projectSessionReducer(afterPoll2, {
      type: 'POLL_SUCCEEDED',
      seq: 7,
      projectId,
      job: cancelledTerminal,
    });
    expect(afterCancel.job?.job.status).toBe('cancelled');

    const afterLateRunning = projectSessionReducer(afterCancel, {
      type: 'POLL_SUCCEEDED',
      seq: 8,
      projectId,
      job: running2,
    });
    expect(afterLateRunning.job?.job.status).toBe('cancelled');

    // L1: actionError is cleared upon successful reconciliation
    const withError = projectSessionReducer(afterCancel, {
      type: 'MUTATE_FAILED',
      projectId,
      message: 'Transient timeout',
    });
    expect(withError.actionError).toBe('Transient timeout');

    const cleared = projectSessionReducer(withError, {
      type: 'LOAD_SUCCEEDED',
      seq: 9,
      projectId,
      document: doc,
      job: cancelledTerminal,
      reconciledPendingKey: true,
      clearActionError: false,
    });
    expect(cleared.actionError).toBeUndefined();
  });

  it('picks FIFO active head before newer queued jobs and separates outcome counts', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const baseJob = doc.jobs[0];

    const completedOld: ProjectJobRecord = {
      ...baseJob,
      jobId: 'job_old_done',
      status: 'completed',
      createdAt: '2026-12-16T00:00:00.000Z',
      completedAt: '2026-12-16T00:05:00.000Z',
    };
    const runningHead: ProjectJobRecord = {
      ...baseJob,
      jobId: 'job_running_head',
      status: 'running',
      createdAt: '2026-12-17T00:01:00.000Z',
    };
    const queuedTail: ProjectJobRecord = {
      ...baseJob,
      jobId: 'job_queued_tail',
      status: 'queued',
      createdAt: '2026-12-17T00:02:00.000Z',
    };

    const jobs = [completedOld, runningHead, queuedTail];

    expect(pickDeterministicFallbackJob(jobs, [undefined, undefined])?.jobId).toBe(
      'job_running_head'
    );
    expect(pickDeterministicFallbackJob(jobs, ['job_queued_tail'])?.jobId).toBe(
      'job_queued_tail'
    );

    const partialResp = buildJobResponse(
      baseJob,
      { jobId: 'job_cancelled', status: 'cancelled' },
      [
        { status: 'completed' },
        { status: 'failed' },
        { status: 'cancelled' },
        { status: 'skipped' },
        { status: 'pending', attemptCount: 0, resultsUrl: undefined },
      ]
    );
    const counts = countAuditOutcomes(partialResp);
    expect(counts).toEqual({
      total: 5,
      completed: 1,
      failed: 1,
      cancelled: 2,
      running: 0,
      pending: 1,
      finished: 4,
    });
  });

  it('distinguishes current_job_checkpoint, retained_previous_run, and never_audited evidence origins', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const jobResp = buildJobResponse(
      doc.jobs[0],
      { jobId: 'job_partial', status: 'completed_partial' },
      [
        { status: 'completed', resultsUrl: '/api/projects/p/results/page_home' },
        { status: 'failed', resultsUrl: undefined },
      ]
    );
    const homeEvidence: EvidenceRecord[] = doc.evidence.filter((e) => e.pageId === 'page_home');

    expect(
      resolveEvidenceOrigin({
        selectedJob: jobResp,
        auditPage: jobResp.pages[0],
        pageEvidence: homeEvidence,
      }).origin
    ).toBe('current_job_checkpoint');

    expect(
      resolveEvidenceOrigin({
        selectedJob: jobResp,
        auditPage: jobResp.pages[1],
        pageEvidence: homeEvidence,
      }).origin
    ).toBe('retained_previous_run');

    expect(
      resolveEvidenceOrigin({
        selectedJob: jobResp,
        auditPage: jobResp.pages[1],
        pageEvidence: [],
      }).origin
    ).toBe('never_audited');
  });

  it('updates page coverage incrementally via applyJobCoverageToDocument and produces stable M1 fingerprints', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const first = buildJobResponse(doc.jobs[0], { status: 'running' });
    const updatedCoverage = {
      ...doc.graph.pages[2].coverage,
      passed: 33,
      failed: 2,
    };
    const second = buildJobResponse(
      doc.jobs[0],
      { status: 'running' },
      [undefined, undefined, { status: 'completed', resultsUrl: '/api/res/3', coverage: updatedCoverage }]
    );

    expect(jobCheckpointFingerprint(first)).not.toBe(jobCheckpointFingerprint(second));
    const patchedDoc = applyJobCoverageToDocument(doc, second);
    expect(patchedDoc.graph.pages[2].coverage.passed).toBe(33);
    expect(patchedDoc.graph.pages[0].coverage).toEqual(doc.graph.pages[0].coverage);
  });

  it('indexes a 50-page x 200-anchor dense graph (10,000 edges) in linear time while preserving edge classifications (M2)', () => {
    const doc = getValidatedMockEcommerceWorkspace();
    const templatePage = doc.graph.pages[0];
    const templateEdge = doc.graph.edges[0];

    const pages = Array.from({ length: 50 }, (_, idx) => ({
      ...templatePage,
      pageId: `pg_node_${idx}`,
      routePath: `/page-${idx}`,
      title: `Page ${idx}`,
    }));

    const edges: ProjectGraph['edges'] = [];
    let seq = 0;
    for (let fromIdx = 0; fromIdx < 50; fromIdx += 1) {
      for (let linkIdx = 0; linkIdx < 200; linkIdx += 1) {
        seq += 1;
        const mod = linkIdx % 25;
        if (mod === 0) {
          // Self link
          edges.push({
            ...templateEdge,
            edgeId: `ed_${seq}`,
            fromNodeId: `pg_node_${fromIdx}`,
            toNodeId: `pg_node_${fromIdx}`,
            targetKind: 'internal_page',
            actionLabel: `Self ${linkIdx}`,
          });
        } else if (mod === 1) {
          // External URL
          edges.push({
            ...templateEdge,
            edgeId: `ed_${seq}`,
            fromNodeId: `pg_node_${fromIdx}`,
            toNodeId: 'external_docs',
            targetKind: 'external_url',
            actionLabel: `External ${linkIdx}`,
            verificationStatus: 'external_unchecked',
          });
        } else if (mod === 2) {
          // Missing target
          edges.push({
            ...templateEdge,
            edgeId: `ed_${seq}`,
            fromNodeId: `pg_node_${fromIdx}`,
            toNodeId: 'missing_404',
            targetKind: 'missing_target',
            actionLabel: `Broken ${linkIdx}`,
            verificationStatus: 'confirmed_dead_end',
          });
        } else {
          // Duplicate-heavy internal edge collapsing across 22 possible neighbor nodes
          const targetIdx = (fromIdx + (linkIdx % 5) + 1) % 50;
          edges.push({
            ...templateEdge,
            edgeId: `ed_${seq}`,
            fromNodeId: `pg_node_${fromIdx}`,
            toNodeId: `pg_node_${targetIdx}`,
            targetKind: 'internal_page',
            actionLabel: `Go ${targetIdx}`,
            verificationStatus: 'verified_reachable',
          });
        }
      }
    }

    const start = performance.now();
    const index = buildProjectGraphIndex({
      ...doc.graph,
      pages,
      edges,
    });
    const elapsedMs = performance.now() - start;

    expect(edges).toHaveLength(10000);
    expect(index.pageById.size).toBe(50);
    // 50 pages x 5 distinct neighbor targets = 250 deduplicated internal edges
    expect(index.internalEdges).toHaveLength(250);
    const firstSummary = index.outgoingByPage.get('pg_node_0');
    expect(firstSummary?.totalOutgoingCount).toBe(200);
    expect(firstSummary?.selfLinks.length).toBeGreaterThan(0);
    expect(firstSummary?.externalTargets.length).toBeGreaterThan(0);
    expect(firstSummary?.missingTargets.length).toBeGreaterThan(0);
    expect(elapsedMs).toBeLessThan(250);
  });

  it('rejects malformed or mismatched-ownership API payloads via runtime guards', () => {
    const doc = getValidatedMockEcommerceWorkspace();

    expect(() => assertProjectListResponse({ projects: [{ projectId: 'x' }] })).toThrow();
    expect(() => assertWorkspaceResponse({ project: doc }, 'wrong_project')).toThrow();
    expect(() => assertGraphResponse({ graph: doc.graph }, 'wrong_project')).toThrow();
    expect(() =>
      assertJobResponse(buildJobResponse(doc.jobs[0]), 'wrong_project')
    ).toThrow();
    expect(() =>
      assertPageResultResponse({ pageId: 'pg_home', summary: {} })
    ).toThrow();

    expect(assertWorkspaceResponse({ project: doc }, doc.projectId).project.projectId).toBe(
      doc.projectId
    );
  });
});

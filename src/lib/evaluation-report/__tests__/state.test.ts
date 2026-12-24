import { describe, expect, it, vi } from 'vitest';
import {
  buildReportExportHref,
  fetchEvaluationReport,
  IntentDashboardError,
} from '../api';
import {
  createInitialEvaluationReportState,
  evaluationReportReducer,
} from '../state';
import type { DesignerEvaluationReport } from '@/lib/project/report/contract';

const PRJ = 'prj_11111111-1111-4111-8111-111111111111';
const REV_1 = 'rev_11111111-1111-4111-8111-111111111111';
const JOB_1 = 'job_11111111-1111-4111-8111-111111111111';
const SET_A = 'set_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SET_B = 'set_bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SET_MISSING = 'set_99999999-9999-4999-8999-999999999999';

function makeMinimalReport(overrides?: Partial<DesignerEvaluationReport>): DesignerEvaluationReport {
  return {
    contractVersion: 'proofui.evaluation-report/1.0.0',
    generatedAt: '2026-12-24T12:00:00.000Z',
    project: {
      projectId: PRJ,
      projectName: 'Test Store',
      revisionId: REV_1,
      revisionStatus: 'locked',
      revisionLabel: 'Baseline',
      sourceMode: 'static_bundle',
      lockedAt: '2026-12-24T11:00:00.000Z',
      bundleSha256: 'a'.repeat(64),
      frozenFixtureRef: null,
    },
    selection: {
      revisionId: REV_1,
      jobId: null,
      captureSetId: null,
      policyVersion: null,
    },
    invariants: {
      hasCollapsedCompositeScore: false,
      isReadOnly: true,
      constraintsOptimization: false,
      ctaIntentIsWcagResult: false,
    },
    executiveSummary: {
      totalPages: 2,
      pagesAuditedInSelectedJob: 0,
      pageAuditStatus: 'not_evaluated',
      pageAuditCoverage: {
        applicable: 0,
        passed: 0,
        failed: 0,
        needsReview: 0,
        notEvaluated: 0,
        notApplicable: 0,
      },
      ctaIntentStatus: 'not_evaluated',
      ctaIntentSlotSummary: null,
      approvedPolicyStatus: 'not_selected',
      approvedPolicyVersion: null,
      policyHistoryCount: 0,
      latestPolicyVersion: 0,
      journeyEvaluationStatus: 'not_evaluated',
      recommendationCounts: { P0: 0, P1: 0, P2: 0, P3: 0, total: 0 },
      integrityFailureCount: 0,
    },
    projectMap: {
      entryPageId: 'page_cart',
      graphVersion: 1,
      pages: [],
      edgeSummary: {
        total: 0,
        byTargetKind: {},
        byDiscoveryStatus: {},
        byVerificationStatus: {},
      },
      edges: [],
      sharedComponents: [],
    },
    pageAudit: {
      status: 'not_evaluated',
      notEvaluatedReason: 'No job selected',
      job: null,
      pages: [],
    },
    ctaIntent: {
      status: 'not_evaluated',
      notEvaluatedReason: 'No capture set selected',
      isWcagResult: false,
      constraintsOptimization: false,
      captureSet: null,
      observedTokens: [],
      evaluation: null,
      observations: [],
      integrityFailures: [],
      selectedPolicy: null,
      policyHistory: {
        latestVersion: 0,
        totalVersions: 0,
        versions: [],
      },
    },
    userJourneys: {
      status: 'not_evaluated',
      notEvaluatedReason: 'No journeys',
      manifestsCount: 0,
      evaluations: [],
    },
    prioritizedRecommendations: [],
    disclaimers: [],
    limitations: [],
    ...overrides,
  };
}

describe('evaluation-report state reducer', () => {
  it('never auto-selects policyVersion from latestVersion', () => {
    let state = createInitialEvaluationReportState({
      projectId: PRJ,
      revisionId: REV_1,
    });
    state = evaluationReportReducer(state, { type: 'detail_loading', seq: 1 });
    state = evaluationReportReducer(state, {
      type: 'detail_loaded',
      seq: 1,
      projectId: PRJ,
      revisionId: REV_1,
      jobs: [],
      auditSelection: { revisionId: REV_1, activeJobId: null, defaultJobId: JOB_1 },
      captureSets: [
        {
          contractVersion: 'proofui.cta-intent/1.0.0',
          projectId: PRJ,
          revisionId: REV_1,
          captureSetId: SET_A,
          status: 'completed',
          bundleSha256: 'a'.repeat(64),
          stateId: 'state_cart_default_v1',
          renderMode: 'frozen_original_http',
          screenshotLimitBytes: 5_000_000,
          producerVersions: ['cta-dom/1.0.2'],
          workflowMappingVersion: 'workflow-map/1.0.0',
          isWcagResult: false,
          constraintsOptimization: false,
          summary: { planned: 4, attempted: 4, verified: 4, needsReview: 0, notEvaluated: 0, integrityFailures: 0 },
          observations: [],
          integrityFailures: [],
          timings: null,
          error: null,
          createdAt: null,
          updatedAt: null,
          completedAt: null,
        },
      ],
      policyVersions: [],
      policyLatestVersion: 3,
    });

    expect(state.selectedJobId).toBe(JOB_1);
    expect(state.selectedCaptureSetId).toBe(SET_A);
    expect(state.selectedPolicyVersion).toBeNull();
  });

  it('preserves URL-pinned captureSetId and jobId on load and error without silent substitution', () => {
    let state = createInitialEvaluationReportState({
      projectId: PRJ,
      revisionId: REV_1,
      jobId: 'job_missing',
      captureSetId: SET_MISSING,
      policyVersion: 2,
    });
    state = evaluationReportReducer(state, { type: 'detail_loading', seq: 1 });
    state = evaluationReportReducer(state, {
      type: 'detail_loaded',
      seq: 1,
      projectId: PRJ,
      revisionId: REV_1,
      jobs: [],
      auditSelection: { revisionId: REV_1, activeJobId: null, defaultJobId: JOB_1 },
      captureSets: [
        {
          contractVersion: 'proofui.cta-intent/1.0.0',
          projectId: PRJ,
          revisionId: REV_1,
          captureSetId: SET_A,
          status: 'completed',
          bundleSha256: 'a'.repeat(64),
          stateId: 'state_cart_default_v1',
          renderMode: 'frozen_original_http',
          screenshotLimitBytes: 5_000_000,
          producerVersions: ['cta-dom/1.0.2'],
          workflowMappingVersion: 'workflow-map/1.0.0',
          isWcagResult: false,
          constraintsOptimization: false,
          summary: { planned: 4, attempted: 4, verified: 4, needsReview: 0, notEvaluated: 0, integrityFailures: 0 },
          observations: [],
          integrityFailures: [],
          timings: null,
          error: null,
          createdAt: null,
          updatedAt: null,
          completedAt: null,
        },
      ],
      policyVersions: [],
      policyLatestVersion: 1,
    });
    state = evaluationReportReducer(state, { type: 'report_loading', seq: 1 });
    state = evaluationReportReducer(state, {
      type: 'report_failed',
      seq: 1,
      projectId: PRJ,
      revisionId: REV_1,
      jobId: 'job_missing',
      captureSetId: SET_MISSING,
      policyVersion: 2,
      error: 'Capture set not found.',
      code: 'not_found',
    });

    expect(state.selectedJobId).toBe('job_missing');
    expect(state.selectedCaptureSetId).toBe(SET_MISSING);
    expect(state.selectedPolicyVersion).toBe(2);
    expect(state.reportErrorCode).toBe('not_found');
    expect(state.report).toBeNull();
  });

  it('ignores stale out-of-order report responses', () => {
    let state = createInitialEvaluationReportState({
      projectId: PRJ,
      revisionId: REV_1,
      captureSetId: SET_A,
    });
    state = evaluationReportReducer(state, { type: 'report_loading', seq: 1 });
    state = evaluationReportReducer(state, { type: 'select_capture_set', captureSetId: SET_B });
    state = evaluationReportReducer(state, { type: 'report_loading', seq: 2 });

    // Late response for seq 1 / SET_A arrives after SET_B was requested.
    state = evaluationReportReducer(state, {
      type: 'report_loaded',
      seq: 1,
      projectId: PRJ,
      revisionId: REV_1,
      jobId: null,
      captureSetId: SET_A,
      policyVersion: null,
      report: makeMinimalReport({
        selection: { revisionId: REV_1, jobId: null, captureSetId: SET_A, policyVersion: null },
      }),
    });

    expect(state.selectedCaptureSetId).toBe(SET_B);
    expect(state.report).toBeNull();
    expect(state.reportStatus).toBe('loading');
  });

  it('keeps explicit user choice of None when metadata refreshes', () => {
    let state = createInitialEvaluationReportState({
      projectId: PRJ,
      revisionId: REV_1,
    });
    state = evaluationReportReducer(state, { type: 'select_job', jobId: null });
    state = evaluationReportReducer(state, { type: 'select_capture_set', captureSetId: null });
    state = evaluationReportReducer(state, { type: 'detail_loading', seq: 2 });
    state = evaluationReportReducer(state, {
      type: 'detail_loaded',
      seq: 2,
      projectId: PRJ,
      revisionId: REV_1,
      jobs: [],
      auditSelection: { revisionId: REV_1, activeJobId: null, defaultJobId: JOB_1 },
      captureSets: [],
      policyVersions: [],
      policyLatestVersion: 0,
    });

    expect(state.selectedJobId).toBeNull();
    expect(state.selectedCaptureSetId).toBeNull();
  });
});

describe('evaluation-report api client', () => {
  it('builds deterministic export URLs', () => {
    const jsonUrl = buildReportExportHref(
      { projectId: PRJ, revisionId: REV_1, jobId: JOB_1, captureSetId: SET_A, policyVersion: 2 },
      'json',
    );
    expect(jsonUrl).toContain(`/api/projects/${PRJ}/report?`);
    expect(jsonUrl).toContain('format=json');
    expect(jsonUrl).toContain('download=1');
    expect(jsonUrl).toContain('policyVersion=2');

    const mdUrl = buildReportExportHref(
      { projectId: PRJ, revisionId: REV_1, policyVersion: null },
      'markdown',
    );
    expect(mdUrl).toContain('format=markdown');
    expect(mdUrl).not.toContain('policyVersion=');
    expect(mdUrl).not.toContain('download=');
  });

  it('rejects foreign scope envelopes with response_scope_mismatch', async () => {
    const foreign = makeMinimalReport({
      project: {
        projectId: 'prj_99999999-9999-4999-8999-999999999999',
        projectName: 'Foreign',
        revisionId: REV_1,
        revisionStatus: 'locked',
        revisionLabel: 'Foreign',
        sourceMode: 'static_bundle',
        lockedAt: null,
        bundleSha256: 'b'.repeat(64),
        frozenFixtureRef: null,
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(foreign), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    await expect(
      fetchEvaluationReport({ projectId: PRJ, revisionId: REV_1 }),
    ).rejects.toMatchObject({
      code: 'response_scope_mismatch',
    });

    vi.unstubAllGlobals();
  });

  it('rejects unexpected approved policy data when policyVersion was omitted', async () => {
    const leaked = makeMinimalReport({
      selection: { revisionId: REV_1, jobId: null, captureSetId: SET_A, policyVersion: null },
      ctaIntent: {
        status: 'evaluated',
        notEvaluatedReason: null,
        isWcagResult: false,
        constraintsOptimization: false,
        captureSet: null,
        observedTokens: [],
        evaluation: {
          contractVersion: 'proofui.cta-intent/1.0.0',
          workflowMappingVersion: 'workflow-map/1.0.0',
          projectId: PRJ,
          revisionId: REV_1,
          captureSetId: SET_A,
          bundleSha256: 'a'.repeat(64),
          stateId: 'state_cart_default_v1',
          renderMode: 'frozen_original_http',
          producerVersions: ['cta-dom/1.0.2'],
          policyVersion: null,
          policyStatus: null,
          isWcagResult: false,
          constraintsOptimization: false,
          integrityFailures: [],
          excludedCount: 0,
          excludedSlots: [],
          viewports: [
            {
              viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
              viewportKey: '1280x800@1',
              cohort: 'checkout_progression',
              missingSlots: [],
              incompatibleReasons: [],
              observed: { sourceKind: 'observed', outcome: 'equal', matchingColor: '#9E3F1C', slots: [] },
              inferred: null,
              approved: {
                sourceKind: 'designer_approved',
                policyVersion: 1,
                ruleId: 'irule_test',
                targetColor: '#9E3F1C',
                applicable: true,
                inapplicabilityReason: null,
                outcome: 'conforms',
                slotOutcomes: [],
              },
              effectiveOutcome: 'conforms',
              isWcagResult: false,
              constraintsOptimization: false,
            },
          ],
          evaluatedAt: '2026-12-24T12:00:00.000Z',
        },
        observations: [],
        integrityFailures: [],
        selectedPolicy: null,
        policyHistory: { latestVersion: 0, totalVersions: 0, versions: [] },
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify(leaked), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        }),
      ),
    );

    await expect(
      fetchEvaluationReport({ projectId: PRJ, revisionId: REV_1, captureSetId: SET_A, policyVersion: null }),
    ).rejects.toBeInstanceOf(IntentDashboardError);

    vi.unstubAllGlobals();
  });
});

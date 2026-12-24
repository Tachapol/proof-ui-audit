import { describe, expect, it } from 'vitest';
import type { ProjectGraph } from '@/lib/project';
import {
  ApiJourneyEvaluationResponseSchema,
  ApiJourneyRunResponseSchema,
  DECISION_COMPLEXITY_METRIC_ID,
  DECISION_COMPLEXITY_METRIC_VERSION,
  EMPTY_CART_STATE_ID,
  HICK_1952_CITATION,
  HICK_1952_DOI,
  JOURNEY_CONTRACT_VERSION,
  JOURNEY_CONTRACT_VERSION_M1,
  JOURNEY_RUNNER_VERSION,
  JOURNEY_RUNNER_VERSION_M1,
  type ApiJourneyEvaluationResponse,
  type ApiJourneyRunResponse,
} from '@/lib/project/journey/contract';
import {
  isEvaluationBoundToScope,
  isPublishedCompletedRun,
  isRunBoundToScope,
  isSafeJourneyArtifactUrl,
} from '../journey-api';
import {
  createInitialJourneyState,
  deriveJourneyOverlayModel,
  journeyDashboardReducer,
} from '../journey-state';

const PROJECT_ID = 'prj_11111111-1111-4111-8111-111111111111';
const REV_1 = 'rev_11111111-1111-4111-8111-111111111111';
const REV_2 = 'rev_22222222-2222-4222-8222-222222222222';
const RUN_A = 'jrun_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const RUN_B = 'jrun_bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const VPR_D = 'jvpr_11111111-1111-4111-8111-111111111111';
const VPR_M = 'jvpr_22222222-2222-4222-8222-222222222222';
const ART_0 = 'jart_00000000-0000-4000-8000-000000000000';
const ART_1 = 'jart_11111111-1111-4111-8111-111111111111';
const ART_2 = 'jart_22222222-2222-4222-8222-222222222222';
const ART_3 = 'jart_33333333-3333-4333-8333-333333333333';
const DP_1 = 'dp_11111111-1111-4111-8111-111111111111';
const DP_2 = 'dp_22222222-2222-4222-8222-222222222222';
const DP_3 = 'dp_33333333-3333-4333-8333-333333333333';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const SHA_C = 'c'.repeat(64);
const SHA_D = 'd'.repeat(64);

function makeArtifactUrl(
  projectId: string,
  revisionId: string,
  runId: string,
  artifactId: string,
) {
  return `/api/projects/${encodeURIComponent(projectId)}/journeys/runs/${encodeURIComponent(runId)}/artifacts/${encodeURIComponent(artifactId)}?revisionId=${encodeURIComponent(revisionId)}`;
}

function makeGraph(): ProjectGraph {
  const mkPage = (pageId: string, filename: string, title: string) => ({
    pageId,
    routePath: `/${filename}`,
    canonicalFilename: filename,
    title,
    contentHash: SHA_A,
    goalSummary: `${title} goal`,
    coverage: {
      totalMetrics: 36,
      applicable: 30,
      passed: 25,
      failed: 2,
      needsReview: 3,
      notEvaluated: 0,
      notApplicable: 6,
    },
  });
  return {
    schemaVersion: '1.0.0',
    ownership: { projectId: PROJECT_ID, revisionId: REV_1, ownerScope: 'workspace' },
    graphVersion: 1,
    entryPageId: 'page_pd01',
    pages: [
      mkPage('page_pd01', 'product-detail.html', 'Product Detail'),
      mkPage('page_cart', 'cart.html', 'Cart'),
      mkPage('page_checkout', 'checkout.html', 'Checkout'),
    ],
    states: [],
    edges: [],
    provenance: {
      sourceKind: 'observed',
      method: 'dom_rule',
      confidence: 1,
      producerVersion: 'test',
      recordedAt: '2026-12-25T00:00:00.000Z',
    },
  } as unknown as ProjectGraph;
}

function makeM2Run(opts?: {
  runId?: string;
  revisionId?: string;
  projectId?: string;
  completedAt?: string;
  historicalM1?: boolean;
  includeIntegrityFailure?: boolean;
  step2Failed?: boolean;
  step3NotEvaluated?: boolean;
}): ApiJourneyRunResponse {
  const runId = opts?.runId ?? RUN_A;
  const revisionId = opts?.revisionId ?? REV_1;
  const projectId = opts?.projectId ?? PROJECT_ID;
  const completedAt = opts?.completedAt ?? '2026-12-25T00:30:00.000Z';
  const historicalM1 = opts?.historicalM1 ?? false;

  const mkArt = (artifactId: string, stepNumber: number, phase: 'initial' | 'after_step' | 'goal', pageId: string, pathname: string) => ({
    artifactId,
    viewportRunId: VPR_D,
    stepNumber,
    capturePhase: phase,
    pageId,
    actualUrl: `http://127.0.0.1:4000/fixtures/ecommerce-bench${pathname}`,
    actualPathname: `/fixtures/ecommerce-bench${pathname}`,
    actualStateFingerprint: SHA_B,
    mimeType: 'image/png' as const,
    byteLength: 1024,
    sha256: SHA_D,
    width: 1280,
    height: 800,
    capturedAt: completedAt,
    artifactUrl: makeArtifactUrl(projectId, revisionId, runId, artifactId),
  });

  const dp1 = {
    decisionPointId: DP_1,
    metricId: DECISION_COMPLEXITY_METRIC_ID,
    metricVersion: DECISION_COMPLEXITY_METRIC_VERSION,
    stepNumber: 1,
    stepId: 'step-add-to-cart',
    pageId: 'page_pd01',
    actualUrl: 'http://127.0.0.1:4000/fixtures/ecommerce-bench/product-detail.html',
    actualPathname: '/fixtures/ecommerce-bench/product-detail.html',
    viewport: { width: 1280, height: 800, deviceScaleFactor: 1 as const },
    stateFingerprint: SHA_A,
    capturedAt: completedAt,
    scope: {
      scopeId: 'scope_pdp_action_cluster_v1',
      label: 'Product Detail action cluster',
      containerSelector: '#pdp-action-cluster',
      rationale: 'Purchase actions',
      resolved: true,
      matchCount: 1,
      visible: true,
    },
    status: 'observed' as const,
    notEvaluatedReason: null,
    eligibleChoiceCount: 2,
    excludedCandidateCount: 1,
    outOfScopeCandidateCount: 1,
    decisionComplexityIndex: Number(Math.log2(3).toFixed(4)),
    formula: 'D = log2(n + 1)' as const,
    candidates: [
      {
        candidateId: 'c1',
        stableElementId: 'page_pd01:#add',
        selector: '#add',
        tagName: 'button',
        accessibleName: 'Add to Cart',
        semanticRole: 'button',
        href: null,
        boundingBox: { x: 10, y: 20, width: 120, height: 44 },
        inViewport: true,
        visible: true,
        enabled: true,
        actionable: true,
        decisionScopeId: 'scope_pdp_action_cluster_v1',
        inDecisionScope: true,
        inclusionStatus: 'included' as const,
        inclusionOrExclusionReason: 'eligible_choice' as const,
        reasonDetail: 'Eligible button',
        duplicateOfCandidateId: null,
      },
      {
        candidateId: 'c2',
        stableElementId: 'page_pd01:#wish',
        selector: '#wish',
        tagName: 'button',
        accessibleName: 'Save',
        semanticRole: 'button',
        href: null,
        boundingBox: { x: 140, y: 20, width: 90, height: 44 },
        inViewport: true,
        visible: true,
        enabled: true,
        actionable: true,
        decisionScopeId: 'scope_pdp_action_cluster_v1',
        inDecisionScope: true,
        inclusionStatus: 'included' as const,
        inclusionOrExclusionReason: 'eligible_choice' as const,
        reasonDetail: 'Eligible button',
        duplicateOfCandidateId: null,
      },
      {
        candidateId: 'c3',
        stableElementId: 'page_pd01:#qty',
        selector: '#qty',
        tagName: 'input',
        accessibleName: 'Qty',
        semanticRole: 'spinbutton',
        href: null,
        boundingBox: { x: 10, y: 70, width: 60, height: 32 },
        inViewport: true,
        visible: true,
        enabled: true,
        actionable: false,
        decisionScopeId: 'scope_pdp_action_cluster_v1',
        inDecisionScope: true,
        inclusionStatus: 'excluded' as const,
        inclusionOrExclusionReason: 'non_choice_control' as const,
        reasonDetail: 'Input excluded',
        duplicateOfCandidateId: null,
      },
      {
        candidateId: 'c4',
        stableElementId: 'page_pd01:nav a',
        selector: 'nav a',
        tagName: 'a',
        accessibleName: 'Home',
        semanticRole: 'link',
        href: '/index.html',
        boundingBox: { x: 0, y: 0, width: 60, height: 20 },
        inViewport: true,
        visible: true,
        enabled: true,
        actionable: true,
        decisionScopeId: 'scope_pdp_action_cluster_v1',
        inDecisionScope: false,
        inclusionStatus: 'excluded' as const,
        inclusionOrExclusionReason: 'out_of_scope' as const,
        reasonDetail: 'Header nav',
        duplicateOfCandidateId: null,
      },
    ],
  };

  const dp2 = {
    ...dp1,
    decisionPointId: DP_2,
    stepNumber: 2,
    stepId: 'step-proceed-to-cart',
    status: 'not_evaluated' as const,
    notEvaluatedReason: {
      code: 'zero_eligible_choices' as const,
      detail: 'All controls inside scope were hidden or disabled.',
    },
    eligibleChoiceCount: 0,
    excludedCandidateCount: 0,
    outOfScopeCandidateCount: 0,
    decisionComplexityIndex: null,
    candidates: [],
  };

  const dp3 = {
    ...dp1,
    decisionPointId: DP_3,
    stepNumber: 3,
    stepId: 'step-proceed-to-checkout',
    pageId: 'page_cart',
    status: 'not_evaluated' as const,
    notEvaluatedReason: {
      code: 'decision_scope_missing' as const,
      detail: 'Container selector matched 0 elements.',
    },
    eligibleChoiceCount: null,
    excludedCandidateCount: 0,
    outOfScopeCandidateCount: 0,
    decisionComplexityIndex: null,
    candidates: [],
  };

  const step2Failed = opts?.step2Failed ?? false;
  const step3NotEvaluated = opts?.step3NotEvaluated ?? false;

  const overallStatus = step2Failed ? 'failed' : step3NotEvaluated ? 'not_evaluated' : 'passed';

  return ApiJourneyRunResponseSchema.parse({
    contractVersion: historicalM1 ? JOURNEY_CONTRACT_VERSION_M1 : JOURNEY_CONTRACT_VERSION,
    runnerVersion: historicalM1 ? JOURNEY_RUNNER_VERSION_M1 : JOURNEY_RUNNER_VERSION,
    projectId,
    revisionId,
    runId,
    journeyId: 'jrn_checkout_v1',
    manifestVersion: '1.0.0',
    status: overallStatus === 'passed' ? 'completed' : overallStatus === 'failed' ? 'completed_failed' : 'not_evaluated',
    bundleSha256: SHA_C,
    renderMode: 'frozen_original_http',
    configuredClickBudget: 3,
    captureScreenshots: true,
    isWcagResult: false,
    constraintsOptimization: false,
    isScriptedAutomationTiming: true,
    claimsGlobalOptimalPath: false,
    deferredMetrics: historicalM1 ? ['hicks-law-decision-complexity'] : [],
    viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
    viewportRuns: [
      {
        viewportRunId: VPR_D,
        viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
        viewportKey: '1280x800@1',
        renderEnvironment: {
          browser: 'chromium',
          version: '153.0.0',
          colorScheme: 'light',
          reducedMotion: 'reduce',
        },
        initialStateId: EMPTY_CART_STATE_ID,
        initialStateVerified: true,
        initialStateFingerprint: SHA_A,
        startUrl: 'http://127.0.0.1:4000/fixtures/ecommerce-bench/product-detail.html',
        startContentSha256: SHA_A,
        overallStatus,
        notEvaluatedReason: overallStatus === 'not_evaluated' ? 'Execution timed out.' : null,
        taskCompleted: overallStatus === 'not_evaluated' ? null : overallStatus === 'passed',
        intentionalClickCount: step2Failed ? 1 : 3,
        attemptedActions: { clicks: 3, formEntries: 0, navigations: 2, total: 3 },
        completedActions: { clicks: step2Failed || step3NotEvaluated ? 1 : 3, formEntries: 0, navigations: step2Failed ? 0 : 2, total: step2Failed || step3NotEvaluated ? 1 : 3 },
        unsuccessfulAttempts: step2Failed
          ? [
              {
                stepNumber: 2,
                stepId: 'step-proceed-to-cart',
                actionType: 'click',
                selector: '#pdp-proceed-cart',
                expectedRole: 'link',
                code: 'action_disabled',
                detail: 'Link was disabled.',
                attemptedAt: completedAt,
              },
            ]
          : [],
        clickBudget: {
          maxIntentionalClicks: 3,
          measuredIntentionalClicks: step2Failed ? 1 : 3,
          withinBudget: overallStatus === 'passed' ? true : null,
          exceededBy: 0,
          isConfigurableStudyTarget: true,
          isUniversalUsabilityRequirement: false,
          claimsGlobalOptimalPath: false,
          note: 'Configurable study target.',
        },
        goalVerification: {
          evaluated: overallStatus !== 'not_evaluated',
          passed: overallStatus === 'passed',
          destinationPageId: overallStatus === 'passed' ? 'page_checkout' : null,
          destinationFilename: 'checkout.html',
          actualPathname: overallStatus === 'passed' ? '/fixtures/ecommerce-bench/checkout.html' : null,
          requiredSelectorsChecked: ['#checkout-form'],
          missingSelectors: [],
          expectedProductSku: 'lc-mug-01',
          expectedProductName: 'Kiln-Glazed Stoneware Mug',
          productPresent: overallStatus === 'passed',
          statePreserved: overallStatus === 'passed',
          nonPaymentGuardVerified: true,
          reason: null,
        },
        totalDurationMs: 520,
        isScriptedAutomationTiming: true,
        claimsGlobalOptimalPath: false,
        blockedRequests: 0,
        blockedMutationAttempts: 0,
        stepTraces: [
          {
            stepNumber: 1,
            stepId: 'step-add-to-cart',
            actionLabel: 'Add to Cart',
            expectedPageId: 'page_pd01',
            expectedFilename: 'product-detail.html',
            actionType: 'click',
            selector: '#pdp-add-to-cart',
            expectedRole: 'button',
            observedRole: 'button',
            expectedAccessibleName: 'Add to Cart',
            observedAccessibleName: 'Add to Cart',
            actionAttempted: true,
            actionDispatched: true,
            actionCompleted: true,
            countsAsIntentionalClick: true,
            status: 'passed',
            reason: null,
            expectedDestinationPathname: '/fixtures/ecommerce-bench/product-detail.html',
            actualBeforeUrl: 'http://127.0.0.1:4000/fixtures/ecommerce-bench/product-detail.html',
            actualAfterUrl: 'http://127.0.0.1:4000/fixtures/ecommerce-bench/product-detail.html',
            actualAfterPathname: '/fixtures/ecommerce-bench/product-detail.html',
            servedContentSha256: SHA_A,
            stateBeforeFingerprint: SHA_A,
            stateAfterFingerprint: SHA_B,
            statePreserved: true,
            startedAt: completedAt,
            completedAt,
            durationMs: 120,
            artifactId: ART_1,
            ...(historicalM1 ? {} : { decisionPoint: dp1 }),
          },
          {
            stepNumber: 2,
            stepId: 'step-proceed-to-cart',
            actionLabel: 'Proceed to Cart',
            expectedPageId: 'page_pd01',
            expectedFilename: 'product-detail.html',
            actionType: 'click',
            selector: '#pdp-proceed-cart',
            expectedRole: 'link',
            observedRole: 'link',
            expectedAccessibleName: 'View Cart',
            observedAccessibleName: 'View Cart',
            actionAttempted: true,
            actionDispatched: !step2Failed,
            actionCompleted: !step2Failed,
            countsAsIntentionalClick: !step2Failed,
            status: step2Failed ? 'failed' : 'passed',
            reason: step2Failed ? { code: 'action_disabled', detail: 'Link was disabled.' } : null,
            expectedDestinationPathname: '/fixtures/ecommerce-bench/cart.html',
            actualBeforeUrl: 'http://127.0.0.1:4000/fixtures/ecommerce-bench/product-detail.html',
            actualAfterUrl: step2Failed ? null : 'http://127.0.0.1:4000/fixtures/ecommerce-bench/cart.html',
            actualAfterPathname: step2Failed ? null : '/fixtures/ecommerce-bench/cart.html',
            servedContentSha256: SHA_B,
            stateBeforeFingerprint: SHA_B,
            stateAfterFingerprint: step2Failed ? null : SHA_B,
            statePreserved: step2Failed ? null : true,
            startedAt: completedAt,
            completedAt,
            durationMs: 180,
            artifactId: ART_2,
            ...(historicalM1 ? {} : { decisionPoint: dp2 }),
          },
          {
            stepNumber: 3,
            stepId: 'step-proceed-to-checkout',
            actionLabel: 'Proceed to Checkout',
            expectedPageId: 'page_cart',
            expectedFilename: 'cart.html',
            actionType: 'click',
            selector: '#cart-proceed-checkout',
            expectedRole: 'link',
            observedRole: 'link',
            expectedAccessibleName: 'Proceed to Checkout',
            observedAccessibleName: 'Proceed to Checkout',
            actionAttempted: !step3NotEvaluated,
            actionDispatched: !step2Failed && !step3NotEvaluated,
            actionCompleted: !step2Failed && !step3NotEvaluated,
            countsAsIntentionalClick: !step2Failed && !step3NotEvaluated,
            status: step3NotEvaluated ? 'not_evaluated' : 'passed',
            reason: step3NotEvaluated ? { code: 'execution_timeout', detail: 'Deadline exceeded.' } : null,
            expectedDestinationPathname: '/fixtures/ecommerce-bench/checkout.html',
            actualBeforeUrl: 'http://127.0.0.1:4000/fixtures/ecommerce-bench/cart.html',
            actualAfterUrl: step3NotEvaluated ? null : 'http://127.0.0.1:4000/fixtures/ecommerce-bench/checkout.html',
            actualAfterPathname: step3NotEvaluated ? null : '/fixtures/ecommerce-bench/checkout.html',
            servedContentSha256: SHA_C,
            stateBeforeFingerprint: SHA_B,
            stateAfterFingerprint: step3NotEvaluated ? null : SHA_B,
            statePreserved: step3NotEvaluated ? null : true,
            startedAt: completedAt,
            completedAt,
            durationMs: 220,
            artifactId: ART_3,
            ...(historicalM1 ? {} : { decisionPoint: dp3 }),
          },
        ],
        artifacts: [
          mkArt(ART_0, 0, 'initial', 'page_pd01', '/product-detail.html'),
          mkArt(ART_1, 1, 'after_step', 'page_pd01', '/product-detail.html'),
          mkArt(ART_2, 2, 'after_step', 'page_cart', '/cart.html'),
          mkArt(ART_3, 3, 'goal', 'page_checkout', '/checkout.html'),
        ],
        interactionMetrics: [],
        decisionComplexity: {
          metricId: DECISION_COMPLEXITY_METRIC_ID,
          metricVersion: DECISION_COMPLEXITY_METRIC_VERSION,
          availability: historicalM1 ? 'historical_m1_not_collected' : 'collected',
          formula: 'D = log2(n + 1)',
          reference: { citation: HICK_1952_CITATION, doi: HICK_1952_DOI },
          methodology: {
            isOperationalProxy: true,
            isMeasuredHumanReactionTime: false,
            isMeasuredCognitiveLoad: false,
            isValidatedUniversalUsabilityScore: false,
            hasPassFailThreshold: false,
            includedInLegacy36MetricPassRate: false,
            reconstructedFromScreenshots: false,
          },
          observed: {
            coverage: {
              plannedDecisionPoints: 3,
              collectedDecisionPoints: historicalM1 ? 0 : 3,
              evaluatedDecisionPoints: historicalM1 ? 0 : 1,
              notEvaluatedDecisionPoints: historicalM1 ? 3 : 2,
              coverageRatio: historicalM1 ? 0 : 0.3333,
            },
            peakDecisionComplexity: historicalM1
              ? null
              : {
                  stepNumber: 1,
                  stepId: 'step-add-to-cart',
                  decisionPointId: DP_1,
                  eligibleChoiceCount: 2,
                  decisionComplexityIndex: Number(Math.log2(3).toFixed(4)),
                },
            perStep: historicalM1
              ? [1, 2, 3].map((stepNumber) => ({
                  stepNumber,
                  stepId: `step-${stepNumber}`,
                  decisionPointId: null,
                  scopeId: null,
                  status: 'not_evaluated' as const,
                  eligibleChoiceCount: null,
                  decisionComplexityIndex: null,
                  excludedCandidateCount: null,
                  outOfScopeCandidateCount: null,
                  notEvaluatedReason: {
                    code: 'historical_m1_receipt' as const,
                    detail: 'Historical M1 receipt.',
                  },
                }))
              : [
                  {
                    stepNumber: 1,
                    stepId: 'step-add-to-cart',
                    decisionPointId: DP_1,
                    scopeId: 'scope_pdp_action_cluster_v1',
                    status: 'observed' as const,
                    eligibleChoiceCount: 2,
                    decisionComplexityIndex: Number(Math.log2(3).toFixed(4)),
                    excludedCandidateCount: 1,
                    outOfScopeCandidateCount: 1,
                    notEvaluatedReason: null,
                  },
                  {
                    stepNumber: 2,
                    stepId: 'step-proceed-to-cart',
                    decisionPointId: DP_2,
                    scopeId: 'scope_pdp_cart_feedback_v1',
                    status: 'not_evaluated' as const,
                    eligibleChoiceCount: 0,
                    decisionComplexityIndex: null,
                    excludedCandidateCount: 0,
                    outOfScopeCandidateCount: 0,
                    notEvaluatedReason: dp2.notEvaluatedReason,
                  },
                  {
                    stepNumber: 3,
                    stepId: 'step-proceed-to-checkout',
                    decisionPointId: DP_3,
                    scopeId: 'scope_cart_order_summary_v1',
                    status: 'not_evaluated' as const,
                    eligibleChoiceCount: null,
                    decisionComplexityIndex: null,
                    excludedCandidateCount: 0,
                    outOfScopeCandidateCount: 0,
                    notEvaluatedReason: dp3.notEvaluatedReason,
                  },
                ],
          },
          interpretation: {
            isMeasuredFact: false,
            hasPolicyOrPassFailForce: false,
            summary: 'Descriptive summary only.',
            notes: ['Proxy note.'],
          },
        },
        blockers: [],
        startedAt: completedAt,
        completedAt,
      },
    ],
    integrityFailures: opts?.includeIntegrityFailure
      ? [
          {
            viewportRunId: VPR_D,
            artifactId: ART_1,
            stepNumber: 1,
            code: 'artifact_integrity_mismatch',
            detail: 'SHA-256 mismatch on step 1 PNG.',
          },
        ]
      : [],
    timings: null,
    error: null,
    createdAt: completedAt,
    updatedAt: completedAt,
    completedAt,
  });
}

function makeEvalForRun(run: ApiJourneyRunResponse): ApiJourneyEvaluationResponse {
  return ApiJourneyEvaluationResponseSchema.parse({
    provenance: {
      contractVersion: run.contractVersion,
      runnerVersion: run.runnerVersion,
      decisionComplexityMetricId: DECISION_COMPLEXITY_METRIC_ID,
      decisionComplexityMetricVersion: DECISION_COMPLEXITY_METRIC_VERSION,
      projectId: run.projectId,
      revisionId: run.revisionId,
      runId: run.runId,
      journeyId: run.journeyId,
      manifestVersion: run.manifestVersion,
      bundleSha256: run.bundleSha256,
      renderMode: run.renderMode,
      historicalM1Receipt: run.contractVersion === JOURNEY_CONTRACT_VERSION_M1,
      isWcagResult: false,
      constraintsOptimization: false,
      isScriptedAutomationTiming: true,
      claimsGlobalOptimalPath: false,
      includedInLegacy36MetricPassRate: false,
      createdAt: run.createdAt,
      completedAt: run.completedAt,
    },
    observed: {
      status: run.status,
      configuredClickBudget: run.configuredClickBudget,
      viewports: run.viewportRuns.map((vp) => ({
        viewportRunId: vp.viewportRunId,
        viewport: vp.viewport,
        viewportKey: vp.viewportKey,
        overallStatus: vp.overallStatus,
        taskCompleted: vp.taskCompleted,
        intentionalClickCount: vp.intentionalClickCount,
        clickBudget: vp.clickBudget,
        totalDurationMs: vp.totalDurationMs,
        isScriptedAutomationTiming: true,
        attemptedActions: vp.attemptedActions,
        completedActions: vp.completedActions,
        unsuccessfulAttempts: vp.unsuccessfulAttempts,
        decisionComplexity: vp.decisionComplexity,
        decisionPoints: vp.stepTraces.flatMap((s) => (s.decisionPoint ? [s.decisionPoint] : [])),
      })),
    },
    interpretation: {
      isMeasuredFact: false,
      hasPolicyOrPassFailForce: false,
      reference: { citation: HICK_1952_CITATION, doi: HICK_1952_DOI },
      summary: 'Advisory summary.',
      notes: ['Not a WCAG result or usability score.'],
    },
    integrityFailures: run.integrityFailures,
  });
}

describe('Phase 4 M3 journey API scope binding', () => {
  it('accepts exact same-origin scoped artifact URLs and rejects foreign or mismatched ones', () => {
    const scope = { projectId: PROJECT_ID, revisionId: REV_1, runId: RUN_A, artifactId: ART_1 };
    const valid = makeArtifactUrl(PROJECT_ID, REV_1, RUN_A, ART_1);
    expect(isSafeJourneyArtifactUrl(valid, scope)).toBe(true);
    expect(isSafeJourneyArtifactUrl(`https://evil.example${valid}`, scope)).toBe(false);
    expect(isSafeJourneyArtifactUrl(makeArtifactUrl(PROJECT_ID, REV_2, RUN_A, ART_1), scope)).toBe(false);
    expect(isSafeJourneyArtifactUrl(makeArtifactUrl(PROJECT_ID, REV_1, RUN_B, ART_1), scope)).toBe(false);
    expect(isSafeJourneyArtifactUrl(makeArtifactUrl(PROJECT_ID, REV_1, RUN_A, ART_2), scope)).toBe(false);
    expect(isSafeJourneyArtifactUrl(`${valid}&extra=1`, scope)).toBe(false);
    expect(isSafeJourneyArtifactUrl(`/api/projects/${PROJECT_ID}/journeys/../runs/${RUN_A}`, scope)).toBe(false);
  });

  it('validates run and evaluation ownership strictly', () => {
    const runA = makeM2Run({ runId: RUN_A });
    const evalA = makeEvalForRun(runA);
    const runB = makeM2Run({ runId: RUN_B });
    const evalB = makeEvalForRun(runB);

    expect(isRunBoundToScope(runA, { projectId: PROJECT_ID, revisionId: REV_1, runId: RUN_A })).toBe(true);
    expect(isRunBoundToScope(runA, { projectId: PROJECT_ID, revisionId: REV_2, runId: RUN_A })).toBe(false);
    expect(isRunBoundToScope(runA, { projectId: PROJECT_ID, revisionId: REV_1, runId: RUN_B })).toBe(false);
    expect(isEvaluationBoundToScope(evalA, runA)).toBe(true);
    expect(isEvaluationBoundToScope(evalB, runA)).toBe(false);

    // Mismatched viewportRunId inside evaluation must fail
    const badVpEval = structuredClone(evalA);
    badVpEval.observed.viewports[0].viewportRunId = VPR_M;
    expect(isEvaluationBoundToScope(badVpEval, runA)).toBe(false);
    expect(isPublishedCompletedRun(runA)).toBe(true);
  });
});

describe('Phase 4 M3 journeyDashboardReducer invariants', () => {
  it('auto-selects newest completed run when unpinned without enabling overlay automatically', () => {
    const older = makeM2Run({ runId: RUN_A, completedAt: '2026-12-25T00:10:00.000Z' });
    const newer = makeM2Run({ runId: RUN_B, completedAt: '2026-12-25T00:40:00.000Z' });
    let state = createInitialJourneyState({ projectId: PROJECT_ID, revisionId: REV_1 });
    state = journeyDashboardReducer(state, {
      type: 'runs_loading',
      seq: 1,
      projectId: PROJECT_ID,
      revisionId: REV_1,
    });
    state = journeyDashboardReducer(state, {
      type: 'runs_loaded',
      seq: 1,
      projectId: PROJECT_ID,
      revisionId: REV_1,
      runs: [older, newer],
    });
    expect(state.selectedRunId).toBe(RUN_B);
    expect(state.overlayEnabled).toBe(false);
  });

  it('keeps pinned missing run on 404 and never substitutes another run', () => {
    const runB = makeM2Run({ runId: RUN_B });
    let state = createInitialJourneyState({
      projectId: PROJECT_ID,
      revisionId: REV_1,
      initialRunId: RUN_A,
    });
    state = journeyDashboardReducer(state, {
      type: 'runs_loading',
      seq: 1,
      projectId: PROJECT_ID,
      revisionId: REV_1,
    });
    state = journeyDashboardReducer(state, {
      type: 'runs_loaded',
      seq: 1,
      projectId: PROJECT_ID,
      revisionId: REV_1,
      runs: [runB],
    });
    expect(state.selectedRunId).toBe(RUN_A);
    state = journeyDashboardReducer(state, {
      type: 'detail_loading',
      seq: 1,
      projectId: PROJECT_ID,
      revisionId: REV_1,
      runId: RUN_A,
    });
    state = journeyDashboardReducer(state, {
      type: 'detail_failed',
      seq: 1,
      projectId: PROJECT_ID,
      revisionId: REV_1,
      runId: RUN_A,
      error: 'Run not found',
      code: 'not_found',
    });
    expect(state.selectedRunId).toBe(RUN_A);
    expect(state.detailStatus).toBe('error');
    expect(state.detailErrorCode).toBe('not_found');
    expect(state.runDetail).toBeNull();
  });

  it('ignores stale out-of-order detail responses and rejects mismatched scopes', () => {
    const runA = makeM2Run({ runId: RUN_A });
    const runB = makeM2Run({ runId: RUN_B });
    const evalB = makeEvalForRun(runB);

    let state = createInitialJourneyState({
      projectId: PROJECT_ID,
      revisionId: REV_1,
      initialRunId: RUN_A,
    });
    state = journeyDashboardReducer(state, {
      type: 'detail_loading',
      seq: 2,
      projectId: PROJECT_ID,
      revisionId: REV_1,
      runId: RUN_A,
    });
    // Stale seq=1 ignored
    state = journeyDashboardReducer(state, {
      type: 'detail_loaded',
      seq: 1,
      projectId: PROJECT_ID,
      revisionId: REV_1,
      runId: RUN_A,
      run: runA,
      evaluation: makeEvalForRun(runA),
    });
    expect(state.detailStatus).toBe('loading');

    // Mismatched evaluation rejected with response_scope_mismatch
    state = journeyDashboardReducer(state, {
      type: 'detail_loaded',
      seq: 2,
      projectId: PROJECT_ID,
      revisionId: REV_1,
      runId: RUN_A,
      run: runA,
      evaluation: evalB,
    });
    expect(state.detailStatus).toBe('error');
    expect(state.detailErrorCode).toBe('response_scope_mismatch');
    expect(state.runDetail).toBeNull();
  });

  it('resets state cleanly when switching revision or project', () => {
    let state = createInitialJourneyState({
      projectId: PROJECT_ID,
      revisionId: REV_1,
      initialRunId: RUN_A,
    });
    state = journeyDashboardReducer(state, {
      type: 'reset_scope',
      projectId: PROJECT_ID,
      revisionId: REV_2,
    });
    expect(state.revisionId).toBe(REV_2);
    expect(state.selectedRunId).toBe('');
    expect(state.runDetail).toBeNull();
    expect(state.runsSeq).toBeGreaterThan(0);
    expect(state.detailSeq).toBeGreaterThan(0);
  });
});

describe('Phase 4 M3 deriveJourneyOverlayModel', () => {
  it('separates same-page state transitions from route navigation and numbers intentional actions', () => {
    const graph = makeGraph();
    const run = makeM2Run();
    const model = deriveJourneyOverlayModel({
      graph,
      runDetail: run,
      evaluation: makeEvalForRun(run),
      viewportKey: '1280x800@1',
    });
    expect(model.status).toBe('ready');
    if (model.status !== 'ready') return;

    expect(model.steps.map((s) => s.intentionalActionNumber)).toEqual([1, 2, 3]);
    expect(model.steps.map((s) => s.transitionKind)).toEqual([
      'same_page_state',
      'route_navigation',
      'route_navigation',
    ]);
    expect(model.steps[0].stateChanged).toBe(true);
    expect(model.routeEdges.map((e) => e.stepNumber)).toEqual([2, 3]);
    expect(model.samePageStepsByPageId.get('page_pd01')?.map((s) => s.stepNumber)).toEqual([1]);
    expect(model.startPageId).toBe('page_pd01');
    expect(model.goalPageId).toBe('page_checkout');
    expect(model.steps[0].beforeArtifact?.artifactId).toBe(ART_0);
    expect(model.steps[0].afterArtifact?.artifactId).toBe(ART_1);
    expect(model.steps[1].decisionPoint?.notEvaluatedReason?.code).toBe('zero_eligible_choices');
    expect(model.steps[2].decisionPoint?.notEvaluatedReason?.code).toBe('decision_scope_missing');
  });

  it('preserves historical M1 receipt unavailability without reconstructing decision points', () => {
    const model = deriveJourneyOverlayModel({
      graph: makeGraph(),
      runDetail: makeM2Run({ historicalM1: true }),
      evaluation: null,
      viewportKey: '1280x800@1',
    });
    expect(model.status).toBe('ready');
    if (model.status !== 'ready') return;
    expect(model.historicalM1Receipt).toBe(true);
    expect(model.viewportRun.decisionComplexity.availability).toBe('historical_m1_not_collected');
    expect(model.viewportRun.decisionComplexity.observed.coverage.evaluatedDecisionPoints).toBe(0);
    expect(model.steps.every((s) => s.decisionPoint === null)).toBe(true);
  });

  it('suppresses screenshots with integrityFailures and refuses to substitute missing viewports', () => {
    const corrupted = makeM2Run({ includeIntegrityFailure: true });
    const model = deriveJourneyOverlayModel({
      graph: makeGraph(),
      runDetail: corrupted,
      evaluation: makeEvalForRun(corrupted),
      viewportKey: '1280x800@1',
    });
    expect(model.status).toBe('ready');
    if (model.status === 'ready') {
      expect(model.steps[0].afterArtifact).toBeNull();
      expect(model.steps[0].integrityFailures).toHaveLength(1);
    }

    const missingVp = deriveJourneyOverlayModel({
      graph: makeGraph(),
      runDetail: corrupted,
      evaluation: makeEvalForRun(corrupted),
      viewportKey: '320x640@1',
    });
    expect(missingVp.status).toBe('viewport_unavailable');
    if (missingVp.status === 'viewport_unavailable') {
      expect(missingVp.requestedViewportKey).toBe('320x640@1');
      expect(missingVp.availableViewports).toEqual(['1280x800@1']);
    }
  });
});

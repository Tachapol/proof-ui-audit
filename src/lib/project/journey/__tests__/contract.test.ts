import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { buildImportedProject } from '../../backend/import';
import { sha256 } from '../../intent/fixtures';
import {
  EvidenceRecordSchema,
  UserJourneyEvaluationSchema,
  UserJourneyManifestSchema,
} from '../../schema';
import {
  CHECKOUT_JOURNEY_ID,
  DEFERRED_JOURNEY_METRICS,
  EMPTY_CART_STATE_ID,
  JOURNEY_CONTRACT_VERSION,
  JOURNEY_RUNNER_VERSION,
  JourneyRunReceiptSchema,
  ViewportJourneyRunSchema,
  type JourneyRunReceipt,
  type JourneyStepTraceRecord,
  type ViewportJourneyRun,
} from '../contract';
import { CHECKOUT_JOURNEY_DEFINITION } from '../definitions';
import {
  evaluateViewportJourneyMetrics,
  toSchemaJourneyEvidenceRecords,
  toSchemaUserJourneyEvaluations,
  toSchemaUserJourneyManifest,
} from '../metrics';

function buildMinimalSnapshot() {
  return buildImportedProject({
    projectName: 'Contract Test Store',
    pages: [
      { filename: 'index.html', routePath: '/index.html', html: '<title>Home</title><main>home</main>' },
      { filename: 'products.html', routePath: '/products.html', html: '<title>Products</title><main>products</main>' },
      { filename: 'product-detail.html', routePath: '/product-detail.html', html: '<title>PDP</title><main>pdp</main>' },
      { filename: 'cart.html', routePath: '/cart.html', html: '<title>Cart</title><main>cart</main>' },
      { filename: 'checkout.html', routePath: '/checkout.html', html: '<title>Checkout</title><main>checkout</main>' },
    ],
  });
}

function buildStepTrace(overrides: Partial<JourneyStepTraceRecord> = {}): JourneyStepTraceRecord {
  const now = '2026-12-25T00:00:00.000Z';
  return {
    stepNumber: 1,
    stepId: 'step-add-to-cart',
    actionLabel: 'Add to Cart',
    expectedPageId: 'page_1111aaaa',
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
    actualBeforeUrl: 'http://127.0.0.1:41234/fixtures/ecommerce-bench/product-detail.html?sku=lc-mug-01&reset=1&seed=empty',
    actualAfterUrl: 'http://127.0.0.1:41234/fixtures/ecommerce-bench/product-detail.html?sku=lc-mug-01&reset=1&seed=empty',
    actualAfterPathname: '/fixtures/ecommerce-bench/product-detail.html',
    servedContentSha256: sha256('pdp'),
    stateBeforeFingerprint: sha256('empty'),
    stateAfterFingerprint: sha256('one-mug'),
    statePreserved: true,
    startedAt: now,
    completedAt: now,
    durationMs: 42.5,
    artifactId: null,
    ...overrides,
  };
}

function buildViewportRun(overrides: Partial<ViewportJourneyRun> = {}): ViewportJourneyRun {
  const now = '2026-12-25T00:00:00.000Z';
  const stepTraces = overrides.stepTraces ?? [
    buildStepTrace({ stepNumber: 1, stepId: 'step-add-to-cart' }),
    buildStepTrace({ stepNumber: 2, stepId: 'step-proceed-to-cart', selector: '#pdp-proceed-cart', expectedRole: 'link', actionLabel: 'Proceed to Cart', expectedDestinationPathname: '/fixtures/ecommerce-bench/cart.html', actualAfterPathname: '/fixtures/ecommerce-bench/cart.html' }),
    buildStepTrace({ stepNumber: 3, stepId: 'step-proceed-to-checkout', selector: '#cart-proceed-checkout', expectedRole: 'link', actionLabel: 'Proceed to Checkout', expectedFilename: 'cart.html', expectedDestinationPathname: '/fixtures/ecommerce-bench/checkout.html', actualAfterPathname: '/fixtures/ecommerce-bench/checkout.html' }),
  ];
  const clickBudget = overrides.clickBudget ?? {
    maxIntentionalClicks: 3,
    measuredIntentionalClicks: 3,
    withinBudget: true,
    exceededBy: 0,
    isConfigurableStudyTarget: true as const,
    isUniversalUsabilityRequirement: false as const,
    claimsGlobalOptimalPath: false as const,
    note: 'Configurable target only.',
  };
  const goalVerification = overrides.goalVerification ?? {
    evaluated: true,
    passed: true,
    destinationPageId: 'page_2222bbbb',
    destinationFilename: 'checkout.html',
    actualPathname: '/fixtures/ecommerce-bench/checkout.html',
    requiredSelectorsChecked: ['#checkout-test-mode-notice', '#checkout-form', '#checkout-summary', '#checkout-submit-btn'],
    missingSelectors: [],
    expectedProductSku: 'lc-mug-01',
    expectedProductName: 'Kiln-Glazed Stoneware Mug',
    productPresent: true,
    statePreserved: true,
    nonPaymentGuardVerified: true,
    reason: null,
  };
  const base: ViewportJourneyRun = {
    viewportRunId: `jvpr_${randomUUID()}`,
    viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
    renderEnvironment: {
      browser: 'chromium',
      version: '153.0.0',
      colorScheme: 'light',
      reducedMotion: 'reduce',
    },
    initialStateId: EMPTY_CART_STATE_ID,
    initialStateVerified: true,
    initialStateFingerprint: sha256('empty'),
    startUrl: 'http://127.0.0.1:41234/fixtures/ecommerce-bench/product-detail.html?sku=lc-mug-01&reset=1&seed=empty',
    startContentSha256: sha256('pdp'),
    overallStatus: 'passed',
    notEvaluatedReason: null,
    taskCompleted: true,
    intentionalClickCount: 3,
    attemptedActions: { clicks: 3, formEntries: 0, navigations: 0, total: 3 },
    completedActions: { clicks: 3, formEntries: 0, navigations: 0, total: 3 },
    unsuccessfulAttempts: [],
    clickBudget,
    goalVerification,
    totalDurationMs: 250.5,
    isScriptedAutomationTiming: true,
    claimsGlobalOptimalPath: false,
    blockedRequests: 0,
    blockedMutationAttempts: 0,
    stepTraces,
    artifacts: [],
    interactionMetrics: [],
    blockers: [],
    startedAt: now,
    completedAt: now,
    ...overrides,
  };
  base.interactionMetrics =
    overrides.interactionMetrics ??
    evaluateViewportJourneyMetrics({
      overallStatus: base.overallStatus,
      notEvaluatedReason: base.notEvaluatedReason,
      taskCompleted: base.taskCompleted,
      intentionalClickCount: base.intentionalClickCount,
      clickBudget: base.clickBudget,
      goalVerification: base.goalVerification,
      stepTraces: base.stepTraces,
      unsuccessfulAttempts: base.unsuccessfulAttempts,
      totalDurationMs: base.totalDurationMs,
      blockedRequests: base.blockedRequests,
      blockedMutationAttempts: base.blockedMutationAttempts,
    });
  return base;
}

describe('Phase 4 M0-M1 journey contract & schema adapters', () => {
  it('enforces all 6 initial metrics without Hick\'s Law and validates schema projections', () => {
    const snapshot = buildMinimalSnapshot();
    const manifest = toSchemaUserJourneyManifest(snapshot, CHECKOUT_JOURNEY_DEFINITION);
    expect(UserJourneyManifestSchema.safeParse(manifest).success).toBe(true);
    expect(manifest.journeyId).toBe(CHECKOUT_JOURNEY_ID);
    expect(manifest.completionCriteria.nonPaymentGuarantee).toBe(true);

    const vpRun = buildViewportRun();
    expect(vpRun.interactionMetrics.map((m) => m.metricId)).toEqual([
      'scripted-task-completion',
      'intentional-click-count',
      'configurable-click-budget',
      'per-step-scripted-duration',
      'total-scripted-journey-duration',
      'action-and-destination-integrity',
    ]);
    expect(vpRun.interactionMetrics.some((m) => String(m.metricId).includes('hick'))).toBe(false);

    const now = '2026-12-25T00:00:00.000Z';
    const receipt: JourneyRunReceipt = JourneyRunReceiptSchema.parse({
      contractVersion: JOURNEY_CONTRACT_VERSION,
      runnerVersion: JOURNEY_RUNNER_VERSION,
      projectId: snapshot.project.projectId,
      revisionId: snapshot.project.revision.revisionId,
      runId: `jrun_${randomUUID()}`,
      journeyId: CHECKOUT_JOURNEY_ID,
      manifestVersion: '1.0.0',
      bundleSha256: sha256('bundle'),
      renderMode: 'frozen_original_http',
      configuredClickBudget: 3,
      captureScreenshots: false,
      screenshotLimitBytes: 5_000_000,
      isWcagResult: false,
      constraintsOptimization: false,
      isScriptedAutomationTiming: true,
      claimsGlobalOptimalPath: false,
      deferredMetrics: [...DEFERRED_JOURNEY_METRICS],
      viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
      viewportRuns: [vpRun],
      timings: {
        fixtureVerificationMs: 1.2,
        chromiumLaunchMs: 100.4,
        chromiumLaunches: 1,
        sessionMs: 360.8,
        totalBlockedRequests: 0,
        totalBlockedMutations: 0,
      },
      createdAt: now,
      completedAt: now,
    });

    const evals = toSchemaUserJourneyEvaluations(receipt);
    expect(evals).toHaveLength(1);
    expect(UserJourneyEvaluationSchema.safeParse(evals[0]).success).toBe(true);
    expect(evals[0].isScriptedAutomationTiming).toBe(true);

    const evidence = toSchemaJourneyEvidenceRecords(receipt);
    expect(evidence).toHaveLength(3);
    for (const record of evidence) {
      expect(EvidenceRecordSchema.safeParse(record).success).toBe(true);
      expect(record.evidenceKind).toBe('interaction_trace');
    }
  });

  it('rejects hardcoded or inconsistent intentional click counts', () => {
    const bad = buildViewportRun({ intentionalClickCount: 2 });
    expect(ViewportJourneyRunSchema.safeParse(bad).success).toBe(false);
  });

  it('rejects not_evaluated runs with non-null taskCompleted or missing reason', () => {
    const bad1 = buildViewportRun({
      overallStatus: 'not_evaluated',
      taskCompleted: false,
      notEvaluatedReason: 'Missing fixture.',
    });
    expect(ViewportJourneyRunSchema.safeParse(bad1).success).toBe(false);

    const bad2 = buildViewportRun({
      overallStatus: 'not_evaluated',
      taskCompleted: null,
      notEvaluatedReason: null,
    });
    expect(ViewportJourneyRunSchema.safeParse(bad2).success).toBe(false);
  });

  it('rejects passed runs when click budget is exceeded or non-payment guard fails', () => {
    const overBudget = buildViewportRun({
      overallStatus: 'passed',
      clickBudget: {
        maxIntentionalClicks: 2,
        measuredIntentionalClicks: 3,
        withinBudget: false,
        exceededBy: 1,
        isConfigurableStudyTarget: true,
        isUniversalUsabilityRequirement: false,
        claimsGlobalOptimalPath: false,
        note: 'Exceeded.',
      },
    });
    expect(ViewportJourneyRunSchema.safeParse(overBudget).success).toBe(false);

    const paymentViolated = buildViewportRun({
      overallStatus: 'passed',
      goalVerification: {
        evaluated: true,
        passed: true,
        destinationPageId: 'page_2222bbbb',
        destinationFilename: 'checkout.html',
        actualPathname: '/fixtures/ecommerce-bench/checkout.html',
        requiredSelectorsChecked: ['#checkout-form'],
        missingSelectors: [],
        expectedProductSku: 'lc-mug-01',
        expectedProductName: 'Kiln-Glazed Stoneware Mug',
        productPresent: true,
        statePreserved: true,
        nonPaymentGuardVerified: false,
        reason: null,
      },
    });
    expect(ViewportJourneyRunSchema.safeParse(paymentViolated).success).toBe(false);
  });

  it('rejects artifacts whose dimensions disagree with the owning viewport run', () => {
    const vpRunId = `jvpr_${randomUUID()}`;
    const badArtifact = buildViewportRun({
      viewportRunId: vpRunId,
      viewport: { width: 320, height: 640, deviceScaleFactor: 1 },
      artifacts: [
        {
          artifactId: `jart_${randomUUID()}`,
          viewportRunId: vpRunId,
          stepNumber: 1,
          capturePhase: 'after_step',
          pageId: 'page_1111aaaa',
          actualUrl: 'http://127.0.0.1:41234/fixtures/ecommerce-bench/product-detail.html',
          actualPathname: '/fixtures/ecommerce-bench/product-detail.html',
          actualStateFingerprint: sha256('state'),
          mimeType: 'image/png',
          byteLength: 1000,
          sha256: sha256('png'),
          width: 1280,
          height: 800,
          capturedAt: '2026-12-25T00:00:00.000Z',
        },
      ],
    });
    expect(ViewportJourneyRunSchema.safeParse(badArtifact).success).toBe(false);
  });
});

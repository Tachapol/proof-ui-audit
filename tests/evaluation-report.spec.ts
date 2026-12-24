import { deflateSync } from 'node:zlib';
import { expect, test, type Locator, type Page } from '@playwright/test';

const PROJECT_ID = 'prj_11111111-1111-4111-8111-111111111111';
const REV_1 = 'rev_11111111-1111-4111-8111-111111111111';
const JOB_1 = 'job_11111111-1111-4111-8111-111111111111';
const SET_A = 'set_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SET_MISSING = 'set_99999999-9999-4999-8999-999999999999';
const ART_CART_D = 'art_11111111-1111-4111-8111-111111111111';
const ART_CHECK_D = 'art_22222222-2222-4222-8222-222222222222';
const CAP_CART_D = 'cap_11111111-1111-4111-8111-111111111111';
const CAP_CHECK_D = 'cap_22222222-2222-4222-8222-222222222222';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([len, typeAndData, crc]);
}

function makeSolidPng(width: number, height: number, r: number, g: number, b: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((1 + width * 3) * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * (1 + width * 3);
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 3;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const PNG_LANDSCAPE = makeSolidPng(1280, 800, 248, 245, 241);

function artHref(capId: string, artId: string) {
  return `/api/projects/${PROJECT_ID}/intent/artifacts/${artId}?revisionId=${REV_1}&captureSetId=${SET_A}&captureId=${capId}`;
}

function makePolicyVersion(version: number, targetColor: string, rationale: string) {
  return {
    contractVersion: 'proofui.cta-intent/1.0.0',
    decisionId: `dec_${version}1111111-1111-4111-8111-111111111111`,
    projectId: PROJECT_ID,
    policyVersion: version,
    priorPolicyVersion: version - 1,
    action: 'standardize',
    status: 'approved',
    constraintsOptimization: false,
    applicableRevisionIds: [REV_1],
    rule: {
      ruleId: 'irule_11111111-1111-4111-8111-111111111111',
      cohort: 'checkout_progression',
      property: 'background-color',
      targetColor,
      applicableRevisionIds: [REV_1],
      scope: {
        pageIds: ['page_cart', 'page_checkout'],
        elementKeys: ['page_cart:#cart-btn', 'page_checkout:#checkout-btn'],
        browserRoles: ['link', 'button'],
        stateIds: ['state_cart_default_v1'],
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
      },
      rationale,
      approvedBy: 'local-designer',
      approvedAt: '2026-12-24T11:00:00.000Z',
    },
    exceptions: [],
    evidenceRefs: [
      {
        revisionId: REV_1,
        captureSetId: SET_A,
        observationIds: [`obs_${'1'.repeat(64)}`, `obs_${'2'.repeat(64)}`],
      },
    ],
    rationale,
    decidedBy: 'local-designer',
    decidedAt: '2026-12-24T11:00:00.000Z',
    authMode: 'owner_session',
  };
}

function makeObservations() {
  return [
    {
      projectId: PROJECT_ID,
      revisionId: REV_1,
      contractVersion: 'proofui.cta-intent/1.0.0',
      captureSetId: SET_A,
      captureId: CAP_CART_D,
      observationId: `obs_${'1'.repeat(64)}`,
      pageId: 'page_cart',
      route: '/cart.html',
      url: 'http://127.0.0.1:4567/fixtures/cart.html',
      stateId: 'state_cart_default_v1',
      stateDefinition: {},
      stateFingerprint: 'f'.repeat(64),
      renderMode: 'frozen_original_http',
      sourceContentSha256: 'a'.repeat(64),
      bundleSha256: 'b'.repeat(64),
      viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
      renderEnvironment: { browser: 'chromium', version: 'test', colorScheme: 'light', reducedMotion: 'reduce' },
      capturedAt: '2026-12-24T10:05:00.000Z',
      provenance: { sourceKind: 'observed', method: 'deterministic_dom', producerVersion: 'cta-dom/1.0.2' },
      ctaRole: 'primary_cta',
      element: { key: 'page_cart:#cart-btn', selector: '#cart-btn', accessibleName: 'Proceed to Checkout', bounds: { x: 80, y: 120, width: 240, height: 48 } },
      classification: { cohort: 'checkout_progression', method: 'semantic_context', version: 1, browserRole: 'link', nativeAction: 'navigate', workflowAction: 'navigate_to_checkout', workflowMappingVersion: 'workflow-map/1.0.0', basis: 'fixture' },
      color: { property: 'background-color', computed: 'rgb(158, 63, 28)', normalized: '#9E3F1C' },
      artifact: { id: ART_CART_D, captureId: CAP_CART_D, href: artHref(CAP_CART_D, ART_CART_D), mimeType: 'image/png', sha256: 'c'.repeat(64), byteLength: PNG_LANDSCAPE.length, width: 1280, height: 800 },
      evaluationStatus: 'verified',
      reason: null,
      durationMs: 12,
    },
    {
      projectId: PROJECT_ID,
      revisionId: REV_1,
      contractVersion: 'proofui.cta-intent/1.0.0',
      captureSetId: SET_A,
      captureId: CAP_CHECK_D,
      observationId: `obs_${'2'.repeat(64)}`,
      pageId: 'page_checkout',
      route: '/checkout.html',
      url: 'http://127.0.0.1:4567/fixtures/checkout.html',
      stateId: 'state_cart_default_v1',
      stateDefinition: {},
      stateFingerprint: 'f'.repeat(64),
      renderMode: 'frozen_original_http',
      sourceContentSha256: 'd'.repeat(64),
      bundleSha256: 'b'.repeat(64),
      viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
      renderEnvironment: { browser: 'chromium', version: 'test', colorScheme: 'light', reducedMotion: 'reduce' },
      capturedAt: '2026-12-24T10:05:00.000Z',
      provenance: { sourceKind: 'observed', method: 'deterministic_dom', producerVersion: 'cta-dom/1.0.2' },
      ctaRole: 'primary_cta',
      element: { key: 'page_checkout:#checkout-btn', selector: '#checkout-btn', accessibleName: 'Confirm Test Reservation', bounds: { x: 100, y: 180, width: 280, height: 48 } },
      classification: { cohort: 'checkout_progression', method: 'semantic_context', version: 1, browserRole: 'button', nativeAction: 'submit', workflowAction: 'submit_test_reservation', workflowMappingVersion: 'workflow-map/1.0.0', basis: 'fixture' },
      color: { property: 'background-color', computed: 'rgb(158, 63, 28)', normalized: '#9E3F1C' },
      artifact: { id: ART_CHECK_D, captureId: CAP_CHECK_D, href: artHref(CAP_CHECK_D, ART_CHECK_D), mimeType: 'image/png', sha256: 'e'.repeat(64), byteLength: PNG_LANDSCAPE.length, width: 1280, height: 800 },
      evaluationStatus: 'verified',
      reason: null,
      durationMs: 12,
    },
  ];
}

function makeReport(opts: { policyVersion: number | null; integrityFailure?: boolean }) {
  const obs = makeObservations();
  const v1 = makePolicyVersion(1, '#9E3F1C', 'Approve terracotta');
  const v2 = makePolicyVersion(2, '#7B3F00', 'Require espresso brown');
  const selectedPolicy = opts.policyVersion === 1 ? v1 : opts.policyVersion === 2 ? v2 : null;
  const approvedOutcome = opts.policyVersion === 1 ? 'conforms' : opts.policyVersion === 2 ? 'policy_violation' : null;
  const integrityFailures = opts.integrityFailure
    ? [
        {
          captureId: CAP_CHECK_D,
          observationId: obs[1].observationId,
          artifactId: ART_CHECK_D,
          code: 'artifact_integrity_mismatch',
          reasonCode: 'screenshot_missing',
          detail: 'Viewport screenshot artifact is missing.',
        },
      ]
    : [];

  return {
    contractVersion: 'proofui.evaluation-report/1.0.0',
    generatedAt: '2026-12-24T12:00:00.000Z',
    project: {
      projectId: PROJECT_ID,
      projectName: 'E-Commerce Benchmark',
      revisionId: REV_1,
      revisionStatus: 'locked',
      revisionLabel: 'Baseline',
      sourceMode: 'static_bundle',
      lockedAt: '2026-12-24T09:00:00.000Z',
      bundleSha256: 'b'.repeat(64),
      frozenFixtureRef: null,
    },
    selection: {
      revisionId: REV_1,
      jobId: JOB_1,
      captureSetId: SET_A,
      policyVersion: opts.policyVersion,
    },
    invariants: {
      hasCollapsedCompositeScore: false,
      isReadOnly: true,
      constraintsOptimization: false,
      ctaIntentIsWcagResult: false,
    },
    executiveSummary: {
      totalPages: 2,
      pagesAuditedInSelectedJob: 2,
      pageAuditStatus: 'completed',
      pageAuditCoverage: { applicable: 2, passed: 1, failed: 1, needsReview: 0, notEvaluated: 0, notApplicable: 0 },
      ctaIntentStatus: 'evaluated',
      ctaIntentSlotSummary: { planned: 2, attempted: 2, verified: opts.integrityFailure ? 1 : 2, needsReview: 0, notEvaluated: opts.integrityFailure ? 1 : 0, integrityFailures: integrityFailures.length },
      approvedPolicyStatus: opts.policyVersion !== null ? 'evaluated_applicable' : 'not_selected',
      approvedPolicyVersion: opts.policyVersion,
      policyHistoryCount: 2,
      latestPolicyVersion: 2,
      journeyEvaluationStatus: 'not_evaluated',
      recommendationCounts: { P0: integrityFailures.length, P1: opts.policyVersion === 2 ? 2 : 1, P2: 0, P3: 0, total: (integrityFailures.length ? 1 : 0) + (opts.policyVersion === 2 ? 2 : 1) },
      integrityFailureCount: integrityFailures.length,
    },
    projectMap: {
      entryPageId: 'page_cart',
      graphVersion: 1,
      pages: [
        { pageId: 'page_cart', routePath: '/cart.html', canonicalFilename: 'cart.html', title: 'Cart', pageGoal: null, contentHash: 'a'.repeat(64), sourceMode: 'static_bundle', sharedComponentIds: [], latestAuditCheckpoint: null, storedCoverage: { applicable: 1, passed: 0, failed: 1, needsReview: 0, notEvaluated: 0, notApplicable: 0 }, selectedJobStatus: 'completed', selectedJobCoverage: { applicable: 1, passed: 0, failed: 1, needsReview: 0, notEvaluated: 0, notApplicable: 0 } },
        { pageId: 'page_checkout', routePath: '/checkout.html', canonicalFilename: 'checkout.html', title: 'Checkout', pageGoal: null, contentHash: 'd'.repeat(64), sourceMode: 'static_bundle', sharedComponentIds: [], latestAuditCheckpoint: null, storedCoverage: { applicable: 1, passed: 1, failed: 0, needsReview: 0, notEvaluated: 0, notApplicable: 0 }, selectedJobStatus: 'completed', selectedJobCoverage: { applicable: 1, passed: 1, failed: 0, needsReview: 0, notEvaluated: 0, notApplicable: 0 } },
      ],
      edgeSummary: { total: 1, byTargetKind: { internal_page: 1 }, byDiscoveryStatus: { statically_discovered: 1 }, byVerificationStatus: { unverified: 1 } },
      edges: [{ edgeId: 'edge_1', fromNodeId: 'page_cart', toNodeId: 'page_checkout', targetKind: 'internal_page', actionLabel: 'Proceed to Checkout', hrefOrAction: '/checkout.html', discoveryStatus: 'statically_discovered', verificationStatus: 'unverified' }],
      sharedComponents: [],
    },
    pageAudit: {
      status: 'evaluated',
      notEvaluatedReason: null,
      job: { jobId: JOB_1, mode: 'quick_audit', status: 'completed', lockedRevisionId: REV_1, targetType: 'project', scopedPageCount: 2, coverage: { totalTasks: 2, completedTasks: 2, failedTasks: 0, skippedTasks: 0 }, createdAt: '2026-12-24T09:59:00.000Z', startedAt: '2026-12-24T09:59:10.000Z', completedAt: '2026-12-24T10:00:00.000Z' },
      pages: [
        { pageId: 'page_cart', routePath: '/cart.html', title: 'Cart', taskStatus: 'completed', attemptCount: 1, error: null, checkpoint: { jobId: JOB_1, revisionId: REV_1, completedAt: '2026-12-24T10:00:00.000Z' }, coverage: { applicable: 1, passed: 0, failed: 1, needsReview: 0, notEvaluated: 0, notApplicable: 0 }, metrics: [{ metricId: 'color-contrast', title: 'Color contrast', pillar: 'accessibility', group: 'ui', criterion: 'WCAG 1.4.3', priority: 'P1', status: 'fail', applicability: 'applicable', viewport: '1280px', affectedCount: 1, measuredSummary: '2.9:1 below 4.5:1', recommendation: 'Increase contrast.', samples: [] }] },
        { pageId: 'page_checkout', routePath: '/checkout.html', title: 'Checkout', taskStatus: 'completed', attemptCount: 1, error: null, checkpoint: { jobId: JOB_1, revisionId: REV_1, completedAt: '2026-12-24T10:00:00.000Z' }, coverage: { applicable: 1, passed: 1, failed: 0, needsReview: 0, notEvaluated: 0, notApplicable: 0 }, metrics: [{ metricId: 'color-contrast', title: 'Color contrast', pillar: 'accessibility', group: 'ui', criterion: 'WCAG 1.4.3', priority: 'P1', status: 'pass', applicability: 'applicable', viewport: '1280px', affectedCount: 0, measuredSummary: '7.1:1', recommendation: 'None.', samples: [] }] },
      ],
    },
    ctaIntent: {
      status: 'evaluated',
      notEvaluatedReason: null,
      isWcagResult: false,
      constraintsOptimization: false,
      captureSet: { captureSetId: SET_A, status: opts.integrityFailure ? 'partial' : 'completed', bundleSha256: 'b'.repeat(64), stateId: 'state_cart_default_v1', renderMode: 'frozen_original_http', producerVersions: ['cta-dom/1.0.2'], workflowMappingVersion: 'workflow-map/1.0.0', summary: { planned: 2, attempted: 2, verified: opts.integrityFailure ? 1 : 2, needsReview: 0, notEvaluated: opts.integrityFailure ? 1 : 0, integrityFailures: integrityFailures.length }, timings: null, createdAt: null, completedAt: null },
      observedTokens: [{ key: '#9E3F1C|rgb(158, 63, 28)', normalized: '#9E3F1C', computed: 'rgb(158, 63, 28)', verified: true, slotCount: 2, locations: [{ observationId: obs[0].observationId, route: '/cart.html', viewportKey: '1280x800@1', browserRole: 'link', workflowAction: 'navigate_to_checkout', accessibleName: 'Proceed to Checkout' }] }],
      evaluation: {
        contractVersion: 'proofui.cta-intent/1.0.0',
        workflowMappingVersion: 'workflow-map/1.0.0',
        projectId: PROJECT_ID,
        revisionId: REV_1,
        captureSetId: SET_A,
        bundleSha256: 'b'.repeat(64),
        stateId: 'state_cart_default_v1',
        renderMode: 'frozen_original_http',
        producerVersions: ['cta-dom/1.0.2'],
        policyVersion: opts.policyVersion,
        policyStatus: opts.policyVersion !== null ? 'approved' : null,
        isWcagResult: false,
        constraintsOptimization: false,
        integrityFailures,
        excludedCount: 0,
        excludedSlots: [],
        viewports: [
          {
            viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
            viewportKey: '1280x800@1',
            cohort: 'checkout_progression',
            missingSlots: [],
            incompatibleReasons: [],
            observed: { sourceKind: 'observed', outcome: 'equal', matchingColor: '#9E3F1C', slots: obs },
            inferred: { sourceKind: 'inferred', method: 'cohort_color_observation', version: 1, advisoryOnly: true, hasPolicyForce: false, summary: 'Observed matching primary CTA fill (#9E3F1C) across Cart and Checkout.', observationIds: [obs[0].observationId, obs[1].observationId] },
            approved: selectedPolicy
              ? {
                  sourceKind: 'designer_approved',
                  policyVersion: selectedPolicy.policyVersion,
                  ruleId: selectedPolicy.rule.ruleId,
                  targetColor: selectedPolicy.rule.targetColor,
                  applicable: true,
                  inapplicabilityReason: null,
                  outcome: approvedOutcome,
                  slotOutcomes: obs.map((o) => ({ observationId: o.observationId, pageId: o.pageId, route: o.route, elementKey: o.element.key, browserRole: o.classification.browserRole, workflowAction: o.classification.workflowAction, normalizedColor: o.color.normalized, outcome: approvedOutcome, exceptionId: null, reason: null })),
                }
              : null,
            effectiveOutcome: approvedOutcome ?? 'equal',
            isWcagResult: false,
            constraintsOptimization: false,
          },
        ],
        evaluatedAt: '2026-12-24T12:00:00.000Z',
      },
      observations: obs,
      integrityFailures,
      selectedPolicy,
      policyHistory: { latestVersion: 2, totalVersions: 2, versions: [v1, v2] },
    },
    userJourneys: { status: 'not_evaluated', notEvaluatedReason: 'No scripted user journey evaluations are recorded on this project revision (Phase 3 P0 audit-only scope; interactive journeys are P1).', manifestsCount: 0, evaluations: [] },
    prioritizedRecommendations: [
      ...(integrityFailures.length
        ? [{ id: 'rec:evidence_integrity:cta_artifacts', priority: 'P0', sourceDomain: 'evidence_integrity', isWcagResult: false, status: 'integrity_failure', title: 'CTA artifact integrity failure (1 slot)', summary: '1 screenshot artifact failed integrity verification.', criterionOrRule: 'artifact_integrity_mismatch', affectedPages: [{ pageId: 'page_checkout', routePath: '/checkout.html' }], evidenceRefs: [obs[1].observationId], recommendation: 'Re-capture the set.', rationale: 'Corrupt evidence cannot verify color.' }]
        : []),
      { id: 'rec:page_metric:color-contrast', priority: 'P1', sourceDomain: 'page_audit_wcag', isWcagResult: true, status: 'fail', title: 'Color contrast (1 page)', summary: '/cart.html: 2.9:1 below 4.5:1', criterionOrRule: 'WCAG 1.4.3', affectedPages: [{ pageId: 'page_cart', routePath: '/cart.html' }], evidenceRefs: ['page_cart:color-contrast'], recommendation: 'Increase contrast.', rationale: 'WCAG-mapped page audit finding.' },
      ...(opts.policyVersion === 2
        ? [{ id: 'rec:cta_policy_violation:1280x800@1:v2', priority: 'P1', sourceDomain: 'cta_intent_policy', isWcagResult: false, status: 'policy_violation', title: 'CTA policy v2 violation at 1280×800', summary: 'Approved target #7B3F00 violated.', criterionOrRule: 'policy:v2', affectedPages: [{ pageId: 'page_cart', routePath: '/cart.html' }, { pageId: 'page_checkout', routePath: '/checkout.html' }], evidenceRefs: [obs[0].observationId], recommendation: 'Align background-color.', rationale: 'Design-policy result, not WCAG.' }]
        : []),
    ],
    disclaimers: ['No unvalidated single collapsed composite score is computed.'],
    limitations: ['Automated checks do not prove human usability.'],
  };
}

async function setupRoutes(page: Page, opts?: { integrityFailure?: boolean; missingCaptureSet?: boolean }) {
  const v1 = makePolicyVersion(1, '#9E3F1C', 'Approve terracotta');
  const v2 = makePolicyVersion(2, '#7B3F00', 'Require espresso brown');

  await page.route('**/api/projects', (route) =>
    route.fulfill({
      json: {
        projects: [{ projectId: PROJECT_ID, projectName: 'E-Commerce Benchmark', revisionId: REV_1, pageCount: 2 }],
      },
    }),
  );

  await page.route(`**/api/projects/${PROJECT_ID}`, (route) =>
    route.fulfill({
      json: {
        project: {
          projectId: PROJECT_ID,
          projectName: 'E-Commerce Benchmark',
          revision: { revisionId: REV_1 },
          jobs: [{ jobId: JOB_1, status: 'completed', lockedRevisionId: REV_1 }],
        },
        auditSelection: { revisionId: REV_1, activeJobId: null, defaultJobId: JOB_1 },
      },
    }),
  );

  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets*`, (route) =>
    route.fulfill({
      json: {
        contractVersion: 'proofui.cta-intent/1.0.0',
        workflowMappingVersion: 'workflow-map/1.0.0',
        projectId: PROJECT_ID,
        revisionId: REV_1,
        state: 'available',
        captureSets: [{ contractVersion: 'proofui.cta-intent/1.0.0', projectId: PROJECT_ID, revisionId: REV_1, captureSetId: SET_A, status: 'completed', bundleSha256: 'b'.repeat(64), stateId: 'state_cart_default_v1', renderMode: 'frozen_original_http', screenshotLimitBytes: 5_000_000, producerVersions: ['cta-dom/1.0.2'], workflowMappingVersion: 'workflow-map/1.0.0', isWcagResult: false, constraintsOptimization: false, summary: { planned: 2, attempted: 2, verified: 2, needsReview: 0, notEvaluated: 0, integrityFailures: 0 }, observations: [], integrityFailures: [], timings: null, error: null, createdAt: null, updatedAt: null, completedAt: null }],
      },
    }),
  );

  await page.route(`**/api/projects/${PROJECT_ID}/intent/policy-decisions`, (route) =>
    route.fulfill({
      json: {
        contractVersion: 'proofui.cta-intent/1.0.0',
        projectId: PROJECT_ID,
        latestVersion: 2,
        constraintsOptimization: false,
        versions: [v1, v2],
      },
    }),
  );

  await page.route(`**/api/projects/${PROJECT_ID}/intent/artifacts/**`, (route) =>
    route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      body: PNG_LANDSCAPE,
    }),
  );

  await page.route(`**/api/projects/${PROJECT_ID}/report*`, (route) => {
    const url = new URL(route.request().url());
    const cs = url.searchParams.get('captureSetId');
    if (opts?.missingCaptureSet && cs === SET_MISSING) {
      return route.fulfill({
        status: 404,
        json: { error: { code: 'not_found', message: 'Pinned capture set not found.' } },
      });
    }
    if (url.searchParams.get('format') === 'markdown') {
      return route.fulfill({
        status: 200,
        contentType: 'text/markdown; charset=utf-8',
        headers: { 'Content-Disposition': `attachment; filename="proofui-evaluation-report-${PROJECT_ID}-${REV_1.slice(0, 14)}.md"` },
        body: '# ProofUI Designer Evaluation Report\n',
      });
    }
    const pvRaw = url.searchParams.get('policyVersion');
    const policyVersion = pvRaw ? Number(pvRaw) : null;
    return route.fulfill({
      status: 200,
      contentType: 'application/json; charset=utf-8',
      json: makeReport({ policyVersion, integrityFailure: opts?.integrityFailure }),
    });
  });
}

async function expectOverlayAligned(img: Locator, overlay: Locator, tolerancePx = 2) {
  await expect(img).toBeVisible();
  await expect(overlay).toBeVisible();
  const imgBox = await img.boundingBox();
  const overlayBox = await overlay.boundingBox();
  expect(imgBox).not.toBeNull();
  expect(overlayBox).not.toBeNull();
  const meta = await overlay.evaluate((el) => ({
    bx: Number(el.getAttribute('data-bounds-x')),
    by: Number(el.getAttribute('data-bounds-y')),
    bw: Number(el.getAttribute('data-bounds-width')),
    bh: Number(el.getAttribute('data-bounds-height')),
    aw: Number(el.getAttribute('data-artifact-width')),
    ah: Number(el.getAttribute('data-artifact-height')),
  }));
  const expectedLeft = imgBox!.x + (meta.bx / meta.aw) * imgBox!.width;
  const expectedTop = imgBox!.y + (meta.by / meta.ah) * imgBox!.height;
  expect(Math.abs(overlayBox!.x - expectedLeft)).toBeLessThanOrEqual(tolerancePx);
  expect(Math.abs(overlayBox!.y - expectedTop)).toBeLessThanOrEqual(tolerancePx);
}

test('renders all report sections, switches explicit policyVersion, and aligns screenshot overlays', async ({ page }) => {
  await setupRoutes(page);
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.goto(`/report?project=${PROJECT_ID}&revision=${REV_1}&job=${JOB_1}&captureSet=${SET_A}`);

  await expect(page.getByRole('heading', { name: 'Designer Evaluation Report' })).toBeVisible();
  await expect(page.getByText('No single collapsed composite score is computed.')).toBeVisible();
  await expect(page.getByRole('heading', { name: '1. Executive Summary & Coverage' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '2. Project Map Overview' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '3. Page-Level Audit Results (36-Metric Evidence)' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '4. Cross-Page CTA Intent & Approved Policy' })).toBeVisible();
  await expect(page.getByRole('heading', { name: '5. User Journey Evaluations' })).toBeVisible();
  await expect(page.getByRole('heading', { name: /6\. Prioritized Recommendations/ })).toBeVisible();
  await expect(page.getByRole('heading', { name: '7. Scope, Disclaimers & Technical Provenance' })).toBeVisible();

  // Default omits policyVersion -> observed only.
  await expect(page.getByTestId('report-vp-1280x800@1')).toContainText('Observed Match');
  await expect(page.getByTestId('report-vp-1280x800@1')).toContainText('No policy version selected');

  // Verify screenshot overlay alignment and inspector modal.
  await expectOverlayAligned(
    page.getByTestId('cta-screenshot-img').first(),
    page.getByTestId('cta-bounding-box').first(),
  );
  await page.getByRole('button', { name: 'Inspect screenshot' }).first().click();
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).not.toBeVisible();

  // Explicit v1 -> Conforms; persists in URL across reload.
  await page.getByLabel('Policy Version (Explicit)').selectOption('1');
  await expect(page.getByTestId('report-vp-1280x800@1')).toContainText('Conforms');
  expect(page.url()).toContain('policyVersion=1');
  await page.reload();
  await expect(page.getByTestId('report-vp-1280x800@1')).toContainText('Conforms');

  // Explicit v2 -> Policy Violation while Observed stays Observed Match.
  await page.getByLabel('Policy Version (Explicit)').selectOption('2');
  await expect(page.getByTestId('report-vp-1280x800@1')).toContainText('Observed Match');
  await expect(page.getByTestId('report-vp-1280x800@1')).toContainText('Policy Violation');

  // Export links carry pinned identifiers.
  const jsonHref = await page.getByRole('link', { name: 'Export JSON' }).getAttribute('href');
  const mdHref = await page.getByRole('link', { name: 'Export Markdown' }).getAttribute('href');
  expect(jsonHref).toContain('format=json');
  expect(jsonHref).toContain('policyVersion=2');
  expect(mdHref).toContain('format=markdown');
  expect(mdHref).toContain('policyVersion=2');
});

test('preserves pinned missing captureSet on 404 without silent substitution', async ({ page }) => {
  await setupRoutes(page, { missingCaptureSet: true });
  await page.goto(`/report?project=${PROJECT_ID}&revision=${REV_1}&job=${JOB_1}&captureSet=${SET_MISSING}`);
  await expect(page.getByRole('alert').filter({ hasText: 'not_found' })).toBeVisible();
  await expect(page.getByLabel('CTA Capture Set')).toHaveValue(SET_MISSING);
});

test('renders artifact integrity alert and keeps zero horizontal overflow at 320px mobile', async ({ page }) => {
  await setupRoutes(page, { integrityFailure: true });
  await page.setViewportSize({ width: 320, height: 640 });
  await page.goto(`/report?project=${PROJECT_ID}&revision=${REV_1}&job=${JOB_1}&captureSet=${SET_A}`);

  await expect(page.getByRole('alert').filter({ hasText: 'Artifact integrity failure detected.' })).toBeVisible();
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.clientWidth);

  // Mobile selector drawer toggles cleanly.
  const toggle = page.getByRole('button', { name: 'Selectors' });
  await expect(toggle).toBeVisible();
  await toggle.click();
  await expect(page.getByLabel('Policy Version (Explicit)')).toBeVisible();
});

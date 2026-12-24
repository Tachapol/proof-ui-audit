import { describe, expect, it } from 'vitest';
import {
  buildScopedExceptionPayload,
  buildStandardizePayload,
  deriveCandidateTokenSummary,
  findEligibleExceptionSlots,
  findEligibleStandardizeViewports,
  formatApprovedOutcome,
  formatInapplicabilityReason,
  formatPolicyActionLabel,
  normalizeHexInput,
} from '../policy';
import type { ApiCaptureSetResponse, ApiObservation, M4PolicyVersion } from '../types';

const PROJECT_ID = 'prj_11111111-1111-4111-8111-111111111111';
const REV_1 = 'rev_11111111-1111-4111-8111-111111111111';
const REV_2 = 'rev_22222222-2222-4222-8222-222222222222';
const SET_A = 'set_11111111-1111-4111-8111-111111111111';

function makeObs(opts: {
  suffix: string;
  route: string;
  pageId: string;
  viewport: { width: 1280; height: 800; deviceScaleFactor: 1 } | { width: 320; height: 640; deviceScaleFactor: 1 };
  browserRole: 'link' | 'button';
  workflowAction: 'navigate_to_checkout' | 'submit_test_reservation';
  selector: string;
  color: string;
  status?: 'verified' | 'needs_review' | 'not_evaluated';
  stateId?: 'state_cart_default_v1';
}): ApiObservation {
  const capId = `cap_${opts.suffix.repeat(8)}-${opts.suffix.repeat(4)}-4${opts.suffix.repeat(3)}-8${opts.suffix.repeat(3)}-${opts.suffix.repeat(12)}`;
  const artId = `art_${opts.suffix.repeat(8)}-${opts.suffix.repeat(4)}-4${opts.suffix.repeat(3)}-8${opts.suffix.repeat(3)}-${opts.suffix.repeat(12)}`;
  const verified = (opts.status ?? 'verified') === 'verified';
  return {
    projectId: PROJECT_ID,
    revisionId: REV_1,
    contractVersion: 'proofui.cta-intent/1.0.0',
    captureSetId: SET_A,
    captureId: capId,
    observationId: `obs_${opts.suffix.repeat(64)}`,
    pageId: opts.pageId,
    route: opts.route,
    url: `http://127.0.0.1:4567/fixtures/ecommerce-bench${opts.route}?reset=1&seed=default`,
    stateId: opts.stateId ?? 'state_cart_default_v1',
    stateDefinition: {
      seed: 'default',
      fixtureVersion: '1.0.0',
      items: [{ sku: 'lc-mug-01', glaze: 'Ochre Ash', quantity: 1 }],
      promoCode: '',
      shippingMethod: 'standard',
      lastOrderId: null,
      interaction: 'resting',
    },
    stateFingerprint: 'a'.repeat(64),
    renderMode: 'frozen_original_http',
    sourceContentSha256: 'b'.repeat(64),
    bundleSha256: 'c'.repeat(64),
    viewport: opts.viewport,
    renderEnvironment: { browser: 'chromium', version: '153.0.0', colorScheme: 'light', reducedMotion: 'reduce' },
    capturedAt: '2026-12-24T00:00:00.000Z',
    provenance: { sourceKind: 'observed', method: 'deterministic_dom', producerVersion: 'cta-dom/1.0.2' },
    ctaRole: verified ? 'primary_cta' : null,
    element: verified
      ? {
          key: `${opts.pageId}:${opts.selector}`,
          selector: opts.selector,
          accessibleName: opts.browserRole === 'link' ? 'Proceed to Checkout' : 'Confirm Reservation',
          bounds: { x: 100, y: 200, width: 180, height: 44 },
        }
      : null,
    classification: verified
      ? {
          cohort: 'checkout_progression',
          method: 'semantic_context',
          version: 1,
          browserRole: opts.browserRole,
          nativeAction: opts.browserRole === 'link' ? 'navigate' : 'submit',
          workflowAction: opts.workflowAction,
          workflowMappingVersion: 'workflow-map/1.0.0',
          basis: 'Reviewed frozen mapping',
        }
      : null,
    color: {
      property: 'background-color',
      computed: 'rgb(158, 63, 28)',
      normalized: verified ? opts.color : null,
    },
    artifact: verified
      ? {
          id: artId,
          captureId: capId,
          href: `/api/projects/${PROJECT_ID}/intent/artifacts/${artId}?revisionId=${REV_1}&captureSetId=${SET_A}&captureId=${capId}`,
          mimeType: 'image/png',
          sha256: 'd'.repeat(64),
          byteLength: 1200,
          width: opts.viewport.width,
          height: opts.viewport.height,
        }
      : null,
    evaluationStatus: opts.status ?? 'verified',
    reason: null,
    durationMs: 12,
  };
}

function makeSet(observations: ApiObservation[]): ApiCaptureSetResponse {
  return {
    contractVersion: 'proofui.cta-intent/1.0.0',
    projectId: PROJECT_ID,
    revisionId: REV_1,
    captureSetId: SET_A,
    status: 'completed',
    bundleSha256: 'c'.repeat(64),
    stateId: 'state_cart_default_v1',
    renderMode: 'frozen_original_http',
    screenshotLimitBytes: 5_000_000,
    producerVersions: ['cta-dom/1.0.2'],
    workflowMappingVersion: 'workflow-map/1.0.0',
    isWcagResult: false,
    constraintsOptimization: false,
    summary: {
      planned: observations.length,
      attempted: observations.length,
      verified: observations.filter((o) => o.evaluationStatus === 'verified').length,
      needsReview: observations.filter((o) => o.evaluationStatus === 'needs_review').length,
      notEvaluated: observations.filter((o) => o.evaluationStatus === 'not_evaluated').length,
      integrityFailures: 0,
    },
    observations,
    integrityFailures: [],
    timings: null,
    error: null,
    createdAt: null,
    updatedAt: null,
    completedAt: null,
  };
}

function makeApprovedV1(checkoutMobile: ApiObservation): M4PolicyVersion {
  return {
    contractVersion: 'proofui.cta-intent/1.0.0',
    decisionId: 'dec_11111111-1111-4111-8111-111111111111',
    projectId: PROJECT_ID,
    policyVersion: 1,
    priorPolicyVersion: 0,
    action: 'standardize',
    status: 'approved',
    constraintsOptimization: false,
    applicableRevisionIds: [REV_1],
    rule: {
      ruleId: 'rule_11111111-1111-4111-8111-111111111111',
      cohort: 'checkout_progression',
      property: 'background-color',
      targetColor: '#9E3F1C',
      applicableRevisionIds: [REV_1],
      scope: {
        pageIds: ['page_cart1111', 'page_check2222'],
        elementKeys: ['page_cart1111:#cart-proceed-checkout', 'page_check2222:#checkout-submit-btn'],
        browserRoles: ['button', 'link'],
        stateIds: ['state_cart_default_v1'],
        viewports: [
          { width: 1280, height: 800, deviceScaleFactor: 1 },
          { width: 320, height: 640, deviceScaleFactor: 1 },
        ],
      },
      rationale: 'Standardize primary CTA color.',
      approvedBy: 'local-designer',
      approvedAt: '2026-12-24T12:00:00.000Z',
    },
    exceptions: [],
    evidenceRefs: [
      {
        revisionId: REV_1,
        captureSetId: SET_A,
        observationIds: [checkoutMobile.observationId],
      },
    ],
    rationale: 'Standardize primary CTA color.',
    decidedBy: 'local-designer',
    decidedAt: '2026-12-24T12:00:00.000Z',
    authMode: 'owner_session',
  };
}

describe('M4 policy domain helpers', () => {
  const cartDesktop = makeObs({
    suffix: '1', route: '/cart.html', pageId: 'page_cart1111', viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
    browserRole: 'link', workflowAction: 'navigate_to_checkout', selector: '#cart-proceed-checkout', color: '#9E3F1C',
  });
  const checkoutDesktop = makeObs({
    suffix: '2', route: '/checkout.html', pageId: 'page_check2222', viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
    browserRole: 'button', workflowAction: 'submit_test_reservation', selector: '#checkout-submit-btn', color: '#9E3F1C',
  });
  const cartMobile = makeObs({
    suffix: '3', route: '/cart.html', pageId: 'page_cart1111', viewport: { width: 320, height: 640, deviceScaleFactor: 1 },
    browserRole: 'link', workflowAction: 'navigate_to_checkout', selector: '#cart-proceed-checkout', color: '#9E3F1C',
  });
  const checkoutMobile = makeObs({
    suffix: '4', route: '/checkout.html', pageId: 'page_check2222', viewport: { width: 320, height: 640, deviceScaleFactor: 1 },
    browserRole: 'button', workflowAction: 'submit_test_reservation', selector: '#checkout-submit-btn', color: '#315C8F',
  });

  it('normalizes hex colors strictly', () => {
    expect(normalizeHexInput('#9e3f1c')).toBe('#9E3F1C');
    expect(normalizeHexInput('  #315C8F  ')).toBe('#315C8F');
    expect(normalizeHexInput('#9E3')).toBeNull();
    expect(normalizeHexInput('rgb(158, 63, 28)')).toBeNull();
  });

  it('derives matching, divergent, and incomplete candidate summaries', () => {
    expect(deriveCandidateTokenSummary(makeSet([cartDesktop, checkoutDesktop]), null)).toMatchObject({
      kind: 'matching',
      suggestedColor: '#9E3F1C',
      viewportKeys: ['1280x800@1'],
    });
    expect(deriveCandidateTokenSummary(makeSet([cartDesktop, checkoutDesktop, cartMobile, checkoutMobile]), null)).toMatchObject({
      kind: 'divergent',
      suggestedColor: '#9E3F1C',
      observedColors: ['#315C8F', '#9E3F1C'],
    });
    expect(deriveCandidateTokenSummary(makeSet([cartDesktop]), null)).toMatchObject({
      kind: 'incomplete',
      viewportKeys: [],
    });
  });

  it('builds strict standardize payload with explicit non-wildcard arrays and validates inputs', () => {
    const captureSet = makeSet([cartDesktop, checkoutDesktop, cartMobile, checkoutMobile]);
    const eligible = findEligibleStandardizeViewports(captureSet);
    expect(eligible).toHaveLength(2);

    expect(buildStandardizePayload({
      revisionId: REV_1,
      captureSetId: SET_A,
      expectedPriorVersion: 0,
      selectedViewportKeys: ['1280x800@1'],
      eligibleViewports: eligible,
      targetColorRaw: 'bad',
      rationaleRaw: 'Valid rationale',
    })).toMatchObject({ ok: false, field: 'targetColor' });

    expect(buildStandardizePayload({
      revisionId: REV_1,
      captureSetId: SET_A,
      expectedPriorVersion: 0,
      selectedViewportKeys: [],
      eligibleViewports: eligible,
      targetColorRaw: '#7B3F00',
      rationaleRaw: 'Valid rationale',
    })).toMatchObject({ ok: false, field: 'viewports' });

    expect(buildStandardizePayload({
      revisionId: REV_1,
      captureSetId: SET_A,
      expectedPriorVersion: 0,
      selectedViewportKeys: ['1280x800@1'],
      eligibleViewports: eligible,
      targetColorRaw: '#7b3f00',
      rationaleRaw: 'ab',
    })).toMatchObject({ ok: false, field: 'rationale' });

    const ok = buildStandardizePayload({
      revisionId: REV_1,
      captureSetId: SET_A,
      expectedPriorVersion: 0,
      selectedViewportKeys: ['1280x800@1', '320x640@1'],
      eligibleViewports: eligible,
      targetColorRaw: '#7b3f00',
      rationaleRaw: '  Standardize brand CTA target across both viewports.  ',
    });
    expect(ok.ok).toBe(true);
    if (!ok.ok) return;
    expect(ok.payload).toEqual({
      action: 'standardize',
      expectedPriorVersion: 0,
      cohort: 'checkout_progression',
      property: 'background-color',
      targetColor: '#7B3F00',
      applicableRevisionIds: [REV_1],
      scope: {
        pageIds: ['page_cart1111', 'page_check2222'],
        elementKeys: ['page_cart1111:#cart-proceed-checkout', 'page_check2222:#checkout-submit-btn'],
        browserRoles: ['button', 'link'],
        stateIds: ['state_cart_default_v1'],
        viewports: [
          { width: 1280, height: 800, deviceScaleFactor: 1 },
          { width: 320, height: 640, deviceScaleFactor: 1 },
        ],
      },
      evidenceRefs: [
        {
          revisionId: REV_1,
          captureSetId: SET_A,
          observationIds: [
            cartDesktop.observationId,
            checkoutDesktop.observationId,
            cartMobile.observationId,
            checkoutMobile.observationId,
          ].sort(),
        },
      ],
      rationale: 'Standardize brand CTA target across both viewports.',
    });
  });

  it('finds eligible differing exception slots, excludes overlaps/non-matching revisions, and locks allowedColor', () => {
    const captureSet = makeSet([cartDesktop, checkoutDesktop, cartMobile, checkoutMobile]);
    const v1 = makeApprovedV1(checkoutMobile);

    expect(findEligibleExceptionSlots(captureSet, REV_2, v1)).toEqual([]);
    const eligible = findEligibleExceptionSlots(captureSet, REV_1, v1);
    expect(eligible).toEqual([checkoutMobile]);

    const overlappingV2: M4PolicyVersion = {
      ...v1,
      policyVersion: 2,
      priorPolicyVersion: 1,
      action: 'approve_scoped_exception',
      exceptions: [
        {
          exceptionId: 'exc_11111111-1111-4111-8111-111111111111',
          ruleId: v1.rule!.ruleId,
          policyVersion: 2,
          allowedColor: '#315C8F',
          applicableRevisionIds: [REV_1],
          scope: {
            pageId: checkoutMobile.pageId,
            elementKey: checkoutMobile.element!.key,
            browserRole: 'button',
            stateId: checkoutMobile.stateId,
            viewport: checkoutMobile.viewport,
          },
          rationale: 'Intentional mobile contrast choice.',
          approvedBy: 'local-designer',
          approvedAt: '2026-12-24T12:05:00.000Z',
        },
      ],
    };
    expect(findEligibleExceptionSlots(captureSet, REV_1, overlappingV2)).toEqual([]);

    const built = buildScopedExceptionPayload({
      revisionId: REV_1,
      captureSetId: SET_A,
      latestPolicy: v1,
      selectedSlot: checkoutMobile,
      rationaleRaw: 'Mobile checkout button uses approved alternate tone.',
    });
    expect(built.ok).toBe(true);
    if (!built.ok) return;
    expect(built.payload).toMatchObject({
      action: 'approve_scoped_exception',
      expectedPriorVersion: 1,
      ruleId: v1.rule!.ruleId,
      allowedColor: '#315C8F',
      applicableRevisionIds: [REV_1],
      evidenceRefs: [
        {
          revisionId: REV_1,
          captureSetId: SET_A,
          observationIds: [checkoutMobile.observationId],
        },
      ],
    });
  });

  it('excludes pairs with mismatched stateFingerprint or non-primary ctaRole to match backend policy-store eligibility', () => {
    const mismatchedCheckout = { ...checkoutDesktop, stateFingerprint: 'f'.repeat(64) };
    expect(findEligibleStandardizeViewports(makeSet([cartDesktop, mismatchedCheckout]))).toEqual([]);
    const nonPrimaryCart = { ...cartDesktop, ctaRole: null };
    expect(findEligibleStandardizeViewports(makeSet([nonPrimaryCart, checkoutDesktop]))).toEqual([]);
  });

  it('formats labels cleanly', () => {
    expect(formatPolicyActionLabel('standardize')).toBe('Standardized');
    expect(formatPolicyActionLabel('approve_scoped_exception')).toBe('Scoped Exception');
    expect(formatApprovedOutcome('approved_exception')).toBe('Approved Exception');
    expect(formatInapplicabilityReason('scope_not_applicable')).toContain('viewport scope');
  });
});

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { contractVersion, extractorVersion, stateDefinition, stateId, viewports, type CaptureSet, type Observation } from '../contract';
import { evaluateCaptureSet } from '../evaluate';
import { fixtureRoute, sha256 } from '../fixtures';
import type { CtaPolicyVersion } from '../policy-contract';
import { observationIdentity, type InspectedCaptureSet } from '../store';
import { isValidCheckoutProgressionSlot, mapWorkflowAction, WORKFLOW_MAPPING_VERSION } from '../workflow-action';

const projectId = 'prj_11111111-1111-4111-8111-111111111111';
const revisionId = 'rev_11111111-1111-4111-8111-111111111111';
const otherRevisionId = 'rev_22222222-2222-4222-8222-222222222222';
const captureSetId = 'set_11111111-1111-4111-8111-111111111111';
const cartPageId = 'page_cart111111';
const checkoutPageId = 'page_check11111';
const homePageId = 'page_home111111';
const bundleSha256 = 'a'.repeat(64);
const stateFingerprint = sha256(JSON.stringify(stateDefinition));

function makeObs(opts: {
  pageId: string;
  route: string;
  filename: string;
  viewport: (typeof viewports)[number];
  cohort?: string;
  browserRole?: 'link' | 'button';
  nativeAction?: 'navigate' | 'submit' | 'button_action';
  colorComputed?: string;
  colorNormalized?: string | null;
  status?: 'verified' | 'needs_review' | 'not_evaluated';
  reason?: Observation['reason'];
  withArtifact?: boolean;
  producerVersion?: Observation['provenance']['producerVersion'];
  stateFp?: string | null;
  renderEnvVersion?: string;
}): Observation {
  const captureId = 'cap_' + randomUUID();
  const selector = opts.route === '/cart.html' ? '#cart-proceed-checkout' : opts.route === '/checkout.html' ? '#checkout-submit-btn' : '#browse-btn';
  const status = opts.status ?? 'verified';
  const withArtifact = opts.withArtifact ?? (status === 'verified');
  const element = status === 'verified' ? {
    key: `${opts.pageId}:${selector}`,
    selector,
    accessibleName: opts.route === '/cart.html' ? 'Proceed to Checkout' : 'Confirm Test Reservation (No Payment)',
    bounds: { x: 10, y: 20, width: 120, height: 40 },
  } : null;

  return {
    projectId,
    revisionId,
    contractVersion,
    captureSetId,
    captureId,
    observationId: observationIdentity(captureId, element?.key),
    pageId: opts.pageId,
    route: opts.route,
    url: `http://127.0.0.1:4567${fixtureRoute}${opts.filename}?reset=1&seed=default`,
    stateId,
    stateDefinition,
    stateFingerprint: opts.stateFp === undefined ? stateFingerprint : opts.stateFp,
    renderMode: 'frozen_original_http',
    sourceContentSha256: sha256(opts.filename),
    bundleSha256,
    viewport: opts.viewport,
    renderEnvironment: {
      browser: 'chromium',
      version: opts.renderEnvVersion ?? '153.0.0',
      colorScheme: 'light',
      reducedMotion: 'reduce',
    },
    capturedAt: '2026-12-22T00:00:00.000Z',
    provenance: {
      sourceKind: 'observed',
      method: 'deterministic_dom',
      producerVersion: opts.producerVersion ?? extractorVersion,
    },
    ctaRole: status === 'verified' ? 'primary_cta' : null,
    element,
    classification: status === 'verified' ? {
      cohort: opts.cohort ?? 'checkout_progression',
      method: 'semantic_context',
      version: 1,
      browserRole: opts.browserRole ?? (opts.route === '/cart.html' ? 'link' : 'button'),
      workflowAction: opts.nativeAction ?? (opts.route === '/cart.html' ? 'navigate' : 'submit'),
      basis: 'Synthetic test control',
    } : null,
    color: opts.colorComputed !== undefined ? {
      property: 'background-color',
      computed: opts.colorComputed,
      normalized: opts.colorNormalized === undefined ? '#9E3F1C' : opts.colorNormalized,
    } : status === 'verified' ? {
      property: 'background-color',
      computed: 'rgb(158, 63, 28)',
      normalized: '#9E3F1C',
    } : null,
    artifact: withArtifact ? {
      id: 'art_' + randomUUID(),
      captureId,
      mimeType: 'image/png',
      sha256: 'b'.repeat(64),
      byteLength: 1024,
      width: opts.viewport.width,
      height: opts.viewport.height,
    } : null,
    evaluationStatus: status,
    reason: opts.reason ?? (status === 'verified' ? null : { code: 'element_unavailable', detail: 'Unavailable in test.' }),
    durationMs: 12,
  };
}

function makeInspected(observations: Observation[], integrityFailures: InspectedCaptureSet['integrityFailures'] = []): InspectedCaptureSet {
  const slots = observations.map((o) => ({
    pageId: o.pageId,
    route: o.route,
    filename: o.route.slice(1),
    sourceContentSha256: o.sourceContentSha256,
    viewport: o.viewport,
  }));
  const set: CaptureSet = {
    projectId,
    revisionId,
    contractVersion,
    captureSetId,
    bundleSha256,
    stateId,
    renderMode: 'frozen_original_http',
    screenshotLimitBytes: 5_000_000,
    slots,
    observations,
    timings: {
      fixtureVerificationMs: 1,
      chromiumLaunchMs: 100,
      chromiumLaunches: 1,
      sessionMs: 200,
      attemptedSlots: observations.length,
      blockedRequests: 0,
    },
  };
  return { set, observations, integrityFailures };
}

function makeApprovedPolicy(overrides: Partial<CtaPolicyVersion> = {}): CtaPolicyVersion {
  return {
    contractVersion,
    decisionId: 'dec_11111111-1111-4111-8111-111111111111',
    projectId,
    policyVersion: 1,
    priorPolicyVersion: 0,
    action: 'standardize',
    status: 'approved',
    constraintsOptimization: false,
    applicableRevisionIds: [revisionId],
    rule: {
      ruleId: 'irule_11111111-1111-4111-8111-111111111111',
      cohort: 'checkout_progression',
      property: 'background-color',
      targetColor: '#9E3F1C',
      applicableRevisionIds: [revisionId],
      scope: {
        pageIds: 'all',
        elementKeys: 'all',
        browserRoles: 'all',
        stateIds: 'all',
        viewports: 'all',
      },
      rationale: 'Standardize checkout progression color.',
      approvedBy: 'lead-designer',
      approvedAt: '2026-12-22T00:00:00.000Z',
    },
    exceptions: [],
    evidenceRefs: [{
      revisionId,
      captureSetId,
      observationIds: ['obs_' + '0'.repeat(64)],
    }],
    rationale: 'Standardize checkout progression color.',
    decidedBy: 'lead-designer',
    decidedAt: '2026-12-22T00:00:00.000Z',
    authMode: 'local_workspace',
    ...overrides,
  };
}

describe('workflow action mapping (Medium M1 & T18)', () => {
  it('maps canonical workflow actions deterministically without inferring from label or color', () => {
    expect(WORKFLOW_MAPPING_VERSION).toBe('workflow-map/1.0.0');
    expect(mapWorkflowAction({
      route: '/cart.html', cohort: 'checkout_progression', browserRole: 'link', nativeAction: 'navigate',
    })).toBe('navigate_to_checkout');
    expect(mapWorkflowAction({
      route: '/checkout.html', cohort: 'checkout_progression', browserRole: 'button', nativeAction: 'submit',
    })).toBe('submit_test_reservation');
    expect(mapWorkflowAction({
      route: '/index.html', cohort: 'catalog_entry', browserRole: 'link', nativeAction: 'navigate',
    })).toBe('browse_collection');
    expect(mapWorkflowAction({
      route: '/products.html', cohort: 'product_selection', browserRole: 'link', nativeAction: 'navigate',
    })).toBe('view_product_detail');
    expect(mapWorkflowAction({
      route: '/product-detail.html', cohort: 'product_actions', browserRole: 'button', nativeAction: 'button_action',
    })).toBe('product_page_action');

    // Swapped role or unknown route must return null.
    expect(mapWorkflowAction({
      route: '/cart.html', cohort: 'checkout_progression', browserRole: 'button', nativeAction: 'submit',
    })).toBeNull();
    expect(mapWorkflowAction({
      route: '/other.html', cohort: 'checkout_progression', browserRole: 'link', nativeAction: 'navigate',
    })).toBeNull();

    expect(isValidCheckoutProgressionSlot('/cart.html', {
      cohort: 'checkout_progression', browserRole: 'link', workflowAction: 'navigate',
    })).toBe(true);
    expect(isValidCheckoutProgressionSlot('/cart.html', {
      cohort: 'checkout_progression', browserRole: 'button', workflowAction: 'submit',
    })).toBe(false);
    expect(isValidCheckoutProgressionSlot('/checkout.html', {
      cohort: 'checkout_progression', browserRole: 'button', workflowAction: 'submit',
    })).toBe(true);
    expect(isValidCheckoutProgressionSlot('/checkout.html', {
      cohort: 'checkout_progression', browserRole: 'link', workflowAction: 'navigate',
    })).toBe(false);
  });
});

describe('M2 CTA comparison engine (T01–T11, T18)', () => {
  it('T01: returns equal without policy and conforms under matching approved policy', () => {
    const obs = [
      makeObs({ pageId: cartPageId, route: '/cart.html', filename: 'cart.html', viewport: viewports[0], colorComputed: 'rgb(158, 63, 28)', colorNormalized: '#9E3F1C' }),
      makeObs({ pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0], colorComputed: 'rgba(158, 63, 28, 1)', colorNormalized: '#9E3F1C' }),
      makeObs({ pageId: cartPageId, route: '/cart.html', filename: 'cart.html', viewport: viewports[1], colorComputed: 'rgb(158, 63, 28)', colorNormalized: '#9E3F1C' }),
      makeObs({ pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[1], colorComputed: 'rgb(158, 63, 28)', colorNormalized: '#9E3F1C' }),
    ];
    const inspected = makeInspected(obs);

    const advisory = evaluateCaptureSet(inspected, null);
    expect(advisory.isWcagResult).toBe(false);
    expect(advisory.constraintsOptimization).toBe(false);
    expect(advisory.workflowMappingVersion).toBe('workflow-map/1.0.0');
    for (const vp of advisory.viewports) {
      expect(vp.observed.outcome).toBe('equal');
      expect(vp.observed.matchingColor).toBe('#9E3F1C');
      expect(vp.inferred?.advisoryOnly).toBe(true);
      expect(vp.inferred?.hasPolicyForce).toBe(false);
      expect(vp.approved).toBeNull();
      expect(vp.effectiveOutcome).toBe('equal');
      const cart = vp.observed.slots.find((s) => s.route === '/cart.html')!;
      const checkout = vp.observed.slots.find((s) => s.route === '/checkout.html')!;
      expect(cart.classification?.workflowAction).toBe('navigate_to_checkout');
      expect(cart.classification?.nativeAction).toBe('navigate');
      expect(checkout.classification?.workflowAction).toBe('submit_test_reservation');
      expect(checkout.classification?.nativeAction).toBe('submit');
      expect(cart.artifact?.href).toContain(`/api/projects/${projectId}/intent/artifacts/`);
    }

    const approvedEval = evaluateCaptureSet(inspected, makeApprovedPolicy());
    for (const vp of approvedEval.viewports) {
      expect(vp.observed.outcome).toBe('equal');
      expect(vp.approved?.outcome).toBe('conforms');
      expect(vp.effectiveOutcome).toBe('conforms');
    }
  });

  it('T02: returns difference_needs_review without policy and under pending_review', () => {
    const obs = [
      makeObs({ pageId: cartPageId, route: '/cart.html', filename: 'cart.html', viewport: viewports[0], colorComputed: 'rgb(158, 63, 28)', colorNormalized: '#9E3F1C' }),
      makeObs({ pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0], colorComputed: 'rgb(49, 92, 143)', colorNormalized: '#315C8F' }),
    ];
    const inspected = makeInspected(obs);
    const pendingPolicy = makeApprovedPolicy({
      action: 'keep_pending_review',
      status: 'pending_review',
      rule: null,
      exceptions: [],
    });

    const noPolicy = evaluateCaptureSet(inspected, null);
    expect(noPolicy.viewports[0].observed.outcome).toBe('difference_needs_review');
    expect(noPolicy.viewports[0].effectiveOutcome).toBe('difference_needs_review');
    expect(noPolicy.viewports[0].approved).toBeNull();

    const pendingEval = evaluateCaptureSet(inspected, pendingPolicy);
    expect(pendingEval.viewports[0].observed.outcome).toBe('difference_needs_review');
    expect(pendingEval.viewports[0].approved?.applicable).toBe(false);
    expect(pendingEval.viewports[0].approved?.inapplicabilityReason).toBe('policy_not_approved');
    expect(pendingEval.viewports[0].effectiveOutcome).toBe('difference_needs_review');
  });

  it('T03: flags policy_violation even when both observed fills are equal to each other', () => {
    const obs = [
      makeObs({ pageId: cartPageId, route: '/cart.html', filename: 'cart.html', viewport: viewports[0], colorComputed: 'rgb(49, 92, 143)', colorNormalized: '#315C8F' }),
      makeObs({ pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0], colorComputed: 'rgb(49, 92, 143)', colorNormalized: '#315C8F' }),
    ];
    const result = evaluateCaptureSet(makeInspected(obs), makeApprovedPolicy());
    const desktop = result.viewports[0];
    expect(desktop.observed.outcome).toBe('equal');
    expect(desktop.observed.matchingColor).toBe('#315C8F');
    expect(desktop.approved?.outcome).toBe('policy_violation');
    expect(desktop.approved?.slotOutcomes.map((s) => s.outcome)).toEqual(['policy_violation', 'policy_violation']);
    expect(desktop.effectiveOutcome).toBe('policy_violation');
  });

  it('T04: matches scoped exception only when every single dimension matches exactly', () => {
    const cartDesktop = makeObs({ pageId: cartPageId, route: '/cart.html', filename: 'cart.html', viewport: viewports[0], colorComputed: 'rgb(49, 92, 143)', colorNormalized: '#315C8F' });
    const checkoutDesktop = makeObs({ pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0], colorComputed: 'rgb(158, 63, 28)', colorNormalized: '#9E3F1C' });
    const baseRuleId = 'irule_11111111-1111-4111-8111-111111111111';
    const baseExc = {
      exceptionId: 'exc_11111111-1111-4111-8111-111111111111',
      ruleId: baseRuleId,
      policyVersion: 2,
      allowedColor: '#315C8F',
      applicableRevisionIds: [revisionId],
      scope: {
        pageId: cartPageId,
        elementKey: `${cartPageId}:#cart-proceed-checkout`,
        browserRole: 'link' as const,
        stateId,
        viewport: viewports[0],
      },
      rationale: 'Approved temporary Cart desktop override.',
      approvedBy: 'lead-designer',
      approvedAt: '2026-12-22T00:00:00.000Z',
    };

    const exactPolicy = makeApprovedPolicy({
      policyVersion: 2,
      priorPolicyVersion: 1,
      action: 'approve_scoped_exception',
      exceptions: [baseExc],
    });
    const exactEval = evaluateCaptureSet(makeInspected([cartDesktop, checkoutDesktop]), exactPolicy);
    expect(exactEval.viewports[0].approved?.outcome).toBe('approved_exception');
    expect(exactEval.viewports[0].approved?.slotOutcomes.find((s) => s.route === '/cart.html')?.exceptionId).toBe(baseExc.exceptionId);

    // Mutate each scoped dimension independently -> must become policy_violation.
    const mutations = [
      { ...baseExc, scope: { ...baseExc.scope, pageId: checkoutPageId } },
      { ...baseExc, scope: { ...baseExc.scope, elementKey: `${cartPageId}:#other-btn` } },
      { ...baseExc, scope: { ...baseExc.scope, browserRole: 'button' as const } },
      { ...baseExc, scope: { ...baseExc.scope, stateId: 'state_other_v1' } },
      { ...baseExc, scope: { ...baseExc.scope, viewport: viewports[1] } },
      { ...baseExc, applicableRevisionIds: [otherRevisionId] },
      { ...baseExc, allowedColor: '#112233' },
      { ...baseExc, policyVersion: 3 },
    ];
    for (const mutated of mutations) {
      const p = makeApprovedPolicy({ policyVersion: 2, priorPolicyVersion: 1, action: 'approve_scoped_exception', exceptions: [mutated] });
      const res = evaluateCaptureSet(makeInspected([cartDesktop, checkoutDesktop]), p);
      expect(res.viewports[0].approved?.outcome).toBe('policy_violation');
    }
  });

  it('T05: excludes unrelated cohorts even with identical styling and lists exclusion reasons', () => {
    const obs = [
      makeObs({ pageId: cartPageId, route: '/cart.html', filename: 'cart.html', viewport: viewports[0] }),
      makeObs({ pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0] }),
      makeObs({ pageId: homePageId, route: '/index.html', filename: 'index.html', viewport: viewports[0], cohort: 'catalog_entry', browserRole: 'link', nativeAction: 'navigate' }),
    ];
    const result = evaluateCaptureSet(makeInspected(obs), null);
    expect(result.excludedCount).toBe(1);
    expect(result.excludedSlots[0].route).toBe('/index.html');
    expect(result.excludedSlots[0].exclusionReason).toBe('outside_approved_cohort');
    expect(result.excludedSlots[0].workflowAction).toBe('browse_collection');
  });

  it('T06–T10, T11, T18: fails closed for ambiguity, missing/unsupported fills, missing screenshot, tampering, role mismatch, and missing mobile slot', () => {
    const cartDesktop = makeObs({ pageId: cartPageId, route: '/cart.html', filename: 'cart.html', viewport: viewports[0] });
    const checkoutAmbiguous = makeObs({
      pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0],
      status: 'needs_review', reason: { code: 'ambiguous_primary_cta', detail: 'Multiple CTAs.' },
    });
    const resAmbiguous = evaluateCaptureSet(makeInspected([cartDesktop, checkoutAmbiguous]), null);
    expect(resAmbiguous.viewports[0].observed.outcome).toBe('not_evaluated');
    expect(resAmbiguous.viewports[1].missingSlots).toEqual(['/cart.html', '/checkout.html']); // T11

    // Unsupported fill (T07)
    const unsupported = makeObs({
      pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0],
      status: 'not_evaluated', colorComputed: 'linear-gradient(red, blue)', colorNormalized: null,
      reason: { code: 'unsupported_background', detail: 'Gradient background.' },
    });
    expect(evaluateCaptureSet(makeInspected([cartDesktop, unsupported]), null).viewports[0].observed.outcome).toBe('not_evaluated');

    // Missing screenshot (T08)
    const noPng = makeObs({
      pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0],
      status: 'not_evaluated', withArtifact: false,
      reason: { code: 'screenshot_missing', detail: 'No PNG.' },
    });
    expect(evaluateCaptureSet(makeInspected([cartDesktop, noPng]), null).viewports[0].observed.outcome).toBe('not_evaluated');

    // Tampered artifact integrity failure (T10)
    const tamperedCheckout = makeObs({
      pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0],
      status: 'not_evaluated', withArtifact: false,
      reason: { code: 'artifact_integrity_mismatch', detail: 'Hash mismatch.' },
    });
    const resTampered = evaluateCaptureSet(
      makeInspected([cartDesktop, tamperedCheckout], [{
        captureId: tamperedCheckout.captureId,
        observationId: tamperedCheckout.observationId,
        artifactId: 'art_99999999-9999-4999-8999-999999999999',
        code: 'artifact_integrity_mismatch',
        detail: 'Hash mismatch.',
      }]),
      makeApprovedPolicy(),
    );
    expect(resTampered.integrityFailures).toHaveLength(1);
    expect(resTampered.viewports[0].observed.outcome).toBe('not_evaluated');
    expect(resTampered.viewports[0].approved?.outcome).toBe('not_evaluated');

    // Role/action mismatch on Cart (T18)
    const wrongRoleCart = makeObs({
      pageId: cartPageId, route: '/cart.html', filename: 'cart.html', viewport: viewports[0],
      browserRole: 'button', nativeAction: 'submit',
    });
    const validCheckout = makeObs({ pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0] });
    const resMismatch = evaluateCaptureSet(makeInspected([wrongRoleCart, validCheckout]), null);
    expect(resMismatch.viewports[0].observed.outcome).toBe('not_evaluated');
    expect(resMismatch.viewports[0].incompatibleReasons.some((r) => r.code === 'capture_identity_mismatch')).toBe(true);

    // Different producer versions (T09)
    const oldProducerCheckout = makeObs({
      pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0],
      producerVersion: 'cta-dom/1.0.1',
    });
    const resProducer = evaluateCaptureSet(makeInspected([cartDesktop, oldProducerCheckout]), null);
    expect(resProducer.viewports[0].observed.outcome).toBe('not_evaluated');
    expect(resProducer.viewports[0].incompatibleReasons.some((r) => r.detail.includes('extractor versions'))).toBe(true);
  });

  it('T11: evaluates desktop and mobile viewports independently', () => {
    const obs = [
      makeObs({ pageId: cartPageId, route: '/cart.html', filename: 'cart.html', viewport: viewports[0], colorComputed: 'rgb(158, 63, 28)', colorNormalized: '#9E3F1C' }),
      makeObs({ pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0], colorComputed: 'rgb(158, 63, 28)', colorNormalized: '#9E3F1C' }),
      makeObs({ pageId: cartPageId, route: '/cart.html', filename: 'cart.html', viewport: viewports[1], colorComputed: 'rgb(158, 63, 28)', colorNormalized: '#9E3F1C' }),
      makeObs({ pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[1], colorComputed: 'rgb(49, 92, 143)', colorNormalized: '#315C8F' }),
    ];
    const result = evaluateCaptureSet(makeInspected(obs), null);
    expect(result.viewports[0].viewportKey).toBe('1280x800@1');
    expect(result.viewports[0].observed.outcome).toBe('equal');
    expect(result.viewports[1].viewportKey).toBe('320x640@1');
    expect(result.viewports[1].observed.outcome).toBe('difference_needs_review');

    const desktopPolicy = makeApprovedPolicy();
    desktopPolicy.rule!.scope.viewports = [viewports[0]];
    const approved = evaluateCaptureSet(makeInspected(obs), desktopPolicy);
    expect(approved.viewports[0].approved).toMatchObject({ applicable: true, outcome: 'conforms' });
    expect(approved.viewports[1]).toMatchObject({
      approved: { applicable: false, inapplicabilityReason: 'scope_not_applicable', outcome: null },
      effectiveOutcome: 'difference_needs_review',
    });
  });

  it('T13: marks policy inapplicable for revisions outside applicableRevisionIds', () => {
    const obs = [
      makeObs({ pageId: cartPageId, route: '/cart.html', filename: 'cart.html', viewport: viewports[0], colorComputed: 'rgb(49, 92, 143)', colorNormalized: '#315C8F' }),
      makeObs({ pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', viewport: viewports[0], colorComputed: 'rgb(49, 92, 143)', colorNormalized: '#315C8F' }),
    ];
    const otherRevPolicy = makeApprovedPolicy({
      applicableRevisionIds: [otherRevisionId],
      rule: {
        ...makeApprovedPolicy().rule!,
        applicableRevisionIds: [otherRevisionId],
      },
    });
    const result = evaluateCaptureSet(makeInspected(obs), otherRevPolicy);
    expect(result.viewports[0].approved?.applicable).toBe(false);
    expect(result.viewports[0].approved?.inapplicabilityReason).toBe('revision_not_applicable');
    expect(result.viewports[0].effectiveOutcome).toBe('equal');
  });
});

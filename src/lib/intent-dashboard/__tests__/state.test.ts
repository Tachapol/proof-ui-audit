import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSafeArtifactHref } from '../api';
import {
  availableRoutes,
  createInitialIntentDashboardState,
  extractObservedTokens,
  filterObservations,
  filterViewportEvaluations,
  intentDashboardReducer,
} from '../state';
import type { ApiCaptureSetResponse, ApiObservation } from '../types';

function makeObs(overrides: Partial<ApiObservation> = {}): ApiObservation {
  const projectId = overrides.projectId ?? 'prj_11111111-1111-4111-8111-111111111111';
  const revisionId = overrides.revisionId ?? 'rev_11111111-1111-4111-8111-111111111111';
  const captureSetId = overrides.captureSetId ?? 'set_11111111-1111-4111-8111-111111111111';
  const captureId = overrides.captureId ?? 'cap_11111111-1111-4111-8111-111111111111';
  const artifactId = 'art_11111111-1111-4111-8111-111111111111';
  return {
    projectId,
    revisionId,
    contractVersion: 'proofui.cta-intent/1.0.0',
    captureSetId,
    captureId,
    observationId: 'obs_' + '1'.repeat(64),
    pageId: 'page_cart1111',
    route: '/cart.html',
    url: 'http://127.0.0.1:4567/fixtures/ecommerce-bench/cart.html?reset=1&seed=default',
    stateId: 'state_cart_default_v1',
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
    viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
    renderEnvironment: { browser: 'chromium', version: '153.0.0', colorScheme: 'light', reducedMotion: 'reduce' },
    capturedAt: '2026-12-22T00:00:00.000Z',
    provenance: { sourceKind: 'observed', method: 'deterministic_dom', producerVersion: 'cta-dom/1.0.2' },
    ctaRole: 'primary_cta',
    element: {
      key: 'page_cart1111:#cart-proceed-checkout',
      selector: '#cart-proceed-checkout',
      accessibleName: 'Proceed to Checkout',
      bounds: { x: 100, y: 200, width: 180, height: 44 },
    },
    classification: {
      cohort: 'checkout_progression',
      method: 'semantic_context',
      version: 1,
      browserRole: 'link',
      nativeAction: 'navigate',
      workflowAction: 'navigate_to_checkout',
      workflowMappingVersion: 'workflow-map/1.0.0',
      basis: 'Test control',
    },
    color: {
      property: 'background-color',
      computed: 'rgb(158, 63, 28)',
      normalized: '#9E3F1C',
    },
    artifact: {
      id: artifactId,
      captureId,
      href: `/api/projects/${projectId}/intent/artifacts/${artifactId}?revisionId=${revisionId}&captureSetId=${captureSetId}&captureId=${captureId}`,
      mimeType: 'image/png',
      sha256: 'd'.repeat(64),
      byteLength: 1200,
      width: 1280,
      height: 800,
    },
    evaluationStatus: 'verified',
    reason: null,
    durationMs: 12,
    ...overrides,
  };
}

function makeSet(captureSetId: string, revisionId: string, obs: ApiObservation[] = []): ApiCaptureSetResponse {
  return {
    contractVersion: 'proofui.cta-intent/1.0.0',
    projectId: 'prj_11111111-1111-4111-8111-111111111111',
    revisionId,
    captureSetId,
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
      planned: obs.length,
      attempted: obs.length,
      verified: obs.filter((o) => o.evaluationStatus === 'verified').length,
      needsReview: obs.filter((o) => o.evaluationStatus === 'needs_review').length,
      notEvaluated: obs.filter((o) => o.evaluationStatus === 'not_evaluated').length,
      integrityFailures: 0,
    },
    observations: obs,
    integrityFailures: [],
    timings: null,
    error: null,
    createdAt: null,
    updatedAt: null,
    completedAt: null,
  };
}

describe('M3 intent dashboard state & hygiene', () => {
  it('T17: ignores stale capture-set list and detail responses across selection changes', () => {
    const projectId = 'prj_11111111-1111-4111-8111-111111111111';
    const revA = 'rev_aaaa1111';
    const revB = 'rev_bbbb2222';
    const setA = 'set_11111111-1111-4111-8111-111111111111';
    const setB = 'set_22222222-2222-4222-8222-222222222222';

    let state = createInitialIntentDashboardState({ projectId, revisionId: revA, captureSetId: setA });
    state = intentDashboardReducer(state, { type: 'capture_sets_loading', seq: 1 });
    state = intentDashboardReducer(state, { type: 'apply_revision', revisionId: revB });
    state = intentDashboardReducer(state, { type: 'capture_sets_loading', seq: 2 });

    // Stale list for revA must be ignored.
    const afterStaleList = intentDashboardReducer(state, {
      type: 'capture_sets_loaded',
      seq: 1,
      projectId,
      revisionId: revA,
      captureSets: [makeSet(setA, revA)],
    });
    expect(afterStaleList.captureSets).toEqual([]);
    expect(afterStaleList.selectedRevisionId).toBe(revB);

    // Current list for revB loads setB.
    state = intentDashboardReducer(afterStaleList, {
      type: 'capture_sets_loaded',
      seq: 2,
      projectId,
      revisionId: revB,
      captureSets: [makeSet(setB, revB)],
    });
    expect(state.selectedCaptureSetId).toBe(setB);
    expect(state.captureSetsState).toBe('available');

    // Start loading setB detail; stale setA detail & error must both be ignored.
    state = intentDashboardReducer(state, { type: 'detail_loading', seq: 5 });
    const afterStaleDetail = intentDashboardReducer(state, {
      type: 'detail_loaded',
      seq: 4,
      projectId,
      revisionId: revB,
      captureSetId: setA,
      captureSet: makeSet(setA, revB),
      evaluation: null,
    });
    expect(afterStaleDetail.captureSet).toBeNull();
    expect(afterStaleDetail.detailStatus).toBe('loading');

    const afterStaleError = intentDashboardReducer(afterStaleDetail, {
      type: 'detail_failed',
      seq: 5,
      projectId,
      revisionId: revB,
      captureSetId: setA,
      error: 'Stale error',
    });
    expect(afterStaleError.detailStatus).toBe('loading');
    expect(afterStaleError.detailError).toBeNull();

    // Valid response for setB commits cleanly.
    const committed = intentDashboardReducer(afterStaleError, {
      type: 'detail_loaded',
      seq: 5,
      projectId,
      revisionId: revB,
      captureSetId: setB,
      captureSet: makeSet(setB, revB),
      evaluation: null,
    });
    expect(committed.detailStatus).toBe('ready');
    expect(committed.captureSet?.captureSetId).toBe(setB);
  });

  it('T11: filters observations, viewports, routes, and separates verified vs diagnostic tokens', () => {
    const cartDesktop = makeObs({ observationId: 'obs_' + '1'.repeat(64) });
    const checkoutMobile = makeObs({
      observationId: 'obs_' + '2'.repeat(64),
      route: '/checkout.html',
      viewport: { width: 320, height: 640, deviceScaleFactor: 1 },
      color: { property: 'background-color', computed: 'rgb(49, 92, 143)', normalized: '#315C8F' },
    });
    const diagnostic = makeObs({
      observationId: 'obs_' + '3'.repeat(64),
      route: '/product-detail.html',
      evaluationStatus: 'not_evaluated',
      artifact: null,
      color: { property: 'background-color', computed: 'linear-gradient(red, blue)', normalized: null },
      reason: { code: 'unsupported_background', detail: 'Gradient fill.' },
    });
    const all = [cartDesktop, checkoutMobile, diagnostic];

    expect(availableRoutes(makeSet('set_11111111-1111-4111-8111-111111111111', 'rev_1111', all), null))
      .toEqual(['/cart.html', '/checkout.html', '/product-detail.html']);
    expect(filterObservations(all, { viewportFilter: '320x640@1', pageFilter: 'all', statusFilter: 'all' }))
      .toEqual([checkoutMobile]);
    expect(filterObservations(all, { viewportFilter: 'all', pageFilter: '/cart.html', statusFilter: 'verified' }))
      .toEqual([cartDesktop]);
    expect(filterObservations(all, { viewportFilter: 'all', pageFilter: 'all', statusFilter: 'not_evaluated' }))
      .toEqual([diagnostic]);

    const tokens = extractObservedTokens(all);
    expect(tokens).toHaveLength(3);
    expect(tokens[0]).toMatchObject({ normalized: '#315C8F', verified: true });
    expect(tokens[1]).toMatchObject({ normalized: '#9E3F1C', verified: true });
    expect(tokens[2]).toMatchObject({ normalized: null, computed: 'linear-gradient(red, blue)', verified: false });

    const vpFiltered = filterViewportEvaluations(
      [
        { viewportKey: '1280x800@1' },
        { viewportKey: '320x640@1' },
      ] as Parameters<typeof filterViewportEvaluations>[0],
      '320x640@1',
    );
    expect(vpFiltered.map((v) => v.viewportKey)).toEqual(['320x640@1']);
  });

  it('validates safe same-origin artifact handles and keeps M3 API strictly read-only with no auth token exposure', () => {
    expect(isSafeArtifactHref('/api/projects/prj_1/intent/artifacts/art_1?revisionId=rev_1&captureSetId=set_1&captureId=cap_1')).toBe(true);
    expect(isSafeArtifactHref('https://evil.example/api/projects/prj_1/intent/artifacts/art_1')).toBe(false);
    expect(isSafeArtifactHref('//evil.example/api/projects/prj_1/intent/artifacts/art_1')).toBe(false);
    expect(isSafeArtifactHref('data:image/png;base64,AAAA')).toBe(false);
    expect(isSafeArtifactHref('file:///private/tmp/secret.png')).toBe(false);
    expect(isSafeArtifactHref('/api/projects/prj_1/jobs/job_1')).toBe(false);

    const apiSource = readFileSync(path.join(process.cwd(), 'src/lib/intent-dashboard/api.ts'), 'utf8');
    const stateSource = readFileSync(path.join(process.cwd(), 'src/lib/intent-dashboard/state.ts'), 'utf8');
    const sessionSource = readFileSync(
      path.join(process.cwd(), 'src/components/intent/IntentDashboardSession.tsx'),
      'utf8',
    );
    for (const src of [apiSource, stateSource, sessionSource]) {
      expect(src).not.toContain('PROOFUI_INTENT_AUTH_TOKEN');
      expect(src).not.toContain('PROOFUI_INTENT_OWNER_SECRET');
      expect(src).not.toContain('Authorization');
      expect(src).not.toContain('localStorage');
      expect(src).not.toContain('sessionStorage');
    }
  });

  it('repro 1: preserves explicitly pinned unavailable capture set instead of substituting another or clearing it', () => {
    const projectId = 'prj_11111111-1111-4111-8111-111111111111';
    const rev = 'rev_aaaa1111';
    const setMissing = 'set_99999999-9999-4999-8999-999999999999';
    const setA = 'set_11111111-1111-4111-8111-111111111111';
    const setB = 'set_22222222-2222-4222-8222-222222222222';

    let state = createInitialIntentDashboardState({ projectId, revisionId: rev, captureSetId: setMissing });
    state = intentDashboardReducer(state, { type: 'capture_sets_loading', seq: 1 });
    const afterOtherSets = intentDashboardReducer(state, {
      type: 'capture_sets_loaded',
      seq: 1,
      projectId,
      revisionId: rev,
      captureSets: [makeSet(setA, rev), makeSet(setB, rev)],
    });
    expect(afterOtherSets.selectedCaptureSetId).toBe(setMissing);

    const afterEmpty = intentDashboardReducer(state, {
      type: 'capture_sets_loaded',
      seq: 1,
      projectId,
      revisionId: rev,
      captureSets: [],
    });
    expect(afterEmpty.selectedCaptureSetId).toBe(setMissing);
  });

  it('repro 2: rejects mismatched detail and evaluation envelopes even when action wrapper IDs match', () => {
    const projectId = 'prj_11111111-1111-4111-8111-111111111111';
    const rev = 'rev_aaaa1111';
    const setA = 'set_11111111-1111-4111-8111-111111111111';
    const setB = 'set_22222222-2222-4222-8222-222222222222';

    let state = createInitialIntentDashboardState({ projectId, revisionId: rev, captureSetId: setA });
    state = intentDashboardReducer(state, { type: 'detail_loading', seq: 1 });

    const mismatchedDetail = intentDashboardReducer(state, {
      type: 'detail_loaded',
      seq: 1,
      projectId,
      revisionId: rev,
      captureSetId: setA,
      captureSet: makeSet(setB, rev),
      evaluation: null,
    });
    expect(mismatchedDetail.detailStatus).toBe('error');
    expect(mismatchedDetail.captureSet).toBeNull();

    const mismatchedEval = intentDashboardReducer(state, {
      type: 'detail_loaded',
      seq: 1,
      projectId,
      revisionId: rev,
      captureSetId: setA,
      captureSet: makeSet(setA, rev),
      evaluation: {
        contractVersion: 'proofui.cta-intent/1.0.0',
        workflowMappingVersion: 'workflow-map/1.0.0',
        projectId,
        revisionId: rev,
        captureSetId: setB,
        bundleSha256: 'c'.repeat(64),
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
        viewports: [],
        evaluatedAt: '2026-12-22T00:00:00.000Z',
      },
    });
    expect(mismatchedEval.detailStatus).toBe('error');
    expect(mismatchedEval.captureSet).toBeNull();
    expect(mismatchedEval.evaluation).toBeNull();
  });

  it('repro 3: preserves pinned capture and detail error when list refresh fails', () => {
    const projectId = 'prj_11111111-1111-4111-8111-111111111111';
    const rev = 'rev_aaaa1111';
    const setA = 'set_11111111-1111-4111-8111-111111111111';

    let state = createInitialIntentDashboardState({ projectId, revisionId: rev, captureSetId: setA });
    state = intentDashboardReducer(state, { type: 'capture_sets_loading', seq: 1 });
    state = intentDashboardReducer(state, { type: 'detail_loading', seq: 1 });
    state = intentDashboardReducer(state, {
      type: 'detail_failed',
      seq: 1,
      projectId,
      revisionId: rev,
      captureSetId: setA,
      error: 'Detail unavailable',
      code: 'not_found',
    });
    state = intentDashboardReducer(state, {
      type: 'capture_sets_failed',
      seq: 1,
      projectId,
      revisionId: rev,
      error: 'List refresh failed',
      code: 'internal_error',
    });
    expect(state.selectedCaptureSetId).toBe(setA);
    expect(state.detailStatus).toBe('error');
    expect(state.detailError).toBe('Detail unavailable');
  });

  it('repro 4: preserves selected capture set and loaded list when re-applying the same revision', () => {
    const projectId = 'prj_11111111-1111-4111-8111-111111111111';
    const rev = 'rev_aaaa1111';
    const setA = 'set_11111111-1111-4111-8111-111111111111';

    let state = createInitialIntentDashboardState({ projectId, revisionId: rev, captureSetId: setA });
    state = intentDashboardReducer(state, { type: 'capture_sets_loading', seq: 1 });
    state = intentDashboardReducer(state, {
      type: 'capture_sets_loaded',
      seq: 1,
      projectId,
      revisionId: rev,
      captureSets: [makeSet(setA, rev)],
    });
    const afterSameRev = intentDashboardReducer(state, { type: 'apply_revision', revisionId: rev });
    expect(afterSameRev.selectedCaptureSetId).toBe(setA);
    expect(afterSameRev.captureSets).toHaveLength(1);
  });

  it('validates artifact href full scope and rejects path traversal, duplicate queries, and mismatched IDs', () => {
    const scope = {
      projectId: 'prj_11111111-1111-4111-8111-111111111111',
      revisionId: 'rev_11111111-1111-4111-8111-111111111111',
      captureSetId: 'set_11111111-1111-4111-8111-111111111111',
      captureId: 'cap_11111111-1111-4111-8111-111111111111',
      artifactId: 'art_11111111-1111-4111-8111-111111111111',
    };
    const valid = `/api/projects/${scope.projectId}/intent/artifacts/${scope.artifactId}?revisionId=${scope.revisionId}&captureSetId=${scope.captureSetId}&captureId=${scope.captureId}`;
    expect(isSafeArtifactHref(valid, scope)).toBe(true);
    expect(isSafeArtifactHref(valid.replace(scope.projectId, 'prj_other'), scope)).toBe(false);
    expect(isSafeArtifactHref(valid.replace(scope.revisionId, 'rev_other'), scope)).toBe(false);
    expect(isSafeArtifactHref(valid.replace(scope.captureSetId, 'set_other'), scope)).toBe(false);
    expect(isSafeArtifactHref(valid.replace(scope.captureId, 'cap_other'), scope)).toBe(false);
    expect(isSafeArtifactHref(valid.replace(scope.artifactId, 'art_other'), scope)).toBe(false);
    expect(isSafeArtifactHref(`${valid}&captureSetId=set_other`, scope)).toBe(false);
    expect(isSafeArtifactHref('/api/projects/../intent/artifacts/art_1?revisionId=r&captureSetId=s&captureId=c')).toBe(false);
    expect(isSafeArtifactHref('/api/projects/prj_1/intent/artifacts/art_1/extra?revisionId=r&captureSetId=s&captureId=c')).toBe(false);
  });

  it('rejects policy-bearing evaluations, cross-capture observations, and handles disappearing pins and explicit recovery', () => {
    const projectId = 'prj_11111111-1111-4111-8111-111111111111';
    const revA = 'rev_aaaa1111';
    const revB = 'rev_bbbb2222';
    const setA = 'set_11111111-1111-4111-8111-111111111111';
    const setB = 'set_22222222-2222-4222-8222-222222222222';

    // Scenario 1: Pinned setA disappears on refresh -> clears stale data, keeps pin, shows error.
    let state = createInitialIntentDashboardState({ projectId, revisionId: revA, captureSetId: setA });
    state = intentDashboardReducer(state, { type: 'capture_sets_loading', seq: 1 });
    state = intentDashboardReducer(state, {
      type: 'capture_sets_loaded',
      seq: 1,
      projectId,
      revisionId: revA,
      captureSets: [makeSet(setA, revA), makeSet(setB, revA)],
    });
    state = intentDashboardReducer(state, { type: 'detail_loading', seq: 1 });
    state = intentDashboardReducer(state, {
      type: 'detail_loaded',
      seq: 1,
      projectId,
      revisionId: revA,
      captureSetId: setA,
      captureSet: makeSet(setA, revA, [makeObs({ revisionId: revA, captureSetId: setA })]),
      evaluation: null,
    });
    expect(state.detailStatus).toBe('ready');

    state = intentDashboardReducer(state, { type: 'capture_sets_loading', seq: 2 });
    state = intentDashboardReducer(state, {
      type: 'capture_sets_loaded',
      seq: 2,
      projectId,
      revisionId: revA,
      captureSets: [makeSet(setB, revA)],
    });
    expect(state.selectedCaptureSetId).toBe(setA);
    expect(state.captureSetPinned).toBe(true);
    expect(state.detailStatus).toBe('error');
    expect(state.detailErrorCode).toBe('not_found');
    expect(state.captureSet).toBeNull();

    // Scenario 6: Explicit user selection recovers cleanly to setB.
    state = intentDashboardReducer(state, { type: 'select_capture_set', captureSetId: setB });
    expect(state.selectedCaptureSetId).toBe(setB);
    expect(state.captureSetPinned).toBe(true);
    expect(state.detailStatus).toBe('idle');
    expect(state.detailError).toBeNull();

    // Scenario 3: Observation from setA embedded inside setB detail envelope must be rejected.
    state = intentDashboardReducer(state, { type: 'detail_loading', seq: 2 });
    const crossObs = intentDashboardReducer(state, {
      type: 'detail_loaded',
      seq: 2,
      projectId,
      revisionId: revA,
      captureSetId: setB,
      captureSet: makeSet(setB, revA, [makeObs({ revisionId: revA, captureSetId: setA })]),
      evaluation: null,
    });
    expect(crossObs.detailStatus).toBe('error');
    expect(crossObs.detailErrorCode).toBe('response_scope_mismatch');
    expect(crossObs.captureSet).toBeNull();

    // Scenario 3: Evaluation with unexpected policyVersion must be rejected in read-only M3.
    const policyEval = intentDashboardReducer(state, {
      type: 'detail_loaded',
      seq: 2,
      projectId,
      revisionId: revA,
      captureSetId: setB,
      captureSet: makeSet(setB, revA, [makeObs({ revisionId: revA, captureSetId: setB })]),
      evaluation: {
        contractVersion: 'proofui.cta-intent/1.0.0',
        workflowMappingVersion: 'workflow-map/1.0.0',
        projectId,
        revisionId: revA,
        captureSetId: setB,
        bundleSha256: 'c'.repeat(64),
        stateId: 'state_cart_default_v1',
        renderMode: 'frozen_original_http',
        producerVersions: ['cta-dom/1.0.2'],
        policyVersion: 1,
        policyStatus: 'approved',
        isWcagResult: false,
        constraintsOptimization: false,
        integrityFailures: [],
        excludedCount: 0,
        excludedSlots: [],
        viewports: [],
        evaluatedAt: '2026-12-22T00:00:00.000Z',
      },
    });
    expect(policyEval.detailStatus).toBe('error');
    expect(policyEval.detailErrorCode).toBe('response_scope_mismatch');
    expect(policyEval.evaluation).toBeNull();

    // Scenario 4 (list fails first, then detail fails) keeps pinned selection and error.
    let errState = intentDashboardReducer(state, { type: 'capture_sets_loading', seq: 3 });
    errState = intentDashboardReducer(errState, {
      type: 'capture_sets_failed',
      seq: 3,
      projectId,
      revisionId: revA,
      error: 'List failed',
      code: 'internal_error',
    });
    expect(errState.selectedCaptureSetId).toBe(setB);
    expect(errState.captureSetsState).toBe('error');

    // Scenario 5: Mismatched list envelope is rejected without overwriting pinned captureSetId.
    let listMismatch = intentDashboardReducer(state, { type: 'capture_sets_loading', seq: 4 });
    listMismatch = intentDashboardReducer(listMismatch, {
      type: 'capture_sets_loaded',
      seq: 4,
      projectId,
      revisionId: revA,
      captureSets: [makeSet(setB, revB)],
    });
    expect(listMismatch.captureSetsState).toBe('error');
    expect(listMismatch.captureSetsErrorCode).toBe('response_scope_mismatch');
    expect(listMismatch.selectedCaptureSetId).toBe(setB);
  });

  it('M4: keeps policyVersion explicit, never defaults to latestVersion, updates on approval, and rejects mismatched evaluation versions', () => {
    const projectId = 'prj_11111111-1111-4111-8111-111111111111';
    const rev = 'rev_aaaa1111';
    const setA = 'set_11111111-1111-4111-8111-111111111111';
    const obs = makeObs({ revisionId: rev, captureSetId: setA });

    const v1 = {
      contractVersion: 'proofui.cta-intent/1.0.0' as const,
      decisionId: 'dec_11111111-1111-4111-8111-111111111111',
      projectId,
      policyVersion: 1,
      priorPolicyVersion: 0,
      action: 'standardize' as const,
      status: 'approved' as const,
      constraintsOptimization: false as const,
      applicableRevisionIds: [rev],
      rule: null,
      exceptions: [],
      evidenceRefs: [{ revisionId: rev, captureSetId: setA, observationIds: [obs.observationId] }],
      rationale: 'Standardize primary CTA fill.',
      decidedBy: 'local-designer',
      decidedAt: '2026-12-24T12:00:00.000Z',
      authMode: 'owner_session' as const,
    };

    let state = createInitialIntentDashboardState({ projectId, revisionId: rev, captureSetId: setA });
    state = intentDashboardReducer(state, { type: 'policy_history_loading', seq: 1 });
    state = intentDashboardReducer(state, {
      type: 'policy_history_loaded',
      seq: 1,
      projectId,
      latestVersion: 1,
      versions: [v1],
    });
    expect(state.policyLatestVersion).toBe(1);
    expect(state.selectedPolicyVersion).toBeNull();

    // Selecting v1 explicitly resets detail to idle so evaluation refetches with policyVersion=1.
    state = intentDashboardReducer(state, { type: 'select_policy_version', policyVersion: 1 });
    expect(state.selectedPolicyVersion).toBe(1);
    expect(state.detailStatus).toBe('idle');

    // Mismatched evaluation policyVersion (2 instead of 1) must be rejected.
    state = intentDashboardReducer(state, { type: 'detail_loading', seq: 2 });
    const wrongVer = intentDashboardReducer(state, {
      type: 'detail_loaded',
      seq: 2,
      projectId,
      revisionId: rev,
      captureSetId: setA,
      policyVersion: 1,
      captureSet: makeSet(setA, rev, [obs]),
      evaluation: {
        contractVersion: 'proofui.cta-intent/1.0.0',
        workflowMappingVersion: 'workflow-map/1.0.0',
        projectId,
        revisionId: rev,
        captureSetId: setA,
        bundleSha256: 'c'.repeat(64),
        stateId: 'state_cart_default_v1',
        renderMode: 'frozen_original_http',
        producerVersions: ['cta-dom/1.0.2'],
        policyVersion: 2,
        policyStatus: 'approved',
        isWcagResult: false,
        constraintsOptimization: false,
        integrityFailures: [],
        excludedCount: 0,
        excludedSlots: [],
        viewports: [],
        evaluatedAt: '2026-12-24T12:00:00.000Z',
      },
    });
    expect(wrongVer.detailStatus).toBe('error');
    expect(wrongVer.detailErrorCode).toBe('response_scope_mismatch');

    // approval_succeeded appends v2, selects v2 explicitly, records notice, and triggers evaluation reload.
    const v2 = { ...v1, policyVersion: 2, priorPolicyVersion: 1, decisionId: 'dec_22222222-2222-4222-8222-222222222222' };
    const approved = intentDashboardReducer(state, { type: 'approval_succeeded', decision: v2 });
    expect(approved.policyLatestVersion).toBe(2);
    expect(approved.policyVersions.map((v) => v.policyVersion)).toEqual([1, 2]);
    expect(approved.selectedPolicyVersion).toBe(2);
    expect(approved.detailStatus).toBe('idle');
    expect(approved.lastApprovalNotice?.policyVersion).toBe(2);
  });
});

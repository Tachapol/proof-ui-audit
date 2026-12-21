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
  return {
    projectId: 'prj_11111111-1111-4111-8111-111111111111',
    revisionId: 'rev_11111111-1111-4111-8111-111111111111',
    contractVersion: 'proofui.cta-intent/1.0.0',
    captureSetId: 'set_11111111-1111-4111-8111-111111111111',
    captureId: 'cap_11111111-1111-4111-8111-111111111111',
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
      id: 'art_11111111-1111-4111-8111-111111111111',
      captureId: 'cap_11111111-1111-4111-8111-111111111111',
      href: '/api/projects/prj_11111111-1111-4111-8111-111111111111/intent/artifacts/art_11111111-1111-4111-8111-111111111111?revisionId=rev_1&captureSetId=set_1&captureId=cap_1',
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
    expect(apiSource).not.toContain('PROOFUI_INTENT_AUTH_TOKEN');
    expect(apiSource).not.toContain('policy-decisions');
    expect(apiSource).not.toContain("method: 'POST'");
    expect(apiSource).not.toContain('Authorization');
  });
});

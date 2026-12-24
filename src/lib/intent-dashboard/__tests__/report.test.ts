import { existsSync } from 'node:fs';
import { cp, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  buildIntentEvaluationReport,
  buildIntentReportFilename,
  IntentReportError,
  serializeIntentEvaluationReportJson,
  serializeIntentEvaluationReportMarkdown,
} from '../report';
import type {
  ApiCaptureSetResponse,
  ApiObservation,
  M4IntentEvaluationResponse,
  M4PolicyVersion,
} from '../types';
import { evaluateCaptureSet, toApiObservation } from '@/lib/project/intent/evaluate';
import { stateDefinition } from '@/lib/project/intent/contract';
import { sha256 } from '@/lib/project/intent/fixtures';
import { IntentCaptureStore } from '@/lib/project/intent/store';
import { ProjectStore } from '@/lib/project/backend/store';

const PROJECT_ID = 'prj_11111111-1111-4111-8111-111111111111';
const REV_1 = 'rev_11111111-1111-4111-8111-111111111111';
const SET_A = 'set_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const CAP_CART_D = 'cap_11111111-1111-4111-8111-111111111111';
const CAP_CHECK_D = 'cap_22222222-2222-4222-8222-222222222222';
const CAP_CART_M = 'cap_33333333-3333-4333-8333-333333333333';
const CAP_CHECK_M = 'cap_44444444-4444-4444-8444-444444444444';
const CAP_PD_D = 'cap_55555555-5555-4555-8555-555555555555';
const CAP_UNAVAIL_M = 'cap_66666666-6666-4666-8666-666666666666';
const ART_1 = 'art_11111111-1111-4111-8111-111111111111';
const ART_2 = 'art_22222222-2222-4222-8222-222222222222';
const ART_3 = 'art_33333333-3333-4333-8333-333333333333';
const ART_4 = 'art_44444444-4444-4444-8444-444444444444';
const M4_EVIDENCE_DIR = '/private/tmp/proofui-m12-evidence.N7HeIX/after';

function obsId(seed: string) {
  return `obs_${sha256(seed)}`;
}

function makeHref(capId: string, artId: string, revId = REV_1, setId = SET_A, prjId = PROJECT_ID) {
  return `/api/projects/${prjId}/intent/artifacts/${artId}?revisionId=${revId}&captureSetId=${setId}&captureId=${capId}`;
}

function makeObs(opts: {
  capId: string;
  artId?: string;
  pageId: string;
  route: string;
  vp: { width: 1280; height: 800; deviceScaleFactor: 1 } | { width: 320; height: 640; deviceScaleFactor: 1 };
  role: 'link' | 'button' | null;
  action: 'navigate_to_checkout' | 'submit_test_reservation' | null;
  color: string | null;
  computed?: string;
  status: 'verified' | 'needs_review' | 'not_evaluated';
  reasonCode?: string;
  reasonDetail?: string;
}): ApiObservation {
  const observationId = obsId(`${opts.capId}:${opts.route}`);
  const verified = opts.status === 'verified';
  return {
    projectId: PROJECT_ID,
    revisionId: REV_1,
    contractVersion: 'proofui.cta-intent/1.0.0',
    captureSetId: SET_A,
    captureId: opts.capId,
    observationId,
    pageId: opts.pageId,
    route: opts.route,
    url: `http://127.0.0.1:4567/fixtures/ecommerce-bench${opts.route}`,
    stateId: 'state_cart_default_v1',
    stateDefinition,
    stateFingerprint: 'f'.repeat(64),
    renderMode: 'frozen_original_http',
    sourceContentSha256: 'a'.repeat(64),
    bundleSha256: 'b'.repeat(64),
    viewport: opts.vp,
    renderEnvironment: { browser: 'chromium', version: '131', colorScheme: 'light', reducedMotion: 'reduce' },
    capturedAt: '2026-12-24T10:00:00.000Z',
    provenance: { sourceKind: 'observed', method: 'deterministic_dom', producerVersion: 'cta-dom/1.0.2' },
    ctaRole: verified ? 'primary_cta' : null,
    element: verified
      ? {
          key: `${opts.pageId}:#btn`,
          selector: '#btn',
          accessibleName: opts.route === '/cart.html' ? 'Proceed to Checkout' : 'Confirm Test Reservation',
          bounds: { x: 20, y: 40, width: 180, height: 44 },
        }
      : null,
    classification:
      verified && opts.role && opts.action
        ? {
            cohort: 'checkout_progression',
            method: 'semantic_context',
            version: 1,
            browserRole: opts.role,
            nativeAction: opts.role === 'link' ? 'navigate' : 'submit',
            workflowAction: opts.action,
            workflowMappingVersion: 'workflow-map/1.0.0',
            basis: 'test',
          }
        : null,
    color: opts.color
      ? { property: 'background-color', computed: opts.computed ?? 'rgb(158, 63, 28)', normalized: opts.color }
      : opts.computed
        ? { property: 'background-color', computed: opts.computed, normalized: null }
        : null,
    artifact:
      verified && opts.artId
        ? {
            id: opts.artId,
            captureId: opts.capId,
            href: makeHref(opts.capId, opts.artId),
            mimeType: 'image/png',
            sha256: 'c'.repeat(64),
            byteLength: 1024,
            width: opts.vp.width,
            height: opts.vp.height,
          }
        : null,
    evaluationStatus: opts.status,
    reason: opts.reasonCode
      ? {
          code: opts.reasonCode as NonNullable<ApiObservation['reason']>['code'],
          detail: opts.reasonDetail ?? opts.reasonCode,
        }
      : null,
    durationMs: 12,
  };
}

function makeFixture(opts?: {
  checkoutDesktopColor?: string;
  checkoutMobileColor?: string;
  includeAmbiguousAndUnavailable?: boolean;
}) {
  const desk = { width: 1280, height: 800, deviceScaleFactor: 1 } as const;
  const mob = { width: 320, height: 640, deviceScaleFactor: 1 } as const;
  const cartD = makeObs({ capId: CAP_CART_D, artId: ART_1, pageId: 'page_cart', route: '/cart.html', vp: desk, role: 'link', action: 'navigate_to_checkout', color: '#9E3F1C', status: 'verified' });
  const checkD = makeObs({ capId: CAP_CHECK_D, artId: ART_2, pageId: 'page_checkout', route: '/checkout.html', vp: desk, role: 'button', action: 'submit_test_reservation', color: opts?.checkoutDesktopColor ?? '#9E3F1C', computed: opts?.checkoutDesktopColor === '#315C8F' ? 'rgb(49, 92, 143)' : 'rgb(158, 63, 28)', status: 'verified' });
  const cartM = makeObs({ capId: CAP_CART_M, artId: ART_3, pageId: 'page_cart', route: '/cart.html', vp: mob, role: 'link', action: 'navigate_to_checkout', color: '#9E3F1C', status: 'verified' });
  const checkM = makeObs({ capId: CAP_CHECK_M, artId: ART_4, pageId: 'page_checkout', route: '/checkout.html', vp: mob, role: 'button', action: 'submit_test_reservation', color: opts?.checkoutMobileColor ?? '#9E3F1C', computed: opts?.checkoutMobileColor === '#315C8F' ? 'rgb(49, 92, 143)' : 'rgb(158, 63, 28)', status: 'verified' });

  const observations: ApiObservation[] = [cartD, checkD, cartM, checkM];
  const integrityFailures: ApiCaptureSetResponse['integrityFailures'] = [];
  if (opts?.includeAmbiguousAndUnavailable) {
    observations.push(
      makeObs({ capId: CAP_PD_D, pageId: 'page_pd', route: '/product-detail.html', vp: desk, role: null, action: null, color: null, status: 'needs_review', reasonCode: 'ambiguous_primary_cta', reasonDetail: 'Multiple equally prominent controls.' }),
    );
    const unavail = makeObs({ capId: CAP_UNAVAIL_M, pageId: 'page_products', route: '/products.html', vp: mob, role: null, action: null, color: null, computed: 'rgb(158, 63, 28)', status: 'not_evaluated', reasonCode: 'screenshot_missing', reasonDetail: 'The stored screenshot is missing.' });
    observations.push(unavail);
    integrityFailures.push({
      captureId: unavail.captureId,
      observationId: unavail.observationId,
      artifactId: 'art_99999999-9999-4999-8999-999999999999',
      code: 'artifact_integrity_mismatch',
      reasonCode: 'screenshot_missing',
      detail: 'The stored screenshot is missing.',
    });
  }

  const captureSet: ApiCaptureSetResponse = {
    contractVersion: 'proofui.cta-intent/1.0.0',
    projectId: PROJECT_ID,
    revisionId: REV_1,
    captureSetId: SET_A,
    status: opts?.includeAmbiguousAndUnavailable ? 'partial' : 'completed',
    bundleSha256: 'b'.repeat(64),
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
      integrityFailures: integrityFailures.length,
    },
    observations,
    integrityFailures,
    timings: { fixtureVerificationMs: 1, chromiumLaunchMs: 20, chromiumLaunches: 1, sessionMs: 100, attemptedSlots: observations.length, blockedRequests: 0 },
    error: null,
    createdAt: '2026-12-24T09:59:00.000Z',
    updatedAt: '2026-12-24T10:00:00.000Z',
    completedAt: '2026-12-24T10:00:00.000Z',
  };

  const makeEval = (policy: M4PolicyVersion | null): M4IntentEvaluationResponse => {
    const deskOutcome = cartD.color?.normalized === checkD.color?.normalized ? 'equal' : 'difference_needs_review';
    const mobOutcome = cartM.color?.normalized === checkM.color?.normalized ? 'equal' : 'difference_needs_review';

    const evalVp = (vp: typeof desk | typeof mob, slots: ApiObservation[], observedOutcome: 'equal' | 'difference_needs_review') => {
      let approved: M4IntentEvaluationResponse['viewports'][number]['approved'] = null;
      if (policy && policy.rule) {
        const slotOutcomes = slots.map((s) => {
          if (s.color?.normalized === policy.rule!.targetColor) {
            return { observationId: s.observationId, pageId: s.pageId, route: s.route, elementKey: s.element?.key ?? null, browserRole: s.classification?.browserRole ?? null, workflowAction: s.classification?.workflowAction ?? null, normalizedColor: s.color?.normalized ?? null, outcome: 'conforms' as const, exceptionId: null, reason: null };
          }
          const matchedExc = policy.exceptions.find((e) =>
            e.allowedColor === s.color?.normalized &&
            e.scope.pageId === s.pageId &&
            e.scope.viewport !== 'all' &&
            e.scope.viewport.width === vp.width &&
            e.scope.viewport.height === vp.height,
          );
          if (matchedExc) {
            return { observationId: s.observationId, pageId: s.pageId, route: s.route, elementKey: s.element?.key ?? null, browserRole: s.classification?.browserRole ?? null, workflowAction: s.classification?.workflowAction ?? null, normalizedColor: s.color?.normalized ?? null, outcome: 'approved_exception' as const, exceptionId: matchedExc.exceptionId, reason: null };
          }
          return { observationId: s.observationId, pageId: s.pageId, route: s.route, elementKey: s.element?.key ?? null, browserRole: s.classification?.browserRole ?? null, workflowAction: s.classification?.workflowAction ?? null, normalizedColor: s.color?.normalized ?? null, outcome: 'policy_violation' as const, exceptionId: null, reason: null };
        });
        const outcome = slotOutcomes.some((s) => s.outcome === 'policy_violation')
          ? 'policy_violation'
          : slotOutcomes.some((s) => s.outcome === 'approved_exception')
            ? 'approved_exception'
            : 'conforms';
        approved = {
          sourceKind: 'designer_approved',
          policyVersion: policy.policyVersion,
          ruleId: policy.rule.ruleId,
          targetColor: policy.rule.targetColor,
          applicable: true,
          inapplicabilityReason: null,
          outcome,
          slotOutcomes,
        };
      }
      return {
        viewport: vp,
        viewportKey: `${vp.width}x${vp.height}@${vp.deviceScaleFactor}`,
        cohort: 'checkout_progression' as const,
        missingSlots: [],
        incompatibleReasons: [],
        observed: {
          sourceKind: 'observed' as const,
          outcome: observedOutcome,
          matchingColor: observedOutcome === 'equal' ? slots[0].color!.normalized : null,
          slots,
        },
        inferred: {
          sourceKind: 'inferred' as const,
          method: 'cohort_color_observation' as const,
          version: 1 as const,
          advisoryOnly: true as const,
          hasPolicyForce: false as const,
          summary: `Observed at ${vp.width}x${vp.height}`,
          observationIds: slots.map((s) => s.observationId),
        },
        approved,
        effectiveOutcome: approved?.outcome ?? observedOutcome,
        isWcagResult: false as const,
        constraintsOptimization: false as const,
      };
    };

    const excludedSlots = opts?.includeAmbiguousAndUnavailable
      ? observations.slice(4).map((o) => ({
          captureId: o.captureId,
          observationId: o.observationId,
          pageId: o.pageId,
          route: o.route,
          viewport: o.viewport,
          cohort: null,
          browserRole: null,
          workflowAction: null,
          exclusionReason: 'outside_approved_cohort' as const,
        }))
      : [];

    return {
      contractVersion: 'proofui.cta-intent/1.0.0',
      workflowMappingVersion: 'workflow-map/1.0.0',
      projectId: PROJECT_ID,
      revisionId: REV_1,
      captureSetId: SET_A,
      bundleSha256: 'b'.repeat(64),
      stateId: 'state_cart_default_v1',
      renderMode: 'frozen_original_http',
      producerVersions: ['cta-dom/1.0.2'],
      policyVersion: policy?.policyVersion ?? null,
      policyStatus: policy?.status ?? null,
      isWcagResult: false,
      constraintsOptimization: false,
      integrityFailures,
      excludedCount: excludedSlots.length,
      excludedSlots,
      viewports: [evalVp(desk, [cartD, checkD], deskOutcome), evalVp(mob, [cartM, checkM], mobOutcome)],
      evaluatedAt: '2026-12-24T10:05:00.000Z',
    };
  };

  const makePolicy = (
    version: number,
    targetColor: string,
    rationale: string,
    exceptions: M4PolicyVersion['exceptions'] = [],
    action: M4PolicyVersion['action'] = 'standardize',
  ): M4PolicyVersion => ({
    contractVersion: 'proofui.cta-intent/1.0.0',
    decisionId: `dec_${version}1111111-1111-4111-8111-111111111111`,
    projectId: PROJECT_ID,
    policyVersion: version,
    priorPolicyVersion: version - 1,
    action,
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
        elementKeys: ['page_cart:#btn', 'page_checkout:#btn'],
        browserRoles: ['link', 'button'],
        stateIds: ['state_cart_default_v1'],
        viewports: [desk, mob],
      },
      rationale,
      approvedBy: 'local-designer',
      approvedAt: '2026-12-24T10:10:00.000Z',
    },
    exceptions,
    evidenceRefs: [{ revisionId: REV_1, captureSetId: SET_A, observationIds: [cartD.observationId, checkD.observationId] }],
    rationale,
    decidedBy: 'local-designer',
    decidedAt: '2026-12-24T10:10:00.000Z',
    authMode: 'owner_session',
  });

  return { captureSet, makeEval, makePolicy, cartD, checkD, cartM, checkM, desk, mob };
}

describe('Phase 3 M5 intent-dashboard report engine (all 9 scenarios)', () => {
  it('1. observed-only report omits policy violations and keeps policyEvaluation separate', () => {
    const f = makeFixture({ checkoutDesktopColor: '#315C8F', checkoutMobileColor: '#315C8F' });
    const v1 = f.makePolicy(1, '#9E3F1C', 'Terracotta standard');
    const report = buildIntentEvaluationReport({
      project: { projectId: PROJECT_ID, projectName: 'Demo Store' },
      revisionId: REV_1,
      captureSet: f.captureSet,
      evaluation: f.makeEval(null),
      selectedPolicyVersion: null,
      policyVersions: [v1],
      generatedAt: '2026-12-24T12:00:00.000Z',
    });

    expect(report.reportMode).toBe('observations_only');
    expect(report.pin.policyVersion).toBeNull();
    expect(report.approvedPolicy).toBeNull();
    expect(report.policyFindings.violations).toEqual([]);
    expect(report.policyFindings.scopedExceptions).toEqual([]);
    expect(report.coverage.observedCapture.verified).toBe(4);
    expect(report.coverage.policyEvaluation.mode).toBe('observations_only');
    expect(report.coverage.policyEvaluation.policyViolations).toBe(0);
    expect(report.recommendedReviewActions.join(' ')).not.toMatch(/violates|violation\(/i);

    const md = serializeIntentEvaluationReportMarkdown(report);
    expect(md).toContain('observations-only — no policy-violation claims');
    expect(buildIntentReportFilename(report, 'md')).toContain('observed-only.md');
  });

  it('2. approved policy report (v1 conforms) records full approval provenance', () => {
    const f = makeFixture();
    const v1 = f.makePolicy(1, '#9E3F1C', 'Accept observed terracotta.');
    const report = buildIntentEvaluationReport({
      project: { projectId: PROJECT_ID, projectName: 'Demo Store' },
      revisionId: REV_1,
      captureSet: f.captureSet,
      evaluation: f.makeEval(v1),
      selectedPolicyVersion: 1,
      policyVersions: [v1],
      generatedAt: '2026-12-24T12:00:00.000Z',
    });

    expect(report.reportMode).toBe('policy_evaluated');
    expect(report.coverage.policyEvaluation).toMatchObject({
      mode: 'policy_evaluated',
      policyVersion: 1,
      conforms: 4,
      approvedExceptions: 0,
      policyViolations: 0,
    });
    expect(report.policyFindings.violations).toEqual([]);
    expect(report.provenance.approval?.decidedBy).toBe('local-designer');
    expect(report.provenance.approval?.authMode).toBe('owner_session');
  });

  it('3. color violation report flags violating slots while preserving observed equal', () => {
    const f = makeFixture();
    const v2 = f.makePolicy(2, '#7B3F00', 'Switch standard to espresso brown.');
    const report = buildIntentEvaluationReport({
      project: { projectId: PROJECT_ID, projectName: 'Demo Store' },
      revisionId: REV_1,
      captureSet: f.captureSet,
      evaluation: f.makeEval(v2),
      selectedPolicyVersion: 2,
      policyVersions: [v2],
      generatedAt: '2026-12-24T12:00:00.000Z',
    });

    expect(report.perViewportComparison.every((vp) => vp.observed.outcome === 'equal')).toBe(true);
    expect(report.coverage.policyEvaluation.policyViolations).toBe(4);
    expect(report.policyFindings.violations).toHaveLength(4);
    expect(report.recommendedReviewActions[0]).toContain('#7B3F00');
    expect(report.recommendedReviewActions[0]).toContain('v2');
  });

  it('4. scoped exception separates mobile Checkout exception from desktop violation', () => {
    const f = makeFixture({ checkoutDesktopColor: '#315C8F', checkoutMobileColor: '#315C8F' });
    const v3 = f.makePolicy(
      3,
      '#9E3F1C',
      'Mobile checkout distinction',
      [
        {
          exceptionId: 'exc_11111111-1111-4111-8111-111111111111',
          ruleId: 'irule_11111111-1111-4111-8111-111111111111',
          policyVersion: 3,
          allowedColor: '#315C8F',
          applicableRevisionIds: [REV_1],
          scope: {
            pageId: 'page_checkout',
            elementKey: 'page_checkout:#btn',
            browserRole: 'button',
            stateId: 'state_cart_default_v1',
            viewport: f.mob,
          },
          rationale: 'Keep mobile checkout distinct for contrast.',
          approvedBy: 'local-designer',
          approvedAt: '2026-12-24T10:20:00.000Z',
        },
      ],
      'approve_scoped_exception',
    );
    const report = buildIntentEvaluationReport({
      project: { projectId: PROJECT_ID, projectName: 'Demo Store' },
      revisionId: REV_1,
      captureSet: f.captureSet,
      evaluation: f.makeEval(v3),
      selectedPolicyVersion: 3,
      policyVersions: [v3],
      generatedAt: '2026-12-24T12:00:00.000Z',
    });

    expect(report.coverage.policyEvaluation.approvedExceptions).toBe(1);
    expect(report.coverage.policyEvaluation.policyViolations).toBe(1);
    expect(report.policyFindings.scopedExceptions).toHaveLength(1);
    expect(report.policyFindings.scopedExceptions[0]).toMatchObject({
      route: '/checkout.html',
      viewportKey: '320x640@1',
      allowedColor: '#315C8F',
      introducedInPolicyVersion: 3,
      rationale: 'Keep mobile checkout distinct for contrast.',
    });
    expect(report.policyFindings.violations).toHaveLength(1);
    expect(report.policyFindings.violations[0]).toMatchObject({
      route: '/checkout.html',
      viewportKey: '1280x800@1',
      observedColor: '#315C8F',
    });
  });

  it('5. missing and ambiguous evidence are never counted as verified or conforming', () => {
    const f = makeFixture({ includeAmbiguousAndUnavailable: true });
    const v1 = f.makePolicy(1, '#9E3F1C', 'Terracotta');
    const report = buildIntentEvaluationReport({
      project: { projectId: PROJECT_ID, projectName: 'Demo Store' },
      revisionId: REV_1,
      captureSet: f.captureSet,
      evaluation: f.makeEval(v1),
      selectedPolicyVersion: 1,
      policyVersions: [v1],
      generatedAt: '2026-12-24T12:00:00.000Z',
    });

    expect(report.coverage.observedCapture).toMatchObject({
      planned: 6,
      verified: 4,
      ambiguous: 1,
      unavailable: 1,
      integrityFailures: 1,
      excludedNonCohortSlots: 2,
    });
    expect(report.coverage.policyEvaluation.conforms).toBe(4);
    expect(report.integrityFailures).toHaveLength(1);
    expect(report.knownLimitations.some((l) => l.includes('ambiguous'))).toBe(true);
    expect(report.knownLimitations.some((l) => l.includes('unavailable'))).toBe(true);
  });

  it('6. historical policy selection uses exact v1 even when v2 exists', () => {
    const f = makeFixture();
    const v1 = f.makePolicy(1, '#9E3F1C', 'Original approval');
    const v2 = f.makePolicy(2, '#7B3F00', 'Newer espresso approval');
    const report = buildIntentEvaluationReport({
      project: { projectId: PROJECT_ID, projectName: 'Demo Store' },
      revisionId: REV_1,
      captureSet: f.captureSet,
      evaluation: f.makeEval(v1),
      selectedPolicyVersion: 1,
      policyVersions: [v1, v2],
      generatedAt: '2026-12-24T12:00:00.000Z',
    });

    expect(report.pin.policyVersion).toBe(1);
    expect(report.approvedPolicy?.policyVersion).toBe(1);
    expect(report.coverage.policyEvaluation.conforms).toBe(4);
    expect(report.provenance.policyHistorySummary).toMatchObject({
      latestVersion: 2,
      totalVersions: 2,
      selectedVersion: 1,
    });
  });

  it('7. rejects capture, revision, and policy mismatches fail-closed', () => {
    const f = makeFixture();
    const v1 = f.makePolicy(1, '#9E3F1C', 'Standard');

    expect(() =>
      buildIntentEvaluationReport({
        project: { projectId: PROJECT_ID, projectName: 'Demo' },
        revisionId: 'rev_other0000',
        captureSet: f.captureSet,
        evaluation: f.makeEval(null),
        selectedPolicyVersion: null,
        policyVersions: [],
      }),
    ).toThrowError(IntentReportError);

    expect(() =>
      buildIntentEvaluationReport({
        project: { projectId: PROJECT_ID, projectName: 'Demo' },
        revisionId: REV_1,
        captureSet: f.captureSet,
        evaluation: f.makeEval(v1),
        selectedPolicyVersion: null,
        policyVersions: [v1],
      }),
    ).toThrowError(IntentReportError);

    expect(() =>
      buildIntentEvaluationReport({
        project: { projectId: PROJECT_ID, projectName: 'Demo' },
        revisionId: REV_1,
        captureSet: f.captureSet,
        evaluation: f.makeEval(v1),
        selectedPolicyVersion: 1,
        policyVersions: [],
      }),
    ).toThrowError(/not found/i);
  });

  it('8. JSON and Markdown exports stay consistent and sanitize XSS, headings, formulas, paths, and secrets', () => {
    const f = makeFixture();
    const v1 = f.makePolicy(1, '#7B3F00', '# Fake Heading\n<script>xss()</script>\n=SUM(A1:A9)');
    const report = buildIntentEvaluationReport({
      project: { projectId: PROJECT_ID, projectName: 'Shop <b>Bold</b> =HYPERLINK("x")' },
      revisionId: REV_1,
      captureSet: f.captureSet,
      evaluation: f.makeEval(v1),
      selectedPolicyVersion: 1,
      policyVersions: [v1],
      generatedAt: '2026-12-24T12:00:00.000Z',
    });

    const jsonText = serializeIntentEvaluationReportJson(report);
    const mdText = serializeIntentEvaluationReportMarkdown(report);
    const parsed = JSON.parse(jsonText);

    expect(parsed.pin).toEqual(report.pin);
    expect(parsed.coverage).toEqual(report.coverage);
    expect(mdText).toContain(report.pin.captureSetId);
    expect(mdText).toContain(report.pin.revisionId);
    expect(mdText).toContain('#7B3F00');
    expect(mdText).toContain('&lt;script&gt;xss()&lt;/script&gt;');
    expect(mdText).toContain('\\# Fake Heading');
    expect(mdText).toContain("'=SUM(A1:A9)");
    expect(mdText).not.toContain('/private/tmp/');
    expect(mdText).not.toContain('/Users/');
    expect(mdText).not.toContain('data:image/png;base64');
    expect(jsonText).not.toContain('/private/tmp/');
    expect(jsonText).not.toContain('ownerSecret');
  });

  it.skipIf(!existsSync(M4_EVIDENCE_DIR))(
    '9. reads real M4 benchmark pair and 5-page receipts cleanly without mutating bytes',
    async () => {
      const tmp = await mkdtemp(path.join(tmpdir(), 'proofui-m5-m4bench-'));
      try {
        await cp(path.join(M4_EVIDENCE_DIR, 'projects'), path.join(tmp, 'projects'), { recursive: true });
        await cp(path.join(M4_EVIDENCE_DIR, 'intent'), path.join(tmp, 'intent'), { recursive: true });

        const projects = new ProjectStore(path.join(tmp, 'projects'));
        const captures = new IntentCaptureStore(projects, path.join(tmp, 'intent'));
        const [projectId] = await projects.listIds();
        const { project } = await projects.read(projectId);
        const revisionId = project.revision.revisionId;
        const setIds = await captures.listCaptureSetIds({ projectId, revisionId });
        expect(setIds.length).toBeGreaterThanOrEqual(2);

        const projectFile = path.join(tmp, 'projects', `${projectId}.json`);
        const beforeProject = await readFile(projectFile);

        for (const setId of setIds) {
          const inspected = await captures.inspect({ projectId, revisionId }, setId);
          const observations = inspected.observations.map((obs) =>
            toApiObservation(obs, { projectId, revisionId, captureSetId: setId }),
          );
          const evalRes = evaluateCaptureSet(inspected, null);
          const verified = observations.filter((o) => o.evaluationStatus === 'verified').length;
          const ambiguous = observations.filter((o) => o.evaluationStatus === 'needs_review').length;
          const unavailable = observations.filter((o) => o.evaluationStatus === 'not_evaluated').length;

          const report = buildIntentEvaluationReport({
            project: { projectId, projectName: project.projectName },
            revisionId,
            captureSet: {
              contractVersion: inspected.set.contractVersion,
              projectId,
              revisionId,
              captureSetId: setId,
              status: ambiguous === 0 && unavailable === 0 ? 'completed' : 'partial',
              bundleSha256: inspected.set.bundleSha256,
              stateId: inspected.set.stateId,
              renderMode: inspected.set.renderMode,
              screenshotLimitBytes: inspected.set.screenshotLimitBytes,
              producerVersions: [...new Set(observations.map((o) => o.provenance.producerVersion))],
              workflowMappingVersion: evalRes.workflowMappingVersion,
              isWcagResult: false,
              constraintsOptimization: false,
              summary: {
                planned: inspected.set.slots.length,
                attempted: inspected.set.timings.attemptedSlots,
                verified,
                needsReview: ambiguous,
                notEvaluated: unavailable,
                integrityFailures: inspected.integrityFailures.length,
              },
              observations,
              integrityFailures: inspected.integrityFailures,
              timings: inspected.set.timings,
              error: null,
              createdAt: null,
              updatedAt: null,
              completedAt: null,
            },
            evaluation: evalRes,
            selectedPolicyVersion: null,
            policyVersions: [],
          });

          expect(report.reportMode).toBe('observations_only');
          expect(report.policyFindings.violations).toEqual([]);
          if (observations.length === 10) {
            expect(report.coverage.observedCapture.verified).toBe(6);
            expect(report.coverage.observedCapture.ambiguous).toBe(4);
          } else {
            expect(report.coverage.observedCapture.verified).toBe(4);
            expect(report.coverage.observedCapture.ambiguous).toBe(0);
          }
          const md = serializeIntentEvaluationReportMarkdown(report);
          expect(md).toContain('#9E3F1C');
          expect(md).not.toContain(tmp);
        }

        expect(await readFile(projectFile)).toEqual(beforeProject);
      } finally {
        await rm(tmp, { recursive: true, force: true });
      }
    },
  );
});

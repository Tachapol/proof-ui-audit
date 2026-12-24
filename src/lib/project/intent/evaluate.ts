import { contractVersion, viewports, type CaptureReason, type CaptureViewport, type Observation } from './contract';
import { viewportKey } from './policy-contract';
import type {
  ApiObservation,
  ApprovedPolicyOutcome,
  CtaPolicyVersion,
  CtaScopedException,
  EffectiveComparisonOutcome,
  EvaluatedSlotPolicy,
  ExcludedSlot,
  IntentEvaluationResponse,
  ObservedOutcome,
  RuleScope,
  SlotPolicyOutcome,
  ViewportEvaluation,
} from './policy-contract';
import type { InspectedCaptureSet } from './store';
import { isValidCheckoutProgressionSlot, mapWorkflowAction, WORKFLOW_MAPPING_VERSION } from './workflow-action';

const sameViewport = (a: CaptureViewport, b: CaptureViewport) =>
  a.width === b.width && a.height === b.height && a.deviceScaleFactor === b.deviceScaleFactor;

export function buildArtifactHref(
  projectId: string,
  revisionId: string,
  captureSetId: string,
  captureId: string,
  artifactId: string,
) {
  const params = new URLSearchParams({
    revisionId,
    captureSetId,
    captureId,
  });
  return `/api/projects/${encodeURIComponent(projectId)}/intent/artifacts/${encodeURIComponent(artifactId)}?${params.toString()}`;
}

export function toApiObservation(
  obs: Observation,
  opts: { projectId: string; revisionId: string; captureSetId: string },
): ApiObservation {
  const classification = obs.classification
    ? {
        cohort: obs.classification.cohort,
        method: obs.classification.method,
        version: obs.classification.version,
        browserRole: obs.classification.browserRole,
        nativeAction: obs.classification.workflowAction,
        workflowAction: mapWorkflowAction({
          route: obs.route,
          cohort: obs.classification.cohort,
          browserRole: obs.classification.browserRole,
          nativeAction: obs.classification.workflowAction,
        }),
        workflowMappingVersion: WORKFLOW_MAPPING_VERSION,
        basis: obs.classification.basis,
      }
    : null;

  const artifact = obs.artifact
    ? {
        id: obs.artifact.id,
        captureId: obs.artifact.captureId,
        href: buildArtifactHref(
          opts.projectId,
          opts.revisionId,
          opts.captureSetId,
          obs.captureId,
          obs.artifact.id,
        ),
        mimeType: obs.artifact.mimeType,
        sha256: obs.artifact.sha256,
        byteLength: obs.artifact.byteLength,
        width: obs.artifact.width,
        height: obs.artifact.height,
      }
    : null;

  return {
    ...obs,
    classification,
    artifact,
  };
}

function isInRuleScope(obs: ApiObservation, scope: RuleScope): boolean {
  if (scope.pageIds !== 'all' && !scope.pageIds.includes(obs.pageId)) return false;
  if (scope.elementKeys !== 'all' && (!obs.element || !scope.elementKeys.includes(obs.element.key))) return false;
  if (
    scope.browserRoles !== 'all' &&
    (!obs.classification || !scope.browserRoles.includes(obs.classification.browserRole))
  ) {
    return false;
  }
  if (scope.stateIds !== 'all' && !scope.stateIds.includes(obs.stateId)) return false;
  if (scope.viewports !== 'all' && !scope.viewports.some((vp) => sameViewport(vp, obs.viewport))) return false;
  return true;
}

function matchesExceptionExactly(
  obs: ApiObservation,
  revisionId: string,
  policyVersion: number,
  ruleId: string,
  normalizedColor: string,
  exc: CtaScopedException,
): boolean {
  if (exc.ruleId !== ruleId) return false;
  if (exc.policyVersion > policyVersion) return false;
  if (!exc.applicableRevisionIds.includes(revisionId)) return false;
  if (exc.allowedColor !== normalizedColor) return false;
  if (exc.scope.pageId !== 'all' && exc.scope.pageId !== obs.pageId) return false;
  if (exc.scope.elementKey !== 'all' && (!obs.element || exc.scope.elementKey !== obs.element.key)) return false;
  if (
    exc.scope.browserRole !== 'all' &&
    (!obs.classification || exc.scope.browserRole !== obs.classification.browserRole)
  ) {
    return false;
  }
  if (exc.scope.stateId !== 'all' && exc.scope.stateId !== obs.stateId) return false;
  if (exc.scope.viewport !== 'all' && !sameViewport(exc.scope.viewport, obs.viewport)) return false;
  return true;
}

function checkPairCompatibility(
  set: InspectedCaptureSet['set'],
  cart: ApiObservation,
  checkout: ApiObservation,
): CaptureReason[] {
  const reasons: CaptureReason[] = [];
  if (cart.projectId !== set.projectId || checkout.projectId !== set.projectId) {
    reasons.push({ code: 'capture_identity_mismatch', detail: 'Observations do not share project ownership.' });
  }
  if (cart.revisionId !== set.revisionId || checkout.revisionId !== set.revisionId) {
    reasons.push({ code: 'capture_identity_mismatch', detail: 'Observations do not share locked revision.' });
  }
  if (cart.bundleSha256 !== set.bundleSha256 || checkout.bundleSha256 !== set.bundleSha256) {
    reasons.push({ code: 'capture_identity_mismatch', detail: 'Observations do not share frozen bundle digest.' });
  }
  if (cart.stateId !== checkout.stateId || cart.stateId !== set.stateId) {
    reasons.push({ code: 'capture_identity_mismatch', detail: 'Observations do not share declared stateId.' });
  }
  if (
    !cart.stateFingerprint ||
    !checkout.stateFingerprint ||
    cart.stateFingerprint !== checkout.stateFingerprint
  ) {
    reasons.push({ code: 'state_unverified', detail: 'Observations do not share a verified state fingerprint.' });
  }
  if (cart.renderMode !== 'frozen_original_http' || checkout.renderMode !== 'frozen_original_http') {
    reasons.push({ code: 'capture_identity_mismatch', detail: 'Observations must use frozen_original_http render mode.' });
  }
  if (!sameViewport(cart.viewport, checkout.viewport)) {
    reasons.push({ code: 'capture_identity_mismatch', detail: 'Observations do not share an exact viewport.' });
  }
  if (
    cart.provenance.producerVersion !== checkout.provenance.producerVersion
  ) {
    reasons.push({ code: 'capture_identity_mismatch', detail: 'Observations come from different extractor versions.' });
  }
  if (
    cart.renderEnvironment &&
    checkout.renderEnvironment &&
    (cart.renderEnvironment.browser !== checkout.renderEnvironment.browser ||
      cart.renderEnvironment.version !== checkout.renderEnvironment.version ||
      cart.renderEnvironment.colorScheme !== checkout.renderEnvironment.colorScheme ||
      cart.renderEnvironment.reducedMotion !== checkout.renderEnvironment.reducedMotion)
  ) {
    reasons.push({ code: 'capture_identity_mismatch', detail: 'Observations do not share a render environment.' });
  }
  if (
    cart.evaluationStatus === 'verified' &&
    (!cart.classification ||
      !isValidCheckoutProgressionSlot('/cart.html', {
        cohort: cart.classification.cohort,
        browserRole: cart.classification.browserRole,
        workflowAction: cart.classification.nativeAction,
      }))
  ) {
    reasons.push({
      code: 'capture_identity_mismatch',
      detail: 'Cart observation does not match the reviewed link/navigate_to_checkout mapping.',
    });
  }
  if (
    checkout.evaluationStatus === 'verified' &&
    (!checkout.classification ||
      !isValidCheckoutProgressionSlot('/checkout.html', {
        cohort: checkout.classification.cohort,
        browserRole: checkout.classification.browserRole,
        workflowAction: checkout.classification.nativeAction,
      }))
  ) {
    reasons.push({
      code: 'capture_identity_mismatch',
      detail: 'Checkout observation does not match the reviewed button/submit_test_reservation mapping.',
    });
  }
  return reasons;
}

function evaluateSlotPolicy(
  obs: ApiObservation,
  revisionId: string,
  policy: CtaPolicyVersion,
): EvaluatedSlotPolicy {
  const rule = policy.rule!;
  const base = {
    observationId: obs.observationId,
    pageId: obs.pageId,
    route: obs.route,
    elementKey: obs.element?.key ?? null,
    browserRole: obs.classification?.browserRole ?? null,
    workflowAction: obs.classification?.workflowAction ?? null,
    normalizedColor: obs.color?.normalized ?? null,
  };

  if (obs.evaluationStatus !== 'verified' || !obs.color?.normalized || !obs.artifact) {
    return {
      ...base,
      outcome: 'not_evaluated',
      exceptionId: null,
      reason: obs.reason ?? { code: 'element_unavailable', detail: 'Observation is not verified.' },
    };
  }

  if (!isInRuleScope(obs, rule.scope)) {
    return {
      ...base,
      outcome: 'not_applicable',
      exceptionId: null,
      reason: null,
    };
  }

  if (obs.color.normalized === rule.targetColor) {
    return {
      ...base,
      outcome: 'conforms',
      exceptionId: null,
      reason: null,
    };
  }

  const matchedException = policy.exceptions.find((exc) =>
    matchesExceptionExactly(obs, revisionId, policy.policyVersion, rule.ruleId, obs.color!.normalized!, exc),
  );
  if (matchedException) {
    return {
      ...base,
      outcome: 'approved_exception',
      exceptionId: matchedException.exceptionId,
      reason: null,
    };
  }

  return {
    ...base,
    outcome: 'policy_violation',
    exceptionId: null,
    reason: null,
  };
}

export function evaluateCaptureSet(
  inspected: InspectedCaptureSet,
  policy: CtaPolicyVersion | null,
): IntentEvaluationResponse {
  const { set, observations, integrityFailures } = inspected;
  const apiObservations = observations.map((obs) =>
    toApiObservation(obs, {
      projectId: set.projectId,
      revisionId: set.revisionId,
      captureSetId: set.captureSetId,
    }),
  );

  const cohortSlots: ApiObservation[] = [];
  const excludedSlots: ExcludedSlot[] = [];

  for (const obs of apiObservations) {
    const isCohortRoute = obs.route === '/cart.html' || obs.route === '/checkout.html';
    const isCohortMismatch =
      obs.classification !== null && obs.classification.cohort !== 'checkout_progression';
    if (isCohortRoute && !isCohortMismatch) {
      cohortSlots.push(obs);
    } else {
      excludedSlots.push({
        captureId: obs.captureId,
        observationId: obs.observationId,
        pageId: obs.pageId,
        route: obs.route,
        viewport: obs.viewport,
        cohort: obs.classification?.cohort ?? null,
        browserRole: obs.classification?.browserRole ?? null,
        workflowAction: obs.classification?.workflowAction ?? null,
        exclusionReason: 'outside_approved_cohort',
      });
    }
  }

  const declaredViewports: CaptureViewport[] = [...viewports];
  for (const obs of apiObservations) {
    if (!declaredViewports.some((vp) => sameViewport(vp, obs.viewport))) {
      declaredViewports.push(obs.viewport);
    }
  }

  const viewportEvaluations: ViewportEvaluation[] = declaredViewports.map((vp) => {
    const key = viewportKey(vp);
    const vpCohort = cohortSlots.filter((obs) => sameViewport(obs.viewport, vp));
    const cart = vpCohort.find((obs) => obs.route === '/cart.html') ?? null;
    const checkout = vpCohort.find((obs) => obs.route === '/checkout.html') ?? null;
    const missingSlots: string[] = [];
    if (!cart) missingSlots.push('/cart.html');
    if (!checkout) missingSlots.push('/checkout.html');

    let incompatibleReasons: CaptureReason[] = [];
    let observedOutcome: ObservedOutcome = 'not_evaluated';
    let matchingColor: string | null = null;
    let inferred: ViewportEvaluation['inferred'] = null;

    if (missingSlots.length === 0 && cart && checkout) {
      incompatibleReasons = checkPairCompatibility(set, cart, checkout);
      const bothVerified =
        cart.evaluationStatus === 'verified' &&
        checkout.evaluationStatus === 'verified' &&
        Boolean(cart.color?.normalized) &&
        Boolean(checkout.color?.normalized) &&
        Boolean(cart.artifact) &&
        Boolean(checkout.artifact);

      if (incompatibleReasons.length === 0 && bothVerified) {
        if (cart.color!.normalized === checkout.color!.normalized) {
          observedOutcome = 'equal';
          matchingColor = cart.color!.normalized;
          inferred = {
            sourceKind: 'inferred',
            method: 'cohort_color_observation',
            version: 1,
            advisoryOnly: true,
            hasPolicyForce: false,
            summary: `Observed matching primary CTA fill (${matchingColor}) across Cart and Checkout at ${vp.width}x${vp.height}. No policy force without an approved rule.`,
            observationIds: [cart.observationId, checkout.observationId],
          };
        } else {
          observedOutcome = 'difference_needs_review';
          inferred = {
            sourceKind: 'inferred',
            method: 'cohort_color_observation',
            version: 1,
            advisoryOnly: true,
            hasPolicyForce: false,
            summary: `Observed different primary CTA fills (${cart.color!.normalized} vs ${checkout.color!.normalized}) across Cart and Checkout at ${vp.width}x${vp.height}. Advisory review only.`,
            observationIds: [cart.observationId, checkout.observationId],
          };
        }
      }
    }

    let approved: ViewportEvaluation['approved'] = null;
    let effectiveOutcome: EffectiveComparisonOutcome = observedOutcome;

    if (policy !== null) {
      if (policy.status !== 'approved' || !policy.rule) {
        approved = {
          sourceKind: 'designer_approved',
          policyVersion: policy.policyVersion,
          ruleId: null,
          targetColor: null,
          applicable: false,
          inapplicabilityReason: 'policy_not_approved',
          outcome: null,
          slotOutcomes: [],
        };
      } else if (!policy.rule.applicableRevisionIds.includes(set.revisionId)) {
        approved = {
          sourceKind: 'designer_approved',
          policyVersion: policy.policyVersion,
          ruleId: policy.rule.ruleId,
          targetColor: policy.rule.targetColor,
          applicable: false,
          inapplicabilityReason: 'revision_not_applicable',
          outcome: null,
          slotOutcomes: [],
        };
      } else if (
        (policy.rule.scope.viewports !== 'all' && !policy.rule.scope.viewports.some(scope => sameViewport(scope, vp)))
        || (cart?.evaluationStatus === 'verified' && checkout?.evaluationStatus === 'verified'
          && !isInRuleScope(cart, policy.rule.scope) && !isInRuleScope(checkout, policy.rule.scope))
      ) {
        approved = {
          sourceKind: 'designer_approved',
          policyVersion: policy.policyVersion,
          ruleId: policy.rule.ruleId,
          targetColor: policy.rule.targetColor,
          applicable: false,
          inapplicabilityReason: 'scope_not_applicable',
          outcome: null,
          slotOutcomes: [],
        };
      } else {
        const slotOutcomes: EvaluatedSlotPolicy[] = [];
        for (const slotObs of [cart, checkout]) {
          if (slotObs) {
            slotOutcomes.push(evaluateSlotPolicy(slotObs, set.revisionId, policy));
          }
        }
        let approvedOutcome: ApprovedPolicyOutcome;
        const outcomeSet = new Set<SlotPolicyOutcome>(slotOutcomes.map((s) => s.outcome));
        if (missingSlots.length > 0 || incompatibleReasons.length > 0 || outcomeSet.has('not_evaluated')) {
          approvedOutcome = 'not_evaluated';
        } else if (outcomeSet.has('policy_violation')) {
          approvedOutcome = 'policy_violation';
        } else if (outcomeSet.has('approved_exception')) {
          approvedOutcome = 'approved_exception';
        } else if (outcomeSet.has('conforms')) {
          approvedOutcome = 'conforms';
        } else {
          approvedOutcome = 'not_evaluated';
        }
        approved = {
          sourceKind: 'designer_approved',
          policyVersion: policy.policyVersion,
          ruleId: policy.rule.ruleId,
          targetColor: policy.rule.targetColor,
          applicable: true,
          inapplicabilityReason: null,
          outcome: approvedOutcome,
          slotOutcomes,
        };
        effectiveOutcome = approvedOutcome;
      }
    }

    return {
      viewport: vp,
      viewportKey: key,
      cohort: 'checkout_progression',
      missingSlots,
      incompatibleReasons,
      observed: {
        sourceKind: 'observed',
        outcome: observedOutcome,
        matchingColor,
        slots: vpCohort,
      },
      inferred,
      approved,
      effectiveOutcome,
      isWcagResult: false,
      constraintsOptimization: false,
    };
  });

  const producerVersions = [...new Set(set.observations.map((o) => o.provenance.producerVersion))].sort();

  return {
    contractVersion,
    workflowMappingVersion: WORKFLOW_MAPPING_VERSION,
    projectId: set.projectId,
    revisionId: set.revisionId,
    captureSetId: set.captureSetId,
    bundleSha256: set.bundleSha256,
    stateId: set.stateId,
    renderMode: set.renderMode,
    producerVersions,
    policyVersion: policy?.policyVersion ?? null,
    policyStatus: policy?.status ?? null,
    isWcagResult: false,
    constraintsOptimization: false,
    integrityFailures,
    excludedCount: excludedSlots.length,
    excludedSlots,
    viewports: viewportEvaluations,
    evaluatedAt: new Date().toISOString(),
  };
}

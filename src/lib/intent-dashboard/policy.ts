import { isArtifactBoundToObservation } from './api';
import type {
  ApiCaptureSetResponse,
  ApiObservation,
  ApproveScopedExceptionPayload,
  ApprovedPolicyOutcome,
  CtaScopedException,
  ExplicitViewport,
  M4InapplicabilityReason,
  M4IntentEvaluationResponse,
  M4PolicyVersion,
  StandardizePolicyPayload,
} from './types';

export const NORMALIZED_HEX_RE = /^#[0-9A-F]{6}$/;

function vpKey(vp: ExplicitViewport): string {
  return `${vp.width}x${vp.height}@${vp.deviceScaleFactor}`;
}

export function normalizeHexInput(raw: string): string | null {
  const trimmed = raw.trim().toUpperCase();
  return NORMALIZED_HEX_RE.test(trimmed) ? trimmed : null;
}

export function isEligibleCohortObservation(obs: ApiObservation): boolean {
  if (obs.evaluationStatus !== 'verified') return false;
  if (obs.ctaRole !== 'primary_cta') return false;
  if (!obs.artifact || !isArtifactBoundToObservation(obs)) return false;
  if (typeof obs.stateFingerprint !== 'string' || obs.stateFingerprint.length === 0) return false;
  if (!obs.color?.normalized || !NORMALIZED_HEX_RE.test(obs.color.normalized)) return false;
  if (!obs.element || !obs.classification) return false;
  if (obs.classification.cohort !== 'checkout_progression') return false;

  const isCartLink =
    obs.classification.browserRole === 'link' &&
    obs.classification.workflowAction === 'navigate_to_checkout';
  const isCheckoutButton =
    obs.classification.browserRole === 'button' &&
    obs.classification.workflowAction === 'submit_test_reservation';
  return isCartLink || isCheckoutButton;
}

export interface EligibleStandardizeViewport {
  viewportKey: string;
  viewport: ExplicitViewport;
  stateId: string;
  observations: [ApiObservation, ApiObservation];
  matchingColor: string | null;
}

export function findEligibleStandardizeViewports(
  captureSet: ApiCaptureSetResponse | null,
): EligibleStandardizeViewport[] {
  if (!captureSet) return [];
  const byViewport = new Map<string, ApiObservation[]>();
  for (const obs of captureSet.observations) {
    if (!isEligibleCohortObservation(obs)) continue;
    const key = vpKey(obs.viewport);
    const list = byViewport.get(key) ?? [];
    list.push(obs);
    byViewport.set(key, list);
  }

  const results: EligibleStandardizeViewport[] = [];
  for (const [viewportKey, list] of [...byViewport.entries()].sort((a, b) =>
    a[0].localeCompare(b[0]),
  )) {
    const carts = list.filter(
      (obs) =>
        obs.classification?.browserRole === 'link' &&
        obs.classification?.workflowAction === 'navigate_to_checkout',
    );
    const checkouts = list.filter(
      (obs) =>
        obs.classification?.browserRole === 'button' &&
        obs.classification?.workflowAction === 'submit_test_reservation',
    );
    if (carts.length !== 1 || checkouts.length !== 1) continue;
    const cart = carts[0];
    const checkout = checkouts[0];
    if (cart.stateId !== checkout.stateId) continue;
    if (cart.route === checkout.route || cart.stateFingerprint !== checkout.stateFingerprint) continue;
    const cartColor = cart.color?.normalized ?? null;
    const checkoutColor = checkout.color?.normalized ?? null;
    results.push({
      viewportKey,
      viewport: {
        width: cart.viewport.width,
        height: cart.viewport.height,
        deviceScaleFactor: cart.viewport.deviceScaleFactor,
      },
      stateId: cart.stateId,
      observations: [cart, checkout],
      matchingColor: cartColor && cartColor === checkoutColor ? cartColor : null,
    });
  }
  return results;
}

export interface CandidateTokenSummary {
  kind: 'matching' | 'divergent' | 'incomplete';
  suggestedColor: string | null;
  viewportKeys: string[];
  observedColors: string[];
}

export function deriveCandidateTokenSummary(
  captureSet: ApiCaptureSetResponse | null,
  evaluation: M4IntentEvaluationResponse | null,
): CandidateTokenSummary {
  const eligibleViewports = findEligibleStandardizeViewports(captureSet);
  const observedColors = [
    ...new Set(
      (captureSet?.observations ?? [])
        .filter((obs) => isEligibleCohortObservation(obs) && obs.color?.normalized)
        .map((obs) => obs.color!.normalized!),
    ),
  ].sort();

  if (eligibleViewports.length === 0) {
    return {
      kind: 'incomplete',
      suggestedColor: observedColors.length === 1 ? observedColors[0] : null,
      viewportKeys: [],
      observedColors,
    };
  }

  const vpKeys = eligibleViewports.map((v) => v.viewportKey);
  const pairColors = [
    ...new Set(
      eligibleViewports.flatMap((v) =>
        v.observations.map((obs) => obs.color!.normalized!),
      ),
    ),
  ].sort();

  const evalViewports = evaluation?.viewports ?? [];
  const allEqualByEval =
    evalViewports.length > 0 &&
    evalViewports.every((vp) => vp.observed.outcome === 'equal' && vp.observed.matchingColor);

  if (pairColors.length === 1 && (evalViewports.length === 0 || allEqualByEval)) {
    return {
      kind: 'matching',
      suggestedColor: pairColors[0],
      viewportKeys: vpKeys,
      observedColors: pairColors,
    };
  }

  const firstMatch = eligibleViewports.find((v) => v.matchingColor)?.matchingColor ?? null;
  return {
    kind: 'divergent',
    suggestedColor: firstMatch ?? pairColors[0] ?? null,
    viewportKeys: vpKeys,
    observedColors: pairColors,
  };
}

function matchesRuleScope(obs: ApiObservation, policy: M4PolicyVersion): boolean {
  const rule = policy.rule;
  if (!rule || !obs.element || !obs.classification) return false;
  const scope = rule.scope;
  const pageOk = scope.pageIds === 'all' || scope.pageIds.includes(obs.pageId);
  const elementOk =
    scope.elementKeys === 'all' || scope.elementKeys.includes(obs.element.key);
  const roleOk =
    scope.browserRoles === 'all' ||
    scope.browserRoles.includes(obs.classification.browserRole);
  const stateOk = scope.stateIds === 'all' || scope.stateIds.includes(obs.stateId);
  const viewportOk =
    scope.viewports === 'all' ||
    scope.viewports.some((vp) => vpKey(vp) === vpKey(obs.viewport));
  return pageOk && elementOk && roleOk && stateOk && viewportOk;
}

function exceptionOverlapsSlot(
  exception: CtaScopedException,
  obs: ApiObservation,
  revisionId: string,
): boolean {
  if (!exception.applicableRevisionIds.includes(revisionId)) return false;
  if (!obs.element || !obs.classification) return false;
  const scope = exception.scope;
  const pageMatch = scope.pageId === 'all' || scope.pageId === obs.pageId;
  const elementMatch = scope.elementKey === 'all' || scope.elementKey === obs.element.key;
  const roleMatch =
    scope.browserRole === 'all' || scope.browserRole === obs.classification.browserRole;
  const stateMatch = scope.stateId === 'all' || scope.stateId === obs.stateId;
  const viewportMatch =
    scope.viewport === 'all' || vpKey(scope.viewport) === vpKey(obs.viewport);
  return pageMatch && elementMatch && roleMatch && stateMatch && viewportMatch;
}

export function findEligibleExceptionSlots(
  captureSet: ApiCaptureSetResponse | null,
  selectedRevisionId: string,
  latestPolicy: M4PolicyVersion | null,
): ApiObservation[] {
  if (
    !captureSet ||
    !selectedRevisionId ||
    !latestPolicy ||
    latestPolicy.status !== 'approved' ||
    !latestPolicy.rule
  ) {
    return [];
  }
  if (
    !latestPolicy.applicableRevisionIds.includes(selectedRevisionId) ||
    !latestPolicy.rule.applicableRevisionIds.includes(selectedRevisionId)
  ) {
    return [];
  }
  return captureSet.observations.filter((obs) => {
    if (!isEligibleCohortObservation(obs)) return false;
    if (obs.revisionId !== selectedRevisionId) return false;
    if (!matchesRuleScope(obs, latestPolicy)) return false;
    if (obs.color?.normalized === latestPolicy.rule!.targetColor) return false;
    if (latestPolicy.exceptions.some((exc) => exceptionOverlapsSlot(exc, obs, selectedRevisionId))) {
      return false;
    }
    return true;
  });
}

export type BuildPayloadResult<T, Field extends string> =
  | { ok: true; payload: T }
  | { ok: false; field: Field; error: string };

function uniqueSorted<T extends string>(values: T[]): T[] {
  return [...new Set(values)].sort() as T[];
}

export function buildStandardizePayload(input: {
  revisionId: string;
  captureSetId: string;
  expectedPriorVersion: number;
  selectedViewportKeys: string[];
  eligibleViewports: EligibleStandardizeViewport[];
  targetColorRaw: string;
  rationaleRaw: string;
}): BuildPayloadResult<StandardizePolicyPayload, 'targetColor' | 'viewports' | 'rationale'> {
  const targetColor = normalizeHexInput(input.targetColorRaw);
  if (!targetColor) {
    return {
      ok: false,
      field: 'targetColor',
      error: 'Enter a target color in uppercase #RRGGBB format (for example #9E3F1C).',
    };
  }

  const chosen = input.eligibleViewports.filter((vp) =>
    input.selectedViewportKeys.includes(vp.viewportKey),
  );
  if (chosen.length === 0) {
    return {
      ok: false,
      field: 'viewports',
      error: 'Select at least one verified viewport pair (Cart link and Checkout button).',
    };
  }

  const observations = chosen.flatMap((vp) => vp.observations);
  const stateIds = uniqueSorted(observations.map((obs) => obs.stateId));
  if (stateIds.length !== 1) {
    return {
      ok: false,
      field: 'viewports',
      error: 'Selected viewports must share the same verified state.',
    };
  }

  const rationale = input.rationaleRaw.trim();
  if (rationale.length < 3 || rationale.length > 2000) {
    return {
      ok: false,
      field: 'rationale',
      error: 'Enter a rationale between 3 and 2,000 characters.',
    };
  }

  const pageIds = uniqueSorted(observations.map((obs) => obs.pageId));
  const elementKeys = uniqueSorted(observations.map((obs) => obs.element!.key));
  const browserRoles = uniqueSorted(
    observations.map((obs) => obs.classification!.browserRole),
  ) as Array<'link' | 'button'>;
  const observationIds = uniqueSorted(observations.map((obs) => obs.observationId));
  const viewports: ExplicitViewport[] = chosen.map((vp) => ({
    width: vp.viewport.width,
    height: vp.viewport.height,
    deviceScaleFactor: vp.viewport.deviceScaleFactor,
  }));

  return {
    ok: true,
    payload: {
      action: 'standardize',
      expectedPriorVersion: input.expectedPriorVersion,
      cohort: 'checkout_progression',
      property: 'background-color',
      targetColor,
      applicableRevisionIds: [input.revisionId],
      scope: {
        pageIds,
        elementKeys,
        browserRoles,
        stateIds,
        viewports,
      },
      evidenceRefs: [
        {
          revisionId: input.revisionId,
          captureSetId: input.captureSetId,
          observationIds,
        },
      ],
      rationale,
    },
  };
}

export function buildScopedExceptionPayload(input: {
  revisionId: string;
  captureSetId: string;
  latestPolicy: M4PolicyVersion | null;
  selectedSlot: ApiObservation | null;
  rationaleRaw: string;
}): BuildPayloadResult<ApproveScopedExceptionPayload, 'slot' | 'rationale'> {
  if (
    !input.latestPolicy ||
    input.latestPolicy.status !== 'approved' ||
    !input.latestPolicy.rule
  ) {
    return {
      ok: false,
      field: 'slot',
      error: 'An approved policy rule is required before approving a scoped exception.',
    };
  }

  const slot = input.selectedSlot;
  if (!slot || !isEligibleCohortObservation(slot)) {
    return {
      ok: false,
      field: 'slot',
      error: 'Select a verified, eligible cohort slot whose color differs from the approved target.',
    };
  }
  const measuredColor = slot.color!.normalized!;
  if (measuredColor === input.latestPolicy.rule.targetColor) {
    return {
      ok: false,
      field: 'slot',
      error: 'An exception requires a measured color that differs from the approved target.',
    };
  }

  const rationale = input.rationaleRaw.trim();
  if (rationale.length < 3 || rationale.length > 2000) {
    return {
      ok: false,
      field: 'rationale',
      error: 'Enter a rationale between 3 and 2,000 characters.',
    };
  }

  return {
    ok: true,
    payload: {
      action: 'approve_scoped_exception',
      expectedPriorVersion: input.latestPolicy.policyVersion,
      ruleId: input.latestPolicy.rule.ruleId,
      allowedColor: measuredColor,
      applicableRevisionIds: [input.revisionId],
      scope: {
        pageId: slot.pageId,
        elementKey: slot.element!.key,
        browserRole: slot.classification!.browserRole,
        stateId: slot.stateId,
        viewport: {
          width: slot.viewport.width,
          height: slot.viewport.height,
          deviceScaleFactor: slot.viewport.deviceScaleFactor,
        },
      },
      evidenceRefs: [
        {
          revisionId: input.revisionId,
          captureSetId: input.captureSetId,
          observationIds: [slot.observationId],
        },
      ],
      rationale,
    },
  };
}

export function formatPolicyActionLabel(action: M4PolicyVersion['action']): string {
  switch (action) {
    case 'standardize':
      return 'Standardized';
    case 'approve_scoped_exception':
      return 'Scoped Exception';
    case 'keep_pending_review':
      return 'Pending Review';
  }
}

export function formatApprovedOutcome(outcome: ApprovedPolicyOutcome | null): string {
  switch (outcome) {
    case 'conforms':
      return 'Conforms';
    case 'approved_exception':
      return 'Approved Exception';
    case 'policy_violation':
      return 'Policy Violation';
    default:
      return 'Not Evaluated';
  }
}

export function formatInapplicabilityReason(reason: M4InapplicabilityReason): string {
  switch (reason) {
    case 'revision_not_applicable':
      return 'This policy version does not cover the pinned revision.';
    case 'scope_not_applicable':
      return 'This policy version does not cover this viewport scope.';
    case 'policy_not_approved':
      return 'This policy version is pending review and not approved.';
    default:
      return 'This policy version is not applicable to this comparison.';
  }
}

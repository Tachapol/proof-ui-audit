import {
  isArtifactBoundToObservation,
  isObservationBoundToScope,
  isSafeArtifactHref,
} from './api';
import {
  deriveCandidateTokenSummary,
  formatApprovedOutcome,
  formatInapplicabilityReason,
  formatPolicyActionLabel,
} from './policy';
import { extractObservedTokens, viewportKeyOf } from './state';
import type {
  ApiCaptureSetResponse,
  ApiObservation,
  ApprovedPolicyOutcome,
  CaptureSetLifecycleStatus,
  IntegrityFailure,
  M4InapplicabilityReason,
  M4IntentEvaluationResponse,
  M4PolicyVersion,
  ObservedColorToken,
} from './types';
import {
  escapeHtml,
  safeCodeFence,
  safeInlineCode,
  sanitizeMarkdownProse,
} from '@/lib/report/markdown-export';

export const INTENT_EVALUATION_REPORT_VERSION = 'proofui.intent-evaluation-report/1.0.0' as const;

export type IntentReportErrorCode =
  | 'scope_mismatch'
  | 'policy_not_found'
  | 'unpublished_capture';

export class IntentReportError extends Error {
  constructor(
    readonly code: IntentReportErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'IntentReportError';
  }
}

export interface BuildIntentEvaluationReportInput {
  project: { projectId: string; projectName: string };
  revisionId: string;
  captureSet: ApiCaptureSetResponse;
  evaluation: M4IntentEvaluationResponse;
  selectedPolicyVersion: number | null;
  policyVersions: M4PolicyVersion[];
  generatedAt?: string;
}

export interface IntentReportObservedCaptureCoverage {
  planned: number;
  attempted: number;
  verified: number;
  ambiguous: number;
  unavailable: number;
  integrityFailures: number;
  cohortSlots: number;
  excludedNonCohortSlots: number;
}

export interface IntentReportPolicyEvaluationCoverage {
  mode: 'observations_only' | 'policy_evaluated';
  policyVersion: number | null;
  applicableViewports: number;
  inapplicableViewports: number;
  evaluatedSlots: number;
  conforms: number;
  approvedExceptions: number;
  policyViolations: number;
  notEvaluated: number;
  notApplicable: number;
}

export interface IntentReportPageSlotRow {
  observationId: string;
  captureId: string;
  pageId: string;
  route: string;
  viewportKey: string;
  evaluationStatus: ApiObservation['evaluationStatus'];
  ctaRole: ApiObservation['ctaRole'];
  browserRole: string | null;
  workflowAction: string | null;
  accessibleName: string | null;
  selector: string | null;
  normalizedColor: string | null;
  computedColor: string | null;
  reasonCode: string | null;
  reasonDetail: string | null;
  inApprovedCohort: boolean;
  policyOutcome: ApprovedPolicyOutcome | 'not_applicable' | null;
  exceptionId: string | null;
}

export interface IntentReportPageSummary {
  pageId: string;
  route: string;
  verifiedSlots: number;
  ambiguousSlots: number;
  unavailableSlots: number;
  slots: IntentReportPageSlotRow[];
}

export interface IntentReportViewportComparison {
  viewportKey: string;
  viewport: { width: number; height: number; deviceScaleFactor: number };
  cohort: 'checkout_progression';
  missingSlots: string[];
  incompatibleReasons: Array<{ code: string; detail: string }>;
  observed: {
    outcome: 'not_evaluated' | 'equal' | 'difference_needs_review';
    matchingColor: string | null;
    slots: Array<{
      observationId: string;
      route: string;
      browserRole: string | null;
      workflowAction: string | null;
      evaluationStatus: ApiObservation['evaluationStatus'];
      normalizedColor: string | null;
      computedColor: string | null;
    }>;
  };
  inferred: {
    method: string;
    version: number;
    advisoryOnly: true;
    hasPolicyForce: false;
    summary: string;
    observationIds: string[];
  } | null;
  approved: {
    policyVersion: number;
    ruleId: string | null;
    targetColor: string | null;
    applicable: boolean;
    inapplicabilityReason: M4InapplicabilityReason;
    outcome: ApprovedPolicyOutcome | null;
    slotOutcomes: Array<{
      observationId: string;
      pageId: string;
      route: string;
      elementKey: string | null;
      browserRole: string | null;
      workflowAction: string | null;
      normalizedColor: string | null;
      outcome: string;
      exceptionId: string | null;
      reasonCode: string | null;
    }>;
  } | null;
  effectiveOutcome: string;
}

export interface IntentReportPolicyViolation {
  observationId: string;
  pageId: string;
  route: string;
  viewportKey: string;
  elementKey: string | null;
  browserRole: string | null;
  workflowAction: string | null;
  policyVersion: number;
  ruleId: string | null;
  targetColor: string | null;
  observedColor: string | null;
}

export interface IntentReportScopedException {
  exceptionId: string;
  ruleId: string;
  introducedInPolicyVersion: number | null;
  activePolicyVersion: number;
  observationId: string;
  pageId: string;
  route: string;
  viewportKey: string;
  elementKey: string | null;
  browserRole: string | null;
  workflowAction: string | null;
  targetColor: string | null;
  allowedColor: string | null;
  observedColor: string | null;
  rationale: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
}

export interface IntentReportScreenshotRef {
  observationId: string;
  captureId: string;
  artifactId: string;
  route: string;
  viewportKey: string;
  href: string;
  sha256: string;
  byteLength: number;
  width: number;
  height: number;
  evaluationStatus: ApiObservation['evaluationStatus'];
}

export interface IntentEvaluationReport {
  contractVersion: typeof INTENT_EVALUATION_REPORT_VERSION;
  generatedAt: string;
  reportMode: 'observations_only' | 'policy_evaluated';
  invariants: {
    isWcagResult: false;
    constraintsOptimization: false;
    automaticWebpageChanges: false;
    readOnly: true;
  };
  pin: {
    projectId: string;
    projectName: string;
    revisionId: string;
    captureSetId: string;
    captureSetStatus: CaptureSetLifecycleStatus;
    policyVersion: number | null;
  };
  captureSet: {
    captureSetId: string;
    status: CaptureSetLifecycleStatus;
    stateId: string;
    renderMode: ApiCaptureSetResponse['renderMode'];
    bundleSha256: string | null;
    producerVersions: string[];
    workflowMappingVersion: string;
    timings: ApiCaptureSetResponse['timings'];
    createdAt: string | null;
    completedAt: string | null;
  };
  coverage: {
    observedCapture: IntentReportObservedCaptureCoverage;
    policyEvaluation: IntentReportPolicyEvaluationCoverage;
  };
  observedTokens: Array<{
    key: string;
    normalized: string | null;
    computed: string;
    verified: boolean;
    slotCount: number;
    locations: ObservedColorToken['occurrences'];
  }>;
  perPageSummary: IntentReportPageSummary[];
  perViewportComparison: IntentReportViewportComparison[];
  candidateDesignIntent: {
    summary: {
      kind: 'matching' | 'divergent' | 'incomplete';
      suggestedColor: string | null;
      observedColors: string[];
      viewportKeys: string[];
      advisoryOnly: true;
      hasPolicyForce: false;
    };
    perViewport: Array<{
      viewportKey: string;
      advisoryOnly: true;
      hasPolicyForce: false;
      summary: string | null;
      method: string | null;
      observationIds: string[];
    }>;
  };
  approvedPolicy: {
    policyVersion: number;
    priorPolicyVersion: number;
    decisionId: string;
    action: M4PolicyVersion['action'];
    status: M4PolicyVersion['status'];
    constraintsOptimization: false;
    applicableRevisionIds: string[];
    rule: M4PolicyVersion['rule'];
    exceptions: M4PolicyVersion['exceptions'];
    rationale: string;
    decidedBy: string;
    decidedAt: string;
    authMode: M4PolicyVersion['authMode'];
    evidenceRefs: M4PolicyVersion['evidenceRefs'];
  } | null;
  policyFindings: {
    violations: IntentReportPolicyViolation[];
    scopedExceptions: IntentReportScopedException[];
    inapplicableViewports: Array<{
      viewportKey: string;
      reason: M4InapplicabilityReason;
      detail: string;
    }>;
    notEvaluatedSlots: Array<{
      viewportKey: string;
      route: string;
      observationId: string | null;
      reasonCode: string;
      reasonDetail: string;
    }>;
  };
  excludedNonCohortControls: M4IntentEvaluationResponse['excludedSlots'];
  screenshotReferences: IntentReportScreenshotRef[];
  integrityFailures: IntegrityFailure[];
  provenance: {
    capture: {
      contractVersion: string;
      workflowMappingVersion: string;
      producerVersions: string[];
      renderMode: string;
      stateId: string;
      bundleSha256: string | null;
      slots: Array<{
        observationId: string;
        captureId: string;
        route: string;
        viewportKey: string;
        sourceContentSha256: string;
        producerVersion: string;
        capturedAt: string;
        stateFingerprint: string | null;
      }>;
    };
    approval: {
      decisionId: string;
      policyVersion: number;
      action: M4PolicyVersion['action'];
      decidedBy: string;
      decidedAt: string;
      authMode: M4PolicyVersion['authMode'];
      rationale: string;
      evidenceRefs: M4PolicyVersion['evidenceRefs'];
    } | null;
    policyHistorySummary: {
      latestVersion: number;
      totalVersions: number;
      selectedVersion: number | null;
      versions: Array<{
        policyVersion: number;
        action: M4PolicyVersion['action'];
        status: M4PolicyVersion['status'];
        targetColor: string | null;
        exceptionCount: number;
        decidedBy: string;
        decidedAt: string;
        authMode: M4PolicyVersion['authMode'];
      }>;
    };
  };
  knownLimitations: string[];
  recommendedReviewActions: string[];
}

function assertPublishedCapture(captureSet: ApiCaptureSetResponse) {
  if (
    captureSet.status === 'queued' ||
    captureSet.status === 'running' ||
    captureSet.status === 'interrupted' ||
    captureSet.observations.length === 0
  ) {
    throw new IntentReportError(
      'unpublished_capture',
      `Capture set ${captureSet.captureSetId} is not published yet (status: ${captureSet.status}).`,
    );
  }
}

function assertScopePin(input: BuildIntentEvaluationReportInput): M4PolicyVersion | null {
  const { project, revisionId, captureSet, evaluation, selectedPolicyVersion, policyVersions } =
    input;

  if (!project.projectId || !revisionId) {
    throw new IntentReportError('scope_mismatch', 'Report requires explicit project and revision IDs.');
  }
  if (
    captureSet.projectId !== project.projectId ||
    captureSet.revisionId !== revisionId
  ) {
    throw new IntentReportError(
      'scope_mismatch',
      'Capture set ownership does not match the selected project and revision.',
    );
  }
  if (
    evaluation.projectId !== project.projectId ||
    evaluation.revisionId !== revisionId ||
    evaluation.captureSetId !== captureSet.captureSetId
  ) {
    throw new IntentReportError(
      'scope_mismatch',
      'Evaluation response does not match the selected project, revision, and capture set.',
    );
  }

  const expectedObsScope = {
    projectId: project.projectId,
    revisionId,
    captureSetId: captureSet.captureSetId,
  };
  for (const obs of captureSet.observations) {
    if (!isObservationBoundToScope(obs, expectedObsScope)) {
      throw new IntentReportError(
        'scope_mismatch',
        'A capture observation does not belong to the pinned capture set scope.',
      );
    }
  }
  for (const vp of evaluation.viewports) {
    for (const obs of vp.observed.slots) {
      if (!isObservationBoundToScope(obs, expectedObsScope)) {
        throw new IntentReportError(
          'scope_mismatch',
          'An evaluated slot observation does not belong to the pinned capture set scope.',
        );
      }
    }
  }

  if (selectedPolicyVersion === null) {
    if (
      evaluation.policyVersion !== null ||
      evaluation.policyStatus !== null ||
      evaluation.viewports.some((vp) => vp.approved !== null)
    ) {
      throw new IntentReportError(
        'scope_mismatch',
        'Observed-only report received policy evaluation data without an explicitly selected policy version.',
      );
    }
    return null;
  }

  if (evaluation.policyVersion !== selectedPolicyVersion) {
    throw new IntentReportError(
      'scope_mismatch',
      `Evaluation policy version (${String(evaluation.policyVersion)}) does not match requested version v${selectedPolicyVersion}.`,
    );
  }
  if (
    evaluation.viewports.some(
      (vp) => vp.approved !== null && vp.approved.policyVersion !== selectedPolicyVersion,
    )
  ) {
    throw new IntentReportError(
      'scope_mismatch',
      'A viewport evaluation referenced a different policy version than requested.',
    );
  }

  const matched = policyVersions.find((v) => v.policyVersion === selectedPolicyVersion) ?? null;
  if (!matched) {
    throw new IntentReportError(
      'policy_not_found',
      `Selected policy version v${selectedPolicyVersion} was not found in project policy history.`,
    );
  }
  if (matched.projectId !== project.projectId) {
    throw new IntentReportError(
      'scope_mismatch',
      `Policy version v${selectedPolicyVersion} belongs to a different project.`,
    );
  }
  return matched;
}

function safeFileSegment(value: string): string {
  return value.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48) || 'report';
}

export function buildIntentReportFilename(
  report: IntentEvaluationReport,
  ext: 'md' | 'json',
): string {
  const projectSeg = safeFileSegment(report.pin.projectId);
  const revSeg = safeFileSegment(report.pin.revisionId.slice(0, 14));
  const setSeg = safeFileSegment(report.pin.captureSetId.slice(0, 14));
  const policySeg =
    report.pin.policyVersion !== null ? `v${report.pin.policyVersion}` : 'observed-only';
  return `proofui-intent-report-${projectSeg}-${revSeg}-${setSeg}-${policySeg}.${ext}`;
}

export function buildIntentEvaluationReport(
  input: BuildIntentEvaluationReportInput,
): IntentEvaluationReport {
  assertPublishedCapture(input.captureSet);
  const selectedPolicy = assertScopePin(input);
  const reportMode: IntentEvaluationReport['reportMode'] =
    selectedPolicy !== null ? 'policy_evaluated' : 'observations_only';
  const generatedAt = input.generatedAt ?? new Date().toISOString();

  // Exclude non-cohort controls counted cleanly from evaluation response.
  const excludedIds = new Set(input.evaluation.excludedSlots.map((e) => e.observationId));

  // Observed capture coverage — ambiguous and unavailable are never counted as verified.
  const verified = input.captureSet.observations.filter(
    (obs) => obs.evaluationStatus === 'verified',
  ).length;
  const ambiguous = input.captureSet.observations.filter(
    (obs) => obs.evaluationStatus === 'needs_review',
  ).length;
  const unavailable = input.captureSet.observations.filter(
    (obs) => obs.evaluationStatus === 'not_evaluated',
  ).length;
  const cohortSlots = input.captureSet.observations.filter(
    (obs) => !excludedIds.has(obs.observationId),
  ).length;

  const observedCapture: IntentReportObservedCaptureCoverage = {
    planned: input.captureSet.summary.planned,
    attempted: input.captureSet.summary.attempted,
    verified,
    ambiguous,
    unavailable,
    integrityFailures: input.captureSet.integrityFailures.length,
    cohortSlots,
    excludedNonCohortSlots: input.evaluation.excludedSlots.length,
  };

  // Policy evaluation coverage — kept strictly separate from observed capture coverage.
  const slotOutcomeLookup = new Map<
    string,
    { outcome: ApprovedPolicyOutcome | 'not_applicable'; exceptionId: string | null }
  >();
  const violations: IntentReportPolicyViolation[] = [];
  const scopedExceptions: IntentReportScopedException[] = [];
  const inapplicableViewports: IntentEvaluationReport['policyFindings']['inapplicableViewports'] =
    [];
  const notEvaluatedSlots: IntentEvaluationReport['policyFindings']['notEvaluatedSlots'] = [];

  const policyEvaluation: IntentReportPolicyEvaluationCoverage = {
    mode: reportMode,
    policyVersion: selectedPolicy ? selectedPolicy.policyVersion : null,
    applicableViewports: 0,
    inapplicableViewports: 0,
    evaluatedSlots: 0,
    conforms: 0,
    approvedExceptions: 0,
    policyViolations: 0,
    notEvaluated: 0,
    notApplicable: 0,
  };

  if (selectedPolicy !== null) {
    const exceptionById = new Map(selectedPolicy.exceptions.map((e) => [e.exceptionId, e]));
    for (const vp of input.evaluation.viewports) {
      const approved = vp.approved;
      if (!approved) continue;
      if (!approved.applicable) {
        policyEvaluation.inapplicableViewports += 1;
        inapplicableViewports.push({
          viewportKey: vp.viewportKey,
          reason: approved.inapplicabilityReason,
          detail: formatInapplicabilityReason(approved.inapplicabilityReason),
        });
        continue;
      }
      policyEvaluation.applicableViewports += 1;
      for (const missingRoute of vp.missingSlots) {
        policyEvaluation.notEvaluated += 1;
        notEvaluatedSlots.push({
          viewportKey: vp.viewportKey,
          route: missingRoute,
          observationId: null,
          reasonCode: 'missing_slot',
          reasonDetail: `Expected cohort slot ${missingRoute} is missing at ${vp.viewportKey}.`,
        });
      }
      for (const slot of approved.slotOutcomes) {
        slotOutcomeLookup.set(slot.observationId, {
          outcome: slot.outcome,
          exceptionId: slot.exceptionId,
        });
        if (slot.outcome === 'not_evaluated') {
          policyEvaluation.notEvaluated += 1;
          notEvaluatedSlots.push({
            viewportKey: vp.viewportKey,
            route: slot.route,
            observationId: slot.observationId,
            reasonCode: slot.reason?.code ?? 'not_evaluated',
            reasonDetail:
              slot.reason?.detail ?? 'Observation could not be evaluated against the selected policy.',
          });
        } else if (slot.outcome === 'not_applicable') {
          policyEvaluation.notApplicable += 1;
        } else {
          policyEvaluation.evaluatedSlots += 1;
          if (slot.outcome === 'conforms') {
            policyEvaluation.conforms += 1;
          } else if (slot.outcome === 'approved_exception') {
            policyEvaluation.approvedExceptions += 1;
            const exc = slot.exceptionId ? exceptionById.get(slot.exceptionId) ?? null : null;
            scopedExceptions.push({
              exceptionId: slot.exceptionId ?? 'unknown',
              ruleId: approved.ruleId ?? exc?.ruleId ?? 'unknown',
              introducedInPolicyVersion: exc?.policyVersion ?? null,
              activePolicyVersion: selectedPolicy.policyVersion,
              observationId: slot.observationId,
              pageId: slot.pageId,
              route: slot.route,
              viewportKey: vp.viewportKey,
              elementKey: slot.elementKey,
              browserRole: slot.browserRole,
              workflowAction: slot.workflowAction,
              targetColor: approved.targetColor,
              allowedColor: exc?.allowedColor ?? slot.normalizedColor,
              observedColor: slot.normalizedColor,
              rationale: exc?.rationale ?? null,
              approvedBy: exc?.approvedBy ?? null,
              approvedAt: exc?.approvedAt ?? null,
            });
          } else if (slot.outcome === 'policy_violation') {
            policyEvaluation.policyViolations += 1;
            violations.push({
              observationId: slot.observationId,
              pageId: slot.pageId,
              route: slot.route,
              viewportKey: vp.viewportKey,
              elementKey: slot.elementKey,
              browserRole: slot.browserRole,
              workflowAction: slot.workflowAction,
              policyVersion: selectedPolicy.policyVersion,
              ruleId: approved.ruleId,
              targetColor: approved.targetColor,
              observedColor: slot.normalizedColor,
            });
          }
        }
      }
    }
  }

  // Observed CTA color tokens (reusing existing extractor).
  const observedTokens = extractObservedTokens(input.captureSet.observations).map((tok) => ({
    key: tok.key,
    normalized: tok.normalized,
    computed: tok.computed,
    verified: tok.verified,
    slotCount: tok.occurrences.length,
    locations: [...tok.occurrences].sort((a, b) =>
      `${a.route}:${a.viewportKey}:${a.observationId}`.localeCompare(
        `${b.route}:${b.viewportKey}:${b.observationId}`,
      ),
    ),
  }));

  // Per-page summary across viewports.
  const pagesMap = new Map<string, IntentReportPageSummary>();
  for (const obs of input.captureSet.observations) {
    const vpKey = viewportKeyOf(obs.viewport);
    const key = `${obs.pageId}:${obs.route}`;
    const pageSummary = pagesMap.get(key) ?? {
      pageId: obs.pageId,
      route: obs.route,
      verifiedSlots: 0,
      ambiguousSlots: 0,
      unavailableSlots: 0,
      slots: [],
    };
    if (obs.evaluationStatus === 'verified') pageSummary.verifiedSlots += 1;
    else if (obs.evaluationStatus === 'needs_review') pageSummary.ambiguousSlots += 1;
    else pageSummary.unavailableSlots += 1;

    const polOutcome = selectedPolicy !== null ? slotOutcomeLookup.get(obs.observationId) ?? null : null;
    pageSummary.slots.push({
      observationId: obs.observationId,
      captureId: obs.captureId,
      pageId: obs.pageId,
      route: obs.route,
      viewportKey: vpKey,
      evaluationStatus: obs.evaluationStatus,
      ctaRole: obs.ctaRole,
      browserRole: obs.classification?.browserRole ?? null,
      workflowAction: obs.classification?.workflowAction ?? obs.classification?.nativeAction ?? null,
      accessibleName: obs.element?.accessibleName ?? null,
      selector: obs.element?.selector ?? null,
      normalizedColor: obs.color?.normalized ?? null,
      computedColor: obs.color?.computed ?? null,
      reasonCode: obs.reason?.code ?? null,
      reasonDetail: obs.reason?.detail ?? null,
      inApprovedCohort: !excludedIds.has(obs.observationId),
      policyOutcome: polOutcome?.outcome ?? null,
      exceptionId: polOutcome?.exceptionId ?? null,
    });
    pagesMap.set(key, pageSummary);
  }
  const perPageSummary = [...pagesMap.values()]
    .map((page) => ({
      ...page,
      slots: [...page.slots].sort((a, b) => a.viewportKey.localeCompare(b.viewportKey)),
    }))
    .sort((a, b) => a.route.localeCompare(b.route));

  // Per-viewport comparison.
  const perViewportComparison: IntentReportViewportComparison[] = input.evaluation.viewports.map(
    (vp) => ({
      viewportKey: vp.viewportKey,
      viewport: {
        width: vp.viewport.width,
        height: vp.viewport.height,
        deviceScaleFactor: vp.viewport.deviceScaleFactor,
      },
      cohort: vp.cohort,
      missingSlots: [...vp.missingSlots],
      incompatibleReasons: vp.incompatibleReasons.map((r) => ({ code: r.code, detail: r.detail })),
      observed: {
        outcome: vp.observed.outcome,
        matchingColor: vp.observed.matchingColor,
        slots: vp.observed.slots.map((slot) => ({
          observationId: slot.observationId,
          route: slot.route,
          browserRole: slot.classification?.browserRole ?? null,
          workflowAction:
            slot.classification?.workflowAction ?? slot.classification?.nativeAction ?? null,
          evaluationStatus: slot.evaluationStatus,
          normalizedColor: slot.color?.normalized ?? null,
          computedColor: slot.color?.computed ?? null,
        })),
      },
      inferred: vp.inferred
        ? {
            method: vp.inferred.method,
            version: vp.inferred.version,
            advisoryOnly: true,
            hasPolicyForce: false,
            summary: vp.inferred.summary,
            observationIds: [...vp.inferred.observationIds],
          }
        : null,
      approved: vp.approved
        ? {
            policyVersion: vp.approved.policyVersion,
            ruleId: vp.approved.ruleId,
            targetColor: vp.approved.targetColor,
            applicable: vp.approved.applicable,
            inapplicabilityReason: vp.approved.inapplicabilityReason,
            outcome: vp.approved.outcome,
            slotOutcomes: vp.approved.slotOutcomes.map((so) => ({
              observationId: so.observationId,
              pageId: so.pageId,
              route: so.route,
              elementKey: so.elementKey,
              browserRole: so.browserRole,
              workflowAction: so.workflowAction,
              normalizedColor: so.normalizedColor,
              outcome: so.outcome,
              exceptionId: so.exceptionId,
              reasonCode: so.reason?.code ?? null,
            })),
          }
        : null,
      effectiveOutcome: selectedPolicy !== null ? vp.effectiveOutcome : vp.observed.outcome,
    }),
  );

  // Candidate design intent (advisory only).
  const candidate = deriveCandidateTokenSummary(input.captureSet, input.evaluation);
  const candidateDesignIntent: IntentEvaluationReport['candidateDesignIntent'] = {
    summary: {
      ...candidate,
      advisoryOnly: true,
      hasPolicyForce: false,
    },
    perViewport: input.evaluation.viewports.map((vp) => ({
      viewportKey: vp.viewportKey,
      advisoryOnly: true,
      hasPolicyForce: false,
      summary: vp.inferred?.summary ?? null,
      method: vp.inferred ? `${vp.inferred.method} v${vp.inferred.version}` : null,
      observationIds: vp.inferred ? [...vp.inferred.observationIds] : [],
    })),
  };

  // Safe scoped screenshot references (never absolute paths or base64).
  const screenshotReferences: IntentReportScreenshotRef[] = [];
  for (const obs of input.captureSet.observations) {
    if (!obs.artifact) continue;
    if (!isArtifactBoundToObservation(obs)) continue;
    if (
      !isSafeArtifactHref(obs.artifact.href, {
        projectId: obs.projectId,
        revisionId: obs.revisionId,
        captureSetId: obs.captureSetId,
        captureId: obs.captureId,
        artifactId: obs.artifact.id,
      })
    ) {
      continue;
    }
    screenshotReferences.push({
      observationId: obs.observationId,
      captureId: obs.captureId,
      artifactId: obs.artifact.id,
      route: obs.route,
      viewportKey: viewportKeyOf(obs.viewport),
      href: obs.artifact.href,
      sha256: obs.artifact.sha256,
      byteLength: obs.artifact.byteLength,
      width: obs.artifact.width,
      height: obs.artifact.height,
      evaluationStatus: obs.evaluationStatus,
    });
  }
  screenshotReferences.sort((a, b) =>
    `${a.route}:${a.viewportKey}:${a.observationId}`.localeCompare(
      `${b.route}:${b.viewportKey}:${b.observationId}`,
    ),
  );

  // Known limitations & recommended review actions.
  const knownLimitations: string[] = [
    'Primary CTA capture covers supported, stable, opaque resting-state background-color fills only; it does not evaluate contrast, WCAG conformance, or interactive states.',
    'Report generation is read-only and never modifies source HTML, CSS, capture receipts, PNGs, or policy storage.',
    'Ambiguous (needs_review) and unavailable (not_evaluated) evidence are never counted as verified or conforming/passed.',
  ];
  if (reportMode === 'observations_only') {
    knownLimitations.push(
      'No policy version was explicitly selected; this is an observations-only report with zero policy-violation claims.',
    );
  }
  if (observedCapture.excludedNonCohortSlots > 0) {
    knownLimitations.push(
      `${observedCapture.excludedNonCohortSlots} captured slot(s) fall outside the approved checkout_progression cohort and are excluded from cross-page policy comparisons.`,
    );
  }
  if (observedCapture.ambiguous > 0) {
    knownLimitations.push(
      `${observedCapture.ambiguous} slot(s) were reported ambiguous (needs_review) and require manual review rather than automated classification.`,
    );
  }
  if (observedCapture.unavailable > 0) {
    knownLimitations.push(
      `${observedCapture.unavailable} slot(s) were unavailable (not_evaluated) and could not support verified color comparisons.`,
    );
  }
  if (observedCapture.integrityFailures > 0) {
    knownLimitations.push(
      `${observedCapture.integrityFailures} artifact integrity failure(s) occurred; affected slots were suppressed without mutating immutable receipts.`,
    );
  }

  const recommendedReviewActions: string[] = [];
  if (observedCapture.integrityFailures > 0) {
    recommendedReviewActions.push(
      `Investigate ${observedCapture.integrityFailures} artifact integrity failure(s) and re-capture or restore immutable PNGs before approving policy decisions.`,
    );
  }
  if (observedCapture.ambiguous > 0) {
    recommendedReviewActions.push(
      `Manually review ${observedCapture.ambiguous} ambiguous (needs_review) slot(s); ambiguous controls are excluded from verified coverage.`,
    );
  }
  if (observedCapture.unavailable > 0) {
    recommendedReviewActions.push(
      `Inspect ${observedCapture.unavailable} unavailable (not_evaluated) slot(s) and verify capture prerequisites before treating coverage as complete.`,
    );
  }
  if (reportMode === 'observations_only') {
    const diffs = perViewportComparison.filter(
      (vp) => vp.observed.outcome === 'difference_needs_review',
    );
    if (diffs.length > 0) {
      recommendedReviewActions.push(
        `Review observed CTA color differences at ${diffs.map((d) => d.viewportKey.replace('@1', '')).join(', ')} (advisory only — select or approve a policy version to evaluate compliance).`,
      );
    } else if (observedCapture.integrityFailures === 0 && observedCapture.unavailable === 0) {
      recommendedReviewActions.push(
        'Observed cohort fills match. If you want formal compliance tracking, explicitly select an existing policy version or approve a policy decision in the dashboard.',
      );
    }
  } else {
    if (violations.length > 0) {
      const summary = violations
        .map((v) => `${v.route} (${v.viewportKey.replace('@1', '')}: ${v.observedColor ?? 'unverified'})`)
        .join(', ');
      recommendedReviewActions.push(
        `Resolve ${violations.length} policy v${selectedPolicy!.policyVersion} violation(s) against target ${selectedPolicy!.rule?.targetColor ?? 'unknown'}: ${summary}. Either align the CTA background-color or approve a scoped exception if intentional.`,
      );
    }
    if (scopedExceptions.length > 0) {
      recommendedReviewActions.push(
        `Keep ${scopedExceptions.length} documented scoped exception(s) under periodic design review to confirm their rationales remain valid.`,
      );
    }
    if (inapplicableViewports.length > 0) {
      recommendedReviewActions.push(
        `Policy v${selectedPolicy!.policyVersion} did not apply to ${inapplicableViewports.map((v) => v.viewportKey.replace('@1', '')).join(', ')}. Review policy scope if coverage is expected there.`,
      );
    }
    if (
      violations.length === 0 &&
      policyEvaluation.notEvaluated === 0 &&
      policyEvaluation.applicableViewports > 0
    ) {
      recommendedReviewActions.push(
        `All evaluated cohort slots conform to policy v${selectedPolicy!.policyVersion} (with ${scopedExceptions.length} documented scoped exception(s)). No remediation required for this pinned scope.`,
      );
    }
  }

  const latestVersion =
    input.policyVersions.length > 0
      ? Math.max(...input.policyVersions.map((v) => v.policyVersion))
      : 0;

  return {
    contractVersion: INTENT_EVALUATION_REPORT_VERSION,
    generatedAt,
    reportMode,
    invariants: {
      isWcagResult: false,
      constraintsOptimization: false,
      automaticWebpageChanges: false,
      readOnly: true,
    },
    pin: {
      projectId: input.project.projectId,
      projectName: input.project.projectName,
      revisionId: input.revisionId,
      captureSetId: input.captureSet.captureSetId,
      captureSetStatus: input.captureSet.status,
      policyVersion: selectedPolicy ? selectedPolicy.policyVersion : null,
    },
    captureSet: {
      captureSetId: input.captureSet.captureSetId,
      status: input.captureSet.status,
      stateId: input.captureSet.stateId,
      renderMode: input.captureSet.renderMode,
      bundleSha256: input.captureSet.bundleSha256,
      producerVersions: [...input.captureSet.producerVersions].sort(),
      workflowMappingVersion: input.captureSet.workflowMappingVersion,
      timings: input.captureSet.timings,
      createdAt: input.captureSet.createdAt,
      completedAt: input.captureSet.completedAt,
    },
    coverage: {
      observedCapture,
      policyEvaluation,
    },
    observedTokens,
    perPageSummary,
    perViewportComparison,
    candidateDesignIntent,
    approvedPolicy: selectedPolicy
      ? {
          policyVersion: selectedPolicy.policyVersion,
          priorPolicyVersion: selectedPolicy.priorPolicyVersion,
          decisionId: selectedPolicy.decisionId,
          action: selectedPolicy.action,
          status: selectedPolicy.status,
          constraintsOptimization: false,
          applicableRevisionIds: [...selectedPolicy.applicableRevisionIds],
          rule: selectedPolicy.rule,
          exceptions: [...selectedPolicy.exceptions],
          rationale: selectedPolicy.rationale,
          decidedBy: selectedPolicy.decidedBy,
          decidedAt: selectedPolicy.decidedAt,
          authMode: selectedPolicy.authMode,
          evidenceRefs: selectedPolicy.evidenceRefs.map((r) => ({
            revisionId: r.revisionId,
            captureSetId: r.captureSetId,
            observationIds: [...r.observationIds],
          })),
        }
      : null,
    policyFindings: {
      violations,
      scopedExceptions,
      inapplicableViewports,
      notEvaluatedSlots,
    },
    excludedNonCohortControls: input.evaluation.excludedSlots,
    screenshotReferences,
    integrityFailures: [...input.captureSet.integrityFailures],
    provenance: {
      capture: {
        contractVersion: input.captureSet.contractVersion,
        workflowMappingVersion: input.captureSet.workflowMappingVersion,
        producerVersions: [...input.captureSet.producerVersions].sort(),
        renderMode: input.captureSet.renderMode,
        stateId: input.captureSet.stateId,
        bundleSha256: input.captureSet.bundleSha256,
        slots: [...input.captureSet.observations]
          .sort((a, b) =>
            `${a.route}:${viewportKeyOf(a.viewport)}:${a.observationId}`.localeCompare(
              `${b.route}:${viewportKeyOf(b.viewport)}:${b.observationId}`,
            ),
          )
          .map((obs) => ({
            observationId: obs.observationId,
            captureId: obs.captureId,
            route: obs.route,
            viewportKey: viewportKeyOf(obs.viewport),
            sourceContentSha256: obs.sourceContentSha256,
            producerVersion: obs.provenance.producerVersion,
            capturedAt: obs.capturedAt,
            stateFingerprint: obs.stateFingerprint,
          })),
      },
      approval: selectedPolicy
        ? {
            decisionId: selectedPolicy.decisionId,
            policyVersion: selectedPolicy.policyVersion,
            action: selectedPolicy.action,
            decidedBy: selectedPolicy.decidedBy,
            decidedAt: selectedPolicy.decidedAt,
            authMode: selectedPolicy.authMode,
            rationale: selectedPolicy.rationale,
            evidenceRefs: selectedPolicy.evidenceRefs.map((r) => ({
              revisionId: r.revisionId,
              captureSetId: r.captureSetId,
              observationIds: [...r.observationIds],
            })),
          }
        : null,
      policyHistorySummary: {
        latestVersion,
        totalVersions: input.policyVersions.length,
        selectedVersion: selectedPolicy ? selectedPolicy.policyVersion : null,
        versions: [...input.policyVersions]
          .sort((a, b) => a.policyVersion - b.policyVersion)
          .map((v) => ({
            policyVersion: v.policyVersion,
            action: v.action,
            status: v.status,
            targetColor: v.rule?.targetColor ?? null,
            exceptionCount: v.exceptions.length,
            decidedBy: v.decidedBy,
            decidedAt: v.decidedAt,
            authMode: v.authMode,
          })),
      },
    },
    knownLimitations,
    recommendedReviewActions,
  };
}

export function serializeIntentEvaluationReportJson(report: IntentEvaluationReport): string {
  return `${JSON.stringify(report, null, 2)}\n`;
}

function mdCell(value: string): string {
  return escapeHtml(sanitizeMarkdownProse(value)).replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

export function serializeIntentEvaluationReportMarkdown(report: IntentEvaluationReport): string {
  const lines: string[] = [];

  lines.push('# ProofUI Designer Evaluation Report');
  lines.push('');
  lines.push(`- **Contract Version**: ${safeInlineCode(report.contractVersion)}`);
  lines.push(`- **Report Mode**: ${safeInlineCode(report.reportMode)}`);
  lines.push(`- **Generated At**: ${safeInlineCode(report.generatedAt)}`);
  lines.push(`- **Project**: ${mdCell(report.pin.projectName)} (${safeInlineCode(report.pin.projectId)})`);
  lines.push(`- **Pinned Revision**: ${safeInlineCode(report.pin.revisionId)}`);
  lines.push(`- **Selected Capture Set**: ${safeInlineCode(report.pin.captureSetId)} (${safeInlineCode(report.pin.captureSetStatus)})`);
  lines.push(
    `- **Selected Policy Version**: ${
      report.pin.policyVersion !== null
        ? safeInlineCode(`v${report.pin.policyVersion}`)
        : 'None (observations-only — no policy-violation claims)'
    }`,
  );
  lines.push('');

  lines.push('> [!IMPORTANT]');
  lines.push(
    '> **Read-only · No automatic webpage changes · `isWcagResult: false` · `constraintsOptimization: false`.**',
  );
  lines.push('');

  // Coverage separation
  lines.push('## 1. Coverage Summary (Separated)');
  lines.push('');
  const oc = report.coverage.observedCapture;
  lines.push('### 1.1 Observed Capture Coverage');
  lines.push('');
  lines.push('| Planned | Attempted | Verified | Ambiguous (`needs_review`) | Unavailable (`not_evaluated`) | Integrity Failures | Cohort Slots | Excluded Non-Cohort |');
  lines.push('| ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
  lines.push(
    `| ${oc.planned} | ${oc.attempted} | ${oc.verified} | ${oc.ambiguous} | ${oc.unavailable} | ${oc.integrityFailures} | ${oc.cohortSlots} | ${oc.excludedNonCohortSlots} |`,
  );
  lines.push('');

  const pe = report.coverage.policyEvaluation;
  lines.push('### 1.2 Policy Evaluation Coverage');
  lines.push('');
  if (pe.mode === 'observations_only') {
    lines.push('Observations-only mode: no policy version was explicitly selected. No policy evaluations or violations were produced.');
  } else {
    lines.push('| Policy Version | Applicable Viewports | Inapplicable Viewports | Evaluated Slots | Conforms | Approved Exceptions | Policy Violations | Not Evaluated | Not Applicable |');
    lines.push('| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |');
    lines.push(
      `| v${pe.policyVersion} | ${pe.applicableViewports} | ${pe.inapplicableViewports} | ${pe.evaluatedSlots} | ${pe.conforms} | ${pe.approvedExceptions} | ${pe.policyViolations} | ${pe.notEvaluated} | ${pe.notApplicable} |`,
    );
  }
  lines.push('');

  // Observed CTA color tokens
  lines.push('## 2. Observed CTA Color Tokens');
  lines.push('');
  if (report.observedTokens.length === 0) {
    lines.push('No observed color tokens recorded in this capture set.');
  } else {
    lines.push('| Normalized | Computed CSS | Evidence | Slots | Locations |');
    lines.push('| :--- | :--- | :--- | ---: | :--- |');
    for (const tok of report.observedTokens) {
      const locs = tok.locations.map((l) => `${l.route} (${l.viewportKey.replace('@1', '')})`).join(', ');
      lines.push(
        `| ${tok.normalized ? safeInlineCode(tok.normalized) : 'Diagnostic only'} | ${safeInlineCode(tok.computed)} | ${tok.verified ? 'Verified' : 'Unverified'} | ${tok.slotCount} | ${mdCell(locs)} |`,
      );
    }
  }
  lines.push('');

  // Per-page summary
  lines.push('## 3. Per-Page Evidence Summary');
  lines.push('');
  lines.push('| Route | Viewport | Status | Role & Action | Color | Policy Outcome | Reason / Notes |');
  lines.push('| :--- | :--- | :--- | :--- | :--- | :--- | :--- |');
  for (const page of report.perPageSummary) {
    for (const slot of page.slots) {
      lines.push(
        `| ${safeInlineCode(slot.route)} | ${safeInlineCode(slot.viewportKey)} | ${safeInlineCode(slot.evaluationStatus)} | ${slot.browserRole ? mdCell(`${slot.browserRole} · ${slot.workflowAction ?? 'unmapped'}`) : 'unresolved'} | ${slot.normalizedColor ? safeInlineCode(slot.normalizedColor) : 'Unavailable'} | ${slot.policyOutcome ? safeInlineCode(slot.policyOutcome) : '—'} | ${slot.reasonCode ? mdCell(`${slot.reasonCode}: ${slot.reasonDetail ?? ''}`) : slot.inApprovedCohort ? 'In cohort' : 'Excluded non-cohort'} |`,
      );
    }
  }
  lines.push('');

  // Per-viewport comparison
  lines.push('## 4. Per-Viewport Comparison');
  lines.push('');
  for (const vp of report.perViewportComparison) {
    lines.push(`### ${vp.viewport.width}×${vp.viewport.height} (DPR ${vp.viewport.deviceScaleFactor})`);
    lines.push('');
    lines.push(`- **Observed**: ${safeInlineCode(vp.observed.outcome)}${vp.observed.matchingColor ? ` (${safeInlineCode(vp.observed.matchingColor)})` : ''}`);
    if (vp.missingSlots.length > 0) {
      lines.push(`- **Missing Cohort Slots**: ${vp.missingSlots.map((s) => safeInlineCode(s)).join(', ')}`);
    }
    if (vp.incompatibleReasons.length > 0) {
      lines.push(`- **Incompatible Reasons**: ${vp.incompatibleReasons.map((r) => mdCell(`${r.code}: ${r.detail}`)).join('; ')}`);
    }
    lines.push(
      `- **Inferred Candidate Intent (Advisory Only)**: ${
        vp.inferred ? mdCell(vp.inferred.summary) : 'Unavailable (incomplete verified comparable evidence).'
      }`,
    );
    if (vp.approved) {
      lines.push(
        `- **Approved Policy (v${vp.approved.policyVersion})**: ${
          vp.approved.applicable
            ? `${mdCell(formatApprovedOutcome(vp.approved.outcome))}${vp.approved.targetColor ? ` (target ${safeInlineCode(vp.approved.targetColor)})` : ''}`
            : `Not applicable (${safeInlineCode(vp.approved.inapplicabilityReason ?? 'scope_not_applicable')})`
        }`,
      );
    } else {
      lines.push('- **Approved Policy**: None selected (observations-only)');
    }
    lines.push('');
  }

  // Candidate design intent
  lines.push('## 5. Candidate Design Intent (Advisory Only)');
  lines.push('');
  lines.push(
    `- **Classification**: ${safeInlineCode(report.candidateDesignIntent.summary.kind)} · **Suggested Color**: ${
      report.candidateDesignIntent.summary.suggestedColor
        ? safeInlineCode(report.candidateDesignIntent.summary.suggestedColor)
        : 'None'
    } · **Advisory Only**: \`true\` · **Has Policy Force**: \`false\``,
  );
  lines.push('');

  // Approved policy, violations, and scoped exceptions
  lines.push('## 6. Approved Policy, Violations & Scoped Exceptions');
  lines.push('');
  if (!report.approvedPolicy) {
    lines.push('No policy version was explicitly selected. Zero policy violations or scoped exceptions are claimed.');
    lines.push('');
  } else {
    const p = report.approvedPolicy;
    lines.push(`- **Selected Policy**: v${p.policyVersion} (${mdCell(formatPolicyActionLabel(p.action))}, status: ${safeInlineCode(p.status)})`);
    lines.push(`- **Target Color**: ${p.rule ? safeInlineCode(p.rule.targetColor) : 'None'}`);
    lines.push(`- **Approved By**: ${mdCell(p.decidedBy)} (${safeInlineCode(p.authMode)}) at ${safeInlineCode(p.decidedAt)}`);
    lines.push(`- **Rationale**: ${mdCell(p.rationale)}`);
    lines.push('');

    lines.push(`### 6.1 Policy Violations (${report.policyFindings.violations.length})`);
    lines.push('');
    if (report.policyFindings.violations.length === 0) {
      lines.push('None.');
    } else {
      lines.push('| Route | Viewport | Observed | Target | Policy Version | Rule ID |');
      lines.push('| :--- | :--- | :--- | :--- | :--- | :--- |');
      for (const v of report.policyFindings.violations) {
        lines.push(
          `| ${safeInlineCode(v.route)} | ${safeInlineCode(v.viewportKey)} | ${v.observedColor ? safeInlineCode(v.observedColor) : 'unverified'} | ${v.targetColor ? safeInlineCode(v.targetColor) : '—'} | v${v.policyVersion} | ${v.ruleId ? safeInlineCode(v.ruleId) : '—'} |`,
        );
      }
    }
    lines.push('');

    lines.push(`### 6.2 Scoped Exceptions (${report.policyFindings.scopedExceptions.length})`);
    lines.push('');
    if (report.policyFindings.scopedExceptions.length === 0) {
      lines.push('None.');
    } else {
      lines.push('| Exception ID | Route | Viewport | Allowed | Target | Introduced | Approved By | Rationale |');
      lines.push('| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |');
      for (const ex of report.policyFindings.scopedExceptions) {
        lines.push(
          `| ${safeInlineCode(ex.exceptionId)} | ${safeInlineCode(ex.route)} | ${safeInlineCode(ex.viewportKey)} | ${ex.allowedColor ? safeInlineCode(ex.allowedColor) : '—'} | ${ex.targetColor ? safeInlineCode(ex.targetColor) : '—'} | ${ex.introducedInPolicyVersion !== null ? `v${ex.introducedInPolicyVersion}` : '—'} | ${ex.approvedBy ? mdCell(ex.approvedBy) : '—'} | ${ex.rationale ? mdCell(ex.rationale) : '—'} |`,
        );
      }
    }
    lines.push('');
  }

  // Screenshot references
  lines.push('## 7. Supporting Screenshot References');
  lines.push('');
  if (report.screenshotReferences.length === 0) {
    lines.push('No verified screenshot handles are available.');
  } else {
    lines.push('| Route | Viewport | Status | Dimensions | SHA-256 (prefix) | Artifact Handle |');
    lines.push('| :--- | :--- | :--- | :--- | :--- | :--- |');
    for (const ref of report.screenshotReferences) {
      lines.push(
        `| ${safeInlineCode(ref.route)} | ${safeInlineCode(ref.viewportKey)} | ${safeInlineCode(ref.evaluationStatus)} | ${ref.width}×${ref.height} | ${safeInlineCode(ref.sha256.slice(0, 12))} | ${safeInlineCode(ref.href)} |`,
      );
    }
  }
  lines.push('');

  // Integrity failures
  if (report.integrityFailures.length > 0) {
    lines.push('> [!WARNING]');
    lines.push('> **Artifact Integrity Failures Detected**');
    for (const f of report.integrityFailures) {
      lines.push(
        `> - ${safeInlineCode(f.captureId)} / ${safeInlineCode(f.artifactId)}: ${safeInlineCode(f.code)} — ${mdCell(f.detail)}`,
      );
    }
    lines.push('');
  }

  // Provenance
  lines.push('## 8. Approval & Evidence Provenance');
  lines.push('');
  lines.push(
    safeCodeFence(
      JSON.stringify(
        {
          pin: report.pin,
          captureProvenance: {
            contractVersion: report.provenance.capture.contractVersion,
            workflowMappingVersion: report.provenance.capture.workflowMappingVersion,
            producerVersions: report.provenance.capture.producerVersions,
            renderMode: report.provenance.capture.renderMode,
            stateId: report.provenance.capture.stateId,
            bundleSha256: report.provenance.capture.bundleSha256,
          },
          approvalProvenance: report.provenance.approval,
          policyHistorySummary: {
            latestVersion: report.provenance.policyHistorySummary.latestVersion,
            totalVersions: report.provenance.policyHistorySummary.totalVersions,
            selectedVersion: report.provenance.policyHistorySummary.selectedVersion,
          },
        },
        null,
        2,
      ),
      'json',
    ),
  );
  lines.push('');

  // Known limitations
  lines.push('## 9. Known Limitations');
  lines.push('');
  for (const item of report.knownLimitations) {
    lines.push(`- ${mdCell(item)}`);
  }
  lines.push('');

  // Recommended review actions
  lines.push('## 10. Recommended Review Actions');
  lines.push('');
  for (const item of report.recommendedReviewActions) {
    lines.push(`- ${mdCell(item)}`);
  }
  lines.push('');

  return lines.join('\n');
}

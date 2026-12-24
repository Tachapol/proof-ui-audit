import type { ChecklistItemResult, ChecklistSummary } from '@/lib/checklist/types';
import type { Priority } from '@/lib/schema/ux-issue';
import type { ProjectSummary } from '../backend/measurements';
import { pageAuditResult } from '../backend/jobs';
import type { ProjectSnapshot } from '../backend/store';
import type { CaptureRequestRecord } from '../intent/capture-jobs';
import { evaluateCaptureSet, toApiObservation } from '../intent/evaluate';
import {
  viewportKey,
  type ApiCaptureSetSummary,
  type ApiObservation,
  type CaptureSetLifecycleStatus,
  type CtaPolicyVersion,
  type IntentEvaluationResponse,
} from '../intent/policy-contract';
import type { InspectedCaptureSet } from '../intent/store';
import { buildIntentEvaluationReport } from '@/lib/intent-dashboard/report';
import { WORKFLOW_MAPPING_VERSION } from '../intent/workflow-action';
import type { PageCoverageSummary, ProjectJobRecord } from '../schema';
import {
  EVALUATION_REPORT_CONTRACT_VERSION,
  type DesignerEvaluationReport,
  type ReportApprovedPolicyStatus,
  type ReportObservedToken,
  type ReportPageAuditEntry,
  type ReportPageMetric,
  type ReportRecommendation,
} from './contract';

import type { InteractiveJourneyReport } from './journey-contract';

export interface BuildDesignerEvaluationReportInput {
  snapshot: ProjectSnapshot;
  job: ProjectJobRecord | null;
  inspectedCaptureSet: InspectedCaptureSet | null;
  captureRecord: CaptureRequestRecord | null;
  selectedPolicy: CtaPolicyVersion | null;
  policyHistory: CtaPolicyVersion[];
  generatedAt?: string;
  interactiveJourney?: InteractiveJourneyReport;
}

const PRIORITY_RANK: Record<Priority, number> = { P0: 0, P1: 1, P2: 2, P3: 3 };
const STATUS_RANK: Record<string, number> = {
  integrity_failure: 0,
  policy_violation: 1,
  fail: 2,
  needsReview: 3,
  difference_needs_review: 4,
};

function emptyCoverage(): PageCoverageSummary {
  return {
    applicable: 0,
    passed: 0,
    failed: 0,
    needsReview: 0,
    notEvaluated: 0,
    notApplicable: 0,
  };
}

function addCoverage(target: PageCoverageSummary, next: PageCoverageSummary) {
  target.applicable += next.applicable;
  target.passed += next.passed;
  target.failed += next.failed;
  target.needsReview += next.needsReview;
  target.notEvaluated += next.notEvaluated;
  target.notApplicable += next.notApplicable;
}

function incrementCount(map: Record<string, number>, key: string) {
  map[key] = (map[key] ?? 0) + 1;
}

function toReportPageMetric(item: ChecklistItemResult | ProjectSummary['items'][number]): ReportPageMetric {
  const isProjectMetric = 'applicability' in item;
  const status = item.status;
  const applicability = isProjectMetric
    ? item.applicability
    : status === 'notApplicable'
      ? 'not_applicable'
      : 'applicable';

  return {
    metricId: item.id,
    title: item.title,
    pillar: item.pillar,
    group: item.group,
    criterion: item.criterion,
    priority: item.priority,
    status,
    applicability,
    viewport: item.viewport,
    affectedCount: item.affectedCount,
    measuredSummary: item.measuredSummary,
    recommendation: item.recommendation,
    samples: [...(item.samples ?? [])],
  };
}

function deriveCaptureSetStatus(
  inspected: InspectedCaptureSet,
  apiObservations: ApiObservation[],
): { status: CaptureSetLifecycleStatus; summary: ApiCaptureSetSummary } {
  const { set, integrityFailures } = inspected;
  const verified = apiObservations.filter((o) => o.evaluationStatus === 'verified').length;
  const needsReview = apiObservations.filter((o) => o.evaluationStatus === 'needs_review').length;
  const notEvaluated = apiObservations.filter((o) => o.evaluationStatus === 'not_evaluated').length;

  let status: CaptureSetLifecycleStatus;
  if (integrityFailures.length > 0) {
    status = verified > 0 ? 'partial' : 'failed';
  } else if (verified === set.slots.length && set.slots.length > 0) {
    status = 'completed';
  } else if (verified === 0 && needsReview === 0) {
    status = 'failed';
  } else {
    status = 'partial';
  }

  return {
    status,
    summary: {
      planned: set.slots.length,
      attempted: set.timings.attemptedSlots,
      verified,
      needsReview,
      notEvaluated,
      integrityFailures: integrityFailures.length,
    },
  };
}

function groupObservedTokens(observations: ApiObservation[]): ReportObservedToken[] {
  const groups = new Map<string, ReportObservedToken>();
  for (const obs of observations) {
    if (!obs.color) continue;
    const normalized = obs.color.normalized;
    const computed = obs.color.computed;
    const verified = obs.evaluationStatus === 'verified' && Boolean(normalized);
    const key = `${normalized ?? 'unverified'}|${computed}`;
    const existing = groups.get(key) ?? {
      key,
      normalized,
      computed,
      verified,
      slotCount: 0,
      locations: [],
    };
    if (verified) existing.verified = true;
    existing.slotCount += 1;
    existing.locations.push({
      observationId: obs.observationId,
      route: obs.route,
      viewportKey: viewportKey(obs.viewport),
      browserRole: obs.classification?.browserRole ?? null,
      workflowAction: obs.classification?.workflowAction ?? null,
      accessibleName: obs.element?.accessibleName ?? null,
    });
    groups.set(key, existing);
  }
  return [...groups.values()]
    .map((entry) => ({
      ...entry,
      locations: [...entry.locations].sort((a, b) =>
        `${a.route}:${a.viewportKey}:${a.observationId}`.localeCompare(
          `${b.route}:${b.viewportKey}:${b.observationId}`,
        ),
      ),
    }))
    .sort((a, b) => {
      if (a.verified !== b.verified) return a.verified ? -1 : 1;
      if (a.slotCount !== b.slotCount) return b.slotCount - a.slotCount;
      return a.key.localeCompare(b.key);
    });
}

function extractEvidenceRefForMetric(
  pageId: string,
  metricId: string,
  evidence: Array<{ evidenceId: string; metricId: string }> | null,
): string {
  const found = evidence?.find((e) => e.metricId === metricId);
  return found ? found.evidenceId : `${pageId}:${metricId}`;
}

function buildRecommendations(params: {
  pageAuditEntries: ReportPageAuditEntry[];
  evidenceByPage: Map<string, Array<{ evidenceId: string; metricId: string }> | null>;
  ctaEvaluation: IntentEvaluationResponse | null;
  ctaIntegrityFailures: InspectedCaptureSet['integrityFailures'];
  observationsById: Map<string, ApiObservation>;
}): ReportRecommendation[] {
  const recommendations: ReportRecommendation[] = [];

  // 1. Evidence integrity alerts (highest priority, never conflated with WCAG or policy).
  if (params.ctaIntegrityFailures.length > 0) {
    const affectedPageMap = new Map<string, { pageId: string; routePath: string }>();
    const evidenceRefs: string[] = [];
    for (const failure of params.ctaIntegrityFailures) {
      evidenceRefs.push(failure.observationId);
      const obs = params.observationsById.get(failure.observationId);
      if (obs) {
        affectedPageMap.set(obs.pageId, { pageId: obs.pageId, routePath: obs.route });
      }
    }
    const affectedPages = [...affectedPageMap.values()].sort((a, b) =>
      a.routePath.localeCompare(b.routePath),
    );
    recommendations.push({
      id: 'rec:evidence_integrity:cta_artifacts',
      priority: 'P0',
      sourceDomain: 'evidence_integrity',
      isWcagResult: false,
      status: 'integrity_failure',
      title: `CTA artifact integrity failure (${params.ctaIntegrityFailures.length} slot${params.ctaIntegrityFailures.length === 1 ? '' : 's'})`,
      summary: `${params.ctaIntegrityFailures.length} screenshot artifact${params.ctaIntegrityFailures.length === 1 ? '' : 's'} failed integrity verification; affected slots are suppressed and marked not_evaluated.`,
      criterionOrRule: 'artifact_integrity_mismatch',
      affectedPages,
      evidenceRefs: [...new Set(evidenceRefs)].sort(),
      recommendation:
        'Restore or re-capture the affected immutable artifact set before relying on those slots for review or policy approval.',
      rationale:
        'Integrity-compromised evidence cannot support verified color or cross-page consistency claims. Original receipts were left unmodified.',
    });
  }

  // 2. Consolidate page-level 36-metric failures & needsReview across pages by metricId.
  const metricGroups = new Map<
    string,
    {
      metric: ReportPageMetric;
      hasFail: boolean;
      priority: Priority;
      affectedPages: Map<string, { pageId: string; routePath: string }>;
      evidenceRefs: Set<string>;
      summaries: string[];
    }
  >();

  for (const entry of params.pageAuditEntries) {
    if (entry.taskStatus !== 'completed') continue;
    const pageEvidence = params.evidenceByPage.get(entry.pageId) ?? null;
    for (const metric of entry.metrics) {
      if (metric.status !== 'fail' && metric.status !== 'needsReview') continue;
      const existing = metricGroups.get(metric.metricId);
      const evidenceRef = extractEvidenceRefForMetric(entry.pageId, metric.metricId, pageEvidence);
      if (!existing) {
        metricGroups.set(metric.metricId, {
          metric,
          hasFail: metric.status === 'fail',
          priority: metric.priority,
          affectedPages: new Map([[entry.pageId, { pageId: entry.pageId, routePath: entry.routePath }]]),
          evidenceRefs: new Set([evidenceRef]),
          summaries: [`${entry.routePath}: ${metric.measuredSummary}`],
        });
      } else {
        if (metric.status === 'fail') existing.hasFail = true;
        if (PRIORITY_RANK[metric.priority] < PRIORITY_RANK[existing.priority]) {
          existing.priority = metric.priority;
        }
        existing.affectedPages.set(entry.pageId, { pageId: entry.pageId, routePath: entry.routePath });
        existing.evidenceRefs.add(evidenceRef);
        existing.summaries.push(`${entry.routePath}: ${metric.measuredSummary}`);
      }
    }
  }

  for (const [metricId, group] of metricGroups.entries()) {
    const isWcag = group.metric.criterion.startsWith('WCAG');
    const affectedPages = [...group.affectedPages.values()].sort((a, b) =>
      a.routePath.localeCompare(b.routePath),
    );
    const status = group.hasFail ? 'fail' : 'needsReview';
    const pageLabel = `${affectedPages.length} page${affectedPages.length === 1 ? '' : 's'}`;
    recommendations.push({
      id: `rec:page_metric:${metricId}`,
      priority: group.priority,
      sourceDomain: isWcag ? 'page_audit_wcag' : 'page_audit_advisory',
      isWcagResult: isWcag,
      status,
      title: `${group.metric.title} (${pageLabel})`,
      summary: group.summaries.slice(0, 3).join(' | ') + (group.summaries.length > 3 ? ` (+${group.summaries.length - 3} more)` : ''),
      criterionOrRule: group.metric.criterion,
      affectedPages,
      evidenceRefs: [...group.evidenceRefs].sort(),
      recommendation: group.metric.recommendation,
      rationale: `${status === 'fail' ? 'Automated failure' : 'Needs human review'} detected on ${pageLabel} for ${group.metric.criterion}. ${isWcag ? 'WCAG-mapped page audit finding.' : 'Non-WCAG advisory / heuristic finding.'}`,
    });
  }

  // 3. CTA Intent policy violations & advisory differences (kept distinct from WCAG).
  if (params.ctaEvaluation) {
    for (const vpEval of params.ctaEvaluation.viewports) {
      if (vpEval.approved?.applicable && vpEval.approved.outcome === 'policy_violation') {
        const violatingSlots = vpEval.approved.slotOutcomes.filter((s) => s.outcome === 'policy_violation');
        const affectedPages = violatingSlots.map((s) => ({
          pageId: s.pageId,
          routePath: s.route,
        }));
        const uniquePages = [
          ...new Map(affectedPages.map((p) => [p.pageId, p])).values(),
        ].sort((a, b) => a.routePath.localeCompare(b.routePath));
        const detail = violatingSlots
          .map((s) => `${s.route} measured ${s.normalizedColor ?? 'unverified'}`)
          .join(', ');
        recommendations.push({
          id: `rec:cta_policy_violation:${vpEval.viewportKey}:v${vpEval.approved.policyVersion}`,
          priority: 'P1',
          sourceDomain: 'cta_intent_policy',
          isWcagResult: false,
          status: 'policy_violation',
          title: `CTA policy v${vpEval.approved.policyVersion} violation at ${vpEval.viewport.width}×${vpEval.viewport.height}`,
          summary: `Approved target ${vpEval.approved.targetColor ?? 'unknown'} violated (${detail}). Observed outcome: ${vpEval.observed.outcome}.`,
          criterionOrRule: `policy:v${vpEval.approved.policyVersion}${vpEval.approved.ruleId ? ` (${vpEval.approved.ruleId})` : ''}`,
          affectedPages: uniquePages,
          evidenceRefs: violatingSlots.map((s) => s.observationId).sort(),
          recommendation: `Align the primary CTA background-color to ${vpEval.approved.targetColor ?? 'the approved target'} or record an explicit scoped exception if the divergence is intentional.`,
          rationale:
            'Violates a designer-approved CTA policy rule on the pinned revision. This is a design-policy result, not a WCAG failure.',
        });
      } else if (
        vpEval.approved === null &&
        vpEval.observed.outcome === 'difference_needs_review'
      ) {
        const uniquePages = [
          ...new Map(
            vpEval.observed.slots.map((s) => [s.pageId, { pageId: s.pageId, routePath: s.route }]),
          ).values(),
        ].sort((a, b) => a.routePath.localeCompare(b.routePath));
        const colors = vpEval.observed.slots
          .map((s) => `${s.route}: ${s.color?.normalized ?? 'unverified'}`)
          .join(' vs ');
        recommendations.push({
          id: `rec:cta_advisory_diff:${vpEval.viewportKey}`,
          priority: 'P2',
          sourceDomain: 'cta_intent_advisory',
          isWcagResult: false,
          status: 'difference_needs_review',
          title: `Primary CTA fill difference at ${vpEval.viewport.width}×${vpEval.viewport.height}`,
          summary: `Observed differing primary CTA background colors (${colors}) without an approved policy selected.`,
          criterionOrRule: 'checkout_progression / background-color (advisory)',
          affectedPages: uniquePages,
          evidenceRefs: vpEval.observed.slots.map((s) => s.observationId).sort(),
          recommendation:
            'Review the supporting screenshots and either standardize on a target color or approve a scoped exception for the intentional difference.',
          rationale:
            'Advisory observation only; no policy version is selected, so this is not marked as a policy violation or WCAG failure.',
        });
      }
    }
  }

  return recommendations.sort((a, b) => {
    const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (pDiff !== 0) return pDiff;
    const sDiff = (STATUS_RANK[a.status] ?? 99) - (STATUS_RANK[b.status] ?? 99);
    if (sDiff !== 0) return sDiff;
    if (a.affectedPages.length !== b.affectedPages.length) {
      return b.affectedPages.length - a.affectedPages.length;
    }
    return a.id.localeCompare(b.id);
  });
}

export function buildDesignerEvaluationReport(
  input: BuildDesignerEvaluationReportInput,
): DesignerEvaluationReport {
  const { snapshot, job, inspectedCaptureSet, captureRecord, selectedPolicy, policyHistory } = input;
  const { project } = snapshot;
  const generatedAt = input.generatedAt ?? new Date().toISOString();
  const revisionId = project.revision.revisionId;

  // Page audit section
  const pageAuditCoverage = emptyCoverage();
  const evidenceByPage = new Map<string, Array<{ evidenceId: string; metricId: string }> | null>();
  let pagesAuditedInSelectedJob = 0;

  const pageAuditEntries: ReportPageAuditEntry[] = project.graph.pages.map((page) => {
    if (!job) {
      return {
        pageId: page.pageId,
        routePath: page.routePath,
        title: page.title,
        taskStatus: 'not_in_job_scope',
        attemptCount: 0,
        error: null,
        checkpoint: null,
        coverage: null,
        metrics: [],
      };
    }

    const task = job.tasks.find((t) => t.targetId === page.pageId);
    if (!task) {
      return {
        pageId: page.pageId,
        routePath: page.routePath,
        title: page.title,
        taskStatus: 'not_in_job_scope',
        attemptCount: 0,
        error: null,
        checkpoint: null,
        coverage: null,
        metrics: [],
      };
    }

    const committed = pageAuditResult(snapshot, job, page.pageId);
    if (task.status === 'completed' && committed) {
      pagesAuditedInSelectedJob += 1;
      addCoverage(pageAuditCoverage, committed.coverage);
      evidenceByPage.set(
        page.pageId,
        committed.evidence?.map((e) => ({ evidenceId: e.evidenceId, metricId: e.metricId })) ?? null,
      );
      const summary = committed.summary as ChecklistSummary | ProjectSummary;
      return {
        pageId: page.pageId,
        routePath: page.routePath,
        title: page.title,
        taskStatus: task.status,
        attemptCount: task.attemptCount,
        error: task.error ?? null,
        checkpoint: committed.checkpoint,
        coverage: committed.coverage,
        metrics: summary.items.map((item) => toReportPageMetric(item)),
      };
    }

    return {
      pageId: page.pageId,
      routePath: page.routePath,
      title: page.title,
      taskStatus: task.status,
      attemptCount: task.attemptCount,
      error: task.error ?? null,
      checkpoint: null,
      coverage: null,
      metrics: [],
    };
  });

  // Project Map section
  const byTargetKind: Record<string, number> = {};
  const byDiscoveryStatus: Record<string, number> = {};
  const byVerificationStatus: Record<string, number> = {};
  for (const edge of project.graph.edges) {
    incrementCount(byTargetKind, edge.targetKind);
    incrementCount(byDiscoveryStatus, edge.discoveryStatus);
    incrementCount(byVerificationStatus, edge.verificationStatus);
  }

  const projectMapPages = project.graph.pages.map((page) => {
    const auditEntry = pageAuditEntries.find((entry) => entry.pageId === page.pageId);
    return {
      pageId: page.pageId,
      routePath: page.routePath,
      canonicalFilename: page.canonicalFilename ?? null,
      title: page.title,
      pageGoal: page.pageGoal ?? null,
      contentHash: page.contentHash,
      sourceMode: page.sourceMode,
      sharedComponentIds: [...page.sharedComponentIds],
      latestAuditCheckpoint: page.latestAuditCheckpoint ?? null,
      storedCoverage: page.coverage,
      selectedJobStatus: job
        ? (auditEntry?.taskStatus ?? 'not_in_job_scope')
        : ('no_job_selected' as const),
      selectedJobCoverage: auditEntry?.coverage ?? null,
    };
  });

  // CTA Intent section
  let ctaEvaluation: IntentEvaluationResponse | null = null;
  let apiObservations: ApiObservation[] = [];
  let ctaCaptureSetMeta: DesignerEvaluationReport['ctaIntent']['captureSet'] = null;
  let ctaSlotSummary: ApiCaptureSetSummary | null = null;
  const ctaIntegrityFailures = inspectedCaptureSet ? inspectedCaptureSet.integrityFailures : [];

  let ctaIntentCoverage: DesignerEvaluationReport['ctaIntent']['coverage'] = null;
  let ctaPolicyFindings: DesignerEvaluationReport['ctaIntent']['policyFindings'] = null;

  if (inspectedCaptureSet) {
    apiObservations = inspectedCaptureSet.observations.map((obs) =>
      toApiObservation(obs, {
        projectId: inspectedCaptureSet.set.projectId,
        revisionId: inspectedCaptureSet.set.revisionId,
        captureSetId: inspectedCaptureSet.set.captureSetId,
      }),
    );
    const derived = deriveCaptureSetStatus(inspectedCaptureSet, apiObservations);
    ctaSlotSummary = derived.summary;
    ctaCaptureSetMeta = {
      captureSetId: inspectedCaptureSet.set.captureSetId,
      status: derived.status,
      bundleSha256: inspectedCaptureSet.set.bundleSha256,
      stateId: inspectedCaptureSet.set.stateId,
      renderMode: inspectedCaptureSet.set.renderMode,
      producerVersions: [
        ...new Set(inspectedCaptureSet.set.observations.map((o) => o.provenance.producerVersion)),
      ].sort(),
      workflowMappingVersion: WORKFLOW_MAPPING_VERSION,
      summary: derived.summary,
      timings: inspectedCaptureSet.set.timings,
      createdAt: captureRecord?.createdAt ?? null,
      completedAt: captureRecord?.completedAt ?? null,
    };
    ctaEvaluation = evaluateCaptureSet(inspectedCaptureSet, selectedPolicy);
    const sharedIntentReport = buildIntentEvaluationReport({
      project: { projectId: project.projectId, projectName: project.projectName },
      revisionId,
      captureSet: {
        contractVersion: inspectedCaptureSet.set.contractVersion,
        projectId: inspectedCaptureSet.set.projectId,
        revisionId: inspectedCaptureSet.set.revisionId,
        captureSetId: inspectedCaptureSet.set.captureSetId,
        status: derived.status,
        bundleSha256: inspectedCaptureSet.set.bundleSha256,
        stateId: inspectedCaptureSet.set.stateId,
        renderMode: inspectedCaptureSet.set.renderMode,
        screenshotLimitBytes: inspectedCaptureSet.set.screenshotLimitBytes,
        producerVersions: ctaCaptureSetMeta.producerVersions,
        workflowMappingVersion: WORKFLOW_MAPPING_VERSION,
        isWcagResult: false,
        constraintsOptimization: false,
        summary: derived.summary,
        observations: apiObservations,
        integrityFailures: ctaIntegrityFailures,
        timings: inspectedCaptureSet.set.timings,
        error: captureRecord?.error ?? null,
        createdAt: captureRecord?.createdAt ?? null,
        updatedAt: captureRecord?.updatedAt ?? null,
        completedAt: captureRecord?.completedAt ?? null,
      },
      evaluation: ctaEvaluation,
      selectedPolicyVersion: selectedPolicy ? selectedPolicy.policyVersion : null,
      policyVersions: policyHistory,
      generatedAt,
    });
    ctaIntentCoverage = sharedIntentReport.coverage;
    ctaPolicyFindings = {
      violations: sharedIntentReport.policyFindings.violations.map((v) => ({
        observationId: v.observationId,
        pageId: v.pageId,
        route: v.route,
        viewportKey: v.viewportKey,
        policyVersion: v.policyVersion,
        ruleId: v.ruleId,
        targetColor: v.targetColor,
        observedColor: v.observedColor,
      })),
      scopedExceptions: sharedIntentReport.policyFindings.scopedExceptions.map((ex) => ({
        exceptionId: ex.exceptionId,
        ruleId: ex.ruleId,
        introducedInPolicyVersion: ex.introducedInPolicyVersion,
        activePolicyVersion: ex.activePolicyVersion,
        observationId: ex.observationId,
        pageId: ex.pageId,
        route: ex.route,
        viewportKey: ex.viewportKey,
        targetColor: ex.targetColor,
        allowedColor: ex.allowedColor,
        observedColor: ex.observedColor,
        rationale: ex.rationale,
        approvedBy: ex.approvedBy,
        approvedAt: ex.approvedAt,
      })),
    };
  }

  const observedTokens = groupObservedTokens(apiObservations);
  const observationsById = new Map(apiObservations.map((o) => [o.observationId, o]));
  const latestPolicyVersion =
    policyHistory.length > 0 ? policyHistory[policyHistory.length - 1].policyVersion : 0;

  let approvedPolicyStatus: ReportApprovedPolicyStatus = 'not_selected';
  if (selectedPolicy !== null && ctaEvaluation !== null) {
    const anyApplicable = ctaEvaluation.viewports.some((vp) => vp.approved?.applicable);
    approvedPolicyStatus = anyApplicable ? 'evaluated_applicable' : 'evaluated_not_applicable';
  } else if (selectedPolicy !== null) {
    approvedPolicyStatus = 'evaluated_not_applicable';
  }

  // User journeys section
  const journeyEvaluations = project.journeyEvaluations.map((je) => ({
    evaluationId: je.evaluationId,
    journeyId: je.journeyId,
    manifestVersion: je.manifestVersion,
    executionEnvironment: je.executionEnvironment,
    evaluatedAt: je.evaluatedAt,
    overallStatus: je.overallStatus,
    notEvaluatedReason: je.notEvaluatedReason ?? null,
    taskCompleted: je.taskCompleted,
    intentionalActionCounts: je.intentionalActionCounts,
    pathEfficiencyRatio: je.pathEfficiencyRatio,
    scriptedDurationMs: je.scriptedDurationMs,
    isScriptedAutomationTiming: true as const,
    blockers: [...je.blockers],
  }));

  // Prioritized recommendations
  const recommendations = buildRecommendations({
    pageAuditEntries,
    evidenceByPage,
    ctaEvaluation,
    ctaIntegrityFailures,
    observationsById,
  });

  const recommendationCounts = {
    P0: recommendations.filter((r) => r.priority === 'P0').length,
    P1: recommendations.filter((r) => r.priority === 'P1').length,
    P2: recommendations.filter((r) => r.priority === 'P2').length,
    P3: recommendations.filter((r) => r.priority === 'P3').length,
    total: recommendations.length,
  };

  return {
    contractVersion: EVALUATION_REPORT_CONTRACT_VERSION,
    generatedAt,
    project: {
      projectId: project.projectId,
      projectName: project.projectName,
      revisionId,
      revisionStatus: project.revision.status,
      revisionLabel: project.revision.label,
      sourceMode: project.revision.sourceMode,
      lockedAt: project.revision.lockedAt ?? null,
      bundleSha256: project.revision.bundleSha256,
      frozenFixtureRef: project.revision.frozenFixtureRef ?? null,
    },
    selection: {
      revisionId,
      jobId: job?.jobId ?? null,
      captureSetId: inspectedCaptureSet?.set.captureSetId ?? null,
      policyVersion: selectedPolicy?.policyVersion ?? null,
    },
    invariants: {
      hasCollapsedCompositeScore: false,
      isReadOnly: true,
      constraintsOptimization: false,
      ctaIntentIsWcagResult: false,
    },
    executiveSummary: {
      totalPages: project.graph.pages.length,
      pagesAuditedInSelectedJob,
      pageAuditStatus: job ? job.status : 'not_evaluated',
      pageAuditCoverage,
      ctaIntentStatus: inspectedCaptureSet ? 'evaluated' : 'not_evaluated',
      ctaIntentSlotSummary: ctaSlotSummary,
      approvedPolicyStatus,
      approvedPolicyVersion: selectedPolicy?.policyVersion ?? null,
      policyHistoryCount: policyHistory.length,
      latestPolicyVersion,
      journeyEvaluationStatus: journeyEvaluations.length > 0 ? 'evaluated' : 'not_evaluated',
      recommendationCounts,
      integrityFailureCount: ctaIntegrityFailures.length,
    },
    projectMap: {
      entryPageId: project.graph.entryPageId,
      graphVersion: project.graph.graphVersion,
      pages: projectMapPages,
      edgeSummary: {
        total: project.graph.edges.length,
        byTargetKind,
        byDiscoveryStatus,
        byVerificationStatus,
      },
      edges: project.graph.edges.map((edge) => ({
        edgeId: edge.edgeId,
        fromNodeId: edge.fromNodeId,
        toNodeId: edge.toNodeId,
        targetKind: edge.targetKind,
        actionLabel: edge.actionLabel,
        hrefOrAction: edge.hrefOrAction,
        discoveryStatus: edge.discoveryStatus,
        verificationStatus: edge.verificationStatus,
      })),
      sharedComponents: project.sharedComponents.map((cluster) => ({
        clusterId: cluster.clusterId,
        componentRole: cluster.componentRole,
        label: cluster.label,
        instanceCount: cluster.instances.length,
        driftCount: cluster.instances.filter((i) => !i.matchesCanonical).length,
      })),
    },
    pageAudit: {
      status: job ? 'evaluated' : 'not_evaluated',
      notEvaluatedReason: job
        ? null
        : 'No page audit job was selected for this report compilation.',
      job: job
        ? {
            jobId: job.jobId,
            mode: job.mode,
            status: job.status,
            lockedRevisionId: job.lockedRevisionId,
            targetType: job.scope.targetType,
            scopedPageCount: job.scope.pageIds.length,
            coverage: job.coverage,
            createdAt: job.createdAt,
            startedAt: job.startedAt ?? null,
            completedAt: job.completedAt ?? null,
          }
        : null,
      pages: pageAuditEntries,
    },
    ctaIntent: {
      status: inspectedCaptureSet ? 'evaluated' : 'not_evaluated',
      notEvaluatedReason: inspectedCaptureSet
        ? null
        : 'No CTA intent capture set was selected for this report compilation.',
      isWcagResult: false,
      constraintsOptimization: false,
      captureSet: ctaCaptureSetMeta,
      observedTokens,
      evaluation: ctaEvaluation,
      observations: apiObservations,
      integrityFailures: ctaIntegrityFailures,
      selectedPolicy,
      policyHistory: {
        latestVersion: latestPolicyVersion,
        totalVersions: policyHistory.length,
        versions: policyHistory,
      },
      coverage: ctaIntentCoverage,
      policyFindings: ctaPolicyFindings,
    },
    userJourneys: {
      status: journeyEvaluations.length > 0 ? 'evaluated' : 'not_evaluated',
      notEvaluatedReason:
        journeyEvaluations.length > 0
          ? null
          : 'No revision-level journey evaluations are recorded.',
      manifestsCount: project.journeyManifests.length,
      evaluations: journeyEvaluations,
      interactive: input.interactiveJourney,
    },
    prioritizedRecommendations: recommendations,
    disclaimers: [
      'No unvalidated single collapsed composite score is computed. All evaluation dimensions and coverage denominators are reported separately.',
      'This report is compiled read-only from immutable stored records and never modifies website HTML, CSS, frozen fixtures, capture receipts, or policy history.',
      'CTA intent comparisons and approved CTA policy outcomes are design-consistency evaluations, not WCAG conformance results (isWcagResult: false; constraintsOptimization: false).',
      'Omitting policyVersion never evaluates against the latest policy version implicitly; observed, inferred (advisory only), and designer-approved layers remain strictly separated.',
    ],
    limitations: [
      'CTA intent capture covers supported, stable, opaque resting-state primary CTA fills on the locked checkout_progression cohort (Cart link vs Checkout button).',
      'Interactive journey evidence requires an explicit run and viewport. The report does not perform coordinated project optimization.',
      'Automated page-level checks capture DOM and rendered properties across configured viewports; they do not prove human usability or legal accessibility compliance.',
      'Report generation is deterministic and invokes no LLM/VLM services.',
    ],
  };
}

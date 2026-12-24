import { createDeterministicId, PROJECT_SCHEMA_VERSION } from '../ids';
import type { ProjectSnapshot } from '../backend/store';
import {
  EvidenceRecordSchema,
  UserJourneyEvaluationSchema,
  UserJourneyManifestSchema,
  type EvidenceRecord,
  type UserJourneyEvaluation,
  type UserJourneyManifest,
} from '../schema';
import {
  DECISION_COMPLEXITY_METRIC_ID,
  DECISION_COMPLEXITY_METRIC_VERSION,
  HICK_1952_DOI,
  journeyViewportKey,
  type ClickBudgetEvaluation,
  type DecisionComplexityEvaluation,
  type GoalVerification,
  type JourneyInteractionMetric,
  type JourneyRunReceipt,
  type JourneyStepTraceRecord,
  type UnsuccessfulAttempt,
} from './contract';
import {
  CHECKOUT_JOURNEY_DEFINITION,
  resolveJourneyManifestForRevision,
  type ApprovedJourneyDefinition,
} from './definitions';

export interface EvaluateMetricsInput {
  overallStatus: 'passed' | 'failed' | 'not_evaluated';
  notEvaluatedReason: string | null;
  taskCompleted: boolean | null;
  intentionalClickCount: number;
  clickBudget: ClickBudgetEvaluation;
  goalVerification: GoalVerification;
  stepTraces: JourneyStepTraceRecord[];
  unsuccessfulAttempts: UnsuccessfulAttempt[];
  totalDurationMs: number | null;
  blockedRequests: number;
  blockedMutationAttempts: number;
  decisionComplexity?: DecisionComplexityEvaluation;
}

export function evaluateViewportJourneyMetrics(
  input: EvaluateMetricsInput,
): JourneyInteractionMetric[] {
  const {
    overallStatus,
    notEvaluatedReason,
    taskCompleted,
    intentionalClickCount,
    clickBudget,
    goalVerification,
    stepTraces,
    unsuccessfulAttempts,
    totalDurationMs,
    blockedRequests,
    blockedMutationAttempts,
    decisionComplexity,
  } = input;

  const isNotEvaluated = overallStatus === 'not_evaluated';
  const unexpectedDestinations = stepTraces.filter(
    (s) => s.reason?.code === 'unexpected_destination',
  ).length;
  const failedSteps = stepTraces.filter((s) => s.status === 'failed').length;
  const completedSteps = stepTraces.filter((s) => s.actionCompleted).length;

  const taskCompletionMetric: JourneyInteractionMetric = {
    metricId: 'scripted-task-completion',
    status: isNotEvaluated ? 'not_evaluated' : taskCompleted === true ? 'passed' : 'failed',
    applicability: isNotEvaluated ? 'unknown' : 'applicable',
    measured: {
      taskCompleted,
      goalReached: goalVerification.passed,
      nonPaymentGuardVerified: goalVerification.nonPaymentGuardVerified,
      stepsCompleted: completedSteps,
      stepsTotalRecorded: stepTraces.length,
    },
    ...(isNotEvaluated ? { notEvaluatedReason: notEvaluatedReason ?? 'Execution not evaluated.' } : {}),
    note: 'Scripted Playwright journey completion; does not measure human task completion.',
  };

  const clickCountMetric: JourneyInteractionMetric = {
    metricId: 'intentional-click-count',
    status: isNotEvaluated ? 'not_evaluated' : taskCompleted === true ? 'passed' : 'failed',
    applicability: isNotEvaluated ? 'unknown' : 'applicable',
    measured: {
      intentionalClickCount,
      attemptedClicks: stepTraces.filter((s) => s.actionType === 'click' && s.actionAttempted).length,
      dispatchedClicks: stepTraces.filter((s) => s.actionType === 'click' && s.actionDispatched).length,
      completedClicks: stepTraces.filter((s) => s.actionType === 'click' && s.actionCompleted).length,
      unsuccessfulAttempts: unsuccessfulAttempts.length,
      claimsGlobalOptimalPath: false,
    },
    unit: 'clicks',
    ...(isNotEvaluated ? { notEvaluatedReason: notEvaluatedReason ?? 'Execution not evaluated.' } : {}),
    note: 'Measured directly from executed Playwright click actions; does not claim global optimality or shortest possible path.',
  };

  const budgetMetric: JourneyInteractionMetric = {
    metricId: 'configurable-click-budget',
    status:
      isNotEvaluated || clickBudget.withinBudget === null
        ? 'not_evaluated'
        : clickBudget.withinBudget
          ? 'passed'
          : 'failed',
    applicability: isNotEvaluated || clickBudget.withinBudget === null ? 'unknown' : 'applicable',
    measured: {
      measuredIntentionalClicks: clickBudget.measuredIntentionalClicks,
      withinBudget: clickBudget.withinBudget,
      exceededBy: clickBudget.exceededBy,
      isConfigurableStudyTarget: true,
      isUniversalUsabilityRequirement: false,
    },
    threshold: {
      maxIntentionalClicks: clickBudget.maxIntentionalClicks,
    },
    unit: 'clicks',
    ...(isNotEvaluated || clickBudget.withinBudget === null
      ? {
          notEvaluatedReason:
            notEvaluatedReason ?? 'Task did not complete, so click-budget compliance was not evaluated.',
        }
      : {}),
    note: clickBudget.note,
  };

  const perStepDurationMetric: JourneyInteractionMetric = {
    metricId: 'per-step-scripted-duration',
    status:
      stepTraces.length === 0
        ? 'not_evaluated'
        : failedSteps > 0
          ? 'failed'
          : isNotEvaluated
            ? 'not_evaluated'
            : 'passed',
    applicability: stepTraces.length === 0 ? 'unknown' : 'applicable',
    measured: {
      steps: stepTraces.map((s) => ({
        stepNumber: s.stepNumber,
        stepId: s.stepId,
        durationMs: Number(s.durationMs.toFixed(2)),
        status: s.status,
      })),
    },
    unit: 'ms',
    isScriptedAutomationTiming: true,
    ...(stepTraces.length === 0
      ? { notEvaluatedReason: notEvaluatedReason ?? 'No scripted steps executed.' }
      : {}),
    note: 'Scripted Playwright automation duration per step; NOT real human task completion time.',
  };

  const totalDurationMetric: JourneyInteractionMetric = {
    metricId: 'total-scripted-journey-duration',
    status: totalDurationMs === null ? 'not_evaluated' : isNotEvaluated ? 'not_evaluated' : taskCompleted ? 'passed' : 'failed',
    applicability: totalDurationMs === null ? 'unknown' : 'applicable',
    measured: {
      totalDurationMs: totalDurationMs === null ? null : Number(totalDurationMs.toFixed(2)),
    },
    unit: 'ms',
    isScriptedAutomationTiming: true,
    ...(totalDurationMs === null || isNotEvaluated
      ? { notEvaluatedReason: notEvaluatedReason ?? 'Total scripted duration unavailable.' }
      : {}),
    note: 'End-to-end scripted browser automation wall time; NOT real human task completion time.',
  };

  const integrityMetric: JourneyInteractionMetric = {
    metricId: 'action-and-destination-integrity',
    status: isNotEvaluated
      ? 'not_evaluated'
      : unsuccessfulAttempts.length === 0 &&
          unexpectedDestinations === 0 &&
          blockedMutationAttempts === 0
        ? 'passed'
        : 'failed',
    applicability: isNotEvaluated ? 'unknown' : 'applicable',
    measured: {
      unsuccessfulAttemptsCount: unsuccessfulAttempts.length,
      unexpectedDestinationsCount: unexpectedDestinations,
      blockedRequests,
      blockedMutationAttempts,
      failureCodes: unsuccessfulAttempts.map((a) => a.code),
    },
    ...(isNotEvaluated ? { notEvaluatedReason: notEvaluatedReason ?? 'Execution not evaluated.' } : {}),
    note: 'Tracks failed action attempts, unexpected navigation destinations, and blocked external/mutation requests.',
  };

  const metrics: JourneyInteractionMetric[] = [
    taskCompletionMetric,
    clickCountMetric,
    budgetMetric,
    perStepDurationMetric,
    totalDurationMetric,
    integrityMetric,
  ];

  if (decisionComplexity) {
    const evaluatedCount = decisionComplexity.observed.coverage.evaluatedDecisionPoints;
    const isEvaluated =
      decisionComplexity.availability === 'collected' && evaluatedCount > 0;
    metrics.push({
      metricId: DECISION_COMPLEXITY_METRIC_ID,
      metricVersion: DECISION_COMPLEXITY_METRIC_VERSION,
      status: isEvaluated ? 'observed' : 'not_evaluated',
      applicability: isEvaluated ? 'applicable' : 'unknown',
      measured: {
        availability: decisionComplexity.availability,
        formula: decisionComplexity.formula,
        coverage: decisionComplexity.observed.coverage,
        peakDecisionComplexity: decisionComplexity.observed.peakDecisionComplexity,
        perStep: decisionComplexity.observed.perStep,
        isOperationalProxy: true,
        hasPassFailThreshold: false,
        includedInLegacy36MetricPassRate: false,
      },
      unit: 'bits_proxy',
      ...(!isEvaluated
        ? {
            notEvaluatedReason:
              decisionComplexity.availability === 'historical_m1_not_collected'
                ? 'Historical M1 receipt predates M2 decision-point evidence collection.'
                : 'No decision points met scope resolution and non-zero choice requirements.',
          }
        : {}),
      note: `Hick-inspired operational proxy (DOI: ${HICK_1952_DOI}); not measured human reaction time, cognitive load, or a pass/fail score.`,
    });
  }

  return metrics;
}

export function toSchemaUserJourneyManifest(
  snapshot: ProjectSnapshot,
  definition: ApprovedJourneyDefinition = CHECKOUT_JOURNEY_DEFINITION,
): UserJourneyManifest {
  const resolved = resolveJourneyManifestForRevision(snapshot, definition);
  return UserJourneyManifestSchema.parse({
    schemaVersion: PROJECT_SCHEMA_VERSION,
    ownership: {
      projectId: snapshot.project.projectId,
      revisionId: snapshot.project.revision.revisionId,
      ownerScope: 'workspace',
    },
    journeyId: resolved.journeyId,
    manifestVersion: resolved.manifestVersion,
    name: resolved.name,
    goal: resolved.goal,
    startPageId: resolved.startPageId,
    startUrl: resolved.startUrl,
    preconditions: resolved.preconditions,
    resetStrategy: 'query_param',
    allowedActions: ['click', 'navigate'],
    steps: resolved.steps.map((step) => ({
      stepNumber: step.stepNumber,
      pageId: step.pageId,
      actionType: step.actionType,
      selector: step.selector,
      expectedTransition: step.expectedTransition,
    })),
    configurableThresholds: {
      maxIntentionalClicks: resolved.defaultMaxIntentionalClicks,
      note: 'Configurable study target only; not a universal usability requirement and does not claim global optimality.',
    },
    completionCriteria: {
      destinationPageId: resolved.goalCriteria.destinationPageId,
      requiredVisibleSelectors: resolved.goalCriteria.requiredVisibleSelectors,
      expectedAssertions: [
        `${resolved.goalCriteria.expectedProductName} (${resolved.goalCriteria.expectedProductSku}) visible in summary`,
        'Non-payment guard verified (lastOrderId === null, no confirmation banner, 0 mutation requests)',
      ],
      nonPaymentGuarantee: true,
    },
    provenance: {
      sourceKind: 'designer_defined',
      method: 'playwright_journey',
      confidence: 1,
      producerVersion: resolved.manifestVersion,
      recordedAt: snapshot.project.revision.lockedAt ?? snapshot.project.revision.createdAt,
    },
  });
}

export function toSchemaUserJourneyEvaluations(
  receipt: JourneyRunReceipt,
): UserJourneyEvaluation[] {
  return receipt.viewportRuns.map((vpRun) => {
    const vpKey = journeyViewportKey(vpRun.viewport);
    const navigations = vpRun.stepTraces.filter(
      (s) => s.actionCompleted && s.actualAfterPathname && s.actualBeforeUrl && !s.actualBeforeUrl.endsWith(s.actualAfterPathname),
    ).length;

    const evidenceIds = vpRun.stepTraces.map((step) =>
      createDeterministicId('evd', JSON.stringify([receipt.runId, vpKey, step.stepId])),
    );

    return UserJourneyEvaluationSchema.parse({
      schemaVersion: PROJECT_SCHEMA_VERSION,
      ownership: {
        projectId: receipt.projectId,
        revisionId: receipt.revisionId,
        ownerScope: 'workspace',
      },
      evaluationId: createDeterministicId('jeval', JSON.stringify([receipt.runId, vpKey])),
      journeyId: receipt.journeyId,
      manifestVersion: receipt.manifestVersion,
      executionEnvironment: 'runnable_http',
      evaluatedAt: vpRun.completedAt,
      overallStatus: vpRun.overallStatus,
      ...(vpRun.notEvaluatedReason ? { notEvaluatedReason: vpRun.notEvaluatedReason } : {}),
      taskCompleted: vpRun.taskCompleted,
      intentionalActionCounts: {
        clicks: vpRun.intentionalClickCount,
        formEntries: 0,
        navigations,
        total: vpRun.intentionalClickCount,
      },
      pathEfficiencyRatio: null,
      scriptedDurationMs: vpRun.totalDurationMs,
      isScriptedAutomationTiming: true,
      interactionMetrics: vpRun.interactionMetrics.map((m) => ({
        metricId: m.metricId,
        status: m.status === 'observed' ? 'needs_review' : m.status,
        applicability: m.applicability,
        measured: { ...m.measured, viewportKey: vpKey },
        ...(m.threshold ? { threshold: m.threshold } : {}),
        ...(m.notEvaluatedReason ? { notEvaluatedReason: m.notEvaluatedReason } : {}),
        note:
          m.status === 'observed'
            ? `Observed operational proxy only; no pass/fail threshold. ${m.note ?? ''}`.trim()
            : m.note,
      })),
      stepTraces: vpRun.stepTraces.map((step) => ({
        stepNumber: step.stepNumber,
        pageId: step.expectedPageId,
        selector: step.selector,
        status: step.status,
        ...(step.actualAfterUrl ? { urlAfterStep: step.actualAfterUrl } : {}),
        ...(step.artifactId ? { screenshotRef: step.artifactId } : {}),
        durationMs: step.durationMs,
        note: step.reason ? `${step.reason.code}: ${step.reason.detail}` : step.actionLabel,
      })),
      blockers: vpRun.blockers,
      evidenceIds,
      provenance: {
        sourceKind: 'observed',
        method: 'playwright_journey',
        confidence: 1,
        producerVersion: receipt.runnerVersion,
        recordedAt: vpRun.completedAt,
      },
    });
  });
}

export function toSchemaJourneyEvidenceRecords(receipt: JourneyRunReceipt): EvidenceRecord[] {
  const records: EvidenceRecord[] = [];
  for (const vpRun of receipt.viewportRuns) {
    const vpKey = journeyViewportKey(vpRun.viewport);
    const artifactById = new Map(vpRun.artifacts.map((a) => [a.artifactId, a]));

    for (const step of vpRun.stepTraces) {
      const artifact = step.artifactId ? artifactById.get(step.artifactId) : undefined;
      records.push(
        EvidenceRecordSchema.parse({
          schemaVersion: PROJECT_SCHEMA_VERSION,
          ownership: {
            projectId: receipt.projectId,
            revisionId: receipt.revisionId,
            ownerScope: 'workspace',
          },
          evidenceId: createDeterministicId('evd', JSON.stringify([receipt.runId, vpKey, step.stepId])),
          evidenceKind: 'interaction_trace',
          pageId: step.expectedPageId,
          viewport: { width: vpRun.viewport.width, height: vpRun.viewport.height },
          selector: step.selector,
          metricId: 'journey-step-transition',
          metricVersion: receipt.contractVersion,
          status: step.status,
          applicability: step.status === 'not_evaluated' ? 'unknown' : 'applicable',
          ...(step.status === 'not_evaluated'
            ? { notEvaluatedReason: step.reason?.detail ?? 'Step was not evaluated.' }
            : {}),
          observed: {
            runId: receipt.runId,
            viewportRunId: vpRun.viewportRunId,
            journeyId: receipt.journeyId,
            stepNumber: step.stepNumber,
            stepId: step.stepId,
            actionAttempted: step.actionAttempted,
            actionDispatched: step.actionDispatched,
            actionCompleted: step.actionCompleted,
            countsAsIntentionalClick: step.countsAsIntentionalClick,
            observedRole: step.observedRole,
            observedAccessibleName: step.observedAccessibleName,
            actualBeforeUrl: step.actualBeforeUrl,
            actualAfterUrl: step.actualAfterUrl,
            actualAfterPathname: step.actualAfterPathname,
            servedContentSha256: step.servedContentSha256,
            stateBeforeFingerprint: step.stateBeforeFingerprint,
            stateAfterFingerprint: step.stateAfterFingerprint,
            statePreserved: step.statePreserved,
            durationMs: step.durationMs,
            isScriptedAutomationTiming: true,
            reason: step.reason,
          },
          expected: {
            expectedRole: step.expectedRole,
            expectedAccessibleName: step.expectedAccessibleName,
            expectedDestinationPathname: step.expectedDestinationPathname,
          },
          measuredSummary: step.reason
            ? `${step.stepId} (${vpKey}): ${step.reason.code} — ${step.reason.detail}`
            : `${step.stepId} (${vpKey}): completed in ${step.durationMs.toFixed(1)} ms`,
          artifactRefs: artifact
            ? [
                {
                  kind: 'screenshot',
                  pathOrUri: `journey-artifact://${receipt.runId}/${artifact.artifactId}`,
                  viewport: { width: vpRun.viewport.width, height: vpRun.viewport.height },
                  sha256: artifact.sha256,
                },
              ]
            : [],
          sandboxAnnotations: [],
          provenance: {
            sourceKind: 'observed',
            method: 'playwright_journey',
            confidence: 1,
            producerVersion: receipt.runnerVersion,
            recordedAt: step.completedAt,
          },
        }),
      );
    }
  }
  return records;
}

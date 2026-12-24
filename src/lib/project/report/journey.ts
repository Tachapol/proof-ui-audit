import type { ProjectSnapshot } from '../backend/store';
import { ProjectApiError } from '../backend/contracts';
import { fixtureRoute } from '../intent/fixtures';
import { journeyArtifactUrl, resolveViewportDecisionComplexity } from '../journey/api';
import {
  JOURNEY_CONTRACT_VERSION_M1,
  JourneyReasonCodeSchema,
  journeyViewportKey,
  type JourneyStepArtifact,
} from '../journey/contract';
import { resolveJourneyManifestForRevision } from '../journey/definitions';
import { deriveReceiptLifecycleStatus } from '../journey/jobs';
import type { InspectedJourneyRun } from '../journey/store';
import { InteractiveJourneyReportSchema, type InteractiveJourneyReport } from './journey-contract';

type Screenshot = InteractiveJourneyReport['observed']['steps'][number]['beforeScreenshot'];

export function buildInteractiveJourneyReport(
  snapshot: ProjectSnapshot,
  inspected: InspectedJourneyRun,
  viewportKey: string,
): InteractiveJourneyReport {
  const { receipt } = inspected;
  const manifest = resolveJourneyManifestForRevision(snapshot);
  if (
    receipt.projectId !== manifest.projectId || receipt.revisionId !== manifest.revisionId ||
    receipt.journeyId !== manifest.journeyId || receipt.manifestVersion !== manifest.manifestVersion
  ) {
    throw new ProjectApiError('journey_identity_mismatch', 'Journey receipt does not match the selected manifest.');
  }
  const selectedViewport = receipt.viewportRuns.find((run) => journeyViewportKey(run.viewport) === viewportKey);
  if (!selectedViewport || !receipt.viewports.some((viewport) => journeyViewportKey(viewport) === viewportKey)) {
    throw new ProjectApiError('not_found', 'The pinned viewport does not exist in this journey run.');
  }
  const vp = selectedViewport;
  const historical = receipt.contractVersion === JOURNEY_CONTRACT_VERSION_M1;
  const complexity = resolveViewportDecisionComplexity(receipt, vp);
  const peak = complexity.observed.peakDecisionComplexity;
  const integrityFailures = inspected.integrityFailures.filter((failure) => failure.viewportRunId === vp.viewportRunId);
  const failures = new Map(integrityFailures.map((failure) => [failure.artifactId, failure.code]));
  const traces = new Map(vp.stepTraces.map((trace) => [trace.stepNumber, trace]));
  const artifacts = new Map(vp.artifacts.map((artifact) => [artifact.artifactId, artifact]));
  const allowedPaths = new Set(snapshot.project.revision.contentManifest.map((entry) => fixtureRoute + entry.filename));

  function observedPath(value: string | null | undefined): string | null {
    if (!value) return null;
    const pathname = URL.canParse(value) ? new URL(value).pathname : value;
    return allowedPaths.has(pathname) ? pathname : null;
  }

  function screenshot(
    artifact: JourneyStepArtifact | undefined,
    reached: boolean,
    phase: JourneyStepArtifact['capturePhase'],
    stepNumber: number,
    path: string | null,
    fingerprint: string | null,
  ): Screenshot {
    const empty = { artifactId: null, href: null, sha256: null };
    if (!reached) return { ...empty, status: 'step_not_reached' };
    if (!receipt.captureScreenshots) return { ...empty, status: 'not_requested' };
    if (!artifact) return { ...empty, status: 'not_captured' };
    const failure = failures.get(artifact.artifactId);
    if (failure) return { ...empty, artifactId: artifact.artifactId, status: failure };
    if (
      artifact.viewportRunId !== vp.viewportRunId || artifact.capturePhase !== phase ||
      artifact.stepNumber !== stepNumber || !path || !fingerprint ||
      artifact.actualPathname !== path || artifact.actualStateFingerprint !== fingerprint
    ) {
      return { ...empty, status: 'screenshot_binding_unavailable' };
    }
    return {
      status: 'verified',
      artifactId: artifact.artifactId,
      href: journeyArtifactUrl(receipt.projectId, receipt.revisionId, receipt.runId, artifact.artifactId),
      sha256: artifact.sha256,
    };
  }

  const steps = manifest.steps.map((step) => {
    const trace = traces.get(step.stepNumber);
    if (trace && (trace.stepId !== step.stepId || trace.selector !== step.selector ||
      trace.expectedPageId !== step.pageId || trace.actionType !== step.actionType)) {
      throw new ProjectApiError('journey_identity_mismatch', 'Journey step trace does not match the selected manifest.');
    }
    // M1 receipts carry action evidence only. Declared M2 scopes are never applied retroactively.
    const dp = historical ? undefined : trace?.decisionPoint;
    if (dp && (journeyViewportKey(dp.viewport) !== viewportKey || dp.stepId !== step.stepId ||
      dp.stepNumber !== step.stepNumber || dp.pageId !== step.pageId ||
      dp.stateFingerprint !== trace?.stateBeforeFingerprint ||
      dp.scope.scopeId !== step.decisionScope?.scopeId ||
      dp.scope.containerSelector !== step.decisionScope?.containerSelector)) {
      throw new ProjectApiError('journey_identity_mismatch', 'Decision evidence does not match the selected step and viewport.');
    }

    const beforePath = observedPath(trace?.actualBeforeUrl);
    const afterPath = observedPath(trace?.actualAfterPathname);
    const previous = traces.get(step.stepNumber - 1);
    const before = step.stepNumber === 1
      ? vp.artifacts.find((artifact) => artifact.capturePhase === 'initial' && artifact.stepNumber === 0)
      : previous?.artifactId ? artifacts.get(previous.artifactId) : undefined;
    return {
      stepNumber: step.stepNumber,
      stepId: step.stepId,
      actionLabel: step.actionLabel,
      actionType: step.actionType,
      selector: step.selector,
      expected: {
        filename: step.filename,
        role: step.expectedRole,
        name: step.expectedAccessibleName,
        destination: fixtureRoute + step.expectedDestinationFilename,
        transition: step.expectedTransition,
      },
      trace: trace ? { ...trace, beforePath, afterPath, reason: trace.reason?.code ?? null } : null,
      decision: {
        scope: historical ? null : dp?.scope ?? step.decisionScope ?? null,
        scopeResolution: dp?.scope ?? null,
        status: dp?.status ?? 'not_evaluated',
        reason: historical ? 'historical_m1_receipt' : dp?.notEvaluatedReason?.code ?? (dp ? null : 'decision_evidence_missing'),
        eligibleChoiceCount: dp?.eligibleChoiceCount ?? null,
        index: dp?.decisionComplexityIndex ?? null,
        decisionPointId: dp?.decisionPointId ?? null,
        capturedAt: dp?.capturedAt ?? null,
        stateFingerprint: dp?.stateFingerprint ?? null,
        candidates: dp?.candidates ?? [],
      },
      beforeScreenshot: screenshot(before, Boolean(trace), step.stepNumber === 1 ? 'initial' : 'after_step',
        step.stepNumber - 1, beforePath, trace?.stateBeforeFingerprint ?? null),
      afterScreenshot: screenshot(trace?.artifactId ? artifacts.get(trace.artifactId) : undefined,
        Boolean(trace), 'after_step', step.stepNumber, afterPath, trace?.stateAfterFingerprint ?? null),
    };
  });

  const status = deriveReceiptLifecycleStatus(receipt);
  const unavailableReason = JourneyReasonCodeSchema.safeParse(vp.notEvaluatedReason?.split(':')[0]);
  return InteractiveJourneyReportSchema.parse({
    provenance: {
      ...receipt,
      viewportRunId: vp.viewportRunId,
      viewport: vp.viewport,
      viewportKey,
      status: status === 'completed' && inspected.integrityFailures.length ? 'partial' : status,
    },
    name: manifest.name,
    goal: manifest.goal,
    observed: {
      outcome: vp.overallStatus,
      taskCompleted: vp.taskCompleted,
      unavailableReason: unavailableReason.success ? unavailableReason.data : null,
      intentionalClickCount: vp.intentionalClickCount,
      attemptedActions: vp.attemptedActions,
      completedActions: vp.completedActions,
      unsuccessfulAttempts: vp.unsuccessfulAttempts,
      clickBudget: vp.clickBudget,
      totalDurationMs: vp.totalDurationMs,
      nonPaymentGuard: vp.goalVerification.nonPaymentGuardVerified ? 'verified' :
        vp.goalVerification.reason?.code === 'non_payment_guard_violated' ||
        vp.blockedMutationAttempts > 0 ? 'violated' : 'unverified',
      blockedMutationAttempts: vp.blockedMutationAttempts,
      goalVerification: { ...vp.goalVerification, actualPathname: observedPath(vp.goalVerification.actualPathname) },
      goalReason: vp.goalVerification.reason?.code ?? null,
      decisionComplexity: complexity,
      steps,
      integrityFailures,
    },
    interpretation: {
      isMeasuredFact: false,
      hasPolicyOrPassFailForce: false,
      notes: [
        peak
          ? `Consider whether the ${peak.eligibleChoiceCount} eligible alternatives at step ${peak.stepNumber} help shoppers distinguish their next action. Review labels and grouping alongside the captured evidence.`
          : 'Decision complexity is unavailable for this selection. Use the recorded evidence gaps to guide review.',
        'D is a Hick-inspired operational proxy for the number of eligible choices in the declared scope. Assess human cognitive load or reaction time with separate human research.',
        'Scripted duration measures browser automation. Measuring human task time requires participant observation.',
        `The ${vp.clickBudget.maxIntentionalClicks}-click budget is a configurable study target for this scripted journey. It gives no basis for a universal usability requirement or a globally optimal path.`,
        'Journey evidence contributes neither WCAG classifications nor results to the legacy 36-metric pass rate. CTA intent and approved CTA policies are evaluated separately.',
      ],
    },
  });
}

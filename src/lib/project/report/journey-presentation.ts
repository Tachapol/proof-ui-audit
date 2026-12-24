import type { InteractiveJourneyReport } from './journey-contract';

type Step = InteractiveJourneyReport['observed']['steps'][number];
export type ReportField = [label: string, value: string, href?: string];

const absent = 'Unavailable';
function display(value: string | number | boolean | null | undefined): string {
  if (value == null) return absent;
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return String(value);
}

export function journeySummary({ name, goal, provenance: p, observed: o }: InteractiveJourneyReport): ReportField[] {
  const { coverage, peakDecisionComplexity: peak } = o.decisionComplexity.observed;
  return [
    ['Journey', name],
    ['Goal', goal],
    ['Selected viewport', p.viewportKey],
    ['Task completed', display(o.taskCompleted)],
    ['Scripted outcome', o.outcome],
    ['Goal destination', display(o.goalVerification.actualPathname)],
    ['Intentional clicks', display(o.intentionalClickCount)],
    ['Actions attempted / completed / unsuccessful', `${o.attemptedActions.total} / ${o.completedActions.total} / ${o.unsuccessfulAttempts.length}`],
    ...o.unsuccessfulAttempts.map((attempt): ReportField => [
      `Unsuccessful step ${attempt.stepNumber}`, `${attempt.actionType} ${attempt.selector} · ${attempt.code}`,
    ]),
    ['Click budget (study target)', `${o.clickBudget.maxIntentionalClicks} · within budget ${display(o.clickBudget.withinBudget).toLowerCase()}`],
    ['Non-payment guard', o.nonPaymentGuard],
    ['Blocked mutation attempts', display(o.blockedMutationAttempts)],
    ['Total scripted automation duration', o.totalDurationMs === null ? absent : `${o.totalDurationMs} ms`],
    ['Decision-point coverage', `${coverage.evaluatedDecisionPoints} / ${coverage.plannedDecisionPoints} evaluated · ${coverage.collectedDecisionPoints} collected`],
    ['Peak observed decision complexity', peak ? `D = ${peak.decisionComplexityIndex} at step ${peak.stepNumber} (n = ${peak.eligibleChoiceCount})` : absent],
    ['Measurement availability', o.decisionComplexity.availability],
    ['Screenshot integrity failures in this viewport', display(o.integrityFailures.length)],
    ...o.integrityFailures.map((failure): ReportField => [
      `Screenshot ${failure.artifactId}`, `Step ${failure.stepNumber} · ${failure.code}`,
    ]),
    ['Project ID', p.projectId],
    ['Revision ID', p.revisionId],
    ['Run ID', p.runId],
    ['Viewport run ID', p.viewportRunId],
    ['Run lifecycle', p.status],
    ['Benchmark SHA-256', p.bundleSha256],
    ['Producer', `${p.runnerVersion} · ${p.contractVersion} · manifest ${p.manifestVersion}`],
    ['Completed at', p.completedAt],
    ...(o.goalReason || o.unavailableReason ? [['Outcome reason', display(o.unavailableReason ?? o.goalReason)] as ReportField] : []),
  ];
}

export function journeyStepFields(step: Step): ReportField[] {
  const { trace, expected, decision } = step;
  function shot(label: string, image: Step['beforeScreenshot']): ReportField {
    return image.href
      ? [label, `Verified · SHA-256 ${image.sha256}`, image.href]
      : [label, image.status];
  }
  return [
    ['Action', `${step.actionType} ${step.selector}`],
    ['Expected', `${expected.name} (${expected.role}) on ${expected.filename} → ${expected.destination}`],
    ['Expected state transition', expected.transition],
    ['Observed', trace
      ? `${trace.status} · ${display(trace.observedAccessibleName)} (${display(trace.observedRole)}) · ${display(trace.beforePath)} → ${display(trace.afterPath)}`
      : 'No recorded action trace'],
    ['Attempted / dispatched / completed', trace
      ? `${display(trace.actionAttempted)} / ${display(trace.actionDispatched)} / ${display(trace.actionCompleted)}` : absent],
    ...(trace?.reason ? [['Action outcome reason', trace.reason] as ReportField] : []),
    ['Required state preserved', display(trace?.statePreserved)],
    ['Before state fingerprint', display(trace?.stateBeforeFingerprint)],
    ['After state fingerprint', display(trace?.stateAfterFingerprint)],
    ['Served content SHA-256', display(trace?.servedContentSha256)],
    ['Scripted step duration', trace ? `${trace.durationMs} ms` : absent],
    shot(step.stepNumber === 1 ? 'Before screenshot (initial capture)' : 'Before screenshot (preceding step)', step.beforeScreenshot),
    shot('After screenshot', step.afterScreenshot),
    ['Decision scope', decision.scope ? `${decision.scope.label} · ${decision.scope.containerSelector}` : absent],
    ...(decision.scope ? [['Scope rationale', decision.scope.rationale] as ReportField] : []),
    ['Decision evidence', decision.status],
    ['Eligible choices (n)', display(decision.eligibleChoiceCount)],
    ['Decision complexity (D)', display(decision.index)],
    ...(decision.reason ? [['Unavailable reason', decision.reason] as ReportField] : []),
  ];
}

export function journeyChoices({ decision }: Step) {
  if (!decision.candidates.length && decision.reason !== 'zero_eligible_choices') return [];
  const groups = ['Included', 'Excluded in scope', 'Out of scope'] as const;
  return groups.map((label) => ({
    label,
    candidates: decision.candidates.filter((candidate) => {
      if (label === 'Included') return candidate.inclusionStatus === 'included';
      if (label === 'Excluded in scope') return candidate.inDecisionScope && candidate.inclusionStatus === 'excluded';
      return !candidate.inDecisionScope;
    }).map((candidate) => ({
      id: candidate.candidateId,
      text: `${candidate.accessibleName || 'Unnamed'} (${candidate.semanticRole}) · ${candidate.selector} · ${candidate.inclusionOrExclusionReason}`,
    })),
  }));
}

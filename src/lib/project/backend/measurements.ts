import type { ViewportExecution } from '@/lib/audit/browser';
import { buildChecklistSummary, summarizeChecklistItems, type DomCheckFinding } from '@/lib/checklist/aggregator';
import { CHECKLIST_METRICS, type ChecklistItemResult, type ChecklistSummary } from '@/lib/checklist/types';
import type { PilotMetricResult } from '@/lib/schema/pilot-metric';
import type { UXIssue, Viewport } from '@/lib/schema/ux-issue';
import type { Applicability } from '../ids';

export const desktop = { width: 1280, height: 800 };
export const mobile = { width: 320, height: 640 };

export interface PageMeasurements {
  executions: ViewportExecution[];
  issues: UXIssue[];
  metricResults: PilotMetricResult[];
  errors: string[];
  findings: Record<string, DomCheckFinding>;
  domError?: string;
  focusPending?: boolean;
}

export interface Measurement {
  viewport: Viewport;
  executionStatus: PilotMetricResult['executionStatus'];
  applicability: Applicability;
  reason?: string;
  outcome?: PilotMetricResult['outcome'] | 'fail';
  measurements?: PilotMetricResult['measurements'];
  limitations?: string[];
}

export type ProjectMetric = Omit<ChecklistItemResult, 'status'> & {
  status: ChecklistItemResult['status'] | 'notEvaluated';
  applicability: Applicability;
  measurements: Measurement[];
  occurrences: Pick<UXIssue, 'viewport' | 'status' | 'selector' | 'measured'>[];
};

export type ProjectSummary = Omit<ChecklistSummary, 'items' | 'pillars'> & {
  items: ProjectMetric[];
  pillars: (Omit<ChecklistSummary['pillars'][number], 'items'> & { items: ProjectMetric[] })[];
  totalNotEvaluated: number;
  executionErrors: string[];
};

export class PageMeasurementError extends Error {}

function sameViewport(a: Viewport, b: Viewport) {
  return a.width === b.width && a.height === b.height;
}

function browserMeasurement(input: PageMeasurements, id: string, viewport: Viewport): Measurement {
  const execution = input.executions.find((entry) => sameViewport(entry.viewport, viewport));
  const pilot = input.metricResults.find((entry) => entry.metricId === id && sameViewport(entry.viewport, viewport));
  const observations = input.issues.filter((issue) => issue.ruleId === id && sameViewport(issue.viewport, viewport));
  const outcome = observations.some((issue) => issue.status === 'candidateFail') ? 'fail' :
    observations.some((issue) => issue.status === 'needsReview') ? 'needsReview' : observations.length ? 'pass' : null;
  if (execution?.loaded && pilot) {
    const { executionStatus, applicability, reason, measurements, limitations, outcome } = pilot;
    if (executionStatus === 'completed' && applicability !== 'not_applicable' && (!outcome || !measurements.length)) {
      return { viewport, executionStatus: 'error', applicability, measurements, limitations, reason: 'Pilot outcome or measurements missing.' };
    }
    return { viewport, executionStatus, applicability, reason: reason || (executionStatus !== 'completed' ? 'Pilot measurement unavailable.' : undefined), measurements, limitations, outcome };
  }
  if (execution?.loaded && execution.completed.includes(id) && !execution.errors[id]) {
    if (outcome) return { viewport, outcome, executionStatus: 'completed', applicability: 'applicable' };
    if (execution.noCandidates.includes(id)) {
      return { viewport, executionStatus: 'skipped', applicability: 'not_applicable', reason: 'No matching candidates.' };
    }
  }
  const reason = execution?.errors[id] ?? execution?.error ?? (!execution ? input.errors[0] : undefined) ??
    (id === 'text-spacing' ? 'No complete text-spacing comparison was recorded.' : 'No measurement was recorded.');
  return { viewport, outcome: outcome === 'pass' ? null : outcome, executionStatus: observations.length ? 'partial' : 'error',
    applicability: observations.length ? 'applicable' : 'unknown', reason };
}

function assess(item: ChecklistItemResult, input: PageMeasurements): ProjectMetric {
  const id = item.id;
  const definition = CHECKLIST_METRICS.find((metric) => metric.id === id)!;
  const measurements: Measurement[] = [];
  const occurrences = input.issues.filter((issue) => issue.ruleId === id)
    .map(({ viewport, selector, measured, status }) => ({ viewport, selector, measured, status }));
  if (definition.source === 'dom-check') {
    const finding = input.findings[id];
    if (id === 'focus-visible' && input.focusPending && finding?.status === 'fail') {
      measurements.push({ viewport: desktop, executionStatus: 'partial', outcome: 'fail',
        applicability: 'applicable', reason: input.domError || 'Keyboard verification interrupted.' });
    } else if (!finding || (id === 'focus-visible' && input.focusPending)) {
      measurements.push({ viewport: desktop, executionStatus: 'error', applicability: 'unknown',
        reason: input.domError ?? 'DOM measurement missing.' });
    } else {
      measurements.push({ viewport: desktop, executionStatus: 'completed',
        outcome: finding.status === 'notApplicable' ? null : finding.status,
        applicability: finding.status === 'notApplicable' ? 'not_applicable' : 'applicable',
        reason: finding.status === 'notApplicable' ? finding.measuredSummary : undefined });
    }
  } else {
    for (const viewport of id === 'reflow' ? [mobile] : [desktop, mobile]) {
      measurements.push(browserMeasurement(input, id, viewport));
    }
  }

  const applicable = measurements.some((entry) => entry.applicability === 'applicable');
  const allExcluded = measurements.every((entry) => entry.applicability === 'not_applicable');
  const incomplete = measurements.some((entry) =>
    entry.applicability === 'unknown' || entry.executionStatus === 'error' || entry.executionStatus === 'partial' ||
    (entry.applicability !== 'not_applicable' && entry.executionStatus !== 'completed'));
  const reason = measurements.filter((entry) => entry.reason && (entry.executionStatus !== 'completed' ||
    entry.applicability === 'not_applicable'))
    .map((entry) => `${entry.viewport.width}px: ${entry.reason}`).join(' ');
  const viewport = measurements.map((entry) => `${entry.viewport.width}px`).join(' + ');
  const base = { ...item, viewport, measurements, occurrences };
  // A confirmed observation survives incomplete execution elsewhere.
  if (item.status === 'fail') return { ...base, applicability: 'applicable' };
  if (measurements.some((entry) => entry.outcome === 'needsReview')) {
    return { ...base, status: 'needsReview', applicability: 'applicable',
      measuredSummary: item.status === 'needsReview' ? item.measuredSummary : 'Measured result requires review.' };
  }
  if (allExcluded && !incomplete) return { ...base, status: 'notApplicable', applicability: 'not_applicable',
    measuredSummary: reason || 'No applicable measurement.', recommendation: 'No action required.' };
  if (incomplete || !applicable) {
    return { ...base, status: 'notEvaluated', applicability: applicable ? 'applicable' : 'unknown',
      measuredSummary: reason || 'Measurement unavailable.', recommendation: 'Repeat the unavailable checks.' };
  }
  return { ...base, applicability: 'applicable' };
}

export function summarizeProjectMeasurements(input: PageMeasurements): ProjectSummary {
  const executionErrors = [...new Set([
    ...input.errors, input.domError,
    ...input.metricResults.filter((entry) => entry.executionStatus === 'error').map((entry) => entry.reason),
    ...input.executions.flatMap((entry) => [entry.error, ...Object.values(entry.errors)]),
  ].filter((error): error is string => !!error))];
  const items = buildChecklistSummary(input.issues, input.findings).items.map((item) => assess(item, input));
  const evaluated = items.filter((item): item is ProjectMetric & ChecklistItemResult => item.status !== 'notEvaluated');
  if (!evaluated.some((item) => item.status !== 'notApplicable') || (!input.executions.some((entry) => entry.loaded) &&
      !items.some((item) => item.status === 'fail' || item.status === 'needsReview'))) {
    throw new PageMeasurementError(executionErrors.join(' ') || 'No usable browser measurements.');
  }
  const summary = summarizeChecklistItems(evaluated);
  const pillars = summary.pillars.map((pillar) => ({ ...pillar, items: items.filter((item) => item.pillar === pillar.id) }));
  return { ...summary, items, pillars, executionErrors, totalNotEvaluated: items.length - evaluated.length };
}

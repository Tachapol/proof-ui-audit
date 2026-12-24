import {
  fetchCaptureSets,
  fetchPolicyHistory,
  fetchProjects,
  IntentDashboardError,
  isArtifactBoundToObservation,
  isObservationBoundToScope,
  isSafeArtifactHref,
} from '@/lib/intent-dashboard/api';
import { isSafeJourneyArtifactUrl } from '@/lib/project-map/journey-api';
import type { ApiObservation } from '@/lib/intent-dashboard/types';
import type { AuditSelection } from '@/lib/project-map/api';
import type { DesignerEvaluationReport } from '@/lib/project/report/contract';
import type { ProjectWorkspaceDocument } from '@/lib/project/schema';

export {
  fetchCaptureSets,
  fetchPolicyHistory,
  fetchProjects,
  IntentDashboardError,
  isArtifactBoundToObservation,
  isObservationBoundToScope,
  isSafeArtifactHref,
};

export interface ProjectDetailResponse {
  project: ProjectWorkspaceDocument;
  auditSelection: AuditSelection;
}

export interface EvaluationReportQuery {
  projectId: string;
  revisionId?: string | null;
  jobId?: string | null;
  captureSetId?: string | null;
  policyVersion?: number | null;
  journeyRunId?: string | null;
  journeyViewport?: string | null;
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function sanitizeReportObservation(
  obs: ApiObservation,
  expectedScope: { projectId: string; revisionId: string; captureSetId: string },
  status: number,
): ApiObservation {
  if (!isObservationBoundToScope(obs, expectedScope)) {
    throw new IntentDashboardError(
      'Observation scope does not match the selected capture set.',
      status,
      'response_scope_mismatch',
    );
  }
  if (!obs.artifact) return obs;
  if (!isArtifactBoundToObservation(obs)) {
    return {
      ...obs,
      artifact: null,
      evaluationStatus: 'not_evaluated',
      color: obs.color
        ? { property: 'background-color', computed: obs.color.computed, normalized: null }
        : null,
      reason: {
        code: 'artifact_integrity_mismatch',
        detail: 'Artifact handle failed scope and same-origin validation.',
      },
    };
  }
  return obs;
}

function buildReportSearchParams(query: EvaluationReportQuery): URLSearchParams {
  const params = new URLSearchParams();
  if (query.revisionId) params.set('revisionId', query.revisionId);
  if (query.jobId) params.set('jobId', query.jobId);
  if (query.captureSetId) params.set('captureSetId', query.captureSetId);
  if (query.policyVersion !== null && query.policyVersion !== undefined) {
    params.set('policyVersion', String(query.policyVersion));
  }
  if (query.journeyRunId != null) params.set('journeyRunId', query.journeyRunId);
  if (query.journeyViewport != null) params.set('viewport', query.journeyViewport);
  return params;
}

export function buildReportExportHref(
  query: EvaluationReportQuery,
  format: 'json' | 'markdown',
): string {
  const params = buildReportSearchParams(query);
  params.set('format', format);
  if (format === 'json') params.set('download', '1');
  return `/api/projects/${encodeURIComponent(query.projectId)}/report?${params.toString()}`;
}

export async function fetchProjectDetail(
  projectId: string,
  signal?: AbortSignal,
): Promise<ProjectDetailResponse> {
  const url = `/api/projects/${encodeURIComponent(projectId)}`;
  const response = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    signal,
  });

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const errorObj = isPlainRecord(body) && isPlainRecord(body.error) ? body.error : undefined;
    const code = typeof errorObj?.code === 'string' ? errorObj.code : undefined;
    const message =
      typeof errorObj?.message === 'string'
        ? errorObj.message
        : `Request failed with status ${response.status}.`;
    throw new IntentDashboardError(message, response.status, code);
  }

  if (
    !isPlainRecord(body) ||
    !isPlainRecord(body.project) ||
    typeof body.project.projectId !== 'string' ||
    !isPlainRecord(body.auditSelection)
  ) {
    throw new IntentDashboardError(
      'The server returned a malformed project detail response.',
      response.status,
    );
  }

  if (body.project.projectId !== projectId) {
    throw new IntentDashboardError(
      'Project detail response does not match the selected project.',
      response.status,
      'response_scope_mismatch',
    );
  }

  return body as unknown as ProjectDetailResponse;
}

export async function fetchEvaluationReport(
  query: EvaluationReportQuery,
  signal?: AbortSignal,
): Promise<DesignerEvaluationReport> {
  const params = buildReportSearchParams(query);
  const qs = params.toString();
  const url = `/api/projects/${encodeURIComponent(query.projectId)}/report${qs ? `?${qs}` : ''}`;

  const response = await fetch(url, {
    method: 'GET',
    cache: 'no-store',
    credentials: 'same-origin',
    signal,
  });

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    const errorObj = isPlainRecord(body) && isPlainRecord(body.error) ? body.error : undefined;
    const code = typeof errorObj?.code === 'string' ? errorObj.code : undefined;
    const message =
      typeof errorObj?.message === 'string'
        ? errorObj.message
        : `Request failed with status ${response.status}.`;
    throw new IntentDashboardError(message, response.status, code);
  }

  if (
    !isPlainRecord(body) ||
    typeof body.contractVersion !== 'string' ||
    !isPlainRecord(body.project) ||
    !isPlainRecord(body.selection) ||
    !isPlainRecord(body.invariants) ||
    !isPlainRecord(body.executiveSummary) ||
    !isPlainRecord(body.projectMap) ||
    !isPlainRecord(body.pageAudit) ||
    !isPlainRecord(body.ctaIntent) ||
    !isPlainRecord(body.userJourneys) ||
    !Array.isArray(body.prioritizedRecommendations)
  ) {
    throw new IntentDashboardError(
      'The server returned a malformed evaluation report response.',
      response.status,
    );
  }

  const report = body as unknown as DesignerEvaluationReport;

  // Enforce strict scope binding on every pinned identifier.
  if (report.project.projectId !== query.projectId) {
    throw new IntentDashboardError(
      'Evaluation report does not match the requested project.',
      response.status,
      'response_scope_mismatch',
    );
  }
  if (query.revisionId && report.selection.revisionId !== query.revisionId) {
    throw new IntentDashboardError(
      'Evaluation report does not match the pinned revision.',
      response.status,
      'response_scope_mismatch',
    );
  }
  const expectedJobId = query.jobId ?? null;
  if (report.selection.jobId !== expectedJobId) {
    throw new IntentDashboardError(
      'Evaluation report does not match the selected audit job.',
      response.status,
      'response_scope_mismatch',
    );
  }
  const expectedCaptureSetId = query.captureSetId ?? null;
  if (report.selection.captureSetId !== expectedCaptureSetId) {
    throw new IntentDashboardError(
      'Evaluation report does not match the selected CTA capture set.',
      response.status,
      'response_scope_mismatch',
    );
  }
  const expectedPolicyVersion = query.policyVersion ?? null;
  if (report.selection.policyVersion !== expectedPolicyVersion) {
    throw new IntentDashboardError(
      'Evaluation report does not match the selected policy version.',
      response.status,
      'response_scope_mismatch',
    );
  }
  if (
    expectedPolicyVersion === null &&
    report.ctaIntent.evaluation?.viewports.some((vp) => vp.approved !== null)
  ) {
    throw new IntentDashboardError(
      'Evaluation report unexpectedly included approved policy outcomes in observed-only mode.',
      response.status,
      'response_scope_mismatch',
    );
  }
  if (
    report.invariants.hasCollapsedCompositeScore !== false ||
    report.invariants.ctaIntentIsWcagResult !== false ||
    report.invariants.constraintsOptimization !== false
  ) {
    throw new IntentDashboardError(
      'Evaluation report violated core read-only / non-collapsed invariants.',
      response.status,
      'response_scope_mismatch',
    );
  }

  const rawJourney = report.userJourneys.interactive;
  if (rawJourney !== undefined || query.journeyRunId != null || query.journeyViewport != null) {
    if (!rawJourney?.provenance || !rawJourney.observed || !Array.isArray(rawJourney.observed.steps)) {
      throw new IntentDashboardError('Interactive journey evidence is unavailable.', response.status, 'invalid_contract');
    }
    const journey = rawJourney;
    const scope = journey.provenance;
    if (scope.projectId !== query.projectId || scope.revisionId !== query.revisionId ||
      scope.runId !== query.journeyRunId || scope.viewportKey !== query.journeyViewport ||
      !scope.viewport || `${scope.viewport.width}x${scope.viewport.height}@${scope.viewport.deviceScaleFactor}` !== scope.viewportKey ||
      journey.observed.steps.some((step) =>
        [step.beforeScreenshot, step.afterScreenshot].some((shot) =>
          shot.status === 'verified'
            ? !shot.artifactId || !shot.href || !shot.sha256 ||
              !isSafeJourneyArtifactUrl(shot.href, { ...scope, artifactId: shot.artifactId })
            : shot.href !== null))) {
      throw new IntentDashboardError(
        'Interactive journey evidence does not match the requested scope.',
        response.status,
        'response_scope_mismatch',
      );
    }
  }

  // Sanitize artifact handles in both observations and evaluation viewport slots.
  if (expectedCaptureSetId !== null) {
    const scope = {
      projectId: report.project.projectId,
      revisionId: report.selection.revisionId,
      captureSetId: expectedCaptureSetId,
    };
    const observations = report.ctaIntent.observations.map((obs) =>
      sanitizeReportObservation(obs, scope, response.status),
    );
    const evaluation = report.ctaIntent.evaluation
      ? {
          ...report.ctaIntent.evaluation,
          viewports: report.ctaIntent.evaluation.viewports.map((vp) => ({
            ...vp,
            observed: {
              ...vp.observed,
              slots: vp.observed.slots.map((obs) =>
                sanitizeReportObservation(obs, scope, response.status),
              ),
            },
          })),
        }
      : null;

    return {
      ...report,
      ctaIntent: {
        ...report.ctaIntent,
        observations,
        evaluation,
      },
    };
  }

  return report;
}

import type {
  ApiCaptureSetResponse,
  IntentProjectSummary,
  M4PolicyVersion,
} from '@/lib/intent-dashboard/types';
import type { AuditSelection } from '@/lib/project-map/api';
import type { DesignerEvaluationReport } from '@/lib/project/report/contract';
import type { ProjectJobRecord } from '@/lib/project/schema';

export type LoadStatus = 'idle' | 'loading' | 'ready' | 'error';

export interface EvaluationReportState {
  projectsStatus: LoadStatus;
  projectsError: string | null;
  projects: IntentProjectSummary[];

  selectedProjectId: string;
  selectedRevisionId: string;
  revisionInput: string;

  detailSeq: number;
  detailStatus: LoadStatus;
  detailError: string | null;
  detailErrorCode: string | null;
  jobs: ProjectJobRecord[];
  auditSelection: AuditSelection | null;
  captureSets: ApiCaptureSetResponse[];
  policyVersions: M4PolicyVersion[];
  policyLatestVersion: number;

  selectedJobId: string | null;
  selectedCaptureSetId: string | null;
  selectedPolicyVersion: number | null;
  journeyRunId: string | null;
  journeyViewport: string | null;
  jobPinnedFromUrl: boolean;
  captureSetPinnedFromUrl: boolean;
  policyVersionPinnedFromUrl: boolean;

  reportSeq: number;
  reportStatus: LoadStatus;
  reportError: string | null;
  reportErrorCode: string | null;
  report: DesignerEvaluationReport | null;
}

export interface InitialEvaluationReportParams {
  projectId?: string;
  revisionId?: string;
  jobId?: string;
  captureSetId?: string;
  policyVersion?: number | null;
  journeyRunId?: string;
  journeyViewport?: string;
}

export function createInitialEvaluationReportState(
  initial: InitialEvaluationReportParams = {},
): EvaluationReportState {
  const hasJobPin = Boolean(initial.jobId);
  const hasCaptureSetPin = Boolean(initial.captureSetId);
  const hasPolicyPin = initial.policyVersion !== undefined && initial.policyVersion !== null;

  return {
    projectsStatus: 'idle',
    projectsError: null,
    projects: [],

    selectedProjectId: initial.projectId ?? '',
    selectedRevisionId: initial.revisionId ?? '',
    revisionInput: initial.revisionId ?? '',

    detailSeq: 0,
    detailStatus: 'idle',
    detailError: null,
    detailErrorCode: null,
    jobs: [],
    auditSelection: null,
    captureSets: [],
    policyVersions: [],
    policyLatestVersion: 0,

    selectedJobId: initial.jobId ?? null,
    selectedCaptureSetId: initial.captureSetId ?? null,
    // Never auto-select latestVersion; only explicit URL pin or user selection sets this.
    selectedPolicyVersion: hasPolicyPin ? initial.policyVersion! : null,
    journeyRunId: initial.journeyRunId ?? null,
    journeyViewport: initial.journeyViewport ?? null,
    jobPinnedFromUrl: hasJobPin,
    captureSetPinnedFromUrl: hasCaptureSetPin,
    policyVersionPinnedFromUrl: hasPolicyPin,

    reportSeq: 0,
    reportStatus: 'idle',
    reportError: null,
    reportErrorCode: null,
    report: null,
  };
}

export type EvaluationReportAction =
  | { type: 'projects_loading' }
  | { type: 'projects_loaded'; projects: IntentProjectSummary[] }
  | { type: 'projects_failed'; error: string }
  | { type: 'select_project'; projectId: string; revisionId: string }
  | { type: 'set_revision_input'; value: string }
  | { type: 'apply_revision'; revisionId: string }
  | { type: 'select_journey'; runId: string | null; viewport: string | null }
  | { type: 'select_job'; jobId: string | null }
  | { type: 'select_capture_set'; captureSetId: string | null }
  | { type: 'select_policy_version'; policyVersion: number | null }
  | { type: 'detail_loading'; seq: number }
  | {
      type: 'detail_loaded';
      seq: number;
      projectId: string;
      revisionId: string;
      jobs: ProjectJobRecord[];
      auditSelection: AuditSelection;
      captureSets: ApiCaptureSetResponse[];
      policyVersions: M4PolicyVersion[];
      policyLatestVersion: number;
    }
  | {
      type: 'detail_failed';
      seq: number;
      projectId: string;
      revisionId: string;
      error: string;
      code?: string;
    }
  | { type: 'report_loading'; seq: number }
  | {
      type: 'report_loaded';
      seq: number;
      projectId: string;
      revisionId: string;
      jobId: string | null;
      captureSetId: string | null;
      policyVersion: number | null;
      journeyRunId?: string | null;
      journeyViewport?: string | null;
      report: DesignerEvaluationReport;
    }
  | {
      type: 'report_failed';
      seq: number;
      projectId: string;
      revisionId: string;
      jobId: string | null;
      captureSetId: string | null;
      policyVersion: number | null;
      journeyRunId?: string | null;
      journeyViewport?: string | null;
      error: string;
      code?: string;
    };

function pickDefaultCaptureSet(captureSets: ApiCaptureSetResponse[]): string | null {
  const completed = captureSets.find((cs) => cs.status === 'completed');
  if (completed) return completed.captureSetId;
  const partial = captureSets.find((cs) => cs.status === 'partial');
  if (partial) return partial.captureSetId;
  const failedPublished = captureSets.find(
    (cs) => cs.status === 'failed' && cs.observations.length > 0,
  );
  if (failedPublished) return failedPublished.captureSetId;
  return null;
}

export function evaluationReportReducer(
  state: EvaluationReportState,
  action: EvaluationReportAction,
): EvaluationReportState {
  switch (action.type) {
    case 'projects_loading':
      return { ...state, projectsStatus: 'loading', projectsError: null };

    case 'projects_loaded': {
      const next: EvaluationReportState = {
        ...state,
        projectsStatus: 'ready',
        projectsError: null,
        projects: action.projects,
      };
      if (!state.selectedProjectId && action.projects.length > 0) {
        const first = action.projects[0];
        next.selectedProjectId = first.projectId;
        next.selectedRevisionId = first.revisionId;
        next.revisionInput = first.revisionId;
      } else if (state.selectedProjectId && !state.selectedRevisionId) {
        const match = action.projects.find((p) => p.projectId === state.selectedProjectId);
        if (match) {
          next.selectedRevisionId = match.revisionId;
          next.revisionInput = match.revisionId;
        }
      }
      return next;
    }

    case 'projects_failed':
      return { ...state, projectsStatus: 'error', projectsError: action.error };

    case 'select_project':
      if (action.projectId === state.selectedProjectId) return state;
      return {
        ...state,
        selectedProjectId: action.projectId,
        selectedRevisionId: action.revisionId,
        revisionInput: action.revisionId,
        detailStatus: 'idle',
        detailError: null,
        detailErrorCode: null,
        jobs: [],
        auditSelection: null,
        captureSets: [],
        policyVersions: [],
        policyLatestVersion: 0,
        selectedJobId: null,
        selectedCaptureSetId: null,
        journeyRunId: null,
        journeyViewport: null,
        selectedPolicyVersion: null,
        jobPinnedFromUrl: false,
        captureSetPinnedFromUrl: false,
        policyVersionPinnedFromUrl: false,
        reportStatus: 'idle',
        reportError: null,
        reportErrorCode: null,
        report: null,
      };

    case 'set_revision_input':
      return { ...state, revisionInput: action.value };

    case 'apply_revision': {
      const trimmed = action.revisionId.trim();
      if (!trimmed) return state;
      if (trimmed === state.selectedRevisionId) {
        return { ...state, revisionInput: trimmed };
      }
      return {
        ...state,
        selectedRevisionId: trimmed,
        revisionInput: trimmed,
        detailStatus: 'idle',
        detailError: null,
        detailErrorCode: null,
        jobs: [],
        auditSelection: null,
        captureSets: [],
        selectedJobId: null,
        selectedCaptureSetId: null,
        journeyRunId: null,
        journeyViewport: null,
        jobPinnedFromUrl: false,
        captureSetPinnedFromUrl: false,
        reportStatus: 'idle',
        reportError: null,
        reportErrorCode: null,
        report: null,
      };
    }

    case 'select_journey':
      if (state.journeyRunId === action.runId && state.journeyViewport === action.viewport) return state;
      return {
        ...state,
        journeyRunId: action.runId,
        journeyViewport: action.viewport,
        reportStatus: 'idle',
        reportError: null,
        reportErrorCode: null,
        report: null,
      };

    case 'select_job':
      return {
        ...state,
        selectedJobId: action.jobId,
        jobPinnedFromUrl: true,
        reportStatus: 'idle',
        reportError: null,
        reportErrorCode: null,
        report: null,
      };

    case 'select_capture_set':
      return {
        ...state,
        selectedCaptureSetId: action.captureSetId,
        captureSetPinnedFromUrl: true,
        reportStatus: 'idle',
        reportError: null,
        reportErrorCode: null,
        report: null,
      };

    case 'select_policy_version':
      return {
        ...state,
        selectedPolicyVersion: action.policyVersion,
        policyVersionPinnedFromUrl: true,
        reportStatus: 'idle',
        reportError: null,
        reportErrorCode: null,
        report: null,
      };

    case 'detail_loading':
      return {
        ...state,
        detailSeq: action.seq,
        detailStatus: 'loading',
        detailError: null,
        detailErrorCode: null,
      };

    case 'detail_loaded': {
      if (
        action.seq !== state.detailSeq ||
        action.projectId !== state.selectedProjectId ||
        action.revisionId !== state.selectedRevisionId
      ) {
        return state;
      }

      // Preserve authoritative URL pins; only pick defaults when unpinned and unset.
      let nextJobId = state.selectedJobId;
      if (!state.jobPinnedFromUrl && nextJobId === null) {
        nextJobId = action.auditSelection.defaultJobId ?? null;
      }

      let nextCaptureSetId = state.selectedCaptureSetId;
      if (!state.captureSetPinnedFromUrl && nextCaptureSetId === null) {
        nextCaptureSetId = pickDefaultCaptureSet(action.captureSets);
      }

      // Policy version is NEVER auto-selected from policyLatestVersion.
      return {
        ...state,
        detailStatus: 'ready',
        detailError: null,
        detailErrorCode: null,
        jobs: action.jobs,
        auditSelection: action.auditSelection,
        captureSets: action.captureSets,
        policyVersions: action.policyVersions,
        policyLatestVersion: action.policyLatestVersion,
        selectedJobId: nextJobId,
        selectedCaptureSetId: nextCaptureSetId,
      };
    }

    case 'detail_failed':
      if (
        action.seq !== state.detailSeq ||
        action.projectId !== state.selectedProjectId ||
        action.revisionId !== state.selectedRevisionId
      ) {
        return state;
      }
      return {
        ...state,
        detailStatus: 'error',
        detailError: action.error,
        detailErrorCode: action.code ?? null,
        jobs: [],
        auditSelection: null,
        captureSets: [],
      };

    case 'report_loading':
      return {
        ...state,
        reportSeq: action.seq,
        reportStatus: 'loading',
        reportError: null,
        reportErrorCode: null,
      };

    case 'report_loaded':
      if (
        action.seq !== state.reportSeq ||
        action.projectId !== state.selectedProjectId ||
        action.revisionId !== state.selectedRevisionId ||
        action.jobId !== state.selectedJobId ||
        action.captureSetId !== state.selectedCaptureSetId ||
        action.policyVersion !== state.selectedPolicyVersion ||
        (action.journeyRunId ?? null) !== state.journeyRunId ||
        (action.journeyViewport ?? null) !== state.journeyViewport
      ) {
        return state;
      }
      return {
        ...state,
        reportStatus: 'ready',
        reportError: null,
        reportErrorCode: null,
        report: action.report,
      };

    case 'report_failed':
      if (
        action.seq !== state.reportSeq ||
        action.projectId !== state.selectedProjectId ||
        action.revisionId !== state.selectedRevisionId ||
        action.jobId !== state.selectedJobId ||
        action.captureSetId !== state.selectedCaptureSetId ||
        action.policyVersion !== state.selectedPolicyVersion ||
        (action.journeyRunId ?? null) !== state.journeyRunId ||
        (action.journeyViewport ?? null) !== state.journeyViewport
      ) {
        return state;
      }
      return {
        ...state,
        reportStatus: 'error',
        reportError: action.error,
        reportErrorCode: action.code ?? null,
        report: null,
      };
  }
}

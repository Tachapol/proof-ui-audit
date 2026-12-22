import { isArtifactBoundToObservation, isObservationBoundToScope } from './api';
import type {
  ApiCaptureSetResponse,
  ApiObservation,
  IntentEvaluationResponse,
  IntentProjectSummary,
  ObservedColorToken,
  StatusFilter,
  ViewportEvaluation,
  ViewportFilter,
} from './types';

export interface IntentDashboardState {
  projects: IntentProjectSummary[];
  projectsStatus: 'idle' | 'loading' | 'ready' | 'error';
  projectsError: string | null;

  selectedProjectId: string;
  selectedRevisionId: string;
  revisionInput: string;

  captureSets: ApiCaptureSetResponse[];
  captureSetsState: 'idle' | 'loading' | 'empty' | 'available' | 'error';
  captureSetsError: string | null;
  captureSetsErrorCode: string | null;
  captureSetsSeq: number;

  selectedCaptureSetId: string;
  captureSetPinned: boolean;

  detailStatus: 'idle' | 'loading' | 'ready' | 'error';
  detailError: string | null;
  detailErrorCode: string | null;
  detailSeq: number;
  captureSet: ApiCaptureSetResponse | null;
  evaluation: IntentEvaluationResponse | null;

  viewportFilter: ViewportFilter;
  pageFilter: string;
  statusFilter: StatusFilter;
}

export type IntentDashboardAction =
  | { type: 'projects_loading' }
  | { type: 'projects_loaded'; projects: IntentProjectSummary[] }
  | { type: 'projects_failed'; error: string }
  | { type: 'select_project'; projectId: string; revisionId: string }
  | { type: 'set_revision_input'; value: string }
  | { type: 'apply_revision'; revisionId: string }
  | { type: 'capture_sets_loading'; seq: number }
  | {
      type: 'capture_sets_loaded';
      seq: number;
      projectId: string;
      revisionId: string;
      captureSets: ApiCaptureSetResponse[];
    }
  | {
      type: 'capture_sets_failed';
      seq: number;
      projectId: string;
      revisionId: string;
      error: string;
      code?: string;
    }
  | { type: 'select_capture_set'; captureSetId: string }
  | { type: 'detail_loading'; seq: number }
  | {
      type: 'detail_loaded';
      seq: number;
      projectId: string;
      revisionId: string;
      captureSetId: string;
      captureSet: ApiCaptureSetResponse;
      evaluation: IntentEvaluationResponse | null;
    }
  | {
      type: 'detail_failed';
      seq: number;
      projectId: string;
      revisionId: string;
      captureSetId: string;
      error: string;
      code?: string;
    }
  | { type: 'set_viewport_filter'; filter: ViewportFilter }
  | { type: 'set_page_filter'; route: string }
  | { type: 'set_status_filter'; filter: StatusFilter };

export function createInitialIntentDashboardState(initial?: {
  projectId?: string;
  revisionId?: string;
  captureSetId?: string;
  viewportFilter?: ViewportFilter;
  pageFilter?: string;
}): IntentDashboardState {
  const projectId = initial?.projectId?.trim() ?? '';
  const revision = initial?.revisionId?.trim() ?? '';
  const captureSetId = initial?.captureSetId?.trim() ?? '';
  return {
    projects: [],
    projectsStatus: 'idle',
    projectsError: null,
    selectedProjectId: projectId,
    selectedRevisionId: revision,
    revisionInput: revision,
    captureSets: [],
    captureSetsState: 'idle',
    captureSetsError: null,
    captureSetsErrorCode: null,
    captureSetsSeq: 0,
    selectedCaptureSetId: captureSetId,
    captureSetPinned: captureSetId.length > 0,
    detailStatus: 'idle',
    detailError: null,
    detailErrorCode: null,
    detailSeq: 0,
    captureSet: null,
    evaluation: null,
    viewportFilter: initial?.viewportFilter ?? 'all',
    pageFilter: initial?.pageFilter ?? 'all',
    statusFilter: 'all',
  };
}

export function intentDashboardReducer(
  state: IntentDashboardState,
  action: IntentDashboardAction,
): IntentDashboardState {
  switch (action.type) {
    case 'projects_loading':
      return { ...state, projectsStatus: 'loading', projectsError: null };

    case 'projects_loaded': {
      const selectedProject =
        action.projects.find((p) => p.projectId === state.selectedProjectId) ??
        (state.selectedProjectId ? null : action.projects[0] ?? null);
      const nextProjectId = state.selectedProjectId || selectedProject?.projectId || '';
      const nextRevisionId =
        state.selectedRevisionId || (selectedProject ? selectedProject.revisionId : '');
      return {
        ...state,
        projects: action.projects,
        projectsStatus: 'ready',
        projectsError: null,
        selectedProjectId: nextProjectId,
        selectedRevisionId: nextRevisionId,
        revisionInput: state.revisionInput || nextRevisionId,
      };
    }

    case 'projects_failed':
      return {
        ...state,
        projectsStatus: 'error',
        projectsError: action.error,
      };

    case 'select_project':
      if (
        action.projectId === state.selectedProjectId &&
        action.revisionId === state.selectedRevisionId
      ) {
        return state;
      }
      return {
        ...state,
        selectedProjectId: action.projectId,
        selectedRevisionId: action.revisionId,
        revisionInput: action.revisionId,
        captureSets: [],
        captureSetsState: 'idle',
        captureSetsError: null,
        captureSetsErrorCode: null,
        selectedCaptureSetId: '',
        captureSetPinned: false,
        detailStatus: 'idle',
        detailError: null,
        detailErrorCode: null,
        captureSet: null,
        evaluation: null,
        pageFilter: 'all',
      };

    case 'set_revision_input':
      return { ...state, revisionInput: action.value };

    case 'apply_revision': {
      const trimmed = action.revisionId.trim();
      if (trimmed === state.selectedRevisionId) {
        return {
          ...state,
          revisionInput: trimmed,
        };
      }
      return {
        ...state,
        selectedRevisionId: trimmed,
        revisionInput: trimmed,
        captureSets: [],
        captureSetsState: 'idle',
        captureSetsError: null,
        captureSetsErrorCode: null,
        selectedCaptureSetId: '',
        captureSetPinned: false,
        detailStatus: 'idle',
        detailError: null,
        detailErrorCode: null,
        captureSet: null,
        evaluation: null,
        pageFilter: 'all',
      };
    }

    case 'capture_sets_loading':
      return {
        ...state,
        captureSetsSeq: action.seq,
        captureSetsState: 'loading',
        captureSetsError: null,
        captureSetsErrorCode: null,
      };

    case 'capture_sets_loaded': {
      if (
        action.seq !== state.captureSetsSeq ||
        action.projectId !== state.selectedProjectId ||
        action.revisionId !== state.selectedRevisionId
      ) {
        return state;
      }
      const listMatchesScope = action.captureSets.every(
        (item) =>
          item.projectId === state.selectedProjectId &&
          item.revisionId === state.selectedRevisionId,
      );
      if (!listMatchesScope) {
        return {
          ...state,
          captureSets: [],
          captureSetsState: 'error',
          captureSetsError:
            'Capture set list response did not match the selected project and revision.',
          captureSetsErrorCode: 'response_scope_mismatch',
        };
      }

      if (state.selectedCaptureSetId) {
        const presentInList = action.captureSets.some(
          (item) => item.captureSetId === state.selectedCaptureSetId,
        );
        const listState = action.captureSets.length === 0 ? 'empty' : 'available';
        if (!presentInList && state.detailStatus === 'ready') {
          return {
            ...state,
            captureSets: action.captureSets,
            captureSetsState: listState,
            captureSetsError: null,
            captureSetsErrorCode: null,
            detailStatus: 'error',
            detailError: `Pinned capture set ${state.selectedCaptureSetId} is no longer available for revision ${state.selectedRevisionId}.`,
            detailErrorCode: 'not_found',
            captureSet: null,
            evaluation: null,
          };
        }
        return {
          ...state,
          captureSets: action.captureSets,
          captureSetsState: listState,
          captureSetsError: null,
          captureSetsErrorCode: null,
        };
      }

      if (action.captureSets.length === 0) {
        return {
          ...state,
          captureSets: [],
          captureSetsState: 'empty',
          captureSetsError: null,
          captureSetsErrorCode: null,
          selectedCaptureSetId: '',
          captureSetPinned: false,
          detailStatus: 'idle',
          detailError: null,
          detailErrorCode: null,
          captureSet: null,
          evaluation: null,
          pageFilter: 'all',
        };
      }
      return {
        ...state,
        captureSets: action.captureSets,
        captureSetsState: 'available',
        captureSetsError: null,
        captureSetsErrorCode: null,
        selectedCaptureSetId: action.captureSets[0].captureSetId,
        captureSetPinned: false,
        detailStatus: 'idle',
        detailError: null,
        detailErrorCode: null,
        captureSet: null,
        evaluation: null,
        pageFilter: 'all',
      };
    }

    case 'capture_sets_failed': {
      if (
        action.seq !== state.captureSetsSeq ||
        action.projectId !== state.selectedProjectId ||
        action.revisionId !== state.selectedRevisionId
      ) {
        return state;
      }
      return {
        ...state,
        captureSets: [],
        captureSetsState: 'error',
        captureSetsError: action.error,
        captureSetsErrorCode: action.code ?? null,
        ...(state.selectedCaptureSetId
          ? {}
          : {
              detailStatus: 'idle' as const,
              detailError: null,
              detailErrorCode: null,
              captureSet: null,
              evaluation: null,
            }),
      };
    }

    case 'select_capture_set':
      if (action.captureSetId === state.selectedCaptureSetId && state.captureSetPinned) {
        return state;
      }
      return {
        ...state,
        selectedCaptureSetId: action.captureSetId,
        captureSetPinned: action.captureSetId.length > 0,
        detailStatus: 'idle',
        detailError: null,
        detailErrorCode: null,
        captureSet: null,
        evaluation: null,
        pageFilter: 'all',
      };

    case 'detail_loading':
      return {
        ...state,
        detailSeq: action.seq,
        detailStatus: 'loading',
        detailError: null,
        detailErrorCode: null,
        captureSet: null,
        evaluation: null,
      };

    case 'detail_loaded': {
      if (
        action.seq !== state.detailSeq ||
        action.projectId !== state.selectedProjectId ||
        action.revisionId !== state.selectedRevisionId ||
        action.captureSetId !== state.selectedCaptureSetId
      ) {
        return state;
      }
      const expectedScope = {
        projectId: state.selectedProjectId,
        revisionId: state.selectedRevisionId,
        captureSetId: state.selectedCaptureSetId,
      };
      const detailMatchesScope =
        action.captureSet.projectId === expectedScope.projectId &&
        action.captureSet.revisionId === expectedScope.revisionId &&
        action.captureSet.captureSetId === expectedScope.captureSetId &&
        action.captureSet.observations.every(
          (obs) => isObservationBoundToScope(obs, expectedScope) && isArtifactBoundToObservation(obs),
        );
      const evaluationMatchesScope =
        action.evaluation === null ||
        (action.evaluation.projectId === expectedScope.projectId &&
          action.evaluation.revisionId === expectedScope.revisionId &&
          action.evaluation.captureSetId === expectedScope.captureSetId &&
          action.evaluation.policyVersion === null &&
          action.evaluation.policyStatus === null &&
          action.evaluation.viewports.every(
            (vp) =>
              vp.approved === null &&
              vp.observed.slots.every(
                (slot) =>
                  isObservationBoundToScope(slot, expectedScope) && isArtifactBoundToObservation(slot),
              ),
          ));
      if (!detailMatchesScope || !evaluationMatchesScope) {
        return {
          ...state,
          detailStatus: 'error',
          detailError: `Rejected mismatched evidence response for capture set ${state.selectedCaptureSetId}.`,
          detailErrorCode: 'response_scope_mismatch',
          captureSet: null,
          evaluation: null,
        };
      }
      return {
        ...state,
        detailStatus: 'ready',
        detailError: null,
        detailErrorCode: null,
        captureSet: action.captureSet,
        evaluation: action.evaluation,
      };
    }

    case 'detail_failed': {
      if (
        action.seq !== state.detailSeq ||
        action.projectId !== state.selectedProjectId ||
        action.revisionId !== state.selectedRevisionId ||
        action.captureSetId !== state.selectedCaptureSetId
      ) {
        return state;
      }
      return {
        ...state,
        detailStatus: 'error',
        detailError: action.error,
        detailErrorCode: action.code ?? null,
        captureSet: null,
        evaluation: null,
      };
    }

    case 'set_viewport_filter':
      return { ...state, viewportFilter: action.filter };

    case 'set_page_filter':
      return { ...state, pageFilter: action.route };

    case 'set_status_filter':
      return { ...state, statusFilter: action.filter };
  }
}

export function viewportKeyOf(vp: {
  width: number;
  height: number;
  deviceScaleFactor: number;
}): string {
  return `${vp.width}x${vp.height}@${vp.deviceScaleFactor}`;
}

export function availableRoutes(
  captureSet: ApiCaptureSetResponse | null,
  evaluation: IntentEvaluationResponse | null,
): string[] {
  const routes = new Set<string>();
  for (const obs of captureSet?.observations ?? []) routes.add(obs.route);
  for (const exc of evaluation?.excludedSlots ?? []) routes.add(exc.route);
  return [...routes].sort();
}

export function filterObservations(
  observations: ApiObservation[],
  filters: {
    viewportFilter: ViewportFilter;
    pageFilter: string;
    statusFilter: StatusFilter;
  },
): ApiObservation[] {
  return observations.filter((obs) => {
    if (
      filters.viewportFilter !== 'all' &&
      viewportKeyOf(obs.viewport) !== filters.viewportFilter
    ) {
      return false;
    }
    if (filters.pageFilter !== 'all' && obs.route !== filters.pageFilter) {
      return false;
    }
    if (filters.statusFilter !== 'all' && obs.evaluationStatus !== filters.statusFilter) {
      return false;
    }
    return true;
  });
}

export function filterViewportEvaluations(
  viewports: ViewportEvaluation[],
  viewportFilter: ViewportFilter,
): ViewportEvaluation[] {
  if (viewportFilter === 'all') return viewports;
  return viewports.filter((vp) => vp.viewportKey === viewportFilter);
}

export function extractObservedTokens(observations: ApiObservation[]): ObservedColorToken[] {
  const groups = new Map<string, ObservedColorToken>();
  for (const obs of observations) {
    if (!obs.color) continue;
    const isVerified = obs.evaluationStatus === 'verified' && Boolean(obs.color.normalized);
    const key = isVerified
      ? `verified:${obs.color.normalized}`
      : `diagnostic:${obs.color.computed}`;
    const existing = groups.get(key);
    const occurrence = {
      observationId: obs.observationId,
      route: obs.route,
      viewportKey: viewportKeyOf(obs.viewport),
      accessibleName: obs.element?.accessibleName ?? null,
      browserRole: obs.classification?.browserRole ?? null,
      workflowAction: obs.classification?.workflowAction ?? null,
    };
    if (existing) {
      existing.occurrences.push(occurrence);
    } else {
      groups.set(key, {
        key,
        normalized: isVerified ? obs.color.normalized : null,
        computed: obs.color.computed,
        property: obs.color.property,
        verified: isVerified,
        occurrences: [occurrence],
      });
    }
  }
  return [...groups.values()].sort((a, b) => {
    if (a.verified !== b.verified) return a.verified ? -1 : 1;
    return (a.normalized ?? a.computed).localeCompare(b.normalized ?? b.computed);
  });
}

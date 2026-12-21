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
  const revision = initial?.revisionId ?? '';
  return {
    projects: [],
    projectsStatus: 'idle',
    projectsError: null,
    selectedProjectId: initial?.projectId ?? '',
    selectedRevisionId: revision,
    revisionInput: revision,
    captureSets: [],
    captureSetsState: 'idle',
    captureSetsError: null,
    captureSetsErrorCode: null,
    captureSetsSeq: 0,
    selectedCaptureSetId: initial?.captureSetId ?? '',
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
      return {
        ...state,
        selectedRevisionId: trimmed,
        revisionInput: trimmed,
        captureSets: [],
        captureSetsState: 'idle',
        captureSetsError: null,
        captureSetsErrorCode: null,
        selectedCaptureSetId: '',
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
      if (action.captureSets.length === 0) {
        return {
          ...state,
          captureSets: [],
          captureSetsState: 'empty',
          captureSetsError: null,
          captureSetsErrorCode: null,
          selectedCaptureSetId: '',
          detailStatus: 'idle',
          detailError: null,
          detailErrorCode: null,
          captureSet: null,
          evaluation: null,
          pageFilter: 'all',
        };
      }
      const keepsSelection = action.captureSets.some(
        (item) => item.captureSetId === state.selectedCaptureSetId,
      );
      const nextSelectedId = keepsSelection
        ? state.selectedCaptureSetId
        : action.captureSets[0].captureSetId;
      return {
        ...state,
        captureSets: action.captureSets,
        captureSetsState: 'available',
        captureSetsError: null,
        captureSetsErrorCode: null,
        selectedCaptureSetId: nextSelectedId,
        ...(keepsSelection
          ? {}
          : {
              detailStatus: 'idle' as const,
              detailError: null,
              detailErrorCode: null,
              captureSet: null,
              evaluation: null,
              pageFilter: 'all',
            }),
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
        detailStatus: 'idle',
        detailError: null,
        detailErrorCode: null,
        captureSet: null,
        evaluation: null,
      };
    }

    case 'select_capture_set':
      if (action.captureSetId === state.selectedCaptureSetId) return state;
      return {
        ...state,
        selectedCaptureSetId: action.captureSetId,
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

import { isArtifactBoundToObservation, isObservationBoundToScope } from './api';
import type {
  ApiCaptureSetResponse,
  ApiObservation,
  IntentProjectSummary,
  M4IntentEvaluationResponse,
  M4PolicyVersion,
  M4ViewportEvaluation,
  ObservedColorToken,
  OwnerSessionStatus,
  StatusFilter,
  ViewportFilter,
} from './types';

export interface ApprovalNotice {
  policyVersion: number;
  action: M4PolicyVersion['action'];
  decidedBy: string;
  decidedAt: string;
}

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
  evaluation: M4IntentEvaluationResponse | null;

  ownerSessionStatus: 'idle' | 'loading' | 'ready' | 'error';
  ownerSession: OwnerSessionStatus | null;
  ownerSessionError: string | null;
  ownerSessionErrorCode: string | null;

  policyHistoryStatus: 'idle' | 'loading' | 'ready' | 'error';
  policyHistoryError: string | null;
  policyHistoryErrorCode: string | null;
  policyHistorySeq: number;
  policyLatestVersion: number;
  policyVersions: M4PolicyVersion[];
  selectedPolicyVersion: number | null;
  lastApprovalNotice: ApprovalNotice | null;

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
      policyVersion?: number | null;
      captureSet: ApiCaptureSetResponse;
      evaluation: M4IntentEvaluationResponse | null;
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
  | { type: 'owner_session_loading' }
  | { type: 'owner_session_loaded'; status: OwnerSessionStatus }
  | { type: 'owner_session_failed'; error: string; code?: string }
  | { type: 'owner_session_signed_out' }
  | { type: 'policy_history_loading'; seq: number }
  | {
      type: 'policy_history_loaded';
      seq: number;
      projectId: string;
      latestVersion: number;
      versions: M4PolicyVersion[];
    }
  | {
      type: 'policy_history_failed';
      seq: number;
      projectId: string;
      error: string;
      code?: string;
    }
  | { type: 'select_policy_version'; policyVersion: number | null }
  | { type: 'approval_succeeded'; decision: M4PolicyVersion }
  | { type: 'dismiss_approval_notice' }
  | { type: 'set_viewport_filter'; filter: ViewportFilter }
  | { type: 'set_page_filter'; route: string }
  | { type: 'set_status_filter'; filter: StatusFilter };

export function createInitialIntentDashboardState(initial?: {
  projectId?: string;
  revisionId?: string;
  captureSetId?: string;
  policyVersion?: number | null;
  viewportFilter?: ViewportFilter;
  pageFilter?: string;
}): IntentDashboardState {
  const projectId = initial?.projectId?.trim() ?? '';
  const revision = initial?.revisionId?.trim() ?? '';
  const captureSetId = initial?.captureSetId?.trim() ?? '';
  const policyVersion =
    typeof initial?.policyVersion === 'number' &&
    Number.isSafeInteger(initial.policyVersion) &&
    initial.policyVersion >= 1
      ? initial.policyVersion
      : null;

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
    ownerSessionStatus: 'idle',
    ownerSession: null,
    ownerSessionError: null,
    ownerSessionErrorCode: null,
    policyHistoryStatus: 'idle',
    policyHistoryError: null,
    policyHistoryErrorCode: null,
    policyHistorySeq: 0,
    policyLatestVersion: 0,
    policyVersions: [],
    selectedPolicyVersion: policyVersion,
    lastApprovalNotice: null,
    viewportFilter: initial?.viewportFilter ?? 'all',
    pageFilter: initial?.pageFilter ?? 'all',
    statusFilter: 'all',
  };
}

function mergePolicyVersions(
  existing: M4PolicyVersion[],
  incoming: M4PolicyVersion,
): M4PolicyVersion[] {
  const byVersion = new Map<number, M4PolicyVersion>();
  for (const item of existing) byVersion.set(item.policyVersion, item);
  byVersion.set(incoming.policyVersion, incoming);
  return [...byVersion.values()].sort((a, b) => a.policyVersion - b.policyVersion);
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
        policyHistoryStatus: 'idle',
        policyHistoryError: null,
        policyHistoryErrorCode: null,
        policyLatestVersion: 0,
        policyVersions: [],
        selectedPolicyVersion: null,
        lastApprovalNotice: null,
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
      const requestedPolicyVersion =
        action.policyVersion === undefined ? state.selectedPolicyVersion : action.policyVersion;
      if (
        action.seq !== state.detailSeq ||
        action.projectId !== state.selectedProjectId ||
        action.revisionId !== state.selectedRevisionId ||
        action.captureSetId !== state.selectedCaptureSetId ||
        requestedPolicyVersion !== state.selectedPolicyVersion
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
      const evaluationPolicyMatches =
        action.evaluation === null ||
        (requestedPolicyVersion === null
          ? action.evaluation.policyVersion === null &&
            action.evaluation.policyStatus === null &&
            action.evaluation.viewports.every((vp) => vp.approved === null)
          : action.evaluation.policyVersion === requestedPolicyVersion &&
            action.evaluation.viewports.every(
              (vp) => vp.approved === null || vp.approved.policyVersion === requestedPolicyVersion,
            ));
      const evaluationMatchesScope =
        action.evaluation === null ||
        (action.evaluation.projectId === expectedScope.projectId &&
          action.evaluation.revisionId === expectedScope.revisionId &&
          action.evaluation.captureSetId === expectedScope.captureSetId &&
          evaluationPolicyMatches &&
          action.evaluation.viewports.every((vp) =>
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

    case 'owner_session_loading':
      return {
        ...state,
        ownerSessionStatus: 'loading',
        ownerSessionError: null,
        ownerSessionErrorCode: null,
      };

    case 'owner_session_loaded':
      return {
        ...state,
        ownerSessionStatus: 'ready',
        ownerSession: action.status,
        ownerSessionError: null,
        ownerSessionErrorCode: null,
      };

    case 'owner_session_failed':
      return {
        ...state,
        ownerSessionStatus: 'error',
        ownerSessionError: action.error,
        ownerSessionErrorCode: action.code ?? null,
      };

    case 'owner_session_signed_out':
      return {
        ...state,
        ownerSession: state.ownerSession ? { ...state.ownerSession, session: null } : null,
      };

    case 'policy_history_loading':
      return {
        ...state,
        policyHistorySeq: action.seq,
        policyHistoryStatus: 'loading',
        policyHistoryError: null,
        policyHistoryErrorCode: null,
      };

    case 'policy_history_loaded': {
      if (
        action.seq !== state.policyHistorySeq ||
        action.projectId !== state.selectedProjectId
      ) {
        return state;
      }
      const versions = [...action.versions].sort((a, b) => a.policyVersion - b.policyVersion);
      return {
        ...state,
        policyHistoryStatus: 'ready',
        policyHistoryError: null,
        policyHistoryErrorCode: null,
        policyLatestVersion: action.latestVersion,
        policyVersions: versions,
      };
    }

    case 'policy_history_failed': {
      if (
        action.seq !== state.policyHistorySeq ||
        action.projectId !== state.selectedProjectId
      ) {
        return state;
      }
      return {
        ...state,
        policyHistoryStatus: 'error',
        policyHistoryError: action.error,
        policyHistoryErrorCode: action.code ?? null,
      };
    }

    case 'select_policy_version':
      if (action.policyVersion === state.selectedPolicyVersion) return state;
      return {
        ...state,
        selectedPolicyVersion: action.policyVersion,
        detailStatus: state.selectedCaptureSetId ? 'idle' : state.detailStatus,
        detailError: null,
        detailErrorCode: null,
        evaluation: null,
      };

    case 'approval_succeeded': {
      const merged = mergePolicyVersions(state.policyVersions, action.decision);
      const latest = Math.max(state.policyLatestVersion, action.decision.policyVersion);
      return {
        ...state,
        policyHistoryStatus: 'ready',
        policyHistoryError: null,
        policyHistoryErrorCode: null,
        policyLatestVersion: latest,
        policyVersions: merged,
        selectedPolicyVersion: action.decision.policyVersion,
        lastApprovalNotice: {
          policyVersion: action.decision.policyVersion,
          action: action.decision.action,
          decidedBy: action.decision.decidedBy,
          decidedAt: action.decision.decidedAt,
        },
        detailStatus: state.selectedCaptureSetId ? 'idle' : state.detailStatus,
        detailError: null,
        detailErrorCode: null,
        evaluation: null,
      };
    }

    case 'dismiss_approval_notice':
      return { ...state, lastApprovalNotice: null };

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
  evaluation: M4IntentEvaluationResponse | null,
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
  viewports: M4ViewportEvaluation[],
  viewportFilter: ViewportFilter,
): M4ViewportEvaluation[] {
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

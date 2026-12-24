import type { ProjectGraph } from '@/lib/project';
import type {
  ApiJourneyEvaluationResponse,
  ApiJourneyManifestResponse,
  ApiJourneyRunResponse,
  ApiJourneyStepArtifact,
  ApiViewportJourneyRun,
  DecisionComplexityPerStepSummary,
  DecisionPointEvidence,
  JourneyIntegrityFailure,
  JourneyReason,
  JourneyStepTraceRecord,
} from '@/lib/project/journey/contract';
import {
  isEvaluationBoundToScope,
  isPublishedCompletedRun,
  isRunBoundToScope,
} from './journey-api';

const JOURNEY_CONTRACT_VERSION_M1 = 'proofui.user-journey/1.0.0' as const;

export interface JourneyDashboardState {
  projectId: string;
  revisionId: string;

  manifests: ApiJourneyManifestResponse[];
  manifestsStatus: 'idle' | 'loading' | 'ready' | 'error';
  manifestsError: string | null;

  runs: ApiJourneyRunResponse[];
  runsStatus: 'idle' | 'loading' | 'empty' | 'available' | 'error';
  runsError: string | null;
  runsErrorCode: string | null;
  runsSeq: number;

  selectedRunId: string;
  runPinned: boolean;
  selectedViewportKey: string;
  viewportPinned: boolean;
  overlayEnabled: boolean;
  selectedStepNumber: number | null;

  detailStatus: 'idle' | 'loading' | 'ready' | 'error';
  detailError: string | null;
  detailErrorCode: string | null;
  detailSeq: number;
  runDetail: ApiJourneyRunResponse | null;
  evaluation: ApiJourneyEvaluationResponse | null;
}

export type JourneyDashboardAction =
  | {
      type: 'reset_scope';
      projectId: string;
      revisionId: string;
      initialRunId?: string;
      initialViewportKey?: string;
    }
  | { type: 'manifests_loading'; projectId: string; revisionId: string }
  | {
      type: 'manifests_loaded';
      projectId: string;
      revisionId: string;
      manifests: ApiJourneyManifestResponse[];
    }
  | {
      type: 'manifests_failed';
      projectId: string;
      revisionId: string;
      error: string;
    }
  | { type: 'runs_loading'; seq: number; projectId: string; revisionId: string }
  | {
      type: 'runs_loaded';
      seq: number;
      projectId: string;
      revisionId: string;
      runs: ApiJourneyRunResponse[];
    }
  | {
      type: 'runs_failed';
      seq: number;
      projectId: string;
      revisionId: string;
      error: string;
      code?: string;
    }
  | { type: 'select_run'; runId: string }
  | { type: 'select_viewport'; viewportKey: string }
  | { type: 'set_overlay_enabled'; enabled: boolean }
  | { type: 'select_step'; stepNumber: number | null }
  | {
      type: 'detail_loading';
      seq: number;
      projectId: string;
      revisionId: string;
      runId: string;
    }
  | {
      type: 'detail_loaded';
      seq: number;
      projectId: string;
      revisionId: string;
      runId: string;
      run: ApiJourneyRunResponse;
      evaluation: ApiJourneyEvaluationResponse | null;
    }
  | {
      type: 'detail_failed';
      seq: number;
      projectId: string;
      revisionId: string;
      runId: string;
      error: string;
      code?: string;
    };

export function createInitialJourneyState(initial: {
  projectId: string;
  revisionId: string;
  initialRunId?: string;
  initialViewportKey?: string;
}): JourneyDashboardState {
  const runId = initial.initialRunId?.trim() ?? '';
  const viewportKey = initial.initialViewportKey?.trim() ?? '';
  return {
    projectId: initial.projectId,
    revisionId: initial.revisionId,
    manifests: [],
    manifestsStatus: 'idle',
    manifestsError: null,
    runs: [],
    runsStatus: 'idle',
    runsError: null,
    runsErrorCode: null,
    runsSeq: 0,
    selectedRunId: runId,
    runPinned: runId.length > 0,
    selectedViewportKey: viewportKey,
    viewportPinned: viewportKey.length > 0,
    overlayEnabled: runId.length > 0,
    selectedStepNumber: null,
    detailStatus: 'idle',
    detailError: null,
    detailErrorCode: null,
    detailSeq: 0,
    runDetail: null,
    evaluation: null,
  };
}

function sortRunsNewestFirst(runs: ApiJourneyRunResponse[]): ApiJourneyRunResponse[] {
  return [...runs].sort((a, b) => {
    const aTime = a.completedAt ?? a.createdAt ?? '';
    const bTime = b.completedAt ?? b.createdAt ?? '';
    const cmp = bTime.localeCompare(aTime);
    if (cmp !== 0) return cmp;
    return b.runId.localeCompare(a.runId);
  });
}

function pickDefaultViewportKey(
  run: ApiJourneyRunResponse,
  state: JourneyDashboardState,
): string {
  if (state.viewportPinned && state.selectedViewportKey) {
    // Never silently substitute another viewport when the user pinned one.
    return state.selectedViewportKey;
  }
  if (
    state.selectedViewportKey &&
    run.viewportRuns.some((vp) => vp.viewportKey === state.selectedViewportKey)
  ) {
    return state.selectedViewportKey;
  }
  return run.viewportRuns[0]?.viewportKey ?? state.selectedViewportKey;
}

export function journeyDashboardReducer(
  state: JourneyDashboardState,
  action: JourneyDashboardAction,
): JourneyDashboardState {
  switch (action.type) {
    case 'reset_scope': {
      const next = createInitialJourneyState({
        projectId: action.projectId,
        revisionId: action.revisionId,
        initialRunId: action.initialRunId,
        initialViewportKey: action.initialViewportKey,
      });
      return {
        ...next,
        runsSeq: state.runsSeq + 1,
        detailSeq: state.detailSeq + 1,
      };
    }

    case 'manifests_loading':
      if (action.projectId !== state.projectId || action.revisionId !== state.revisionId) {
        return state;
      }
      return { ...state, manifestsStatus: 'loading', manifestsError: null };

    case 'manifests_loaded':
      if (action.projectId !== state.projectId || action.revisionId !== state.revisionId) {
        return state;
      }
      return {
        ...state,
        manifests: action.manifests,
        manifestsStatus: 'ready',
        manifestsError: null,
      };

    case 'manifests_failed':
      if (action.projectId !== state.projectId || action.revisionId !== state.revisionId) {
        return state;
      }
      return {
        ...state,
        manifestsStatus: 'error',
        manifestsError: action.error,
      };

    case 'runs_loading':
      if (action.projectId !== state.projectId || action.revisionId !== state.revisionId) {
        return state;
      }
      return {
        ...state,
        runsSeq: action.seq,
        runsStatus: 'loading',
        runsError: null,
        runsErrorCode: null,
      };

    case 'runs_loaded': {
      if (
        action.seq !== state.runsSeq ||
        action.projectId !== state.projectId ||
        action.revisionId !== state.revisionId
      ) {
        return state;
      }
      const allBound = action.runs.every((run) =>
        isRunBoundToScope(run, {
          projectId: state.projectId,
          revisionId: state.revisionId,
        }),
      );
      if (!allBound) {
        return {
          ...state,
          runs: [],
          runsStatus: 'error',
          runsError:
            'Journey run list response contained data outside the selected project and revision.',
          runsErrorCode: 'response_scope_mismatch',
          detailStatus: 'error',
          detailError:
            'Rejected journey run list response because ownership scope did not match.',
          detailErrorCode: 'response_scope_mismatch',
          runDetail: null,
          evaluation: null,
        };
      }

      const sorted = sortRunsNewestFirst(action.runs);
      const runsStatus = sorted.length === 0 ? 'empty' : 'available';

      // Preserve pinned or explicitly selected run strictly — never substitute another run.
      if (state.selectedRunId) {
        const stillPresent = sorted.some((r) => r.runId === state.selectedRunId);
        if (!stillPresent && state.detailStatus === 'ready') {
          return {
            ...state,
            runs: sorted,
            runsStatus,
            runsError: null,
            runsErrorCode: null,
            detailStatus: 'error',
            detailError: `Selected journey run ${state.selectedRunId} is no longer available for revision ${state.revisionId}.`,
            detailErrorCode: 'not_found',
            runDetail: null,
            evaluation: null,
          };
        }
        return {
          ...state,
          runs: sorted,
          runsStatus,
          runsError: null,
          runsErrorCode: null,
        };
      }

      if (state.runPinned || sorted.length === 0) {
        return {
          ...state,
          runs: sorted,
          runsStatus,
          runsError: null,
          runsErrorCode: null,
          runDetail: null,
          evaluation: null,
          detailStatus: 'idle',
          detailError: null,
          detailErrorCode: null,
        };
      }

      // Unpinned initial load: choose the newest completed published run (do not auto-enable overlay).
      const preferred = sorted.find(isPublishedCompletedRun);
      if (!preferred) {
        return {
          ...state,
          runs: sorted,
          runsStatus,
          runsError: null,
          runsErrorCode: null,
        };
      }
      return {
        ...state,
        runs: sorted,
        runsStatus,
        runsError: null,
        runsErrorCode: null,
        selectedRunId: preferred.runId,
        selectedViewportKey: pickDefaultViewportKey(preferred, state),
        detailStatus: 'idle',
        detailError: null,
        detailErrorCode: null,
        runDetail: null,
        evaluation: null,
      };
    }

    case 'runs_failed': {
      if (
        action.seq !== state.runsSeq ||
        action.projectId !== state.projectId ||
        action.revisionId !== state.revisionId
      ) {
        return state;
      }
      return {
        ...state,
        runs: [],
        runsStatus: 'error',
        runsError: action.error,
        runsErrorCode: action.code ?? null,
      };
    }

    case 'select_run': {
      const nextRunId = action.runId.trim();
      if (nextRunId === state.selectedRunId && state.runPinned) {
        return nextRunId && !state.overlayEnabled
          ? { ...state, overlayEnabled: true }
          : state;
      }
      return {
        ...state,
        selectedRunId: nextRunId,
        runPinned: true,
        overlayEnabled: nextRunId.length > 0,
        selectedStepNumber: null,
        detailStatus: nextRunId ? 'idle' : 'idle',
        detailError: null,
        detailErrorCode: null,
        runDetail: null,
        evaluation: null,
      };
    }

    case 'select_viewport': {
      const vp = action.viewportKey.trim();
      if (!vp) return state;
      return {
        ...state,
        selectedViewportKey: vp,
        viewportPinned: true,
      };
    }

    case 'set_overlay_enabled':
      return { ...state, overlayEnabled: action.enabled };

    case 'select_step':
      return { ...state, selectedStepNumber: action.stepNumber };

    case 'detail_loading':
      if (
        action.projectId !== state.projectId ||
        action.revisionId !== state.revisionId ||
        action.runId !== state.selectedRunId
      ) {
        return state;
      }
      return {
        ...state,
        detailSeq: action.seq,
        detailStatus: 'loading',
        detailError: null,
        detailErrorCode: null,
        runDetail: null,
        evaluation: null,
      };

    case 'detail_loaded': {
      if (
        action.seq !== state.detailSeq ||
        action.projectId !== state.projectId ||
        action.revisionId !== state.revisionId ||
        action.runId !== state.selectedRunId
      ) {
        return state;
      }
      const runBound = isRunBoundToScope(action.run, {
        projectId: state.projectId,
        revisionId: state.revisionId,
        runId: state.selectedRunId,
      });
      const evalBound =
        action.evaluation === null ||
        isEvaluationBoundToScope(action.evaluation, action.run);
      if (!runBound || !evalBound) {
        return {
          ...state,
          detailStatus: 'error',
          detailError: `Rejected mismatched journey evidence response for run ${state.selectedRunId}.`,
          detailErrorCode: 'response_scope_mismatch',
          runDetail: null,
          evaluation: null,
        };
      }
      return {
        ...state,
        detailStatus: 'ready',
        detailError: null,
        detailErrorCode: null,
        runDetail: action.run,
        evaluation: action.evaluation,
        selectedViewportKey: pickDefaultViewportKey(action.run, state),
      };
    }

    case 'detail_failed': {
      if (
        action.seq !== state.detailSeq ||
        action.projectId !== state.projectId ||
        action.revisionId !== state.revisionId ||
        action.runId !== state.selectedRunId
      ) {
        return state;
      }
      return {
        ...state,
        detailStatus: 'error',
        detailError: action.error,
        detailErrorCode: action.code ?? null,
        runDetail: null,
        evaluation: null,
      };
    }
  }
}

export type JourneyTransitionKind = 'same_page_state' | 'route_navigation' | 'unresolved';

export interface JourneyOverlayStep {
  stepNumber: number;
  stepId: string;
  actionLabel: string;
  actionType: JourneyStepTraceRecord['actionType'];
  selector: string;
  intentionalActionNumber: number | null;
  sourcePageId: string;
  destinationPageId: string | null;
  transitionKind: JourneyTransitionKind;
  stateChanged: boolean;
  status: JourneyStepTraceRecord['status'];
  reason: JourneyReason | null;
  trace: JourneyStepTraceRecord;
  decisionSummary: DecisionComplexityPerStepSummary | null;
  decisionPoint: DecisionPointEvidence | null;
  beforeArtifact: ApiJourneyStepArtifact | null;
  afterArtifact: ApiJourneyStepArtifact | null;
  integrityFailures: JourneyIntegrityFailure[];
}

export type JourneyOverlayModel =
  | {
      status: 'viewport_unavailable';
      runId: string;
      revisionId: string;
      requestedViewportKey: string;
      availableViewports: string[];
    }
  | {
      status: 'ready';
      runId: string;
      revisionId: string;
      projectId: string;
      journeyId: string;
      viewportKey: string;
      viewportRun: ApiViewportJourneyRun;
      evaluationViewport: ApiJourneyEvaluationResponse['observed']['viewports'][number] | null;
      historicalM1Receipt: boolean;
      startPageId: string | null;
      goalPageId: string | null;
      steps: JourneyOverlayStep[];
      routeEdges: JourneyOverlayStep[];
      samePageStepsByPageId: Map<string, JourneyOverlayStep[]>;
      stepsByPageId: Map<string, JourneyOverlayStep[]>;
    };

function normalizePathname(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const withoutQuery = raw.split('?')[0]?.split('#')[0]?.trim();
  if (!withoutQuery) return null;
  return withoutQuery.startsWith('/') ? withoutQuery : `/${withoutQuery}`;
}

function basename(pathname: string): string {
  const parts = pathname.split('/').filter(Boolean);
  return parts[parts.length - 1] ?? '';
}

function resolvePageIdForPathname(
  graph: ProjectGraph,
  pathname: string | null | undefined,
): string | null {
  const norm = normalizePathname(pathname);
  if (!norm) return null;

  // 1. Exact routePath match
  const exactRoute = graph.pages.find((p) => normalizePathname(p.routePath) === norm);
  if (exactRoute) return exactRoute.pageId;

  // 2. Canonical filename match against basename (e.g. /fixtures/ecommerce-bench/cart.html -> cart.html)
  const file = basename(norm);
  if (!file) return null;
  const filenameMatch = graph.pages.find(
    (p) =>
      p.canonicalFilename === file ||
      (p.routePath && basename(normalizePathname(p.routePath) ?? '') === file),
  );
  return filenameMatch?.pageId ?? null;
}

export function deriveJourneyOverlayModel(input: {
  graph: ProjectGraph;
  manifest?: ApiJourneyManifestResponse;
  runDetail: ApiJourneyRunResponse;
  evaluation: ApiJourneyEvaluationResponse | null;
  viewportKey: string;
}): JourneyOverlayModel {
  const { graph, manifest, runDetail, evaluation, viewportKey } = input;
  const availableViewports = runDetail.viewportRuns.map((vp) => vp.viewportKey);
  const resolvedKey = viewportKey || availableViewports[0] || '';
  const viewportRun = runDetail.viewportRuns.find((vp) => vp.viewportKey === resolvedKey);

  if (!viewportRun) {
    return {
      status: 'viewport_unavailable',
      runId: runDetail.runId,
      revisionId: runDetail.revisionId,
      requestedViewportKey: resolvedKey || '(none)',
      availableViewports,
    };
  }

  const evaluationViewport =
    evaluation?.observed.viewports.find(
      (ev) =>
        ev.viewportRunId === viewportRun.viewportRunId &&
        ev.viewportKey === viewportRun.viewportKey,
    ) ?? null;

  const historicalM1Receipt =
    runDetail.contractVersion === JOURNEY_CONTRACT_VERSION_M1 ||
    viewportRun.decisionComplexity.availability === 'historical_m1_not_collected';

  const integrityFailuresForViewport = runDetail.integrityFailures.filter(
    (f) => f.viewportRunId === viewportRun.viewportRunId,
  );
  const failedArtifactIds = new Set(integrityFailuresForViewport.map((f) => f.artifactId));

  const verifiedArtifactById = new Map<string, ApiJourneyStepArtifact>();
  const verifiedInitialArtifact = viewportRun.artifacts.find(
    (a) =>
      a.viewportRunId === viewportRun.viewportRunId &&
      a.stepNumber === 0 &&
      a.capturePhase === 'initial' &&
      !failedArtifactIds.has(a.artifactId),
  ) ?? null;
  for (const artifact of viewportRun.artifacts) {
    if (
      artifact.viewportRunId === viewportRun.viewportRunId &&
      !failedArtifactIds.has(artifact.artifactId)
    ) {
      verifiedArtifactById.set(artifact.artifactId, artifact);
    }
  }

  const sortedTraces = [...viewportRun.stepTraces].sort(
    (a, b) => a.stepNumber - b.stepNumber,
  );

  let intentionalCounter = 0;
  let prevCompletedArtifact: ApiJourneyStepArtifact | null = verifiedInitialArtifact;

  const steps: JourneyOverlayStep[] = sortedTraces.map((trace) => {
    const manifestStep = manifest?.steps.find((ms) => ms.stepId === trace.stepId);
    const isIntentionalAction = trace.countsAsIntentionalClick || trace.actionDispatched;
    const intentionalActionNumber = isIntentionalAction ? ++intentionalCounter : null;

    const sourcePageId =
      graph.pages.find((p) => p.pageId === trace.expectedPageId)?.pageId ??
      resolvePageIdForPathname(graph, trace.expectedFilename) ??
      trace.expectedPageId;

    const destinationPageId = resolvePageIdForPathname(
      graph,
      trace.actualAfterPathname,
    );

    let transitionKind: JourneyTransitionKind;
    if (destinationPageId && destinationPageId === sourcePageId) {
      transitionKind = 'same_page_state';
    } else if (destinationPageId && destinationPageId !== sourcePageId) {
      transitionKind = 'route_navigation';
    } else if (manifestStep && !manifestStep.expectsNavigation && trace.status === 'passed') {
      transitionKind = 'same_page_state';
    } else {
      transitionKind = 'unresolved';
    }

    const stateChanged = Boolean(
      trace.stateBeforeFingerprint &&
        trace.stateAfterFingerprint &&
        trace.stateBeforeFingerprint !== trace.stateAfterFingerprint,
    );

    const decisionSummary =
      viewportRun.decisionComplexity.observed.perStep.find(
        (s) => s.stepNumber === trace.stepNumber && s.stepId === trace.stepId,
      ) ?? null;

    // Never reconstruct decision-point evidence for historical M1 receipts.
    const decisionPoint = historicalM1Receipt
      ? null
      : (trace.decisionPoint ??
          evaluationViewport?.decisionPoints.find(
            (dp) => dp.stepNumber === trace.stepNumber && dp.stepId === trace.stepId,
          ) ??
          null);

    const stepIntegrityFailures = integrityFailuresForViewport.filter(
      (f) =>
        f.stepNumber === trace.stepNumber ||
        (trace.artifactId !== null && f.artifactId === trace.artifactId),
    );

    const afterArtifact =
      trace.artifactId && !failedArtifactIds.has(trace.artifactId)
        ? (verifiedArtifactById.get(trace.artifactId) ?? null)
        : null;

    const beforeArtifact = prevCompletedArtifact;
    prevCompletedArtifact = trace.actionCompleted && afterArtifact ? afterArtifact : null;

    return {
      stepNumber: trace.stepNumber,
      stepId: trace.stepId,
      actionLabel: trace.actionLabel,
      actionType: trace.actionType,
      selector: trace.selector,
      intentionalActionNumber,
      sourcePageId,
      destinationPageId,
      transitionKind,
      stateChanged,
      status: trace.status,
      reason: trace.reason,
      trace,
      decisionSummary,
      decisionPoint,
      beforeArtifact,
      afterArtifact,
      integrityFailures: stepIntegrityFailures,
    };
  });

  const routeEdges = steps.filter((s) => s.transitionKind === 'route_navigation');
  const samePageStepsByPageId = new Map<string, JourneyOverlayStep[]>();
  const stepsByPageId = new Map<string, JourneyOverlayStep[]>();

  for (const step of steps) {
    const existingForPage = stepsByPageId.get(step.sourcePageId) ?? [];
    existingForPage.push(step);
    stepsByPageId.set(step.sourcePageId, existingForPage);

    if (step.transitionKind === 'same_page_state') {
      const sameList = samePageStepsByPageId.get(step.sourcePageId) ?? [];
      sameList.push(step);
      samePageStepsByPageId.set(step.sourcePageId, sameList);
    }
  }

  const startPageId =
    (manifest?.startPageId &&
      graph.pages.find((p) => p.pageId === manifest.startPageId)?.pageId) ??
    resolvePageIdForPathname(graph, viewportRun.startUrl) ??
    steps[0]?.sourcePageId ??
    null;

  const goalPageId =
    viewportRun.goalVerification.evaluated && viewportRun.goalVerification.destinationPageId
      ? (graph.pages.find((p) => p.pageId === viewportRun.goalVerification.destinationPageId)
          ?.pageId ??
        resolvePageIdForPathname(graph, viewportRun.goalVerification.actualPathname) ??
        null)
      : null;

  return {
    status: 'ready',
    runId: runDetail.runId,
    revisionId: runDetail.revisionId,
    projectId: runDetail.projectId,
    journeyId: runDetail.journeyId,
    viewportKey: viewportRun.viewportKey,
    viewportRun,
    evaluationViewport,
    historicalM1Receipt,
    startPageId,
    goalPageId,
    steps,
    routeEdges,
    samePageStepsByPageId,
    stepsByPageId,
  };
}

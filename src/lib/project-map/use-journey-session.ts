'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  getJourneyEvaluation,
  getJourneyManifests,
  getJourneyRun,
  getJourneyRuns,
  isPublishedCompletedRun,
  JourneyRequestError,
} from './journey-api';
import {
  createInitialJourneyState,
  journeyDashboardReducer,
  type JourneyDashboardState,
} from './journey-state';

const errorText = (error: unknown) =>
  error instanceof Error ? error.message : 'The journey request failed.';

const errorCode = (error: unknown) =>
  error instanceof JourneyRequestError ? error.code : undefined;

function syncJourneyUrlParams(runId: string, viewportKey: string) {
  try {
    const url = new URL(window.location.href);
    if (runId) url.searchParams.set('journeyRun', runId);
    else url.searchParams.delete('journeyRun');
    if (runId && viewportKey) url.searchParams.set('viewport', viewportKey);
    else url.searchParams.delete('viewport');
    window.history.replaceState(null, '', url);
  } catch {
    // Ignore restricted history environments
  }
}

export interface JourneySessionController {
  state: JourneyDashboardState;
  selectRun: (runId: string) => void;
  selectViewport: (viewportKey: string) => void;
  setOverlayEnabled: (enabled: boolean) => void;
  selectStep: (stepNumber: number | null) => void;
  refresh: () => void;
}

export function useJourneySession(input: {
  projectId: string;
  revisionId: string;
  initialRunId?: string;
  initialViewportKey?: string;
}): JourneySessionController {
  const { projectId, revisionId, initialRunId, initialViewportKey } = input;
  const [state, dispatch] = useReducer(
    journeyDashboardReducer,
    { projectId, revisionId, initialRunId, initialViewportKey },
    createInitialJourneyState,
  );
  const [reloadNonce, setReloadNonce] = useState(0);
  const runsSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const mountedScopeRef = useRef(`${projectId}:${revisionId}`);

  // Reset cleanly when project or revision changes.
  useEffect(() => {
    const nextScope = `${projectId}:${revisionId}`;
    if (mountedScopeRef.current !== nextScope) {
      mountedScopeRef.current = nextScope;
      dispatch({
        type: 'reset_scope',
        projectId,
        revisionId,
        initialRunId,
        initialViewportKey,
      });
    }
  }, [projectId, revisionId, initialRunId, initialViewportKey]);

  // Keep journey URL parameters aligned with explicit user selection.
  useEffect(() => {
    if (state.runPinned) {
      syncJourneyUrlParams(state.selectedRunId, state.selectedViewportKey);
    }
  }, [state.runPinned, state.selectedRunId, state.selectedViewportKey]);

  // Load manifests and runs list for the selected (projectId, revisionId).
  useEffect(() => {
    if (!projectId || !revisionId) return;
    const controller = new AbortController();
    const { signal } = controller;
    const seq = ++runsSeqRef.current;

    dispatch({ type: 'manifests_loading', projectId, revisionId });
    dispatch({ type: 'runs_loading', seq, projectId, revisionId });

    getJourneyManifests(projectId, revisionId, signal)
      .then((manifests) => {
        if (!signal.aborted) {
          dispatch({ type: 'manifests_loaded', projectId, revisionId, manifests });
        }
      })
      .catch((error: unknown) => {
        if (!signal.aborted) {
          dispatch({
            type: 'manifests_failed',
            projectId,
            revisionId,
            error: errorText(error),
          });
        }
      });

    getJourneyRuns(projectId, revisionId, signal)
      .then((res) => {
        if (!signal.aborted) {
          dispatch({
            type: 'runs_loaded',
            seq,
            projectId,
            revisionId,
            runs: res.runs,
          });
        }
      })
      .catch((error: unknown) => {
        if (!signal.aborted) {
          dispatch({
            type: 'runs_failed',
            seq,
            projectId,
            revisionId,
            error: errorText(error),
            code: errorCode(error),
          });
        }
      });

    return () => controller.abort();
  }, [projectId, revisionId, reloadNonce]);

  // Load full run detail and dedicated read-only evaluation for selectedRunId.
  const selectedRunId = state.selectedRunId;
  useEffect(() => {
    if (!projectId || !revisionId || !selectedRunId) return;
    const controller = new AbortController();
    const { signal } = controller;
    const seq = ++detailSeqRef.current;

    dispatch({ type: 'detail_loading', seq, projectId, revisionId, runId: selectedRunId });

    async function loadDetail() {
      try {
        const run = await getJourneyRun(projectId, revisionId, selectedRunId, signal);
        if (signal.aborted) return;

        let evaluation = null;
        if (isPublishedCompletedRun(run)) {
          try {
            evaluation = await getJourneyEvaluation(projectId, revisionId, selectedRunId, signal);
          } catch (evalError) {
            if (signal.aborted) return;
            // Re-throw scope/contract/integrity errors rather than silently masking them.
            if (
              evalError instanceof JourneyRequestError &&
              (evalError.code === 'response_scope_mismatch' ||
                evalError.code === 'invalid_contract' ||
                evalError.status === 404 ||
                evalError.status === 422)
            ) {
              throw evalError;
            }
            evaluation = null;
          }
        }

        if (!signal.aborted) {
          dispatch({
            type: 'detail_loaded',
            seq,
            projectId,
            revisionId,
            runId: selectedRunId,
            run,
            evaluation,
          });
        }
      } catch (error) {
        if (!signal.aborted) {
          dispatch({
            type: 'detail_failed',
            seq,
            projectId,
            revisionId,
            runId: selectedRunId,
            error: errorText(error),
            code: errorCode(error),
          });
        }
      }
    }

    void loadDetail();
    return () => controller.abort();
  }, [projectId, revisionId, selectedRunId, reloadNonce]);

  const selectRun = useCallback((runId: string) => {
    dispatch({ type: 'select_run', runId });
  }, []);

  const selectViewport = useCallback((viewportKey: string) => {
    dispatch({ type: 'select_viewport', viewportKey });
  }, []);

  const setOverlayEnabled = useCallback((enabled: boolean) => {
    dispatch({ type: 'set_overlay_enabled', enabled });
  }, []);

  const selectStep = useCallback((stepNumber: number | null) => {
    dispatch({ type: 'select_step', stepNumber });
  }, []);

  const refresh = useCallback(() => {
    setReloadNonce((n) => n + 1);
  }, []);

  return {
    state,
    selectRun,
    selectViewport,
    setOverlayEnabled,
    selectStep,
    refresh,
  };
}

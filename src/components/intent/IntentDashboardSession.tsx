'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  fetchCaptureSetDetail,
  fetchCaptureSets,
  fetchIntentEvaluation,
  fetchProjects,
  IntentDashboardError,
} from '@/lib/intent-dashboard/api';
import {
  createInitialIntentDashboardState,
  intentDashboardReducer,
} from '@/lib/intent-dashboard/state';
import type { StatusFilter, ViewportFilter } from '@/lib/intent-dashboard/types';
import { IntentDashboardView } from './IntentDashboardView';

interface IntentDashboardSessionProps {
  initialProjectId?: string;
  initialRevisionId?: string;
  initialCaptureSetId?: string;
  initialViewport?: string;
  initialPage?: string;
}

function normalizeViewportFilter(value?: string): ViewportFilter {
  if (value === '1280x800@1' || value === '320x640@1') return value;
  return 'all';
}

export function IntentDashboardSession({
  initialProjectId,
  initialRevisionId,
  initialCaptureSetId,
  initialViewport,
  initialPage,
}: IntentDashboardSessionProps) {
  const [state, dispatch] = useReducer(
    intentDashboardReducer,
    undefined,
    () =>
      createInitialIntentDashboardState({
        projectId: initialProjectId,
        revisionId: initialRevisionId,
        captureSetId: initialCaptureSetId,
        viewportFilter: normalizeViewportFilter(initialViewport),
        pageFilter: initialPage || 'all',
      }),
  );

  const [refreshNonce, setRefreshNonce] = useState(0);
  const captureSetsSeqRef = useRef(0);
  const detailSeqRef = useRef(0);

  // Sync pinned query parameters in URL without triggering navigation.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (state.selectedProjectId) params.set('project', state.selectedProjectId);
    if (state.selectedRevisionId) params.set('revision', state.selectedRevisionId);
    if (state.selectedCaptureSetId) params.set('captureSet', state.selectedCaptureSetId);
    if (state.viewportFilter !== 'all') params.set('viewport', state.viewportFilter);
    if (state.pageFilter !== 'all') params.set('page', state.pageFilter);
    const query = params.toString();
    const nextUrl = `${window.location.pathname}${query ? `?${query}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  }, [
    state.selectedProjectId,
    state.selectedRevisionId,
    state.selectedCaptureSetId,
    state.viewportFilter,
    state.pageFilter,
  ]);

  // 1. Load project list.
  useEffect(() => {
    const controller = new AbortController();
    dispatch({ type: 'projects_loading' });
    fetchProjects(controller.signal)
      .then((projects) => {
        if (!controller.signal.aborted) {
          dispatch({ type: 'projects_loaded', projects });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        dispatch({
          type: 'projects_failed',
          error: error instanceof Error ? error.message : 'Unable to load projects.',
        });
      });
    return () => controller.abort();
  }, [refreshNonce]);

  // 2. Load capture sets pinned to exact (projectId, revisionId).
  useEffect(() => {
    if (!state.selectedProjectId || !state.selectedRevisionId) return;
    const controller = new AbortController();
    const seq = ++captureSetsSeqRef.current;
    const projectId = state.selectedProjectId;
    const revisionId = state.selectedRevisionId;

    dispatch({ type: 'capture_sets_loading', seq });
    fetchCaptureSets(projectId, revisionId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        dispatch({
          type: 'capture_sets_loaded',
          seq,
          projectId,
          revisionId,
          captureSets: res.captureSets,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        dispatch({
          type: 'capture_sets_failed',
          seq,
          projectId,
          revisionId,
          error: error instanceof Error ? error.message : 'Unable to load capture sets.',
          code: error instanceof IntentDashboardError ? error.code : undefined,
        });
      });

    return () => controller.abort();
  }, [state.selectedProjectId, state.selectedRevisionId, refreshNonce]);

  // 3. Load explicit capture set detail & read-only evaluation (policyVersion omitted).
  useEffect(() => {
    if (
      !state.selectedProjectId ||
      !state.selectedRevisionId ||
      !state.selectedCaptureSetId
    ) {
      detailSeqRef.current++;
      return;
    }
    const controller = new AbortController();
    const seq = ++detailSeqRef.current;
    const projectId = state.selectedProjectId;
    const revisionId = state.selectedRevisionId;
    const captureSetId = state.selectedCaptureSetId;

    dispatch({ type: 'detail_loading', seq });
    (async () => {
      try {
        const detail = await fetchCaptureSetDetail(
          projectId,
          revisionId,
          captureSetId,
          controller.signal,
        );
        if (controller.signal.aborted) return;

        const hasPublishedObservations =
          detail.observations.length > 0 &&
          (detail.status === 'completed' ||
            detail.status === 'partial' ||
            detail.status === 'failed');

        const evaluation = hasPublishedObservations
          ? await fetchIntentEvaluation(
              projectId,
              revisionId,
              captureSetId,
              controller.signal,
            )
          : null;
        if (controller.signal.aborted) return;

        dispatch({
          type: 'detail_loaded',
          seq,
          projectId,
          revisionId,
          captureSetId,
          captureSet: detail,
          evaluation,
        });
      } catch (error: unknown) {
        if (controller.signal.aborted) return;
        dispatch({
          type: 'detail_failed',
          seq,
          projectId,
          revisionId,
          captureSetId,
          error: error instanceof Error ? error.message : 'Unable to load capture set evidence.',
          code: error instanceof IntentDashboardError ? error.code : undefined,
        });
      }
    })();

    return () => controller.abort();
  }, [
    state.selectedProjectId,
    state.selectedRevisionId,
    state.selectedCaptureSetId,
    refreshNonce,
  ]);

  const handleSelectProject = useCallback(
    (projectId: string) => {
      const target = state.projects.find((p) => p.projectId === projectId);
      dispatch({
        type: 'select_project',
        projectId,
        revisionId: target?.revisionId ?? '',
      });
    },
    [state.projects],
  );

  const handleApplyRevision = useCallback(
    (revisionId: string) => {
      const trimmed = revisionId.trim();
      if (!trimmed) return;
      dispatch({ type: 'apply_revision', revisionId: trimmed });
      if (trimmed === state.selectedRevisionId) {
        setRefreshNonce((n) => n + 1);
      }
    },
    [state.selectedRevisionId],
  );

  const handleRefresh = useCallback(() => {
    setRefreshNonce((n) => n + 1);
  }, []);

  return (
    <IntentDashboardView
      state={state}
      onSelectProject={handleSelectProject}
      onRevisionInputChange={(value) => dispatch({ type: 'set_revision_input', value })}
      onApplyRevision={handleApplyRevision}
      onSelectCaptureSet={(captureSetId) =>
        dispatch({ type: 'select_capture_set', captureSetId })
      }
      onRefresh={handleRefresh}
      onViewportFilterChange={(filter: ViewportFilter) =>
        dispatch({ type: 'set_viewport_filter', filter })
      }
      onPageFilterChange={(route: string) =>
        dispatch({ type: 'set_page_filter', route })
      }
      onStatusFilterChange={(filter: StatusFilter) =>
        dispatch({ type: 'set_status_filter', filter })
      }
    />
  );
}

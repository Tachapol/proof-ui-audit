'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  fetchCaptureSetDetail,
  fetchCaptureSets,
  fetchIntentEvaluation,
  fetchOwnerSession,
  fetchPolicyHistory,
  fetchProjects,
  IntentDashboardError,
  signInOwnerSession,
  signOutOwnerSession,
  submitPolicyDecision,
} from '@/lib/intent-dashboard/api';
import {
  createInitialIntentDashboardState,
  intentDashboardReducer,
} from '@/lib/intent-dashboard/state';
import type {
  M4PolicyVersion,
  PolicyDecisionPayload,
  StatusFilter,
  ViewportFilter,
} from '@/lib/intent-dashboard/types';
import { IntentDashboardView } from './IntentDashboardView';

interface IntentDashboardSessionProps {
  initialProjectId?: string;
  initialRevisionId?: string;
  initialCaptureSetId?: string;
  initialPolicyVersion?: string;
  initialViewport?: string;
  initialPage?: string;
}

export type OwnerSignInResult =
  | { ok: true }
  | { ok: false; status?: number; code?: string; error: string };

export type PolicySubmitResult =
  | { ok: true; decision: M4PolicyVersion }
  | {
      ok: false;
      status?: number;
      code?: string;
      error: string;
      currentPolicyVersion?: number;
      expectedPriorVersion?: number;
    };

function normalizeViewportFilter(value?: string): ViewportFilter {
  if (value === '1280x800@1' || value === '320x640@1') return value;
  return 'all';
}

function parseInitialPolicyVersion(value?: string): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}

export function IntentDashboardSession({
  initialProjectId,
  initialRevisionId,
  initialCaptureSetId,
  initialPolicyVersion,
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
        policyVersion: parseInitialPolicyVersion(initialPolicyVersion),
        viewportFilter: normalizeViewportFilter(initialViewport),
        pageFilter: initialPage || 'all',
      }),
  );

  const [refreshNonce, setRefreshNonce] = useState(0);
  const [policyRefreshNonce, setPolicyRefreshNonce] = useState(0);
  const [sessionRefreshNonce, setSessionRefreshNonce] = useState(0);
  const captureSetsSeqRef = useRef(0);
  const detailSeqRef = useRef(0);
  const policyHistorySeqRef = useRef(0);

  // Sync pinned query parameters in URL without triggering navigation.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (state.selectedProjectId) params.set('project', state.selectedProjectId);
    if (state.selectedRevisionId) params.set('revision', state.selectedRevisionId);
    if (state.selectedCaptureSetId) params.set('captureSet', state.selectedCaptureSetId);
    if (state.selectedPolicyVersion !== null) {
      params.set('policyVersion', String(state.selectedPolicyVersion));
    }
    if (state.viewportFilter !== 'all') params.set('viewport', state.viewportFilter);
    if (state.pageFilter !== 'all') params.set('page', state.pageFilter);
    const query = params.toString();
    const nextUrl = `${window.location.pathname}${query ? `?${query}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  }, [
    state.selectedProjectId,
    state.selectedRevisionId,
    state.selectedCaptureSetId,
    state.selectedPolicyVersion,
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

  // 2. Load local owner session status (controls M4 approval UI availability).
  useEffect(() => {
    const controller = new AbortController();
    dispatch({ type: 'owner_session_loading' });
    fetchOwnerSession(controller.signal)
      .then((status) => {
        if (!controller.signal.aborted) {
          dispatch({ type: 'owner_session_loaded', status });
        }
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        dispatch({
          type: 'owner_session_failed',
          error: error instanceof Error ? error.message : 'Unable to verify owner session.',
          code: error instanceof IntentDashboardError ? error.code : undefined,
        });
      });
    return () => controller.abort();
  }, [refreshNonce, sessionRefreshNonce]);

  // 3. Load capture sets pinned to exact (projectId, revisionId).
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

  // 4. Load immutable policy history for the selected project.
  useEffect(() => {
    if (!state.selectedProjectId) {
      policyHistorySeqRef.current++;
      return;
    }
    const controller = new AbortController();
    const seq = ++policyHistorySeqRef.current;
    const projectId = state.selectedProjectId;

    dispatch({ type: 'policy_history_loading', seq });
    fetchPolicyHistory(projectId, controller.signal)
      .then((res) => {
        if (controller.signal.aborted) return;
        dispatch({
          type: 'policy_history_loaded',
          seq,
          projectId,
          latestVersion: res.latestVersion,
          versions: res.versions,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        dispatch({
          type: 'policy_history_failed',
          seq,
          projectId,
          error: error instanceof Error ? error.message : 'Unable to load policy history.',
          code: error instanceof IntentDashboardError ? error.code : undefined,
        });
      });

    return () => controller.abort();
  }, [state.selectedProjectId, refreshNonce, policyRefreshNonce]);

  // 5. Load explicit capture set detail & evaluation (policyVersion only when explicitly selected).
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
    const policyVersion = state.selectedPolicyVersion;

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
              policyVersion,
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
          policyVersion,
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
    state.selectedPolicyVersion,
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

  const handleOwnerSignIn = useCallback(async (ownerSecret: string): Promise<OwnerSignInResult> => {
    try {
      const status = await signInOwnerSession(ownerSecret);
      dispatch({ type: 'owner_session_loaded', status });
      return { ok: true };
    } catch (error: unknown) {
      if (error instanceof IntentDashboardError) {
        if (error.status === 403 || error.status === 503) {
          setSessionRefreshNonce((n) => n + 1);
        }
        return {
          ok: false,
          status: error.status,
          code: error.code,
          error: error.message,
        };
      }
      return {
        ok: false,
        error: error instanceof Error ? error.message : 'Unable to sign in.',
      };
    }
  }, []);

  const handleOwnerSignOut = useCallback(async () => {
    try {
      await signOutOwnerSession();
    } finally {
      dispatch({ type: 'owner_session_signed_out' });
      setSessionRefreshNonce((n) => n + 1);
    }
  }, []);

  const handleSubmitPolicyDecision = useCallback(
    async (payload: PolicyDecisionPayload): Promise<PolicySubmitResult> => {
      if (!state.selectedProjectId) {
        return {
          ok: false,
          code: 'invalid_request',
          error: 'Select a project before approving a policy.',
        };
      }
      try {
        const decision = await submitPolicyDecision(state.selectedProjectId, payload);
        dispatch({ type: 'approval_succeeded', decision });
        setPolicyRefreshNonce((n) => n + 1);
        return { ok: true, decision };
      } catch (error: unknown) {
        if (error instanceof IntentDashboardError) {
          if (error.status === 401) {
            dispatch({ type: 'owner_session_signed_out' });
            setSessionRefreshNonce((n) => n + 1);
          } else if (error.code === 'policy_writes_disabled' || error.status === 503) {
            setSessionRefreshNonce((n) => n + 1);
          } else if (error.status === 409) {
            setPolicyRefreshNonce((n) => n + 1);
          }
          const currentPolicyVersion =
            typeof error.details?.currentPolicyVersion === 'number'
              ? error.details.currentPolicyVersion
              : undefined;
          const expectedPriorVersion =
            typeof error.details?.expectedPriorVersion === 'number'
              ? error.details.expectedPriorVersion
              : undefined;
          return {
            ok: false,
            status: error.status,
            code: error.code,
            error: error.message,
            currentPolicyVersion,
            expectedPriorVersion,
          };
        }
        return {
          ok: false,
          error: error instanceof Error ? error.message : 'Policy approval request failed.',
        };
      }
    },
    [state.selectedProjectId],
  );

  return (
    <IntentDashboardView
      state={state}
      onSelectProject={handleSelectProject}
      onRevisionInputChange={(value) => dispatch({ type: 'set_revision_input', value })}
      onApplyRevision={handleApplyRevision}
      onSelectCaptureSet={(captureSetId) =>
        dispatch({ type: 'select_capture_set', captureSetId })
      }
      onSelectPolicyVersion={(policyVersion) =>
        dispatch({ type: 'select_policy_version', policyVersion })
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
      onOwnerSignIn={handleOwnerSignIn}
      onOwnerSignOut={handleOwnerSignOut}
      onSubmitPolicyDecision={handleSubmitPolicyDecision}
      onDismissApprovalNotice={() => dispatch({ type: 'dismiss_approval_notice' })}
    />
  );
}

'use client';

import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import {
  fetchCaptureSets,
  fetchEvaluationReport,
  fetchPolicyHistory,
  fetchProjectDetail,
  fetchProjects,
  IntentDashboardError,
} from '@/lib/evaluation-report/api';
import {
  createInitialEvaluationReportState,
  evaluationReportReducer,
} from '@/lib/evaluation-report/state';
import { EvaluationReportView } from './EvaluationReportView';

interface EvaluationReportSessionProps {
  initialProjectId?: string;
  initialRevisionId?: string;
  initialJobId?: string;
  initialCaptureSetId?: string;
  initialPolicyVersion?: string;
  initialJourneyRunId?: string;
  initialJourneyViewport?: string;
}

function parseInitialPolicyVersion(value?: string): number | null {
  if (!value || !/^[1-9]\d*$/.test(value)) return null;
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : null;
}

export function EvaluationReportSession({
  initialProjectId,
  initialRevisionId,
  initialJobId,
  initialCaptureSetId,
  initialPolicyVersion,
  initialJourneyRunId,
  initialJourneyViewport,
}: EvaluationReportSessionProps) {
  const [state, dispatch] = useReducer(
    evaluationReportReducer,
    undefined,
    () =>
      createInitialEvaluationReportState({
        projectId: initialProjectId,
        revisionId: initialRevisionId,
        jobId: initialJobId,
        captureSetId: initialCaptureSetId,
        policyVersion: parseInitialPolicyVersion(initialPolicyVersion),
        journeyRunId: initialJourneyRunId,
        journeyViewport: initialJourneyViewport,
      }),
  );

  const [refreshNonce, setRefreshNonce] = useState(0);
  const detailSeqRef = useRef(0);
  const reportSeqRef = useRef(0);

  // Keep pinned query parameters synced in the URL without triggering navigation.
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const params = new URLSearchParams();
    if (state.selectedProjectId) params.set('project', state.selectedProjectId);
    if (state.selectedRevisionId) params.set('revision', state.selectedRevisionId);
    if (state.selectedJobId) params.set('job', state.selectedJobId);
    if (state.selectedCaptureSetId) params.set('captureSet', state.selectedCaptureSetId);
    if (state.selectedPolicyVersion !== null) {
      params.set('policyVersion', String(state.selectedPolicyVersion));
    }
    if (state.journeyRunId !== null) params.set('journeyRun', state.journeyRunId);
    if (state.journeyViewport !== null) params.set('viewport', state.journeyViewport);
    const query = params.toString();
    const nextUrl = `${window.location.pathname}${query ? `?${query}` : ''}`;
    window.history.replaceState(null, '', nextUrl);
  }, [
    state.selectedProjectId,
    state.selectedRevisionId,
    state.selectedJobId,
    state.selectedCaptureSetId,
    state.selectedPolicyVersion,
    state.journeyRunId,
    state.journeyViewport,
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

  // 2. Load project metadata, capture sets, and policy history for the selected project/revision.
  useEffect(() => {
    if (!state.selectedProjectId || !state.selectedRevisionId) return;
    const controller = new AbortController();
    const seq = ++detailSeqRef.current;
    const projectId = state.selectedProjectId;
    const revisionId = state.selectedRevisionId;

    dispatch({ type: 'detail_loading', seq });
    Promise.all([
      fetchProjectDetail(projectId, controller.signal),
      fetchCaptureSets(projectId, revisionId, controller.signal).catch((error: unknown) => {
        // Keep report usable if capture sets list fails for a non-existent revision.
        if (error instanceof IntentDashboardError && error.status === 404) {
          return { captureSets: [] };
        }
        throw error;
      }),
      fetchPolicyHistory(projectId, controller.signal).catch(() => ({
        latestVersion: 0,
        versions: [],
      })),
    ])
      .then(([detail, captureSetRes, policyRes]) => {
        if (controller.signal.aborted) return;
        dispatch({
          type: 'detail_loaded',
          seq,
          projectId,
          revisionId,
          jobs: detail.project.jobs,
          auditSelection: detail.auditSelection,
          captureSets: captureSetRes.captureSets,
          policyVersions: policyRes.versions,
          policyLatestVersion: policyRes.latestVersion,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        dispatch({
          type: 'detail_failed',
          seq,
          projectId,
          revisionId,
          error: error instanceof Error ? error.message : 'Unable to load project metadata.',
          code: error instanceof IntentDashboardError ? error.code : undefined,
        });
      });

    return () => controller.abort();
  }, [state.selectedProjectId, state.selectedRevisionId, refreshNonce]);

  // 3. Load compiled Designer Evaluation Report once metadata has loaded.
  useEffect(() => {
    if (!state.selectedProjectId || !state.selectedRevisionId) return;
    if (state.detailStatus !== 'ready') {
      reportSeqRef.current++;
      return;
    }

    if ((state.journeyRunId === null) !== (state.journeyViewport === null)) return;
    const controller = new AbortController();
    const seq = ++reportSeqRef.current;
    const projectId = state.selectedProjectId;
    const revisionId = state.selectedRevisionId;
    const jobId = state.selectedJobId;
    const captureSetId = state.selectedCaptureSetId;
    const policyVersion = state.selectedPolicyVersion;
    const journeyRunId = state.journeyRunId;
    const journeyViewport = state.journeyViewport;
    const query = { projectId, revisionId, jobId, captureSetId, policyVersion, journeyRunId, journeyViewport };

    dispatch({ type: 'report_loading', seq });
    fetchEvaluationReport(
      query,
      controller.signal,
    )
      .then((report) => {
        if (controller.signal.aborted) return;
        dispatch({
          type: 'report_loaded',
          seq,
          ...query,
          report,
        });
      })
      .catch((error: unknown) => {
        if (controller.signal.aborted) return;
        dispatch({
          type: 'report_failed',
          seq,
          ...query,
          error: error instanceof Error ? error.message : 'Unable to compile evaluation report.',
          code: error instanceof IntentDashboardError ? error.code : undefined,
        });
      });

    return () => controller.abort();
  }, [
    state.selectedProjectId,
    state.selectedRevisionId,
    state.selectedJobId,
    state.selectedCaptureSetId,
    state.selectedPolicyVersion,
    state.journeyRunId,
    state.journeyViewport,
    state.detailStatus,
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
    <EvaluationReportView
      state={state}
      onSelectProject={handleSelectProject}
      onRevisionInputChange={(value) => dispatch({ type: 'set_revision_input', value })}
      onApplyRevision={handleApplyRevision}
      onSelectJob={(jobId) => dispatch({ type: 'select_job', jobId })}
      onSelectCaptureSet={(captureSetId) =>
        dispatch({ type: 'select_capture_set', captureSetId })
      }
      onSelectPolicyVersion={(policyVersion) =>
        dispatch({ type: 'select_policy_version', policyVersion })
      }
      onSelectJourney={(runId, viewport) => dispatch({ type: 'select_journey', runId, viewport })}
      onRefresh={handleRefresh}
    />
  );
}

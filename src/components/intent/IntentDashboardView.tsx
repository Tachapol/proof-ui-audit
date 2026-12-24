'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { isSafeArtifactHref } from '@/lib/intent-dashboard/api';
import {
  deriveCandidateTokenSummary,
  findEligibleExceptionSlots,
  findEligibleStandardizeViewports,
  formatApprovedOutcome,
  formatInapplicabilityReason,
  formatPolicyActionLabel,
} from '@/lib/intent-dashboard/policy';
import {
  availableRoutes,
  extractObservedTokens,
  filterObservations,
  filterViewportEvaluations,
  viewportKeyOf,
  type IntentDashboardState,
} from '@/lib/intent-dashboard/state';
import type {
  ApiObservation,
  ApprovedPolicyOutcome,
  PolicyDecisionPayload,
  StatusFilter,
  ViewportFilter,
} from '@/lib/intent-dashboard/types';
import {
  buildIntentEvaluationReport,
  IntentReportError,
  serializeIntentEvaluationReportJson,
  serializeIntentEvaluationReportMarkdown,
} from '@/lib/intent-dashboard/report';
import { AnnotatedScreenshot } from './AnnotatedScreenshot';
import { EvaluationReportDialog, type IntentReportSnapshot } from './EvaluationReportDialog';
import type { OwnerSignInResult, PolicySubmitResult } from './IntentDashboardSession';
import { ScopedExceptionDialog } from './ScopedExceptionDialog';
import { ScreenshotInspectorDialog } from './ScreenshotInspectorDialog';
import { StandardizePolicyDialog } from './StandardizePolicyDialog';
import styles from './intent-dashboard.module.css';

interface IntentDashboardViewProps {
  state: IntentDashboardState;
  onSelectProject: (projectId: string) => void;
  onRevisionInputChange: (value: string) => void;
  onApplyRevision: (revisionId: string) => void;
  onSelectCaptureSet: (captureSetId: string) => void;
  onSelectPolicyVersion: (policyVersion: number | null) => void;
  onRefresh: () => void;
  onViewportFilterChange: (filter: ViewportFilter) => void;
  onPageFilterChange: (route: string) => void;
  onStatusFilterChange: (filter: StatusFilter) => void;
  onOwnerSignIn: (ownerSecret: string) => Promise<OwnerSignInResult>;
  onOwnerSignOut: () => Promise<void>;
  onSubmitPolicyDecision: (payload: PolicyDecisionPayload) => Promise<PolicySubmitResult>;
  onDismissApprovalNotice: () => void;
}

function approvedOutcomePillClass(outcome: ApprovedPolicyOutcome | null) {
  switch (outcome) {
    case 'conforms':
      return styles.pillVerified;
    case 'approved_exception':
      return styles.pillException;
    case 'policy_violation':
      return styles.pillAlert;
    default:
      return styles.pillUnavailable;
  }
}

function formatUtcTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function outcomeStatus(outcome: string) {
  switch (outcome) {
    case 'equal':
      return { label: 'Observed Match', className: styles.pillVerified };
    case 'difference_needs_review':
      return { label: 'Observed Difference — Review', className: styles.pillReview };
    default:
      return { label: 'Not Evaluated', className: styles.pillUnavailable };
  }
}

function slotStatusPill(status: ApiObservation['evaluationStatus']) {
  if (status === 'verified') return styles.pillVerified;
  if (status === 'needs_review') return styles.pillReview;
  return styles.pillUnavailable;
}

function observationScopeKey(obs: ApiObservation): string {
  return `${obs.projectId}:${obs.revisionId}:${obs.captureSetId}:${obs.captureId}:${obs.observationId}:${obs.artifact?.id ?? 'none'}`;
}

function ObservationThumbnail({
  obs,
  onInspect,
}: {
  obs: ApiObservation;
  onInspect: (obs: ApiObservation) => void;
}) {
  const [broken, setBroken] = useState(false);
  const artifact = obs.artifact;
  const scopeKey = observationScopeKey(obs);
  const safeHref =
    artifact &&
    artifact.captureId === obs.captureId &&
    isSafeArtifactHref(artifact.href, {
      projectId: obs.projectId,
      revisionId: obs.revisionId,
      captureSetId: obs.captureSetId,
      captureId: obs.captureId,
      artifactId: artifact.id,
    })
      ? artifact.href
      : null;
  const bounds = obs.element?.bounds ?? null;

  if (!artifact || !safeHref) return null;

  if (broken) {
    return (
      <div className={styles.noticeAlert} role="alert">
        Screenshot artifact failed to load or verify integrity.
      </div>
    );
  }

  return (
    <>
      <AnnotatedScreenshot
        key={scopeKey}
        scopeKey={scopeKey}
        captureSetId={obs.captureSetId}
        captureId={obs.captureId}
        artifactId={artifact.id}
        src={safeHref}
        alt={`Viewport screenshot for ${obs.route} at ${obs.viewport.width}x${obs.viewport.height}`}
        artifact={artifact}
        bounds={bounds}
        maxHeightCss="220px"
        onError={() => setBroken(true)}
      />
      <div>
        <button
          type="button"
          className={styles.button}
          onClick={() => onInspect(obs)}
        >
          Inspect screenshot
        </button>
      </div>
    </>
  );
}

export function IntentDashboardView({
  state,
  onSelectProject,
  onRevisionInputChange,
  onApplyRevision,
  onSelectCaptureSet,
  onSelectPolicyVersion,
  onRefresh,
  onViewportFilterChange,
  onPageFilterChange,
  onStatusFilterChange,
  onOwnerSignIn,
  onOwnerSignOut,
  onSubmitPolicyDecision,
  onDismissApprovalNotice,
}: IntentDashboardViewProps) {
  const [inspectedSelection, setInspectedSelection] = useState<{
    projectId: string;
    revisionId: string;
    captureSetId: string;
    observationId: string;
  } | null>(null);
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [standardizeOpen, setStandardizeOpen] = useState(false);
  const [exceptionOpen, setExceptionOpen] = useState(false);
  const [reportSnapshot, setReportSnapshot] = useState<IntentReportSnapshot | null>(null);
  const [ownerSecretInput, setOwnerSecretInput] = useState('');
  const [signingIn, setSigningIn] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signInFeedback, setSignInFeedback] = useState<OwnerSignInResult | null>(null);

  const activeSet = useMemo(() => {
    const candidate = state.captureSet;
    if (!candidate) return null;
    if (
      candidate.projectId !== state.selectedProjectId ||
      candidate.revisionId !== state.selectedRevisionId ||
      candidate.captureSetId !== state.selectedCaptureSetId
    ) {
      return null;
    }
    return candidate;
  }, [state.captureSet, state.selectedProjectId, state.selectedRevisionId, state.selectedCaptureSetId]);

  const activeEvaluation = useMemo(() => {
    const candidate = state.evaluation;
    if (!candidate || !activeSet) return null;
    if (
      candidate.projectId !== state.selectedProjectId ||
      candidate.revisionId !== state.selectedRevisionId ||
      candidate.captureSetId !== state.selectedCaptureSetId
    ) {
      return null;
    }
    if (state.selectedPolicyVersion === null) {
      if (candidate.policyVersion !== null || candidate.policyStatus !== null) return null;
    } else if (candidate.policyVersion !== state.selectedPolicyVersion) {
      return null;
    }
    return candidate;
  }, [
    state.evaluation,
    activeSet,
    state.selectedProjectId,
    state.selectedRevisionId,
    state.selectedCaptureSetId,
    state.selectedPolicyVersion,
  ]);

  const latestPolicy = useMemo(() => {
    if (state.policyLatestVersion <= 0) return null;
    return (
      state.policyVersions.find((v) => v.policyVersion === state.policyLatestVersion) ??
      state.policyVersions[state.policyVersions.length - 1] ??
      null
    );
  }, [state.policyLatestVersion, state.policyVersions]);

  const eligibleStandardizeViewports = useMemo(
    () => findEligibleStandardizeViewports(activeSet),
    [activeSet],
  );

  const candidateSummary = useMemo(
    () => deriveCandidateTokenSummary(activeSet, activeEvaluation),
    [activeSet, activeEvaluation],
  );

  const eligibleExceptionSlots = useMemo(
    () => findEligibleExceptionSlots(activeSet, state.selectedRevisionId, latestPolicy),
    [activeSet, state.selectedRevisionId, latestPolicy],
  );

  const ownerWritesEnabled = Boolean(state.ownerSession?.writesEnabled);
  const browserApprovalAvailable = Boolean(state.ownerSession?.browserApprovalAvailable);
  const activeOwnerSession = state.ownerSession?.session ?? null;
  const canApproveFromBrowser =
    ownerWritesEnabled && browserApprovalAvailable && activeOwnerSession !== null;
  const canStandardize =
    canApproveFromBrowser &&
    Boolean(activeSet) &&
    eligibleStandardizeViewports.length > 0 &&
    state.policyHistoryStatus !== 'error';
  const canApproveException =
    canApproveFromBrowser &&
    Boolean(activeSet) &&
    eligibleExceptionSlots.length > 0 &&
    state.policyHistoryStatus !== 'error';

  const pinnedPolicyMissingFromHistory =
    state.selectedPolicyVersion !== null &&
    state.policyHistoryStatus === 'ready' &&
    !state.policyVersions.some((v) => v.policyVersion === state.selectedPolicyVersion);

  const handleSignInSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    if (signingIn) return;
    const submittedSecret = ownerSecretInput;
    // Clear owner credential from UI state immediately upon submission.
    setOwnerSecretInput('');
    setSignInFeedback(null);
    if (!submittedSecret.trim()) {
      setSignInFeedback({
        ok: false,
        code: 'invalid_request',
        error: 'Enter the operator-provided owner credential to sign in.',
      });
      return;
    }
    setSigningIn(true);
    try {
      const result = await onOwnerSignIn(submittedSecret);
      if (!result.ok) {
        setSignInFeedback(result);
      }
    } finally {
      setSigningIn(false);
    }
  };

  const handleSignOutClick = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setSignInFeedback(null);
    try {
      await onOwnerSignOut();
    } finally {
      setSigningOut(false);
    }
  };

  const inspectedObservation = useMemo(() => {
    if (!inspectedSelection || !activeSet) return null;
    if (
      inspectedSelection.projectId !== activeSet.projectId ||
      inspectedSelection.revisionId !== activeSet.revisionId ||
      inspectedSelection.captureSetId !== activeSet.captureSetId
    ) {
      return null;
    }
    return (
      activeSet.observations.find(
        (obs) => obs.observationId === inspectedSelection.observationId,
      ) ?? null
    );
  }, [inspectedSelection, activeSet]);

  const pinnedCaptureMissingFromList =
    Boolean(state.selectedCaptureSetId) &&
    !state.captureSets.some((set) => set.captureSetId === state.selectedCaptureSetId);

  const routes = useMemo(
    () => availableRoutes(activeSet, activeEvaluation),
    [activeSet, activeEvaluation],
  );

  const filteredObservations = useMemo(
    () =>
      filterObservations(activeSet?.observations ?? [], {
        viewportFilter: state.viewportFilter,
        pageFilter: state.pageFilter,
        statusFilter: state.statusFilter,
      }),
    [activeSet, state.viewportFilter, state.pageFilter, state.statusFilter],
  );

  const observedTokens = useMemo(
    () => extractObservedTokens(filteredObservations),
    [filteredObservations],
  );

  const filteredViewports = useMemo(
    () =>
      filterViewportEvaluations(
        activeEvaluation?.viewports ?? [],
        state.viewportFilter,
      ),
    [activeEvaluation, state.viewportFilter],
  );

  const filteredExcluded = useMemo(() => {
    const items = activeEvaluation?.excludedSlots ?? [];
    return items.filter((item) => {
      if (state.viewportFilter !== 'all' && viewportKeyOf(item.viewport) !== state.viewportFilter) {
        return false;
      }
      if (state.pageFilter !== 'all' && item.route !== state.pageFilter) {
        return false;
      }
      return true;
    });
  }, [activeEvaluation, state.viewportFilter, state.pageFilter]);

  const isBusy =
    state.projectsStatus === 'loading' ||
    state.captureSetsState === 'loading' ||
    state.detailStatus === 'loading';

  // Close any open report snapshot whenever the pinned scope changes.
  useEffect(() => {
    setReportSnapshot(null);
  }, [
    state.selectedProjectId,
    state.selectedRevisionId,
    state.selectedCaptureSetId,
    state.selectedPolicyVersion,
  ]);

  const canGenerateReport = Boolean(activeSet && activeEvaluation) && !isBusy;

  const handleGenerateReport = () => {
    if (!activeSet || !activeEvaluation) return;
    const projectMeta = state.projects.find((p) => p.projectId === state.selectedProjectId) ?? {
      projectId: state.selectedProjectId,
      projectName: state.selectedProjectId,
    };
    try {
      const report = buildIntentEvaluationReport({
        project: {
          projectId: projectMeta.projectId,
          projectName: projectMeta.projectName,
        },
        revisionId: state.selectedRevisionId,
        captureSet: activeSet,
        evaluation: activeEvaluation,
        selectedPolicyVersion: state.selectedPolicyVersion,
        policyVersions: state.policyVersions,
      });
      setReportSnapshot({
        ok: true,
        report,
        markdown: serializeIntentEvaluationReportMarkdown(report),
        json: serializeIntentEvaluationReportJson(report),
      });
    } catch (error: unknown) {
      if (error instanceof IntentReportError) {
        setReportSnapshot({ ok: false, code: error.code, error: error.message });
      } else {
        setReportSnapshot({
          ok: false,
          code: 'report_error',
          error: error instanceof Error ? error.message : 'Unable to generate evaluation report.',
        });
      }
    }
  };

  return (
    <div className={styles.pageRoot}>
      <a href="#intent-dashboard-main" className={styles.skipLink}>
        Skip to CTA Intent Dashboard
      </a>

      {/* Slim single-row toolbar aligned with Project Map */}
      <header className={styles.toolbar}>
        <div className={styles.toolbarInner}>
          <div className={styles.toolbarLeft}>
            <Link href="/" className={styles.navLink}>
              ← Studio
            </Link>
            <Link href="/project-map" className={styles.navLink}>
              Project Map
            </Link>
            <div className={`${styles.divider} ${styles.desktopOnly}`} aria-hidden="true" />
            <div className={styles.desktopOnly} style={{ alignItems: 'center', gap: 8, minWidth: 0 }}>
              <label htmlFor="intent-project-select" className={styles.srOnly}>
                Project
              </label>
              <select
                id="intent-project-select"
                className={styles.toolbarSelect}
                value={state.selectedProjectId}
                disabled={state.projects.length === 0}
                onChange={(e) => onSelectProject(e.target.value)}
              >
                {state.projects.length === 0 ? (
                  <option value="">No projects</option>
                ) : (
                  state.projects.map((p) => (
                    <option key={p.projectId} value={p.projectId}>
                      {p.projectName}
                    </option>
                  ))
                )}
              </select>

              <label htmlFor="intent-capture-set-select" className={styles.srOnly}>
                Capture Set
              </label>
              <select
                id="intent-capture-set-select"
                className={`${styles.toolbarSelect} ${styles.inputMono}`}
                value={state.selectedCaptureSetId}
                disabled={state.captureSets.length === 0}
                onChange={(e) => onSelectCaptureSet(e.target.value)}
              >
                {state.captureSets.length === 0 && !state.selectedCaptureSetId && (
                  <option value="">No capture sets</option>
                )}
                {pinnedCaptureMissingFromList && (
                  <option value={state.selectedCaptureSetId}>
                    {state.selectedCaptureSetId.slice(0, 14)}… (pinned · unavailable)
                  </option>
                )}
                {state.captureSets.map((set) => (
                  <option key={set.captureSetId} value={set.captureSetId}>
                    {set.captureSetId.slice(0, 14)}… ({set.status})
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className={styles.toolbarRight}>
            <div role="group" aria-label="Viewport filter" className={`${styles.segmented} ${styles.desktopOnly}`}>
              {(
                [
                  { id: 'all', label: 'All viewports' },
                  { id: '1280x800@1', label: '1280×800' },
                  { id: '320x640@1', label: '320×640' },
                ] as const
              ).map((option) => (
                <button
                  key={option.id}
                  type="button"
                  aria-pressed={state.viewportFilter === option.id}
                  onClick={() => onViewportFilterChange(option.id)}
                  className={`${styles.segmentButton} ${
                    state.viewportFilter === option.id ? styles.segmentButtonActive : ''
                  }`}
                >
                  {option.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              className={`${styles.button} ${styles.buttonPrimary}`}
              data-testid="generate-report-btn"
              disabled={!canGenerateReport}
              onClick={handleGenerateReport}
            >
              Generate Report
            </button>

            <button
              type="button"
              className={`${styles.button} ${styles.desktopOnly}`}
              disabled={isBusy || !state.selectedProjectId || !state.selectedRevisionId}
              onClick={onRefresh}
            >
              Refresh
            </button>

            <button
              type="button"
              className={`${styles.button} ${styles.mobileOnly}`}
              aria-expanded={mobileFiltersOpen}
              aria-controls="intent-filter-strip"
              onClick={() => setMobileFiltersOpen((open) => !open)}
            >
              {mobileFiltersOpen ? 'Hide filters' : 'Filters & revision'}
            </button>
          </div>
        </div>

        {/* Secondary filter & revision strip: visible inline on desktop, collapsed by default on mobile */}
        <div
          id="intent-filter-strip"
          className={`${styles.filterStrip} ${mobileFiltersOpen ? '' : styles.filterStripClosedMobile}`}
        >
          <div className={styles.filterStripInner}>
            <div className={`${styles.filterField} ${styles.mobileOnly}`} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <span className={styles.fieldLabel}>Viewport</span>
              <div role="group" aria-label="Mobile viewport filter" className={styles.segmented}>
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: '1280x800@1', label: '1280×800' },
                    { id: '320x640@1', label: '320×640' },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.id}
                    type="button"
                    aria-pressed={state.viewportFilter === option.id}
                    onClick={() => onViewportFilterChange(option.id)}
                    className={`${styles.segmentButton} ${
                      state.viewportFilter === option.id ? styles.segmentButtonActive : ''
                    }`}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className={`${styles.filterField} ${styles.mobileOnly}`} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <label htmlFor="intent-project-select-mobile" className={styles.fieldLabel}>
                Project
              </label>
              <select
                id="intent-project-select-mobile"
                className={styles.select}
                value={state.selectedProjectId}
                disabled={state.projects.length === 0}
                onChange={(e) => onSelectProject(e.target.value)}
              >
                {state.projects.length === 0 ? (
                  <option value="">No projects</option>
                ) : (
                  state.projects.map((p) => (
                    <option key={p.projectId} value={p.projectId}>
                      {p.projectName}
                    </option>
                  ))
                )}
              </select>
            </div>

            <div className={`${styles.filterField} ${styles.mobileOnly}`} style={{ flexDirection: 'column', alignItems: 'stretch' }}>
              <label htmlFor="intent-capture-set-select-mobile" className={styles.fieldLabel}>
                Capture Set
              </label>
              <select
                id="intent-capture-set-select-mobile"
                className={`${styles.select} ${styles.inputMono}`}
                value={state.selectedCaptureSetId}
                disabled={state.captureSets.length === 0}
                onChange={(e) => onSelectCaptureSet(e.target.value)}
              >
                {state.captureSets.length === 0 && !state.selectedCaptureSetId && (
                  <option value="">No capture sets</option>
                )}
                {pinnedCaptureMissingFromList && (
                  <option value={state.selectedCaptureSetId}>
                    {state.selectedCaptureSetId.slice(0, 14)}… (pinned · unavailable)
                  </option>
                )}
                {state.captureSets.map((set) => (
                  <option key={set.captureSetId} value={set.captureSetId}>
                    {set.captureSetId.slice(0, 14)}… ({set.status})
                  </option>
                ))}
              </select>
            </div>

            <form
              className={styles.filterField}
              style={{ flex: '1 1 260px' }}
              onSubmit={(e) => {
                e.preventDefault();
                onApplyRevision(state.revisionInput);
              }}
            >
              <label htmlFor="intent-revision-input" className={styles.fieldLabel}>
                Pinned Revision ID
              </label>
              <div className={styles.revisionGroup} style={{ width: '100%' }}>
                <input
                  id="intent-revision-input"
                  type="text"
                  className={`${styles.input} ${styles.inputMono}`}
                  value={state.revisionInput}
                  onChange={(e) => onRevisionInputChange(e.target.value)}
                  placeholder="rev_..."
                />
                <button
                  type="submit"
                  className={`${styles.button} ${styles.buttonPrimary}`}
                  style={{ height: 32 }}
                  disabled={!state.selectedProjectId || !state.revisionInput.trim()}
                >
                  Apply
                </button>
              </div>
            </form>

            <div className={styles.filterField}>
              <label htmlFor="intent-page-filter" className={styles.fieldLabel}>
                Page / Route
              </label>
              <select
                id="intent-page-filter"
                className={`${styles.select} ${styles.inputMono}`}
                value={state.pageFilter}
                onChange={(e) => onPageFilterChange(e.target.value)}
              >
                <option value="all">All pages</option>
                {routes.map((route) => (
                  <option key={route} value={route}>
                    {route}
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.filterField}>
              <label htmlFor="intent-status-filter" className={styles.fieldLabel}>
                Status
              </label>
              <select
                id="intent-status-filter"
                className={styles.select}
                value={state.statusFilter}
                onChange={(e) => onStatusFilterChange(e.target.value as StatusFilter)}
              >
                <option value="all">All statuses</option>
                <option value="verified">Verified</option>
                <option value="needs_review">Needs review</option>
                <option value="not_evaluated">Not evaluated</option>
              </select>
            </div>
          </div>
        </div>
      </header>

      <main id="intent-dashboard-main" className={styles.main}>
        {/* Compact workspace title & non-zero counts */}
        <div className={styles.titleRow}>
          <div>
            <h1 className={styles.pageTitle}>Primary CTA Intent Evidence</h1>
            <p className={styles.subtitle}>
              Cart &amp; Checkout cohort · Read-only observed evidence · Not a WCAG result
            </p>
          </div>
          {activeSet && (
            <div className={styles.summaryInline} aria-label="Capture slot summary">
              {activeSet.summary.verified > 0 && (
                <span className={styles.countVerified}>{activeSet.summary.verified} verified</span>
              )}
              {activeSet.summary.needsReview > 0 && (
                <span className={styles.countReview}>{activeSet.summary.needsReview} needs review</span>
              )}
              {activeSet.summary.notEvaluated > 0 && (
                <span className={styles.countUnavailable}>{activeSet.summary.notEvaluated} unavailable</span>
              )}
              {activeSet.summary.integrityFailures > 0 && (
                <span className={styles.countAlert}>{activeSet.summary.integrityFailures} integrity errors</span>
              )}
            </div>
          )}
        </div>

        {/* Loading state */}
        {isBusy && (
          <div className={styles.progressWrap}>
            <span className={styles.mutedText}>
              Loading intent evidence for{' '}
              <span className={styles.mono}>
                {state.selectedCaptureSetId || state.selectedRevisionId || 'projects'}
              </span>
              …
            </span>
            <progress className={styles.progressBar} aria-label="Loading intent evidence" />
          </div>
        )}

        {/* Errors */}
        {state.projectsStatus === 'error' && (
          <div className={styles.noticeAlert} role="alert">
            <strong>Failed to load projects:</strong> {state.projectsError}{' '}
            <button type="button" className={styles.button} onClick={onRefresh} style={{ marginLeft: 8 }}>
              Retry
            </button>
          </div>
        )}
        {state.captureSetsState === 'error' && (
          <div className={styles.noticeAlert} role="alert">
            <strong>
              Could not load capture sets
              {state.captureSetsErrorCode ? ` (${state.captureSetsErrorCode})` : ''}:
            </strong>{' '}
            {state.captureSetsError}{' '}
            <button type="button" className={styles.button} onClick={onRefresh} style={{ marginLeft: 8 }}>
              Retry
            </button>
          </div>
        )}
        {state.detailStatus === 'error' && (
          <div className={styles.noticeAlert} role="alert">
            <strong>
              {state.detailErrorCode === 'not_found'
                ? `Pinned capture set ${state.selectedCaptureSetId} is unavailable`
                : `Evidence read failed for ${state.selectedCaptureSetId}`}
              {state.detailErrorCode ? ` (${state.detailErrorCode})` : ''}:
            </strong>{' '}
            {state.detailError}
            {state.captureSets.length > 0 && (
              <> Select another capture set from the selector above to switch.</>
            )}{' '}
            <button type="button" className={styles.button} onClick={onRefresh} style={{ marginLeft: 8 }}>
              Retry
            </button>
          </div>
        )}

        {/* Per-slot integrity failure banner */}
        {activeSet && activeSet.integrityFailures.length > 0 && (
          <div className={styles.noticeAlert} role="alert">
            <strong>Artifact integrity failure detected.</strong> Affected slots are suppressed and marked unavailable; the immutable receipt was not modified.
            <ul className={styles.alertList}>
              {activeSet.integrityFailures.map((failure) => (
                <li key={failure.observationId}>
                  <span className={styles.mono}>{failure.captureId}</span> /{' '}
                  <span className={styles.mono}>{failure.artifactId}</span>: {failure.code} — {failure.detail}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Empty state */}
        {state.captureSetsState === 'empty' && !state.selectedCaptureSetId && !isBusy && (
          <section className={styles.emptyState}>
            <h2 className={styles.sectionTitle}>No capture sets for this revision</h2>
            <p className={styles.mutedText}>
              No immutable CTA capture set exists for{' '}
              <span className={styles.mono}>{state.selectedProjectId}</span> at pinned revision{' '}
              <span className={styles.mono}>{state.selectedRevisionId}</span>. Historical revisions are never silently substituted.
            </p>
          </section>
        )}

        {/* Unpublished lifecycle notice */}
        {activeSet &&
          (activeSet.status === 'queued' ||
            activeSet.status === 'running' ||
            activeSet.status === 'interrupted') && (
            <section className={styles.section} role="status">
              <h2 className={styles.sectionTitle}>Capture set status: {activeSet.status}</h2>
              <p className={styles.mutedText}>
                {activeSet.error?.message ??
                  'This capture set has not published immutable observations yet.'}
              </p>
            </section>
          )}

        {/* 1. Observed Design Tokens */}
        {activeSet && activeSet.observations.length > 0 && (
          <section className={styles.section} aria-labelledby="tokens-heading">
            <div className={styles.sectionHeader}>
              <h2 id="tokens-heading" className={styles.sectionTitle}>
                Observed Design Tokens
              </h2>
              <span className={styles.sectionMeta}>
                Measured <span className={styles.mono}>background-color</span> values
              </span>
            </div>
            {observedTokens.length === 0 ? (
              <p className={styles.mutedText}>No color measurements match the active filters.</p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={`${styles.table} ${styles.tokenTable}`}>
                  <caption className={`${styles.tableCaption} ${styles.tokenTableCaption}`}>
                    Observed primary CTA background-color tokens grouped by normalized value
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Swatch</th>
                      <th scope="col">Token Value</th>
                      <th scope="col">Computed CSS</th>
                      <th scope="col">Evidence</th>
                      <th scope="col">Where Observed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {observedTokens.map((token) => (
                      <tr key={token.key}>
                        <td style={{ width: 48 }}>
                          {token.normalized ? (
                            <span
                              data-testid="token-swatch"
                              className={`${styles.swatch} ${styles.swatchLarge}`}
                              style={{ backgroundColor: token.normalized }}
                              aria-label={`Color swatch ${token.normalized}`}
                            />
                          ) : (
                            <span className={styles.mutedText}>—</span>
                          )}
                        </td>
                        <td className={`${styles.mono}`} style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                          {token.normalized ?? 'Diagnostic only'}
                        </td>
                        <td className={`${styles.mono}`} style={{ whiteSpace: 'nowrap' }}>
                          {token.computed}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <span
                            className={`${styles.statusPill} ${
                              token.verified ? styles.pillVerified : styles.pillUnavailable
                            }`}
                          >
                            {token.verified ? 'Observed' : 'Unverified'}
                          </span>
                        </td>
                        <td className={styles.tableLocations}>
                          {token.occurrences.length} slot{token.occurrences.length === 1 ? '' : 's'}:{' '}
                          {[...new Set(token.occurrences.map((o) => `${o.route} (${o.viewportKey.replace('@1', '')})`))].join(', ')}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* 2. Cross-Page CTA Comparison */}
        {activeEvaluation && (
          <section className={styles.section} aria-labelledby="comparison-heading">
            <div className={styles.sectionHeader}>
              <h2 id="comparison-heading" className={styles.sectionTitle}>
                Cross-Page CTA Comparison
              </h2>
              <span className={styles.sectionMeta}>
                Cart (<span className={styles.mono}>link</span>) vs Checkout (<span className={styles.mono}>button</span>) by exact viewport
              </span>
            </div>

            <div className={styles.comparisonColumns}>
              {filteredViewports.map((vpEval) => {
                const outcome = outcomeStatus(vpEval.observed.outcome);
                return (
                  <div key={vpEval.viewportKey} className={styles.viewportBlock}>
                    <div className={styles.viewportHeader}>
                      <h3 className={styles.viewportTitle}>
                        {vpEval.viewport.width}×{vpEval.viewport.height} (DPR {vpEval.viewport.deviceScaleFactor})
                      </h3>
                      <span className={`${styles.statusPill} ${outcome.className}`}>
                        {outcome.label}
                      </span>
                    </div>

                    {vpEval.missingSlots.length > 0 && (
                      <p className={styles.mutedText}>
                        Missing cohort slots: <span className={styles.mono}>{vpEval.missingSlots.join(', ')}</span>
                      </p>
                    )}

                    {vpEval.incompatibleReasons.length > 0 && (
                      <ul className={styles.alertList}>
                        {vpEval.incompatibleReasons.map((reason, idx) => (
                          <li key={`${reason.code}-${idx}`} className={styles.reasonLine}>
                            <strong className={styles.mono}>{reason.code}:</strong> {reason.detail}
                          </li>
                        ))}
                      </ul>
                    )}

                    <div className={styles.comparisonRow}>
                      {vpEval.observed.slots.map((slot) => (
                        <div key={slot.observationId} className={styles.comparisonSlot}>
                          <span className={styles.routeLabel}>{slot.route}</span>
                          <div className={styles.swatchRow}>
                            {slot.color?.normalized && (
                              <span
                                className={styles.swatch}
                                style={{ backgroundColor: slot.color.normalized }}
                                aria-hidden="true"
                              />
                            )}
                            <span className={styles.hexLabel}>
                              {slot.color?.normalized ?? 'Unavailable'}
                            </span>
                          </div>
                          <span className={styles.slotMeta}>
                            {slot.classification
                              ? `${slot.classification.browserRole} · ${slot.classification.workflowAction ?? slot.classification.nativeAction}`
                              : slot.evaluationStatus}
                          </span>
                        </div>
                      ))}
                    </div>

                    {vpEval.approved && (
                      <div
                        className={styles.approvedLayer}
                        data-testid={`approved-layer-${vpEval.viewportKey}`}
                      >
                        <div className={styles.approvedLayerHeader}>
                          <span className={styles.kvKey}>
                            Approved Policy (v{vpEval.approved.policyVersion})
                          </span>
                          {vpEval.approved.applicable ? (
                            <span
                              className={`${styles.statusPill} ${approvedOutcomePillClass(vpEval.approved.outcome)}`}
                            >
                              {formatApprovedOutcome(vpEval.approved.outcome)}
                            </span>
                          ) : (
                            <span className={`${styles.statusPill} ${styles.pillUnavailable}`}>
                              Not Applicable
                            </span>
                          )}
                        </div>
                        {vpEval.approved.applicable ? (
                          <>
                            {vpEval.approved.targetColor && (
                              <div className={styles.swatchRow} style={{ gap: 6 }}>
                                <span className={styles.mutedText}>Target:</span>
                                <span
                                  className={styles.swatch}
                                  style={{
                                    width: 14,
                                    height: 14,
                                    borderRadius: 4,
                                    backgroundColor: vpEval.approved.targetColor,
                                  }}
                                  aria-hidden="true"
                                />
                                <span className={`${styles.mono} ${styles.slotMeta}`} style={{ color: '#1f1b2e', fontWeight: 700 }}>
                                  {vpEval.approved.targetColor}
                                </span>
                              </div>
                            )}
                            {vpEval.approved.slotOutcomes.length > 0 && (
                              <ul className={styles.slotOutcomeList}>
                                {vpEval.approved.slotOutcomes.map((slotOutcome) => (
                                  <li key={slotOutcome.observationId} className={styles.slotOutcomeItem}>
                                    <span className={styles.mono}>{slotOutcome.route}</span>{' '}
                                    <span className={styles.mutedText}>
                                      ({slotOutcome.normalizedColor ?? 'unverified'})
                                    </span>{' '}
                                    — <strong>{slotOutcome.outcome}</strong>
                                    {slotOutcome.exceptionId && (
                                      <span className={`${styles.mutedText} ${styles.mono}`}>
                                        {' '}· {slotOutcome.exceptionId.slice(0, 12)}…
                                      </span>
                                    )}
                                  </li>
                                ))}
                              </ul>
                            )}
                          </>
                        ) : (
                          <p className={styles.mutedText}>
                            {formatInapplicabilityReason(vpEval.approved.inapplicabilityReason)} Effective outcome remains the observed layer.
                          </p>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* 3. Candidate Design Intent (Inferred, Advisory Only) */}
        {activeEvaluation && (
          <section className={styles.section} aria-labelledby="inferred-heading">
            <div className={styles.sectionHeader}>
              <h2 id="inferred-heading" className={styles.sectionTitle}>
                Candidate Design Intent
              </h2>
              <span className={styles.sectionMeta}>
                Inferred advisory summary · No policy force
              </span>
            </div>

            {candidateSummary.observedColors.length > 0 && (
              <div className={styles.candidateSummaryCard} data-testid="candidate-token-card">
                <div className={styles.candidateTokenLead}>
                  <div className={styles.swatchRow}>
                    <span
                      className={`${styles.swatch} ${styles.swatchLarge}`}
                      style={{ backgroundColor: candidateSummary.suggestedColor ?? '#e5dfef' }}
                      aria-hidden="true"
                    />
                    <div>
                      <div className={styles.candidateTokenTitle}>
                        Candidate Primary CTA Color:{' '}
                        <span className={styles.mono}>
                          {candidateSummary.suggestedColor ?? 'Multiple observed'}
                        </span>
                      </div>
                      <p className={styles.mutedText}>
                        {candidateSummary.kind === 'matching'
                          ? `Matching across ${candidateSummary.viewportKeys.length} viewport${candidateSummary.viewportKeys.length === 1 ? '' : 's'} · Advisory only — approval does not modify site code.`
                          : candidateSummary.kind === 'divergent'
                            ? `Divergent fills observed (${candidateSummary.observedColors.join(', ')}) · Advisory only — approval does not modify site code.`
                            : `Incomplete verified cohort pairs (${candidateSummary.observedColors.join(', ')}) · Advisory only.`}
                      </p>
                    </div>
                  </div>
                  <div className={styles.candidateActions}>
                    <a href="#evidence-heading" className={styles.inlineLink}>
                      View supporting evidence →
                    </a>
                    {canApproveFromBrowser && (
                      <>
                        <button
                          type="button"
                          className={`${styles.button} ${styles.buttonPrimary}`}
                          disabled={!canStandardize}
                          onClick={() => setStandardizeOpen(true)}
                        >
                          Standardize
                        </button>
                        {eligibleExceptionSlots.length > 0 && (
                          <button
                            type="button"
                            className={styles.button}
                            disabled={!canApproveException}
                            onClick={() => setExceptionOpen(true)}
                          >
                            Approve Exception
                          </button>
                        )}
                      </>
                    )}
                  </div>
                </div>
              </div>
            )}

            <div className={styles.inferredList}>
              {filteredViewports.map((vpEval) => (
                <div key={vpEval.viewportKey} className={styles.inferredItem}>
                  <strong>{vpEval.viewport.width}×{vpEval.viewport.height}:</strong>{' '}
                  {vpEval.inferred ? (
                    <>
                      {vpEval.inferred.summary}
                      <div className={styles.inferredMeta}>
                        Method: <span className={styles.mono}>{vpEval.inferred.method} v{vpEval.inferred.version}</span> ·
                        Observations:{' '}
                        <span className={styles.mono}>
                          {vpEval.inferred.observationIds.map((id) => `${id.slice(0, 12)}…`).join(', ')}
                        </span>
                      </div>
                    </>
                  ) : (
                    <span className={styles.mutedText}>
                      No candidate intent inferred because verified comparable evidence is incomplete for this viewport.
                    </span>
                  )}
                </div>
              ))}
            </div>
          </section>
        )}

        {/* 4. Supporting Evidence & Provenance */}
        {activeSet && activeSet.observations.length > 0 && (
          <section className={styles.section} aria-labelledby="evidence-heading">
            <div className={styles.sectionHeader}>
              <h2 id="evidence-heading" className={styles.sectionTitle}>
                Slot &amp; Screenshot Evidence ({filteredObservations.length})
              </h2>
              <span className={styles.sectionMeta}>
                Full viewport captures anchored to verified CTA bounds
              </span>
            </div>

            {filteredObservations.length === 0 ? (
              <p className={styles.mutedText}>No observations match the selected filters.</p>
            ) : (
              <div className={styles.evidenceGrid}>
                {filteredObservations.map((obs) => {
                  const isReview = obs.evaluationStatus === 'needs_review';
                  const isUnavailable = obs.evaluationStatus === 'not_evaluated';
                  const entryClass = isReview
                    ? `${styles.evidenceEntry} ${styles.evidenceEntryReview}`
                    : isUnavailable
                      ? `${styles.evidenceEntry} ${styles.evidenceEntryUnavailable}`
                      : styles.evidenceEntry;

                  const scopeKey = observationScopeKey(obs);
                  return (
                    <article key={scopeKey} className={entryClass}>
                      <div className={styles.evidenceHeader}>
                        <div>
                          <span className={styles.routeLabel}>{obs.route}</span>{' '}
                          <span className={styles.mutedText}>
                            · {obs.viewport.width}×{obs.viewport.height}
                          </span>
                        </div>
                        <span className={`${styles.statusPill} ${slotStatusPill(obs.evaluationStatus)}`}>
                          {obs.evaluationStatus}
                        </span>
                      </div>

                      {obs.color && (
                        <div className={styles.swatchRow}>
                          {obs.color.normalized && (
                            <span
                              className={styles.swatch}
                              style={{ backgroundColor: obs.color.normalized }}
                              aria-hidden="true"
                            />
                          )}
                          <span className={styles.hexLabel}>
                            {obs.color.normalized ?? 'Unverified fill'}
                          </span>
                          <span className={`${styles.mutedText} ${styles.mono}`}>
                            {obs.color.computed}
                          </span>
                        </div>
                      )}

                      {obs.reason && (
                        <p className={styles.reasonLine}>
                          <strong className={styles.mono}>{obs.reason.code}:</strong> {obs.reason.detail}
                        </p>
                      )}

                      {obs.element && obs.classification ? (
                        <dl className={styles.kvInline}>
                          <div>
                            <dt className={styles.kvKey}>Accessible Name</dt>
                            <dd className={styles.kvVal}>{obs.element.accessibleName}</dd>
                          </div>
                          <div>
                            <dt className={styles.kvKey}>Selector</dt>
                            <dd className={`${styles.kvVal} ${styles.mono}`}>{obs.element.selector}</dd>
                          </div>
                          <div>
                            <dt className={styles.kvKey}>Role &amp; Action</dt>
                            <dd className={`${styles.kvVal} ${styles.mono}`}>
                              {obs.classification.browserRole} · {obs.classification.workflowAction ?? obs.classification.nativeAction}
                            </dd>
                          </div>
                        </dl>
                      ) : (
                        <p className={styles.slotMeta}>
                          Producer: <span className={styles.mono}>{obs.provenance.producerVersion}</span>
                        </p>
                      )}

                      <ObservationThumbnail
                        key={scopeKey}
                        obs={obs}
                        onInspect={(selected) =>
                          setInspectedSelection({
                            projectId: selected.projectId,
                            revisionId: selected.revisionId,
                            captureSetId: selected.captureSetId,
                            observationId: selected.observationId,
                          })
                        }
                      />
                    </article>
                  );
                })}
              </div>
            )}

            {/* Excluded non-cohort controls table */}
            {filteredExcluded.length > 0 && (
              <details className={styles.disclosure} open>
                <summary className={styles.disclosureSummary}>
                  Excluded Non-Cohort Controls ({filteredExcluded.length})
                </summary>
                <div className={styles.tableWrap} style={{ marginTop: 8 }}>
                  <table className={styles.table}>
                    <caption className={styles.tableCaption}>
                      Controls outside the approved checkout_progression comparison cohort
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Route</th>
                        <th scope="col">Viewport</th>
                        <th scope="col">Cohort</th>
                        <th scope="col">Role &amp; Action</th>
                      </tr>
                    </thead>
                    <tbody>
                      {filteredExcluded.map((item) => (
                        <tr key={item.observationId}>
                          <td className={styles.mono}>{item.route}</td>
                          <td className={styles.mono}>{viewportKeyOf(item.viewport).replace('@1', '')}</td>
                          <td className={styles.mono}>{item.cohort ?? 'unresolved'}</td>
                          <td className={styles.mono}>
                            {item.browserRole
                              ? `${item.browserRole} · ${item.workflowAction ?? 'unmapped'}`
                              : 'ambiguous / unresolved'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </details>
            )}

            {/* Collapsible full technical provenance for verification */}
            <details className={styles.disclosure}>
              <summary className={styles.disclosureSummary}>
                Technical Provenance &amp; Digests
              </summary>
              <dl className={styles.provenanceGrid}>
                <div>
                  <dt className={styles.kvKey}>Project ID</dt>
                  <dd className={`${styles.kvVal} ${styles.mono}`}>{state.selectedProjectId || '—'}</dd>
                </div>
                <div>
                  <dt className={styles.kvKey}>Pinned Revision ID</dt>
                  <dd className={`${styles.kvVal} ${styles.mono}`}>{state.selectedRevisionId || '—'}</dd>
                </div>
                <div>
                  <dt className={styles.kvKey}>Capture Set ID</dt>
                  <dd className={`${styles.kvVal} ${styles.mono}`}>{state.selectedCaptureSetId || '—'}</dd>
                </div>
                <div>
                  <dt className={styles.kvKey}>Bundle SHA-256</dt>
                  <dd className={`${styles.kvVal} ${styles.mono}`}>{activeSet.bundleSha256 ?? '—'}</dd>
                </div>
                <div>
                  <dt className={styles.kvKey}>Render Mode &amp; State</dt>
                  <dd className={`${styles.kvVal} ${styles.mono}`}>
                    {activeSet.renderMode} · {activeSet.stateId}
                  </dd>
                </div>
                <div>
                  <dt className={styles.kvKey}>Producer / Mapping</dt>
                  <dd className={`${styles.kvVal} ${styles.mono}`}>
                    {activeSet.producerVersions.join(', ') || 'none'} · {activeSet.workflowMappingVersion}
                  </dd>
                </div>
                <div>
                  <dt className={styles.kvKey}>Contract Version</dt>
                  <dd className={`${styles.kvVal} ${styles.mono}`}>{activeSet.contractVersion}</dd>
                </div>
                {activeSet.timings && (
                  <div>
                    <dt className={styles.kvKey}>Capture Session</dt>
                    <dd className={styles.kvVal}>
                      {activeSet.timings.attemptedSlots} slots · {activeSet.timings.chromiumLaunches} launch ·{' '}
                      {Math.round(activeSet.timings.sessionMs)} ms · {activeSet.timings.blockedRequests} blocked
                    </dd>
                  </div>
                )}
              </dl>
            </details>
          </section>
        )}

        {/* 5. Approved Policy & M4 Owner Approval Workflow */}
        <section className={styles.section} aria-labelledby="policy-heading">
          <div className={styles.sectionHeader}>
            <h2 id="policy-heading" className={styles.sectionTitle}>
              Approved Policy
            </h2>
            <span className={styles.sectionMeta}>
              {state.policyLatestVersion > 0 ? `Latest: v${state.policyLatestVersion}` : 'No approved policy yet'} ·{' '}
              {state.selectedPolicyVersion !== null
                ? `Evaluating v${state.selectedPolicyVersion}`
                : 'Observed & advisory only'}
            </span>
          </div>

          <p className={styles.policyFooter}>
            Approving a policy records a versioned designer decision only. It never modifies website HTML, CSS, capture receipts, or WCAG outcomes.
          </p>

          {/* Approval success feedback */}
          {state.lastApprovalNotice && (
            <div className={styles.noticeSuccess} role="status">
              <div>
                <strong>
                  Approved policy v{state.lastApprovalNotice.policyVersion} ({formatPolicyActionLabel(state.lastApprovalNotice.action)}).
                </strong>{' '}
                Recorded by <span className={styles.mono}>{state.lastApprovalNotice.decidedBy}</span> at{' '}
                <span className={styles.mono}>{formatUtcTimestamp(state.lastApprovalNotice.decidedAt)}</span>.
                Website code was not changed.
              </div>
              <button
                type="button"
                className={styles.button}
                onClick={onDismissApprovalNotice}
              >
                Dismiss
              </button>
            </div>
          )}

          {/* Owner session error */}
          {state.ownerSessionStatus === 'error' && (
            <div className={styles.noticeAlert} role="alert">
              <strong>
                Owner session unavailable
                {state.ownerSessionErrorCode ? ` (${state.ownerSessionErrorCode})` : ''}:
              </strong>{' '}
              {state.ownerSessionError} Read-only evidence inspection remains available.
            </div>
          )}

          {/* Policy history error */}
          {state.policyHistoryStatus === 'error' && (
            <div className={styles.noticeAlert} role="alert">
              <strong>
                Failed to load policy history
                {state.policyHistoryErrorCode ? ` (${state.policyHistoryErrorCode})` : ''}:
              </strong>{' '}
              {state.policyHistoryError}{' '}
              <button type="button" className={styles.button} onClick={onRefresh} style={{ marginLeft: 8 }}>
                Retry
              </button>
            </div>
          )}

          {/* Policy write availability & owner session controls */}
          <div className={styles.policyControlBar}>
            {!ownerWritesEnabled ? (
              <div className={styles.policyNoticeInline} data-testid="policy-writes-disabled-notice">
                <strong>Policy writes disabled.</strong> This server is running in read-only mode. Observed evidence, policy history, and explicit policy evaluations remain available.
              </div>
            ) : !browserApprovalAvailable ? (
              <div className={styles.policyNoticeInline} data-testid="browser-approval-unavailable-notice">
                <strong>Browser approval unavailable.</strong> Operator owner-session authentication is not configured on this server. Read-only inspection remains available.
              </div>
            ) : !activeOwnerSession ? (
              <div className={styles.ownerSignInBox}>
                <form onSubmit={handleSignInSubmit} noValidate className={styles.ownerSignInForm}>
                  <div className={styles.ownerSignInField}>
                    <label htmlFor="owner-secret-input" className={styles.fieldLabel}>
                      Owner session credential
                    </label>
                    <input
                      id="owner-secret-input"
                      name="ownerSecret"
                      type="password"
                      autoComplete="current-password"
                      className={`${styles.input} ${styles.inputMono}`}
                      style={{ minWidth: 220 }}
                      value={ownerSecretInput}
                      aria-invalid={signInFeedback && !signInFeedback.ok ? 'true' : 'false'}
                      aria-describedby={signInFeedback && !signInFeedback.ok ? 'owner-signin-error' : undefined}
                      onChange={(e) => {
                        setOwnerSecretInput(e.target.value);
                        if (signInFeedback) setSignInFeedback(null);
                      }}
                      placeholder="Enter operator credential"
                    />
                  </div>
                  <button
                    type="submit"
                    className={`${styles.button} ${styles.buttonPrimary}`}
                    style={{ height: 32, alignSelf: 'flex-end' }}
                    disabled={signingIn}
                  >
                    {signingIn ? 'Signing in…' : 'Sign in to approve'}
                  </button>
                </form>
                <p className={styles.mutedText}>
                  Credential is submitted once to mint a local HttpOnly session cookie and cleared immediately from browser state.
                </p>
                {signInFeedback && !signInFeedback.ok && (
                  <p id="owner-signin-error" className={styles.fieldError} role="alert">
                    <strong>
                      Sign-in failed
                      {signInFeedback.code ? ` (${signInFeedback.code})` : ''}:
                    </strong>{' '}
                    {signInFeedback.error}
                  </p>
                )}
              </div>
            ) : (
              <div className={styles.ownerSignedInRow}>
                <div>
                  <span className={styles.kvKey}>Signed in as</span>
                  <div className={styles.kvVal}>
                    <strong className={styles.mono}>{activeOwnerSession.reviewerId}</strong>{' '}
                    <span className={styles.mutedText}>
                      · expires <span className={styles.mono}>{formatUtcTimestamp(activeOwnerSession.expiresAt)}</span>
                    </span>
                  </div>
                </div>
                <div className={styles.policyActionButtons}>
                  <button
                    type="button"
                    className={`${styles.button} ${styles.buttonPrimary}`}
                    disabled={!canStandardize}
                    onClick={() => setStandardizeOpen(true)}
                  >
                    Standardize Primary CTA
                  </button>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={!canApproveException}
                    onClick={() => setExceptionOpen(true)}
                  >
                    Approve Scoped Exception
                  </button>
                  <button
                    type="button"
                    className={styles.button}
                    disabled={signingOut}
                    onClick={handleSignOutClick}
                  >
                    {signingOut ? 'Signing out…' : 'Sign out'}
                  </button>
                </div>
              </div>
            )}

            <div className={styles.policyEvalRow}>
              <label htmlFor="intent-policy-version-select" className={styles.fieldLabel}>
                Evaluate against explicit policy version
              </label>
              <select
                id="intent-policy-version-select"
                className={`${styles.select} ${styles.inputMono}`}
                value={state.selectedPolicyVersion !== null ? String(state.selectedPolicyVersion) : ''}
                onChange={(e) => {
                  const val = e.target.value;
                  onSelectPolicyVersion(val ? Number(val) : null);
                }}
              >
                <option value="">None (Observed &amp; advisory only)</option>
                {pinnedPolicyMissingFromHistory && (
                  <option value={String(state.selectedPolicyVersion)}>
                    v{state.selectedPolicyVersion} (pinned · unavailable)
                  </option>
                )}
                {state.policyVersions.map((ver) => (
                  <option key={ver.policyVersion} value={String(ver.policyVersion)}>
                    v{ver.policyVersion} — {formatPolicyActionLabel(ver.action)}
                    {ver.rule ? ` (${ver.rule.targetColor})` : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Policy version history table */}
          {state.policyVersions.length > 0 && (
            <div className={styles.tableWrap} style={{ marginTop: 12 }}>
              <table className={styles.table}>
                <caption className={styles.tableCaption}>
                  Immutable policy version history for project {state.selectedProjectId}
                </caption>
                <thead>
                  <tr>
                    <th scope="col">Version</th>
                    <th scope="col">Decision</th>
                    <th scope="col">Target &amp; Exceptions</th>
                    <th scope="col">Approved By &amp; Time</th>
                    <th scope="col">Rationale</th>
                    <th scope="col">Evaluation</th>
                  </tr>
                </thead>
                <tbody>
                  {[...state.policyVersions].reverse().map((ver) => {
                    const isSelected = state.selectedPolicyVersion === ver.policyVersion;
                    return (
                      <tr key={ver.policyVersion}>
                        <td className={styles.mono} style={{ fontWeight: 700, whiteSpace: 'nowrap' }}>
                          v{ver.policyVersion}
                        </td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <span
                            className={`${styles.statusPill} ${
                              ver.action === 'approve_scoped_exception'
                                ? styles.pillException
                                : ver.status === 'approved'
                                  ? styles.pillVerified
                                  : styles.pillUnavailable
                            }`}
                          >
                            {formatPolicyActionLabel(ver.action)}
                          </span>
                        </td>
                        <td className={styles.mono}>
                          {ver.rule ? (
                            <span className={styles.swatchRow} style={{ gap: 6 }}>
                              <span
                                className={styles.swatch}
                                style={{
                                  width: 14,
                                  height: 14,
                                  borderRadius: 4,
                                  backgroundColor: ver.rule.targetColor,
                                }}
                                aria-hidden="true"
                              />
                              <span>{ver.rule.targetColor}</span>
                              {ver.exceptions.length > 0 && (
                                <span className={styles.mutedText}>
                                  ({ver.exceptions.length} exc: {ver.exceptions.map((e) => e.allowedColor).join(', ')})
                                </span>
                              )}
                            </span>
                          ) : (
                            <span className={styles.mutedText}>No active rule</span>
                          )}
                        </td>
                        <td className={styles.tableLocations}>
                          <div className={styles.mono}>{ver.decidedBy}</div>
                          <div className={styles.mutedText}>
                            {formatUtcTimestamp(ver.decidedAt)} · {ver.authMode}
                          </div>
                        </td>
                        <td className={styles.tableLocations}>{ver.rationale}</td>
                        <td style={{ whiteSpace: 'nowrap' }}>
                          <button
                            type="button"
                            className={`${styles.button} ${isSelected ? styles.buttonPrimary : ''}`}
                            onClick={() => onSelectPolicyVersion(isSelected ? null : ver.policyVersion)}
                          >
                            {isSelected ? 'Clear' : `Evaluate v${ver.policyVersion}`}
                          </button>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </main>

      <ScreenshotInspectorDialog
        observation={inspectedObservation}
        onClose={() => setInspectedSelection(null)}
      />

      <StandardizePolicyDialog
        open={standardizeOpen}
        revisionId={state.selectedRevisionId}
        captureSetId={state.selectedCaptureSetId}
        latestPolicyVersion={state.policyLatestVersion}
        eligibleViewports={eligibleStandardizeViewports}
        initialTargetColor={candidateSummary.suggestedColor}
        onSubmit={onSubmitPolicyDecision}
        onClose={() => setStandardizeOpen(false)}
      />

      <ScopedExceptionDialog
        open={exceptionOpen}
        revisionId={state.selectedRevisionId}
        captureSetId={state.selectedCaptureSetId}
        latestPolicy={latestPolicy}
        eligibleSlots={eligibleExceptionSlots}
        onSubmit={onSubmitPolicyDecision}
        onClose={() => setExceptionOpen(false)}
      />

      <EvaluationReportDialog
        snapshot={reportSnapshot}
        onClose={() => setReportSnapshot(null)}
      />
    </div>
  );
}

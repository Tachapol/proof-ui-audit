'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type { ProjectPageNode } from '@/lib/project';
import type {
  ApiJourneyStepArtifact,
  DecisionCandidate,
  JourneyRunLifecycleStatus,
} from '@/lib/project/journey/contract';
import { isSafeJourneyArtifactUrl } from '@/lib/project-map/journey-api';
import type {
  JourneyOverlayModel,
  JourneyOverlayStep,
} from '@/lib/project-map/journey-state';
import type { JourneySessionController } from '@/lib/project-map/use-journey-session';
import {
  AlertTriangle,
  ArrowRight,
  Eye,
  EyeOff,
  Info,
  Maximize2,
  RefreshCw,
} from 'lucide-react';
import { JourneyScreenshotDialog } from './JourneyScreenshotDialog';
import { StatusDot } from './StatusBadges';
import styles from './project-map.module.css';

interface JourneyInspectorPanelProps {
  journey: JourneySessionController;
  overlay: JourneyOverlayModel | null;
  pages: ProjectPageNode[];
  onSelectPage: (pageId: string) => void;
}

type CandidateFilter = 'included' | 'excluded_in_scope' | 'out_of_scope' | 'all';

function shortId(value: string | null | undefined, head = 14): string {
  if (!value) return '—';
  return value.length > head ? `${value.slice(0, head)}…` : value;
}

function formatMs(ms: number | null | undefined): string {
  if (ms === null || ms === undefined || !Number.isFinite(ms)) return 'Unavailable';
  return `${ms.toFixed(ms >= 100 ? 1 : 2)} ms`;
}

function formatRunStatus(status: JourneyRunLifecycleStatus): string {
  switch (status) {
    case 'completed':
      return 'Completed';
    case 'completed_failed':
      return 'Completed (failed checks)';
    case 'partial':
      return 'Partial (integrity issues)';
    case 'not_evaluated':
      return 'Not evaluated';
    case 'queued':
      return 'Queued';
    case 'running':
      return 'Running';
    case 'interrupted':
      return 'Interrupted';
  }
}

function formatReasonCode(code: string): string {
  return code.replaceAll('_', ' ');
}

function transitionBadgeLabel(kind: JourneyOverlayStep['transitionKind']): string {
  if (kind === 'same_page_state') return 'Same-page state';
  if (kind === 'route_navigation') return 'Route transition';
  return 'Unresolved';
}

function stepStatusLabel(status: JourneyOverlayStep['status']): string {
  if (status === 'passed') return 'Passed';
  if (status === 'failed') return 'Failed';
  return 'Unverified';
}

function formatCandidateReason(reason: DecisionCandidate['inclusionOrExclusionReason']): string {
  return reason.replaceAll('_', ' ');
}

export function JourneyInspectorPanel({
  journey,
  overlay,
  pages,
  onSelectPage,
}: JourneyInspectorPanelProps) {
  const { state } = journey;
  const [candidateFilter, setCandidateFilter] = useState<CandidateFilter>('included');
  const [screenshotSide, setScreenshotSide] = useState<'after' | 'before'>('after');
  const [dialogOpen, setDialogOpen] = useState(false);
  const [imgErrorKey, setImgErrorKey] = useState<string | null>(null);

  const pageTitleById = useMemo(
    () => new Map(pages.map((p) => [p.pageId, p.title])),
    [pages],
  );
  const titleFor = (pageId: string | null) =>
    pageId ? (pageTitleById.get(pageId) ?? pageId) : 'Unresolved';

  const manifest = useMemo(
    () =>
      state.manifests.find((m) => m.journeyId === state.runDetail?.journeyId) ??
      state.manifests[0],
    [state.manifests, state.runDetail?.journeyId],
  );

  const readyOverlay = overlay?.status === 'ready' ? overlay : null;
  const reportParams = new URLSearchParams({ project: state.projectId, revision: state.revisionId });
  if (readyOverlay) {
    reportParams.set('journeyRun', readyOverlay.runId);
    reportParams.set('viewport', readyOverlay.viewportKey);
  } else if (state.runPinned && state.selectedRunId) {
    reportParams.set('journeyRun', state.selectedRunId);
    if (state.selectedViewportKey) reportParams.set('viewport', state.selectedViewportKey);
  }
  const unavailableViewport =
    overlay?.status === 'viewport_unavailable' ? overlay : null;

  const activeStep = useMemo(() => {
    if (!readyOverlay || readyOverlay.steps.length === 0) return null;
    if (state.selectedStepNumber !== null) {
      return (
        readyOverlay.steps.find((s) => s.stepNumber === state.selectedStepNumber) ??
        readyOverlay.steps[0]
      );
    }
    return readyOverlay.steps[0];
  }, [readyOverlay, state.selectedStepNumber]);

  const activeStepNumber = activeStep?.stepNumber ?? null;
  const hasAfterArtifact = Boolean(activeStep?.afterArtifact);
  const hasBeforeArtifact = Boolean(activeStep?.beforeArtifact);
  const afterArtifactId = activeStep?.afterArtifact?.artifactId ?? '';
  const beforeArtifactId = activeStep?.beforeArtifact?.artifactId ?? '';

  useEffect(() => {
    setImgErrorKey(null);
    setScreenshotSide(!hasAfterArtifact && hasBeforeArtifact ? 'before' : 'after');
  }, [
    state.selectedRunId,
    state.selectedViewportKey,
    activeStepNumber,
    hasAfterArtifact,
    hasBeforeArtifact,
    afterArtifactId,
    beforeArtifactId,
  ]);

  const activeArtifact: ApiJourneyStepArtifact | null = activeStep
    ? screenshotSide === 'before' && activeStep.beforeArtifact
      ? activeStep.beforeArtifact
      : (activeStep.afterArtifact ?? activeStep.beforeArtifact)
    : null;
  const activeArtifactIsPreAction = Boolean(
    activeStep && activeArtifact && activeArtifact === activeStep.beforeArtifact,
  );
  const activeArtifactScopeKey = activeArtifact
    ? `${state.projectId}:${state.revisionId}:${state.selectedRunId}:${activeArtifact.viewportRunId}:${activeArtifact.artifactId}`
    : '';
  const activeArtifactSafeUrl =
    activeArtifact &&
    readyOverlay &&
    isSafeJourneyArtifactUrl(activeArtifact.artifactUrl, {
      projectId: readyOverlay.projectId,
      revisionId: readyOverlay.revisionId,
      runId: readyOverlay.runId,
      artifactId: activeArtifact.artifactId,
    })
      ? activeArtifact.artifactUrl
      : null;

  const candidateGroups = useMemo(() => {
    const dp = activeStep?.decisionPoint;
    if (!dp) {
      return {
        included: [] as DecisionCandidate[],
        excludedInScope: [] as DecisionCandidate[],
        outOfScope: [] as DecisionCandidate[],
        all: [] as DecisionCandidate[],
      };
    }
    const included = dp.candidates.filter((c) => c.inclusionStatus === 'included');
    const excludedInScope = dp.candidates.filter(
      (c) => c.inDecisionScope && c.inclusionStatus === 'excluded',
    );
    const outOfScope = dp.candidates.filter((c) => !c.inDecisionScope);
    return { included, excludedInScope, outOfScope, all: dp.candidates };
  }, [activeStep?.decisionPoint]);

  const filteredCandidates = useMemo(() => {
    switch (candidateFilter) {
      case 'included':
        return candidateGroups.included;
      case 'excluded_in_scope':
        return candidateGroups.excludedInScope;
      case 'out_of_scope':
        return candidateGroups.outOfScope;
      case 'all':
        return candidateGroups.all;
    }
  }, [candidateFilter, candidateGroups]);

  const availableRunOptions = useMemo(() => {
    const exists =
      !state.selectedRunId ||
      state.runs.some((r) => r.runId === state.selectedRunId);
    return { exists };
  }, [state.runs, state.selectedRunId]);

  const vpRun = readyOverlay?.viewportRun ?? null;
  const dc = vpRun?.decisionComplexity ?? null;
  const interpretation =
    state.evaluation?.interpretation ??
    (dc
      ? {
          isMeasuredFact: dc.interpretation.isMeasuredFact,
          hasPolicyOrPassFailForce: dc.interpretation.hasPolicyOrPassFailForce,
          reference: dc.reference,
          summary: dc.interpretation.summary,
          notes: dc.interpretation.notes,
        }
      : null);

  return (
    <div className="space-y-4 p-4 text-xs" data-testid="journey-inspector-panel">
      {/* 1. Run Selector, Viewport Switcher & Read-Only Controls */}
      <section aria-label="Journey run selection" className="space-y-2.5">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="text-xs font-semibold text-[#1F1B2E]">
              {manifest?.name ?? 'Interactive Journey Inspection'}
            </h3>
            {manifest && (
              <p className="mt-0.5 text-[11px] leading-relaxed text-[#5E5A78]">
                {manifest.goal}
              </p>
            )}
          </div>
          <span className="shrink-0 rounded border border-[#E5DFEF] bg-[#FAF9FC] px-1.5 py-0.5 text-[10px] font-medium text-[#5E5A78]">
            Read-only
          </span>
        </div>

        <Link href={`/report?${reportParams}`} className="inline-flex font-semibold text-[#4E3494] underline">
          Open Journey Report
        </Link>

        <div className="space-y-2 rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] p-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            <label htmlFor="pm-inspector-journey-run" className="sr-only">
              Selected journey run
            </label>
            <select
              id="pm-inspector-journey-run"
              value={state.selectedRunId}
              onChange={(e) => journey.selectRun(e.target.value)}
              className="h-7 min-w-0 flex-1 rounded-md border border-[#E5DFEF] bg-white px-2 font-mono text-[11px] text-[#1F1B2E]"
            >
              {state.runs.length === 0 && !state.selectedRunId && (
                <option value="">No journey runs for this revision</option>
              )}
              {!availableRunOptions.exists && state.selectedRunId && (
                <option value={state.selectedRunId}>
                  {shortId(state.selectedRunId, 18)} (unavailable)
                </option>
              )}
              {state.runs.map((run) => (
                <option key={run.runId} value={run.runId}>
                  {shortId(run.runId, 16)} · {formatRunStatus(run.status)} · v{run.contractVersion.replace('proofui.user-journey/', '')}
                </option>
              ))}
            </select>

            <button
              type="button"
              onClick={() => journey.setOverlayEnabled(!state.overlayEnabled)}
              disabled={!state.runDetail || state.runDetail.viewportRuns.length === 0}
              aria-pressed={state.overlayEnabled}
              className={`inline-flex h-7 shrink-0 items-center gap-1 rounded-md border px-2 text-[11px] font-medium disabled:opacity-45 ${
                state.overlayEnabled
                  ? 'border-[#7052B8] bg-[#F4F0FC] text-[#4E3494]'
                  : 'border-[#E5DFEF] bg-white text-[#5E5A78] hover:text-[#1F1B2E]'
              }`}
            >
              {state.overlayEnabled ? (
                <Eye className="h-3 w-3" aria-hidden="true" />
              ) : (
                <EyeOff className="h-3 w-3" aria-hidden="true" />
              )}
              <span>{state.overlayEnabled ? 'Overlay on' : 'Show overlay'}</span>
            </button>

            <button
              type="button"
              onClick={journey.refresh}
              aria-label="Refresh journey runs"
              className="inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-[#E5DFEF] bg-white text-[#5E5A78] hover:text-[#1F1B2E]"
              title="Refresh journey runs"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>

          {state.runDetail && state.runDetail.viewportRuns.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Journey viewport selector"
                className="inline-flex flex-wrap items-center gap-1"
              >
                {state.runDetail.viewportRuns.map((vp) => {
                  const active = state.selectedViewportKey === vp.viewportKey;
                  return (
                    <button
                      key={vp.viewportRunId}
                      type="button"
                      aria-pressed={active}
                      onClick={() => journey.selectViewport(vp.viewportKey)}
                      className={`h-6 rounded-md border px-2 font-mono text-[10.5px] font-medium ${
                        active
                          ? 'border-[#7052B8] bg-[#7052B8] text-white'
                          : 'border-[#E5DFEF] bg-white text-[#5E5A78] hover:text-[#1F1B2E]'
                      }`}
                    >
                      {vp.viewport.width}×{vp.viewport.height}@{vp.viewport.deviceScaleFactor}
                    </button>
                  );
                })}
              </div>
              <span className="font-mono text-[10px] text-[#7C7694]">
                Rev {shortId(state.revisionId, 16)}
              </span>
            </div>
          )}
        </div>
      </section>

      {/* Loading / Error / Empty States */}
      {(state.runsStatus === 'loading' || state.detailStatus === 'loading') && (
        <p role="status" className="text-[11.5px] text-[#5E5A78]">
          Loading journey evidence…
        </p>
      )}

      {state.runsStatus === 'error' && state.runsError && (
        <div
          role="alert"
          className="rounded-lg border border-[#F0B4A4] bg-[#FEF3F2] p-2.5 text-[11.5px] text-[#B42318]"
        >
          <div className="font-semibold">
            Could not load journey runs
            {state.runsErrorCode ? ` (${state.runsErrorCode})` : ''}
          </div>
          <p className="mt-0.5">{state.runsError}</p>
        </div>
      )}

      {state.detailStatus === 'error' && state.detailError && (
        <div
          role="alert"
          className="rounded-lg border border-[#F0B4A4] bg-[#FEF3F2] p-2.5 text-[11.5px] text-[#B42318]"
        >
          <div className="font-semibold">
            Selected run unavailable
            {state.detailErrorCode ? ` (${state.detailErrorCode})` : ''}
          </div>
          <p className="mt-0.5 break-words">{state.detailError}</p>
          <p className="mt-1 text-[10.5px] text-[#7A271A]">
            Pinned run <code className="font-mono">{state.selectedRunId}</code> was preserved without substituting another run.
          </p>
        </div>
      )}

      {state.runsStatus === 'empty' && !state.selectedRunId && (
        <p className="rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] p-3 text-[11.5px] text-[#5E5A78]">
          No journey runs have been recorded for revision{' '}
          <code className="font-mono">{shortId(state.revisionId, 18)}</code>.
        </p>
      )}

      {state.runDetail && state.runDetail.viewportRuns.length === 0 && (
        <div className="rounded-lg border border-[#EED28C] bg-[#FFFBEB] p-3 text-[11.5px] text-[#784700]">
          <strong>Run status: {formatRunStatus(state.runDetail.status)}.</strong>{' '}
          This run has no published viewport results to inspect yet.
        </div>
      )}

      {unavailableViewport && (
        <div
          role="alert"
          className="rounded-lg border border-[#F0B4A4] bg-[#FEF3F2] p-2.5 text-[11.5px] text-[#B42318]"
        >
          <strong>Viewport unavailable:</strong>{' '}
          <code className="font-mono">{unavailableViewport.requestedViewportKey}</code> is not
          present in run <code className="font-mono">{shortId(unavailableViewport.runId, 14)}</code>.
          Available: {unavailableViewport.availableViewports.join(', ')}. No other viewport was substituted.
        </div>
      )}

      {/* Run Provenance & Integrity Alerts */}
      {state.runDetail && readyOverlay && (
        <>
          <div className="rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] px-2.5 py-2 text-[10.5px] text-[#5E5A78] space-y-1">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="font-semibold text-[#1F1B2E]">
                Run <code className="font-mono">{shortId(readyOverlay.runId, 16)}</code>
              </span>
              <span className="font-mono text-[#7C7694]">
                {state.runDetail.contractVersion} · {state.runDetail.runnerVersion}
              </span>
            </div>
            <div className="flex flex-wrap gap-x-3 gap-y-0.5 font-mono text-[10px] text-[#7C7694]">
              <span title={readyOverlay.projectId}>project: {shortId(readyOverlay.projectId, 14)}</span>
              <span title={readyOverlay.revisionId}>rev: {shortId(readyOverlay.revisionId, 14)}</span>
              <span title={readyOverlay.viewportRun.viewportRunId}>
                vpr: {shortId(readyOverlay.viewportRun.viewportRunId, 14)}
              </span>
              <span>mode: {state.runDetail.renderMode}</span>
              {state.runDetail.bundleSha256 && (
                <span title={state.runDetail.bundleSha256}>
                  bundle: {shortId(state.runDetail.bundleSha256, 12)}
                </span>
              )}
            </div>
          </div>

          {state.runDetail.integrityFailures.length > 0 && (
            <div
              role="alert"
              className="space-y-1 rounded-lg border border-[#F0B4A4] bg-[#FEF3F2] p-2.5 text-[11px] text-[#B42318]"
            >
              <div className="flex items-center gap-1.5 font-semibold">
                <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>
                  Artifact integrity failure detected ({state.runDetail.integrityFailures.length})
                </span>
              </div>
              <ul className="space-y-0.5 pl-5 list-disc">
                {state.runDetail.integrityFailures.map((fail) => (
                  <li key={`${fail.viewportRunId}:${fail.artifactId}`}>
                    Step {fail.stepNumber} · <code className="font-mono">{shortId(fail.artifactId, 14)}</code> ·{' '}
                    <span className="font-medium">{formatReasonCode(fail.code)}</span> — {fail.detail}
                  </li>
                ))}
              </ul>
            </div>
          )}

          {readyOverlay.historicalM1Receipt && (
            <div
              role="note"
              aria-label="Historical M1 receipt notice"
              className="rounded-lg border border-[#EED28C] bg-[#FFFBEB] p-2.5 text-[11px] text-[#784700] space-y-1"
            >
              <div className="font-semibold">
                Historical M1 receipt · Decision complexity not collected
              </div>
              <p>
                Recorded under <code className="font-mono">{state.runDetail.contractVersion}</code>{' '}
                before M2 decision-point tracking (<code className="font-mono">historical_m1_not_collected</code>).
                Choice counts are intentionally unavailable and are never reconstructed from screenshots.
              </p>
            </div>
          )}

          {/* 2. Journey Summary */}
          {vpRun && (
            <section aria-labelledby="journey-summary-heading" className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <h4
                  id="journey-summary-heading"
                  className="text-[11px] font-semibold uppercase tracking-wide text-[#5E5A78]"
                >
                  Journey Summary
                </h4>
                <span className="inline-flex items-center gap-1.5 rounded border border-[#E5DFEF] bg-[#FAF9FC] px-1.5 py-0.5 text-[10.5px] font-medium text-[#1F1B2E]">
                  <StatusDot status={vpRun.overallStatus} />
                  {vpRun.overallStatus === 'passed'
                    ? 'Passed'
                    : vpRun.overallStatus === 'failed'
                      ? 'Failed'
                      : 'Not evaluated'}
                </span>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-[#E5DFEF] bg-white p-2.5">
                  <div className="text-[10.5px] text-[#7C7694]">Goal completion</div>
                  <div className="mt-0.5 text-[13px] font-semibold text-[#1F1B2E]">
                    {vpRun.taskCompleted === true
                      ? 'Completed'
                      : vpRun.taskCompleted === false
                        ? 'Not completed'
                        : 'Not evaluated'}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#5E5A78]">
                    Non-payment guard:{' '}
                    <span
                      className={
                        vpRun.goalVerification.nonPaymentGuardVerified
                          ? 'font-medium text-[#0E6B47]'
                          : 'font-medium text-[#B42318]'
                      }
                    >
                      {vpRun.goalVerification.nonPaymentGuardVerified ? 'Verified' : 'Unverified'}
                    </span>
                  </div>
                </div>

                <div className="rounded-lg border border-[#E5DFEF] bg-white p-2.5">
                  <div className="text-[10.5px] text-[#7C7694]">Intentional clicks</div>
                  <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-[#1F1B2E]">
                    {vpRun.intentionalClickCount}{' '}
                    <span className="text-[11px] font-normal text-[#5E5A78]">
                      / {vpRun.clickBudget.maxIntentionalClicks} budget
                    </span>
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#5E5A78]">
                    {vpRun.clickBudget.withinBudget === true
                      ? 'Within configured budget'
                      : vpRun.clickBudget.withinBudget === false
                        ? `Exceeded by ${vpRun.clickBudget.exceededBy}`
                        : 'Budget not evaluated'}
                  </div>
                </div>

                <div className="rounded-lg border border-[#E5DFEF] bg-white p-2.5">
                  <div className="text-[10.5px] text-[#7C7694]">Scripted duration</div>
                  <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-[#1F1B2E]">
                    {formatMs(vpRun.totalDurationMs)}
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#7C7694]">
                    Automation timing, not human behavior
                  </div>
                </div>

                <div className="rounded-lg border border-[#E5DFEF] bg-white p-2.5">
                  <div className="text-[10.5px] text-[#7C7694]">Selected viewport</div>
                  <div className="mt-0.5 font-mono text-[12px] font-semibold text-[#1F1B2E]">
                    {vpRun.viewportKey}
                  </div>
                  <div className="mt-0.5 truncate text-[10px] text-[#7C7694]">
                    {vpRun.renderEnvironment
                      ? `${vpRun.renderEnvironment.browser} ${vpRun.renderEnvironment.version}`
                      : 'Browser unavailable'}
                  </div>
                </div>
              </div>

              <div className="rounded-lg border border-[#EFEBF7] bg-[#FAF9FC] px-2.5 py-2 text-[10.5px] text-[#5E5A78] space-y-1">
                <div className="flex flex-wrap gap-x-3 gap-y-0.5 tabular-nums">
                  <span>Attempted: <strong className="text-[#1F1B2E]">{vpRun.attemptedActions.total}</strong></span>
                  <span>Completed: <strong className="text-[#1F1B2E]">{vpRun.completedActions.total}</strong></span>
                  <span>
                    Unsuccessful:{' '}
                    <strong className={vpRun.unsuccessfulAttempts.length > 0 ? 'text-[#B42318]' : 'text-[#1F1B2E]'}>
                      {vpRun.unsuccessfulAttempts.length}
                    </strong>
                  </span>
                </div>
                <p className="text-[10px] text-[#7C7694]">
                  Click budget ({vpRun.clickBudget.maxIntentionalClicks}) is a configurable study
                  target — not a universal usability requirement and does not claim a globally optimal path.
                </p>
              </div>

              {vpRun.notEvaluatedReason && (
                <div className="rounded-lg border border-[#EED28C] bg-[#FFFBEB] p-2.5 text-[11px] text-[#784700]">
                  <strong>Not-evaluated reason:</strong> {vpRun.notEvaluatedReason}
                </div>
              )}

              {vpRun.unsuccessfulAttempts.length > 0 && (
                <div
                  role="alert"
                  className="rounded-lg border border-[#F0B4A4] bg-[#FEF3F2] p-2.5 text-[11px] text-[#B42318] space-y-1"
                >
                  <div className="font-semibold">
                    Unsuccessful action attempts ({vpRun.unsuccessfulAttempts.length})
                  </div>
                  <ul className="list-disc space-y-0.5 pl-4">
                    {vpRun.unsuccessfulAttempts.map((attempt) => (
                      <li key={`${attempt.stepNumber}:${attempt.stepId}`}>
                        Step {attempt.stepNumber} (<code className="font-mono">{attempt.selector}</code>):{' '}
                        <span className="font-medium">{formatReasonCode(attempt.code)}</span> — {attempt.detail}
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {/* 3. Decision Complexity */}
          {dc && (
            <section
              aria-labelledby="decision-complexity-heading"
              className="space-y-2.5 border-t border-[#EFEBF7] pt-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h4
                  id="decision-complexity-heading"
                  className="text-[11px] font-semibold uppercase tracking-wide text-[#5E5A78]"
                >
                  Decision Complexity
                </h4>
                <span className="rounded border border-[#D4CAE8] bg-[#F6F4FB] px-1.5 py-0.5 text-[10px] font-medium text-[#4E3494]">
                  Descriptive proxy · Not pass/fail
                </span>
              </div>

              <div className="flex items-start gap-2 rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] p-2.5 text-[10.5px] leading-relaxed text-[#5E5A78]">
                <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#7052B8]" aria-hidden="true" />
                <div className="space-y-0.5">
                  <p>
                    Hick-inspired structural proxy (<code className="font-mono">{dc.formula}</code>).
                    <strong> Not a WCAG violation</strong>, not measured human reaction time or
                    cognitive load, and <strong>not a validated usability pass/fail score</strong>.
                  </p>
                  <p className="text-[10px] text-[#7C7694]">
                    Ref: {dc.reference.citation} DOI:{' '}
                    <code className="font-mono">{dc.reference.doi}</code>
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div className="rounded-lg border border-[#E5DFEF] bg-white p-2.5">
                  <div className="text-[10.5px] text-[#7C7694]">Decision-point coverage</div>
                  <div className="mt-0.5 text-[13px] font-semibold tabular-nums text-[#1F1B2E]">
                    {dc.observed.coverage.evaluatedDecisionPoints}/
                    {dc.observed.coverage.plannedDecisionPoints}{' '}
                    <span className="text-[11px] font-normal text-[#5E5A78]">
                      ({Math.round(dc.observed.coverage.coverageRatio * 100)}%)
                    </span>
                  </div>
                  <div className="mt-0.5 text-[10px] text-[#5E5A78]">
                    {dc.availability === 'historical_m1_not_collected'
                      ? 'Unavailable (historical_m1_not_collected)'
                      : `${dc.observed.coverage.notEvaluatedDecisionPoints} unavailable`}
                  </div>
                </div>

                <div className="rounded-lg border border-[#E5DFEF] bg-white p-2.5">
                  <div className="text-[10.5px] text-[#7C7694]">Peak complexity</div>
                  {dc.observed.peakDecisionComplexity ? (
                    <>
                      <div className="mt-0.5 font-mono text-[13px] font-semibold tabular-nums text-[#1F1B2E]">
                        D = {dc.observed.peakDecisionComplexity.decisionComplexityIndex.toFixed(4)}
                      </div>
                      <div className="mt-0.5 text-[10px] text-[#5E5A78] tabular-nums">
                        Step {dc.observed.peakDecisionComplexity.stepNumber} · n ={' '}
                        {dc.observed.peakDecisionComplexity.eligibleChoiceCount}
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="mt-0.5 text-[12px] font-medium text-[#7C7694]">
                        Unavailable
                      </div>
                      <div className="mt-0.5 text-[10px] text-[#7C7694]">
                        No evaluated decision points
                      </div>
                    </>
                  )}
                </div>
              </div>

              {dc.observed.perStep.length > 0 && (
                <div
                  role="region"
                  aria-label="Decision complexity per step"
                  tabIndex={0}
                  className={styles.decisionTableWrap}
                >
                  <table className={styles.decisionTable}>
                    <caption className="sr-only">
                      Per-decision-point eligible choice counts and Hick-inspired complexity index
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Step</th>
                        <th scope="col">Status</th>
                        <th scope="col">n</th>
                        <th scope="col">D</th>
                        <th scope="col">Excl / OOS</th>
                      </tr>
                    </thead>
                    <tbody>
                      {dc.observed.perStep.map((row) => {
                        const stepObj = readyOverlay.steps.find(
                          (s) => s.stepNumber === row.stepNumber,
                        );
                        const isSelected = activeStep?.stepNumber === row.stepNumber;
                        return (
                          <tr
                            key={`${row.stepNumber}:${row.stepId}`}
                            className={isSelected ? 'bg-[#F4F0FC]' : undefined}
                          >
                            <th scope="row">
                              <button
                                type="button"
                                onClick={() => {
                                  journey.selectStep(row.stepNumber);
                                  if (stepObj) onSelectPage(stepObj.sourcePageId);
                                }}
                                className="text-left font-medium text-[#4E3494] hover:underline"
                              >
                                Step {row.stepNumber}
                                {stepObj ? ` · ${stepObj.actionLabel}` : ''}
                              </button>
                              {row.scopeId && (
                                <div className="font-mono text-[9.5px] font-normal text-[#7C7694]">
                                  {row.scopeId}
                                </div>
                              )}
                            </th>
                            <td>
                              {row.status === 'observed' ? (
                                <span className="inline-flex items-center rounded border border-[#D4CAE8] bg-[#F6F4FB] px-1.5 py-0.5 text-[10px] font-medium text-[#4E3494]">
                                  Observed
                                </span>
                              ) : (
                                <div className="space-y-0.5">
                                  <span className="inline-flex items-center rounded border border-[#EED28C] bg-[#FFFBEB] px-1.5 py-0.5 text-[10px] font-medium text-[#784700]">
                                    Unavailable
                                  </span>
                                  {row.notEvaluatedReason && (
                                    <div className="font-mono text-[9.5px] text-[#784700]">
                                      {row.notEvaluatedReason.code}
                                    </div>
                                  )}
                                </div>
                              )}
                            </td>
                            <td className="font-mono tabular-nums">
                              {row.eligibleChoiceCount ?? '—'}
                            </td>
                            <td className="font-mono font-semibold tabular-nums">
                              {row.decisionComplexityIndex !== null
                                ? row.decisionComplexityIndex.toFixed(4)
                                : '—'}
                            </td>
                            <td className="font-mono text-[10.5px] tabular-nums text-[#5E5A78]">
                              {row.excludedCandidateCount ?? '—'} /{' '}
                              {row.outOfScopeCandidateCount ?? '—'}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}

              {interpretation && (
                <div className="rounded-lg border border-[#E5DFEF] bg-[#FCFBFE] p-2.5 text-[10.5px] text-[#5E5A78] space-y-1">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="font-semibold text-[#1F1B2E]">Interpretation notes</span>
                    <span className="text-[9.5px] uppercase tracking-wide text-[#7C7694]">
                      Advisory · Not measured fact · No pass/fail force
                    </span>
                  </div>
                  <p className="text-[#1F1B2E]">{interpretation.summary}</p>
                  <ul className="list-disc space-y-0.5 pl-4 text-[10px]">
                    {interpretation.notes.map((note) => (
                      <li key={note}>{note}</li>
                    ))}
                  </ul>
                </div>
              )}
            </section>
          )}

          {/* 4. Executed Step Timeline & Step Inspector */}
          <section
            aria-labelledby="journey-steps-heading"
            className="space-y-2.5 border-t border-[#EFEBF7] pt-3"
          >
            <div className="flex items-center justify-between gap-2">
              <h4
                id="journey-steps-heading"
                className="text-[11px] font-semibold uppercase tracking-wide text-[#5E5A78]"
              >
                Executed Steps ({readyOverlay.steps.length})
              </h4>
              <span className="text-[10px] text-[#7C7694]">
                Select step to inspect
              </span>
            </div>

            {readyOverlay.steps.length === 0 ? (
              <p className="text-[11px] text-[#5E5A78]">
                No step traces were recorded for this viewport run.
              </p>
            ) : (
              <ol className="divide-y divide-[#F1EDF8] rounded-lg border border-[#E5DFEF] bg-white">
                {readyOverlay.steps.map((step) => {
                  const isActive = activeStep?.stepNumber === step.stepNumber;
                  return (
                    <li key={`${step.stepNumber}:${step.stepId}`}>
                      <button
                        type="button"
                        aria-pressed={isActive}
                        onClick={() => {
                          journey.selectStep(step.stepNumber);
                          onSelectPage(step.sourcePageId);
                        }}
                        className={`flex w-full items-start gap-2.5 px-3 py-2 text-left transition-colors ${
                          isActive ? 'bg-[#F4F0FC]' : 'hover:bg-[#FAF9FC]'
                        }`}
                      >
                        <span
                          className={`mt-0.5 inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full font-mono text-[10.5px] font-semibold ${
                            step.status === 'failed'
                              ? 'bg-[#B42318] text-white'
                              : step.status === 'not_evaluated'
                                ? 'bg-[#6E6888] text-white'
                                : step.transitionKind === 'same_page_state'
                                  ? 'bg-[#0F766E] text-white'
                                  : 'bg-[#0E6B47] text-white'
                          }`}
                        >
                          {step.intentionalActionNumber ?? step.stepNumber}
                        </span>
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="truncate font-semibold text-[#1F1B2E]">
                              {step.actionLabel}
                            </span>
                            <span className="shrink-0 font-mono text-[10px] tabular-nums text-[#7C7694]">
                              {formatMs(step.trace.durationMs)}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <span
                              className={`rounded border px-1 py-0.2 font-medium ${
                                step.transitionKind === 'same_page_state'
                                  ? 'border-[#B2DFDB] bg-[#F0FDFA] text-[#0F766E]'
                                  : step.transitionKind === 'route_navigation'
                                    ? 'border-[#B7E1CD] bg-[#F0FDF4] text-[#0E6B47]'
                                    : 'border-[#EED28C] bg-[#FFFBEB] text-[#784700]'
                              }`}
                            >
                              {transitionBadgeLabel(step.transitionKind)}
                            </span>
                            <span className="inline-flex items-center gap-1 text-[#5E5A78]">
                              <StatusDot status={step.status} />
                              {stepStatusLabel(step.status)}
                            </span>
                            <span className="truncate font-mono text-[#7C7694]">
                              {step.selector}
                            </span>
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ol>
            )}

            {/* Active Step Inspector Detail */}
            {activeStep && (
              <div
                aria-label="Step inspector"
                data-testid="journey-step-inspector"
                className="space-y-3 rounded-lg border border-[#D4CAE8] bg-[#FAF9FC] p-3"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <h5 className="text-xs font-semibold text-[#1F1B2E]">
                      Step {activeStep.stepNumber} · {activeStep.actionLabel}
                    </h5>
                    <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[#5E5A78]">
                      <span>{titleFor(activeStep.sourcePageId)}</span>
                      <ArrowRight className="h-3 w-3" aria-hidden="true" />
                      <span>
                        {activeStep.transitionKind === 'same_page_state'
                          ? `${titleFor(activeStep.sourcePageId)} (same page)`
                          : titleFor(activeStep.destinationPageId)}
                      </span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onSelectPage(activeStep.sourcePageId)}
                    className="text-[11px] font-medium text-[#7052B8] hover:underline"
                  >
                    Focus page
                  </button>
                </div>

                {/* Actual Action & Selector */}
                <div className="space-y-1.5 rounded-md border border-[#E5DFEF] bg-white p-2.5 text-[11px]">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-[#7C7694]">
                    Action &amp; Selector
                  </div>
                  <div className="rounded border border-[#EAE4F4] bg-[#FAF9FC] px-2 py-1 font-mono text-[11px] text-[#4E3494] break-all">
                    {activeStep.actionType} {activeStep.selector}
                  </div>
                  <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[10.5px]">
                    <div>
                      <span className="text-[#7C7694]">Expected role: </span>
                      <span className="font-mono text-[#1F1B2E]">
                        {activeStep.trace.expectedRole}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#7C7694]">Observed role: </span>
                      <span className="font-mono text-[#1F1B2E]">
                        {activeStep.trace.observedRole ?? '—'}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#7C7694]">Expected name: </span>
                      <span className="text-[#1F1B2E]">
                        {activeStep.trace.expectedAccessibleName}
                      </span>
                    </div>
                    <div>
                      <span className="text-[#7C7694]">Observed name: </span>
                      <span className="text-[#1F1B2E]">
                        {activeStep.trace.observedAccessibleName ?? '—'}
                      </span>
                    </div>
                  </div>
                  <div className="flex flex-wrap gap-x-3 gap-y-0.5 pt-0.5 text-[10px] text-[#5E5A78]">
                    <span>attempted: <strong>{String(activeStep.trace.actionAttempted)}</strong></span>
                    <span>dispatched: <strong>{String(activeStep.trace.actionDispatched)}</strong></span>
                    <span>completed: <strong>{String(activeStep.trace.actionCompleted)}</strong></span>
                    <span>duration: <strong className="font-mono">{formatMs(activeStep.trace.durationMs)}</strong> (scripted)</span>
                  </div>
                </div>

                {activeStep.reason && (
                  <div
                    role="alert"
                    className="rounded-md border border-[#F0B4A4] bg-[#FEF3F2] p-2.5 text-[11px] text-[#B42318]"
                  >
                    <strong>{formatReasonCode(activeStep.reason.code)}:</strong>{' '}
                    {activeStep.reason.detail}
                  </div>
                )}

                {/* Before / After State */}
                <div className="space-y-1.5 rounded-md border border-[#E5DFEF] bg-white p-2.5 text-[10.5px]">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-[#7C7694]">
                      Before / After State
                    </span>
                    <span className="text-[10px] font-medium text-[#5E5A78]">
                      {activeStep.transitionKind === 'same_page_state' && activeStep.stateChanged
                        ? 'Same-page state updated'
                        : activeStep.trace.statePreserved === true
                          ? 'State preserved'
                          : activeStep.trace.statePreserved === false
                            ? 'State not preserved'
                            : 'Not evaluated'}
                    </span>
                  </div>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <div className="rounded border border-[#EAE4F4] bg-[#FAF9FC] p-2 space-y-0.5">
                      <div className="font-semibold text-[#5E5A78]">Before</div>
                      <div className="break-all font-mono text-[10px] text-[#1F1B2E]">
                        {activeStep.trace.actualBeforeUrl ?? 'Unavailable'}
                      </div>
                      <div className="break-all font-mono text-[9.5px] text-[#7C7694]">
                        hash: {shortId(activeStep.trace.stateBeforeFingerprint, 18)}
                      </div>
                      {activeStep.stepNumber === 1 && (
                        <div className="font-mono text-[9.5px] text-[#7C7694]">
                          state: {readyOverlay.viewportRun.initialStateId}
                        </div>
                      )}
                    </div>
                    <div className="rounded border border-[#EAE4F4] bg-[#FAF9FC] p-2 space-y-0.5">
                      <div className="font-semibold text-[#5E5A78]">After</div>
                      <div className="break-all font-mono text-[10px] text-[#1F1B2E]">
                        {activeStep.trace.actualAfterPathname ??
                          activeStep.trace.actualAfterUrl ??
                          'Unavailable'}
                      </div>
                      <div className="break-all font-mono text-[9.5px] text-[#7C7694]">
                        hash: {shortId(activeStep.trace.stateAfterFingerprint, 18)}
                      </div>
                      {activeStep.trace.servedContentSha256 && (
                        <div className="break-all font-mono text-[9.5px] text-[#7C7694]">
                          served: {shortId(activeStep.trace.servedContentSha256, 14)}
                        </div>
                      )}
                    </div>
                  </div>
                </div>

                {/* Screenshot Evidence */}
                <div className="space-y-2 rounded-md border border-[#E5DFEF] bg-white p-2.5 text-[11px]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-[#7C7694]">
                      Screenshot Evidence
                    </span>
                    {activeStep.beforeArtifact && activeStep.afterArtifact && (
                      <div
                        role="group"
                        aria-label="Step screenshot phase"
                        className="inline-flex rounded border border-[#E5DFEF] bg-[#FAF9FC] p-0.5 text-[10px]"
                      >
                        <button
                          type="button"
                          aria-pressed={screenshotSide === 'before'}
                          onClick={() => setScreenshotSide('before')}
                          className={`rounded px-1.5 py-0.5 font-medium ${
                            screenshotSide === 'before'
                              ? 'bg-[#7052B8] text-white'
                              : 'text-[#5E5A78]'
                          }`}
                        >
                          Before
                        </button>
                        <button
                          type="button"
                          aria-pressed={screenshotSide === 'after'}
                          onClick={() => setScreenshotSide('after')}
                          className={`rounded px-1.5 py-0.5 font-medium ${
                            screenshotSide === 'after'
                              ? 'bg-[#7052B8] text-white'
                              : 'text-[#5E5A78]'
                          }`}
                        >
                          After
                        </button>
                      </div>
                    )}
                  </div>

                  {activeStep.integrityFailures.length > 0 && (
                    <div
                      role="alert"
                      className="rounded border border-[#F0B4A4] bg-[#FEF3F2] p-2 text-[10.5px] text-[#B42318]"
                    >
                      Screenshot suppressed due to integrity failure:{' '}
                      {activeStep.integrityFailures
                        .map((f) => `${formatReasonCode(f.code)} (${f.detail})`)
                        .join('; ')}
                    </div>
                  )}

                  {activeArtifact && activeArtifactSafeUrl && imgErrorKey !== activeArtifactScopeKey ? (
                    <div className="space-y-2">
                      <div className="overflow-hidden rounded border border-[#DFD8EC] bg-[#F3F0F8]">
                        <img
                          key={activeArtifactScopeKey}
                          src={activeArtifactSafeUrl}
                          alt={`Step ${activeStep.stepNumber} ${activeArtifact.capturePhase} screenshot at ${readyOverlay.viewportKey}`}
                          width={activeArtifact.width}
                          height={activeArtifact.height}
                          onError={() => setImgErrorKey(activeArtifactScopeKey)}
                          className="block max-h-[220px] w-full object-contain"
                        />
                      </div>
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-[#5E5A78]">
                        <span className="font-mono">
                          {activeArtifact.capturePhase} · {activeArtifact.width}×{activeArtifact.height} ·{' '}
                          {shortId(activeArtifact.sha256, 12)}
                        </span>
                        <button
                          type="button"
                          onClick={() => setDialogOpen(true)}
                          className="inline-flex items-center gap-1 rounded border border-[#E5DFEF] bg-[#FAF9FC] px-2 py-0.5 text-[10.5px] font-medium text-[#4E3494] hover:border-[#CFC4EC]"
                        >
                          <Maximize2 className="h-3 w-3" aria-hidden="true" />
                          Inspect screenshot
                        </button>
                      </div>
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#7C7694]">
                      {imgErrorKey === activeArtifactScopeKey && activeArtifact
                        ? 'Failed to load verified screenshot from the artifact endpoint.'
                        : activeStep.integrityFailures.length > 0
                          ? 'No verified screenshot displayed (integrity failure).'
                          : state.runDetail.captureScreenshots
                            ? 'No screenshot captured for this step. No fallback screenshot was substituted.'
                            : 'Screenshots were disabled for this run.'}
                    </p>
                  )}
                </div>

                {/* Supporting Choice Evidence (Decision Point) */}
                <div className="space-y-2 rounded-md border border-[#E5DFEF] bg-white p-2.5 text-[10.5px]">
                  <div className="flex flex-wrap items-center justify-between gap-1">
                    <span className="text-[10px] font-semibold uppercase tracking-wide text-[#7C7694]">
                      Supporting Choice Evidence
                    </span>
                    {activeStep.decisionSummary?.status === 'observed' && (
                      <span className="font-mono font-semibold text-[#4E3494]">
                        n={activeStep.decisionSummary.eligibleChoiceCount} · D=
                        {activeStep.decisionSummary.decisionComplexityIndex?.toFixed(4)}
                      </span>
                    )}
                  </div>

                  {readyOverlay.historicalM1Receipt ? (
                    <p className="text-[#784700]">
                      Unavailable (<code className="font-mono">historical_m1_receipt</code>):
                      M1 receipt predates decision-point collection.
                    </p>
                  ) : !activeStep.decisionPoint ? (
                    <p className="text-[#784700]">
                      {activeStep.decisionSummary?.notEvaluatedReason
                        ? `Unavailable (${activeStep.decisionSummary.notEvaluatedReason.code}): ${activeStep.decisionSummary.notEvaluatedReason.detail}`
                        : 'Decision-point evidence unavailable for this step.'}
                    </p>
                  ) : (
                    <div className="space-y-2">
                      <div className="rounded border border-[#EAE4F4] bg-[#FAF9FC] p-2 space-y-0.5">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span className="font-semibold text-[#1F1B2E]">
                            {activeStep.decisionPoint.scope.label}
                          </span>
                          <span className="font-mono text-[9.5px] text-[#7C7694]">
                            matches: {activeStep.decisionPoint.scope.matchCount} · visible:{' '}
                            {String(activeStep.decisionPoint.scope.visible)}
                          </span>
                        </div>
                        <div className="break-all font-mono text-[10px] text-[#4E3494]">
                          {activeStep.decisionPoint.scope.containerSelector}
                        </div>
                        <p className="text-[10px] text-[#5E5A78]">
                          {activeStep.decisionPoint.scope.rationale}
                        </p>
                      </div>

                      {activeStep.decisionPoint.status === 'not_evaluated' &&
                        activeStep.decisionPoint.notEvaluatedReason && (
                          <div
                            role="alert"
                            className="rounded border border-[#EED28C] bg-[#FFFBEB] p-2 text-[#784700]"
                          >
                            <strong>
                              Unavailable ({activeStep.decisionPoint.notEvaluatedReason.code}):
                            </strong>{' '}
                            {activeStep.decisionPoint.notEvaluatedReason.detail}
                          </div>
                        )}

                      <div className="flex flex-wrap items-center gap-1">
                        {(
                          [
                            {
                              id: 'included' as const,
                              label: `Eligible (${candidateGroups.included.length})`,
                            },
                            {
                              id: 'excluded_in_scope' as const,
                              label: `Excluded (${candidateGroups.excludedInScope.length})`,
                            },
                            {
                              id: 'out_of_scope' as const,
                              label: `Out of scope (${candidateGroups.outOfScope.length})`,
                            },
                            {
                              id: 'all' as const,
                              label: `All (${candidateGroups.all.length})`,
                            },
                          ] as const
                        ).map((chip) => (
                          <button
                            key={chip.id}
                            type="button"
                            aria-pressed={candidateFilter === chip.id}
                            onClick={() => setCandidateFilter(chip.id)}
                            className={`h-6 rounded px-2 text-[10px] font-medium ${
                              candidateFilter === chip.id
                                ? 'bg-[#EFEBF8] font-semibold text-[#4E3494]'
                                : 'text-[#5E5A78] hover:bg-[#FAF9FC]'
                            }`}
                          >
                            {chip.label}
                          </button>
                        ))}
                      </div>

                      {filteredCandidates.length === 0 ? (
                        <p className="text-[10.5px] text-[#7C7694]">
                          No candidates in this filter.
                        </p>
                      ) : (
                        <ul className="divide-y divide-[#F1EDF8] rounded border border-[#EAE4F4]">
                          {filteredCandidates.map((cand) => (
                            <li key={cand.candidateId} className="p-2 space-y-0.5">
                              <div className="flex flex-wrap items-center justify-between gap-1">
                                <span className="font-medium text-[#1F1B2E]">
                                  {cand.accessibleName || '(unnamed control)'}
                                </span>
                                <span
                                  className={`rounded border px-1 py-0.2 text-[9.5px] font-medium ${
                                    cand.inclusionStatus === 'included'
                                      ? 'border-[#B2DFDB] bg-[#F0FDFA] text-[#0F766E]'
                                      : 'border-[#E5DFEF] bg-[#FAF9FC] text-[#5E5A78]'
                                  }`}
                                >
                                  {formatCandidateReason(cand.inclusionOrExclusionReason)}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 font-mono text-[9.5px] text-[#7C7694]">
                                <span className="text-[#4E3494] break-all">{cand.selector}</span>
                                <span>role: {cand.semanticRole}</span>
                                <span>
                                  box: ({Math.round(cand.boundingBox.x)},{' '}
                                  {Math.round(cand.boundingBox.y)},{' '}
                                  {Math.round(cand.boundingBox.width)}×
                                  {Math.round(cand.boundingBox.height)})
                                </span>
                              </div>
                              <div className="text-[10px] text-[#5E5A78]">
                                {cand.reasonDetail}
                                {cand.duplicateOfCandidateId && (
                                  <span className="font-mono text-[#7C7694]">
                                    {' '}
                                    (duplicate of {cand.duplicateOfCandidateId})
                                  </span>
                                )}
                              </div>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>

                {/* Step Provenance */}
                <dl className="grid grid-cols-1 gap-x-3 gap-y-1.5 rounded-md border border-[#E5DFEF] bg-white p-2.5 text-[10px] sm:grid-cols-2">
                  <div>
                    <dt className="text-[#7C7694]">Step ID</dt>
                    <dd className="break-all font-mono text-[#1F1B2E]">{activeStep.stepId}</dd>
                  </div>
                  <div>
                    <dt className="text-[#7C7694]">Viewport</dt>
                    <dd className="font-mono text-[#1F1B2E]">{readyOverlay.viewportKey}</dd>
                  </div>
                  <div>
                    <dt className="text-[#7C7694]">Run ID</dt>
                    <dd className="break-all font-mono text-[#1F1B2E]">{readyOverlay.runId}</dd>
                  </div>
                  <div>
                    <dt className="text-[#7C7694]">Revision ID</dt>
                    <dd className="break-all font-mono text-[#1F1B2E]">
                      {readyOverlay.revisionId}
                    </dd>
                  </div>
                  <div>
                    <dt className="text-[#7C7694]">Started At</dt>
                    <dd className="font-mono text-[#1F1B2E]">{activeStep.trace.startedAt}</dd>
                  </div>
                  <div>
                    <dt className="text-[#7C7694]">Completed At</dt>
                    <dd className="font-mono text-[#1F1B2E]">{activeStep.trace.completedAt}</dd>
                  </div>
                </dl>
              </div>
            )}
          </section>
        </>
      )}

      {/* Native <dialog> Screenshot Lightbox */}
      {readyOverlay && activeStep && (
        <JourneyScreenshotDialog
          open={dialogOpen}
          projectId={readyOverlay.projectId}
          revisionId={readyOverlay.revisionId}
          runId={readyOverlay.runId}
          viewportKey={readyOverlay.viewportKey}
          stepNumber={activeStep.stepNumber}
          stepLabel={activeStep.actionLabel}
          artifact={activeArtifact}
          decisionPoint={activeStep.decisionPoint}
          isPreActionArtifact={activeArtifactIsPreAction}
          onClose={() => setDialogOpen(false)}
        />
      )}
    </div>
  );
}

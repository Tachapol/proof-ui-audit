'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { AnnotatedScreenshot } from '@/components/intent/AnnotatedScreenshot';
import { ScreenshotInspectorDialog } from '@/components/intent/ScreenshotInspectorDialog';
import {
  buildReportExportHref,
  isSafeArtifactHref,
} from '@/lib/evaluation-report/api';
import type { EvaluationReportState } from '@/lib/evaluation-report/state';
import {
  formatApprovedOutcome,
  formatInapplicabilityReason,
  formatPolicyActionLabel,
} from '@/lib/intent-dashboard/policy';
import type { ApiObservation } from '@/lib/intent-dashboard/types';
import { formatDesignerEvaluationMarkdown } from '@/lib/project/report/markdown';
import { triggerDownload } from '@/lib/report/download';
import { InteractiveJourneySection } from './InteractiveJourneySection';
import { JourneyReportControls } from './JourneyReportControls';
import styles from './evaluation-report.module.css';

interface EvaluationReportViewProps {
  state: EvaluationReportState;
  onSelectProject: (projectId: string) => void;
  onRevisionInputChange: (value: string) => void;
  onApplyRevision: (revisionId: string) => void;
  onSelectJob: (jobId: string | null) => void;
  onSelectCaptureSet: (captureSetId: string | null) => void;
  onSelectPolicyVersion: (policyVersion: number | null) => void;
  onSelectJourney: (runId: string | null, viewport: string | null) => void;
  onRefresh: () => void;
}

function formatUtcTimestamp(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

function statusPillClass(status: string): string {
  switch (status) {
    case 'completed':
    case 'pass':
    case 'passed':
    case 'verified':
    case 'conforms':
    case 'equal':
      return styles.pillVerified;
    case 'approved_exception':
      return styles.pillException;
    case 'fail':
    case 'failed':
    case 'policy_violation':
    case 'integrity_failure':
    case 'P0':
      return styles.pillAlert;
    case 'needsReview':
    case 'needs_review':
    case 'partial':
    case 'completed_partial':
    case 'difference_needs_review':
    case 'P1':
      return styles.pillReview;
    case 'P2':
      return styles.pillException;
    default:
      return styles.pillUnavailable;
  }
}

function domainLabel(domain: string): string {
  switch (domain) {
    case 'evidence_integrity':
      return 'Evidence Integrity';
    case 'cta_intent_policy':
      return 'Approved CTA Policy';
    case 'cta_intent_advisory':
      return 'CTA Advisory';
    case 'page_audit_wcag':
      return 'Page Audit · WCAG';
    case 'page_audit_advisory':
      return 'Page Audit · Advisory';
    default:
      return domain;
  }
}

function ReportSlotThumbnail({
  obs,
  onInspect,
}: {
  obs: ApiObservation;
  onInspect: (obs: ApiObservation) => void;
}) {
  const [broken, setBroken] = useState(false);
  const artifact = obs.artifact;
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
        scopeKey={`${obs.captureSetId}:${obs.captureId}:${obs.observationId}:${artifact.id}`}
        captureSetId={obs.captureSetId}
        captureId={obs.captureId}
        artifactId={artifact.id}
        src={safeHref}
        alt={`Viewport screenshot for ${obs.route} at ${obs.viewport.width}x${obs.viewport.height}`}
        artifact={artifact}
        bounds={obs.element?.bounds ?? null}
        maxHeightCss="200px"
        onError={() => setBroken(true)}
      />
      <div className={styles.noPrint}>
        <button type="button" className={styles.button} onClick={() => onInspect(obs)}>
          Inspect screenshot
        </button>
      </div>
    </>
  );
}

export function EvaluationReportView({
  state,
  onSelectProject,
  onRevisionInputChange,
  onApplyRevision,
  onSelectJob,
  onSelectCaptureSet,
  onSelectPolicyVersion,
  onSelectJourney,
  onRefresh,
}: EvaluationReportViewProps) {
  const [mobileFiltersOpen, setMobileFiltersOpen] = useState(false);
  const [inspectedObservationId, setInspectedObservationId] = useState<string | null>(null);

  const report = state.report;
  const interactiveJourney = report?.userJourneys.interactive;
  const hasJourneySelection = state.journeyRunId !== null || state.journeyViewport !== null;

  function downloadJourneySnapshot(format: 'json' | 'md') {
    if (!report || !interactiveJourney) return;
    const { runId, viewportKey } = interactiveJourney.provenance;
    triggerDownload(
      format === 'json' ? JSON.stringify(report, null, 2) : formatDesignerEvaluationMarkdown(report),
      format === 'json' ? 'application/json;charset=utf-8' : 'text/markdown;charset=utf-8',
      `proofui-evaluation-report-${runId}-${viewportKey}.${format}`,
    );
  }
  const isBusy =
    state.projectsStatus === 'loading' ||
    state.detailStatus === 'loading' ||
    state.reportStatus === 'loading';

  const exportQuery = useMemo(
    () => ({
      projectId: state.selectedProjectId,
      revisionId: state.selectedRevisionId || null,
      jobId: state.selectedJobId,
      captureSetId: state.selectedCaptureSetId,
      policyVersion: state.selectedPolicyVersion,
    }),
    [
      state.selectedProjectId,
      state.selectedRevisionId,
      state.selectedJobId,
      state.selectedCaptureSetId,
      state.selectedPolicyVersion,
    ],
  );

  const jsonExportHref = state.selectedProjectId
    ? buildReportExportHref(exportQuery, 'json')
    : '#';
  const markdownExportHref = state.selectedProjectId
    ? buildReportExportHref(exportQuery, 'markdown')
    : '#';

  const inspectedObservation = useMemo(() => {
    if (!inspectedObservationId || !report) return null;
    return (
      report.ctaIntent.observations.find((o) => o.observationId === inspectedObservationId) ?? null
    );
  }, [inspectedObservationId, report]);

  const pinnedJobMissing =
    Boolean(state.selectedJobId) && !state.jobs.some((j) => j.jobId === state.selectedJobId);
  const pinnedCaptureMissing =
    Boolean(state.selectedCaptureSetId) &&
    !state.captureSets.some((cs) => cs.captureSetId === state.selectedCaptureSetId);
  const pinnedPolicyMissing =
    state.selectedPolicyVersion !== null &&
    !state.policyVersions.some((v) => v.policyVersion === state.selectedPolicyVersion);

  const intentLink = useMemo(() => {
    const params = new URLSearchParams();
    if (state.selectedProjectId) params.set('project', state.selectedProjectId);
    if (state.selectedRevisionId) params.set('revision', state.selectedRevisionId);
    if (state.selectedCaptureSetId) params.set('captureSet', state.selectedCaptureSetId);
    if (state.selectedPolicyVersion !== null) {
      params.set('policyVersion', String(state.selectedPolicyVersion));
    }
    const qs = params.toString();
    return `/intent${qs ? `?${qs}` : ''}`;
  }, [
    state.selectedProjectId,
    state.selectedRevisionId,
    state.selectedCaptureSetId,
    state.selectedPolicyVersion,
  ]);

  const projectMapLink = useMemo(() => {
    const params = new URLSearchParams();
    if (state.selectedProjectId) params.set('project', state.selectedProjectId);
    const qs = params.toString();
    return `/project-map${qs ? `?${qs}` : ''}`;
  }, [state.selectedProjectId]);

  return (
    <div className={styles.pageRoot}>
      <a href="#report-main" className={styles.skipLink}>
        Skip to Designer Evaluation Report
      </a>

      <header className={styles.toolbar}>
        <div className={styles.toolbarInner}>
          <div className={styles.toolbarLeft}>
            <Link href="/" className={styles.navLink}>
              ← Studio
            </Link>
            <Link href={projectMapLink} className={styles.navLink}>
              Project Map
            </Link>
            <Link href={intentLink} className={styles.navLink}>
              CTA Intent
            </Link>
          </div>

          <div className={styles.toolbarRight}>
            <button
              type="button"
              className={styles.button}
              disabled={isBusy || !state.selectedProjectId}
              onClick={onRefresh}
            >
              Refresh
            </button>
            {hasJourneySelection ? (
              <>
                <button type="button" className={styles.button} disabled={!interactiveJourney || isBusy}
                  onClick={() => downloadJourneySnapshot('json')}>Export JSON</button>
                <button type="button" className={`${styles.button} ${styles.buttonPrimary}`}
                  disabled={!interactiveJourney || isBusy}
                  onClick={() => downloadJourneySnapshot('md')}>Export Markdown</button>
              </>
            ) : (
              <>
            <a
              href={jsonExportHref}
              className={styles.button}
              aria-disabled={!report}
              onClick={(e) => {
                if (!report) e.preventDefault();
              }}
            >
              Export JSON
            </a>
            <a
              href={markdownExportHref}
              className={`${styles.button} ${styles.buttonPrimary}`}
              aria-disabled={!report}
              onClick={(e) => {
                if (!report) e.preventDefault();
              }}
            >
              Export Markdown
            </a>
              </>
            )}
            <button
              type="button"
              className={`${styles.button} ${styles.desktopOnly}`}
              disabled={!report}
              onClick={() => window.print()}
            >
              Print
            </button>
            <button
              type="button"
              className={`${styles.button} ${styles.mobileOnly}`}
              aria-expanded={mobileFiltersOpen}
              aria-controls="report-filter-strip"
              onClick={() => setMobileFiltersOpen((open) => !open)}
            >
              {mobileFiltersOpen ? 'Hide selectors' : 'Selectors'}
            </button>
          </div>
        </div>

        <div
          id="report-filter-strip"
          className={`${styles.filterStrip} ${mobileFiltersOpen ? '' : styles.filterStripClosedMobile}`}
        >
          <div className={styles.filterStripInner}>
            <div className={styles.filterField}>
              <label htmlFor="report-project-select" className={styles.fieldLabel}>
                Project
              </label>
              <select
                id="report-project-select"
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

            <form
              className={styles.filterField}
              onSubmit={(e) => {
                e.preventDefault();
                onApplyRevision(state.revisionInput);
              }}
            >
              <label htmlFor="report-revision-input" className={styles.fieldLabel}>
                Pinned Revision ID
              </label>
              <div className={styles.revisionGroup}>
                <input
                  id="report-revision-input"
                  type="text"
                  className={`${styles.input} ${styles.inputMono}`}
                  value={state.revisionInput}
                  onChange={(e) => onRevisionInputChange(e.target.value)}
                  placeholder="rev_..."
                />
                <button
                  type="submit"
                  className={styles.button}
                  style={{ height: 32 }}
                  disabled={!state.selectedProjectId || !state.revisionInput.trim()}
                >
                  Apply
                </button>
              </div>
            </form>

            <div className={styles.filterField}>
              <label htmlFor="report-job-select" className={styles.fieldLabel}>
                Audit Job
              </label>
              <select
                id="report-job-select"
                className={`${styles.select} ${styles.inputMono}`}
                value={state.selectedJobId ?? ''}
                onChange={(e) => onSelectJob(e.target.value || null)}
              >
                <option value="">None (not evaluated)</option>
                {pinnedJobMissing && state.selectedJobId && (
                  <option value={state.selectedJobId}>
                    {state.selectedJobId.slice(0, 14)}… (pinned · unavailable)
                  </option>
                )}
                {state.jobs.map((job) => (
                  <option key={job.jobId} value={job.jobId}>
                    {job.jobId.slice(0, 14)}… ({job.status})
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.filterField}>
              <label htmlFor="report-capture-select" className={styles.fieldLabel}>
                CTA Capture Set
              </label>
              <select
                id="report-capture-select"
                className={`${styles.select} ${styles.inputMono}`}
                value={state.selectedCaptureSetId ?? ''}
                onChange={(e) => onSelectCaptureSet(e.target.value || null)}
              >
                <option value="">None (not evaluated)</option>
                {pinnedCaptureMissing && state.selectedCaptureSetId && (
                  <option value={state.selectedCaptureSetId}>
                    {state.selectedCaptureSetId.slice(0, 14)}… (pinned · unavailable)
                  </option>
                )}
                {state.captureSets.map((cs) => (
                  <option key={cs.captureSetId} value={cs.captureSetId}>
                    {cs.captureSetId.slice(0, 14)}… ({cs.status})
                  </option>
                ))}
              </select>
            </div>

            <div className={styles.filterField}>
              <label htmlFor="report-policy-select" className={styles.fieldLabel}>
                Policy Version (Explicit)
              </label>
              <select
                id="report-policy-select"
                className={`${styles.select} ${styles.inputMono}`}
                value={state.selectedPolicyVersion !== null ? String(state.selectedPolicyVersion) : ''}
                onChange={(e) =>
                  onSelectPolicyVersion(e.target.value ? Number(e.target.value) : null)
                }
              >
                <option value="">None (Observed &amp; advisory only)</option>
                {pinnedPolicyMissing && state.selectedPolicyVersion !== null && (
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
        </div>
      </header>

      <main id="report-main" className={styles.main}>
        <div className={styles.titleRow}>
          <div>
            <h1 className={styles.pageTitle}>Designer Evaluation Report</h1>
            <p className={styles.subtitle}>
              {report
                ? `${report.project.projectName} · Revision ${report.project.revisionId}`
                : 'Evidence-based project evaluation deliverable · Read-only'}
            </p>
          </div>
          <div className={styles.invariantRow}>
            <span className={`${styles.statusPill} ${styles.pillUnavailable}`}>
              Read-only
            </span>
            <span className={`${styles.statusPill} ${styles.pillUnavailable}`}>
              No collapsed score
            </span>
            <span className={`${styles.statusPill} ${styles.pillException}`}>
              CTA intent ≠ WCAG
            </span>
          </div>
        </div>

        {state.selectedProjectId && state.selectedRevisionId && (
          <JourneyReportControls
            key={`${state.selectedProjectId}:${state.selectedRevisionId}`}
            projectId={state.selectedProjectId}
            revisionId={state.selectedRevisionId}
            pinnedRunId={state.journeyRunId}
            pinnedViewport={state.journeyViewport}
            onSelect={onSelectJourney}
          />
        )}

        {interactiveJourney && (
          <a className={`${styles.navLink} ${styles.noPrint}`} href="#interactive-journey-report">
            View pinned journey evidence
          </a>
        )}

        {isBusy && (
          <div className={styles.progressWrap} role="status">
            <span className={styles.mutedText}>Compiling Designer Evaluation Report…</span>
            <progress className={styles.progressBar} aria-label="Loading evaluation report" />
          </div>
        )}

        {state.projectsStatus === 'error' && (
          <div className={styles.noticeAlert} role="alert">
            <strong>Failed to load projects:</strong> {state.projectsError}
          </div>
        )}

        {state.detailStatus === 'error' && (
          <div className={styles.noticeAlert} role="alert">
            <strong>
              Could not load project metadata
              {state.detailErrorCode ? ` (${state.detailErrorCode})` : ''}:
            </strong>{' '}
            {state.detailError}
          </div>
        )}

        {state.reportStatus === 'error' && (
          <div className={styles.noticeAlert} role="alert">
            <strong>
              Report compilation failed
              {state.reportErrorCode ? ` (${state.reportErrorCode})` : ''}:
            </strong>{' '}
            {state.reportError}
          </div>
        )}

        {state.projectsStatus === 'ready' && state.projects.length === 0 && (
          <section className={styles.emptyState}>
            <h2 className={styles.sectionTitle}>No projects available</h2>
            <p className={styles.mutedText}>
              Import a project in <Link href="/project-map">Project Map</Link> to compile a
              Designer Evaluation Report.
            </p>
          </section>
        )}

        {report && (
          <>
            {/* Integrity failure banner */}
            {report.ctaIntent.integrityFailures.length > 0 && (
              <div className={styles.noticeAlert} role="alert">
                <strong>Artifact integrity failure detected.</strong> Affected CTA slots are
                suppressed and marked <span className={styles.mono}>not_evaluated</span>; immutable
                receipts remain untouched.
                <ul className={styles.alertList}>
                  {report.ctaIntent.integrityFailures.map((f) => (
                    <li key={f.observationId}>
                      <span className={styles.mono}>{f.captureId}</span> /{' '}
                      <span className={styles.mono}>{f.artifactId}</span>: {f.code} — {f.detail}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {/* 1. Executive Summary & Coverage */}
            <section className={styles.section} aria-labelledby="exec-summary-heading">
              <div className={styles.sectionHeader}>
                <h2 id="exec-summary-heading" className={styles.sectionTitle}>
                  1. Executive Summary &amp; Coverage
                </h2>
                <span className={styles.sectionMeta}>
                  Generated {formatUtcTimestamp(report.generatedAt)}
                </span>
              </div>

              <div className={styles.noticeInfo} style={{ marginBottom: 14 }}>
                No single collapsed composite score is computed. Each evaluation dimension keeps
                its own status and denominator, and omitting{' '}
                <span className={styles.mono}>policyVersion</span> never evaluates against the
                latest policy implicitly.
              </div>

              <div className={styles.kpiGrid}>
                <div className={styles.kpiCard}>
                  <div className={styles.kpiLabel}>Project Pages</div>
                  <div className={styles.kpiValue}>
                    {report.executiveSummary.pagesAuditedInSelectedJob}/
                    {report.executiveSummary.totalPages} audited
                  </div>
                  <div className={styles.kpiDetail}>
                    Revision <span className={styles.mono}>{report.project.revisionId}</span> (
                    {report.project.revisionStatus})
                  </div>
                </div>

                <div className={styles.kpiCard}>
                  <div className={styles.kpiLabel}>Page Audit (36 Metrics)</div>
                  <div className={styles.kpiValue}>
                    <span
                      className={`${styles.statusPill} ${statusPillClass(report.executiveSummary.pageAuditStatus)}`}
                    >
                      {report.executiveSummary.pageAuditStatus}
                    </span>
                  </div>
                  <div className={styles.kpiDetail}>
                    {report.executiveSummary.pageAuditCoverage.passed} passed ·{' '}
                    {report.executiveSummary.pageAuditCoverage.failed} failed ·{' '}
                    {report.executiveSummary.pageAuditCoverage.needsReview} review ·{' '}
                    {report.executiveSummary.pageAuditCoverage.notEvaluated} not evaluated ·{' '}
                    {report.executiveSummary.pageAuditCoverage.notApplicable} n/a (of{' '}
                    {report.executiveSummary.pageAuditCoverage.applicable} applicable)
                  </div>
                </div>

                <div className={styles.kpiCard}>
                  <div className={styles.kpiLabel}>CTA Intent Capture</div>
                  <div className={styles.kpiValue}>
                    <span
                      className={`${styles.statusPill} ${statusPillClass(
                        report.ctaIntent.captureSet?.status ?? 'not_evaluated',
                      )}`}
                    >
                      {report.ctaIntent.captureSet?.status ?? 'not_evaluated'}
                    </span>
                  </div>
                  <div className={styles.kpiDetail}>
                    {report.executiveSummary.ctaIntentSlotSummary
                      ? `${report.executiveSummary.ctaIntentSlotSummary.verified}/${report.executiveSummary.ctaIntentSlotSummary.planned} verified · ${report.executiveSummary.ctaIntentSlotSummary.needsReview} review · ${report.executiveSummary.ctaIntentSlotSummary.notEvaluated} not evaluated`
                      : 'No capture set selected'}
                  </div>
                </div>

                <div className={styles.kpiCard}>
                  <div className={styles.kpiLabel}>Approved CTA Policy</div>
                  <div className={styles.kpiValue}>
                    {report.executiveSummary.approvedPolicyVersion !== null
                      ? `Evaluating v${report.executiveSummary.approvedPolicyVersion}`
                      : 'Observed only'}
                  </div>
                  <div className={styles.kpiDetail}>
                    Status: {report.executiveSummary.approvedPolicyStatus} · History:{' '}
                    {report.executiveSummary.policyHistoryCount} version(s)
                    {report.executiveSummary.latestPolicyVersion > 0
                      ? ` (latest v${report.executiveSummary.latestPolicyVersion})`
                      : ''}
                  </div>
                </div>

                <div className={styles.kpiCard}>
                  <div className={styles.kpiLabel}>User Journeys</div>
                  <div className={styles.kpiValue}>
                    <span
                      className={`${styles.statusPill} ${statusPillClass(interactiveJourney ? 'pinned' : report.executiveSummary.journeyEvaluationStatus)}`}
                    >
                      {interactiveJourney ? 'Pinned' : report.executiveSummary.journeyEvaluationStatus}
                    </span>
                  </div>
                  <div className={styles.kpiDetail}>
                    {interactiveJourney
                      ? `Pinned Checkout run · ${interactiveJourney.provenance.viewportKey}`
                      : `${report.userJourneys.evaluations.length} evaluation(s) · ${report.userJourneys.manifestsCount} manifest(s)`}
                  </div>
                </div>

                <div className={styles.kpiCard}>
                  <div className={styles.kpiLabel}>Recommendations</div>
                  <div className={styles.kpiValue}>
                    {report.executiveSummary.recommendationCounts.total} total
                  </div>
                  <div className={styles.kpiDetail}>
                    P0: {report.executiveSummary.recommendationCounts.P0} · P1:{' '}
                    {report.executiveSummary.recommendationCounts.P1} · P2:{' '}
                    {report.executiveSummary.recommendationCounts.P2} · P3:{' '}
                    {report.executiveSummary.recommendationCounts.P3}
                  </div>
                </div>
              </div>
            </section>

            {/* 2. Project Map Overview */}
            <section className={styles.section} aria-labelledby="project-map-heading">
              <div className={styles.sectionHeader}>
                <h2 id="project-map-heading" className={styles.sectionTitle}>
                  2. Project Map Overview
                </h2>
                <span className={styles.sectionMeta}>
                  Graph v{report.projectMap.graphVersion} ·{' '}
                  {report.projectMap.edgeSummary.total} transition edge(s) ·{' '}
                  {report.projectMap.sharedComponents.length} shared component cluster(s)
                </span>
              </div>

              <div
                tabIndex={0}
                role="region"
                aria-labelledby="pm-pages-caption"
                className={styles.tableWrap}
              >
                <table className={styles.table}>
                  <caption id="pm-pages-caption" className={styles.tableCaption}>
                    Project pages, selected job status, and stored coverage
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Route</th>
                      <th scope="col">Title</th>
                      <th scope="col">Job Status</th>
                      <th scope="col">Stored Coverage</th>
                      <th scope="col">Hash</th>
                    </tr>
                  </thead>
                  <tbody>
                    {report.projectMap.pages.map((page) => (
                      <tr key={page.pageId}>
                        <th scope="row" className={styles.mono}>
                          {page.routePath}
                        </th>
                        <td>{page.title}</td>
                        <td>
                          <span
                            className={`${styles.statusPill} ${statusPillClass(page.selectedJobStatus)}`}
                          >
                            {page.selectedJobStatus}
                          </span>
                        </td>
                        <td>
                          {page.storedCoverage.passed} pass / {page.storedCoverage.failed} fail /{' '}
                          {page.storedCoverage.needsReview} review /{' '}
                          {page.storedCoverage.notEvaluated} unmeasured
                        </td>
                        <td className={styles.mono}>{page.contentHash.slice(0, 12)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {report.projectMap.sharedComponents.length > 0 && (
                <>
                  <h3 className={styles.subHeading}>Shared Component Clusters</h3>
                  <div
                    tabIndex={0}
                    role="region"
                    aria-labelledby="pm-clusters-caption"
                    className={styles.tableWrap}
                  >
                    <table className={styles.table}>
                      <caption id="pm-clusters-caption" className={styles.tableCaption}>
                        Shared component clusters and drift counts
                      </caption>
                      <thead>
                        <tr>
                          <th scope="col">Label</th>
                          <th scope="col">Role</th>
                          <th scope="col">Instances</th>
                          <th scope="col">Drift Count</th>
                        </tr>
                      </thead>
                      <tbody>
                        {report.projectMap.sharedComponents.map((c) => (
                          <tr key={c.clusterId}>
                            <th scope="row">{c.label}</th>
                            <td className={styles.mono}>{c.componentRole}</td>
                            <td>{c.instanceCount}</td>
                            <td>{c.driftCount}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </>
              )}
            </section>

            {/* 3. Page-Level Audit Results */}
            <section className={styles.section} aria-labelledby="page-audit-heading">
              <div className={styles.sectionHeader}>
                <h2 id="page-audit-heading" className={styles.sectionTitle}>
                  3. Page-Level Audit Results (36-Metric Evidence)
                </h2>
                <span className={styles.sectionMeta}>
                  {report.pageAudit.job
                    ? `Job ${report.pageAudit.job.jobId.slice(0, 14)}… · ${report.pageAudit.job.status}`
                    : 'Not evaluated'}
                </span>
              </div>

              {report.pageAudit.status === 'not_evaluated' ? (
                <p className={styles.mutedText}>
                  {report.pageAudit.notEvaluatedReason ??
                    'No audit job selected for this report.'}
                </p>
              ) : (
                <div>
                  {report.pageAudit.pages.map((page) => {
                    const cov = page.coverage;
                    return (
                      <details key={page.pageId} className={styles.disclosure}>
                        <summary className={styles.disclosureSummary}>
                          <span className={styles.mono}>{page.routePath}</span>
                          <span>{page.title}</span>
                          <span
                            className={`${styles.statusPill} ${statusPillClass(page.taskStatus)}`}
                          >
                            {page.taskStatus}
                          </span>
                          {cov && (
                            <span className={styles.mutedText}>
                              ({cov.passed} pass · {cov.failed} fail · {cov.needsReview} review ·{' '}
                              {cov.notEvaluated} unmeasured)
                            </span>
                          )}
                        </summary>
                        {page.taskStatus !== 'completed' || page.metrics.length === 0 ? (
                          <p className={styles.mutedText} style={{ marginTop: 8 }}>
                            {page.taskStatus === 'not_in_job_scope'
                              ? 'This page was outside the selected job scope and is not counted as passed.'
                              : page.error ?? `No committed metrics recorded (status: ${page.taskStatus}).`}
                          </p>
                        ) : (
                          <div
                            tabIndex={0}
                            role="region"
                            aria-label={`Audit metrics for ${page.routePath}`}
                            className={styles.tableWrap}
                            style={{ marginTop: 10 }}
                          >
                            <table className={styles.table}>
                              <caption className={styles.tableCaption}>
                                Metrics evaluated on {page.routePath}
                              </caption>
                              <thead>
                                <tr>
                                  <th scope="col">Metric</th>
                                  <th scope="col">Priority</th>
                                  <th scope="col">Status</th>
                                  <th scope="col">Criterion</th>
                                  <th scope="col">Summary</th>
                                </tr>
                              </thead>
                              <tbody>
                                {page.metrics.map((m) => (
                                  <tr key={m.metricId}>
                                    <th scope="row">
                                      <div>{m.title}</div>
                                      <div className={`${styles.mono} ${styles.mutedText}`}>
                                        {m.metricId}
                                      </div>
                                    </th>
                                    <td>
                                      <span
                                        className={`${styles.statusPill} ${statusPillClass(m.priority)}`}
                                      >
                                        {m.priority}
                                      </span>
                                    </td>
                                    <td>
                                      <span
                                        className={`${styles.statusPill} ${statusPillClass(m.status)}`}
                                      >
                                        {m.status}
                                      </span>
                                    </td>
                                    <td>{m.criterion}</td>
                                    <td>{m.measuredSummary}</td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        )}
                      </details>
                    );
                  })}
                </div>
              )}
            </section>

            {/* 4. Cross-Page CTA Intent & Approved Policy */}
            <section className={styles.section} aria-labelledby="cta-intent-heading">
              <div className={styles.sectionHeader}>
                <h2 id="cta-intent-heading" className={styles.sectionTitle}>
                  4. Cross-Page CTA Intent &amp; Approved Policy
                </h2>
                <span className={styles.sectionMeta}>
                  Design consistency only · isWcagResult: false · constraintsOptimization: false
                </span>
              </div>

              {report.ctaIntent.status === 'not_evaluated' || !report.ctaIntent.captureSet ? (
                <p className={styles.mutedText}>
                  {report.ctaIntent.notEvaluatedReason ??
                    'No CTA intent capture set selected for this report.'}
                </p>
              ) : (
                <>
                  <h3 className={styles.subHeading}>4.1 Observed Design Tokens</h3>
                  {report.ctaIntent.observedTokens.length === 0 ? (
                    <p className={styles.mutedText}>No color tokens observed.</p>
                  ) : (
                    <div
                      tabIndex={0}
                      role="region"
                      aria-labelledby="report-tokens-caption"
                      className={styles.tableWrap}
                    >
                      <table className={styles.table}>
                        <caption id="report-tokens-caption" className={styles.tableCaption}>
                          Observed CTA background-color tokens
                        </caption>
                        <thead>
                          <tr>
                            <th scope="col">Token</th>
                            <th scope="col">Computed CSS</th>
                            <th scope="col">Evidence</th>
                            <th scope="col">Slots</th>
                            <th scope="col">Locations</th>
                          </tr>
                        </thead>
                        <tbody>
                          {report.ctaIntent.observedTokens.map((tok) => (
                            <tr key={tok.key}>
                              <th scope="row">
                                <span className={styles.swatchRow}>
                                  {tok.normalized && (
                                    <span
                                      className={styles.swatch}
                                      style={{ backgroundColor: tok.normalized }}
                                      aria-hidden="true"
                                    />
                                  )}
                                  <span className={styles.mono}>
                                    {tok.normalized ?? 'Diagnostic only'}
                                  </span>
                                </span>
                              </th>
                              <td className={styles.mono}>{tok.computed}</td>
                              <td>
                                <span
                                  className={`${styles.statusPill} ${
                                    tok.verified ? styles.pillVerified : styles.pillUnavailable
                                  }`}
                                >
                                  {tok.verified ? 'Observed' : 'Unverified'}
                                </span>
                              </td>
                              <td>{tok.slotCount}</td>
                              <td>
                                {tok.locations
                                  .map((l) => `${l.route} (${l.viewportKey.replace('@1', '')})`)
                                  .join(', ')}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}

                  {report.ctaIntent.evaluation && (
                    <>
                      <h3 className={styles.subHeading}>
                        4.2 Per-Viewport Comparison (Observed / Inferred / Approved)
                      </h3>
                      <div className={styles.comparisonGrid}>
                        {report.ctaIntent.evaluation.viewports.map((vp) => (
                          <div
                            key={vp.viewportKey}
                            className={styles.viewportCard}
                            data-testid={`report-vp-${vp.viewportKey}`}
                          >
                            <div className={styles.viewportHeader}>
                              <h4 className={styles.viewportTitle}>
                                {vp.viewport.width}×{vp.viewport.height} (DPR{' '}
                                {vp.viewport.deviceScaleFactor})
                              </h4>
                              <span
                                className={`${styles.statusPill} ${statusPillClass(vp.observed.outcome)}`}
                              >
                                {vp.observed.outcome === 'equal'
                                  ? 'Observed Match'
                                  : vp.observed.outcome === 'difference_needs_review'
                                    ? 'Observed Difference'
                                    : 'Not Evaluated'}
                              </span>
                            </div>

                            <div className={styles.layerBox}>
                              <span className={styles.layerLabel}>Observed Layer</span>
                              <div>
                                {vp.observed.slots.length === 0 ? (
                                  <span className={styles.mutedText}>No cohort slots captured.</span>
                                ) : (
                                  vp.observed.slots.map((slot) => (
                                    <div key={slot.observationId} className={styles.swatchRow} style={{ marginRight: 12 }}>
                                      {slot.color?.normalized && (
                                        <span
                                          className={styles.swatch}
                                          style={{ backgroundColor: slot.color.normalized }}
                                          aria-hidden="true"
                                        />
                                      )}
                                      <span className={styles.mono}>
                                        {slot.route}: {slot.color?.normalized ?? 'unverified'}
                                      </span>
                                    </div>
                                  ))
                                )}
                              </div>
                            </div>

                            <div className={styles.layerBox}>
                              <span className={styles.layerLabel}>
                                Inferred Advisory Layer (No Policy Force)
                              </span>
                              <p className={styles.mutedText}>
                                {vp.inferred
                                  ? vp.inferred.summary
                                  : 'No advisory summary available because verified comparable evidence is incomplete.'}
                              </p>
                            </div>

                            <div className={styles.layerBox}>
                              <span className={styles.layerLabel}>
                                Designer-Approved Policy Layer
                              </span>
                              {vp.approved ? (
                                <div>
                                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, alignItems: 'center' }}>
                                    <span className={styles.mono}>v{vp.approved.policyVersion}</span>
                                    {vp.approved.applicable ? (
                                      <span
                                        className={`${styles.statusPill} ${statusPillClass(vp.approved.outcome ?? 'not_evaluated')}`}
                                      >
                                        {formatApprovedOutcome(vp.approved.outcome)}
                                      </span>
                                    ) : (
                                      <span className={`${styles.statusPill} ${styles.pillUnavailable}`}>
                                        Not Applicable
                                      </span>
                                    )}
                                    {vp.approved.targetColor && (
                                      <span className={styles.swatchRow}>
                                        <span
                                          className={styles.swatch}
                                          style={{ backgroundColor: vp.approved.targetColor }}
                                          aria-hidden="true"
                                        />
                                        <span className={styles.mono}>
                                          Target {vp.approved.targetColor}
                                        </span>
                                      </span>
                                    )}
                                  </div>
                                  {!vp.approved.applicable && (
                                    <p className={styles.mutedText} style={{ marginTop: 4 }}>
                                      {formatInapplicabilityReason(vp.approved.inapplicabilityReason)}
                                    </p>
                                  )}
                                  {vp.approved.applicable && vp.approved.slotOutcomes.length > 0 && (
                                    <ul className={styles.bulletList}>
                                      {vp.approved.slotOutcomes.map((so) => (
                                        <li key={so.observationId}>
                                          <span className={styles.mono}>{so.route}</span> (
                                          <span className={styles.mono}>
                                            {so.normalizedColor ?? 'unverified'}
                                          </span>
                                          ) → <strong>{so.outcome}</strong>
                                          {so.exceptionId && (
                                            <span className={styles.mono}>
                                              {' '}
                                              · {so.exceptionId.slice(0, 12)}…
                                            </span>
                                          )}
                                        </li>
                                      ))}
                                    </ul>
                                  )}
                                </div>
                              ) : (
                                <p className={styles.mutedText}>
                                  No policy version selected (observed &amp; advisory only).
                                </p>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>

                      {report.ctaIntent.evaluation.excludedSlots.length > 0 && (
                        <details className={styles.disclosure}>
                          <summary className={styles.disclosureSummary}>
                            Excluded Non-Cohort Controls ({report.ctaIntent.evaluation.excludedSlots.length})
                          </summary>
                          <div
                            tabIndex={0}
                            role="region"
                            aria-label="Excluded non-cohort controls"
                            className={styles.tableWrap}
                            style={{ marginTop: 8 }}
                          >
                            <table className={styles.table}>
                              <caption className={styles.tableCaption}>
                                Controls outside the checkout_progression cohort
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
                                {report.ctaIntent.evaluation.excludedSlots.map((ex) => (
                                  <tr key={ex.observationId}>
                                    <th scope="row" className={styles.mono}>
                                      {ex.route}
                                    </th>
                                    <td className={styles.mono}>
                                      {ex.viewport.width}×{ex.viewport.height}
                                    </td>
                                    <td className={styles.mono}>{ex.cohort ?? 'unresolved'}</td>
                                    <td className={styles.mono}>
                                      {ex.browserRole
                                        ? `${ex.browserRole} · ${ex.workflowAction ?? 'unmapped'}`
                                        : 'ambiguous / unresolved'}
                                    </td>
                                  </tr>
                                ))}
                              </tbody>
                            </table>
                          </div>
                        </details>
                      )}
                    </>
                  )}

                  <h3 className={styles.subHeading}>
                    4.3 Slot &amp; Screenshot Evidence ({report.ctaIntent.observations.length})
                  </h3>
                  <div className={styles.evidenceGrid}>
                    {report.ctaIntent.observations.map((obs) => (
                      <article key={obs.observationId} className={styles.evidenceCard}>
                        <div className={styles.viewportHeader}>
                          <div>
                            <span className={styles.mono} style={{ fontWeight: 700 }}>
                              {obs.route}
                            </span>{' '}
                            <span className={styles.mutedText}>
                              · {obs.viewport.width}×{obs.viewport.height}
                            </span>
                          </div>
                          <span
                            className={`${styles.statusPill} ${statusPillClass(obs.evaluationStatus)}`}
                          >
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
                            <span className={styles.mono}>
                              {obs.color.normalized ?? 'Unverified'} ({obs.color.computed})
                            </span>
                          </div>
                        )}
                        {obs.reason && (
                          <p className={styles.mutedText}>
                            <strong className={styles.mono}>{obs.reason.code}:</strong>{' '}
                            {obs.reason.detail}
                          </p>
                        )}
                        <ReportSlotThumbnail
                          obs={obs}
                          onInspect={(selected) => setInspectedObservationId(selected.observationId)}
                        />
                      </article>
                    ))}
                  </div>
                </>
              )}

              <h3 className={styles.subHeading}>
                4.4 Immutable Policy History ({report.ctaIntent.policyHistory.totalVersions})
              </h3>
              {report.ctaIntent.policyHistory.versions.length === 0 ? (
                <p className={styles.mutedText}>No policy versions recorded for this project.</p>
              ) : (
                <div
                  tabIndex={0}
                  role="region"
                  aria-labelledby="report-policy-history-caption"
                  className={styles.tableWrap}
                >
                  <table className={styles.table}>
                    <caption id="report-policy-history-caption" className={styles.tableCaption}>
                      Immutable policy version history
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Version</th>
                        <th scope="col">Action</th>
                        <th scope="col">Target &amp; Exceptions</th>
                        <th scope="col">Decided By</th>
                        <th scope="col">Rationale</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...report.ctaIntent.policyHistory.versions].reverse().map((ver) => (
                        <tr key={ver.policyVersion}>
                          <th scope="row" className={styles.mono}>
                            v{ver.policyVersion}
                          </th>
                          <td>{formatPolicyActionLabel(ver.action)}</td>
                          <td className={styles.mono}>
                            {ver.rule ? ver.rule.targetColor : 'None'}
                            {ver.exceptions.length > 0
                              ? ` (${ver.exceptions.length} exc)`
                              : ''}
                          </td>
                          <td>
                            <div className={styles.mono}>{ver.decidedBy}</div>
                            <div className={styles.mutedText}>
                              {formatUtcTimestamp(ver.decidedAt)} · {ver.authMode}
                            </div>
                          </td>
                          <td>{ver.rationale}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </section>

            {/* 5. User Journey Evaluations */}
            <section className={styles.section} aria-labelledby="journeys-heading">
              <div className={styles.sectionHeader}>
                <h2 id="journeys-heading" className={styles.sectionTitle}>
                  5. User Journey Evaluations
                </h2>
                <span className={styles.sectionMeta}>
                  {interactiveJourney ? 'Pinned interactive run' :
                    report.userJourneys.status === 'evaluated'
                      ? `${report.userJourneys.evaluations.length} evaluation(s)`
                      : 'Not evaluated'}
                </span>
              </div>
              {report.userJourneys.status === 'not_evaluated' ? (
                interactiveJourney ? null :
                  <p className={styles.mutedText}>{report.userJourneys.notEvaluatedReason}</p>
              ) : (
                <div
                  tabIndex={0}
                  role="region"
                  aria-labelledby="journeys-caption"
                  className={styles.tableWrap}
                >
                  <table className={styles.table}>
                    <caption id="journeys-caption" className={styles.tableCaption}>
                      Recorded user journey evaluations
                    </caption>
                    <thead>
                      <tr>
                        <th scope="col">Journey ID</th>
                        <th scope="col">Status</th>
                        <th scope="col">Environment</th>
                        <th scope="col">Completed</th>
                        <th scope="col">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {report.userJourneys.evaluations.map((je) => (
                        <tr key={je.evaluationId}>
                          <th scope="row" className={styles.mono}>
                            {je.journeyId}
                          </th>
                          <td>
                            <span
                              className={`${styles.statusPill} ${statusPillClass(je.overallStatus)}`}
                            >
                              {je.overallStatus}
                            </span>
                          </td>
                          <td className={styles.mono}>{je.executionEnvironment}</td>
                          <td>{je.taskCompleted === null ? 'n/a' : String(je.taskCompleted)}</td>
                          <td>{je.intentionalActionCounts.total}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {interactiveJourney && <InteractiveJourneySection journey={interactiveJourney} />}
            </section>

            {/* 6. Prioritized Recommendations */}
            <section className={styles.section} aria-labelledby="recommendations-heading">
              <div className={styles.sectionHeader}>
                <h2 id="recommendations-heading" className={styles.sectionTitle}>
                  6. Prioritized Recommendations ({report.prioritizedRecommendations.length})
                </h2>
                <span className={styles.sectionMeta}>
                  Consolidated by metric · Separate WCAG, advisory, policy, and integrity domains
                </span>
              </div>

              {report.prioritizedRecommendations.length === 0 ? (
                <p className={styles.mutedText}>
                  No failing, review-needed, or policy-violation findings are present in the
                  selected scope.
                </p>
              ) : (
                <div className={styles.recList}>
                  {report.prioritizedRecommendations.map((rec) => (
                    <article key={rec.id} className={styles.recCard}>
                      <div className={styles.recHeader}>
                        <span className={`${styles.statusPill} ${statusPillClass(rec.priority)}`}>
                          {rec.priority}
                        </span>
                        <span className={`${styles.statusPill} ${statusPillClass(rec.status)}`}>
                          {rec.status}
                        </span>
                        <span className={`${styles.statusPill} ${styles.pillUnavailable}`}>
                          {domainLabel(rec.sourceDomain)}
                        </span>
                        <h3 className={styles.recTitle}>{rec.title}</h3>
                      </div>
                      <p className={styles.mutedText}>{rec.summary}</p>
                      <dl className={styles.kvGrid}>
                        <div>
                          <dt className={styles.kvKey}>Criterion / Rule</dt>
                          <dd className={styles.kvVal}>{rec.criterionOrRule}</dd>
                        </div>
                        <div>
                          <dt className={styles.kvKey}>Affected Pages</dt>
                          <dd className={`${styles.kvVal} ${styles.mono}`}>
                            {rec.affectedPages.map((p) => p.routePath).join(', ') || 'None'}
                          </dd>
                        </div>
                        <div>
                          <dt className={styles.kvKey}>Recommended Action</dt>
                          <dd className={styles.kvVal}>{rec.recommendation}</dd>
                        </div>
                        <div>
                          <dt className={styles.kvKey}>Rationale</dt>
                          <dd className={styles.kvVal}>{rec.rationale}</dd>
                        </div>
                      </dl>
                    </article>
                  ))}
                </div>
              )}
            </section>

            {/* 7. Scope, Disclaimers & Technical Provenance */}
            <section className={styles.section} aria-labelledby="provenance-heading">
              <div className={styles.sectionHeader}>
                <h2 id="provenance-heading" className={styles.sectionTitle}>
                  7. Scope, Disclaimers &amp; Technical Provenance
                </h2>
                <span className={`${styles.sectionMeta} ${styles.mono}`}>
                  {report.contractVersion}
                </span>
              </div>

              <h3 className={styles.subHeading}>Disclaimers</h3>
              <ul className={styles.bulletList}>
                {report.disclaimers.map((d) => (
                  <li key={d}>{d}</li>
                ))}
              </ul>

              <h3 className={styles.subHeading}>Limitations</h3>
              <ul className={styles.bulletList}>
                {report.limitations.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>

              <details className={styles.disclosure}>
                <summary className={styles.disclosureSummary}>
                  Technical Provenance &amp; Digests
                </summary>
                <dl className={styles.kvGrid}>
                  <div>
                    <dt className={styles.kvKey}>Project ID</dt>
                    <dd className={`${styles.kvVal} ${styles.mono}`}>{report.project.projectId}</dd>
                  </div>
                  <div>
                    <dt className={styles.kvKey}>Revision ID</dt>
                    <dd className={`${styles.kvVal} ${styles.mono}`}>{report.project.revisionId}</dd>
                  </div>
                  <div>
                    <dt className={styles.kvKey}>Bundle SHA-256</dt>
                    <dd className={`${styles.kvVal} ${styles.mono}`}>
                      {report.project.bundleSha256}
                    </dd>
                  </div>
                  <div>
                    <dt className={styles.kvKey}>Frozen Fixture Ref</dt>
                    <dd className={`${styles.kvVal} ${styles.mono}`}>
                      {report.project.frozenFixtureRef
                        ? `${report.project.frozenFixtureRef.fixtureId} v${report.project.frozenFixtureRef.version}`
                        : 'None'}
                    </dd>
                  </div>
                </dl>
              </details>
            </section>
          </>
        )}
      </main>

      <ScreenshotInspectorDialog
        observation={inspectedObservation}
        onClose={() => setInspectedObservationId(null)}
      />
    </div>
  );
}

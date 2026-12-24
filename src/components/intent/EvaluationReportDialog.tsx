'use client';

import { useEffect, useId, useRef, useState } from 'react';
import {
  buildIntentReportFilename,
  type IntentEvaluationReport,
} from '@/lib/intent-dashboard/report';
import { formatApprovedOutcome, formatPolicyActionLabel } from '@/lib/intent-dashboard/policy';
import styles from './intent-dashboard.module.css';

export type IntentReportSnapshot =
  | {
      ok: true;
      report: IntentEvaluationReport;
      markdown: string;
      json: string;
    }
  | {
      ok: false;
      code: string;
      error: string;
    };

type PreviewMode = 'preview' | 'markdown' | 'json';

interface EvaluationReportDialogProps {
  snapshot: IntentReportSnapshot | null;
  onClose: () => void;
}

function formatUtc(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return `${date.toISOString().replace('T', ' ').slice(0, 19)} UTC`;
}

function triggerDownload(content: string, mimeType: string, filename: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function EvaluationReportDialog({
  snapshot,
  onClose,
}: EvaluationReportDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const [previewMode, setPreviewMode] = useState<PreviewMode>('preview');

  useEffect(() => {
    setPreviewMode('preview');
  }, [snapshot]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (snapshot) {
      if (!dialog.open) dialog.showModal();
    } else if (dialog.open) {
      dialog.close();
    }
  }, [snapshot]);

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleClose = () => {
      dialog.returnValue = '';
      onClose();
    };
    dialog.addEventListener('close', handleClose);

    // Fallback light dismiss for browsers without native dialog closedby="any".
    let cleanupFallback: (() => void) | undefined;
    if (!('closedBy' in HTMLDialogElement.prototype)) {
      const outside = (e: PointerEvent) => {
        const rect = dialog.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };
      let pressedOutside = false;
      const onPointerDown = (e: PointerEvent) => {
        pressedOutside = outside(e);
      };
      const onPointerUp = (e: PointerEvent) => {
        if (pressedOutside && outside(e) && dialog.open) dialog.close();
      };
      dialog.addEventListener('pointerdown', onPointerDown);
      dialog.addEventListener('pointerup', onPointerUp);
      cleanupFallback = () => {
        dialog.removeEventListener('pointerdown', onPointerDown);
        dialog.removeEventListener('pointerup', onPointerUp);
      };
    }

    return () => {
      dialog.removeEventListener('close', handleClose);
      cleanupFallback?.();
    };
  }, [onClose]);

  const report = snapshot?.ok ? snapshot.report : null;

  return (
    <dialog
      ref={dialogRef}
      className={`${styles.inspectorDialog} ${styles.reportDialog}`}
      aria-labelledby={titleId}
      data-testid="evaluation-report-dialog"
      {...({ closedby: 'any' } as Record<string, string>)}
    >
      {snapshot && (
        <>
          <div className={styles.dialogHeader}>
            <div style={{ minWidth: 0 }}>
              <h1 id={titleId} className={styles.dialogTitle}>
                Designer Evaluation Report
              </h1>
              {report ? (
                <p className={styles.mutedText}>
                  {report.pin.projectName} · Rev{' '}
                  <span className={styles.mono}>{report.pin.revisionId.slice(0, 14)}</span> · Set{' '}
                  <span className={styles.mono}>{report.pin.captureSetId.slice(0, 14)}</span> ·{' '}
                  {report.pin.policyVersion !== null
                    ? `Policy v${report.pin.policyVersion}`
                    : 'Observations only'}
                </p>
              ) : (
                <p className={styles.mutedText}>Report generation blocked</p>
              )}
            </div>
            <form method="dialog">
              <button type="submit" value="close" className={styles.button} autoFocus>
                Close
              </button>
            </form>
          </div>

          <div className={styles.dialogBody}>
            {!snapshot.ok ? (
              <div className={styles.noticeAlert} role="alert">
                <strong>Could not generate report ({snapshot.code}):</strong> {snapshot.error}
              </div>
            ) : report ? (
              <>
                <div className={styles.reportToolbar}>
                  <div
                    role="group"
                    aria-label="Report preview format"
                    className={styles.segmented}
                  >
                    {(
                      [
                        { id: 'preview', label: 'Preview' },
                        { id: 'markdown', label: 'Markdown' },
                        { id: 'json', label: 'JSON' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        aria-pressed={previewMode === opt.id}
                        className={`${styles.segmentButton} ${
                          previewMode === opt.id ? styles.segmentButtonActive : ''
                        }`}
                        onClick={() => setPreviewMode(opt.id)}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>

                  <div className={styles.reportExportActions}>
                    <button
                      type="button"
                      className={`${styles.button} ${styles.buttonPrimary}`}
                      data-testid="export-report-markdown-btn"
                      onClick={() =>
                        triggerDownload(
                          snapshot.markdown,
                          'text/markdown; charset=utf-8',
                          buildIntentReportFilename(report, 'md'),
                        )
                      }
                    >
                      Export Markdown
                    </button>
                    <button
                      type="button"
                      className={styles.button}
                      data-testid="export-report-json-btn"
                      onClick={() =>
                        triggerDownload(
                          snapshot.json,
                          'application/json; charset=utf-8',
                          buildIntentReportFilename(report, 'json'),
                        )
                      }
                    >
                      Export JSON
                    </button>
                  </div>
                </div>

                <div className={styles.badgeRow}>
                  <span
                    className={`${styles.statusPill} ${
                      report.reportMode === 'policy_evaluated'
                        ? styles.pillException
                        : styles.pillUnavailable
                    }`}
                  >
                    {report.reportMode === 'policy_evaluated'
                      ? `Policy v${report.pin.policyVersion} Evaluated`
                      : 'Observations Only (No Policy Selected)'}
                  </span>
                  <span className={`${styles.statusPill} ${styles.pillUnavailable}`}>
                    Read-only · No webpage changes
                  </span>
                  <span className={`${styles.statusPill} ${styles.pillUnavailable}`}>
                    isWcagResult: false
                  </span>
                </div>

                {previewMode === 'markdown' && (
                  <pre
                    role="region"
                    aria-label="Markdown report source"
                    tabIndex={0}
                    className={styles.reportCodeBlock}
                    data-testid="report-markdown-preview"
                  >
                    <code>{snapshot.markdown}</code>
                  </pre>
                )}

                {previewMode === 'json' && (
                  <pre
                    role="region"
                    aria-label="JSON report source"
                    tabIndex={0}
                    className={styles.reportCodeBlock}
                    data-testid="report-json-preview"
                  >
                    <code>{snapshot.json}</code>
                  </pre>
                )}

                {previewMode === 'preview' && (
                  <div className={styles.reportPreviewStack} data-testid="report-structured-preview">
                    {report.integrityFailures.length > 0 && (
                      <div className={styles.noticeAlert} role="alert">
                        <strong>Artifact integrity failures ({report.integrityFailures.length}):</strong>
                        <ul className={styles.alertList}>
                          {report.integrityFailures.map((f) => (
                            <li key={f.observationId}>
                              <span className={styles.mono}>{f.captureId}</span> /{' '}
                              <span className={styles.mono}>{f.artifactId}</span>: {f.code} — {f.detail}
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}

                    {/* 1. Separated Coverage */}
                    <section className={styles.reportSection} aria-label="Coverage summary">
                      <h2 className={styles.reportSectionTitle}>Coverage Summary (Separated)</h2>
                      <div className={styles.reportCoverageGrid}>
                        <div className={styles.reportCoverageCard} data-testid="report-observed-coverage">
                          <span className={styles.kvKey}>Observed Capture Coverage</span>
                          <div className={styles.reportCoverageCounts}>
                            <span><strong>{report.coverage.observedCapture.verified}</strong> verified</span>
                            <span><strong>{report.coverage.observedCapture.ambiguous}</strong> ambiguous</span>
                            <span><strong>{report.coverage.observedCapture.unavailable}</strong> unavailable</span>
                            <span><strong>{report.coverage.observedCapture.planned}</strong> planned</span>
                            <span><strong>{report.coverage.observedCapture.integrityFailures}</strong> integrity errors</span>
                            <span><strong>{report.coverage.observedCapture.excludedNonCohortSlots}</strong> non-cohort excluded</span>
                          </div>
                        </div>
                        <div className={styles.reportCoverageCard} data-testid="report-policy-coverage">
                          <span className={styles.kvKey}>Policy Evaluation Coverage</span>
                          {report.coverage.policyEvaluation.mode === 'observations_only' ? (
                            <p className={styles.mutedText}>
                              Observations-only mode — no policy version selected, zero policy-violation claims.
                            </p>
                          ) : (
                            <div className={styles.reportCoverageCounts}>
                              <span><strong>v{report.coverage.policyEvaluation.policyVersion}</strong> active</span>
                              <span><strong>{report.coverage.policyEvaluation.conforms}</strong> conforms</span>
                              <span><strong>{report.coverage.policyEvaluation.approvedExceptions}</strong> exceptions</span>
                              <span><strong>{report.coverage.policyEvaluation.policyViolations}</strong> violations</span>
                              <span><strong>{report.coverage.policyEvaluation.notEvaluated}</strong> not evaluated</span>
                              <span><strong>{report.coverage.policyEvaluation.inapplicableViewports}</strong> inapplicable vp</span>
                            </div>
                          )}
                        </div>
                      </div>
                    </section>

                    {/* 2. Observed CTA Tokens */}
                    <section className={styles.reportSection} aria-label="Observed CTA color tokens">
                      <h2 className={styles.reportSectionTitle}>Observed CTA Color Tokens</h2>
                      {report.observedTokens.length === 0 ? (
                        <p className={styles.mutedText}>No observed color tokens recorded.</p>
                      ) : (
                        <div
                          tabIndex={0}
                          role="region"
                          aria-label="Observed CTA color tokens table"
                          className={styles.tableWrap}
                        >
                          <table className={styles.table}>
                            <thead>
                              <tr>
                                <th scope="col">Token</th>
                                <th scope="col">Computed</th>
                                <th scope="col">Evidence</th>
                                <th scope="col">Slots</th>
                              </tr>
                            </thead>
                            <tbody>
                              {report.observedTokens.map((tok) => (
                                <tr key={tok.key}>
                                  <td className={styles.mono}>
                                    <span className={styles.swatchRow} style={{ gap: 6 }}>
                                      {tok.normalized && (
                                        <span
                                          className={styles.swatch}
                                          style={{ width: 14, height: 14, backgroundColor: tok.normalized }}
                                          aria-hidden="true"
                                        />
                                      )}
                                      {tok.normalized ?? 'Diagnostic only'}
                                    </span>
                                  </td>
                                  <td className={styles.mono}>{tok.computed}</td>
                                  <td>{tok.verified ? 'Verified' : 'Unverified'}</td>
                                  <td>{tok.slotCount}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </section>

                    {/* 3. Per-Viewport Comparison & Candidate Intent */}
                    <section className={styles.reportSection} aria-label="Per-viewport comparison">
                      <h2 className={styles.reportSectionTitle}>
                        Per-Viewport Comparison &amp; Candidate Design Intent
                      </h2>
                      <p className={styles.mutedText}>
                        Candidate classification:{' '}
                        <strong className={styles.mono}>
                          {report.candidateDesignIntent.summary.kind}
                        </strong>{' '}
                        {report.candidateDesignIntent.summary.suggestedColor && (
                          <>
                            · Suggested:{' '}
                            <span className={styles.mono}>
                              {report.candidateDesignIntent.summary.suggestedColor}
                            </span>
                          </>
                        )}{' '}
                        · Advisory only (no policy force).
                      </p>
                      <div className={styles.reportViewportList}>
                        {report.perViewportComparison.map((vp) => (
                          <div key={vp.viewportKey} className={styles.reportCoverageCard}>
                            <div className={styles.viewportHeader}>
                              <span className={styles.mono} style={{ fontWeight: 700 }}>
                                {vp.viewport.width}×{vp.viewport.height} (DPR {vp.viewport.deviceScaleFactor})
                              </span>
                              <span className={`${styles.statusPill} ${styles.pillUnavailable}`}>
                                Observed: {vp.observed.outcome}
                              </span>
                            </div>
                            <p className={styles.mutedText}>
                              <strong>Inferred:</strong>{' '}
                              {vp.inferred ? vp.inferred.summary : 'Unavailable (incomplete comparable evidence).'}
                            </p>
                            <p className={styles.mutedText}>
                              <strong>Approved policy:</strong>{' '}
                              {vp.approved
                                ? vp.approved.applicable
                                  ? `v${vp.approved.policyVersion} — ${formatApprovedOutcome(vp.approved.outcome)}${vp.approved.targetColor ? ` (target ${vp.approved.targetColor})` : ''}`
                                  : `v${vp.approved.policyVersion} — Not applicable (${vp.approved.inapplicabilityReason})`
                                : 'None selected (observations-only)'}
                            </p>
                          </div>
                        ))}
                      </div>
                    </section>

                    {/* 4. Approved Policy, Violations & Scoped Exceptions */}
                    <section className={styles.reportSection} aria-label="Policy findings">
                      <h2 className={styles.reportSectionTitle}>
                        Approved Policy, Violations &amp; Scoped Exceptions
                      </h2>
                      {!report.approvedPolicy ? (
                        <p className={styles.mutedText}>
                          No policy version explicitly selected — zero violations or exceptions claimed.
                        </p>
                      ) : (
                        <>
                          <p className={styles.mutedText}>
                            <strong>Policy v{report.approvedPolicy.policyVersion}</strong> (
                            {formatPolicyActionLabel(report.approvedPolicy.action)}) · Target{' '}
                            <span className={styles.mono}>
                              {report.approvedPolicy.rule?.targetColor ?? 'None'}
                            </span>{' '}
                            · Approved by{' '}
                            <span className={styles.mono}>{report.approvedPolicy.decidedBy}</span> (
                            {report.approvedPolicy.authMode}) at{' '}
                            <span className={styles.mono}>
                              {formatUtc(report.approvedPolicy.decidedAt)}
                            </span>
                          </p>
                          <p className={styles.mutedText}>
                            <strong>Violations:</strong> {report.policyFindings.violations.length}{' '}
                            · <strong>Scoped exceptions:</strong>{' '}
                            {report.policyFindings.scopedExceptions.length}
                          </p>
                          {report.policyFindings.violations.length > 0 && (
                            <ul className={styles.alertList} data-testid="report-violations-list">
                              {report.policyFindings.violations.map((v) => (
                                <li key={`${v.observationId}-${v.viewportKey}`}>
                                  <span className={styles.mono}>{v.route}</span> (
                                  <span className={styles.mono}>{v.viewportKey}</span>): observed{' '}
                                  <span className={styles.mono}>{v.observedColor ?? 'unverified'}</span>{' '}
                                  vs target <span className={styles.mono}>{v.targetColor ?? '—'}</span>
                                </li>
                              ))}
                            </ul>
                          )}
                          {report.policyFindings.scopedExceptions.length > 0 && (
                            <ul className={styles.alertList} data-testid="report-exceptions-list">
                              {report.policyFindings.scopedExceptions.map((ex) => (
                                <li key={ex.observationId}>
                                  <strong>Exception</strong>{' '}
                                  <span className={styles.mono}>{ex.route}</span> (
                                  <span className={styles.mono}>{ex.viewportKey}</span>): allowed{' '}
                                  <span className={styles.mono}>{ex.allowedColor ?? '—'}</span>{' '}
                                  (v{ex.introducedInPolicyVersion ?? ex.activePolicyVersion}) —{' '}
                                  {ex.rationale ?? 'Documented exception'}
                                </li>
                              ))}
                            </ul>
                          )}
                        </>
                      )}
                    </section>

                    {/* 5. Per-Page Evidence Summary */}
                    <details className={styles.disclosure}>
                      <summary className={styles.disclosureSummary}>
                        Per-Page Evidence Summary ({report.perPageSummary.length} pages)
                      </summary>
                      <div
                        tabIndex={0}
                        role="region"
                        aria-label="Per-page evidence summary table"
                        className={styles.tableWrap}
                        style={{ marginTop: 8 }}
                      >
                        <table className={styles.table}>
                          <thead>
                            <tr>
                              <th scope="col">Route</th>
                              <th scope="col">Viewport</th>
                              <th scope="col">Status</th>
                              <th scope="col">Color</th>
                              <th scope="col">Policy</th>
                            </tr>
                          </thead>
                          <tbody>
                            {report.perPageSummary.flatMap((page) =>
                              page.slots.map((slot) => (
                                <tr key={slot.observationId}>
                                  <td className={styles.mono}>{slot.route}</td>
                                  <td className={styles.mono}>{slot.viewportKey}</td>
                                  <td>{slot.evaluationStatus}</td>
                                  <td className={styles.mono}>{slot.normalizedColor ?? 'Unavailable'}</td>
                                  <td className={styles.mono}>{slot.policyOutcome ?? '—'}</td>
                                </tr>
                              )),
                            )}
                          </tbody>
                        </table>
                      </div>
                    </details>

                    {/* 6. Screenshot References & Provenance */}
                    <details className={styles.disclosure}>
                      <summary className={styles.disclosureSummary}>
                        Screenshot References ({report.screenshotReferences.length}) &amp; Provenance
                      </summary>
                      <dl className={styles.provenanceGrid}>
                        <div>
                          <dt className={styles.kvKey}>Bundle SHA-256</dt>
                          <dd className={`${styles.kvVal} ${styles.mono}`}>
                            {report.provenance.capture.bundleSha256 ?? '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className={styles.kvKey}>Producers / Mapping</dt>
                          <dd className={`${styles.kvVal} ${styles.mono}`}>
                            {report.provenance.capture.producerVersions.join(', ') || 'none'} ·{' '}
                            {report.provenance.capture.workflowMappingVersion}
                          </dd>
                        </div>
                        <div>
                          <dt className={styles.kvKey}>Policy History</dt>
                          <dd className={styles.kvVal}>
                            {report.provenance.policyHistorySummary.totalVersions} version(s) (latest v
                            {report.provenance.policyHistorySummary.latestVersion})
                          </dd>
                        </div>
                      </dl>
                      {report.screenshotReferences.length > 0 && (
                        <ul className={styles.alertList}>
                          {report.screenshotReferences.map((ref) => (
                            <li key={ref.observationId} className={styles.mono}>
                              {ref.route} ({ref.viewportKey}) · {ref.sha256.slice(0, 12)} ·{' '}
                              {ref.href}
                            </li>
                          ))}
                        </ul>
                      )}
                    </details>

                    {/* 7. Limitations & Recommended Review Actions */}
                    <section className={styles.reportSection} aria-label="Limitations and review actions">
                      <h2 className={styles.reportSectionTitle}>
                        Known Limitations &amp; Recommended Review Actions
                      </h2>
                      <ul className={styles.alertList}>
                        {report.recommendedReviewActions.map((action) => (
                          <li key={action}>
                            <strong>Action:</strong> {action}
                          </li>
                        ))}
                        {report.knownLimitations.map((limit) => (
                          <li key={limit}>{limit}</li>
                        ))}
                      </ul>
                    </section>
                  </div>
                )}
              </>
            ) : null}
          </div>
        </>
      )}
    </dialog>
  );
}

'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { isSafeArtifactHref } from '@/lib/intent-dashboard/api';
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
  StatusFilter,
  ViewportEvaluation,
  ViewportFilter,
} from '@/lib/intent-dashboard/types';
import { ScreenshotInspectorDialog } from './ScreenshotInspectorDialog';
import styles from './intent-dashboard.module.css';

interface IntentDashboardViewProps {
  state: IntentDashboardState;
  onSelectProject: (projectId: string) => void;
  onRevisionInputChange: (value: string) => void;
  onApplyRevision: (revisionId: string) => void;
  onSelectCaptureSet: (captureSetId: string) => void;
  onRefresh: () => void;
  onViewportFilterChange: (filter: ViewportFilter) => void;
  onPageFilterChange: (route: string) => void;
  onStatusFilterChange: (filter: StatusFilter) => void;
}

function outcomeBadge(outcome: string) {
  switch (outcome) {
    case 'equal':
      return { label: 'Observed Match', className: styles.badgeVerified };
    case 'difference_needs_review':
      return { label: 'Observed Difference — Review', className: styles.badgeReview };
    default:
      return { label: 'Not Evaluated', className: styles.badgeUnavailable };
  }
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
  const safeHref = artifact && isSafeArtifactHref(artifact.href) ? artifact.href : null;
  const bounds = obs.element?.bounds ?? null;

  if (!artifact || !safeHref || broken) {
    return (
      <div className={styles.mutedText} role={broken ? 'alert' : undefined}>
        {broken
          ? 'Screenshot artifact failed to load or verify integrity.'
          : 'No screenshot artifact published for this slot.'}
      </div>
    );
  }

  return (
    <>
      <div
        className={styles.previewStage}
        style={{ aspectRatio: `${artifact.width} / ${artifact.height}`, maxHeight: 220 }}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={safeHref}
          alt={`Viewport screenshot for ${obs.route} at ${obs.viewport.width}x${obs.viewport.height}`}
          className={styles.previewImage}
          onError={() => setBroken(true)}
        />
        {bounds && (
          <div
            className={styles.ctaOverlay}
            aria-hidden="true"
            style={{
              left: `${(bounds.x / artifact.width) * 100}%`,
              top: `${(bounds.y / artifact.height) * 100}%`,
              width: `${(bounds.width / artifact.width) * 100}%`,
              height: `${(bounds.height / artifact.height) * 100}%`,
            }}
          />
        )}
      </div>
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

function ViewportComparisonCard({
  vpEval,
  onInspect,
}: {
  vpEval: ViewportEvaluation;
  onInspect: (obs: ApiObservation) => void;
}) {
  const badge = outcomeBadge(vpEval.observed.outcome);
  return (
    <article className={styles.viewportCard}>
      <div className={styles.viewportCardHeader}>
        <h3 className={styles.viewportTitle}>
          Viewport {vpEval.viewport.width}×{vpEval.viewport.height} (DPR {vpEval.viewport.deviceScaleFactor})
        </h3>
        <span className={`${styles.badge} ${badge.className}`}>{badge.label}</span>
      </div>

      {/* 1. Observed Comparison */}
      <div className={styles.layerBox}>
        <div className={styles.layerHeader}>
          <span className={styles.layerTitle}>Observed Comparison</span>
          <span className={styles.badge}>sourceKind: observed</span>
        </div>

        {vpEval.missingSlots.length > 0 && (
          <p className={styles.mutedText}>
            Missing required cohort slots: <span className={styles.mono}>{vpEval.missingSlots.join(', ')}</span>
          </p>
        )}

        {vpEval.incompatibleReasons.length > 0 && (
          <ul className={styles.alertList}>
            {vpEval.incompatibleReasons.map((reason, idx) => (
              <li key={`${reason.code}-${idx}`}>
                <strong className={styles.mono}>{reason.code}:</strong> {reason.detail}
              </li>
            ))}
          </ul>
        )}

        <div className={styles.slotPair}>
          {vpEval.observed.slots.map((slot) => (
            <div key={slot.observationId} className={styles.miniSlot}>
              <div className={styles.evidenceHeader}>
                <span className={styles.routeLabel}>{slot.route}</span>
                <span
                  className={`${styles.badge} ${
                    slot.evaluationStatus === 'verified'
                      ? styles.badgeVerified
                      : slot.evaluationStatus === 'needs_review'
                        ? styles.badgeReview
                        : styles.badgeUnavailable
                  }`}
                >
                  {slot.evaluationStatus}
                </span>
              </div>
              <div className={styles.swatchRow}>
                {slot.color?.normalized ? (
                  <span
                    className={styles.swatch}
                    style={{ backgroundColor: slot.color.normalized }}
                    aria-hidden="true"
                  />
                ) : null}
                <div>
                  <div className={styles.mono} style={{ fontSize: 12, fontWeight: 700 }}>
                    {slot.color?.normalized ?? 'No verified fill'}
                  </div>
                  <div className={styles.mutedText}>
                    {slot.classification?.browserRole ?? 'unresolved role'} ·{' '}
                    {slot.classification?.workflowAction ?? slot.classification?.nativeAction ?? 'unmapped action'}
                  </div>
                </div>
              </div>
              {slot.artifact && isSafeArtifactHref(slot.artifact.href) && (
                <div>
                  <button
                    type="button"
                    className={styles.button}
                    onClick={() => onInspect(slot)}
                    style={{ minHeight: 28, padding: '2px 8px', fontSize: 11 }}
                  >
                    View PNG
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>

      {/* 2. Candidate Design Intent (Inferred) */}
      <div className={`${styles.layerBox} ${styles.layerBoxInferred}`}>
        <div className={styles.layerHeader}>
          <span className={styles.layerTitle}>Candidate Design Intent</span>
          <span className={`${styles.badge} ${styles.badgeInfo}`}>
            Inferred · Advisory Only · No policy force
          </span>
        </div>
        {vpEval.inferred ? (
          <>
            <p className={styles.mutedText} style={{ color: '#1f1b2e' }}>
              {vpEval.inferred.summary}
            </p>
            <p className={styles.mutedText}>
              Method: <span className={styles.mono}>{vpEval.inferred.method}</span> v{vpEval.inferred.version} ·
              Evidence IDs:{' '}
              <span className={styles.mono}>
                {vpEval.inferred.observationIds.map((id) => id.slice(0, 14) + '…').join(', ')}
              </span>
            </p>
          </>
        ) : (
          <p className={styles.mutedText}>
            No candidate intent inferred because comparable verified evidence is incomplete for this viewport.
          </p>
        )}
      </div>

      {/* 3. Approved Policy (Strictly Read-Only, M4 Gated) */}
      <div className={`${styles.layerBox} ${styles.layerBoxGated}`}>
        <div className={styles.layerHeader}>
          <span className={styles.layerTitle}>Approved Policy</span>
          <span className={styles.badge}>M4 Gated · Read-Only</span>
        </div>
        <p className={styles.mutedText}>
          No policy is applied in M3. Standardization, approval, and scoped exception controls are gated on M4.
          Observed differences are descriptive only and are not policy violations or WCAG failures.
        </p>
      </div>
    </article>
  );
}

export function IntentDashboardView({
  state,
  onSelectProject,
  onRevisionInputChange,
  onApplyRevision,
  onSelectCaptureSet,
  onRefresh,
  onViewportFilterChange,
  onPageFilterChange,
  onStatusFilterChange,
}: IntentDashboardViewProps) {
  const [inspectedObservation, setInspectedObservation] = useState<ApiObservation | null>(null);

  const routes = useMemo(
    () => availableRoutes(state.captureSet, state.evaluation),
    [state.captureSet, state.evaluation],
  );

  const filteredObservations = useMemo(
    () =>
      filterObservations(state.captureSet?.observations ?? [], {
        viewportFilter: state.viewportFilter,
        pageFilter: state.pageFilter,
        statusFilter: state.statusFilter,
      }),
    [state.captureSet, state.viewportFilter, state.pageFilter, state.statusFilter],
  );

  const observedTokens = useMemo(
    () => extractObservedTokens(filteredObservations),
    [filteredObservations],
  );

  const filteredViewports = useMemo(
    () =>
      filterViewportEvaluations(
        state.evaluation?.viewports ?? [],
        state.viewportFilter,
      ),
    [state.evaluation, state.viewportFilter],
  );

  const filteredExcluded = useMemo(() => {
    const items = state.evaluation?.excludedSlots ?? [];
    return items.filter((item) => {
      if (state.viewportFilter !== 'all' && viewportKeyOf(item.viewport) !== state.viewportFilter) {
        return false;
      }
      if (state.pageFilter !== 'all' && item.route !== state.pageFilter) {
        return false;
      }
      return true;
    });
  }, [state.evaluation, state.viewportFilter, state.pageFilter]);

  const activeSet = state.captureSet;
  const isBusy =
    state.projectsStatus === 'loading' ||
    state.captureSetsState === 'loading' ||
    state.detailStatus === 'loading';

  return (
    <div className={styles.pageRoot}>
      <a href="#intent-dashboard-main" className={styles.skipLink}>
        Skip to CTA Intent Dashboard
      </a>

      <header className={styles.header}>
        <div className={styles.headerInner}>
          <div className={styles.headerTop}>
            <nav aria-label="Dashboard navigation" className={styles.navGroup}>
              <Link href="/" className={styles.navLink}>
                Studio
              </Link>
              <Link href="/project-map" className={styles.navLink}>
                Project Map
              </Link>
            </nav>
            <div className={styles.badgeRow}>
              <span className={styles.badge}>Not a WCAG result</span>
              <span className={styles.badge}>Policy governance gated on M4</span>
            </div>
          </div>

          <div className={styles.controlsRow}>
            <div className={styles.field}>
              <label htmlFor="intent-project-select" className={styles.fieldLabel}>
                Project
              </label>
              <select
                id="intent-project-select"
                className={styles.select}
                value={state.selectedProjectId}
                disabled={state.projects.length === 0}
                onChange={(e) => onSelectProject(e.target.value)}
              >
                {state.projects.length === 0 ? (
                  <option value="">No projects available</option>
                ) : (
                  state.projects.map((p) => (
                    <option key={p.projectId} value={p.projectId}>
                      {p.projectName} ({p.pageCount} pages)
                    </option>
                  ))
                )}
              </select>
            </div>

            <form
              className={styles.field}
              onSubmit={(e) => {
                e.preventDefault();
                onApplyRevision(state.revisionInput);
              }}
            >
              <label htmlFor="intent-revision-input" className={styles.fieldLabel}>
                Pinned Revision ID
              </label>
              <div className={styles.revisionGroup}>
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
                  disabled={!state.selectedProjectId || !state.revisionInput.trim()}
                >
                  Apply
                </button>
              </div>
            </form>

            <div className={styles.field}>
              <label htmlFor="intent-capture-set-select" className={styles.fieldLabel}>
                Capture Set
              </label>
              <select
                id="intent-capture-set-select"
                className={`${styles.select} ${styles.inputMono}`}
                value={state.selectedCaptureSetId}
                disabled={state.captureSets.length === 0}
                onChange={(e) => onSelectCaptureSet(e.target.value)}
              >
                {state.captureSets.length === 0 ? (
                  <option value="">None for pinned revision</option>
                ) : (
                  state.captureSets.map((set) => (
                    <option key={set.captureSetId} value={set.captureSetId}>
                      {set.captureSetId.slice(0, 18)}… ({set.status})
                    </option>
                  ))
                )}
              </select>
            </div>

            <button
              type="button"
              className={styles.button}
              disabled={isBusy || !state.selectedProjectId || !state.selectedRevisionId}
              onClick={onRefresh}
            >
              Refresh
            </button>
          </div>
        </div>
      </header>

      <main id="intent-dashboard-main" className={styles.main}>
        <div className={styles.titleRow}>
          <div>
            <h1 className={styles.pageTitle}>Primary CTA Intent Evidence</h1>
            <p className={styles.subtitle}>
              Read-only inspection of observed CTA background colors, cross-page cohort comparisons, and real screenshot evidence.
            </p>
          </div>
          {activeSet && (
            <div className={styles.badgeRow}>
              <span className={`${styles.badge} ${styles.badgeVerified}`}>
                {activeSet.summary.verified} verified
              </span>
              <span className={`${styles.badge} ${styles.badgeReview}`}>
                {activeSet.summary.needsReview} needs review
              </span>
              <span className={`${styles.badge} ${styles.badgeUnavailable}`}>
                {activeSet.summary.notEvaluated} not evaluated
              </span>
              {activeSet.summary.integrityFailures > 0 && (
                <span className={`${styles.badge} ${styles.badgeAlert}`}>
                  {activeSet.summary.integrityFailures} integrity failures
                </span>
              )}
            </div>
          )}
        </div>

        {/* Pinned Provenance Strip */}
        <section aria-label="Pinned capture provenance" className={styles.trustStrip}>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Project ID</span>
            <span className={styles.metaValue}>{state.selectedProjectId || '—'}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Pinned Revision</span>
            <span className={styles.metaValue}>{state.selectedRevisionId || '—'}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Capture Set</span>
            <span className={styles.metaValue}>{state.selectedCaptureSetId || '—'}</span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Bundle SHA-256</span>
            <span className={styles.metaValue}>
              {activeSet?.bundleSha256 ? `${activeSet.bundleSha256.slice(0, 16)}…` : '—'}
            </span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Render Mode &amp; State</span>
            <span className={styles.metaValue}>
              {activeSet ? `${activeSet.renderMode} · ${activeSet.stateId}` : '—'}
            </span>
          </div>
          <div className={styles.metaItem}>
            <span className={styles.metaLabel}>Producer / Mapping</span>
            <span className={styles.metaValue}>
              {activeSet
                ? `${activeSet.producerVersions.join(', ') || 'none'} · ${activeSet.workflowMappingVersion}`
                : '—'}
            </span>
          </div>
        </section>

        {/* Filters */}
        <div className={styles.filterBar}>
          <div>
            <div className={styles.fieldLabel} style={{ marginBottom: 4 }}>
              Viewport
            </div>
            <div role="group" aria-label="Viewport filter" className={styles.segmented}>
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
          </div>

          <div className={styles.filterSelectWrap}>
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

          <div className={styles.filterSelectWrap}>
            <label htmlFor="intent-status-filter" className={styles.fieldLabel}>
              Observation Status
            </label>
            <select
              id="intent-status-filter"
              className={styles.select}
              value={state.statusFilter}
              onChange={(e) => onStatusFilterChange(e.target.value as StatusFilter)}
            >
              <option value="all">All statuses</option>
              <option value="verified">Verified</option>
              <option value="needs_review">Ambiguous (Needs Review)</option>
              <option value="not_evaluated">Unavailable (Not Evaluated)</option>
            </select>
          </div>
        </div>

        {/* Loading state */}
        {isBusy && (
          <div className={`${styles.panel} ${styles.progressWrap}`}>
            <span className={styles.mutedText}>
              Loading pinned intent evidence for{' '}
              <span className={styles.mono}>
                {state.selectedCaptureSetId || state.selectedRevisionId || 'projects'}
              </span>
              …
            </span>
            <progress className={styles.progressBar} aria-label="Loading intent evidence" />
          </div>
        )}

        {/* Project list error */}
        {state.projectsStatus === 'error' && (
          <div className={`${styles.panel} ${styles.panelAlert}`} role="alert">
            <h2 className={styles.panelTitle}>Failed to load projects</h2>
            <p className={styles.mutedText}>{state.projectsError}</p>
            <div style={{ marginTop: 10 }}>
              <button type="button" className={styles.button} onClick={onRefresh}>
                Retry
              </button>
            </div>
          </div>
        )}

        {/* Capture set list error */}
        {state.captureSetsState === 'error' && (
          <div className={`${styles.panel} ${styles.panelAlert}`} role="alert">
            <h2 className={styles.panelTitle}>
              Could not load capture sets
              {state.captureSetsErrorCode ? ` (${state.captureSetsErrorCode})` : ''}
            </h2>
            <p className={styles.mutedText}>{state.captureSetsError}</p>
            <div style={{ marginTop: 10 }}>
              <button type="button" className={styles.button} onClick={onRefresh}>
                Retry
              </button>
            </div>
          </div>
        )}

        {/* Detail error */}
        {state.detailStatus === 'error' && (
          <div className={`${styles.panel} ${styles.panelAlert}`} role="alert">
            <h2 className={styles.panelTitle}>
              Evidence read failed
              {state.detailErrorCode ? ` (${state.detailErrorCode})` : ''}
            </h2>
            <p className={styles.mutedText}>{state.detailError}</p>
            <div style={{ marginTop: 10 }}>
              <button type="button" className={styles.button} onClick={onRefresh}>
                Retry
              </button>
            </div>
          </div>
        )}

        {/* Empty state for pinned revision */}
        {state.captureSetsState === 'empty' && !isBusy && (
          <section className={`${styles.panel} ${styles.emptyState}`}>
            <h2 className={styles.panelTitle}>No capture sets for this revision</h2>
            <p className={styles.mutedText}>
              No immutable CTA capture set exists for project{' '}
              <span className={styles.mono}>{state.selectedProjectId}</span> and pinned revision{' '}
              <span className={styles.mono}>{state.selectedRevisionId}</span>. Historical revisions are never silently substituted.
            </p>
          </section>
        )}

        {/* Per-slot integrity failures banner */}
        {activeSet && activeSet.integrityFailures.length > 0 && (
          <div className={`${styles.panel} ${styles.panelAlert}`} role="alert">
            <h2 className={styles.panelTitle}>Artifact integrity failure detected</h2>
            <p className={styles.mutedText}>
              Affected slots have been suppressed and marked unavailable. Intact slots remain inspectable. The immutable receipt on disk was not modified.
            </p>
            <ul className={styles.alertList}>
              {activeSet.integrityFailures.map((failure) => (
                <li key={failure.observationId}>
                  <span className={styles.mono}>{failure.captureId}</span> /{' '}
                  <span className={styles.mono}>{failure.artifactId}</span>:{' '}
                  <strong>{failure.code}</strong> — {failure.detail}
                </li>
              ))}
            </ul>
          </div>
        )}

        {/* Unpublished lifecycle notice */}
        {activeSet &&
          (activeSet.status === 'queued' ||
            activeSet.status === 'running' ||
            activeSet.status === 'interrupted') && (
            <section className={styles.panel} role="status">
              <h2 className={styles.panelTitle}>Capture set status: {activeSet.status}</h2>
              <p className={styles.mutedText}>
                {activeSet.error?.message ??
                  'This capture set has not published immutable observations yet.'}
              </p>
            </section>
          )}

        {/* Section 1: Cross-Page CTA Comparison */}
        {state.evaluation && (
          <section className={styles.panel} aria-labelledby="comparison-heading">
            <h2 id="comparison-heading" className={styles.panelTitle}>
              Cross-Page CTA Comparison
            </h2>
            <p className={styles.panelDesc}>
              Compares Cart (<span className={styles.mono}>link · navigate_to_checkout</span>) and Checkout (
              <span className={styles.mono}>button · submit_test_reservation</span>) separately at each exact viewport.
            </p>

            <div className={styles.comparisonGrid}>
              {filteredViewports.map((vpEval) => (
                <ViewportComparisonCard
                  key={vpEval.viewportKey}
                  vpEval={vpEval}
                  onInspect={setInspectedObservation}
                />
              ))}
            </div>

            {filteredExcluded.length > 0 && (
              <div className={styles.excludedList}>
                <h3 className={styles.layerTitle}>
                  Excluded Non-Cohort Controls ({filteredExcluded.length})
                </h3>
                {filteredExcluded.map((item) => (
                  <div key={item.observationId} className={styles.excludedItem}>
                    <div>
                      <span className={styles.mono}>{item.route}</span> ·{' '}
                      <span className={styles.mono}>{viewportKeyOf(item.viewport)}</span>
                      {item.cohort ? ` · cohort: ${item.cohort}` : ''}
                      {item.browserRole ? ` · ${item.browserRole}` : ''}
                      {item.workflowAction ? ` · ${item.workflowAction}` : ''}
                    </div>
                    <span className={styles.badge}>Outside checkout_progression cohort</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Section 2: Observed Design Tokens */}
        {activeSet && activeSet.observations.length > 0 && (
          <section className={styles.panel} aria-labelledby="tokens-heading">
            <h2 id="tokens-heading" className={styles.panelTitle}>
              Observed Design Tokens
            </h2>
            <p className={styles.panelDesc}>
              Deterministic <span className={styles.mono}>background-color</span> values measured from the filtered observations. No color is approved or flagged as a violation.
            </p>
            {observedTokens.length === 0 ? (
              <p className={styles.mutedText}>No color measurements match the active filters.</p>
            ) : (
              <div className={styles.tableWrap}>
                <table className={styles.table}>
                  <caption className={styles.tableCaption}>
                    Observed primary CTA background-color tokens grouped by normalized value
                  </caption>
                  <thead>
                    <tr>
                      <th scope="col">Swatch</th>
                      <th scope="col">Normalized</th>
                      <th scope="col">Computed CSS</th>
                      <th scope="col">Status</th>
                      <th scope="col">Observed Locations</th>
                    </tr>
                  </thead>
                  <tbody>
                    {observedTokens.map((token) => (
                      <tr key={token.key}>
                        <td>
                          {token.normalized ? (
                            <span
                              className={`${styles.swatch} ${styles.swatchLarge}`}
                              style={{ backgroundColor: token.normalized }}
                              aria-label={`Color swatch ${token.normalized}`}
                            />
                          ) : (
                            <span className={styles.mutedText}>—</span>
                          )}
                        </td>
                        <td className={styles.mono}>
                          {token.normalized ?? 'Unverified diagnostic'}
                        </td>
                        <td className={styles.mono}>{token.computed}</td>
                        <td>
                          <span
                            className={`${styles.badge} ${
                              token.verified ? styles.badgeVerified : styles.badgeUnavailable
                            }`}
                          >
                            {token.verified ? 'Observed · verified' : 'Diagnostic only'}
                          </span>
                        </td>
                        <td>
                          <ul style={{ listStyle: 'none', display: 'flex', flexDirection: 'column', gap: 3 }}>
                            {token.occurrences.map((occ) => (
                              <li key={occ.observationId}>
                                <span className={styles.mono}>{occ.route}</span> ({occ.viewportKey})
                                {occ.workflowAction ? ` · ${occ.workflowAction}` : ''}
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        )}

        {/* Section 3: Real Screenshot & Slot Evidence */}
        {activeSet && activeSet.observations.length > 0 && (
          <section className={styles.panel} aria-labelledby="evidence-heading">
            <h2 id="evidence-heading" className={styles.panelTitle}>
              Slot &amp; Screenshot Evidence ({filteredObservations.length})
            </h2>
            <p className={styles.panelDesc}>
              Verified, ambiguous, and unavailable observations for the active filters. Screenshots are fetched exclusively via scoped same-origin artifact handles.
            </p>

            {filteredObservations.length === 0 ? (
              <p className={styles.mutedText}>No observations match the selected filters.</p>
            ) : (
              <div className={styles.evidenceGrid}>
                {filteredObservations.map((obs) => {
                  const statusClass =
                    obs.evaluationStatus === 'verified'
                      ? ''
                      : obs.evaluationStatus === 'needs_review'
                        ? styles.evidenceCardReview
                        : styles.evidenceCardUnavailable;
                  const badgeClass =
                    obs.evaluationStatus === 'verified'
                      ? styles.badgeVerified
                      : obs.evaluationStatus === 'needs_review'
                        ? styles.badgeReview
                        : styles.badgeUnavailable;

                  return (
                    <article
                      key={obs.observationId}
                      className={`${styles.evidenceCard} ${statusClass}`}
                    >
                      <div className={styles.evidenceHeader}>
                        <div>
                          <div className={styles.routeLabel}>{obs.route}</div>
                          <div className={styles.mutedText}>
                            {obs.viewport.width}×{obs.viewport.height} · DPR {obs.viewport.deviceScaleFactor}
                          </div>
                        </div>
                        <span className={`${styles.badge} ${badgeClass}`}>
                          {obs.evaluationStatus}
                        </span>
                      </div>

                      {obs.color && (
                        <div className={styles.swatchRow}>
                          {obs.color.normalized ? (
                            <span
                              className={`${styles.swatch} ${styles.swatchLarge}`}
                              style={{ backgroundColor: obs.color.normalized }}
                              aria-hidden="true"
                            />
                          ) : null}
                          <div>
                            <div className={styles.mono} style={{ fontSize: 13, fontWeight: 700 }}>
                              {obs.color.normalized ?? 'No normalized color'}
                            </div>
                            <div className={`${styles.mutedText} ${styles.mono}`}>
                              {obs.color.computed}
                            </div>
                          </div>
                        </div>
                      )}

                      {obs.reason && (
                        <div
                          className={
                            obs.reason.code === 'artifact_integrity_mismatch'
                              ? `${styles.panel} ${styles.panelAlert}`
                              : styles.layerBox
                          }
                          style={{ padding: '8px 10px' }}
                        >
                          <strong className={styles.mono} style={{ fontSize: 12 }}>
                            {obs.reason.code}
                          </strong>
                          <p className={styles.mutedText}>{obs.reason.detail}</p>
                        </div>
                      )}

                      <dl className={styles.kvList}>
                        <div>
                          <dt className={styles.kvKey}>Accessible Name</dt>
                          <dd className={styles.kvVal}>{obs.element?.accessibleName ?? '—'}</dd>
                        </div>
                        <div>
                          <dt className={styles.kvKey}>Selector</dt>
                          <dd className={`${styles.kvVal} ${styles.mono}`}>
                            {obs.element?.selector ?? '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className={styles.kvKey}>Role &amp; Action</dt>
                          <dd className={`${styles.kvVal} ${styles.mono}`}>
                            {obs.classification
                              ? `${obs.classification.browserRole} · ${obs.classification.workflowAction ?? obs.classification.nativeAction}`
                              : '—'}
                          </dd>
                        </div>
                        <div>
                          <dt className={styles.kvKey}>Producer</dt>
                          <dd className={`${styles.kvVal} ${styles.mono}`}>
                            {obs.provenance.producerVersion}
                          </dd>
                        </div>
                      </dl>

                      <ObservationThumbnail obs={obs} onInspect={setInspectedObservation} />
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        )}
      </main>

      <ScreenshotInspectorDialog
        observation={inspectedObservation}
        onClose={() => setInspectedObservation(null)}
      />
    </div>
  );
}

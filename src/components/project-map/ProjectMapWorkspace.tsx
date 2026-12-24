'use client';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { ProjectWorkspaceDocument } from '@/lib/project';
import type { WorkerHealth } from '@/lib/project/backend/worker-health';
import { getWorkerHealth, isActiveJob, type AuditSelection, type JobResponse } from '@/lib/project-map/api';
import { countAuditOutcomes, type ConflictNotice } from '@/lib/project-map/session-state';
import { deriveJourneyOverlayModel } from '@/lib/project-map/journey-state';
import { useJourneySession } from '@/lib/project-map/use-journey-session';
import type {
  DevPanelTabId,
  FindingScopeFilter,
  InspectorTabId,
  JourneyOverlayMode,
  MapViewMode,
} from '@/lib/project-map/view-types';
import {
  ArrowLeft,
  Columns3,
  List,
  Maximize2,
  Minus,
  PanelRightClose,
  PanelRightOpen,
  Play,
  Plus,
  Square,
  Terminal,
} from 'lucide-react';
import { DevPanel } from './DevPanel';
import { PageInspectorPanel } from './PageInspectorPanel';
import { ProjectMapCanvas } from './ProjectMapCanvas';
import { ProjectMapTreeView } from './ProjectMapTreeView';
import styles from './project-map.module.css';

interface ProjectMapWorkspaceProps {
  document: ProjectWorkspaceDocument;
  auditSelection?: AuditSelection;
  job?: JobResponse;
  busy: boolean;
  error?: string;
  conflictNotice?: ConflictNotice;
  onDismissConflict?: () => void;
  onRefresh: () => void;
  onStart: () => void;
  onCancel: () => void;
  onSelectJob: (jobId: string) => void;
  onImport: () => void;
  initialJourneyRunId?: string;
  initialJourneyViewport?: string;
  projectPicker: ReactNode;
}

function formatJobStatusSummary(job: JobResponse): {
  tone: 'neutral' | 'violet' | 'amber' | 'red' | 'green';
  text: string;
} {
  const counts = countAuditOutcomes(job);
  const cancelling = Boolean(job.job.cancellationRequestedAt) && isActiveJob(job.job);

  if (cancelling) {
    return {
      tone: 'amber',
      text: `Audit cancelling · ${counts.completed}/${counts.total} completed before halt`,
    };
  }

  switch (job.job.status) {
    case 'queued':
      return {
        tone: 'neutral',
        text: `Audit queued · 0/${counts.total} pages audited`,
      };
    case 'running':
      return {
        tone: 'violet',
        text: `Audit running · ${counts.completed}/${counts.total} completed`,
      };
    case 'completed':
      return {
        tone: 'green',
        text: `Audit completed · ${counts.completed}/${counts.total} pages audited`,
      };
    case 'completed_partial':
      return {
        tone: 'amber',
        text: `Audit partially completed · ${counts.completed}/${counts.total} audited · ${counts.failed} failed`,
      };
    case 'failed':
      return {
        tone: 'red',
        text: `Audit failed · ${counts.completed}/${counts.total} completed · ${counts.failed} failed`,
      };
    case 'cancelled':
      return {
        tone: 'amber',
        text: `Audit cancelled · ${counts.completed}/${counts.total} completed · ${counts.cancelled} cancelled`,
      };
  }
}

function workerStatusText(worker?: WorkerHealth, diagnostics?: JobResponse['diagnostics']) {
  if (diagnostics?.stalled) {
    return diagnostics.code === 'page_attempt_stalled' ? 'Audit is taking longer than expected' : 'Audit is waiting for the worker';
  }
  switch (worker?.status) {
    case 'starting': return 'Audit worker starting';
    case 'unavailable': return 'Audit worker unavailable';
    case 'disabled': return 'Project audits disabled';
    case 'ready': return 'Audit worker ready';
  }
}

export function ProjectMapWorkspace({
  document: initialDocument,
  auditSelection,
  job,
  busy,
  error,
  conflictNotice,
  onDismissConflict,
  onRefresh,
  onStart,
  onCancel,
  onSelectJob,
  onImport,
  initialJourneyRunId,
  initialJourneyViewport,
  projectPicker,
}: ProjectMapWorkspaceProps) {
  const [viewMode, setViewMode] = useState<MapViewMode>('graph');
  const [selectedPageId, setSelectedPageId] = useState<string>(
    initialDocument.graph.entryPageId
  );
  const [selectedFindingId, setSelectedFindingId] = useState<string | null>(null);
  const [inspectorTab, setInspectorTab] = useState<InspectorTabId>('issues');
  const [scopeFilter, setScopeFilter] = useState<FindingScopeFilter>('all');
  const [highlightedComponentId, setHighlightedComponentId] = useState<string | null>(
    null
  );
  const [journeyMode, setJourneyMode] = useState<JourneyOverlayMode>('off');
  const [announcement, setAnnouncement] = useState<string>('');

  const journey = useJourneySession({
    projectId: initialDocument.projectId,
    revisionId: initialDocument.revision.revisionId,
    initialRunId: initialJourneyRunId,
    initialViewportKey: initialJourneyViewport,
  });

  const activeManifest = useMemo(
    () =>
      journey.state.manifests.find(
        (m) => m.journeyId === journey.state.runDetail?.journeyId,
      ) ?? journey.state.manifests[0],
    [journey.state.manifests, journey.state.runDetail?.journeyId],
  );

  const journeyOverlay = useMemo(() => {
    if (!journey.state.runDetail || journey.state.runDetail.viewportRuns.length === 0) {
      return null;
    }
    return deriveJourneyOverlayModel({
      graph: initialDocument.graph,
      manifest: activeManifest,
      runDetail: journey.state.runDetail,
      evaluation: journey.state.evaluation,
      viewportKey: journey.state.selectedViewportKey,
    });
  }, [
    initialDocument.graph,
    activeManifest,
    journey.state.runDetail,
    journey.state.evaluation,
    journey.state.selectedViewportKey,
  ]);

  const canvasJourneyOverlay = journey.state.overlayEnabled ? journeyOverlay : null;

  const handleSelectJourneyStep = (stepNumber: number, pageId?: string) => {
    journey.selectStep(stepNumber);
    if (pageId) {
      setSelectedPageId(pageId);
      setSelectedFindingId(null);
    }
    setInspectorTab('journey');
    if (!inspectorOpen) setInspectorOpen(true);
    setAnnouncement(`Selected journey step ${stepNumber}.`);
  };

  // Studio Zoom / Fit state (null = responsive Fit to container)
  const [zoom, setZoom] = useState<number | null>(null);
  const [computedFitZoom, setComputedFitZoom] = useState<number>(0.82);
  const [fitNonce, setFitNonce] = useState<number>(0);

  // Resizable & Collapsible Docked Inspector (424px default for readable issue rows)
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(true);
  const [inspectorWidth, setInspectorWidth] = useState<number>(424);
  const inspectorWidthRef = useRef<number>(424);
  const [isResizingInspector, setIsResizingInspector] = useState<boolean>(false);

  // Collapsible Developer / Job Drawer (closed by default)
  const [devPanelOpen, setDevPanelOpen] = useState<boolean>(false);
  const [devPanelTab, setDevPanelTab] = useState<DevPanelTabId>('states');

  const handleSelectPage = (pageId: string) => {
    setSelectedPageId(pageId);
    setSelectedFindingId(null);
    if (!inspectorOpen) setInspectorOpen(true);
    const page = initialDocument.graph.pages.find((p) => p.pageId === pageId);
    if (page) {
      setAnnouncement(`Selected page ${page.title}.`);
    }
  };

  const clampInspectorWidth = (w: number) => {
    const maxW =
      typeof window !== 'undefined'
        ? Math.min(580, Math.max(360, Math.round(window.innerWidth * 0.46)))
        : 540;
    return Math.max(340, Math.min(maxW, w));
  };

  const handleSplitterPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    const target = e.currentTarget;
    try {
      target.setPointerCapture(e.pointerId);
    } catch {
      // Ignore if pointer capture unsupported
    }
    const startX = e.clientX;
    const startW = inspectorWidthRef.current;
    setIsResizingInspector(true);

    const onMove = (ev: PointerEvent) => {
      const next = clampInspectorWidth(Math.round(startW + (startX - ev.clientX)));
      inspectorWidthRef.current = next;
      setInspectorWidth(next);
    };

    const onUp = () => {
      setIsResizingInspector(false);
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  const handleSplitterKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      const next = clampInspectorWidth(inspectorWidthRef.current + 24);
      inspectorWidthRef.current = next;
      setInspectorWidth(next);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      const next = clampInspectorWidth(inspectorWidthRef.current - 24);
      inspectorWidthRef.current = next;
      setInspectorWidth(next);
    }
  };

  const selectedPage = useMemo(
    () =>
      initialDocument.graph.pages.find((p) => p.pageId === selectedPageId) ??
      initialDocument.graph.pages[0],
    [initialDocument.graph.pages, selectedPageId]
  );

  const selectedPageStates = useMemo(
    () =>
      initialDocument.graph.states.filter(
        (s) => s.parentPageId === selectedPage.pageId
      ),
    [initialDocument.graph.states, selectedPage.pageId]
  );

  // If a journey run is explicitly pinned via URL, open the Journey tab on initial mount.
  const initialPinAppliedRef = useRef(false);
  useEffect(() => {
    if (initialJourneyRunId && !initialPinAppliedRef.current) {
      initialPinAppliedRef.current = true;
      setInspectorTab('journey');
      setInspectorOpen(true);
    }
  }, [initialJourneyRunId]);

  const showRealJourneyToolbar =
    journey.state.runs.length > 0 || journey.state.runPinned;

  const effectiveZoomDisplay = Math.round((zoom ?? computedFitZoom) * 100);
  const isRunning = isActiveJob(job?.job);
  const [idleWorker, setIdleWorker] = useState<WorkerHealth>();
  useEffect(() => {
    if (isRunning) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout>;
    async function refreshWorker() {
      try {
        const health = await getWorkerHealth(controller.signal);
        if (!controller.signal.aborted) setIdleWorker(health);
      } catch {
        // Older servers can omit the health endpoint.
        if (!controller.signal.aborted) setIdleWorker(undefined);
      } finally {
        if (!controller.signal.aborted) timer = setTimeout(refreshWorker, 10_000);
      }
    }
    void refreshWorker();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [isRunning]);
  const worker = isRunning ? job?.worker : idleWorker;
  const diagnostics = isRunning ? job?.diagnostics : undefined;
  const workerLabel = workerStatusText(worker, diagnostics);
  const isQueued = job?.job.status === 'queued';
  const needsRetry =
    job?.job.status === 'failed' ||
    job?.job.status === 'completed_partial' ||
    job?.job.status === 'cancelled';

  const statusBanner = job ? formatJobStatusSummary(job) : undefined;
  const activeCount = initialDocument.jobs.filter(isActiveJob).length;
  const outcomes = job ? countAuditOutcomes(job) : undefined;
  const completedPercent =
    outcomes && outcomes.total > 0
      ? Math.round((outcomes.completed / outcomes.total) * 100)
      : 0;

  return (
    <div className={`studio-workspace ${styles.workspaceRoot} [color-scheme:light]`}>
      <a href="#project-map-main" className={styles.skipLink}>
        Skip to Project Map workspace
      </a>

      {/* Slim Single-Row Desktop Inspection Toolbar */}
      <header className="relative min-h-12 lg:h-12 shrink-0 border-b border-[#E5DFEF] bg-white px-3.5 py-1.5 lg:py-0 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 overflow-hidden">
        {/* Left: Studio back + Project picker + Import */}
        <div className="flex items-center gap-2 min-w-0">
          <Link
            href="/"
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] px-2 text-[11px] font-medium text-[#5E5A78] hover:border-[#CFC4EC] hover:text-[#1F1B2E]"
            title="Back to ProofUI Studio"
          >
            <ArrowLeft className="h-3 w-3" aria-hidden="true" />
            <span>Studio</span>
          </Link>

          <div className="h-4 w-px bg-[#E5DFEF]" aria-hidden="true" />

          <h1 className="sr-only">Project Map · {initialDocument.projectName}</h1>
          {projectPicker}
          <button
            type="button"
            onClick={onImport}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] px-2 text-[11px] font-medium text-[#5E5A78] hover:border-[#CFC4EC] hover:text-[#1F1B2E]"
          >
            <Plus className="h-3 w-3" aria-hidden="true" /> Import
          </button>
        </div>

        {/* Center: Graph/List Segmented Pill + Journey/Cluster Selectors */}
        <div className="flex items-center gap-1.5 min-w-0 max-w-full overflow-x-auto">
          <div
            role="group"
            aria-label="Workspace view mode"
            className="inline-flex items-center rounded-full border border-[#E5DFEF] bg-[#F3F0F8] p-0.5 gap-0.5 shrink-0"
          >
            <button
              type="button"
              aria-pressed={viewMode === 'graph'}
              onClick={() => setViewMode('graph')}
              className={`inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors ${
                viewMode === 'graph'
                  ? 'bg-[#5B5470] text-white shadow-2xs'
                  : 'text-[#5E5A78] hover:text-[#1F1B2E]'
              }`}
            >
              <Columns3 className="h-3 w-3" aria-hidden="true" />
              Graph
            </button>
            <button
              type="button"
              aria-pressed={viewMode === 'tree'}
              onClick={() => setViewMode('tree')}
              className={`inline-flex h-6 items-center gap-1 rounded-full px-2.5 text-[11px] font-medium transition-colors ${
                viewMode === 'tree'
                  ? 'bg-[#5B5470] text-white shadow-2xs'
                  : 'text-[#5E5A78] hover:text-[#1F1B2E]'
              }`}
            >
              <List className="h-3 w-3" aria-hidden="true" />
              List
            </button>
          </div>

          {showRealJourneyToolbar ? (
            <>
              <label className="sr-only" htmlFor="pm-journey-run-select">
                Journey run overlay
              </label>
              <select
                id="pm-journey-run-select"
                value={journey.state.overlayEnabled ? journey.state.selectedRunId : ''}
                onChange={(e) => {
                  const val = e.target.value;
                  if (!val) {
                    journey.setOverlayEnabled(false);
                  } else {
                    journey.selectRun(val);
                    setInspectorTab('journey');
                    if (!inspectorOpen) setInspectorOpen(true);
                  }
                }}
                className="h-7 max-w-[180px] rounded-lg border border-[#E5DFEF] bg-white px-2 text-[11px] font-medium text-[#1F1B2E] hover:border-[#CFC4EC]"
              >
                <option value="">Journey: Off</option>
                {journey.state.runPinned &&
                  journey.state.selectedRunId &&
                  !journey.state.runs.some((r) => r.runId === journey.state.selectedRunId) && (
                    <option value={journey.state.selectedRunId}>
                      Journey: {journey.state.selectedRunId.slice(0, 12)}…
                    </option>
                  )}
                {journey.state.runs.map((run) => (
                  <option key={run.runId} value={run.runId}>
                    Journey: {run.runId.slice(0, 12)}…
                  </option>
                ))}
              </select>
              {journey.state.overlayEnabled &&
                journey.state.runDetail &&
                journey.state.runDetail.viewportRuns.length > 0 && (
                  <>
                    <label className="sr-only" htmlFor="pm-journey-viewport-select">
                      Journey viewport
                    </label>
                    <select
                      id="pm-journey-viewport-select"
                      value={journey.state.selectedViewportKey}
                      onChange={(e) => journey.selectViewport(e.target.value)}
                      className="h-7 rounded-lg border border-[#E5DFEF] bg-white px-1.5 font-mono text-[10.5px] font-medium text-[#1F1B2E] hover:border-[#CFC4EC]"
                    >
                      {journey.state.runDetail.viewportRuns.map((vp) => (
                        <option key={vp.viewportRunId} value={vp.viewportKey}>
                          {vp.viewport.width}×{vp.viewport.height}
                        </option>
                      ))}
                    </select>
                  </>
                )}
            </>
          ) : (
            initialDocument.journeyEvaluations.length > 0 && (
              <>
                <label className="sr-only" htmlFor="pm-journey-select">
                  Journey Overlay
                </label>
                <select
                  id="pm-journey-select"
                  value={journeyMode}
                  onChange={(e) => setJourneyMode(e.target.value as JourneyOverlayMode)}
                  className="h-7 max-w-[190px] rounded-lg border border-[#E5DFEF] bg-white px-2 text-[11px] font-medium text-[#1F1B2E] hover:border-[#CFC4EC]"
                >
                  <option value="off">Journey: Off</option>
                  {initialDocument.journeyEvaluations.map(({ executionEnvironment }) => (
                    <option key={executionEnvironment} value={executionEnvironment}>
                      Journey: {executionEnvironment.replaceAll('_', ' ')}
                    </option>
                  ))}
                </select>
              </>
            )
          )}

          {initialDocument.sharedComponents.length > 0 && (
            <>
              <label className="sr-only" htmlFor="pm-cluster-select">
                Highlight Shared Cluster
              </label>
              <select
                id="pm-cluster-select"
                value={highlightedComponentId ?? ''}
                onChange={(e) =>
                  setHighlightedComponentId(e.target.value ? e.target.value : null)
                }
                className="hidden md:block h-7 max-w-[196px] rounded-lg border border-[#E5DFEF] bg-white px-2 text-[11px] font-medium text-[#1F1B2E] hover:border-[#CFC4EC]"
              >
                <option value="">Cluster: None</option>
                {initialDocument.sharedComponents.map((c) => {
                  const driftCount = c.instances.filter((i) => !i.matchesCanonical).length;
                  return (
                    <option key={c.clusterId} value={c.clusterId}>
                      Cluster: {c.label}
                      {driftCount > 0 ? ` (${driftCount} drift)` : ''}
                    </option>
                  );
                })}
              </select>
            </>
          )}
        </div>

        {/* Right: Zoom Controls + Run/Cancel/Retry + Dev Drawer + Inspector Toggle */}
        <div className="flex items-center gap-1.5 shrink-0">
          {viewMode === 'graph' && (
            <div
              role="group"
              aria-label="Canvas zoom controls"
              className="hidden lg:inline-flex items-center rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] p-0.5"
            >
              <button
                type="button"
                aria-label="Zoom out graph"
                onClick={() =>
                  setZoom((prev) =>
                    Math.max(0.25, Number(((prev ?? computedFitZoom) - 0.1).toFixed(2)))
                  )
                }
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#5E5A78] hover:bg-white hover:text-[#1F1B2E]"
              >
                <Minus className="h-3 w-3" aria-hidden="true" />
              </button>
              <span className="min-w-[38px] text-center font-mono text-[10.5px] font-medium text-[#5E5A78]">
                {effectiveZoomDisplay}%
              </span>
              <button
                type="button"
                aria-label="Zoom in graph"
                onClick={() =>
                  setZoom((prev) =>
                    Math.min(1.25, Number(((prev ?? computedFitZoom) + 0.1).toFixed(2)))
                  )
                }
                className="inline-flex h-6 w-6 items-center justify-center rounded text-[#5E5A78] hover:bg-white hover:text-[#1F1B2E]"
              >
                <Plus className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setZoom(null);
                  setFitNonce((n) => n + 1);
                }}
                className="inline-flex h-6 items-center gap-1 rounded px-1.5 text-[10.5px] font-medium text-[#5E5A78] hover:bg-white hover:text-[#1F1B2E]"
                title="Fit graph to canvas"
              >
                <Maximize2 className="h-3 w-3" aria-hidden="true" />
                Fit
              </button>
            </div>
          )}

          {isRunning ? (
            <button
              type="button"
              onClick={onCancel}
              disabled={busy || Boolean(job?.job.cancellationRequestedAt)}
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#F0B4A4] bg-[#FEF3F2] px-2.5 text-[11px] font-semibold text-[#B42318] hover:bg-[#FEE4E2] disabled:opacity-50"
            >
              <Square className="h-3 w-3" aria-hidden="true" />
              {job?.job.cancellationRequestedAt ? 'Cancelling…' : 'Cancel'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onStart}
              disabled={busy}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#7052B8] px-2.5 text-[11px] font-semibold text-white hover:bg-[#5F43A3] disabled:opacity-50"
              title="Run page audits for this project"
            >
              <Play className="h-3 w-3" aria-hidden="true" />
              {busy ? 'Submitting…' : needsRetry ? 'Retry Audit' : 'Run Audit'}
            </button>
          )}

          <button
            type="button"
            aria-expanded={devPanelOpen}
            onClick={() => setDevPanelOpen((prev) => !prev)}
            className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2 text-[11px] font-medium ${
              devPanelOpen
                ? 'border-[#7052B8] bg-[#F4F0FC] text-[#4E3494]'
                : 'border-[#E5DFEF] bg-white text-[#5E5A78] hover:border-[#CFC4EC] hover:text-[#1F1B2E]'
            }`}
            title="Toggle job and revision details"
          >
            <Terminal className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Dev</span>
          </button>

          <button
            type="button"
            aria-expanded={inspectorOpen}
            onClick={() => setInspectorOpen((prev) => !prev)}
            aria-label={inspectorOpen ? 'Hide inspector panel' : 'Show inspector panel'}
            className="inline-flex h-7 w-7 items-center justify-center rounded-lg border border-[#E5DFEF] bg-white text-[#5E5A78] hover:border-[#CFC4EC] hover:text-[#1F1B2E]"
            title={inspectorOpen ? 'Collapse inspector' : 'Expand inspector'}
          >
            {inspectorOpen ? (
              <PanelRightClose className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <PanelRightOpen className="h-3.5 w-3.5" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* 2px progress accent line along bottom edge of toolbar while active */}
        {isRunning && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-[#ECE7F4]"
          >
            {isQueued ? (
              <div className={`${styles.toolbarProgressBar} h-full w-1/3 bg-[#7052B8]`} />
            ) : (
              <div className="h-full bg-[#7052B8] transition-[width]" style={{ width: `${completedPercent}%` }} />
            )}
          </div>
        )}
      </header>

      {/* Centralized Polite Live Region */}
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>

      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[#F0B4A4] bg-[#FEF3F2] px-3.5 py-1.5 text-xs text-[#B42318]"
        >
          <span className="min-w-0 break-words">{error}</span>
          <div className="flex items-center gap-3 shrink-0">
            {conflictNotice?.code === 'conflict' && conflictNotice.activeJobId && (
              <button
                type="button"
                onClick={() =>
                  onSelectJob(conflictNotice.activeJobUrl ?? conflictNotice.activeJobId!)
                }
                className="font-semibold underline"
              >
                Open active job ({conflictNotice.activeJobId.slice(0, 14)})
              </button>
            )}
            <button type="button" onClick={onRefresh} className="font-semibold underline">
              Refresh project
            </button>
          </div>
        </div>
      )}

      {conflictNotice?.code === 'active_job_conflict' && (
        <div
          role="status"
          aria-label="Active job conflict attached notice"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-[#DDD6F3] bg-[#F5F3FC] px-3.5 py-1.5 text-xs text-[#4E3494]"
        >
          <span className="min-w-0 break-words">{conflictNotice.message}</span>
          {onDismissConflict && (
            <button
              type="button"
              onClick={onDismissConflict}
              className="shrink-0 font-semibold underline"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {(statusBanner || workerLabel) && (
        <div
          role="status"
          className={`flex flex-wrap items-center justify-between gap-2 border-b border-[#E5DFEF] px-3.5 py-1 text-[11px] ${
            statusBanner?.tone === 'red'
              ? 'bg-[#FEF3F2] text-[#B42318]'
              : statusBanner?.tone === 'amber'
                ? 'bg-[#FFFBEB] text-[#784700]'
                : statusBanner?.tone === 'green'
                  ? 'bg-[#FAF9FC] text-[#0E6B47]'
                  : statusBanner?.tone === 'violet'
                    ? 'bg-[#FAF9FC] text-[#4E3494]'
                    : 'bg-white text-[#5E5A78]'
          }`}
        >
          {statusBanner && job && (
            <span>
              {statusBanner.text} · <code className="font-mono">{job.job.jobId.slice(0, 14)}</code>
            </span>
          )}
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            {workerLabel && (
              <span
                aria-label="Audit worker status"
                className={worker?.status === 'ready' && !diagnostics?.stalled ? 'text-[#0E6B47]' : 'text-[#784700]'}
              >
                {workerLabel}
              </span>
            )}
            {job && auditSelection?.activeJobId && auditSelection.activeJobId !== job.job.jobId && (
              <button
                type="button"
                onClick={() => onSelectJob(auditSelection.activeJobId!)}
                className="font-medium text-[#4E3494] underline"
              >
                Active run · Open {auditSelection.activeJobId.slice(0, 14)}
              </button>
            )}
            {activeCount > 1 && (
              <button
                type="button"
                onClick={() => {
                  setDevPanelTab('states');
                  setDevPanelOpen(true);
                }}
                className="font-medium underline"
              >
                {activeCount} active runs in queue
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Full-Viewport Studio Shell */}
      <main
        id="project-map-main"
        tabIndex={-1}
        className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden"
      >
        <div className="flex-1 min-w-0 min-h-[460px] lg:min-h-0 flex flex-col overflow-hidden">
          <div className="flex-1 min-h-0 relative overflow-hidden">
            {viewMode === 'graph' ? (
              <ProjectMapCanvas
                graph={initialDocument.graph}
                findings={initialDocument.findings}
                sharedComponents={initialDocument.sharedComponents}
                selectedPageId={selectedPage.pageId}
                onSelectPage={handleSelectPage}
                scopeFilter={scopeFilter}
                highlightedComponentId={highlightedComponentId}
                zoom={zoom}
                onComputedZoomChange={setComputedFitZoom}
                fitNonce={fitNonce}
                job={job}
                onOpenDevTab={(tab) => {
                  setDevPanelTab(tab);
                  setDevPanelOpen(true);
                }}
                journeyOverlay={canvasJourneyOverlay}
                selectedJourneyStepNumber={journey.state.selectedStepNumber}
                onSelectJourneyStep={handleSelectJourneyStep}
              />
            ) : (
              <ProjectMapTreeView
                graph={initialDocument.graph}
                findings={initialDocument.findings}
                sharedComponents={initialDocument.sharedComponents}
                selectedPageId={selectedPage.pageId}
                onSelectPage={handleSelectPage}
                scopeFilter={scopeFilter}
                journeyOverlay={canvasJourneyOverlay}
                onSelectJourneyStep={handleSelectJourneyStep}
              />
            )}
          </div>

          <DevPanel
            open={devPanelOpen}
            onClose={() => setDevPanelOpen(false)}
            activeTab={devPanelTab}
            onTabChange={setDevPanelTab}
            auditSelection={auditSelection}
            job={job}
            worker={worker}
            diagnostics={diagnostics}
            jobs={initialDocument.jobs}
            onSelectJob={onSelectJob}
            pages={initialDocument.graph.pages}
            revision={initialDocument.revision}
          />
        </div>

        {/* Resizable Vertical Splitter + Docked Right Inspector */}
        {inspectorOpen && (
          <>
            <div
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize inspector panel"
              aria-valuemin={340}
              aria-valuemax={580}
              aria-valuenow={inspectorWidth}
              tabIndex={0}
              data-dragging={isResizingInspector ? 'true' : 'false'}
              onPointerDown={handleSplitterPointerDown}
              onKeyDown={handleSplitterKeyDown}
              className={`hidden lg:flex ${styles.splitterHandle}`}
              title="Drag or use Left/Right arrows to resize inspector"
            />

            <PageInspectorPanel
              projectId={initialDocument.projectId}
              selectedPage={selectedPage}
              onSelectPage={handleSelectPage}
              selectedFindingId={selectedFindingId}
              onSelectFindingId={setSelectedFindingId}
              activeTab={inspectorTab}
              onTabChange={setInspectorTab}
              pageStates={selectedPageStates}
              findings={initialDocument.findings}
              evidence={initialDocument.evidence}
              scopeFilter={scopeFilter}
              onScopeFilterChange={setScopeFilter}
              sharedComponents={initialDocument.sharedComponents}
              intentProfile={initialDocument.intentProfile}
              journeyManifest={initialDocument.journeyManifests[0]}
              journeyEvaluations={initialDocument.journeyEvaluations}
              journeyMode={journeyMode}
              onJourneyModeChange={setJourneyMode}
              journeySession={journey}
              journeyOverlay={journeyOverlay}
              graph={initialDocument.graph}
              pages={initialDocument.graph.pages}
              selectedJob={job}
              auditPage={job?.pages.find((page) => page.pageId === selectedPage.pageId)}
              onSelectJob={onSelectJob}
              widthPx={inspectorWidth}
            />
          </>
        )}
      </main>
    </div>
  );
}

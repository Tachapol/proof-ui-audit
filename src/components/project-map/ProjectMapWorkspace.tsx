'use client';

import { useMemo, useRef, useState, type ReactNode } from 'react';
import Link from 'next/link';
import type { ProjectWorkspaceDocument } from '@/lib/project';
import { isActiveJob, type JobResponse } from '@/lib/project-map/api';
import {
  type DevPanelTabId,
  type FindingScopeFilter,
  type InspectorTabId,
  type JourneyOverlayMode,
  type MapViewMode,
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
  job?: JobResponse;
  busy: boolean;
  error?: string;
  onRefresh: () => void;
  onStart: () => void;
  onCancel: () => void;
  onImport: () => void;
  projectPicker: ReactNode;
}

export function ProjectMapWorkspace({
  document: initialDocument, job, busy, error, onRefresh, onStart, onCancel, onImport, projectPicker,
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

  // Studio Zoom / Fit state (null = responsive Fit to container)
  const [zoom, setZoom] = useState<number | null>(null);
  const [computedFitZoom, setComputedFitZoom] = useState<number>(0.84);
  const [fitNonce, setFitNonce] = useState<number>(0);

  // Resizable & Collapsible Docked Inspector
  const [inspectorOpen, setInspectorOpen] = useState<boolean>(true);
  const [inspectorWidth, setInspectorWidth] = useState<number>(368);
  const inspectorWidthRef = useRef<number>(368);
  const [isResizingInspector, setIsResizingInspector] = useState<boolean>(false);

  // Collapsible Developer Panel (closed by default)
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

  // Resizable Inspector Pointer & Keyboard Handlers
  const clampInspectorWidth = (w: number) => {
    const maxW =
      typeof window !== 'undefined'
        ? Math.min(540, Math.max(360, Math.round(window.innerWidth * 0.44)))
        : 520;
    return Math.max(320, Math.min(maxW, w));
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

  const effectiveZoomDisplay = Math.round((zoom ?? computedFitZoom) * 100);
  const isRunning = isActiveJob(job?.job);
  const needsRetry = job?.job.status === 'failed' || job?.job.status === 'completed_partial' || job?.job.status === 'cancelled';

  return (
    <div className={`studio-workspace ${styles.workspaceRoot} [color-scheme:light]`}>
      <a href="#project-map-main" className={styles.skipLink}>
        Skip to Project Map workspace
      </a>

      {/* Slim Single-Row Desktop Inspection Toolbar (48px on desktop, wraps cleanly on narrow mobile) */}
      <header className="relative min-h-12 lg:h-12 shrink-0 border-b border-[#E5DFEF] bg-white px-3.5 py-1.5 lg:py-0 flex flex-wrap lg:flex-nowrap items-center justify-between gap-2 overflow-hidden">
        {/* Left: Back + Title + Unobtrusive Prototype Badge */}
        <div className="flex items-center gap-2.5 min-w-0">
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
          <button type="button" onClick={onImport}
            className="inline-flex h-7 shrink-0 items-center gap-1 rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] px-2 text-[11px] font-medium text-[#5E5A78]">
            <Plus className="h-3 w-3" aria-hidden="true" /> Import
          </button>
        </div>

        {/* Center: Graph/List Segmented Pill + Compact Journey & Cluster Selectors */}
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

          <label className="sr-only" htmlFor="pm-journey-select">
            Journey Overlay
          </label>
          <select
            id="pm-journey-select"
            value={journeyMode}
            onChange={(e) => setJourneyMode(e.target.value as JourneyOverlayMode)}
            className="h-7 max-w-[200px] rounded-lg border border-[#E5DFEF] bg-white px-2 text-[11px] font-medium text-[#1F1B2E] hover:border-[#CFC4EC]"
          >
            <option value="off">Journey: Off</option>
            {initialDocument.journeyEvaluations.map(({ executionEnvironment }) => (
              <option key={executionEnvironment} value={executionEnvironment}>Journey: {executionEnvironment.replaceAll('_', ' ')}</option>
            ))}
          </select>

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
              const shortLabel = c.label;
              return (
                <option key={c.clusterId} value={c.clusterId}>
                  Cluster: {shortLabel}
                  {driftCount > 0 ? ` (${driftCount} drift)` : ''}
                </option>
              );
            })}
          </select>
        </div>

        {/* Right: Zoom Controls + Run Audit + Dev Drawer + Inspector Toggle */}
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
                    Math.max(0.6, Number(((prev ?? computedFitZoom) - 0.1).toFixed(2)))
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
              className="inline-flex h-7 items-center gap-1 rounded-lg border border-[#F0B4A4] bg-[#FEF3F2] px-2.5 text-[11px] font-semibold text-[#B42318] hover:bg-[#FEE4E2]"
            >
              <Square className="h-3 w-3" aria-hidden="true" />
              {job?.job.cancellationRequestedAt ? 'Cancelling…' : 'Cancel'}
            </button>
          ) : (
            <button
              type="button"
              onClick={onStart}
              disabled={busy}
              className="inline-flex h-7 items-center gap-1 rounded-lg bg-[#7052B8] px-2.5 text-[11px] font-semibold text-white hover:bg-[#5F43A3]"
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

        {/* 2px progress accent line along bottom edge of toolbar while audit runs */}
        {isRunning && (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 bottom-0 h-[2px] overflow-hidden bg-[#ECE7F4]"
          >
            <div className={`h-full bg-[#7052B8]`} style={{ width: `${job?.progress.percent ?? 0}%` }} />
          </div>
        )}
      </header>

      {/* Centralized Polite Live Region */}
      <div role="status" aria-live="polite" className="sr-only">
        {announcement}
      </div>

      {error && (
        <div role="alert" className="flex flex-wrap gap-2 border-b border-[#F0B4A4] bg-[#FEF3F2] px-3 py-2 text-xs text-[#B42318]">
          <span className="min-w-0 break-words">{error}</span>
          <button type="button" onClick={onRefresh} className="font-semibold underline">Refresh project</button>
        </div>
      )}
      {job && (
        <div role="status" className="border-b border-[#E5DFEF] bg-white px-3.5 py-1 text-[11px] text-[#5E5A78]">
          Audit {job.job.status.replaceAll('_', ' ')} · {job.progress.finishedPages}/{job.progress.totalPages} pages finished · {job.progress.percent}%
          {job.job.coverage.failedTasks > 0 && ` · ${job.job.coverage.failedTasks} failed`}
        </div>
      )}

      {/* Main Full-Viewport Studio Shell */}
      <main
        id="project-map-main"
        tabIndex={-1}
        className="flex-1 min-h-0 flex flex-col lg:flex-row overflow-hidden"
      >
        {/* Left Dominant Workspace Column (Canvas/List + Collapsible Dev Drawer) */}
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
                onOpenDevTab={(tab) => {
                  setDevPanelTab(tab);
                  setDevPanelOpen(true);
                }}
              />
            ) : (
              <ProjectMapTreeView
                graph={initialDocument.graph}
                findings={initialDocument.findings}
                sharedComponents={initialDocument.sharedComponents}
                selectedPageId={selectedPage.pageId}
                onSelectPage={handleSelectPage}
                scopeFilter={scopeFilter}
              />
            )}
          </div>

          <DevPanel
            open={devPanelOpen}
            onClose={() => setDevPanelOpen(false)}
            activeTab={devPanelTab}
            onTabChange={setDevPanelTab}
            job={job}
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
              aria-valuemin={320}
              aria-valuemax={540}
              aria-valuenow={inspectorWidth}
              tabIndex={0}
              data-dragging={isResizingInspector ? 'true' : 'false'}
              onPointerDown={handleSplitterPointerDown}
              onKeyDown={handleSplitterKeyDown}
              className={`hidden lg:flex ${styles.splitterHandle}`}
              title="Drag or use Left/Right arrows to resize inspector"
            />

            <PageInspectorPanel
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
              pages={initialDocument.graph.pages}
              auditPage={job?.pages.find((page) => page.pageId === selectedPage.pageId)}
              widthPx={inspectorWidth}
            />
          </>
        )}
      </main>
    </div>
  );
}

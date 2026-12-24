'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CrossPageFinding,
  ProjectGraph,
  SharedComponentCluster,
} from '@/lib/project';
import type { JobResponse } from '@/lib/project-map/api';
import { buildProjectGraphIndex } from '@/lib/project-map/graph-index';
import type {
  JourneyOverlayModel,
  JourneyOverlayStep,
} from '@/lib/project-map/journey-state';
import type { FindingScopeFilter } from '@/lib/project-map/view-types';
import { FileText, Info, RefreshCw } from 'lucide-react';
import { CoverageBar } from './StatusBadges';
import styles from './project-map.module.css';

interface ProjectMapCanvasProps {
  graph: ProjectGraph;
  findings: CrossPageFinding[];
  sharedComponents: SharedComponentCluster[];
  selectedPageId: string;
  onSelectPage: (pageId: string) => void;
  scopeFilter: FindingScopeFilter;
  highlightedComponentId: string | null;
  zoom: number | null;
  onComputedZoomChange: (z: number) => void;
  fitNonce: number;
  job?: JobResponse;
  onOpenDevTab: (tab: 'states' | 'dag' | 'telemetry') => void;
  journeyOverlay?: JourneyOverlayModel | null;
  selectedJourneyStepNumber?: number | null;
  onSelectJourneyStep?: (stepNumber: number, pageId?: string) => void;
}

interface ComputedSvgEdge {
  edgeId: string;
  d: string;
  labelX: number;
  labelY: number;
  label: string;
  isDeadEnd: boolean;
  isEditBack: boolean;
  duplicateCount: number;
}

const firstRow: [number, number][] = [
  [16, 78],
  [288, 16],
  [288, 266],
  [560, 142],
  [832, 142],
];

function buildLayout(graph: ProjectGraph) {
  const index = buildProjectGraphIndex(graph);
  const ordered = [
    graph.entryPageId,
    ...graph.pages.map((page) => page.pageId).filter((id) => id !== graph.entryPageId),
  ];

  const cols = ordered.length <= 5 ? 4 : Math.min(6, Math.ceil(Math.sqrt(ordered.length * 1.4)));
  const positions = new Map(
    ordered.map((id, idx) => {
      if (ordered.length <= 5) {
        const [x, y] = firstRow[idx] ?? [16 + idx * 260, 142];
        return [id, { x, y, width: 204, height: 222 }];
      }
      const col = idx % cols;
      const row = Math.floor(idx / cols);
      return [id, { x: 24 + col * 268, y: 24 + row * 268, width: 204, height: 222 }];
    })
  );

  const width =
    positions.size === 0
      ? 1052
      : Math.max(1052, ...Array.from(positions.values(), (pos) => pos.x + pos.width + 24));
  const height =
    positions.size === 0
      ? 500
      : Math.max(500, ...Array.from(positions.values(), (pos) => pos.y + pos.height + 42));

  const edges: ComputedSvgEdge[] = [];
  for (const group of index.internalEdges) {
    const from = positions.get(group.fromNodeId);
    const to = positions.get(group.toNodeId);
    if (!from || !to) continue;

    const reverse = from.x > to.x;
    const isVertical = from.x === to.x;
    const sx = isVertical ? from.x + 102 : from.x + (reverse ? 0 : 204);
    const ex = isVertical ? to.x + 102 : to.x + (reverse ? 204 : 0);
    const sy = isVertical
      ? from.y + (from.y < to.y ? 222 : 0)
      : from.y + (reverse ? 145 : 105);
    const ey = isVertical
      ? to.y + (from.y < to.y ? 0 : 222)
      : to.y + (reverse ? 145 : 105);
    const bend = reverse ? -30 : 30;
    const baseLabel =
      group.primaryLabel.length > 10
        ? `${group.primaryLabel.slice(0, 9)}…`
        : group.primaryLabel;
    const label = group.count > 1 ? `${baseLabel} ×${group.count}` : baseLabel;

    edges.push({
      edgeId: group.key,
      d: isVertical
        ? `M ${sx} ${sy} L ${ex} ${ey}`
        : `M ${sx} ${sy} C ${sx + bend} ${sy}, ${ex - bend} ${ey}, ${ex} ${ey}`,
      labelX: (sx + ex) / 2 + (isVertical ? 44 : 0),
      labelY: (sy + ey) / 2 - (reverse ? -15 : 13),
      label,
      isDeadEnd: group.hasDeadEnd,
      isEditBack: reverse,
      duplicateCount: group.count,
    });
  }

  return { positions, width, height, edges, index };
}

export function ProjectMapCanvas({
  graph,
  findings,
  sharedComponents,
  selectedPageId,
  onSelectPage,
  scopeFilter,
  highlightedComponentId,
  zoom: controlledZoom,
  onComputedZoomChange,
  fitNonce,
  job,
  onOpenDevTab,
  journeyOverlay,
  selectedJourneyStepNumber,
  onSelectJourneyStep,
}: ProjectMapCanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState<number>(0.82);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStateRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const { positions, width, height, edges, index } = useMemo(() => buildLayout(graph), [graph]);
  const activeJourney = journeyOverlay?.status === 'ready' ? journeyOverlay : null;

  const journeyTouchedPageIds = useMemo(() => {
    const ids = new Set<string>();
    if (!activeJourney) return ids;
    if (activeJourney.startPageId) ids.add(activeJourney.startPageId);
    if (activeJourney.goalPageId) ids.add(activeJourney.goalPageId);
    for (const step of activeJourney.steps) {
      ids.add(step.sourcePageId);
      if (step.destinationPageId) ids.add(step.destinationPageId);
    }
    return ids;
  }, [activeJourney]);

  const journeyRouteGeometry = useMemo(() => {
    if (!activeJourney) return [];
    const items: {
      step: JourneyOverlayStep;
      d: string;
      midX: number;
      midY: number;
      stroke: string;
      markerEnd: string;
      dashArray?: string;
    }[] = [];

    for (const step of activeJourney.routeEdges) {
      if (!step.destinationPageId) continue;
      const from = positions.get(step.sourcePageId);
      const to = positions.get(step.destinationPageId);
      if (!from || !to) continue;

      const reverse = from.x > to.x;
      const isVertical = from.x === to.x;
      const sx = isVertical ? from.x + 146 : from.x + (reverse ? 0 : from.width);
      const ex = isVertical ? to.x + 146 : to.x + (reverse ? to.width : 0);
      const sy = isVertical
        ? from.y + (from.y < to.y ? from.height : 0)
        : from.y + (reverse ? 62 : 70);
      const ey = isVertical
        ? to.y + (from.y < to.y ? 0 : to.height)
        : to.y + (reverse ? 62 : 70);
      const bend = reverse ? -44 : 44;

      const d = isVertical
        ? `M ${sx} ${sy} L ${ex} ${ey}`
        : `M ${sx} ${sy} C ${sx + bend} ${sy}, ${ex - bend} ${ey}, ${ex} ${ey}`;
      const midX = (sx + ex) / 2;
      const midY = (sy + ey) / 2 - (isVertical ? 0 : 18);

      const stroke =
        step.status === 'failed'
          ? '#B42318'
          : step.status === 'not_evaluated'
            ? '#6E6888'
            : '#0E6B47';
      const markerEnd =
        step.status === 'failed'
          ? 'url(#pm-arrow-journey-fail)'
          : step.status === 'not_evaluated'
            ? 'url(#pm-arrow-journey-ne)'
            : 'url(#pm-arrow-journey-pass)';
      const dashArray =
        step.status === 'failed'
          ? '6 4'
          : step.status === 'not_evaluated'
            ? '2 4'
            : undefined;

      items.push({ step, d, midX, midY, stroke, markerEnd, dashArray });
    }
    return items;
  }, [activeJourney, positions]);

  const journeyLoopGeometry = useMemo(() => {
    if (!activeJourney) return [];
    const items: {
      step: JourneyOverlayStep;
      d: string;
      pillX: number;
      pillY: number;
      stroke: string;
      markerEnd: string;
    }[] = [];

    for (const [pageId, sameSteps] of activeJourney.samePageStepsByPageId.entries()) {
      const pos = positions.get(pageId);
      if (!pos) continue;
      const hasNodeAbove = Array.from(positions.entries()).some(
        ([otherId, other]) =>
          otherId !== pageId &&
          other.x < pos.x + pos.width &&
          other.x + other.width > pos.x &&
          other.y + other.height <= pos.y &&
          pos.y - (other.y + other.height) < 90,
      );
      sameSteps.forEach((step, idx) => {
        const placeAbove = pos.y >= 56 && !hasNodeAbove;
        const offset = idx * 14;
        const startX = pos.x + 56 + offset;
        const endX = pos.x + 148 + offset;
        const baseY = placeAbove ? pos.y : pos.y + pos.height;
        const apexY = placeAbove ? pos.y - 42 - offset : pos.y + pos.height + 42 + offset;
        const d = `M ${startX} ${baseY} C ${startX - 4} ${apexY}, ${endX + 4} ${apexY}, ${endX} ${baseY}`;
        const pillX = (startX + endX) / 2;
        const pillY = placeAbove ? apexY - 2 : apexY + 2;
        const stroke =
          step.status === 'failed'
            ? '#B42318'
            : step.status === 'not_evaluated'
              ? '#6E6888'
              : '#0F766E';
        const markerEnd =
          step.status === 'failed'
            ? 'url(#pm-arrow-journey-fail)'
            : step.status === 'not_evaluated'
              ? 'url(#pm-arrow-journey-ne)'
              : 'url(#pm-arrow-journey-state)';
        items.push({ step, d, pillX, pillY, stroke, markerEnd });
      });
    }
    return items;
  }, [activeJourney, positions]);

  const auditPageMap = useMemo(
    () => new Map(job?.pages.map((p) => [p.pageId, p]) ?? []),
    [job]
  );

  const findingCountByPage = useMemo(() => {
    const counts = new Map<string, number>();
    for (const f of findings) {
      if (scopeFilter !== 'all' && f.findingScope !== scopeFilter) continue;
      for (const pid of f.affectedPageIds) {
        counts.set(pid, (counts.get(pid) ?? 0) + 1);
      }
    }
    return counts;
  }, [findings, scopeFilter]);

  const computeFit = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const availW = Math.max(280, el.clientWidth - 48);
    const availH = Math.max(280, el.clientHeight - 72);
    const scaleX = availW / width;
    const scaleY = availH / height;
    const next = Number(Math.max(0.25, Math.min(1.05, Math.min(scaleX, scaleY))).toFixed(2));
    setFitScale(next);
    if (controlledZoom === null) {
      onComputedZoomChange(next);
    }
  }, [controlledZoom, onComputedZoomChange, width, height]);

  useEffect(() => {
    const el = viewportRef.current;
    if (!el) return;
    computeFit();
    const observer = new ResizeObserver(() => computeFit());
    observer.observe(el);
    return () => observer.disconnect();
  }, [computeFit]);

  useEffect(() => {
    setPan({ x: 0, y: 0 });
    computeFit();
  }, [fitNonce, computeFit]);

  // Compute extra vertical headroom when same-page loops sit above/below cards.
  const effectiveZoom = controlledZoom ?? fitScale;
  const maxLoopBottom = journeyLoopGeometry.reduce((max, item) => Math.max(max, item.pillY + 24), height);
  const canvasHeight = activeJourney && journeyLoopGeometry.length > 0 ? Math.max(height, maxLoopBottom) : height;
  const canvasWidth = width;

  const handleBackgroundPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const target = e.target as HTMLElement;
    if (e.pointerType === 'touch' || target.closest('button, a, input, select')) return;
    setIsPanning(true);
    panStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
  };

  useEffect(() => {
    if (!isPanning) return;
    const onMove = (e: PointerEvent) => {
      if (!panStateRef.current) return;
      setPan({
        x: panStateRef.current.origX + (e.clientX - panStateRef.current.startX),
        y: panStateRef.current.origY + (e.clientY - panStateRef.current.startY),
      });
    };
    const onUp = () => {
      setIsPanning(false);
      panStateRef.current = null;
    };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
    return () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
    };
  }, [isPanning]);

  const clusterMembers = useMemo(() => {
    const members = new Set<string>();
    const drifted = new Set<string>();
    if (!highlightedComponentId) return { members, drifted };
    const cluster = sharedComponents.find((c) => c.clusterId === highlightedComponentId);
    for (const inst of cluster?.instances ?? []) {
      members.add(inst.pageId);
      if (!inst.matchesCanonical) drifted.add(inst.pageId);
    }
    return { members, drifted };
  }, [highlightedComponentId, sharedComponents]);

  return (
    <div className="relative h-full w-full overflow-hidden">
      {/* Dense-graph route quick-jump selector (for >5 pages) */}
      {graph.pages.length > 5 && (
        <div className="absolute top-3 left-3 z-10 flex items-center gap-1.5 rounded-lg border border-[#E5DFEF] bg-white/95 px-2 py-1 text-[11px] shadow-2xs backdrop-blur-xs">
          <label htmlFor="pm-page-jump" className="text-[#5E5A78] font-medium">
            Jump:
          </label>
          <select
            id="pm-page-jump"
            value={selectedPageId}
            onChange={(e) => onSelectPage(e.target.value)}
            className="max-w-[180px] truncate bg-transparent font-medium text-[#1F1B2E]"
          >
            {graph.pages.map((p) => (
              <option key={p.pageId} value={p.pageId}>
                {p.title} ({p.routePath})
              </option>
            ))}
          </select>
        </div>
      )}

      <div
        ref={viewportRef}
        role="region"
        aria-label="Scrollable navigation graph"
        tabIndex={0}
        onPointerDown={handleBackgroundPointerDown}
        className={`${styles.dotGridCanvas} ${styles.scrollRegion} h-full w-full overflow-auto ${
          isPanning ? 'cursor-grabbing' : 'cursor-grab'
        }`}
      >
        <div className="flex min-h-full w-max min-w-full items-center justify-center p-4 sm:p-6">
          <div
            style={{
              width: `${canvasWidth * effectiveZoom}px`,
              height: `${canvasHeight * effectiveZoom}px`,
              transform: `translate(${pan.x}px, ${pan.y}px)`,
            }}
            className="relative shrink-0 overflow-clip"
          >
            <div
              style={{
                width: `${canvasWidth}px`,
                height: `${canvasHeight}px`,
                transform: `scale(${effectiveZoom})`,
                transformOrigin: 'top left',
              }}
              className="relative"
            >
              {/* Directed Aggregated Navigation Edges */}
              <svg
                aria-hidden="true"
                width={canvasWidth}
                height={canvasHeight}
                viewBox={`0 0 ${canvasWidth} ${canvasHeight}`}
                className="pointer-events-none absolute inset-0"
              >
                <defs>
                  <marker
                    id="pm-arrow-default"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="5.5"
                    markerHeight="5.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#8C7FB0" />
                  </marker>
                  <marker
                    id="pm-arrow-dead"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="5.5"
                    markerHeight="5.5"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.5 L 9 5 L 0 8.5 z" fill="#B42318" />
                  </marker>
                  <marker
                    id="pm-arrow-journey-pass"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.2 L 9.2 5 L 0 8.8 z" fill="#0E6B47" />
                  </marker>
                  <marker
                    id="pm-arrow-journey-state"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.2 L 9.2 5 L 0 8.8 z" fill="#0F766E" />
                  </marker>
                  <marker
                    id="pm-arrow-journey-fail"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.2 L 9.2 5 L 0 8.8 z" fill="#B42318" />
                  </marker>
                  <marker
                    id="pm-arrow-journey-ne"
                    viewBox="0 0 10 10"
                    refX="8"
                    refY="5"
                    markerWidth="6"
                    markerHeight="6"
                    orient="auto-start-reverse"
                  >
                    <path d="M 0 1.2 L 9.2 5 L 0 8.8 z" fill="#6E6888" />
                  </marker>
                </defs>

                {edges.map((edge) => {
                  const stroke = edge.isDeadEnd
                    ? '#B42318'
                    : edge.isEditBack
                      ? '#ABA2C4'
                      : '#8C7FB0';
                  const markerEnd = edge.isDeadEnd
                    ? 'url(#pm-arrow-dead)'
                    : 'url(#pm-arrow-default)';
                  return (
                    <g key={edge.edgeId} opacity={activeJourney ? 0.32 : 1}>
                      <path
                        d={edge.d}
                        fill="none"
                        stroke={stroke}
                        strokeWidth={edge.duplicateCount > 1 ? 2 : 1.5}
                        strokeDasharray={
                          edge.isDeadEnd ? '3 3' : edge.isEditBack ? '4 3' : undefined
                        }
                        markerEnd={markerEnd}
                      />
                      <g transform={`translate(${edge.labelX}, ${edge.labelY})`}>
                        <rect
                          x={-40}
                          y={-9.5}
                          width={80}
                          height={19}
                          rx={5}
                          fill="#FFFFFF"
                          stroke={edge.isDeadEnd ? stroke : '#E0D9EE'}
                          strokeWidth={1}
                        />
                        <text
                          x={0}
                          y={3.2}
                          textAnchor="middle"
                          fontSize={10}
                          fontWeight={500}
                          fill={edge.isDeadEnd ? stroke : '#5E5A78'}
                        >
                          {edge.label}
                        </text>
                      </g>
                    </g>
                  );
                })}

                {/* Executed Journey Route Transitions */}
                {journeyRouteGeometry.map(({ step, d, stroke, markerEnd, dashArray }) => (
                  <path
                    key={`jroute-${step.stepNumber}`}
                    data-testid="journey-route-edge"
                    data-step-status={step.status}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={selectedJourneyStepNumber === step.stepNumber ? 4 : 3}
                    strokeDasharray={dashArray}
                    markerEnd={markerEnd}
                  />
                ))}

                {/* Same-Page State Transition Loops */}
                {journeyLoopGeometry.map(({ step, d, stroke, markerEnd }) => (
                  <path
                    key={`jloop-${step.stepNumber}`}
                    data-testid="journey-state-loop"
                    data-step-status={step.status}
                    d={d}
                    fill="none"
                    stroke={stroke}
                    strokeWidth={selectedJourneyStepNumber === step.stepNumber ? 3.5 : 2.5}
                    className={styles.journeyStepLoop}
                    markerEnd={markerEnd}
                  />
                ))}
              </svg>

              {/* Clickable Journey Route Transition Pills */}
              {journeyRouteGeometry.map(({ step, midX, midY }) => {
                const isSelectedStep = selectedJourneyStepNumber === step.stepNumber;
                const badgeNum = step.intentionalActionNumber ?? step.stepNumber;
                return (
                  <button
                    key={`jpill-route-${step.stepNumber}`}
                    type="button"
                    data-testid="journey-route-pill"
                    aria-pressed={isSelectedStep}
                    aria-label={`Step ${step.stepNumber} route transition: ${step.actionLabel} (${step.status})`}
                    onClick={() => onSelectJourneyStep?.(step.stepNumber, step.sourcePageId)}
                    style={{
                      left: `${midX}px`,
                      top: `${midY}px`,
                      transform: 'translate(-50%, -50%)',
                    }}
                    className={`${styles.journeyPillButton} pointer-events-auto absolute z-20 inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold shadow-xs ${
                      step.status === 'failed'
                        ? isSelectedStep
                          ? 'border-[#B42318] bg-[#B42318] text-white'
                          : 'border-[#F0B4A4] bg-[#FEF3F2] text-[#B42318]'
                        : step.status === 'not_evaluated'
                          ? isSelectedStep
                            ? 'border-[#6E6888] bg-[#6E6888] text-white'
                            : 'border-[#D4CAE8] bg-[#F5F3F9] text-[#5E5A78]'
                          : isSelectedStep
                            ? 'border-[#0E6B47] bg-[#0E6B47] text-white'
                            : 'border-[#B7E1CD] bg-[#ECFDF3] text-[#0E6B47]'
                    }`}
                  >
                    <span className="font-mono">#{badgeNum}</span>
                    <span>{step.actionLabel}</span>
                  </button>
                );
              })}

              {/* Clickable Same-Page State Transition Pills */}
              {journeyLoopGeometry.map(({ step, pillX, pillY }) => {
                const isSelectedStep = selectedJourneyStepNumber === step.stepNumber;
                const badgeNum = step.intentionalActionNumber ?? step.stepNumber;
                return (
                  <button
                    key={`jpill-loop-${step.stepNumber}`}
                    type="button"
                    data-testid="journey-state-pill"
                    aria-pressed={isSelectedStep}
                    aria-label={`Step ${step.stepNumber} same-page state transition: ${step.actionLabel} (${step.status})`}
                    onClick={() => onSelectJourneyStep?.(step.stepNumber, step.sourcePageId)}
                    style={{
                      left: `${pillX}px`,
                      top: `${pillY}px`,
                      transform: 'translate(-50%, -50%)',
                    }}
                    className={`${styles.journeyPillButton} pointer-events-auto absolute z-20 inline-flex items-center gap-1 whitespace-nowrap rounded-full border px-2 py-0.5 text-[10px] font-semibold shadow-xs ${
                      step.status === 'failed'
                        ? isSelectedStep
                          ? 'border-[#B42318] bg-[#B42318] text-white'
                          : 'border-[#F0B4A4] bg-[#FEF3F2] text-[#B42318]'
                        : step.status === 'not_evaluated'
                          ? isSelectedStep
                            ? 'border-[#6E6888] bg-[#6E6888] text-white'
                            : 'border-[#D4CAE8] bg-[#F5F3F9] text-[#5E5A78]'
                          : isSelectedStep
                            ? 'border-[#0F766E] bg-[#0F766E] text-white'
                            : 'border-[#99F6E4] bg-[#F0FDFA] text-[#0F766E]'
                    }`}
                  >
                    <RefreshCw className="h-2.5 w-2.5" aria-hidden="true" />
                    <span className="font-mono">#{badgeNum}</span>
                    <span>State · {step.actionLabel}</span>
                  </button>
                );
              })}

              {graph.pages.map((page) => {
                const pos = positions.get(page.pageId);
                if (!pos) return null;

                const isSelected = selectedPageId === page.pageId;
                const matchCount = findingCountByPage.get(page.pageId) ?? 0;
                const isJourneyTouched = journeyTouchedPageIds.has(page.pageId);
                const dimmed =
                  (scopeFilter !== 'all' && matchCount === 0) ||
                  (activeJourney !== null && !isJourneyTouched);
                const isJourneyStart = activeJourney?.startPageId === page.pageId;
                const isJourneyGoal = activeJourney?.goalPageId === page.pageId;
                const journeyGoalPassed =
                  activeJourney?.viewportRun.goalVerification.passed === true;
                const clusterActive = clusterMembers.members.has(page.pageId);
                const clusterDrifted = clusterMembers.drifted.has(page.pageId);
                const linkSummary = index.outgoingByPage.get(page.pageId);
                const missingCount = linkSummary?.missingTargets.length ?? 0;
                const externalCount = linkSummary?.externalTargets.length ?? 0;
                const selfCount = linkSummary?.selfLinks.length ?? 0;

                const auditPage = auditPageMap.get(page.pageId);
                const pageIsArchived = Boolean(
                  job &&
                    auditPage?.status === 'completed' &&
                    page.latestAuditCheckpoint &&
                    page.latestAuditCheckpoint.jobId !== job.job.jobId
                );
                const effectiveCoverage =
                  auditPage?.status === 'completed' && auditPage.coverage
                    ? auditPage.coverage
                    : page.coverage;
                const hasPriorCoverage =
                  Boolean(page.latestAuditCheckpoint) ||
                  page.coverage.applicable > 0 ||
                  page.coverage.passed > 0 ||
                  page.coverage.failed > 0;
                const nodeStatusTag =
                  auditPage?.status === 'running'
                    ? { label: 'Auditing…', tone: 'violet' as const }
                    : auditPage?.status === 'failed'
                      ? { label: 'Failed', tone: 'red' as const }
                      : pageIsArchived
                        ? { label: 'Archived', tone: 'muted' as const }
                        : job && auditPage?.status !== 'completed' && hasPriorCoverage
                          ? { label: 'Prev run', tone: 'muted' as const }
                          : clusterDrifted
                            ? { label: 'Drift', tone: 'amber' as const }
                            : null;

                const actionableCue =
                  missingCount > 0
                    ? `${missingCount} dead ${missingCount === 1 ? 'link' : 'links'}`
                    : externalCount > 0 || selfCount > 0
                      ? `${linkSummary?.totalOutgoingCount ?? 0} links`
                      : `${linkSummary?.internalTargets.length ?? 0} routes`;

                return (
                  <button
                    key={page.pageId}
                    type="button"
                    aria-label={`${page.title} · ${page.routePath}`}
                    aria-pressed={isSelected}
                    onClick={() => onSelectPage(page.pageId)}
                    style={{
                      left: `${pos.x}px`,
                      top: `${pos.y}px`,
                      width: `${pos.width}px`,
                      height: `${pos.height}px`,
                    }}
                    className={`${styles.nodeCard} absolute flex flex-col overflow-hidden rounded-xl border bg-white text-left ${
                      isSelected
                        ? 'border-2 border-[#7052B8] shadow-xs'
                        : activeJourney && isJourneyTouched
                          ? 'border-2 border-[#0E6B47] shadow-xs'
                          : clusterDrifted
                            ? 'border-2 border-[#D97706] shadow-xs'
                            : clusterActive
                              ? 'border-[#8C70CE] shadow-xs'
                              : 'border-[#DFD8EC] shadow-xs'
                    } ${dimmed ? 'opacity-60' : 'opacity-100'}`}
                  >
                    {/* Clean Screenshot or Route Thumbnail */}
                    <div className="relative h-[126px] w-full shrink-0 overflow-hidden border-b border-[#EFEBF7] bg-[#FAF8F5]">
                      {page.thumbnailRef ? (
                        <img
                          src={page.thumbnailRef}
                          alt=""
                          className="h-full w-full object-cover object-top"
                        />
                      ) : (
                        <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-[#7C7694]">
                          <FileText className="h-6 w-6 text-[#8C7FB0]" aria-hidden="true" />
                          <span className="max-w-full truncate font-mono text-[11px]">
                            {page.routePath}
                          </span>
                        </div>
                      )}
                      {activeJourney && (isJourneyStart || isJourneyGoal) && (
                        <div className="absolute left-2 top-2 flex flex-wrap gap-1">
                          {isJourneyStart && (
                            <span className="rounded bg-[#1F1B2E]/90 px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-xs">
                              Start
                            </span>
                          )}
                          {isJourneyGoal && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-semibold text-white shadow-xs ${
                                journeyGoalPassed ? 'bg-[#0E6B47]' : 'bg-[#B42318]'
                              }`}
                            >
                              {journeyGoalPassed ? 'Goal ✓' : 'Goal ✕'}
                            </span>
                          )}
                        </div>
                      )}
                      {nodeStatusTag && (
                        <span
                          className={`absolute right-2 top-2 rounded px-1.5 py-0.5 text-[10px] font-semibold shadow-xs ${
                            nodeStatusTag.tone === 'violet'
                              ? 'bg-[#7052B8] text-white'
                              : nodeStatusTag.tone === 'red'
                                ? 'bg-[#B42318] text-white'
                                : nodeStatusTag.tone === 'amber'
                                  ? 'bg-[#B54708] text-white'
                                  : 'border border-[#E5DFEF] bg-white/95 text-[#5E5A78]'
                          }`}
                        >
                          {nodeStatusTag.label}
                        </span>
                      )}
                    </div>

                    {/* Restrained Actionable Footer */}
                    <div className="flex flex-1 flex-col justify-between px-3 py-2">
                      <div className="min-w-0 leading-tight">
                        <div className="truncate text-[12px] font-semibold text-[#1F1B2E]">
                          {page.title}
                        </div>
                        <div className="truncate font-mono text-[10px] text-[#7C7694]">
                          {page.canonicalFilename ?? page.routePath}
                        </div>
                      </div>

                      <CoverageBar coverage={effectiveCoverage} showCounts={false} />

                      <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                        <span className="text-[#5E5A78]">
                          <strong className="font-semibold text-[#B42318]">
                            {effectiveCoverage.failed}
                          </strong>{' '}
                          fail ·{' '}
                          <strong className="font-semibold text-[#B54708]">
                            {effectiveCoverage.needsReview}
                          </strong>{' '}
                          rev
                        </span>
                        <span
                          className={`truncate font-medium ${
                            missingCount > 0 ? 'text-[#B42318]' : 'text-[#5E5A78]'
                          }`}
                        >
                          {actionableCue}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Floating Bottom-Left Legend */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute bottom-3 left-3 z-10 inline-flex flex-wrap items-center gap-3 rounded-lg border border-[#E5DFEF] bg-white/90 px-2.5 py-1 text-[11px] text-[#5E5A78] shadow-2xs backdrop-blur-xs"
      >
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-3.5 bg-[#8C7FB0]" />
          Nav
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-0.5 w-3.5 border-t-2 border-dotted border-[#B42318]" />
          Dead end
        </span>
        {activeJourney && (
          <>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-[3px] w-3.5 bg-[#0E6B47]" />
              Route step
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3.5 border-t-2 border-dashed border-[#0F766E]" />
              Same-page state
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3.5 border-t-2 border-dashed border-[#B42318]" />
              Failed step
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-3.5 border-t-2 border-dotted border-[#6E6888]" />
              Unverified
            </span>
          </>
        )}
      </div>

      {/* Floating Bottom-Right Details Trigger */}
      <button
        type="button"
        onClick={() => onOpenDevTab('states')}
        className="hidden sm:inline-flex absolute bottom-3 right-3 z-10 items-center gap-1.5 rounded-lg border border-[#E5DFEF] bg-white/90 px-2.5 py-1 text-[11px] text-[#5E5A78] shadow-2xs backdrop-blur-xs hover:border-[#CFC4EC] hover:text-[#1F1B2E]"
        title="Inspect audit job status and revision details"
      >
        <Info className="h-3 w-3 text-[#7052B8]" aria-hidden="true" />
        <span>Static HTML · Job details</span>
      </button>
    </div>
  );
}

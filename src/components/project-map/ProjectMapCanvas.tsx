'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type {
  CrossPageFinding,
  ProjectGraph,
  SharedComponentCluster,
} from '@/lib/project';
import {
  type FindingScopeFilter,
} from '@/lib/project-map/view-types';
import { FileText, Info } from 'lucide-react';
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
  onOpenDevTab: (tab: 'states' | 'dag' | 'telemetry') => void;
}

interface ComputedSvgEdge {
  edgeId: string;
  d: string;
  labelX: number;
  labelY: number;
  label: string;
  isDeadEnd: boolean;
  isEditBack: boolean;
}

const firstRow = [[16, 78], [288, 16], [288, 266], [560, 142], [832, 142]];

function buildLayout(graph: ProjectGraph) {
  const ordered = [graph.entryPageId, ...graph.pages.map((page) => page.pageId).filter((id) => id !== graph.entryPageId)];
  const positions = new Map(ordered.map((id, index) => {
    const [x, y] = firstRow[index] ?? [16 + ((index - 5) % 4) * 272, 540 + Math.floor((index - 5) / 4) * 280];
    return [id, { x, y, width: 204, height: 222 }];
  }));
  const width = ordered.length <= 5 ? Math.max(...Array.from(positions.values(), (pos) => pos.x + pos.width)) + 16 : 1052;
  const height = Math.max(500, ...Array.from(positions.values(), (pos) => pos.y + pos.height + 42));
  const seen = new Set<string>();
  const edges: ComputedSvgEdge[] = [];
  for (const edge of graph.edges) {
    const from = positions.get(edge.fromNodeId);
    const to = positions.get(edge.toNodeId);
    const key = `${edge.fromNodeId}:${edge.toNodeId}`;
    if (!from || !to || from === to || seen.has(key)) continue;
    seen.add(key);
    const reverse = from.x > to.x;
    const isVertical = from.x === to.x;
    const sx = isVertical ? from.x + 102 : from.x + (reverse ? 0 : 204);
    const ex = isVertical ? to.x + 102 : to.x + (reverse ? 204 : 0);
    const sy = isVertical ? from.y + (from.y < to.y ? 222 : 0) : from.y + (reverse ? 145 : 105);
    const ey = isVertical ? to.y + (from.y < to.y ? 0 : 222) : to.y + (reverse ? 145 : 105);
    const bend = reverse ? -30 : 30;
    edges.push({
      edgeId: edge.edgeId, d: isVertical ? `M ${sx} ${sy} L ${ex} ${ey}` :
        `M ${sx} ${sy} C ${sx + bend} ${sy}, ${ex - bend} ${ey}, ${ex} ${ey}`,
      labelX: (sx + ex) / 2 + (isVertical ? 45 : 0), labelY: (sy + ey) / 2 - 13,
      label: edge.actionLabel.length > 12 ? edge.actionLabel.slice(0, 11) + '…' : edge.actionLabel,
      isDeadEnd: edge.verificationStatus === 'confirmed_dead_end', isEditBack: reverse,
    });
  }
  return { positions, width, height, edges };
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
  onOpenDevTab,
}: ProjectMapCanvasProps) {
  const viewportRef = useRef<HTMLDivElement>(null);
  const [fitScale, setFitScale] = useState<number>(0.84);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);
  const panStateRef = useRef<{
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  const { positions, width, height, edges } = useMemo(() => buildLayout(graph), [graph]);

  const computeFit = useCallback(() => {
    const el = viewportRef.current;
    if (!el) return;
    const availW = Math.max(360, el.clientWidth - 48);
    const availH = Math.max(320, el.clientHeight - 72);
    const scaleX = availW / width;
    const scaleY = availH / height;
    const next = Number(Math.max(0.58, Math.min(1.05, Math.min(scaleX, scaleY))).toFixed(2));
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

  const effectiveZoom = controlledZoom ?? fitScale;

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

  const isClusterMember = (pageId: string): boolean => {
    if (!highlightedComponentId) return false;
    const cluster = sharedComponents.find((c) => c.clusterId === highlightedComponentId);
    return Boolean(cluster?.instances.some((i) => i.pageId === pageId));
  };

  const hasClusterDrift = (pageId: string): boolean => {
    if (!highlightedComponentId) return false;
    const cluster = sharedComponents.find((c) => c.clusterId === highlightedComponentId);
    const inst = cluster?.instances.find((i) => i.pageId === pageId);
    return inst ? !inst.matchesCanonical : false;
  };

  return (
    <div className="relative h-full w-full overflow-hidden">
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
        {/* Centered Zoomable Graph Stage */}
        <div className="flex min-h-full w-max min-w-full items-center justify-center p-4 sm:p-6">
        <div
          style={{
            width: `${width * effectiveZoom}px`,
            height: `${height * effectiveZoom}px`,
            transform: `translate(${pan.x}px, ${pan.y}px)`,
          }}
          className="relative shrink-0 overflow-clip"
        >
          <div
            style={{
              width: `${width}px`,
              height: `${height}px`,
              transform: `scale(${effectiveZoom})`,
              transformOrigin: 'top left',
            }}
            className="relative"
          >
            {/* Directed Navigation & Flow Edges */}
            <svg
              aria-hidden="true"
              width={width}
              height={height}
              viewBox={`0 0 ${width} ${height}`}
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
              </defs>

              {edges.map((edge) => {
                const stroke = edge.isDeadEnd ? '#B42318' : edge.isEditBack ? '#ABA2C4' : '#8C7FB0';
                const markerEnd = edge.isDeadEnd ? 'url(#pm-arrow-dead)' : 'url(#pm-arrow-default)';
                return (
                  <g key={edge.edgeId}>
                    <path
                      d={edge.d}
                      fill="none"
                      stroke={stroke}
                      strokeWidth={1.5}
                      strokeDasharray={
                        edge.isDeadEnd ? '3 3' : edge.isEditBack ? '4 3' : undefined
                      }
                      markerEnd={markerEnd}
                    />
                    <g transform={`translate(${edge.labelX}, ${edge.labelY})`}>
                      <rect
                        x={-37}
                        y={-9.5}
                        width={74}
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
            </svg>

            {graph.pages.map((page) => {
              const pos = positions.get(page.pageId);
              if (!pos) return null;

              const isSelected = selectedPageId === page.pageId;
              const matchCount = findings.filter(
                (f) =>
                  f.affectedPageIds.includes(page.pageId) &&
                  (scopeFilter === 'all' || f.findingScope === scopeFilter)
              ).length;
              const dimmed = scopeFilter !== 'all' && matchCount === 0;
              const clusterActive = isClusterMember(page.pageId);
              const clusterDrifted = hasClusterDrift(page.pageId);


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
                      ? 'border-2 border-[#7052B8] ring-4 ring-[#7052B8]/12 shadow-md'
                      : clusterDrifted
                        ? 'border-2 border-[#D97706] shadow-sm'
                        : clusterActive
                          ? 'border-[#8C70CE] shadow-sm'
                          : 'border-[#DFD8EC] shadow-xs'
                  } ${dimmed ? 'opacity-45' : 'opacity-100'}`}
                >
                  {/* Clean Screenshot Thumbnail */}
                  <div className="relative h-[126px] w-full shrink-0 overflow-hidden border-b border-[#EFEBF7] bg-[#FAF8F5]">
                    {page.thumbnailRef ? (
                      <img src={page.thumbnailRef} alt="" className="h-full w-full object-cover object-top" />
                    ) : (
                      <div className="flex h-full flex-col items-center justify-center gap-2 px-4 text-[#7C7694]">
                        <FileText className="h-6 w-6 text-[#8C7FB0]" aria-hidden="true" />
                        <span className="max-w-full truncate font-mono text-[11px]">{page.routePath}</span>
                      </div>
                    )}
                  </div>

                  {/* Actionable Summary Footer (Minimal, Scannable, Zero Clutter) */}
                  <div className="flex flex-1 flex-col justify-between px-3 py-2">
                    <div className="min-w-0 leading-tight">
                      <div className="truncate text-[12px] font-semibold text-[#1F1B2E]">
                        {page.title}
                      </div>
                      <div className="truncate font-mono text-[10px] text-[#7C7694]">
                        {page.canonicalFilename}
                      </div>
                    </div>

                    <CoverageBar coverage={page.coverage} showCounts={false} />

                    <div className="flex items-center justify-between gap-2 text-[11px] tabular-nums">
                      <span className="text-[#5E5A78]">
                        {page.viewportsAudited.length > 0 && <>
                          <strong className="font-semibold text-[#B42318]">{page.coverage.failed}</strong> fail ·{' '}
                          <strong className="font-semibold text-[#B54708]">{page.coverage.needsReview}</strong> rev
                        </>}
                      </span>
                      <span className="truncate font-medium text-[#5E5A78]">
                        {page.viewportsAudited.length ? `${page.coverage.notApplicable} N/A` : 'Awaiting audit'}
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

      <div className="pointer-events-none absolute bottom-3 left-3 z-10 rounded-lg border border-[#E5DFEF] bg-white/90 px-2 py-1 text-[11px] text-[#5E5A78]">
        Static navigation
      </div>
      <button type="button" onClick={() => onOpenDevTab('states')}
        className="absolute bottom-3 right-3 z-10 inline-flex items-center gap-1 rounded-lg border border-[#E5DFEF] bg-white/90 px-2 py-1 text-[11px] text-[#5E5A78]">
        <Info className="h-3 w-3 text-[#7052B8]" aria-hidden="true" /> Audit details
      </button>
    </div>
  );
}

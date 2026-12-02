'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ClipboardCheck,
  Columns2,
  Copy,
  Download,
  GripVertical,
  ListChecks,
  Loader2,
  Maximize2,
  Minus,
  MinusCircle,
  Monitor,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Square,
  Tablet,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AutoIterationResult,
  ChecklistItemResult,
  ChecklistPillarSummary,
  ChecklistStatus,
  IterationSnapshot,
} from '@/lib/checklist/types';

export type CanvasViewportPreset = 'desktop' | 'tablet' | 'mobile';
export type CanvasCompareMode = 'split' | 'slider' | 'after';
export type RightPanelMode = 'priorities' | 'inspector' | 'checklist';

const PRESET_DIMENSIONS: Record<CanvasViewportPreset, { width: number; height: number; label: string }> = {
  desktop: { width: 1280, height: 800, label: 'Desktop (1280 × 800)' },
  tablet: { width: 768, height: 1024, label: 'Tablet (768 × 1024)' },
  mobile: { width: 375, height: 812, label: 'Mobile (375 × 812)' },
};

function ChecklistStatusIcon({ status }: { status: ChecklistStatus }) {
  if (status === 'pass') return <CheckCircle2 className="w-4 h-4 text-[#7052B8] shrink-0" />;
  if (status === 'fail') return <XCircle className="w-4 h-4 text-[#B42318] shrink-0" />;
  if (status === 'needsReview') return <AlertTriangle className="w-4 h-4 text-[#1E4675] shrink-0" />;
  return <MinusCircle className="w-4 h-4 text-[#5E5A78] shrink-0" />;
}

interface StudioCanvasProps {
  selectedPage: string;
  result: AutoIterationResult;
  selectedIter: number;
  onSelectIter: (iter: number) => void;
  activeTab?: 'canvas' | 'checklist';
  onTabChange?: (tab: 'canvas' | 'checklist') => void;
  viewportPreset?: CanvasViewportPreset;
  onViewportPresetChange?: (preset: CanvasViewportPreset) => void;
  compareMode?: CanvasCompareMode;
  onCompareModeChange?: (mode: CanvasCompareMode) => void;
  approvedIter: number | null;
  savedApprovalInfo: { label: string; score: string; approvedAt: string } | null;
  onApprove: (snapshot: IterationSnapshot) => Promise<void> | void;
  onCopyHtml: () => void;
  copied: boolean;
  onDownloadHtml?: () => void;
  onBackToInput: () => void;
  onOpenChecklistTab?: () => void;
  injectHighlightCss: (html: string, selectors: string[]) => string;
  priorityOrder: string[];
  selectedMetricIds: Set<string>;
  reviewedMetricIds: Set<string>;
  onToggleMetric: (id: string) => void;
  onReorderPriority: (fromId: string, toId: string) => void;
  onConfirmNeedsReview: (id: string) => void;
  maxIterations: number;
  onMaxIterationsChange: (n: number) => void;
  customPrompt?: string;
  onCustomPromptChange?: (value: string) => void;
  isOptimizing: boolean;
  isRedesigning?: boolean;
  onRunOptimization: () => void;
  onRunRedesign?: () => void;
  nextBatchPage?: { page: string; passRate: number } | null;
  onNextBatchPage?: () => void;
  batchApprovedCount?: number;
  batchTotalCount?: number;
  error?: string;
  onClearError?: () => void;
}

function injectColoredHighlightCss(
  html: string,
  selectors: string[],
  colorHex: string,
  bgRgba: string
): string {
  const valid = selectors
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('missing '));
  if (valid.length === 0) return html;
  const css = `${valid.join(', ')} { outline: 3px solid ${colorHex} !important; outline-offset: 2px !important; background-color: ${bgRgba} !important; }`;
  const tag = `<style data-proofui-highlight="true">${css}</style>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${tag}\n</head>`);
  return `${tag}\n${html}`;
}

export function StudioCanvas({
  selectedPage,
  result,
  selectedIter,
  onSelectIter,
  activeTab: controlledActiveTab,
  onTabChange,
  viewportPreset: controlledViewportPreset,
  onViewportPresetChange,
  compareMode: controlledCompareMode,
  onCompareModeChange,
  approvedIter,
  savedApprovalInfo,
  onApprove,
  onCopyHtml,
  copied,
  onDownloadHtml,
  onBackToInput,
  onOpenChecklistTab,
  injectHighlightCss,
  priorityOrder,
  selectedMetricIds,
  reviewedMetricIds,
  onToggleMetric,
  onReorderPriority,
  onConfirmNeedsReview,
  maxIterations,
  onMaxIterationsChange,
  customPrompt = '',
  onCustomPromptChange,
  isOptimizing,
  isRedesigning,
  onRunOptimization,
  onRunRedesign,
  nextBatchPage,
  onNextBatchPage,
  batchApprovedCount,
  batchTotalCount,
  error,
  onClearError,
}: StudioCanvasProps) {
  const baselineSnapshot = result.iterations[0];
  const activeSnapshot = result.iterations[selectedIter] || baselineSnapshot;
  const [showApproveBanner, setShowApproveBanner] = useState(false);
  const [optimizeMenuOpen, setOptimizeMenuOpen] = useState(false);
  const optimizeMenuRef = useRef<HTMLDivElement>(null);
  const [dragState, setDragState] = useState<{
    id: string;
    offsetY: number;
  } | null>(null);
  const priorityItemRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const dragSessionRef = useRef<{
    id: string;
    startY: number;
    lastY: number;
    offsetY: number;
    hasDragged: boolean;
  } | null>(null);
  const suppressMetricClickRef = useRef<string | null>(null);

  useEffect(() => {
    setShowApproveBanner(false);
    setOptimizeMenuOpen(false);
  }, [selectedPage]);

  useEffect(() => {
    if (!optimizeMenuOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (optimizeMenuRef.current && !optimizeMenuRef.current.contains(e.target as Node)) {
        setOptimizeMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', handleOutside);
    return () => window.removeEventListener('mousedown', handleOutside);
  }, [optimizeMenuOpen]);

  const [internalActiveTab, setInternalActiveTab] = useState<'canvas' | 'checklist'>('canvas');
  const activeTab = controlledActiveTab ?? internalActiveTab;
  const setActiveTab = (tab: 'canvas' | 'checklist') => {
    setInternalActiveTab(tab);
    onTabChange?.(tab);
  };
  const [rightPanelMode, setRightPanelMode] = useState<RightPanelMode>(
    activeTab === 'checklist'
      ? 'checklist'
      : result.iterations.length === 1
        ? 'priorities'
        : 'inspector'
  );
  const isChecklistDrawerOpen = rightPanelMode === 'checklist';

  const prevIterCountRef = useRef(result.iterations.length);
  useEffect(() => {
    const prev = prevIterCountRef.current;
    prevIterCountRef.current = result.iterations.length;
    if (result.iterations.length > 1 && prev <= 1) {
      setRightPanelMode('inspector');
      setActiveTab('canvas');
      setRightOpen(true);
    } else if (result.iterations.length === 1 && prev > 1) {
      setRightPanelMode('priorities');
      setActiveTab('canvas');
      setRightOpen(true);
    }
  }, [result.iterations.length]);

  const orderedPriorityItems = useMemo(() => {
    const map = new Map(baselineSnapshot.summary.priorityList.map((m) => [m.id, m]));
    return priorityOrder
      .map((id) => map.get(id))
      .filter((m): m is ChecklistItemResult => Boolean(m));
  }, [baselineSnapshot.summary.priorityList, priorityOrder]);

  const selectedReadyCount = useMemo(
    () =>
      orderedPriorityItems.filter(
        (item) =>
          selectedMetricIds.has(item.id) &&
          (item.status !== 'needsReview' || reviewedMetricIds.has(item.id))
      ).length,
    [orderedPriorityItems, selectedMetricIds, reviewedMetricIds]
  );

  const selectedReviewCount = useMemo(
    () =>
      orderedPriorityItems.filter(
        (item) =>
          selectedMetricIds.has(item.id) &&
          item.status === 'needsReview' &&
          !reviewedMetricIds.has(item.id)
      ).length,
    [orderedPriorityItems, selectedMetricIds, reviewedMetricIds]
  );

  const [internalViewportPreset, setInternalViewportPreset] = useState<CanvasViewportPreset>('desktop');
  const viewportPreset = controlledViewportPreset ?? internalViewportPreset;
  const setViewportPreset = (preset: CanvasViewportPreset) => {
    setInternalViewportPreset(preset);
    onViewportPresetChange?.(preset);
  };

  const [frameWidth, setFrameWidth] = useState<number>(PRESET_DIMENSIONS[viewportPreset].width);
  const [frameHeight, setFrameHeight] = useState<number>(PRESET_DIMENSIONS[viewportPreset].height);
  const [internalCompareMode, setInternalCompareMode] = useState<CanvasCompareMode>('split');
  const compareMode = controlledCompareMode ?? internalCompareMode;
  const setCompareMode = (mode: CanvasCompareMode) => {
    setInternalCompareMode(mode);
    onCompareModeChange?.(mode);
  };
  const [spacePressed, setSpacePressed] = useState(false);

  const [zoom, setZoom] = useState<number>(0.7);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 40, y: 12 });
  const [sliderPct, setSliderPct] = useState<number>(50);

  const [leftOpen, setLeftOpen] = useState<boolean>(true);
  const [rightOpen, setRightOpen] = useState<boolean>(true);
  const [highlightedMetricId, setHighlightedMetricId] = useState<string | null>(null);
  const [showOnboardingTip, setShowOnboardingTip] = useState<boolean>(false);
  const [optimizeElapsedSec, setOptimizeElapsedSec] = useState<number>(0);

  useEffect(() => {
    if (!isOptimizing) {
      setOptimizeElapsedSec(0);
      return;
    }
    setOptimizeElapsedSec(0);
    const id = window.setInterval(() => {
      setOptimizeElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isOptimizing]);

  const optimizeStage = useMemo(() => {
    if (optimizeElapsedSec < 4) {
      return { pct: 18, label: 'Capturing Desktop & Mobile views...' };
    }
    if (optimizeElapsedSec < 18) {
      return { pct: 48, label: 'AI critiquing layout & generating HTML...' };
    }
    if (optimizeElapsedSec < 28) {
      return { pct: 74, label: 'Verifying 36 UX/UI metrics...' };
    }
    return {
      pct: 90,
      label:
        maxIterations > 1
          ? `Polishing remaining issues (up to ${maxIterations} rounds)...`
          : 'Finalizing redesign...',
    };
  }, [optimizeElapsedSec, maxIterations]);

  useEffect(() => {
    try {
      if (localStorage.getItem('proofui_canvas_tip_seen') !== '1') {
        setShowOnboardingTip(true);
      }
    } catch {
      // ignore storage errors
    }
  }, []);

  const dismissOnboardingTip = () => {
    setShowOnboardingTip(false);
    try {
      localStorage.setItem('proofui_canvas_tip_seen', '1');
    } catch {
      // ignore storage errors
    }
  };

  const viewportRef = useRef<HTMLDivElement>(null);
  const sliderContainerRef = useRef<HTMLDivElement>(null);
  const beforeFrameRef = useRef<HTMLIFrameElement>(null);
  const afterFrameRef = useRef<HTMLIFrameElement>(null);
  const syncingScrollRef = useRef<boolean>(false);
  const dragStateRef = useRef<{ startX: number; startY: number; origX: number; origY: number } | null>(null);
  const resizeStateRef = useRef<{
    axis: 'w' | 'h' | 'wh';
    startX: number;
    startY: number;
    origW: number;
    origH: number;
  } | null>(null);

  const [isPanning, setIsPanning] = useState(false);
  const [isSliding, setIsSliding] = useState(false);
  const [isResizing, setIsResizing] = useState(false);

  const isPanActive = spacePressed;

  const highlightState = useMemo(() => {
    if (!highlightedMetricId || !activeSnapshot) {
      return { selectors: [] as string[], isFixed: false, isReview: false };
    }
    const isFixed = activeSnapshot.resolvedIds.includes(highlightedMetricId);
    const activeItem = activeSnapshot.summary.items.find((i) => i.id === highlightedMetricId);
    const baselineItem = baselineSnapshot?.summary.items.find((i) => i.id === highlightedMetricId);

    const selectors = new Set<string>();
    if (isFixed) {
      for (const p of activeSnapshot.appliedPatch?.attributePatches || []) {
        if (p.metricId === highlightedMetricId && p.selector) selectors.add(p.selector);
      }
      for (const r of activeSnapshot.appliedPatch?.tagRenames || []) {
        if (r.metricId === highlightedMetricId && r.selector) selectors.add(r.selector);
      }
      for (const s of baselineItem?.rawSelectors || []) {
        selectors.add(s);
      }
    }
    for (const s of activeItem?.rawSelectors || []) {
      selectors.add(s);
    }

    return {
      selectors: Array.from(selectors),
      isFixed,
      isReview: activeItem?.status === 'needsReview',
    };
  }, [highlightedMetricId, activeSnapshot, baselineSnapshot]);

  const highlightedItem = useMemo(() => {
    if (!highlightedMetricId || !activeSnapshot) return null;
    return activeSnapshot.summary.items.find((i) => i.id === highlightedMetricId) || null;
  }, [highlightedMetricId, activeSnapshot]);

  const remainingIssues = useMemo(() => {
    if (!activeSnapshot) return [];
    return activeSnapshot.summary.priorityList;
  }, [activeSnapshot]);

  const failIssues = useMemo(
    () => remainingIssues.filter((item) => item.status === 'fail'),
    [remainingIssues]
  );

  const reviewIssues = useMemo(
    () => remainingIssues.filter((item) => item.status === 'needsReview'),
    [remainingIssues]
  );

  const metricTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const item of activeSnapshot?.summary.items || []) {
      map.set(item.id, item.title);
    }
    return map;
  }, [activeSnapshot]);

  const fitCanvasToView = useCallback(
    (targetW?: number, targetH?: number) => {
      const el = viewportRef.current;
      if (!el) return;
      const leftPad = leftOpen ? 252 : 16;
      const checklistW = Math.min(720, Math.max(420, Math.round(el.clientWidth * 0.5)));
      const rightPad = rightOpen ? (isChecklistDrawerOpen ? checklistW + 16 : 292) : 16;
      const availW = Math.max(280, el.clientWidth - leftPad - rightPad - 32);
      const availH = Math.max(360, el.clientHeight - 36);

      const w = targetW ?? frameWidth;
      const h = targetH ?? frameHeight;
      const totalArtboardW =
        compareMode === 'split' && activeSnapshot.iteration !== 0 ? w * 2 + 32 : w;

      const zoomByW = availW / totalArtboardW;
      const zoomByH = (availH - 24) / h;
      const nextZoom = Math.max(0.25, Math.min(1, Number(Math.min(zoomByW, zoomByH).toFixed(2))));

      const renderedW = totalArtboardW * nextZoom;
      const centerX = leftPad + Math.max(12, (availW + 32 - renderedW) / 2);
      setZoom(nextZoom);
      setPan({ x: Math.round(centerX), y: 12 });
    },
    [frameWidth, frameHeight, compareMode, activeSnapshot.iteration, leftOpen, rightOpen, isChecklistDrawerOpen]
  );

  useEffect(() => {
    fitCanvasToView();
  }, [fitCanvasToView]);

  const selectViewportPreset = (preset: CanvasViewportPreset) => {
    setViewportPreset(preset);
    const { width, height } = PRESET_DIMENSIONS[preset];
    setFrameWidth(width);
    setFrameHeight(height);
    fitCanvasToView(width, height);
  };

  const toggleOneToOneZoom = () => {
    if (Math.abs(zoom - 1) < 0.02) {
      fitCanvasToView();
    } else {
      const leftPad = leftOpen ? 256 : 20;
      setZoom(1);
      setPan({ x: leftPad, y: 12 });
    }
  };

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
      } else if (e.key === 'Escape') {
        onBackToInput();
      } else if (e.key === '=' || e.key === '+') {
        setZoom((z) => Math.min(2, Number((z + 0.1).toFixed(2))));
      } else if (e.key === '-') {
        setZoom((z) => Math.max(0.25, Number((z - 0.1).toFixed(2))));
      } else if (e.key === '0') {
        fitCanvasToView();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, [fitCanvasToView, onBackToInput]);

  // Smooth global pointer tracking for Pan, Slider & Artboard Resizing so iframes never swallow drag events
  useEffect(() => {
    if (!isPanning && !isSliding && !isResizing) return;

    const onPointerMove = (e: PointerEvent) => {
      if (isPanning && dragStateRef.current) {
        const dx = e.clientX - dragStateRef.current.startX;
        const dy = e.clientY - dragStateRef.current.startY;
        setPan({ x: dragStateRef.current.origX + dx, y: dragStateRef.current.origY + dy });
      } else if (isSliding && sliderContainerRef.current) {
        const rect = sliderContainerRef.current.getBoundingClientRect();
        const pct = ((e.clientX - rect.left) / rect.width) * 100;
        setSliderPct(Math.max(0, Math.min(100, pct)));
      } else if (isResizing && resizeStateRef.current) {
        const { axis, startX, startY, origW, origH } = resizeStateRef.current;
        const dx = (e.clientX - startX) / zoom;
        const dy = (e.clientY - startY) / zoom;
        if (axis === 'w' || axis === 'wh') {
          setFrameWidth(Math.round(Math.max(280, Math.min(1920, origW + dx))));
        }
        if (axis === 'h' || axis === 'wh') {
          setFrameHeight(Math.round(Math.max(360, Math.min(2400, origH + dy))));
        }
      }
    };

    const onPointerUp = () => {
      dragStateRef.current = null;
      setIsPanning(false);
      setIsSliding(false);
      setIsResizing(false);
      resizeStateRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
    };
  }, [isPanning, isSliding, isResizing, zoom]);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.ctrlKey || e.metaKey) {
      e.preventDefault();
      const delta = e.deltaY > 0 ? -0.08 : 0.08;
      setZoom((z) => Math.max(0.25, Math.min(2, Number((z + delta).toFixed(2)))));
    } else {
      // Scrolling outside iframes smoothly pans the canvas like Figma
      setPan((p) => ({ x: p.x - e.deltaX, y: p.y - e.deltaY }));
    }
  };

  const handleCanvasPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    dragStateRef.current = {
      startX: e.clientX,
      startY: e.clientY,
      origX: pan.x,
      origY: pan.y,
    };
    setIsPanning(true);
  };

  // Keep Before and After iframes synchronized on vertical & horizontal scroll (Slider + Split modes)
  const syncScrollFrom = useCallback((source: 'before' | 'after') => {
    if (syncingScrollRef.current) return;
    const beforeWin = beforeFrameRef.current?.contentWindow;
    const afterWin = afterFrameRef.current?.contentWindow;
    if (!beforeWin || !afterWin) return;
    const srcWin = source === 'before' ? beforeWin : afterWin;
    const dstWin = source === 'before' ? afterWin : beforeWin;
    syncingScrollRef.current = true;
    dstWin.scrollTo(srcWin.scrollX, srcWin.scrollY);
    requestAnimationFrame(() => {
      syncingScrollRef.current = false;
    });
  }, []);

  useEffect(() => {
    const beforeWin = beforeFrameRef.current?.contentWindow;
    const afterWin = afterFrameRef.current?.contentWindow;
    if (!beforeWin || !afterWin) return;

    const onBeforeScroll = () => syncScrollFrom('before');
    const onAfterScroll = () => syncScrollFrom('after');

    beforeWin.addEventListener('scroll', onBeforeScroll, { passive: true });
    afterWin.addEventListener('scroll', onAfterScroll, { passive: true });
    return () => {
      beforeWin.removeEventListener('scroll', onBeforeScroll);
      afterWin.removeEventListener('scroll', onAfterScroll);
    };
  });

  const startResize = (axis: 'w' | 'h' | 'wh', e: React.PointerEvent) => {
    e.stopPropagation();
    e.preventDefault();
    resizeStateRef.current = {
      axis,
      startX: e.clientX,
      startY: e.clientY,
      origW: frameWidth,
      origH: frameHeight,
    };
    setIsResizing(true);
  };

  const beforeHtml = useMemo(() => {
    if (!highlightState.isFixed || highlightState.selectors.length === 0) {
      return baselineSnapshot.html;
    }
    return injectColoredHighlightCss(
      baselineSnapshot.html,
      highlightState.selectors,
      '#f43f5e',
      'rgba(244, 63, 94, 0.08)'
    );
  }, [baselineSnapshot.html, highlightState]);

  const afterHtml = useMemo(() => {
    if (highlightState.selectors.length === 0) return activeSnapshot.html;
    if (highlightState.isFixed) {
      return injectColoredHighlightCss(
        activeSnapshot.html,
        highlightState.selectors,
        '#10a37f',
        'rgba(16, 163, 127, 0.10)'
      );
    }
    if (highlightState.isReview) {
      return injectColoredHighlightCss(
        activeSnapshot.html,
        highlightState.selectors,
        '#f59e0b',
        'rgba(245, 158, 11, 0.10)'
      );
    }
    return injectHighlightCss(activeSnapshot.html, highlightState.selectors);
  }, [activeSnapshot.html, highlightState, injectHighlightCss]);

  const showBaselineComparison =
    compareMode === 'split' && baselineSnapshot && activeSnapshot.iteration !== 0;

  const isInteractingBlocked = isPanActive || isSliding || isResizing;

  const renderResizeHandles = () => (
    <>
      {/* Right edge width resize */}
      <div
        onPointerDown={(e) => startResize('w', e)}
        title="Drag to resize width"
        className="absolute top-0 right-0 bottom-3 w-2 cursor-ew-resize hover:bg-[#7052B8]/60 transition-colors z-20"
      />
      {/* Bottom edge height resize */}
      <div
        onPointerDown={(e) => startResize('h', e)}
        title="Drag to resize height"
        className="absolute bottom-0 left-0 right-3 h-2 cursor-ns-resize hover:bg-[#7052B8]/60 transition-colors z-20"
      />
      {/* Corner resize */}
      <div
        onPointerDown={(e) => startResize('wh', e)}
        title="Drag to resize width & height"
        className="absolute bottom-0 right-0 w-3.5 h-3.5 cursor-nwse-resize bg-[#7052B8]/80 rounded-tl z-30"
      />
    </>
  );

  return (
    <div className="studio-workspace relative h-full w-full !m-0 bg-[#F3F0F8] text-[#2B2740] flex flex-col select-none [color-scheme:light]">
      {/* Transparent drag shield while panning/sliding/resizing so iframes cannot capture pointer events */}
      {(isPanning || isSliding || isResizing) && (
        <div
          className={`fixed inset-0 z-[100] ${isPanning ? 'cursor-grabbing' : isSliding ? 'cursor-ew-resize' : 'cursor-nwse-resize'
            }`}
        />
      )}

      {/* Top Studio Toolbar */}
      <header className="studio-toolbar h-14 px-3.5 bg-white border-b border-[#CFC4EC] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2.5 min-w-0">
          <button
            type="button"
            onClick={onBackToInput}
            className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[#F3F0F8] border border-[#E6DFF3] text-[11px] text-[#2B2740] hover:text-[#2B2740] hover:bg-[#F0EAFF] transition-colors shrink-0"
            title="Back to Input & Batch Overview"
          >
            <ArrowLeft className="w-3 h-3" />
            <span>Input</span>
          </button>
          <span className="text-[11px] font-mono text-[#5E5A78] truncate max-w-[160px]" title={selectedPage}>
            {selectedPage}
          </span>
        </div>

        {/* Center Controls: Desktop / Tablet / Mobile Pill + Compare (always visible on Canvas) */}
        <div className="flex items-center gap-2 overflow-x-auto">
            <div className="inline-flex items-center rounded-full bg-[#F3F0F8] p-0.5 border border-[#E6DFF3] gap-0.5">
              <button
                type="button"
                onClick={() => selectViewportPreset('desktop')}
                title={PRESET_DIMENSIONS.desktop.label}
                aria-label="Desktop viewport"
                className={`inline-flex items-center justify-center h-6 px-2 rounded-full transition-colors ${viewportPreset === 'desktop'
                  ? 'bg-[#5B5470] text-white shadow-sm'
                  : 'text-[#5E5A78] hover:text-[#2B2740]'
                  }`}
              >
                <Monitor className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => selectViewportPreset('tablet')}
                title={PRESET_DIMENSIONS.tablet.label}
                aria-label="Tablet viewport"
                className={`inline-flex items-center justify-center h-6 px-2 rounded-full transition-colors ${viewportPreset === 'tablet'
                  ? 'bg-[#5B5470] text-white shadow-sm'
                  : 'text-[#5E5A78] hover:text-[#2B2740]'
                  }`}
              >
                <Tablet className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={() => selectViewportPreset('mobile')}
                title={PRESET_DIMENSIONS.mobile.label}
                aria-label="Mobile viewport"
                className={`inline-flex items-center justify-center h-6 px-2 rounded-full transition-colors ${viewportPreset === 'mobile'
                  ? 'bg-[#5B5470] text-white shadow-sm'
                  : 'text-[#5E5A78] hover:text-[#2B2740]'
                  }`}
              >
                <Smartphone className="w-3 h-3" />
              </button>
            </div>

            {activeSnapshot.iteration !== 0 && (
              <div className="inline-flex items-center rounded-full bg-[#F3F0F8] p-0.5 border border-[#E6DFF3] gap-0.5">
                <button
                  type="button"
                  onClick={() => setCompareMode('split')}
                  className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11px] leading-none transition-colors ${compareMode === 'split' ? 'bg-[#5B5470] text-white shadow-sm' : 'text-[#5E5A78] hover:text-[#2B2740]'
                    }`}
                >
                  <Columns2 className="w-3 h-3" />
                  Split
                </button>
                <button
                  type="button"
                  onClick={() => setCompareMode('slider')}
                  className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11px] leading-none transition-colors ${compareMode === 'slider' ? 'bg-[#5B5470] text-white shadow-sm' : 'text-[#5E5A78] hover:text-[#2B2740]'
                    }`}
                >
                  <SlidersHorizontal className="w-3 h-3" />
                  Slider
                </button>
                <button
                  type="button"
                  onClick={() => setCompareMode('after')}
                  className={`inline-flex items-center gap-1 h-6 px-2.5 rounded-full text-[11px] leading-none transition-colors ${compareMode === 'after' ? 'bg-[#5B5470] text-white shadow-sm' : 'text-[#5E5A78] hover:text-[#2B2740]'
                    }`}
                >
                  <Square className="w-3 h-3" />
                  After
                </button>
              </div>
            )}
          </div>

        {/* Right Controls: Zoom + 100% + Fit + Approve + Copy */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="hidden sm:inline-flex items-center rounded-full bg-[#F3F0F8] border border-[#E6DFF3] h-7 px-1.5 gap-1">
            <button
              type="button"
              onClick={() => setZoom((z) => Math.max(0.25, Number((z - 0.1).toFixed(2))))}
              className="h-5 w-5 inline-flex items-center justify-center text-[#5E5A78] hover:text-[#2B2740] rounded-full"
              title="Zoom out (-)"
            >
              <Minus className="w-3 h-3" />
            </button>
            <span className="text-[11px] font-mono w-9 text-center text-[#2B2740]">
              {Math.round(zoom * 100)}%
            </span>
            <button
              type="button"
              onClick={() => setZoom((z) => Math.min(2, Number((z + 0.1).toFixed(2))))}
              className="h-5 w-5 inline-flex items-center justify-center text-[#5E5A78] hover:text-[#2B2740] rounded-full"
              title="Zoom in (+)"
            >
              <Plus className="w-3 h-3" />
            </button>
            <button
              type="button"
              onClick={toggleOneToOneZoom}
              className={`h-5 px-2 inline-flex items-center rounded-full text-[10px] leading-none ${Math.abs(zoom - 1) < 0.02
                ? 'bg-[#7052B8] text-white'
                : 'bg-[#F0EAFF] hover:bg-[#E6DCFF] text-[#2B2740]'
                }`}
              title="Toggle 100% zoom"
            >
              100%
            </button>
            <button
              type="button"
              onClick={() => fitCanvasToView()}
              className="h-5 px-2 inline-flex items-center rounded-full bg-[#F0EAFF] hover:bg-[#E6DCFF] text-[10px] leading-none text-[#2B2740]"
              title="Fit to screen (0)"
            >
              Fit
            </button>
          </div>

          <button
            type="button"
            onClick={() => {
              void onApprove(activeSnapshot);
              setShowApproveBanner(true);
            }}
            className={`inline-flex items-center gap-1 h-7 px-3 rounded-full text-[11px] font-semibold transition-colors ${approvedIter === activeSnapshot.iteration
              ? 'bg-[#CDEFE3] text-[#1D5B47] border border-[#9FE2CA]'
              : 'bg-[#7052B8] hover:bg-[#5F43A3] text-white'
              }`}
          >
            <Check className="w-3 h-3" />
            {approvedIter === activeSnapshot.iteration ? 'Approved' : 'Approve'}
          </button>

          <button
            type="button"
            onClick={onCopyHtml}
            className="inline-flex items-center gap-1 h-7 px-3 rounded-full bg-white border border-[#CBB9F7] text-[#2B2740] font-medium text-[11px] hover:bg-[#F8F5FF] transition-colors"
          >
            <Copy className="w-3 h-3" />
            {copied ? 'Copied' : 'Copy HTML'}
          </button>

          {onDownloadHtml && (
            <button
              type="button"
              onClick={onDownloadHtml}
              className="inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[#F0EAFF] text-[#2B2740] font-medium text-[11px] hover:bg-[#E6DCFF] transition-colors"
              title="Download HTML file"
            >
              <Download className="w-3 h-3" />
              <span className="hidden md:inline">Download</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Infinite Canvas Area (always visible; Right Drawer switches between Inspector & half-screen Checklist) */}
      <div
        ref={viewportRef}
        onWheel={handleWheel}
        onPointerDown={handleCanvasPointerDown}
        style={{
          backgroundImage: 'radial-gradient(rgba(255,255,255,0.12) 1px, transparent 1px)',
          backgroundSize: '20px 20px',
          cursor: isPanning ? 'grabbing' : 'grab',
        }}
        className="relative flex-1 overflow-hidden bg-[#F3F0F8]"
      >
          {/* Scaled & Panned Artboards Layer */}
          <div
            style={{
              transform: `translate(${pan.x}px, ${pan.y}px) scale(${zoom})`,
              transformOrigin: 'top left',
            }}
            className={`absolute top-0 left-0 flex items-start gap-10 ${
              isPanning || isSliding || isResizing
                ? 'transition-none'
                : 'transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]'
            }`}
          >
            {compareMode === 'slider' && activeSnapshot.iteration !== 0 ? (
              <div className="flex flex-col shrink-0">
                <div
                  onDoubleClick={toggleOneToOneZoom}
                  className="flex items-center justify-between mb-2 px-1 text-xs cursor-pointer"
                  title="Double-click to toggle 100% zoom"
                >
                  <span className="text-[#5E5A78]">
                    Before ({baselineSnapshot.summary.totalPassed}/{baselineSnapshot.summary.totalMetrics})
                  </span>
                  <span className="font-medium text-[#7052B8]">
                    {Math.round(sliderPct)}% &middot; After {activeSnapshot.label} (
                    {frameWidth}&times;{frameHeight})
                  </span>
                </div>
                <div
                  ref={sliderContainerRef}
                  style={{ width: frameWidth, height: frameHeight }}
                  className="relative rounded-md overflow-hidden shadow-2xl ring-1 ring-[#CBB9F7] bg-white"
                >
                  {/* After (Full Layer Underneath) */}
                  <iframe
                    ref={afterFrameRef}
                    title="After Slider Layer"
                    srcDoc={afterHtml}
                    sandbox="allow-same-origin"
                    onLoad={() => syncScrollFrom('after')}
                    style={{ width: frameWidth, height: frameHeight }}
                    className="absolute inset-0 border-0 block bg-white"
                  />
                  {/* Before (Clip-path avoids iframe reflow so sliding is 60fps smooth) */}
                  <iframe
                    ref={beforeFrameRef}
                    title="Before Slider Layer"
                    srcDoc={beforeHtml}
                    sandbox="allow-same-origin"
                    onLoad={() => syncScrollFrom('after')}
                    style={{
                      width: frameWidth,
                      height: frameHeight,
                      clipPath: `inset(0 ${100 - sliderPct}% 0 0)`,
                    }}
                    className="absolute inset-0 border-0 block bg-white pointer-events-none"
                  />
                  {isInteractingBlocked && <div className="absolute inset-0 z-10" />}
                  {isOptimizing && selectedIter === 0 && (
                    <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden bg-[#7052B8]/[0.06]">
                      <div className="animate-proofui-shimmer absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/25 to-transparent" />
                    </div>
                  )}
                  {/* Draggable Divider */}
                  <div
                    onPointerDown={(e) => {
                      e.stopPropagation();
                      e.preventDefault();
                      setIsSliding(true);
                    }}
                    style={{ left: `${sliderPct}%` }}
                    className="absolute inset-y-0 z-30 w-[2px] -ml-[1px] bg-white cursor-ew-resize flex items-center justify-center shadow-[0_0_8px_rgba(0,0,0,0.45)] before:absolute before:inset-y-0 before:-inset-x-2 before:content-['']"
                  >
                    <div className="relative w-9 h-9 rounded-full bg-white text-[#2B2740] shadow-[0_2px_12px_rgba(0,0,0,0.35)] flex items-center justify-center shrink-0">
                      <ChevronLeft className="w-3.5 h-3.5 stroke-[2.5] -mr-0.5" />
                      <ChevronRight className="w-3.5 h-3.5 stroke-[2.5] -ml-0.5" />
                    </div>
                  </div>
                  {renderResizeHandles()}
                </div>
              </div>
            ) : (
              <>
                {showBaselineComparison && (
                  <div className="flex flex-col shrink-0">
                    <div
                      onDoubleClick={toggleOneToOneZoom}
                      className="flex items-center justify-between mb-2 px-1 text-xs text-[#5E5A78] cursor-pointer"
                      title="Double-click to toggle 100% zoom"
                    >
                      <span>
                        Baseline (Before) &middot; {frameWidth}&times;{frameHeight}
                      </span>
                      <span className="font-mono">
                        {baselineSnapshot.summary.totalPassed}/{baselineSnapshot.summary.totalMetrics}
                      </span>
                    </div>
                    <div
                      style={{ width: frameWidth, height: frameHeight }}
                      className="relative rounded-md overflow-hidden shadow-2xl ring-1 ring-white/15 bg-white"
                    >
                      <iframe
                        ref={beforeFrameRef}
                        title="Baseline Frame"
                        srcDoc={beforeHtml}
                        sandbox="allow-same-origin"
                        onLoad={() => syncScrollFrom('after')}
                        style={{ width: frameWidth, height: frameHeight }}
                        className="border-0 block bg-white"
                      />
                      {isInteractingBlocked && <div className="absolute inset-0 z-10" />}
                      {renderResizeHandles()}
                    </div>
                  </div>
                )}

                <div className="flex flex-col shrink-0">
                  <div
                    onDoubleClick={toggleOneToOneZoom}
                    className="flex items-center justify-between mb-2 px-1 text-xs cursor-pointer"
                    title="Double-click to toggle 100% zoom"
                  >
                    <span className="font-medium text-[#2B2740] flex items-center gap-1.5">
                      <Sparkles className="w-3.5 h-3.5 text-[#7052B8]" />
                      {activeSnapshot.label} &middot; {frameWidth}&times;{frameHeight}
                    </span>
                    <span className="font-mono text-[#7052B8]">
                      {activeSnapshot.summary.totalPassed}/{activeSnapshot.summary.totalMetrics}
                    </span>
                  </div>
                  <div
                    style={{ width: frameWidth, height: frameHeight }}
                    className="relative rounded-md overflow-hidden shadow-2xl ring-2 ring-[#7052B8]/60 bg-white"
                  >
                    <iframe
                      ref={afterFrameRef}
                      title="Optimized Frame"
                      srcDoc={afterHtml}
                      sandbox="allow-same-origin"
                      onLoad={() => syncScrollFrom('after')}
                      style={{ width: frameWidth, height: frameHeight }}
                      className="border-0 block bg-white"
                    />
                    {isInteractingBlocked && <div className="absolute inset-0 z-10" />}
                    {isOptimizing && selectedIter === 0 && (
                      <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden bg-[#7052B8]/[0.06]">
                        <div className="animate-proofui-shimmer absolute inset-y-0 w-1/2 bg-gradient-to-r from-transparent via-white/25 to-transparent" />
                      </div>
                    )}
                    {renderResizeHandles()}
                  </div>
                </div>
              </>
            )}
          </div>

          {/* Floating Left Panel: Iterations */}
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setLeftOpen(true)}
            className={`absolute top-3 left-3 z-20 p-2 rounded-lg bg-white/95 border border-[#CFC4EC] shadow-lg text-[#2B2740] hover:bg-[#F0EAFF] transition-all duration-200 ${
              leftOpen ? 'opacity-0 pointer-events-none scale-95' : 'opacity-100 scale-100'
            }`}
            title="Show Iterations"
          >
            <PanelLeftOpen className="w-4 h-4" />
          </button>
          <aside
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            className={`absolute top-3 left-3 bottom-3 w-[240px] z-30 rounded-xl bg-white/95 backdrop-blur border border-[#CFC4EC] shadow-2xl flex flex-col overflow-hidden transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              leftOpen
                ? 'translate-x-0 opacity-100'
                : '-translate-x-[260px] opacity-0 pointer-events-none'
            }`}
          >
              <div className="px-3 py-2 border-b border-[#E6DFF3] flex items-center justify-between">
                <span className="text-xs font-semibold text-[#2B2740]">Iterations</span>
                <button
                  type="button"
                  onClick={() => setLeftOpen(false)}
                  className="p-1 rounded hover:bg-[#F0EAFF] text-[#5E5A78]"
                  title="Collapse panel"
                >
                  <PanelLeftClose className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="p-2.5 space-y-2 overflow-y-auto flex-1">
                {result.iterations.map((it) => {
                  const isSelected = selectedIter === it.iteration;
                  const isRecommended = result.bestIteration === it.iteration;
                  const isRejected =
                    it.vlmReview?.verdict === 'reject' ||
                    Boolean(it.notes?.includes('Desktop layout now overflows at 1280px.')) ||
                    Boolean(it.notes?.startsWith('Gate '));
                  const isPendingReview =
                    isOptimizing && it.iteration > 0 && !isRecommended && !isRejected;
                  return (
                    <button
                      key={it.iteration}
                      type="button"
                      onClick={() => onSelectIter(it.iteration)}
                      className={`w-full text-left p-2.5 rounded-lg border text-xs transition-colors ${isSelected
                        ? 'bg-[#F0EAFF] border-[#7052B8]'
                        : 'bg-[#FBF9FF] border-[#E6DFF3] hover:bg-[#F3F0F8]'
                        }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="font-medium text-[#2B2740]">{it.label}</span>
                        <div className="flex items-center gap-1">
                          {approvedIter === it.iteration && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#7052B8] text-white">
                              Approved
                            </span>
                          )}
                          {isRecommended && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#CDEFE3] text-[#7052B8]">
                              Recommended
                            </span>
                          )}
                          {isRejected && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#FFDECF] text-[#9A3412]">
                              Rejected
                            </span>
                          )}
                          {isPendingReview && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-[#D1E6FF] text-[#1E4675]">
                              Pending review
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="mt-1.5 flex items-center justify-between gap-2">
                        <span className="font-mono text-sm text-[#2B2740]">
                          {it.summary.totalPassed}/{it.summary.totalMetrics}
                        </span>
                        <span
                          className={`text-[11px] font-mono font-medium px-1.5 py-0.5 rounded ${it.summary.passRate >= 80
                            ? 'text-[#7052B8] bg-[#CDEFE3]'
                            : it.summary.passRate >= 60
                              ? 'text-[#1E4675] bg-[#D1E6FF]'
                              : 'text-[#9A3412] bg-[#FFDECF]'
                            }`}
                        >
                          {it.summary.passRate}%
                        </span>
                      </div>
                    </button>
                  );
                })}
                {isOptimizing && (
                  <div className="w-full p-2.5 rounded-lg border border-[#CFC4EC] bg-[#FBF9FF] text-xs">
                    <div className="flex items-center justify-between gap-1">
                      <span className="font-medium text-[#2B2740] flex items-center gap-1.5">
                        <Loader2 className="w-3 h-3 text-[#7052B8] animate-spin shrink-0" />
                        Iteration {result.iterations.length === 1 ? 1 : result.iterations.length}
                      </span>
                      <span className="text-[10px] text-[#5E5A78]">Generating...</span>
                    </div>
                  </div>
                )}
              </div>
              <div className="p-2.5 border-t border-[#E6DFF3] space-y-1.5">
                {(() => {
                  const isPrioritiesActive = rightPanelMode === 'priorities' && rightOpen;
                  const isChecklistActive = isChecklistDrawerOpen && rightOpen;
                  return (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          const nextMode: RightPanelMode = isPrioritiesActive ? 'inspector' : 'priorities';
                          setRightPanelMode(nextMode);
                          setActiveTab('canvas');
                          setRightOpen(true);
                        }}
                        style={{ minHeight: 34 }}
                        className={`w-full py-1.5 px-2.5 rounded-xl text-[11px] font-semibold border transition-colors flex items-center justify-between gap-2 ${
                          isPrioritiesActive
                            ? 'bg-[#7052B8] text-white border-[#7052B8] shadow-sm'
                            : 'bg-[#FBF9FF] text-[#2B2740] border-[#E6DFF3] hover:bg-[#F3EEFF] hover:border-[#CBB9F7]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <ListChecks
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isPrioritiesActive ? 'text-white' : 'text-[#7052B8]'
                            }`}
                          />
                          <span>Choose Metrics</span>
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-full font-mono text-[10px] font-semibold shrink-0 ${
                            isPrioritiesActive
                              ? 'bg-white/20 text-white'
                              : 'bg-[#F0EAFF] text-[#5F43A3]'
                          }`}
                        >
                          {selectedReadyCount}/{orderedPriorityItems.length}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          const nextIsChecklist = !isChecklistActive;
                          setRightPanelMode(
                            nextIsChecklist
                              ? 'checklist'
                              : result.iterations.length === 1
                                ? 'priorities'
                                : 'inspector'
                          );
                          setActiveTab(nextIsChecklist ? 'checklist' : 'canvas');
                          setRightOpen(true);
                          if (nextIsChecklist) onOpenChecklistTab?.();
                        }}
                        style={{ minHeight: 34 }}
                        className={`w-full py-1.5 px-2.5 rounded-xl text-[11px] font-semibold border transition-colors flex items-center justify-between gap-2 ${
                          isChecklistActive
                            ? 'bg-[#7052B8] text-white border-[#7052B8] shadow-sm'
                            : 'bg-[#FBF9FF] text-[#2B2740] border-[#E6DFF3] hover:bg-[#F3EEFF] hover:border-[#CBB9F7]'
                        }`}
                      >
                        <span className="inline-flex items-center gap-1.5 truncate">
                          <ClipboardCheck
                            className={`w-3.5 h-3.5 shrink-0 ${
                              isChecklistActive ? 'text-white' : 'text-[#7052B8]'
                            }`}
                          />
                          <span>{isChecklistActive ? 'Close Checklist' : 'Checklist'}</span>
                        </span>
                        <span
                          className={`px-1.5 py-0.5 rounded-full font-mono text-[10px] font-semibold shrink-0 ${
                            isChecklistActive
                              ? 'bg-white/20 text-white'
                              : 'bg-[#F0EAFF] text-[#5F43A3]'
                          }`}
                        >
                          {activeSnapshot.summary.totalPassed}/{activeSnapshot.summary.totalMetrics}
                        </span>
                      </button>
                    </>
                  );
                })()}
              </div>
            </aside>

          {/* Live Optimization Progress Pill */}
          {isOptimizing && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
              className="absolute bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-3 px-4 py-2 rounded-full bg-white/95 backdrop-blur border border-[#7052B8]/40 shadow-2xl text-[11px] text-[#2B2740]"
            >
              <Loader2 className="w-3.5 h-3.5 text-[#7052B8] animate-spin shrink-0" />
              <span className="font-medium whitespace-nowrap">{optimizeStage.label}</span>
              <div className="w-20 h-1.5 rounded-full bg-[#F3F0F8] overflow-hidden shrink-0">
                <div
                  className="h-full bg-[#7052B8] transition-all duration-700 ease-out"
                  style={{ width: `${optimizeStage.pct}%` }}
                />
              </div>
              <span className="font-mono text-[10px] text-[#5E5A78] shrink-0">
                {optimizeElapsedSec}s
              </span>
            </div>
          )}

          {/* One-time dismissible onboarding tip */}
          {!isOptimizing && showOnboardingTip && (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              onWheel={(e) => e.stopPropagation()}
              className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2.5 px-3.5 py-1.5 rounded-full bg-white/95 backdrop-blur border border-[#CFC4EC] shadow-xl text-[11px] text-[#2B2740]"
            >
              <span>Drag outside frame to pan &middot; Ctrl+Scroll to zoom &middot; Drag edge to resize</span>
              <button
                type="button"
                onClick={dismissOnboardingTip}
                className="px-2 py-0.5 rounded-full bg-[#5B5470] hover:bg-[#E6DCFF] text-[10px] font-medium text-white"
              >
                Got it
              </button>
            </div>
          )}

          {/* Floating Right Panel: Designer-Friendly Inspector / Half-Screen Checklist */}
          <button
            type="button"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={() => setRightOpen(true)}
            className={`absolute top-3 right-3 z-20 p-2 rounded-lg bg-white/95 border border-[#CFC4EC] shadow-lg text-[#2B2740] hover:bg-[#F0EAFF] transition-all duration-200 ${
              rightOpen ? 'opacity-0 pointer-events-none scale-95' : 'opacity-100 scale-100'
            }`}
            title="Show Inspector"
          >
            <PanelRightOpen className="w-4 h-4" />
          </button>
          <aside
            onPointerDown={(e) => e.stopPropagation()}
            onWheel={(e) => e.stopPropagation()}
            style={{
              width:
                rightPanelMode === 'checklist'
                  ? 'clamp(420px, 50vw, 720px)'
                  : rightPanelMode === 'priorities'
                    ? '310px'
                    : '280px',
            }}
            className={`absolute top-3 right-3 bottom-3 z-30 rounded-xl bg-white/95 backdrop-blur border border-[#CFC4EC] shadow-2xl flex flex-col overflow-hidden transition-[width,transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
              rightOpen
                ? 'translate-x-0 opacity-100'
                : 'translate-x-full opacity-0 pointer-events-none'
            }`}
          >
              <div className="px-3 py-2 border-b border-[#E6DFF3] flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-[#2B2740]">
                  {rightPanelMode === 'checklist'
                    ? `Checklist (${activeSnapshot.summary.totalPassed}/${activeSnapshot.summary.totalMetrics})`
                    : rightPanelMode === 'priorities'
                      ? `Choose Metrics (${orderedPriorityItems.length})`
                      : 'Design Inspector'}
                </span>
                <button
                  type="button"
                  onClick={() => setRightOpen(false)}
                  className="p-1 rounded hover:bg-[#F0EAFF] text-[#5E5A78]"
                  title="Collapse panel"
                >
                  <PanelRightClose className="w-3.5 h-3.5" />
                </button>
              </div>
              {rightPanelMode === 'priorities' ? (
                <div className="flex flex-col flex-1 min-h-0 text-xs select-text">
                  <div className="p-3 border-b border-[#E6DFF3] space-y-2.5 bg-[#F8F5FF]">
                    <div className="flex items-center justify-between gap-2">
                      <label className="text-[11px] text-[#5E5A78] flex items-center gap-1.5">
                        <span>Max rounds</span>
                        <input
                          type="number"
                          min={1}
                          value={maxIterations}
                          onChange={(e) => {
                            const val = Number.parseInt(e.target.value, 10);
                            if (Number.isFinite(val) && val >= 1) {
                              onMaxIterationsChange(val);
                            }
                          }}
                          disabled={isOptimizing}
                          className="h-6 w-14 px-2 rounded bg-[#F3F0F8] border border-[#CFC4EC] text-[#2B2740] text-[11px] font-mono"
                        />
                      </label>
                      <span className="text-[10px] font-mono text-[#5E5A78]">
                        {selectedReadyCount} selected
                      </span>
                    </div>
                    {onCustomPromptChange && (
                      <div className="space-y-1">
                        <label
                          htmlFor="studio-custom-prompt"
                          className="block text-[10px] font-medium text-[#5E5A78]"
                        >
                          Custom Prompt (optional)
                        </label>
                        <textarea
                          id="studio-custom-prompt"
                          rows={2}
                          value={customPrompt}
                          onChange={(e) => onCustomPromptChange(e.target.value)}
                          disabled={isOptimizing}
                          placeholder="e.g., Keep brand blue #006ce4, preserve card grid..."
                          className="w-full px-2.5 py-1.5 rounded-md bg-[#F3F0F8] border border-[#CFC4EC] focus:border-[#7052B8] focus:outline-none text-[11px] text-[#2B2740] placeholder:text-[#5E5A78] resize-y disabled:opacity-50"
                        />
                      </div>
                    )}
                    <div ref={optimizeMenuRef} className="relative">
                      <div className="flex w-full h-8 rounded-lg overflow-hidden bg-[#7052B8]">
                        <button
                          type="button"
                          onClick={() => {
                            setOptimizeMenuOpen(false);
                            onRunOptimization();
                          }}
                          disabled={isOptimizing || selectedReadyCount === 0}
                          className="flex-1 px-3 hover:bg-[#5F43A3] disabled:opacity-50 disabled:cursor-not-allowed text-white font-medium text-[11px] flex items-center justify-center gap-1.5 transition-colors"
                        >
                          {isOptimizing ? (
                            <>
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                              {isRedesigning ? 'Redesigning HTML...' : 'Optimizing...'}
                            </>
                          ) : (
                            <>
                              <Sparkles className="w-3.5 h-3.5" />
                              Run Optimization ({selectedReadyCount})
                            </>
                          )}
                        </button>
                        {onRunRedesign && (
                          <button
                            type="button"
                            onClick={() => setOptimizeMenuOpen((prev) => !prev)}
                            disabled={isOptimizing}
                            aria-haspopup="menu"
                            aria-expanded={optimizeMenuOpen}
                            title="More optimization modes"
                            className="w-8 border-l border-black/20 hover:bg-[#5F43A3] disabled:opacity-50 disabled:cursor-not-allowed text-white flex items-center justify-center transition-colors shrink-0"
                          >
                            <ChevronDown
                              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                                optimizeMenuOpen ? 'rotate-180' : ''
                              }`}
                            />
                          </button>
                        )}
                      </div>
                      {optimizeMenuOpen && onRunRedesign && (
                        <div
                          role="menu"
                          className="absolute right-0 left-0 mt-1.5 z-40 rounded-lg bg-white border border-[#CFC4EC] shadow-2xl p-1 space-y-0.5"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            disabled={isOptimizing || selectedReadyCount === 0}
                            onClick={() => {
                              setOptimizeMenuOpen(false);
                              onRunOptimization();
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-[#F0EAFF] disabled:opacity-40 transition-colors"
                          >
                            <div className="text-[11px] font-medium text-[#2B2740]">
                              Run Optimization ({selectedReadyCount})
                            </div>
                            <div className="text-[10px] text-[#5E5A78]">
                              Safe CSS &amp; attribute patch (keeps layout)
                            </div>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            disabled={isOptimizing}
                            onClick={() => {
                              setOptimizeMenuOpen(false);
                              onRunRedesign();
                            }}
                            className="w-full text-left px-2.5 py-1.5 rounded-md hover:bg-[#F0EAFF] disabled:opacity-40 transition-colors"
                          >
                            <div className="text-[11px] font-medium text-[#2B2740]">
                              Full Redesign (AI HTML)
                            </div>
                            <div className="text-[10px] text-[#5E5A78]">
                              Rewrites full HTML/CSS (may alter layout)
                            </div>
                          </button>
                        </div>
                      )}
                    </div>
                    {selectedReviewCount > 0 && (
                      <div className="p-2 rounded-lg bg-[#D1E6FF]/60 border border-[#9EC5FA] text-[10px] text-[#1E4675] leading-snug">
                        {selectedReviewCount} review item(s) require confirmation before fixing.
                      </div>
                    )}
                  </div>
                  <div className="p-2.5 space-y-1.5 overflow-y-auto flex-1">
                    {orderedPriorityItems.length === 0 ? (
                      <div className="p-4 rounded-lg bg-[#FBF9FF] border border-[#E6DFF3] text-center text-[#5E5A78] text-[11px]">
                        All metrics passed on baseline.
                      </div>
                    ) : (
                      orderedPriorityItems.map((item, idx) => {
                        const isNeedsReview = item.status === 'needsReview';
                        const isReviewed = reviewedMetricIds.has(item.id);
                        const isSelected = selectedMetricIds.has(item.id);
                        const isHighlighted = highlightedMetricId === item.id;
                        const canSelect = !isNeedsReview || isReviewed;
                        const isDragging = dragState?.id === item.id;
                        return (
                          <div
                            key={item.id}
                            ref={(el) => {
                              priorityItemRefs.current[item.id] = el;
                            }}
                            onPointerDown={(e) => {
                              if (isOptimizing || e.button !== 0) return;
                              const target = e.target as HTMLElement;
                              if (target.closest('input, [data-no-drag="true"]')) return;
                              e.stopPropagation();
                              const id = item.id;
                              dragSessionRef.current = {
                                id,
                                startY: e.clientY,
                                lastY: e.clientY,
                                offsetY: 0,
                                hasDragged: false,
                              };

                              const orderedIds = orderedPriorityItems.map((m) => m.id);
                              let currentIds = [...orderedIds];

                              const onMove = (ev: PointerEvent) => {
                                const session = dragSessionRef.current;
                                if (!session) return;
                                if (!session.hasDragged && Math.abs(ev.clientY - session.startY) < 4) {
                                  return;
                                }
                                if (!session.hasDragged) {
                                  session.hasDragged = true;
                                  suppressMetricClickRef.current = session.id;
                                }
                                const dy = ev.clientY - session.lastY;
                                session.lastY = ev.clientY;
                                session.offsetY += dy;

                                const curIdx = currentIds.indexOf(session.id);
                                if (curIdx > 0) {
                                  const prevId = currentIds[curIdx - 1];
                                  const prevEl = priorityItemRefs.current[prevId];
                                  if (prevEl) {
                                    const prevRect = prevEl.getBoundingClientRect();
                                    if (ev.clientY < prevRect.top + prevRect.height * 0.55) {
                                      onReorderPriority(session.id, prevId);
                                      const copy = [...currentIds];
                                      const [m] = copy.splice(curIdx, 1);
                                      copy.splice(curIdx - 1, 0, m);
                                      currentIds = copy;
                                      session.offsetY += prevRect.height + 6;
                                    }
                                  }
                                }
                                if (curIdx !== -1 && curIdx < currentIds.length - 1) {
                                  const nextId = currentIds[curIdx + 1];
                                  const nextEl = priorityItemRefs.current[nextId];
                                  if (nextEl) {
                                    const nextRect = nextEl.getBoundingClientRect();
                                    if (ev.clientY > nextRect.top + nextRect.height * 0.45) {
                                      onReorderPriority(session.id, nextId);
                                      const copy = [...currentIds];
                                      const [m] = copy.splice(curIdx, 1);
                                      copy.splice(curIdx + 1, 0, m);
                                      currentIds = copy;
                                      session.offsetY -= nextRect.height + 6;
                                    }
                                  }
                                }

                                setDragState({ id: session.id, offsetY: session.offsetY });
                              };

                              const onUp = () => {
                                window.removeEventListener('pointermove', onMove);
                                window.removeEventListener('pointerup', onUp);
                                window.removeEventListener('pointercancel', onUp);
                                dragSessionRef.current = null;
                                setDragState(null);
                                if (suppressMetricClickRef.current) {
                                  window.setTimeout(() => {
                                    suppressMetricClickRef.current = null;
                                  }, 0);
                                }
                              };

                              window.addEventListener('pointermove', onMove);
                              window.addEventListener('pointerup', onUp);
                              window.addEventListener('pointercancel', onUp);
                            }}
                            style={
                              isDragging
                                ? {
                                    transform: `translate3d(0, ${dragState.offsetY}px, 0) scale(1.015)`,
                                    zIndex: 20,
                                    position: 'relative',
                                  }
                                : undefined
                            }
                            className={`p-2 rounded-lg border touch-none select-none ${
                              isDragging
                                ? 'bg-[#F3F0F8] border-[#7052B8] shadow-xl cursor-grabbing'
                                : `transition-all duration-150 ease-out ${
                                    isOptimizing ? '' : 'cursor-grab'
                                  } ${
                                    isHighlighted
                                      ? 'bg-[#F0EAFF] border-[#7052B8]'
                                      : isSelected
                                        ? 'bg-[#FBF9FF] border-[#CFC4EC]'
                                        : 'bg-[#FBF9FF] border-[#E6DFF3] opacity-75'
                                  }`
                            }`}
                          >
                            <div className="flex items-start gap-2">
                              <input
                                type="checkbox"
                                checked={isSelected}
                                disabled={!canSelect || isOptimizing}
                                onPointerDown={(e) => e.stopPropagation()}
                                onChange={() => onToggleMetric(item.id)}
                                className="mt-0.5 rounded border-[#CBB9F7] bg-[#F3F0F8] accent-[#7052B8] cursor-pointer disabled:opacity-40"
                                title={
                                  canSelect
                                    ? 'Include in auto-fix'
                                    : 'Confirm needsReview item before selecting'
                                }
                              />
                              <button
                                type="button"
                                onClick={() => {
                                  if (suppressMetricClickRef.current === item.id) return;
                                  setHighlightedMetricId((prev) => (prev === item.id ? null : item.id));
                                }}
                                className="flex-1 min-w-0 text-left cursor-inherit"
                                title="Click to highlight, or drag to reorder"
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="font-medium text-[11px] text-[#2B2740] truncate">
                                    #{idx + 1} {item.title}
                                  </span>
                                  <div className="flex items-center gap-1 shrink-0">
                                    <span
                                      className={`text-[9px] px-1.5 py-0.5 rounded font-medium ${
                                        isNeedsReview
                                          ? 'bg-[#D1E6FF] text-[#1E4675]'
                                          : 'bg-[#FFDECF] text-[#9A3412]'
                                      }`}
                                    >
                                      {isNeedsReview ? 'Review' : 'Fail'}
                                    </span>
                                    <span className="text-[10px] font-mono text-[#5E5A78]">
                                      {item.priority}
                                    </span>
                                  </div>
                                </div>
                                <div className="text-[10px] text-[#5E5A78] mt-0.5 line-clamp-2">
                                  {item.measuredSummary}
                                </div>
                              </button>
                              <span
                                className={`mt-0.5 text-[#5E5A78] shrink-0 ${
                                  isOptimizing
                                    ? 'opacity-30'
                                    : isDragging
                                      ? 'text-[#7052B8]'
                                      : 'hover:text-[#2B2740]'
                                }`}
                                title="Drag anywhere on card to reorder priority"
                              >
                                <GripVertical className="w-3.5 h-3.5" />
                              </span>
                            </div>
                            {isNeedsReview && (
                              <div className="mt-1.5 pl-5 flex items-center justify-between gap-2">
                                {isReviewed ? (
                                  <span className="text-[10px] text-[#7052B8]">Confirmed for fix</span>
                                ) : (
                                  <button
                                    type="button"
                                    data-no-drag="true"
                                    onClick={() => onConfirmNeedsReview(item.id)}
                                    className="px-2 py-0.5 rounded bg-[#D1E6FF] hover:bg-[#B8D7FF] border border-[#9EC5FA] text-[#1E4675] text-[10px] font-medium"
                                  >
                                    Confirm for fix
                                  </button>
                                )}
                              </div>
                            )}
                          </div>
                        );
                      })
                    )}
                  </div>
                </div>
              ) : isChecklistDrawerOpen ? (
                <div className="p-3.5 space-y-4 overflow-y-auto flex-1 text-xs select-text">
                  <div className="grid grid-cols-3 gap-2">
                    <div className="p-2.5 rounded-lg bg-[#FBF9FF] border border-[#E6DFF3]">
                      <div className="text-[10px] text-[#5E5A78]">Passed</div>
                      <div className="text-lg font-semibold text-[#7052B8]">
                        {activeSnapshot.summary.totalPassed}/{activeSnapshot.summary.totalMetrics}
                      </div>
                      <div className="text-[10px] text-[#5E5A78]">{activeSnapshot.summary.passRate}%</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#FBF9FF] border border-[#E6DFF3]">
                      <div className="text-[10px] text-[#5E5A78]">Needs Fix</div>
                      <div className="text-lg font-semibold text-[#B42318]">
                        {activeSnapshot.summary.totalFailed}
                      </div>
                      <div className="text-[10px] text-[#5E5A78]">Click to highlight</div>
                    </div>
                    <div className="p-2.5 rounded-lg bg-[#FBF9FF] border border-[#E6DFF3]">
                      <div className="text-[10px] text-[#5E5A78]">Needs Review</div>
                      <div className="text-lg font-semibold text-[#1E4675]">
                        {activeSnapshot.summary.totalNeedsReview}
                      </div>
                      <div className="text-[10px] text-[#5E5A78]">Manual check</div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    {(['ux', 'ui'] as const).map((group) => {
                      const groupSummary = group === 'ux' ? activeSnapshot.summary.ux : activeSnapshot.summary.ui;
                      const pillars = activeSnapshot.summary.pillars.filter((p) => p.group === group);
                      return (
                        <div key={group} className="space-y-2.5">
                          <h3 className="text-xs font-semibold text-[#2B2740] px-0.5">
                            {group === 'ux' ? 'UX' : 'UI'} ({groupSummary.passed}/{groupSummary.total})
                          </h3>
                          {pillars.map((pillar: ChecklistPillarSummary) => {
                            const pct = pillar.total > 0 ? Math.round((pillar.passed / pillar.total) * 100) : 0;
                            return (
                              <div key={pillar.id} className="rounded-lg bg-[#FBF9FF] border border-[#E6DFF3] p-2.5 space-y-2">
                                <div className="flex items-center justify-between">
                                  <span className="font-medium text-[#2B2740] text-[11px]">{pillar.label}</span>
                                  <span className="text-[10px] font-mono text-[#7052B8]">
                                    {pillar.passed}/{pillar.total}
                                  </span>
                                </div>
                                <div className="h-1 w-full rounded-full bg-[#F0EAFF] overflow-hidden">
                                  <div className="h-full bg-[#7052B8]" style={{ width: `${pct}%` }} />
                                </div>
                                <div className="space-y-1">
                                  {pillar.items.map((item) => {
                                    const isHighlighted = highlightedMetricId === item.id;
                                    const isClickable = item.status !== 'notApplicable';
                                    return (
                                      <button
                                        key={item.id}
                                        type="button"
                                        disabled={!isClickable}
                                        onClick={() => {
                                          setHighlightedMetricId((prev) => (prev === item.id ? null : item.id));
                                          if (item.id === 'reflow') selectViewportPreset('mobile');
                                        }}
                                        className={`w-full text-left flex items-start gap-2 p-1.5 rounded border text-[11px] transition-colors ${
                                          isHighlighted
                                            ? 'bg-[#F0EAFF] border-[#7052B8]'
                                            : item.status === 'notApplicable'
                                              ? 'bg-[#F0EAFF] border-transparent opacity-55 cursor-default'
                                              : 'bg-[#F0EAFF] border-[#E6DFF3] hover:bg-[#F3F0F8]'
                                        }`}
                                      >
                                        <ChecklistStatusIcon status={item.status} />
                                        <div className="min-w-0 flex-1">
                                          <div className="flex items-center justify-between gap-1">
                                            <span className="font-medium text-[#2B2740] truncate">{item.title}</span>
                                            <span className="text-[9px] font-mono text-[#5E5A78] shrink-0">
                                              {item.status === 'notApplicable' ? 'N/A' : item.priority}
                                            </span>
                                          </div>
                                          <div className="text-[10px] text-[#5E5A78] line-clamp-2">
                                            {item.measuredSummary}
                                          </div>
                                        </div>
                                      </button>
                                    );
                                  })}
                                </div>
                              </div>
                            );
                          })}
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : (
              <div className="p-3 space-y-3 overflow-y-auto flex-1 text-xs">
                {/* Decision-First Summary */}
                <div className="p-2.5 rounded-lg bg-[#FBF9FF] border border-[#E6DFF3] space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[#2B2740]">{activeSnapshot.label}</span>
                    <span className="font-mono text-[#7052B8]">
                      {activeSnapshot.summary.totalPassed}/{activeSnapshot.summary.totalMetrics} passed
                    </span>
                  </div>

                  {/* Clickable resolved checks styled consistently with Needs Fix / Needs Review */}
                  {activeSnapshot.resolvedIds.length > 0 && (
                    <div className="space-y-1.5">
                      <div className="text-[11px] font-medium text-[#7052B8] flex items-center gap-1">
                        <CheckCircle2 className="w-3.5 h-3.5 text-[#7052B8]" />
                        Fixed ({activeSnapshot.resolvedIds.length})
                      </div>
                      <div className="space-y-1">
                        {activeSnapshot.resolvedIds.map((id) => {
                          const item = activeSnapshot.summary.items.find((i) => i.id === id);
                          const cleanTitle = (item?.title || metricTitleMap.get(id) || id).replace(/\s*\(320px\)$/i, '');
                          const isHighlighted = highlightedMetricId === id;
                          return (
                            <button
                              key={id}
                              type="button"
                              onClick={() => {
                                setHighlightedMetricId((prev) => (prev === id ? null : id));
                                if (id === 'reflow') {
                                  selectViewportPreset('mobile');
                                }
                              }}
                              className={`w-full text-left p-2 rounded-lg border text-[11px] transition-colors ${
                                isHighlighted
                                  ? 'bg-[#F0EAFF] border-[#7052B8]'
                                  : 'bg-white/80 border-[#E6DFF3] hover:bg-[#F3F0F8]'
                              }`}
                            >
                              <div className="flex items-center justify-between gap-1.5">
                                <span className="font-medium text-[#2B2740] truncate">{cleanTitle}</span>
                                {item?.priority && (
                                  <span className="text-[10px] font-mono text-[#5E5A78] shrink-0">
                                    {item.priority}
                                  </span>
                                )}
                              </div>
                              {item?.measuredSummary && (
                                <div className="text-[10px] text-[#5E5A78] mt-0.5 line-clamp-2">
                                  {item.measuredSummary}
                                </div>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {activeSnapshot.vlmReview && (() => {
                    const vr = activeSnapshot.vlmReview;
                    const sentences = vr.critique.match(/[^.!?]+[.!?]+/g) || [vr.critique];
                    let shortTakeaway = sentences[0].trim();
                    if (sentences[1] && shortTakeaway.length + sentences[1].trim().length + 1 <= 150) {
                      shortTakeaway = `${shortTakeaway} ${sentences[1].trim()}`;
                    }
                    return (
                      <div
                        className={`p-2 rounded border text-[11px] space-y-1 ${
                          vr.verdict === 'approve'
                            ? 'bg-[#E6DCFF]/60 border-[#7052B8]/30 text-[#2B2740]'
                            : vr.verdict === 'warn'
                              ? 'bg-[#D1E6FF]/60 border-[#9EC5FA] text-[#1E4675]'
                              : vr.verdict === 'reject'
                                ? 'bg-[#FFDECF]/60 border-rose-500/30 text-[#7D2E1D]'
                                : 'bg-[#F3F0F8] border-[#CFC4EC] text-[#2B2740]'
                        }`}
                      >
                        <div className="font-medium text-[#2B2740]">
                          {vr.verdict === 'approve'
                            ? 'Visual review passed'
                            : vr.verdict === 'warn'
                              ? 'Visual review: Needs review'
                              : vr.verdict === 'reject'
                                ? 'Visual review failed'
                                : 'Visual review unavailable'}
                        </div>
                        <div className="text-[11px] opacity-90 leading-snug select-text">
                          {shortTakeaway}
                        </div>
                        <details className="pt-0.5">
                          <summary className="cursor-pointer text-[10px] text-[#5E5A78] hover:text-[#2B2740]">
                            Review details
                          </summary>
                          <div className="mt-1.5 space-y-1 text-[10px] text-[#5E5A78] border-t border-[#E6DFF3] pt-1.5 select-text">
                            <div className="font-mono">
                              {vr.visualScore !== undefined
                                ? `Visual ${vr.visualScore}/5 · ${vr.semanticPass ? 'Semantic OK' : 'Semantic Issue'}`
                                : 'No VLM score'}
                              {' · '}
                              {vr.guardPassed !== false ? 'Guard passed' : 'Guard failed'}
                              {vr.viewportEvaluated ? ` · ${vr.viewportEvaluated}` : ''}
                            </div>
                            <p className="leading-relaxed">{vr.critique}</p>
                            {activeSnapshot.notes && (
                              <p className="leading-relaxed text-[#5E5A78]">Patch note: {activeSnapshot.notes}</p>
                            )}
                          </div>
                        </details>
                      </div>
                    );
                  })()}

                  {savedApprovalInfo && (
                    <div className="text-[11px] text-[#7052B8] pt-0.5">
                      Saved: {savedApprovalInfo.label} ({savedApprovalInfo.score})
                    </div>
                  )}
                </div>

                {/* Split Remaining Issues: Must Fix (Fail) vs Needs Review */}
                {remainingIssues.length === 0 ? (
                  <div className="text-[11px] text-[#7052B8]">All applicable metrics passed!</div>
                ) : (
                  <div className="space-y-3">
                    {failIssues.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-[#9A3412] flex items-center gap-1">
                          <XCircle className="w-3.5 h-3.5 text-[#B42318]" />
                          Needs Fix ({failIssues.length})
                        </div>
                        <div className="space-y-1">
                          {failIssues.map((item) => {
                            const isActive = highlightedMetricId === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => setHighlightedMetricId((prev) => (prev === item.id ? null : item.id))}
                                className={`w-full text-left p-2 rounded-lg border text-[11px] transition-colors ${isActive
                                  ? 'bg-[#F0EAFF] border-[#7052B8]'
                                  : 'bg-[#FBF9FF] border-[#E6DFF3] hover:bg-[#F3F0F8]'
                                  }`}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="font-medium text-[#2B2740] truncate">{item.title}</span>
                                  <span className="text-[10px] font-mono text-[#5E5A78] shrink-0">
                                    {item.priority}
                                  </span>
                                </div>
                                <div className="text-[10px] text-[#5E5A78] mt-0.5 line-clamp-2">
                                  {item.measuredSummary}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {reviewIssues.length > 0 && (
                      <div className="space-y-1.5">
                        <div className="text-[11px] font-medium text-[#1E4675] flex items-center gap-1">
                          <AlertTriangle className="w-3.5 h-3.5 text-[#1E4675]" />
                          Needs Review ({reviewIssues.length})
                        </div>
                        <div className="space-y-1">
                          {reviewIssues.map((item) => {
                            const isActive = highlightedMetricId === item.id;
                            return (
                              <button
                                key={item.id}
                                type="button"
                                onClick={() => setHighlightedMetricId((prev) => (prev === item.id ? null : item.id))}
                                className={`w-full text-left p-2 rounded-lg border text-[11px] transition-colors ${isActive
                                  ? 'bg-[#F0EAFF] border-[#7052B8]'
                                  : 'bg-[#FBF9FF] border-[#E6DFF3] hover:bg-[#F3F0F8]'
                                  }`}
                              >
                                <div className="flex items-center justify-between gap-1.5">
                                  <span className="font-medium text-[#2B2740] truncate">{item.title}</span>
                                  <span className="text-[10px] font-mono text-[#5E5A78] shrink-0">
                                    {item.priority}
                                  </span>
                                </div>
                                <div className="text-[10px] text-[#5E5A78] mt-0.5 line-clamp-2">
                                  {item.measuredSummary}
                                </div>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {/* Selected Highlight Details */}
                {highlightedItem && (
                  <div className="p-2.5 rounded-lg bg-[#FBF9FF] border border-[#7052B8]/40 space-y-1">
                    <div className="font-medium text-[#2B2740] flex items-center gap-1">
                      <Maximize2 className="w-3 h-3 text-[#7052B8]" />
                      {highlightedItem.title}
                    </div>
                    <div className="text-[11px] text-[#2B2740]">{highlightedItem.recommendation}</div>
                    {highlightedItem.samples.length > 0 && (
                      <div className="text-[10px] font-mono text-[#5E5A78] whitespace-pre-wrap select-text">
                        {highlightedItem.samples.join('\n')}
                      </div>
                    )}
                  </div>
                )}

                {/* Technical JSON Patch collapsed by default */}
                {activeSnapshot.appliedPatch && (
                  <details className="pt-1 border-t border-[#E6DFF3]">
                    <summary className="cursor-pointer text-[11px] text-[#5E5A78] hover:text-[#2B2740]">
                      View Technical Patch (JSON)
                    </summary>
                    <pre className="mt-2 p-2 rounded-lg bg-[#F3F0F8] border border-[#E6DFF3] text-[10px] font-mono text-[#2B2740] overflow-x-auto max-h-[220px] whitespace-pre-wrap select-text">
                      {JSON.stringify(activeSnapshot.appliedPatch, null, 2)}
                    </pre>
                  </details>
                )}
              </div>
              )}
            </aside>
        </div>

        {/* Error Toast in Studio */}
        {error && (
          <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-3.5 py-2 rounded-full bg-[#FFDECF] border border-rose-500/50 shadow-2xl text-xs text-[#7D2E1D] max-w-[90vw]">
            <XCircle className="w-4 h-4 text-[#B42318] shrink-0" />
            <span className="truncate">{error}</span>
            {onClearError && (
              <button
                type="button"
                onClick={onClearError}
                className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[#9A3412] hover:text-[#2B2740] hover:bg-[#F0EAFF] shrink-0"
                aria-label="Dismiss error"
              >
                <X className="w-3 h-3" />
              </button>
            )}
          </div>
        )}

        {/* Post-Approve Action Toast */}
        {showApproveBanner && (
          <div className="fixed bottom-4 left-1/2 -translate-x-1/2 z-50 flex flex-wrap items-center gap-2 px-3.5 py-2 rounded-full bg-white border border-[#7052B8]/40 shadow-2xl text-xs text-[#2B2740]">
            <span className="inline-flex items-center gap-1.5 font-medium text-[#2B2740]">
              <CheckCircle2 className="w-3.5 h-3.5 text-[#7052B8]" />
              Approved {activeSnapshot.label} ({activeSnapshot.summary.totalPassed}/{activeSnapshot.summary.totalMetrics})
            </span>
            {typeof batchApprovedCount === 'number' && typeof batchTotalCount === 'number' && batchTotalCount > 1 && (
              <span className="text-[11px] text-[#5E5A78]">
                &middot; {batchApprovedCount}/{batchTotalCount} pages
              </span>
            )}
            <div className="h-3.5 w-px bg-[#E6DFF3] mx-0.5" />
            {onDownloadHtml && (
              <button
                type="button"
                onClick={onDownloadHtml}
                className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-[#F0EAFF] hover:bg-[#E6DCFF] text-[11px] font-medium text-[#2B2740] transition-colors"
              >
                <Download className="w-3 h-3" />
                Download HTML
              </button>
            )}
            {nextBatchPage && onNextBatchPage && (
              <button
                type="button"
                onClick={onNextBatchPage}
                className="inline-flex items-center gap-1 h-6 px-3 rounded-full bg-[#7052B8] hover:bg-[#5F43A3] text-[11px] font-medium text-white transition-colors"
              >
                Next: {nextBatchPage.page}
                <ArrowRight className="w-3 h-3" />
              </button>
            )}
            {typeof batchTotalCount === 'number' && batchTotalCount > 1 && (
              <button
                type="button"
                onClick={onBackToInput}
                className="inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-[#F0EAFF] hover:bg-[#E6DCFF] text-[11px] font-medium text-[#2B2740] transition-colors"
              >
                Batch Overview
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowApproveBanner(false)}
              className="inline-flex items-center justify-center w-5 h-5 rounded-full text-[#5E5A78] hover:text-[#2B2740] hover:bg-[#F0EAFF] transition-colors"
              title="Dismiss"
              aria-label="Dismiss"
            >
              <X className="w-3 h-3" />
            </button>
          </div>
        )}
    </div>
  );
}

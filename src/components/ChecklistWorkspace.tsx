'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  ArrowUpDown,
  BarChart3,
  Check,
  CheckCircle2,
  ChevronDown,
  Code2,
  Copy,
  CopyPlus,
  Download,
  Eye,
  FileText,
  FolderUp,
  Home,
  Layers,
  Link2,
  Loader2,
  Maximize2,
  MinusCircle,
  MoreHorizontal,
  PanelLeftClose,
  PanelLeftOpen,
  Pencil,
  Pin,
  PinOff,
  Play,
  Plus,
  RotateCcw,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
  XCircle,
} from 'lucide-react';
import { buildBatchAuditReport } from '@/lib/checklist/aggregator';
import { formatPageDisplayTitle, formatProjectDisplayName } from '@/lib/checklist/page-title';
import { idbLoadRecentProjects, idbSaveRecentProjects } from '@/lib/checklist/project-storage';
import { fetchWithRateLimitRetry, sleep } from '@/lib/checklist/rate-limit';
import { buildPilotFixturesBundle } from '@/fixtures/pilot-static-html';
import {
  StudioCanvas,
  type CanvasCompareMode,
  type CanvasViewportPreset,
} from './StudioCanvas';
import type {
  AutoIterationResult,
  BatchAuditReport,
  BatchPageAuditResult,
  ChecklistItemResult,
  ChecklistStatus,
  IterationSnapshot,
  StopReason,
} from '@/lib/checklist/types';

interface SavedProjectRecord {
  id: string;
  name: string;
  selectedPage: string;
  pageCount?: number;
  pinned?: boolean;
  trashedAt?: string;
  updatedAt: string;
  htmlInput: string;
  result: AutoIterationResult;
  batchReport?: BatchAuditReport | null;
  batchApprovals?: Record<string, { label: string; score: string; passRate: number }>;
  approvedIter: number | null;
  productGoal: string;
  brandKeywords?: string;
  themeColors?: Array<{ hex: string; role: string }>;
  targetAudience: string;
  additionalContext: string;
}

const RECENT_PROJECTS_STORAGE_KEY = 'proofui_recent_projects_v1';
const ACTIVE_SESSION_STORAGE_KEY = 'proofui_active_session_v1';

interface ChecklistWorkspaceProps {
  initialHtml?: string;
  baselinePages?: string[];
  baselineDir?: string;
}

function StatusIcon({ status }: { status: ChecklistStatus }) {
  if (status === 'pass') return <CheckCircle2 className="w-4 h-4 text-[#7052B8] shrink-0" />;
  if (status === 'fail') return <XCircle className="w-4 h-4 text-[#B42318] shrink-0" />;
  if (status === 'needsReview') return <AlertTriangle className="w-4 h-4 text-[#1E4675] shrink-0" />;
  return <MinusCircle className="w-4 h-4 text-[#5E5A78] shrink-0" />;
}

function formatStopReason(reason: StopReason): string {
  switch (reason) {
    case 'audit_only':
      return 'Baseline audit complete';
    case 'all_passed':
      return 'All checks passed';
    case 'targets_passed':
      return 'Selected targets passed';
    case 'no_improvement':
      return 'Stopped (no further improvement)';
    case 'max_iterations':
      return 'Max iterations reached';
  }
}

function injectHighlightCss(html: string, selectors: string[]): string {
  const valid = selectors
    .map((s) => s.trim())
    .filter((s) => s.length > 0 && !s.startsWith('missing '));
  if (valid.length === 0) return html;
  const css = valid
    .map((s) => `${s} { outline: 3px solid #f43f5e !important; outline-offset: 2px !important; }`)
    .join('\n');
  const tag = `<style data-proofui-highlight="true">${css}</style>`;
  if (/<\/head>/i.test(html)) return html.replace(/<\/head>/i, `${tag}\n</head>`);
  return `${tag}\n${html}`;
}

function ScaledIframePreview({
  title,
  html,
  viewport,
  zoom = 'fit',
  heightPx = 540,
  iframeRef,
}: {
  title: string;
  html: string;
  viewport: 'desktop' | 'tablet' | 'mobile375' | 'mobile320';
  zoom?: 'fit' | 'actual';
  heightPx?: number;
  iframeRef?: React.RefObject<HTMLIFrameElement | null>;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState<number>(720);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  if (viewport === 'mobile320' || viewport === 'mobile375') {
    const mobileWidth = viewport === 'mobile320' ? 320 : 375;
    return (
      <div ref={containerRef} className="w-full flex justify-center bg-[#FBF9FF] overflow-auto">
        <iframe
          ref={iframeRef}
          title={title}
          srcDoc={html}
          sandbox="allow-same-origin"
          style={{ width: mobileWidth, height: heightPx }}
          className="bg-white border-0 shrink-0"
        />
      </div>
    );
  }

  const targetWidth = viewport === 'tablet' ? 768 : 1280;
  if (zoom === 'actual') {
    return (
      <div ref={containerRef} style={{ height: heightPx }} className="w-full overflow-auto bg-white">
        <iframe
          ref={iframeRef}
          title={title}
          srcDoc={html}
          sandbox="allow-same-origin"
          style={{ width: targetWidth, height: heightPx }}
          className="bg-white border-0 block"
        />
      </div>
    );
  }

  const scale = Math.min(1, containerWidth / targetWidth);
  const innerHeight = Math.round(heightPx / scale);

  return (
    <div
      ref={containerRef}
      style={{ height: heightPx }}
      className="w-full overflow-hidden bg-white relative"
    >
      <iframe
        ref={iframeRef}
        title={title}
        srcDoc={html}
        sandbox="allow-same-origin"
        style={{
          width: targetWidth,
          height: innerHeight,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
        className="bg-white border-0 block"
      />
    </div>
  );
}

function ProjectPreviewThumbnail({
  title,
  html,
}: {
  title: string;
  html: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerWidth, setContainerWidth] = useState<number>(300);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const update = () => {
      if (el.clientWidth > 0) setContainerWidth(el.clientWidth);
    };
    update();
    const obs = new ResizeObserver(update);
    obs.observe(el);
    return () => obs.disconnect();
  }, []);

  const scale = (containerWidth + 2) / 1280;
  return (
    <div
      ref={containerRef}
      className="relative aspect-[16/10] w-full bg-white border-b border-[#E6DFF3] rounded-t-2xl overflow-hidden"
    >
      <iframe
        title={title}
        srcDoc={html}
        sandbox="allow-same-origin"
        scrolling="no"
        className="pointer-events-none border-0 bg-white origin-top-left block overflow-hidden"
        style={{
          width: '1280px',
          height: '804px',
          transform: `scale(${scale})`,
        }}
      />
      <div className="absolute inset-0 bg-gradient-to-t from-[#2B2740]/10 via-transparent to-transparent opacity-0 group-hover:opacity-100 transition-opacity" />
    </div>
  );
}

export function ChecklistWorkspace({
  initialHtml = '',
  baselinePages = [],
  baselineDir = '',
}: ChecklistWorkspaceProps) {
  const [selectedPage, setSelectedPage] = useState<string>('untitled.html');
  const [htmlInput, setHtmlInput] = useState<string>('');
  const [usingExample, setUsingExample] = useState<boolean>(false);
  const [isPastingHtml, setIsPastingHtml] = useState<boolean>(false);
  const [isDetectingContext, setIsDetectingContext] = useState<boolean>(false);
  const pasteTextareaRef = useRef<HTMLTextAreaElement>(null);
  const [uploadedProject, setUploadedProject] = useState<{
    name: string;
    files: Record<string, string>;
    htmlPages: string[];
  } | null>(null);
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const [pageMenuOpen, setPageMenuOpen] = useState<boolean>(false);
  const pageMenuRef = useRef<HTMLDivElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!pageMenuOpen) return;
    const onPointerDown = (e: MouseEvent) => {
      if (pageMenuRef.current && !pageMenuRef.current.contains(e.target as Node)) {
        setPageMenuOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    return () => window.removeEventListener('mousedown', onPointerDown);
  }, [pageMenuOpen]);
  const [baselineViewMode, setBaselineViewMode] = useState<'preview' | 'code'>('preview');
  const [auditScope, setAuditScope] = useState<'current' | 'all'>('current');
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(false);
  const [activeStage, setActiveStage] = useState<'home' | 'input' | 'audit' | 'optimize'>('home');
  const [recentProjects, setRecentProjects] = useState<SavedProjectRecord[]>([]);
  const [homeFolder, setHomeFolder] = useState<'recent' | 'trash'>('recent');
  const [homeSearchQuery, setHomeSearchQuery] = useState<string>('');
  const [openMenuProjectId, setOpenMenuProjectId] = useState<string | null>(null);
  const [openMenuSide, setOpenMenuSide] = useState<'right' | 'left'>('right');
  const [summaryExportOpen, setSummaryExportOpen] = useState<boolean>(false);
  const [renamingProjectId, setRenamingProjectId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState<string>('');
  const [homeToast, setHomeToast] = useState<{
    message: string;
    undoProject?: { record: SavedProjectRecord; index: number };
  } | null>(null);

  useEffect(() => {
    if (!homeToast) return;
    const ms = homeToast.undoProject ? 6000 : 2500;
    const timer = window.setTimeout(() => setHomeToast(null), ms);
    return () => window.clearTimeout(timer);
  }, [homeToast]);

  useEffect(() => {
    if (!openMenuProjectId && !summaryExportOpen) return;
    const closeMenu = () => {
      setOpenMenuProjectId(null);
      setSummaryExportOpen(false);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu();
    };
    window.addEventListener('mousedown', closeMenu);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', closeMenu);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [openMenuProjectId, summaryExportOpen]);
  const [auditTab, setAuditTab] = useState<'priority' | 'checklist'>('priority');
  const [optimizeTab, setOptimizeTab] = useState<'compare' | 'checklist'>('compare');
  const [canvasViewport, setCanvasViewport] = useState<CanvasViewportPreset>('desktop');
  const [canvasCompareMode, setCanvasCompareMode] = useState<CanvasCompareMode>('split');

  // Step 1: Context & Requirements
  const [productGoal, setProductGoal] = useState<string>('');
  const [brandKeywords, setBrandKeywords] = useState<string>('');
  const [themeColors, setThemeColors] = useState<Array<{ hex: string; role: string }>>([]);
  const [targetAudience, setTargetAudience] = useState<string>('');
  const [additionalContext, setAdditionalContext] = useState<string>('');
  const [optimizationGoal, setOptimizationGoal] = useState<string>('');

  const buildAuditContext = () => {
    const paletteStr = themeColors
      .filter((c) => c.hex.trim())
      .map((c) => `${c.role} ${c.hex.trim()}`)
      .join(', ');
    const composedTheme = [paletteStr, brandKeywords.trim()].filter(Boolean).join(' · ');
    const combinedPrompt = [additionalContext.trim(), optimizationGoal.trim()].filter(Boolean).join('\n');
    return {
      productGoal: productGoal.trim() || undefined,
      targetAudience: targetAudience.trim() || undefined,
      theme: composedTheme || undefined,
      customPrompt: combinedPrompt ? combinedPrompt.slice(0, 2000) : undefined,
    };
  };

  // Step 3: Designer Prioritization & Evidence Inspection
  const [priorityOrder, setPriorityOrder] = useState<string[]>([]);
  const [selectedMetricIds, setSelectedMetricIds] = useState<Set<string>>(new Set());
  const [reviewedMetricIds, setReviewedMetricIds] = useState<Set<string>>(new Set());
  const [inspectedMetricId, setInspectedMetricId] = useState<string | null>(null);

  // Step 5 & 6: Loop & Approval
  const [maxIterations, setMaxIterations] = useState<number>(3);
  const [loadingPhase, setLoadingPhase] = useState<'idle' | 'audit' | 'batch' | 'batch-optimize' | 'iterate' | 'redesign'>('idle');
  const [error, setError] = useState<string>('');
  const [result, setResult] = useState<AutoIterationResult | null>(null);
  const [batchReport, setBatchReport] = useState<BatchAuditReport | null>(null);
  const [batchProgress, setBatchProgress] = useState<{ current: number; total: number; currentPage: string } | null>(null);
  const [batchOptimizeProgress, setBatchOptimizeProgress] = useState<{ current: number; total: number; currentPage: string } | null>(null);
  const [summaryScope, setSummaryScope] = useState<'overall' | 'page'>('overall');
  const [showBatchRedesignTrigger, setShowBatchRedesignTrigger] = useState<boolean>(false);
  const batchOptimizeAbortRef = useRef<AbortController | null>(null);
  const batchOptimizeCancelRef = useRef<boolean>(false);
  const pipelineRunIdRef = useRef<number>(0);
  const pipelineAbortRef = useRef<AbortController | null>(null);
  const projectGenerationRef = useRef<number>(0);

  const cancelSinglePagePipeline = () => {
    pipelineRunIdRef.current += 1;
    pipelineAbortRef.current?.abort();
    pipelineAbortRef.current = null;
    setBatchProgress(null);
    setLoadingPhase((prev) =>
      prev === 'audit' || prev === 'iterate' || prev === 'redesign' || prev === 'batch' ? 'idle' : prev
    );
  };

  const cancelAllInFlightRuns = () => {
    projectGenerationRef.current += 1;
    pipelineRunIdRef.current += 1;
    pipelineAbortRef.current?.abort();
    pipelineAbortRef.current = null;
    batchOptimizeCancelRef.current = true;
    batchOptimizeAbortRef.current?.abort();
    batchOptimizeAbortRef.current = null;
    setBatchProgress(null);
    setBatchOptimizeProgress(null);
    setLoadingPhase('idle');
  };

  useEffect(() => {
    return () => {
      pipelineAbortRef.current?.abort();
      batchOptimizeAbortRef.current?.abort();
    };
  }, []);
  const [selectedIter, setSelectedIter] = useState<number>(0);
  const [previewCompare, setPreviewCompare] = useState<'active' | 'split'>('split');
  const [previewViewport, setPreviewViewport] = useState<'desktop' | 'tablet' | 'mobile375' | 'mobile320'>('desktop');
  const [previewZoom, setPreviewZoom] = useState<'fit' | 'actual'>('fit');
  const [previewHeight, setPreviewHeight] = useState<520 | 720 | 960>(520);
  const [syncScroll, setSyncScroll] = useState<boolean>(true);
  const [fullScreenPreview, setFullScreenPreview] = useState<boolean>(false);
  const [approvedIter, setApprovedIter] = useState<number | null>(null);
  const [savedApprovalInfo, setSavedApprovalInfo] = useState<{ label: string; score: string; approvedAt: string } | null>(null);
  const [batchApprovals, setBatchApprovals] = useState<
    Record<string, { label: string; score: string; passRate: number }>
  >({});
  const [batchSortKey, setBatchSortKey] = useState<
    'page' | 'passRate' | 'ux' | 'ui' | 'failed' | 'review'
  >('passRate');
  const [batchSortDir, setBatchSortDir] = useState<'asc' | 'desc'>('asc');
  const [copied, setCopied] = useState<boolean>(false);
  const activeProjectIdRef = useRef<string | null>(null);
  const hasRestoredSessionRef = useRef<boolean>(false);

  useEffect(() => {
    let loadedProjects: SavedProjectRecord[] = [];
    try {
      const raw = window.localStorage.getItem(RECENT_PROJECTS_STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          loadedProjects = parsed;
          setRecentProjects(parsed);
        }
      }
    } catch {
      // Ignore corrupt storage
    }

    try {
      const sessionRaw = window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
      if (sessionRaw) {
        const session = JSON.parse(sessionRaw) as {
          activeStage?: 'home' | 'input' | 'audit' | 'optimize';
          projectId?: string | null;
          selectedIter?: number;
          auditTab?: 'priority' | 'checklist';
          optimizeTab?: 'compare' | 'checklist';
          selectedPage?: string;
          htmlInput?: string;
          productGoal?: string;
          brandKeywords?: string;
          themeColors?: Array<{ hex: string; role: string }>;
          targetAudience?: string;
          additionalContext?: string;
        };

        if (
          (session.activeStage === 'audit' || session.activeStage === 'optimize') &&
          session.projectId
        ) {
          const proj = loadedProjects.find((p) => p.id === session.projectId && !p.trashedAt);
          if (proj) {
            activeProjectIdRef.current = proj.id;
            setUploadedProject(null);
            setUsingExample(false);
            setIsPastingHtml(false);
            setSelectedPage(proj.selectedPage);
            setHtmlInput(proj.htmlInput);
            setResult(proj.result);
            setBatchReport(proj.batchReport || null);
            setBatchApprovals(proj.batchApprovals || {});
            setApprovedIter(proj.approvedIter);
            setProductGoal(proj.productGoal || '');
            setBrandKeywords(proj.brandKeywords || '');
            setThemeColors(Array.isArray(proj.themeColors) ? proj.themeColors : []);
            setTargetAudience(proj.targetAudience || '');
            setAdditionalContext(proj.additionalContext || '');
            setOptimizationGoal('');
            const best = proj.approvedIter ?? proj.result.bestIteration ?? 0;
            const restoredIter =
              typeof session.selectedIter === 'number' &&
                proj.result.iterations[session.selectedIter]
                ? session.selectedIter
                : best;
            setSelectedIter(restoredIter);
            if (proj.approvedIter !== null && proj.result.iterations[proj.approvedIter]) {
              const appSnap = proj.result.iterations[proj.approvedIter];
              setSavedApprovalInfo({
                label: appSnap.label,
                score: `${appSnap.summary.totalPassed}/${appSnap.summary.totalMetrics}`,
                approvedAt: proj.updatedAt,
              });
            } else {
              setSavedApprovalInfo(null);
            }
            const baselinePriority = proj.result.iterations[0]?.summary.priorityList || [];
            setPriorityOrder(baselinePriority.map((i) => i.id));
            setReviewedMetricIds(new Set());
            setSelectedMetricIds(
              new Set(baselinePriority.filter((i) => i.status === 'fail').map((i) => i.id))
            );
            setError('');
            setActiveStage(session.activeStage);
            if (session.auditTab) setAuditTab(session.auditTab);
            if (session.optimizeTab) setOptimizeTab(session.optimizeTab);
          }
        } else if (session.activeStage === 'input') {
          setActiveStage('input');
          if (typeof session.selectedPage === 'string') setSelectedPage(session.selectedPage);
          if (typeof session.htmlInput === 'string') setHtmlInput(session.htmlInput);
          if (typeof session.productGoal === 'string') setProductGoal(session.productGoal);
          if (typeof session.brandKeywords === 'string') setBrandKeywords(session.brandKeywords);
          if (Array.isArray(session.themeColors)) setThemeColors(session.themeColors);
          if (typeof session.targetAudience === 'string') setTargetAudience(session.targetAudience);
          if (typeof session.additionalContext === 'string') setAdditionalContext(session.additionalContext);
        }
      }
    } catch {
      // Ignore corrupt session storage
    } finally {
      hasRestoredSessionRef.current = true;
    }

    // Load full un-truncated project history from IndexedDB (breaks 5MB localStorage cap)
    void idbLoadRecentProjects<SavedProjectRecord>(RECENT_PROJECTS_STORAGE_KEY).then(
      (idbProjects) => {
        if (idbProjects.length === 0) return;
        setRecentProjects(idbProjects);
        try {
          const sessionRaw = window.sessionStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
          if (!sessionRaw) return;
          const session = JSON.parse(sessionRaw) as {
            activeStage?: 'home' | 'input' | 'audit' | 'optimize';
            projectId?: string | null;
          };
          if (
            (session.activeStage === 'audit' || session.activeStage === 'optimize') &&
            session.projectId
          ) {
            const proj = idbProjects.find((p) => p.id === session.projectId && !p.trashedAt);
            if (proj?.batchReport) {
              setBatchReport((prev) =>
                prev && prev.pages.length >= proj.batchReport!.pages.length
                  ? prev
                  : proj.batchReport || null
              );
            }
          }
        } catch {
          // Ignore session parse errors
        }
      }
    );
  }, []);

  useEffect(() => {
    if (!hasRestoredSessionRef.current) return;
    try {
      const payload = {
        activeStage,
        projectId: activeProjectIdRef.current,
        selectedIter,
        auditTab,
        optimizeTab,
        ...(activeStage === 'input'
          ? {
            selectedPage,
            htmlInput,
            productGoal,
            brandKeywords,
            themeColors,
            targetAudience,
            additionalContext,
          }
          : {}),
      };
      window.sessionStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [
    activeStage,
    selectedIter,
    auditTab,
    optimizeTab,
    selectedPage,
    htmlInput,
    productGoal,
    brandKeywords,
    themeColors,
    targetAudience,
    additionalContext,
    recentProjects,
  ]);

  const leftFrameRef = useRef<HTMLIFrameElement>(null);
  const rightFrameRef = useRef<HTMLIFrameElement>(null);
  const modalLeftRef = useRef<HTMLIFrameElement>(null);
  const modalRightRef = useRef<HTMLIFrameElement>(null);
  const syncingRef = useRef<boolean>(false);

  useEffect(() => {
    if (!selectedPage || selectedPage === 'untitled.html') {
      setSavedApprovalInfo(null);
      return;
    }
    fetch(`/api/checklist?page=${encodeURIComponent(selectedPage)}&approvalOnly=1`)
      .then((r) => r.json())
      .then((d) => {
        if (d.success && d.savedApproval) {
          setSavedApprovalInfo({
            label: d.savedApproval.label,
            score: d.savedApproval.score,
            approvedAt: d.savedApproval.approvedAt,
          });
        } else {
          setSavedApprovalInfo(null);
        }
      })
      .catch(() => { });
  }, [selectedPage]);

  const attachSyncListeners = (
    leftEl: HTMLIFrameElement | null,
    rightEl: HTMLIFrameElement | null
  ) => {
    if (!syncScroll || !leftEl || !rightEl) return () => { };
    const leftWin = leftEl.contentWindow;
    const rightWin = rightEl.contentWindow;
    if (!leftWin || !rightWin) return () => { };

    const syncTo = (source: Window, target: Window) => {
      if (syncingRef.current) return;
      syncingRef.current = true;
      target.scrollTo(source.scrollX, source.scrollY);
      requestAnimationFrame(() => {
        syncingRef.current = false;
      });
    };

    const onLeftScroll = () => syncTo(leftWin, rightWin);
    const onRightScroll = () => syncTo(rightWin, leftWin);

    leftWin.addEventListener('scroll', onLeftScroll, { passive: true });
    rightWin.addEventListener('scroll', onRightScroll, { passive: true });

    return () => {
      leftWin.removeEventListener('scroll', onLeftScroll);
      rightWin.removeEventListener('scroll', onRightScroll);
    };
  };

  useEffect(() => {
    if (!fullScreenPreview) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setFullScreenPreview(false);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullScreenPreview]);

  useEffect(() => {
    return attachSyncListeners(leftFrameRef.current, rightFrameRef.current);
  });

  useEffect(() => {
    if (!fullScreenPreview) return;
    return attachSyncListeners(modalLeftRef.current, modalRightRef.current);
  });

  const runPipeline = async (mode: 'audit' | 'iterate' | 'redesign') => {
    pipelineAbortRef.current?.abort();
    const runId = ++pipelineRunIdRef.current;
    const runProjectGen = projectGenerationRef.current;
    const controller = new AbortController();
    pipelineAbortRef.current = controller;
    const isStale = () =>
      pipelineRunIdRef.current !== runId ||
      projectGenerationRef.current !== runProjectGen ||
      controller.signal.aborted;

    setLoadingPhase(mode);
    setError('');
    if (mode === 'audit') {
      setApprovedIter(null);
      setBatchReport(null);
    }
    try {
      const orderedSelected = priorityOrder.filter((id) => selectedMetricIds.has(id));
      const priorIterations = result && result.iterations.length > 0 ? result.iterations : [];
      const sourceSnapshot =
        priorIterations.find((it) => it.iteration === selectedIter) ||
        priorIterations[priorIterations.length - 1] ||
        null;
      const sourceHtml = sourceSnapshot?.html || htmlInput;
      const sourceIterNum = sourceSnapshot?.iteration ?? 0;
      const iterOffset = Math.max(0, priorIterations.length - 1);
      const nextStartIter = Math.max(1, priorIterations.length);
      const prevBestIter = result?.bestIteration ?? 0;
      const originalBaselinePassed = priorIterations[0]?.summary.totalPassed;

      const remapAppendedSnapshot = (
        snap: IterationSnapshot,
        localOneBasedIdx: number
      ): IterationSnapshot => {
        const iteration = iterOffset + localOneBasedIdx;
        const branchedFromIteration =
          snap.branchedFromIteration && snap.branchedFromIteration > 0
            ? iterOffset + snap.branchedFromIteration
            : sourceIterNum;
        const deltaFromBaseline =
          typeof originalBaselinePassed === 'number'
            ? snap.summary.totalPassed - originalBaselinePassed
            : snap.deltaFromBaseline;
        return {
          ...snap,
          iteration,
          label: `Iteration ${iteration}`,
          branchedFromIteration,
          deltaFromBaseline,
        };
      };

      const pickCombinedBest = (
        combined: IterationSnapshot[],
        runBestLocalOneBased: number
      ): number => {
        const candidateBest = runBestLocalOneBased > 0 ? iterOffset + runBestLocalOneBased : 0;
        if (candidateBest === 0) return prevBestIter;
        if (prevBestIter === 0) return candidateBest;
        const candPassed = combined[candidateBest]?.summary.totalPassed ?? 0;
        const prevPassed = combined[prevBestIter]?.summary.totalPassed ?? 0;
        return candPassed >= prevPassed ? candidateBest : prevBestIter;
      };

      if (mode === 'iterate') {
        const res = await fetch('/api/checklist', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            html: sourceHtml,
            mode: 'iterate',
            maxIterations,
            context: buildAuditContext(),
            prioritizedMetricIds: orderedSelected,
            pageHint: selectedPage,
            stream: true,
          }),
          signal: controller.signal,
        });
        if (isStale()) return;

        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/x-ndjson') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let baseSnapshot: IterationSnapshot | null = priorIterations[0] || null;
          const streamedIterations: IterationSnapshot[] = [];
          let receivedDone = false;

          const handleEvent = (rawLine: string) => {
            if (isStale()) return;
            const line = rawLine.trim();
            if (!line) return;
            const evt = JSON.parse(line);
            if (evt.type === 'error') {
              throw new Error(evt.error || 'Optimization failed');
            }
            if (isStale()) return;
            if (evt.type === 'iteration') {
              if (!baseSnapshot && evt.baseline) {
                baseSnapshot = evt.baseline as IterationSnapshot;
              }
              const remapped = remapAppendedSnapshot(
                evt.snapshot as IterationSnapshot,
                streamedIterations.length + 1
              );
              streamedIterations.push(remapped);
              if (baseSnapshot || priorIterations.length > 0) {
                const combined =
                  priorIterations.length > 0
                    ? [...priorIterations, ...streamedIterations]
                    : [baseSnapshot as IterationSnapshot, ...streamedIterations];
                const bestIteration = pickCombinedBest(
                  combined,
                  typeof evt.bestIteration === 'number' ? evt.bestIteration : 0
                );
                setResult({
                  bestIteration,
                  stopReason: 'max_iterations',
                  iterations: combined,
                  feedback: result?.feedback,
                });
                setSelectedIter(combined.length - 1);
                setActiveStage('optimize');
                setOptimizeTab('compare');
              }
              return;
            }
            if (evt.type === 'done' && evt.result) {
              receivedDone = true;
              const nextResult: AutoIterationResult = evt.result;
              const newIters = (nextResult.iterations || [])
                .slice(1)
                .map((s, idx) => remapAppendedSnapshot(s, idx + 1));
              const combined =
                priorIterations.length > 0
                  ? [...priorIterations, ...newIters]
                  : nextResult.iterations;
              const bestIteration = pickCombinedBest(combined, nextResult.bestIteration ?? 0);
              setResult({
                ...nextResult,
                bestIteration,
                iterations: combined,
                feedback: result?.feedback ?? nextResult.feedback,
              });
              setSelectedIter(
                nextResult.bestIteration && nextResult.bestIteration > 0
                  ? iterOffset + nextResult.bestIteration
                  : combined.length - 1
              );
              setActiveStage('optimize');
              setOptimizeTab('compare');
            }
          };

          while (true) {
            if (isStale()) {
              await reader.cancel().catch(() => { });
              return;
            }
            const { value, done } = await reader.read();
            if (isStale()) {
              await reader.cancel().catch(() => { });
              return;
            }
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
              if (isStale()) {
                await reader.cancel().catch(() => { });
                return;
              }
              handleEvent(line);
            }
          }
          if (isStale()) return;
          if (buffer.trim()) {
            handleEvent(buffer);
          }
          if (!receivedDone && streamedIterations.length === 0) {
            throw new Error('Optimization stream ended without a response. Please try again.');
          }
          return;
        }

        const data = await res.json();
        if (isStale()) return;
        if (!res.ok || !data.success) {
          throw new Error(data.error || 'Optimization failed');
        }
        const nextResult: AutoIterationResult = data.result;
        const newIters = (nextResult.iterations || [])
          .slice(1)
          .map((s, idx) => remapAppendedSnapshot(s, idx + 1));
        const combined =
          priorIterations.length > 0
            ? [...priorIterations, ...newIters]
            : nextResult.iterations;
        const bestIteration = pickCombinedBest(combined, nextResult.bestIteration ?? 0);
        setResult({
          ...nextResult,
          bestIteration,
          iterations: combined,
          feedback: result?.feedback ?? nextResult.feedback,
        });
        setSelectedIter(
          nextResult.bestIteration && nextResult.bestIteration > 0
            ? iterOffset + nextResult.bestIteration
            : combined.length - 1
        );
        setActiveStage('optimize');
        setOptimizeTab('compare');
        return;
      }

      if (mode === 'redesign') {
        const sourcePriorityMap = new Map<string, ChecklistItemResult>(
          (sourceSnapshot?.summary.priorityList || []).map((item) => [item.id, item])
        );
        const focusMetrics = orderedSelected
          .map((id) => sourcePriorityMap.get(id) || priorityItemMap.get(id))
          .filter((item): item is ChecklistItemResult => Boolean(item))
          .map((item) => ({
            id: item.id,
            title: item.title,
            priority: item.priority,
            measuredSummary: item.measuredSummary,
            recommendation: item.recommendation,
            samples: item.samples,
          }));

        const res = await fetch('/api/ai-redesign', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            html: sourceHtml,
            context: buildAuditContext(),
            focusMetrics,
            maxIterations,
            startIterationNumber: nextStartIter,
            stream: true,
          }),
          signal: controller.signal,
        });
        if (isStale()) return;

        const contentType = res.headers.get('content-type') || '';
        if (res.ok && contentType.includes('application/x-ndjson') && res.body) {
          const reader = res.body.getReader();
          const decoder = new TextDecoder();
          let buffer = '';
          let baseSnapshot: IterationSnapshot | null = priorIterations[0] || null;
          const streamedIterations: IterationSnapshot[] = [];

          let receivedDone = false;

          const handleEvent = (rawLine: string) => {
            if (isStale()) return;
            const line = rawLine.trim();
            if (!line) return;
            const evt = JSON.parse(line);
            if (evt.type === 'error') {
              throw new Error(evt.error || 'Optimization failed');
            }
            if (isStale()) return;
            if (evt.type === 'iteration') {
              if (!baseSnapshot) {
                baseSnapshot = {
                  iteration: 0,
                  label: 'Baseline',
                  summary: evt.baselineSummary,
                  html: htmlInput,
                  deltaFromBase: 0,
                  deltaFromBaseline: 0,
                  resolvedIds: [],
                  regressedIds: [],
                  fixerMode: 'baseline',
                  notes: 'Initial audited snapshot',
                };
              }
              const remapped = remapAppendedSnapshot(
                evt.snapshot as IterationSnapshot,
                streamedIterations.length + 1
              );
              streamedIterations.push(remapped);
              const combined =
                priorIterations.length > 0
                  ? [...priorIterations, ...streamedIterations]
                  : [baseSnapshot, ...streamedIterations];
              const runBestLocal =
                typeof evt.bestIterationIndex === 'number' && evt.bestIterationIndex >= 0
                  ? evt.bestIterationIndex + 1
                  : 0;
              const bestIteration = pickCombinedBest(combined, runBestLocal);
              setResult({
                bestIteration,
                stopReason:
                  evt.snapshot?.summary?.totalFailed === 0 ? 'all_passed' : 'max_iterations',
                iterations: combined,
                feedback: result?.feedback,
              });
              setSelectedIter(combined.length - 1);
              setActiveStage('optimize');
              setOptimizeTab('compare');
              return;
            }
            if (evt.type === 'done') {
              receivedDone = true;
              if (!baseSnapshot) {
                baseSnapshot = {
                  iteration: 0,
                  label: 'Baseline',
                  summary: evt.baselineSummary,
                  html: htmlInput,
                  deltaFromBase: 0,
                  deltaFromBaseline: 0,
                  resolvedIds: [],
                  regressedIds: [],
                  fixerMode: 'baseline',
                  notes: 'Initial audited snapshot',
                };
              }
              const generated: IterationSnapshot[] = Array.isArray(evt.iterations)
                ? evt.iterations
                : streamedIterations;
              const remapped = generated.map((s, idx) => remapAppendedSnapshot(s, idx + 1));
              const combined =
                priorIterations.length > 0
                  ? [...priorIterations, ...remapped]
                  : [baseSnapshot, ...remapped];
              const runBestLocal =
                typeof evt.bestIterationIndex === 'number' && evt.bestIterationIndex >= 0
                  ? evt.bestIterationIndex + 1
                  : 0;
              const bestIteration = pickCombinedBest(combined, runBestLocal);
              const bestSnap =
                bestIteration > 0 ? combined[bestIteration] : combined[0];
              setResult({
                bestIteration,
                stopReason:
                  evt.stopReason ||
                  (bestSnap?.summary.totalFailed === 0 ? 'all_passed' : 'max_iterations'),
                iterations: combined,
                feedback: result?.feedback,
              });
              setSelectedIter(
                runBestLocal > 0 ? iterOffset + runBestLocal : combined.length - 1
              );
              setActiveStage('optimize');
              setOptimizeTab('compare');
            }
          };

          while (true) {
            if (isStale()) {
              await reader.cancel().catch(() => { });
              return;
            }
            const { value, done } = await reader.read();
            if (isStale()) {
              await reader.cancel().catch(() => { });
              return;
            }
            if (done) break;
            buffer += decoder.decode(value, { stream: true });
            const lines = buffer.split('\n');
            buffer = lines.pop() ?? '';
            for (const line of lines) {
              if (isStale()) {
                await reader.cancel().catch(() => { });
                return;
              }
              handleEvent(line);
            }
          }
          if (isStale()) return;
          if (buffer.trim()) {
            handleEvent(buffer);
          }
          if (!receivedDone && streamedIterations.length === 0) {
            throw new Error('Optimization stream ended without a response. Please try again.');
          }
          return;
        }

        const data = await res.json();
        if (isStale()) return;
        if (!res.ok || !data.success || !Array.isArray(data.iterations)) {
          throw new Error(data.error || 'Optimization failed');
        }

        const baseSnapshot: IterationSnapshot = priorIterations[0] || {
          iteration: 0,
          label: 'Baseline',
          summary: data.baselineSummary,
          html: htmlInput,
          deltaFromBase: 0,
          deltaFromBaseline: 0,
          resolvedIds: [],
          regressedIds: [],
          fixerMode: 'baseline',
          notes: 'Initial audited snapshot',
        };
        const generated: IterationSnapshot[] = data.iterations;
        const remapped = generated.map((s, idx) => remapAppendedSnapshot(s, idx + 1));
        const combined =
          priorIterations.length > 0
            ? [...priorIterations, ...remapped]
            : [baseSnapshot, ...remapped];
        const runBestLocal =
          typeof data.bestIterationIndex === 'number' && data.bestIterationIndex >= 0
            ? data.bestIterationIndex + 1
            : 0;
        const bestIteration = pickCombinedBest(combined, runBestLocal);
        const bestSnap =
          bestIteration > 0 ? combined[bestIteration] : combined[0];
        const nextResult: AutoIterationResult = {
          bestIteration,
          stopReason:
            data.stopReason ||
            (bestSnap?.summary.totalFailed === 0 ? 'all_passed' : 'max_iterations'),
          iterations: combined,
          feedback: result?.feedback,
        };
        setResult(nextResult);
        setSelectedIter(
          runBestLocal > 0 ? iterOffset + runBestLocal : combined.length - 1
        );
        setActiveStage('optimize');
        setOptimizeTab('compare');
        return;
      }

      const res = await fetch('/api/checklist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html: htmlInput,
          mode: 'audit',
          maxIterations,
          context: buildAuditContext(),
          pageHint: selectedPage,
        }),
        signal: controller.signal,
      });
      if (isStale()) return;
      const data = await res.json();
      if (isStale()) return;
      if (!res.ok || !data.success) {
        throw new Error(data.error || 'Audit failed');
      }
      const nextResult: AutoIterationResult = data.result;
      setResult(nextResult);
      setSelectedIter(nextResult.bestIteration ?? 0);

      const baselinePriority = nextResult.iterations[0]?.summary.priorityList || [];
      const ids = baselinePriority.map((i) => i.id);
      setPriorityOrder(ids);
      setReviewedMetricIds(new Set());
      // Auto-select only fail items by default; needsReview requires human evidence review first
      setSelectedMetricIds(new Set(baselinePriority.filter((i) => i.status === 'fail').map((i) => i.id)));
      const firstFail = baselinePriority[0];
      if (firstFail) {
        setInspectedMetricId(firstFail.id);
        setPreviewViewport(firstFail.id === 'reflow' ? 'mobile320' : 'desktop');
      }
      setActiveStage('audit');
      setOptimizeTab('compare');
    } catch (err) {
      if (isStale() || (err instanceof DOMException && err.name === 'AbortError')) return;
      setError(err instanceof Error ? err.message : 'Request failed');
    } finally {
      if (pipelineRunIdRef.current === runId) {
        pipelineAbortRef.current = null;
        setLoadingPhase('idle');
      }
    }
  };

  const downloadJsonFile = (filename: string, data: unknown) => {
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const loadPageHtml = async (page: string): Promise<string> => {
    if (uploadedProject) {
      return bundleUploadedHtml(page, uploadedProject.files);
    }
    const res = await fetch(`/api/checklist?page=${encodeURIComponent(page)}`);
    const data = await res.json();
    if (!res.ok || !data.success || typeof data.html !== 'string') {
      throw new Error(data.error || `Failed to load ${page}`);
    }
    return data.html;
  };

  const applyAuditResultToWorkspace = (
    page: string,
    pageHtml: string,
    nextResult: AutoIterationResult,
    openStudio = true
  ) => {
    setSelectedPage(page);
    setHtmlInput(pageHtml);
    setResult(nextResult);
    const savedBatchApproval = batchApprovals[page];
    const matchedApprovedIdx = savedBatchApproval
      ? nextResult.iterations.findIndex((it) => it.label === savedBatchApproval.label)
      : -1;
    const restoredApproved = matchedApprovedIdx >= 0 ? matchedApprovedIdx : null;
    setSelectedIter(restoredApproved ?? nextResult.bestIteration ?? 0);
    setApprovedIter(restoredApproved);
    const baselinePriority = nextResult.iterations[0]?.summary.priorityList || [];
    setPriorityOrder(baselinePriority.map((i) => i.id));
    setReviewedMetricIds(new Set());
    setSelectedMetricIds(new Set(baselinePriority.filter((i) => i.status === 'fail').map((i) => i.id)));
    const firstFail = baselinePriority[0];
    if (firstFail) {
      setInspectedMetricId(firstFail.id);
      setPreviewViewport(firstFail.id === 'reflow' ? 'mobile320' : 'desktop');
    }
    if (openStudio) {
      setActiveStage('optimize');
      setOptimizeTab('compare');
    }
  };

  const runBatchAudit = async () => {
    if (activePages.length === 0) return;
    pipelineAbortRef.current?.abort();
    const runId = ++pipelineRunIdRef.current;
    const runProjectGen = projectGenerationRef.current;
    const controller = new AbortController();
    pipelineAbortRef.current = controller;
    const isStale = () =>
      pipelineRunIdRef.current !== runId ||
      projectGenerationRef.current !== runProjectGen ||
      controller.signal.aborted;

    setLoadingPhase('batch');
    setError('');
    setApprovedIter(null);
    setBatchReport(null);
    setBatchApprovals({});
    const pageResults: BatchPageAuditResult[] = [];

    try {
      for (let i = 0; i < activePages.length; i++) {
        if (isStale()) return;
        const page = activePages[i];
        setBatchProgress({ current: i + 1, total: activePages.length, currentPage: page });
        const startedAt = performance.now();
        try {
          const pageHtml = await loadPageHtml(page);
          if (isStale()) return;
          const res = await fetch('/api/checklist', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              html: pageHtml,
              mode: 'audit',
              maxIterations: 1,
              context: buildAuditContext(),
              pageHint: page,
            }),
            signal: controller.signal,
          });
          if (isStale()) return;
          const data = await res.json();
          if (isStale()) return;
          if (!res.ok || !data.success) {
            throw new Error(data.error || `Audit failed for ${page}`);
          }
          const pageAudit: AutoIterationResult = data.result;
          const baseline = pageAudit.iterations[0];
          pageResults.push({
            page,
            result: pageAudit,
            summary: baseline.summary,
            feedback: pageAudit.feedback || { summary: { totalFailing: 0 }, issues: [] },
            durationMs: Math.round(performance.now() - startedAt),
          });
        } catch (err) {
          if (isStale() || (err instanceof DOMException && err.name === 'AbortError')) return;
          const emptySummary = {
            totalPassed: 0,
            totalFailed: 0,
            totalNeedsReview: 0,
            totalNotApplicable: 0,
            totalMetrics: 0,
            passRate: 0,
            ux: { passed: 0, total: 0 },
            ui: { passed: 0, total: 0 },
            pillars: [],
            items: [],
            priorityList: [],
          };
          pageResults.push({
            page,
            result: { bestIteration: 0, stopReason: 'audit_only', iterations: [] },
            summary: emptySummary,
            feedback: { summary: { totalFailing: 0 }, issues: [] },
            durationMs: Math.round(performance.now() - startedAt),
            error: err instanceof Error ? err.message : 'Batch page audit failed',
          });
        }
      }

      if (isStale()) return;
      const report = buildBatchAuditReport(
        uploadedProject ? uploadedProject.name : baselineDir || 'Baseline Site',
        pageResults,
        buildAuditContext()
      );
      setBatchReport(report);

      const focusPageName = report.aggregate.worstPage || pageResults.find((p) => !p.error)?.page;
      const focusResult = pageResults.find((p) => p.page === focusPageName && !p.error);
      if (focusResult) {
        const focusHtml = focusResult.result.iterations[0]?.html || (await loadPageHtml(focusResult.page));
        if (isStale()) return;
        applyAuditResultToWorkspace(focusResult.page, focusHtml, focusResult.result, false);
        setActiveStage('audit');
      } else {
        setError('All pages in batch audit failed.');
      }
    } finally {
      if (pipelineRunIdRef.current === runId) {
        pipelineAbortRef.current = null;
        setBatchProgress(null);
        setLoadingPhase('idle');
      }
    }
  };

  const runOptimizeAllPages = async () => {
    if (!batchReport || loadingPhase !== 'idle') return;
    const targets = batchReport.pages.filter(
      (p) => !p.error && !batchApprovals[p.page] && p.summary.totalFailed > 0
    );
    if (targets.length === 0) {
      setHomeToast({ message: 'All pages are already passing or approved.' });
      return;
    }

    const runProjectGen = projectGenerationRef.current;
    const isBatchStale = () =>
      batchOptimizeCancelRef.current || projectGenerationRef.current !== runProjectGen;

    batchOptimizeCancelRef.current = false;
    setLoadingPhase('batch-optimize');
    setError('');
    const auditCtx = buildAuditContext();
    let updatedPages = [...batchReport.pages];
    let completedCount = 0;

    try {
      for (let i = 0; i < targets.length; i++) {
        if (isBatchStale()) break;
        const pageEntry = targets[i];
        setBatchOptimizeProgress({
          current: i + 1,
          total: targets.length,
          currentPage: pageEntry.page,
        });

        const controller = new AbortController();
        batchOptimizeAbortRef.current = controller;

        try {
          const pageHtml =
            pageEntry.result.iterations[0]?.html || (await loadPageHtml(pageEntry.page));
          if (isBatchStale()) break;
          const focusMetrics = pageEntry.summary.priorityList
            .filter((item) => item.status === 'fail')
            .map((item) => ({
              id: item.id,
              title: item.title,
              priority: item.priority,
              measuredSummary: item.measuredSummary,
              recommendation: item.recommendation,
              samples: item.samples,
            }));

          const res = await fetchWithRateLimitRetry(
            '/api/ai-redesign',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                html: pageHtml,
                context: auditCtx,
                focusMetrics,
                maxIterations,
                startIterationNumber: 1,
                stream: false,
              }),
              signal: controller.signal,
            },
            { maxRetries: 2, baseDelayMs: 3000 }
          );
          if (isBatchStale()) break;

          const data = await res.json();
          if (isBatchStale()) break;
          if (!res.ok || !data.success || !Array.isArray(data.iterations)) {
            throw new Error(data.error || `Full redesign failed for ${pageEntry.page}`);
          }

          const baseSnapshot: IterationSnapshot = pageEntry.result.iterations[0] || {
            iteration: 0,
            label: 'Baseline',
            summary: data.baselineSummary,
            html: pageHtml,
            deltaFromBase: 0,
            deltaFromBaseline: 0,
            resolvedIds: [],
            regressedIds: [],
            fixerMode: 'baseline',
            notes: 'Initial audited snapshot',
          };
          const generated: IterationSnapshot[] = data.iterations;
          const rawBest =
            typeof data.bestIterationIndex === 'number' && data.bestIterationIndex >= 0
              ? 1 + data.bestIterationIndex
              : 0;
          const bestSnap =
            rawBest > 0 ? generated[rawBest - 1] || baseSnapshot : baseSnapshot;
          const nextResult: AutoIterationResult = {
            bestIteration: rawBest,
            stopReason:
              data.stopReason ||
              (bestSnap.summary.totalFailed === 0 ? 'all_passed' : 'max_iterations'),
            iterations: [baseSnapshot, ...generated],
            feedback: pageEntry.result.feedback,
          };

          updatedPages = updatedPages.map((p) =>
            p.page === pageEntry.page
              ? {
                ...p,
                result: nextResult,
                summary: bestSnap.summary,
                feedback: nextResult.feedback ?? p.feedback,
              }
              : p
          );
          if (isBatchStale()) break;
          setBatchReport(buildBatchAuditReport(batchReport.projectName, updatedPages));

          if (pageEntry.page === selectedPage) {
            setResult(nextResult);
            setSelectedIter(rawBest);
          }
          completedCount++;
        } catch (err) {
          if (isBatchStale() || (err instanceof DOMException && err.name === 'AbortError')) break;
          setError(
            err instanceof Error
              ? `${pageEntry.page}: ${err.message}`
              : `Full redesign failed on ${pageEntry.page}`
          );
        } finally {
          batchOptimizeAbortRef.current = null;
        }

        // Polite inter-page cooldown to avoid gateway rate limits
        if (i < targets.length - 1 && !isBatchStale()) {
          await sleep(1500, controller.signal).catch(() => { });
        }
      }

      if (completedCount > 0 && projectGenerationRef.current === runProjectGen) {
        setHomeToast({
          message: batchOptimizeCancelRef.current
            ? `Stopped after optimizing ${completedCount}/${targets.length} page(s).`
            : `Optimized ${completedCount} page(s) as Draft.`,
        });
      }
    } finally {
      if (projectGenerationRef.current === runProjectGen) {
        setBatchOptimizeProgress(null);
        setLoadingPhase('idle');
      }
    }
  };

  const selectBatchPageForOptimize = async (pageEntry: BatchPageAuditResult, openStudio = true) => {
    if (pageEntry.error) return;
    if (pageEntry.page !== selectedPage) {
      cancelSinglePagePipeline();
    }
    setError('');
    if (
      pageEntry.page === selectedPage &&
      result &&
      result.iterations.length >= pageEntry.result.iterations.length
    ) {
      if (openStudio) {
        setActiveStage('optimize');
        setOptimizeTab('compare');
      } else {
        setSummaryScope('page');
      }
      return;
    }
    try {
      const pageHtml = pageEntry.result.iterations[0]?.html || (await loadPageHtml(pageEntry.page));
      applyAuditResultToWorkspace(pageEntry.page, pageHtml, pageEntry.result, openStudio);
      if (!openStudio) {
        setSummaryScope('page');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : `Failed to load ${pageEntry.page}`);
    }
  };

  useEffect(() => {
    if (!result || !selectedPage) return;
    setBatchReport((prev) => {
      if (!prev) return prev;
      const idx = prev.pages.findIndex((p) => p.page === selectedPage && !p.error);
      if (idx === -1) return prev;
      const currentEntry = prev.pages[idx];
      if (
        currentEntry.result === result ||
        result.iterations.length < currentEntry.result.iterations.length
      ) {
        return prev;
      }
      const targetIdx = approvedIter ?? result.bestIteration ?? 0;
      const targetSnap = result.iterations[targetIdx] || result.iterations[0];
      if (!targetSnap) return prev;
      const updatedPages = prev.pages.map((p, i) =>
        i === idx
          ? {
            ...p,
            result,
            summary: targetSnap.summary,
          }
          : p
      );
      return buildBatchAuditReport(prev.projectName, updatedPages);
    });
  }, [result, selectedPage, approvedIter]);

  const baselineSnapshot = result?.iterations[0] || null;
  const activeSnapshot = result?.iterations[selectedIter] || baselineSnapshot;
  const hasOptimizationRuns = Boolean(result && result.iterations.length > 1);

  useEffect(() => {
    if (!activeSnapshot) return;
    const items = activeSnapshot.summary.priorityList || [];
    const itemIds = items.map((i) => i.id);
    const allowed = new Set(itemIds);
    setPriorityOrder((prev) => {
      const kept = prev.filter((id) => allowed.has(id));
      const added = itemIds.filter((id) => !kept.includes(id));
      return [...kept, ...added];
    });
    setSelectedMetricIds(new Set(items.filter((i) => i.status === 'fail').map((i) => i.id)));
  }, [activeSnapshot]);

  useEffect(() => {
    if (!result || !htmlInput.trim()) return;
    const defaultProjectName = uploadedProject?.name
      ? `${uploadedProject.name} — ${selectedPage}`
      : selectedPage;
    const computedPageCount =
      uploadedProject?.htmlPages.length || (usingExample ? baselinePages.length : 1);
    const projectId = activeProjectIdRef.current || `${defaultProjectName}::${htmlInput.length}`;
    activeProjectIdRef.current = projectId;
    setRecentProjects((prev) => {
      const existing = prev.find((p) => p.id === projectId);
      const record: SavedProjectRecord = {
        id: projectId,
        name: existing?.name || defaultProjectName,
        selectedPage,
        pageCount:
          uploadedProject || usingExample ? computedPageCount : existing?.pageCount ?? 1,
        pinned: existing?.pinned,
        updatedAt: new Date().toISOString(),
        htmlInput,
        result,
        batchReport: batchReport ?? existing?.batchReport ?? null,
        batchApprovals: Object.keys(batchApprovals).length > 0 ? batchApprovals : existing?.batchApprovals,
        approvedIter,
        productGoal,
        brandKeywords,
        themeColors,
        targetAudience,
        additionalContext,
      };
      const compactBatchReport = (
        report: BatchAuditReport | null | undefined,
        stripHtml: boolean
      ): BatchAuditReport | undefined => {
        if (!report) return undefined;
        return {
          ...report,
          pages: report.pages.map((p) => {
            const bestIdx = p.result.bestIteration ?? 0;
            return {
              ...p,
              result: {
                ...p.result,
                iterations: p.result.iterations.map((it) => ({
                  ...it,
                  html:
                    stripHtml || (it.iteration !== 0 && it.iteration !== bestIdx)
                      ? ''
                      : it.html,
                })),
              },
            };
          }),
        };
      };

      const filtered = prev.filter((p) => p.id !== projectId);
      const next = [record, ...filtered].slice(0, 12);
      void idbSaveRecentProjects(next);
      try {
        window.localStorage.setItem(RECENT_PROJECTS_STORAGE_KEY, JSON.stringify(next));
      } catch {
        // Trim older entries first, keeping current project's batchReport intact
        try {
          const compact = next.slice(0, 4).map((item, idx) =>
            idx === 0
              ? { ...item, batchReport: compactBatchReport(item.batchReport, false) }
              : { ...item, batchReport: undefined }
          );
          window.localStorage.setItem(RECENT_PROJECTS_STORAGE_KEY, JSON.stringify(compact));
        } catch {
          // Strip heavy HTML inside batchReport pages while preserving table scores & statuses
          try {
            const summaryOnlyBatch = next.slice(0, 3).map((item, idx) =>
              idx === 0
                ? { ...item, batchReport: compactBatchReport(item.batchReport, true) }
                : { ...item, batchReport: undefined }
            );
            window.localStorage.setItem(
              RECENT_PROJECTS_STORAGE_KEY,
              JSON.stringify(summaryOnlyBatch)
            );
          } catch {
            try {
              const minimal = next.slice(0, 4).map((item) => ({ ...item, batchReport: undefined }));
              window.localStorage.setItem(RECENT_PROJECTS_STORAGE_KEY, JSON.stringify(minimal));
            } catch {
              // Ignore quota errors
            }
          }
        }
      }
      return next;
    });
  }, [
    result,
    batchReport,
    batchApprovals,
    approvedIter,
    selectedPage,
    htmlInput,
    uploadedProject,
    usingExample,
    baselinePages.length,
    productGoal,
    brandKeywords,
    themeColors,
    targetAudience,
    additionalContext,
  ]);

  const openRecentProject = (proj: SavedProjectRecord) => {
    cancelAllInFlightRuns();
    activeProjectIdRef.current = proj.id;
    setUploadedProject(null);
    setUsingExample(false);
    setIsPastingHtml(false);
    setSelectedPage(proj.selectedPage);
    setHtmlInput(proj.htmlInput);
    setResult(proj.result);
    setBatchReport(proj.batchReport || null);
    setBatchApprovals(proj.batchApprovals || {});
    setApprovedIter(proj.approvedIter);
    setProductGoal(proj.productGoal || '');
    setBrandKeywords(proj.brandKeywords || '');
    setThemeColors(Array.isArray(proj.themeColors) ? proj.themeColors : []);
    setTargetAudience(proj.targetAudience || '');
    setAdditionalContext(proj.additionalContext || '');
    setOptimizationGoal('');
    const best = proj.approvedIter ?? proj.result.bestIteration ?? 0;
    setSelectedIter(best);
    if (proj.approvedIter !== null && proj.result.iterations[proj.approvedIter]) {
      const appSnap = proj.result.iterations[proj.approvedIter];
      setSavedApprovalInfo({
        label: appSnap.label,
        score: `${appSnap.summary.totalPassed}/${appSnap.summary.totalMetrics}`,
        approvedAt: proj.updatedAt,
      });
    } else {
      setSavedApprovalInfo(null);
    }
    const baselinePriority = proj.result.iterations[0]?.summary.priorityList || [];
    setPriorityOrder(baselinePriority.map((i) => i.id));
    setReviewedMetricIds(new Set());
    setSelectedMetricIds(new Set(baselinePriority.filter((i) => i.status === 'fail').map((i) => i.id)));
    setError('');
    setActiveStage('audit');
    setOptimizeTab('compare');
  };

  const persistRecentProjects = (next: SavedProjectRecord[]) => {
    void idbSaveRecentProjects(next);
    try {
      window.localStorage.setItem(RECENT_PROJECTS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // Ignore quota errors
    }
  };

  const getProjectTargetSnapshot = (proj: SavedProjectRecord): IterationSnapshot | undefined => {
    if (proj.approvedIter !== null && proj.result.iterations[proj.approvedIter]) {
      return proj.result.iterations[proj.approvedIter];
    }
    const bestIdx = proj.result.bestIteration ?? 0;
    return proj.result.iterations[bestIdx] || proj.result.iterations[0];
  };

  const toSafeSlug = (name: string) =>
    name
      .toLowerCase()
      .replace(/[^a-z0-9ก-๙_-]+/gi, '-')
      .replace(/^-+|-+$/g, '') || 'proofui-project';

  const triggerFileDownload = (filename: string, content: string, mimeType: string) => {
    const blob = new Blob([content], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
  };

  const moveProjectToTrash = (id: string) => {
    const target = recentProjects.find((p) => p.id === id);
    if (!target) return;
    setRecentProjects((prev) => {
      const next = prev.map((p) =>
        p.id === id ? { ...p, trashedAt: new Date().toISOString(), pinned: false } : p
      );
      persistRecentProjects(next);
      return next;
    });
    setHomeToast({
      message: `Moved "${target.name}" to trash`,
      undoProject: { record: target, index: 0 },
    });
  };

  const restoreProjectFromTrash = (id: string) => {
    const target = recentProjects.find((p) => p.id === id);
    setRecentProjects((prev) => {
      const next = prev.map((p) => (p.id === id ? { ...p, trashedAt: undefined } : p));
      persistRecentProjects(next);
      return next;
    });
    if (target) {
      setHomeToast({ message: `Restored "${target.name}"` });
    }
  };

  const permanentlyDeleteProject = (id: string) => {
    const target = recentProjects.find((p) => p.id === id);
    setRecentProjects((prev) => {
      const next = prev.filter((p) => p.id !== id);
      persistRecentProjects(next);
      return next;
    });
    if (target) {
      setHomeToast({ message: `Permanently deleted "${target.name}"` });
    }
  };

  const emptyTrash = () => {
    setRecentProjects((prev) => {
      const next = prev.filter((p) => !p.trashedAt);
      persistRecentProjects(next);
      return next;
    });
    setHomeFolder('recent');
    setHomeToast({ message: 'Emptied trash' });
  };

  const undoDeleteProject = () => {
    const undo = homeToast?.undoProject;
    if (!undo) return;
    setRecentProjects((prev) => {
      const next = prev.map((p) =>
        p.id === undo.record.id
          ? { ...p, trashedAt: undefined, pinned: undo.record.pinned }
          : p
      );
      persistRecentProjects(next);
      return next;
    });
    setHomeToast(null);
  };

  const renameRecentProject = (id: string, newName: string) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setRecentProjects((prev) => {
      const next = prev.map((p) => (p.id === id ? { ...p, name: trimmed } : p));
      persistRecentProjects(next);
      return next;
    });
  };

  const duplicateRecentProject = (proj: SavedProjectRecord) => {
    const copy: SavedProjectRecord = {
      ...proj,
      id: `${proj.id}::copy-${Date.now()}`,
      name: `${proj.name} (Copy)`,
      pinned: false,
      updatedAt: new Date().toISOString(),
    };
    setRecentProjects((prev) => {
      const next = [copy, ...prev].slice(0, 12);
      persistRecentProjects(next);
      return next;
    });
    setHomeToast({ message: `Duplicated "${proj.name}"` });
  };

  const togglePinProject = (id: string) => {
    setRecentProjects((prev) => {
      const next = prev.map((p) => (p.id === id ? { ...p, pinned: !p.pinned } : p));
      persistRecentProjects(next);
      return next;
    });
  };

  const toggleApproveProject = (proj: SavedProjectRecord) => {
    const nextApproved = proj.approvedIter !== null ? null : (proj.result.bestIteration ?? 0);
    setRecentProjects((prev) => {
      const next = prev.map((p) => (p.id === proj.id ? { ...p, approvedIter: nextApproved } : p));
      persistRecentProjects(next);
      return next;
    });
    if (activeProjectIdRef.current === proj.id) {
      setApprovedIter(nextApproved);
    }
    setHomeToast({
      message: nextApproved !== null ? `Marked "${proj.name}" as Approved` : `Removed Approved status`,
    });
  };

  const downloadProjectHtml = (proj: SavedProjectRecord) => {
    const snap = getProjectTargetSnapshot(proj);
    const html = snap?.html || proj.htmlInput;
    triggerFileDownload(`${toSafeSlug(proj.name)}.html`, html, 'text/html;charset=utf-8');
    setHomeToast({ message: `Downloaded ${toSafeSlug(proj.name)}.html` });
  };

  const copyProjectHtml = async (proj: SavedProjectRecord) => {
    const snap = getProjectTargetSnapshot(proj);
    const html = snap?.html || proj.htmlInput;
    try {
      await navigator.clipboard.writeText(html);
      setHomeToast({ message: `Copied HTML for "${proj.name}"` });
    } catch {
      setHomeToast({ message: 'Failed to copy HTML to clipboard' });
    }
  };

  const buildMarkdownAuditReport = ({
    name,
    pageCount,
    isApproved,
    snapshot,
  }: {
    name: string;
    pageCount: number;
    isApproved: boolean;
    snapshot?: IterationSnapshot;
  }) => {
    const summary = snapshot?.summary;
    const lines: string[] = [
      `# ProofUI Audit Report — ${name}`,
      '',
      `- **Pages:** ${pageCount}`,
      `- **Status:** ${isApproved ? 'Approved' : 'In Review'}`,
      `- **Score:** ${summary ? `${summary.passRate}% (${summary.totalPassed}/${summary.totalMetrics} passed)` : 'N/A'}`,
      `- **Exported:** ${new Date().toISOString()}`,
      '',
      '## Checklist Results',
      '',
      '| ID | Metric | Pillar | Status | Recommendation |',
      '| --- | --- | --- | --- | --- |',
      ...(summary?.priorityList || []).map((item) => {
        const cleanRec = (item.recommendation || '-').replace(/\|/g, '\\|').replace(/\n+/g, ' ');
        return `| ${item.id} | ${item.title} | ${item.pillar} | ${item.status} | ${cleanRec} |`;
      }),
    ];
    return lines.join('\n');
  };

  const exportProjectReport = (proj: SavedProjectRecord) => {
    const snap = getProjectTargetSnapshot(proj);
    const markdown = buildMarkdownAuditReport({
      name: proj.name,
      pageCount: proj.pageCount ?? 1,
      isApproved: proj.approvedIter !== null,
      snapshot: snap,
    });
    triggerFileDownload(
      `${toSafeSlug(proj.name)}-audit-report.md`,
      markdown,
      'text/markdown;charset=utf-8'
    );
    setHomeToast({ message: `Exported report for "${proj.name}"` });
  };

  const priorityItemMap = useMemo(() => {
    const map = new Map<string, ChecklistItemResult>();
    for (const item of activeSnapshot?.summary.priorityList || []) {
      map.set(item.id, item);
    }
    return map;
  }, [activeSnapshot]);

  const inspectedItem = inspectedMetricId ? priorityItemMap.get(inspectedMetricId) || null : null;

  const selectedReadyCount = useMemo(() => {
    return priorityOrder.filter((id) => {
      if (!selectedMetricIds.has(id)) return false;
      const item = priorityItemMap.get(id);
      if (!item) return false;
      return item.status === 'fail' || reviewedMetricIds.has(id);
    }).length;
  }, [priorityOrder, selectedMetricIds, priorityItemMap, reviewedMetricIds]);

  const batchApprovedCount = useMemo(() => {
    if (!batchReport) return 0;
    return batchReport.pages.filter((p) => !p.error && Boolean(batchApprovals[p.page])).length;
  }, [batchReport, batchApprovals]);

  const nextBatchPage = useMemo(() => {
    if (!batchReport || batchReport.pages.length <= 1) return null;
    const pages = batchReport.pages;
    const currentIdx = pages.findIndex((p) => p.page === selectedPage);
    for (let offset = 1; offset < pages.length; offset++) {
      const candidate = pages[(Math.max(0, currentIdx) + offset) % pages.length];
      if (!candidate.error && candidate.page !== selectedPage && !batchApprovals[candidate.page]) {
        return candidate;
      }
    }
    return null;
  }, [batchReport, selectedPage, batchApprovals]);

  const bundleUploadedHtml = (pageName: string, files: Record<string, string>): string => {
    let html = files[pageName] || '';
    const findAsset = (ref: string) => {
      const clean = ref.replace(/^\.\//, '').split('?')[0].split('#')[0];
      if (files[clean] !== undefined) return files[clean];
      const base = clean.split('/').pop() || clean;
      const matchKey = Object.keys(files).find((k) => k === base || k.endsWith(`/${base}`));
      return matchKey ? files[matchKey] : undefined;
    };

    html = html.replace(
      /<link\s+[^>]*rel=["']stylesheet["'][^>]*href=["']([^"']+)["'][^>]*\/?>/gi,
      (full, href) => {
        const css = findAsset(href);
        if (css === undefined) return full;
        const cssWithImages = css.replace(/url\(["']?([^"')]+)["']?\)/gi, (uFull, urlRef) => {
          if (/^(data:|https?:|\/\/)/i.test(urlRef.trim())) return uFull;
          const asset = findAsset(urlRef.trim());
          return asset?.startsWith('data:') ? `url("${asset}")` : uFull;
        });
        return `<style data-source="${href}">\n${cssWithImages}\n</style>`;
      }
    );

    html = html.replace(
      /<script\s+[^>]*src=["']([^"']+)["'][^>]*>\s*<\/script>/gi,
      (full, src) => {
        const js = findAsset(src);
        if (js === undefined) return full;
        const safeJs = js.replace(/<\/script>/gi, '<\\/script>');
        return `<script data-source="${src}">\n${safeJs}\n</script>`;
      }
    );

    html = html.replace(
      /(<img\b[^>]*?\bsrc=)(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi,
      (full, prefix, q1, q2, q3) => {
        const src = (q1 || q2 || q3 || '').trim();
        if (!src || /^(data:|https?:|\/\/)/i.test(src)) return full;
        const dataUrl = findAsset(src);
        return dataUrl?.startsWith('data:') ? `${prefix}"${dataUrl}"` : full;
      }
    );

    html = html.replace(
      /(<[a-z0-9]+\b[^>]*?\bbackground=)(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi,
      (full, prefix, q1, q2, q3) => {
        const src = (q1 || q2 || q3 || '').trim();
        if (!src || /^(data:|https?:|\/\/)/i.test(src)) return full;
        const dataUrl = findAsset(src);
        return dataUrl?.startsWith('data:') ? `${prefix}"${dataUrl}"` : full;
      }
    );

    return html;
  };

  const handleUploadedFileList = async (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    const files: Record<string, string> = {};
    let rootFolderName = 'Uploaded Source';

    for (const file of Array.from(fileList)) {
      const lower = file.name.toLowerCase();
      const isTextAsset = /\.(html?|css|js)$/i.test(lower);
      const isImageAsset = /\.(png|jpe?g|gif|webp|svg)$/i.test(lower);
      if (!isTextAsset && !isImageAsset) continue;
      const rel = (file as File & { webkitRelativePath?: string }).webkitRelativePath || file.name;
      const parts = rel.split('/');
      if (parts.length > 1 && rootFolderName === 'Uploaded Source') {
        rootFolderName = parts[0];
      }
      const key = parts.length > 1 ? parts.slice(1).join('/') : rel;
      if (isImageAsset) {
        files[key] = await new Promise<string>((resolve) => {
          const reader = new FileReader();
          reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
          reader.onerror = () => resolve('');
          reader.readAsDataURL(file);
        });
      } else {
        files[key] = await file.text();
      }
    }

    const htmlPages = Object.keys(files)
      .filter((k) => /\.html?$/i.test(k))
      .sort((a, b) => (a === 'index.html' ? -1 : b === 'index.html' ? 1 : a.localeCompare(b)));

    if (htmlPages.length === 0) {
      setError('No .html file found in the uploaded selection.');
      return;
    }

    const firstPage = htmlPages[0];
    const bundled = bundleUploadedHtml(firstPage, files);
    cancelAllInFlightRuns();
    activeProjectIdRef.current = null;
    setUsingExample(false);
    setIsPastingHtml(false);
    setUploadedProject({ name: rootFolderName, files, htmlPages });
    setSelectedPage(firstPage);
    setHtmlInput(bundled);
    setResult(null);
    setPriorityOrder([]);
    setReviewedMetricIds(new Set());
    setError('');
    if (!productGoal.trim()) {
      void handleAutoGenerateContext(bundled);
    }
  };

  const loadBookingExample = async () => {
    cancelAllInFlightRuns();
    activeProjectIdRef.current = null;
    setUploadedProject(null);
    setIsPastingHtml(false);
    setUsingExample(true);
    const defaultPage = baselinePages[0] || 'index.html';
    setSelectedPage(defaultPage);
    setResult(null);
    setBatchReport(null);
    setPriorityOrder([]);
    setReviewedMetricIds(new Set());
    setError('');
    if (initialHtml && defaultPage === (baselinePages[0] || 'index.html')) {
      setHtmlInput(initialHtml);
      return;
    }
    try {
      const res = await fetch(`/api/checklist?page=${encodeURIComponent(defaultPage)}`);
      const data = await res.json();
      if (res.ok && data.success) setHtmlInput(data.html);
    } catch {
      setHtmlInput(initialHtml);
    }
  };

  const loadPilotFixtures = () => {
    const bundle = buildPilotFixturesBundle();
    const firstPage = bundle.htmlPages[0];
    cancelAllInFlightRuns();
    activeProjectIdRef.current = null;
    setUsingExample(false);
    setIsPastingHtml(false);
    setUploadedProject(bundle);
    setSelectedPage(firstPage);
    setHtmlInput(bundle.files[firstPage]);
    setBaselineViewMode('preview');
    setResult(null);
    setBatchReport(null);
    setPriorityOrder([]);
    setReviewedMetricIds(new Set());
    setError('');
  };

  const clearWorkspaceInput = () => {
    cancelAllInFlightRuns();
    activeProjectIdRef.current = null;
    setUploadedProject(null);
    setUsingExample(false);
    setIsPastingHtml(false);
    setSelectedPage('untitled.html');
    setHtmlInput('');
    setResult(null);
    setBatchReport(null);
    setPriorityOrder([]);
    setReviewedMetricIds(new Set());
    setProductGoal('');
    setBrandKeywords('');
    setThemeColors([]);
    setTargetAudience('');
    setAdditionalContext('');
    setOptimizationGoal('');
    setError('');
  };

  const handleAutoGenerateContext = async (overrideHtml?: string) => {
    const sourceHtml = (overrideHtml ?? htmlInput).trim();
    if (!sourceHtml || isDetectingContext) return;
    setIsDetectingContext(true);
    setError('');
    try {
      const res = await fetch('/api/context/detect', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ html: sourceHtml }),
      });
      const data = await res.json();
      if (!res.ok || !data.success || !data.context) {
        throw new Error(data.error || 'Failed to detect context');
      }
      const ctx = data.context;
      if (ctx.productGoal) setProductGoal(ctx.productGoal);
      if (ctx.brandKeywords) setBrandKeywords(ctx.brandKeywords);
      if (Array.isArray(ctx.themeColors) && ctx.themeColors.length > 0) {
        setThemeColors(ctx.themeColors);
      } else if (ctx.themeColor) {
        setThemeColors([{ hex: ctx.themeColor, role: 'Primary' }]);
      }
      if (ctx.targetAudience) setTargetAudience(ctx.targetAudience);
      if (ctx.additionalContext) setAdditionalContext(ctx.additionalContext);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Context detection failed');
    } finally {
      setIsDetectingContext(false);
    }
  };

  const activePages = uploadedProject ? uploadedProject.htmlPages : usingExample ? baselinePages : [];

  const confirmNeedsReview = (id: string) => {
    setReviewedMetricIds((prev) => new Set(prev).add(id));
    setSelectedMetricIds((prev) => new Set(prev).add(id));
  };

  const selectedReviewCount = useMemo(() => {
    return priorityOrder.filter((id) => {
      if (!selectedMetricIds.has(id)) return false;
      return priorityItemMap.get(id)?.status === 'needsReview';
    }).length;
  }, [priorityOrder, selectedMetricIds, priorityItemMap]);

  const reorderPriority = (fromId: string, toId: string) => {
    if (fromId === toId) return;
    setPriorityOrder((prev) => {
      const fromIdx = prev.indexOf(fromId);
      const toIdx = prev.indexOf(toId);
      if (fromIdx === -1 || toIdx === -1) return prev;
      const copy = [...prev];
      const [moved] = copy.splice(fromIdx, 1);
      copy.splice(toIdx, 0, moved);
      return copy;
    });
  };

  const toggleMetric = (id: string) => {
    setSelectedMetricIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const inspectMetric = (item: ChecklistItemResult) => {
    setInspectedMetricId(item.id);
    if (item.id === 'reflow') {
      setPreviewViewport('mobile320');
    } else {
      setPreviewViewport('desktop');
    }
  };

  const handleCopyHtml = async () => {
    await navigator.clipboard.writeText(activeSnapshot?.html || htmlInput);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  const handleDownloadHtml = () => {
    const content = activeSnapshot?.html || htmlInput;
    const baseName = selectedPage.replace(/\.html?$/i, '') || 'page';
    const suffix = activeSnapshot && activeSnapshot.iteration > 0 ? `-iter-${activeSnapshot.iteration}` : '-audited';
    const blob = new Blob([content], { type: 'text/html;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}${suffix}.html`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const handleApproveSnapshot = async (snapshot: IterationSnapshot) => {
    setApprovedIter(snapshot.iteration);
    const scoreText = `${snapshot.summary.totalPassed}/${snapshot.summary.totalMetrics}`;
    setBatchApprovals((prev) => ({
      ...prev,
      [selectedPage]: {
        label: snapshot.label,
        score: scoreText,
        passRate: snapshot.summary.passRate,
      },
    }));
    if (result) {
      setBatchReport((prev) => {
        if (!prev) return prev;
        const updatedPages = prev.pages.map((p) =>
          p.page === selectedPage ? { ...p, result, summary: snapshot.summary } : p
        );
        return { ...prev, pages: updatedPages };
      });
    }
    try {
      const res = await fetch('/api/checklist', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          page: selectedPage,
          iteration: snapshot.iteration,
          label: snapshot.label,
          score: scoreText,
          html: snapshot.html,
        }),
      });
      const d = await res.json();
      if (d.success && d.approval) {
        setSavedApprovalInfo({
          label: d.approval.label,
          score: d.approval.score,
          approvedAt: d.approval.approvedAt,
        });
      }
    } catch {
      // Keep UI approval state
    }
  };

  return (
    <div className="h-screen flex flex-col bg-[#FBF9FF] text-[#2B2740] text-[14px] overflow-hidden">
      {/* Top App Bar (proofui-main style) */}
      <header className="h-16 flex-none bg-white border-b border-[#E6DFF3] px-5 md:px-7 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 min-w-0">
          <button
            type="button"
            onClick={() => setActiveStage('home')}
            className="text-lg font-semibold tracking-tight text-[#2B2740] hover:text-[#7052B8] transition-colors truncate"
          >
            ProofUI
          </button>
        </div>
      </header>

      <div className="flex-1 min-h-0 flex">
        {/* Collapsible Left Pastel Sidebar (proofui-main style) */}
        <aside
          className={`relative z-40 flex-none bg-[#F0EAFF] border-r border-[#E6DFF3] flex flex-col gap-2.5 transition-all duration-200 ${sidebarCollapsed ? 'w-[68px] px-2.5 py-5 items-center' : 'w-[228px] px-4 py-5'
            }`}
        >
          <div
            className={`flex items-center min-h-[36px] gap-2 w-full ${sidebarCollapsed ? 'justify-center' : 'justify-between px-1'
              }`}
          >
            {!sidebarCollapsed && (
              <span className="text-[11px] font-semibold uppercase tracking-wider text-[#5E5A78]">
                Workspace
              </span>
            )}
            <button
              type="button"
              onClick={() => setSidebarCollapsed((v) => !v)}
              className="relative group w-8 h-8 rounded-xl border border-[#E6DFF3] bg-white hover:bg-[#F8F5FF] text-[#5E5A78] hover:text-[#2B2740] grid place-items-center transition-colors shrink-0"
              title={sidebarCollapsed ? undefined : 'Collapse sidebar'}
              aria-label={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}
            >
              {sidebarCollapsed ? (
                <PanelLeftOpen className="w-4 h-4" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
              {sidebarCollapsed && (
                <span
                  role="tooltip"
                  className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1 rounded-lg bg-[#2B2740] text-white text-xs font-medium whitespace-nowrap shadow-lg opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0 transition-all duration-150 z-50"
                >
                  Expand sidebar
                </span>
              )}
            </button>
          </div>

          <nav className="flex flex-col gap-3 w-full">
            <button
              type="button"
              onClick={() => setActiveStage('home')}
              className={`relative group flex items-center gap-3 rounded-2xl transition-colors text-left ${sidebarCollapsed ? 'w-11 h-11 justify-center mx-auto' : 'min-h-[48px] px-3.5 w-full'
                } ${activeStage === 'home'
                  ? 'bg-white font-semibold text-[#2B2740] shadow-sm'
                  : 'text-[#2B2740] hover:bg-white/60'
                }`}
              title={sidebarCollapsed ? undefined : 'Home'}
            >
              <Home
                className={`w-4 h-4 shrink-0 ${activeStage === 'home' ? 'text-[#7052B8]' : 'text-[#5E5A78]'
                  }`}
              />
              {!sidebarCollapsed ? (
                <span className="text-sm truncate">Home</span>
              ) : (
                <span
                  role="tooltip"
                  className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1 rounded-lg bg-[#2B2740] text-white text-xs font-medium whitespace-nowrap shadow-lg opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0 transition-all duration-150 z-50"
                >
                  Home
                </span>
              )}
            </button>

            <div className="border-t border-[#DCD2F5] pt-3 flex flex-col gap-1.5">
              {!sidebarCollapsed && (
                <div className="px-3.5 pb-0.5 text-[10px] font-bold uppercase tracking-wider text-[#6E6989]">
                  Workflow
                </div>
              )}

              <button
                type="button"
                onClick={() => setActiveStage('input')}
                className={`relative group flex items-center gap-3 rounded-2xl transition-colors text-left ${sidebarCollapsed ? 'w-11 h-11 justify-center mx-auto' : 'min-h-[48px] px-3.5 w-full'
                  } ${activeStage === 'input'
                    ? 'bg-white font-semibold text-[#2B2740] shadow-sm'
                    : 'text-[#2B2740] hover:bg-white/60'
                  }`}
                title={sidebarCollapsed ? undefined : 'Setup'}
              >
                <FolderUp
                  className={`w-4 h-4 shrink-0 ${activeStage === 'input' ? 'text-[#7052B8]' : 'text-[#5E5A78]'
                    }`}
                />
                {!sidebarCollapsed ? (
                  <span className="text-sm truncate">Setup</span>
                ) : (
                  <span
                    role="tooltip"
                    className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1 rounded-lg bg-[#2B2740] text-white text-xs font-medium whitespace-nowrap shadow-lg opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0 transition-all duration-150 z-50"
                  >
                    Setup
                  </span>
                )}
              </button>

              <button
                type="button"
                disabled={!result}
                onClick={() => result && setActiveStage('audit')}
                className={`relative group flex items-center gap-3 rounded-2xl transition-colors text-left disabled:opacity-45 disabled:cursor-not-allowed ${sidebarCollapsed ? 'w-11 h-11 justify-center mx-auto' : 'min-h-[48px] px-3.5 w-full'
                  } ${activeStage === 'audit'
                    ? 'bg-white font-semibold text-[#2B2740] shadow-sm'
                    : 'text-[#2B2740] hover:bg-white/60'
                  }`}
                title={sidebarCollapsed ? undefined : 'Summary'}
              >
                <BarChart3
                  className={`w-4 h-4 shrink-0 ${activeStage === 'audit' ? 'text-[#7052B8]' : 'text-[#5E5A78]'
                    }`}
                />
                {!sidebarCollapsed ? (
                  <span className="text-sm truncate">Summary</span>
                ) : (
                  <span
                    role="tooltip"
                    className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1 rounded-lg bg-[#2B2740] text-white text-xs font-medium whitespace-nowrap shadow-lg opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0 transition-all duration-150 z-50"
                  >
                    Summary
                  </span>
                )}
              </button>

              <button
                type="button"
                disabled={!result}
                onClick={() => result && setActiveStage('optimize')}
                className={`relative group flex items-center gap-3 rounded-2xl transition-colors text-left disabled:opacity-45 disabled:cursor-not-allowed ${sidebarCollapsed ? 'w-11 h-11 justify-center mx-auto' : 'min-h-[48px] px-3.5 w-full'
                  } ${activeStage === 'optimize'
                    ? 'bg-white font-semibold text-[#2B2740] shadow-sm'
                    : 'text-[#2B2740] hover:bg-white/60'
                  }`}
                title={sidebarCollapsed ? undefined : 'Studio (Before & After)'}
              >
                <Layers
                  className={`w-4 h-4 shrink-0 ${activeStage === 'optimize' ? 'text-[#7052B8]' : 'text-[#5E5A78]'
                    }`}
                />
                {!sidebarCollapsed ? (
                  <span className="text-sm truncate">Studio</span>
                ) : (
                  <span
                    role="tooltip"
                    className="pointer-events-none absolute left-full top-1/2 -translate-y-1/2 ml-2.5 px-2.5 py-1 rounded-lg bg-[#2B2740] text-white text-xs font-medium whitespace-nowrap shadow-lg opacity-0 -translate-x-1 group-hover:opacity-100 group-hover:translate-x-0 group-focus-visible:opacity-100 group-focus-visible:translate-x-0 transition-all duration-150 z-50"
                  >
                    Studio
                  </span>
                )}
              </button>
            </div>
          </nav>
        </aside>

        {/* Main Workspace Content */}
        <main
          className={`flex-1 min-w-0 ${activeStage === 'optimize' && result
            ? 'h-full overflow-hidden'
            : 'overflow-y-auto p-6'
            }`}
        >
          <div className={activeStage === 'optimize' && result ? 'h-full w-full' : 'max-w-6xl mx-auto space-y-5'}>

            {/* Stage 0: Canva-style Home (Recent Projects + Quick Start) */}
            {activeStage === 'home' && (
              <div className="space-y-6">
                <section className="rounded-[18px] bg-[#EEE8FF] p-7 md:px-10 md:py-9 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-8">
                  <div className="flex flex-col gap-3.5 max-w-[480px]">
                    <h1 className="text-3xl md:text-[40px] font-bold leading-[1.15] tracking-[-0.01em] text-[#2B2740]">
                      Audit your UI
                      <br />
                      with evidence
                    </h1>
                    <p className="text-sm text-[#5E5A78] leading-relaxed">
                      Add a page and its context. We evaluate 36 UX/UI metrics, generate targeted improvements, and let you compare Before &amp; After in Studio.
                    </p>
                    <div className="flex flex-wrap items-center gap-2.5 pt-1">
                      <button
                        type="button"
                        onClick={() => {
                          clearWorkspaceInput();
                          setActiveStage('input');
                        }}
                        className="inline-flex items-center gap-2 h-10 px-4 rounded-xl bg-[#7052B8] hover:bg-[#5F43A3] text-white text-xs font-semibold shadow-sm transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                        New Project
                      </button>
                    </div>
                  </div>

                  {/* Mini Browser Illustration (from proofui-main #/new) */}
                  <div
                    aria-hidden="true"
                    className="w-full lg:w-[340px] flex-none bg-white rounded-[14px] shadow-[0_6px_20px_rgba(80,60,140,0.1)] overflow-hidden"
                  >
                    <div className="bg-[#E2D9FA] h-[26px] flex items-center gap-1.5 px-3">
                      <span className="w-[5px] h-[5px] rounded-full bg-[#7052B8]" />
                      <span className="w-[5px] h-[5px] rounded-full bg-[#7052B8]" />
                      <span className="w-[5px] h-[5px] rounded-full bg-[#7052B8]" />
                    </div>
                    <div className="px-3.5 pt-4 pb-[18px] flex flex-col gap-2.5">
                      <div className="relative h-2 w-[55%] bg-[#E6DCFF] rounded">
                        <span className="absolute left-[62%] -top-1 w-4 h-4 rounded-full bg-[#FED7C3] text-[#2B2740] text-[9px] font-bold grid place-items-center">
                          1
                        </span>
                      </div>
                      <div className="relative h-[5px] w-[90%] bg-[#EFE9FF] rounded">
                        <span className="absolute right-3.5 -top-1.5 w-4 h-4 rounded-full bg-[#CBB9F7] text-[#2B2740] text-[9px] font-bold grid place-items-center">
                          2
                        </span>
                      </div>
                      <div className="grid grid-cols-[1.25fr_1fr] gap-2 mt-1">
                        <div className="bg-[#F6F2FF] rounded-md min-h-[66px]" />
                        <div className="flex flex-col gap-2">
                          <div className="bg-[#F6F2FF] rounded-md min-h-[42px]" />
                          <div className="relative h-[18px] bg-[#7052B8] rounded">
                            <span className="absolute -left-2 -top-2.5 w-4 h-4 rounded-full bg-[#BCEFD5] text-[#2B2740] text-[9px] font-bold grid place-items-center">
                              3
                            </span>
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                </section>

                <section className="space-y-4">
                  {(() => {
                    const activeProjects = recentProjects.filter((p) => !p.trashedAt);
                    const trashedProjects = recentProjects.filter((p) => Boolean(p.trashedAt));
                    const visibleList = (homeFolder === 'trash' ? trashedProjects : activeProjects)
                      .filter((p) =>
                        !homeSearchQuery.trim()
                          ? true
                          : p.name.toLowerCase().includes(homeSearchQuery.trim().toLowerCase())
                      )
                      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));

                    return (
                      <>
                        <div className="flex flex-wrap items-center justify-between gap-3">
                          <div className="flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => setHomeFolder('recent')}
                              className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${homeFolder === 'recent'
                                ? 'bg-[#F0EAFF] text-[#5F43A3]'
                                : 'text-[#5E5A78] hover:bg-[#FAF7FF]'
                                }`}
                            >
                              <span>Recent projects</span>
                              <span className="px-1.5 py-0.5 rounded-full bg-white text-[#5F43A3] text-[11px] font-semibold">
                                {activeProjects.length}
                              </span>
                            </button>
                            {(trashedProjects.length > 0 || homeFolder === 'trash') && (
                              <button
                                type="button"
                                onClick={() => setHomeFolder('trash')}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition-colors ${homeFolder === 'trash'
                                  ? 'bg-[#FED7C3] text-[#7C2B1B]'
                                  : 'text-[#5E5A78] hover:bg-[#FAF7FF]'
                                  }`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                                <span>Trash</span>
                                <span className="px-1.5 py-0.5 rounded-full bg-white text-[#7C2B1B] text-[11px] font-semibold">
                                  {trashedProjects.length}
                                </span>
                              </button>
                            )}
                          </div>
                          <div className="flex items-center gap-2 w-full sm:w-auto">
                            {homeFolder === 'trash' && trashedProjects.length > 0 && (
                              <button
                                type="button"
                                onClick={emptyTrash}
                                className="h-9 px-3 rounded-xl border border-[#E88B68] bg-[#FFF5F0] hover:bg-[#FED7C3] text-[#B42318] text-xs font-semibold transition-colors shrink-0"
                              >
                                Empty trash
                              </button>
                            )}
                            {(homeFolder === 'trash' ? trashedProjects.length : activeProjects.length) > 0 && (
                              <div className="relative w-full sm:w-64">
                                <Search className="w-3.5 h-3.5 text-[#5E5A78] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                                <input
                                  type="text"
                                  value={homeSearchQuery}
                                  onChange={(e) => setHomeSearchQuery(e.target.value)}
                                  placeholder={homeFolder === 'trash' ? 'Search trash...' : 'Search recent projects...'}
                                  className="w-full h-9 pl-8 pr-3 rounded-xl bg-white border border-[#CFC4EC] focus:border-[#7052B8] focus:outline-none text-xs text-[#2B2740] placeholder:text-[#5E5A78]"
                                />
                              </div>
                            )}
                          </div>
                        </div>

                        {visibleList.length === 0 ? (
                          <div className="rounded-2xl bg-white border border-dashed border-[#CBB9F7] p-10 text-center space-y-2">
                            <div className="text-sm font-semibold text-[#2B2740]">
                              {homeFolder === 'trash' ? 'Trash is empty' : 'No recent projects yet'}
                            </div>
                            <p className="text-xs text-[#5E5A78] max-w-md mx-auto">
                              {homeFolder === 'trash'
                                ? 'Projects you move to trash will appear here until you restore or permanently delete them.'
                                : (
                                  <>
                                    Run your first audit or optimization in <strong className="text-[#2B2740]">Setup</strong> and it will automatically appear here for quick reopening.
                                  </>
                                )}
                            </p>
                          </div>
                        ) : (
                          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-4">
                            {visibleList.map((proj) => {
                              const targetSnap = getProjectTargetSnapshot(proj);
                              const isMultiPage = Boolean(
                                proj.batchReport && proj.batchReport.pages.length > 1
                              );
                              const displayPassRate = isMultiPage
                                ? proj.batchReport!.aggregate.avgPassRate
                                : targetSnap?.summary.passRate;
                              const previewHtml = targetSnap?.html || proj.htmlInput;
                              const isApproved = proj.approvedIter !== null;
                              const isMenuOpen = openMenuProjectId === proj.id;
                              const isRenaming = renamingProjectId === proj.id;
                              const commitRename = () => {
                                renameRecentProject(proj.id, renameDraft);
                                setRenamingProjectId(null);
                              };
                              return (
                                <div
                                  key={proj.id}
                                  className="group relative rounded-2xl bg-white border border-[#E6DFF3] hover:border-[#7052B8] hover:shadow-md transition-all flex flex-col"
                                >
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (!isRenaming && !proj.trashedAt) openRecentProject(proj);
                                    }}
                                    className={`text-left flex flex-col w-full ${proj.trashedAt ? 'opacity-80 cursor-default' : ''}`}
                                  >
                                    <ProjectPreviewThumbnail title={`Preview ${proj.name}`} html={previewHtml} />
                                  </button>
                                  <div
                                    onClick={() => {
                                      if (!isRenaming && !proj.trashedAt) openRecentProject(proj);
                                    }}
                                    className={`p-3.5 space-y-2 flex-1 flex flex-col justify-between ${isRenaming || proj.trashedAt ? '' : 'cursor-pointer'
                                      }`}
                                  >
                                    {isRenaming ? (
                                      <input
                                        type="text"
                                        autoFocus
                                        value={renameDraft}
                                        onChange={(e) => setRenameDraft(e.target.value)}
                                        onClick={(e) => e.stopPropagation()}
                                        onBlur={commitRename}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Enter') {
                                            e.preventDefault();
                                            commitRename();
                                          } else if (e.key === 'Escape') {
                                            e.preventDefault();
                                            setRenamingProjectId(null);
                                          }
                                        }}
                                        aria-label="Rename project"
                                        className="w-full px-2 py-1 rounded-lg border border-[#7052B8] bg-[#FAF7FF] text-xs font-semibold text-[#2B2740] focus:outline-none focus:ring-2 focus:ring-[#7052B8]/30"
                                      />
                                    ) : (
                                      <div className="font-semibold text-xs text-[#2B2740] truncate pr-6">
                                        {formatProjectDisplayName(proj.name)}
                                      </div>
                                    )}
                                    <div className="flex flex-wrap items-center gap-1.5">
                                      {typeof displayPassRate === 'number' && (
                                        <span
                                          title={
                                            isMultiPage
                                              ? 'Overall project pass rate'
                                              : targetSnap
                                                ? `${targetSnap.label} pass rate`
                                                : undefined
                                          }
                                          className={`px-2 py-0.5 rounded-full text-[10px] font-semibold ${displayPassRate >= 80
                                            ? 'bg-[#BCEFD5] text-[#0E6B47]'
                                            : displayPassRate >= 60
                                              ? 'bg-[#FEEAA7] text-[#783F04]'
                                              : 'bg-[#FED7C3] text-[#7C2B1B]'
                                            }`}
                                        >
                                          {displayPassRate}%
                                        </span>
                                      )}
                                      <span className="px-2 py-0.5 rounded-full bg-[#F0EAFF] text-[#5E5A78] text-[10px] font-medium">
                                        {(proj.pageCount ?? 1)} {(proj.pageCount ?? 1) === 1 ? 'page' : 'pages'}
                                      </span>
                                      {proj.pinned && (
                                        <span
                                          title="Pinned to top"
                                          className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-[#FEEAA7] text-[#783F04] text-[10px] font-semibold"
                                        >
                                          <Pin className="w-2.5 h-2.5" />
                                        </span>
                                      )}
                                      {isApproved && (
                                        <span className="px-2 py-0.5 rounded-full bg-[#7052B8] text-white text-[10px] font-semibold">
                                          Approved
                                        </span>
                                      )}
                                    </div>
                                  </div>
                                  <div
                                    className={`absolute top-2 right-2 ${isMenuOpen ? 'z-30' : 'z-20'}`}
                                    onMouseDown={(e) => e.stopPropagation()}
                                  >
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        if (isMenuOpen) {
                                          setOpenMenuProjectId(null);
                                        } else {
                                          const rect = e.currentTarget.getBoundingClientRect();
                                          setOpenMenuSide(
                                            rect.right + 210 > window.innerWidth ? 'left' : 'right'
                                          );
                                          setOpenMenuProjectId(proj.id);
                                        }
                                      }}
                                      title="Project actions"
                                      aria-label="Project actions"
                                      aria-expanded={isMenuOpen}
                                      style={{ minWidth: 0, minHeight: 0, width: 22, height: 22, padding: 0 }}
                                      className={`rounded-full bg-white/95 border border-[#E6DFF3] text-[#5E5A78] hover:text-[#2B2740] hover:border-[#CBB9F7] transition-opacity grid place-items-center shadow-sm ${isMenuOpen ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
                                        }`}
                                    >
                                      <MoreHorizontal className="w-3.5 h-3.5" />
                                    </button>
                                    {isMenuOpen && (
                                      <div
                                        role="menu"
                                        className={`absolute top-0 w-48 rounded-xl bg-white border border-[#E6DFF3] shadow-xl overflow-hidden text-xs ${openMenuSide === 'left' ? 'right-full mr-2' : 'left-full ml-2'
                                          }`}
                                      >
                                        {proj.trashedAt ? (
                                          <>
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuProjectId(null);
                                                restoreProjectFromTrash(proj.id);
                                              }}
                                              className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#2B2740] hover:bg-[#F5F0FF] transition-colors"
                                            >
                                              <RotateCcw className="w-3.5 h-3.5 text-[#7052B8]" />
                                              <span>Restore</span>
                                            </button>
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuProjectId(null);
                                                permanentlyDeleteProject(proj.id);
                                              }}
                                              className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#B42318] hover:bg-[#FED7C3]/60 transition-colors"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                              <span>Delete permanently</span>
                                            </button>
                                          </>
                                        ) : (
                                          <>
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuProjectId(null);
                                                setRenamingProjectId(proj.id);
                                                setRenameDraft(proj.name);
                                              }}
                                              className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#2B2740] hover:bg-[#F5F0FF] transition-colors"
                                            >
                                              <Pencil className="w-3.5 h-3.5 text-[#7052B8]" />
                                              <span>Rename</span>
                                            </button>
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuProjectId(null);
                                                duplicateRecentProject(proj);
                                              }}
                                              className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#2B2740] hover:bg-[#F5F0FF] transition-colors"
                                            >
                                              <CopyPlus className="w-3.5 h-3.5 text-[#7052B8]" />
                                              <span>Duplicate</span>
                                            </button>
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuProjectId(null);
                                                togglePinProject(proj.id);
                                              }}
                                              className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#2B2740] hover:bg-[#F5F0FF] transition-colors"
                                            >
                                              {proj.pinned ? (
                                                <>
                                                  <PinOff className="w-3.5 h-3.5 text-[#7052B8]" />
                                                  <span>Unpin</span>
                                                </>
                                              ) : (
                                                <>
                                                  <Pin className="w-3.5 h-3.5 text-[#7052B8]" />
                                                  <span>Pin to top</span>
                                                </>
                                              )}
                                            </button>
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuProjectId(null);
                                                toggleApproveProject(proj);
                                              }}
                                              className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#2B2740] hover:bg-[#F5F0FF] transition-colors"
                                            >
                                              <CheckCircle2 className="w-3.5 h-3.5 text-[#0E6B47]" />
                                              <span>{isApproved ? 'Unapprove' : 'Mark as Approved'}</span>
                                            </button>
                                            <div className="my-1 border-t border-[#F0EAFF]" />
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuProjectId(null);
                                                void copyProjectHtml(proj);
                                              }}
                                              className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#2B2740] hover:bg-[#F5F0FF] transition-colors"
                                            >
                                              <Copy className="w-3.5 h-3.5 text-[#5E5A78]" />
                                              <span>Copy HTML</span>
                                            </button>
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuProjectId(null);
                                                downloadProjectHtml(proj);
                                              }}
                                              className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#2B2740] hover:bg-[#F5F0FF] transition-colors"
                                            >
                                              <Download className="w-3.5 h-3.5 text-[#5E5A78]" />
                                              <span>Download HTML</span>
                                            </button>
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuProjectId(null);
                                                exportProjectReport(proj);
                                              }}
                                              className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#2B2740] hover:bg-[#F5F0FF] transition-colors"
                                            >
                                              <FileText className="w-3.5 h-3.5 text-[#5E5A78]" />
                                              <span>Export Audit Report</span>
                                            </button>
                                            <div className="my-1 border-t border-[#F0EAFF]" />
                                            <button
                                              type="button"
                                              role="menuitem"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                setOpenMenuProjectId(null);
                                                moveProjectToTrash(proj.id);
                                              }}
                                              className="w-full px-3 py-1.5 text-left flex items-center gap-2 text-[#B42318] hover:bg-[#FED7C3]/60 transition-colors"
                                            >
                                              <Trash2 className="w-3.5 h-3.5" />
                                              <span>Move to trash</span>
                                            </button>
                                          </>
                                        )}
                                      </div>
                                    )}
                                  </div>
                                </div>
                              );
                            })}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </section>
              </div>
            )}

            {/* Stage 1: Input & Context */}
            {activeStage === 'input' && (
              <section className="rounded-xl bg-white border border-[#E6DFF3] p-4 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-xs font-semibold text-[#2B2740]">Input &amp; Context</span>
                    {!usingExample && !uploadedProject && !htmlInput.trim() && !isPastingHtml && (
                      <>
                        {baselinePages.length > 0 && (
                          <button
                            type="button"
                            onClick={() => void loadBookingExample()}
                            className="!min-h-0 !min-w-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[#F3F0F8] border border-[#E6DFF3] hover:bg-[#F0EAFF] text-[11px] text-[#5E5A78] hover:text-[#2B2740] transition-colors"
                            title="Load sample Booking pages"
                          >
                            <Sparkles className="w-3 h-3 text-[#7052B8]" />
                            Example: Booking
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={loadPilotFixtures}
                          className="!min-h-0 !min-w-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[#F3F0F8] border border-[#E6DFF3] hover:bg-[#F0EAFF] text-[11px] text-[#5E5A78] hover:text-[#2B2740] transition-colors"
                          title="Load all 12 Pilot Fixtures (UI-01 to UI-12)"
                        >
                          <Layers className="w-3 h-3 text-[#7052B8]" />
                          Pilot Fixtures (UI-01–12)
                        </button>
                      </>
                    )}
                    {(uploadedProject || usingExample || isPastingHtml || htmlInput.trim().length > 0) && (
                      <button
                        type="button"
                        disabled={loadingPhase !== 'idle'}
                        onClick={clearWorkspaceInput}
                        className="!min-h-0 !min-w-0 inline-flex items-center gap-1 h-7 px-2.5 rounded-full bg-[#F3F0F8] border border-[#E6DFF3] hover:bg-[#F0EAFF] hover:text-[#2B2740] text-[11px] text-[#5E5A78] transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                        title="Clear uploaded source and start over"
                      >
                        <X className="w-3 h-3" />
                        Clear
                      </button>
                    )}
                  </div>
                </div>

                {/* Upload Source Code Section (hidden once files/example/HTML are loaded) */}
                {!uploadedProject && !usingExample && !isPastingHtml && !htmlInput.trim() && (
                  <div
                    onDragOver={(e) => {
                      e.preventDefault();
                      setIsDragging(true);
                    }}
                    onDragLeave={() => setIsDragging(false)}
                    onDrop={(e) => {
                      e.preventDefault();
                      setIsDragging(false);
                      void handleUploadedFileList(e.dataTransfer.files);
                    }}
                    className={`rounded-lg border border-dashed px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 transition-colors ${isDragging
                      ? 'border-[#7052B8] bg-[#E6DCFF]/60'
                      : 'border-[#CBB9F7] bg-[#FBF9FF]'
                      }`}
                  >
                    <div className="flex items-center gap-2.5 text-xs">
                      <Upload className="w-4 h-4 text-[#7052B8] shrink-0" />
                      <div className="space-y-0.5">
                        <div className="text-[#5E5A78]">
                          Drop a <strong className="text-[#2B2740]">website folder</strong> or <strong className="text-[#2B2740]">HTML/CSS/JS files</strong> here
                        </div>
                        <div className="text-[11px] text-[#5E5A78]">
                          or{' '}
                          <button
                            type="button"
                            onClick={() => {
                              setIsPastingHtml(true);
                              setBaselineViewMode('code');
                              window.setTimeout(() => {
                                pasteTextareaRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
                                pasteTextareaRef.current?.focus();
                              }, 50);
                            }}
                            className="!min-h-0 !min-w-0 underline text-[#5E5A78] hover:text-[#2B2740] transition-colors"
                          >
                            Paste HTML
                          </button>
                        </div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        ref={fileInputRef}
                        type="file"
                        multiple
                        accept=".html,.htm,.css,.js,.png,.jpg,.jpeg,.gif,.webp,.svg"
                        className="hidden"
                        onChange={(e) => {
                          void handleUploadedFileList(e.target.files);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => fileInputRef.current?.click()}
                        className="!min-h-0 !min-w-0 inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-white border border-[#CBB9F7] hover:bg-[#F8F5FF] text-xs font-medium text-[#2B2740] transition-colors"
                      >
                        <Upload className="w-3.5 h-3.5 text-[#7052B8]" />
                        Select Files
                      </button>
                      <input
                        ref={folderInputRef}
                        type="file"
                        // @ts-expect-error webkitdirectory is standard in Chromium/Safari for folder upload
                        webkitdirectory=""
                        directory=""
                        className="hidden"
                        onChange={(e) => {
                          void handleUploadedFileList(e.target.files);
                          e.target.value = '';
                        }}
                      />
                      <button
                        type="button"
                        onClick={() => folderInputRef.current?.click()}
                        className="!min-h-0 !min-w-0 inline-flex items-center gap-1.5 h-7 px-3 rounded-full bg-[#F0EAFF] hover:bg-[#E6DCFF] text-xs font-medium text-[#2B2740] transition-colors"
                      >
                        <FolderUp className="w-3.5 h-3.5" />
                        Upload Folder
                      </button>
                    </div>
                  </div>
                )}

                <fieldset
                  disabled={loadingPhase !== 'idle'}
                  className={`space-y-3 pt-1 border-0 p-0 m-0 min-w-0 transition-opacity ${loadingPhase !== 'idle' ? 'opacity-65 pointer-events-none select-none' : ''
                    }`}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div>
                      <div className="text-xs font-medium text-[#2B2740]">Product Context</div>
                      <p className="text-[11px] text-[#5E5A78] mt-0.5">
                        Provide design goals, branding, or audience to guide context-aware AI critiques.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleAutoGenerateContext()}
                      disabled={!htmlInput.trim() || isDetectingContext}
                      className="!min-h-0 !min-w-0 inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-[#F0EAFF] hover:bg-[#E6DCFF] disabled:opacity-40 disabled:cursor-not-allowed text-[11px] font-medium text-[#2B2740] transition-colors shrink-0"
                      title="Analyze HTML with AI to detect Product Goal, Brand Keywords, Theme Colors, Target Audience, and Additional Context"
                    >
                      {isDetectingContext ? (
                        <Loader2 className="w-3 h-3 animate-spin" />
                      ) : (
                        <Sparkles className="w-3 h-3 text-[#7052B8]" />
                      )}
                      {isDetectingContext ? 'Analyzing with AI...' : 'Auto-generate context'}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label htmlFor="ctx-product-goal" className="block text-[11px] font-medium text-[#5E5A78]">
                        Product Goal
                      </label>
                      <textarea
                        id="ctx-product-goal"
                        rows={2}
                        value={productGoal}
                        onChange={(e) => setProductGoal(e.target.value)}
                        placeholder="Help students find and register for courses easily."
                        className="w-full px-3 py-1.5 rounded-lg bg-[#FBF9FF] border border-[#CFC4EC] text-xs leading-relaxed resize-y"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="ctx-audience" className="block text-[11px] font-medium text-[#5E5A78]">
                        Target Audience
                      </label>
                      <textarea
                        id="ctx-audience"
                        rows={2}
                        value={targetAudience}
                        onChange={(e) => setTargetAudience(e.target.value)}
                        placeholder="University students using mobile devices"
                        className="w-full px-3 py-1.5 rounded-lg bg-[#FBF9FF] border border-[#CFC4EC] text-xs leading-relaxed resize-y"
                      />
                    </div>
                    <div className="space-y-1">
                      <label htmlFor="ctx-brand-keywords" className="block text-[11px] font-medium text-[#5E5A78]">
                        Brand Keywords
                      </label>
                      <input
                        id="ctx-brand-keywords"
                        value={brandKeywords}
                        onChange={(e) => setBrandKeywords(e.target.value)}
                        placeholder="Friendly, trustworthy, clear"
                        className="w-full h-8 px-3 rounded-lg bg-[#FBF9FF] border border-[#CFC4EC] text-xs"
                      />
                    </div>
                    <div className="space-y-1">
                      <span className="block text-[11px] font-medium text-[#5E5A78]">
                        Theme Colors
                      </span>
                      <div className="flex flex-wrap items-center justify-between gap-1.5 min-h-[32px] px-2 py-[3px] rounded-lg bg-[#FBF9FF] border border-[#CFC4EC]">
                        <div className="flex flex-wrap items-center gap-1.5 flex-1 min-w-0">
                          {themeColors.length === 0 && (
                            <span className="text-xs text-[#5E5A78] px-1">
                              Add brand colors (e.g. Primary, Accent)
                            </span>
                          )}
                          {themeColors.map((c, idx) => {
                            const safeHex = /^#[0-9a-f]{6}$/i.test(c.hex.trim())
                              ? c.hex.trim()
                              : '#2563EB';
                            return (
                              <div
                                key={`${c.hex}-${idx}`}
                                className="inline-flex items-center gap-1.5 h-6 pl-1.5 pr-1 rounded-full bg-white border border-[#CFC4EC] text-[11px]"
                              >
                                <label
                                  title="Pick color"
                                  style={{ backgroundColor: safeHex }}
                                  className="relative w-3.5 h-3.5 rounded-full ring-1 ring-white/25 cursor-pointer shrink-0 overflow-hidden"
                                >
                                  <input
                                    type="color"
                                    aria-label={`Color ${idx + 1}`}
                                    value={safeHex}
                                    onChange={(e) => {
                                      const nextHex = e.target.value.toUpperCase();
                                      setThemeColors((prev) =>
                                        prev.map((item, i) => (i === idx ? { ...item, hex: nextHex } : item))
                                      );
                                    }}
                                    className="absolute inset-0 opacity-0 w-full h-full cursor-pointer"
                                  />
                                </label>
                                <input
                                  value={c.hex}
                                  onChange={(e) => {
                                    const val = e.target.value;
                                    setThemeColors((prev) =>
                                      prev.map((item, i) => (i === idx ? { ...item, hex: val } : item))
                                    );
                                  }}
                                  className="w-[62px] bg-transparent font-mono text-[11px] uppercase text-[#2B2740] focus:outline-none"
                                  placeholder="#2563EB"
                                />
                                <select
                                  aria-label={`Color ${idx + 1} role`}
                                  value={c.role}
                                  onChange={(e) => {
                                    const role = e.target.value;
                                    setThemeColors((prev) =>
                                      prev.map((item, i) => (i === idx ? { ...item, role } : item))
                                    );
                                  }}
                                  className="bg-transparent text-[10px] text-[#5E5A78] focus:outline-none cursor-pointer"
                                >
                                  <option value="Primary">Primary</option>
                                  <option value="Secondary">Secondary</option>
                                  <option value="Accent">Accent</option>
                                  <option value="Highlight">Highlight</option>
                                </select>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setThemeColors((prev) => prev.filter((_, i) => i !== idx))
                                  }
                                  className="!min-h-0 !min-w-0 p-0.5 rounded-full hover:bg-[#F0EAFF] text-[#5E5A78] hover:text-[#2B2740]"
                                  title="Remove color"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </div>
                            );
                          })}
                        </div>
                        {themeColors.length < 6 && (
                          <button
                            type="button"
                            onClick={() => {
                              const defaultRoles = ['Primary', 'Secondary', 'Accent', 'Highlight'];
                              const nextRole = defaultRoles[themeColors.length] || 'Accent';
                              setThemeColors((prev) => [...prev, { hex: '#2563EB', role: nextRole }]);
                            }}
                            className="!min-h-0 !min-w-0 inline-flex items-center gap-1 h-6 px-2.5 rounded-full bg-[#F0EAFF] hover:bg-[#E6DCFF] text-[10px] font-medium text-[#2B2740] transition-colors shrink-0"
                          >
                            + Add color
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="space-y-1">
                    <label htmlFor="ctx-additional" className="block text-[11px] font-medium text-[#5E5A78]">
                      Others / Additional Context
                    </label>
                    <textarea
                      id="ctx-additional"
                      rows={2}
                      value={additionalContext}
                      onChange={(e) => setAdditionalContext(e.target.value)}
                      placeholder="Key task, platform, language, design constraints or evaluation focus"
                      className="w-full px-3 py-1.5 rounded-lg bg-[#FBF9FF] border border-[#CFC4EC] text-xs resize-y"
                    />
                  </div>
                </fieldset>

                {(htmlInput.trim() || isPastingHtml || baselineViewMode === 'code') && (
                  <div className="space-y-2">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2">
                        <span className="text-[11px] font-medium text-[#5E5A78]">
                          {baselineViewMode === 'preview' ? 'Live Preview' : 'HTML Source'}
                        </span>
                        {activePages.length > 0 && (
                          <div ref={pageMenuRef} className="relative">
                            <button
                              type="button"
                              disabled={loadingPhase !== 'idle'}
                              title={uploadedProject ? uploadedProject.name : baselineDir}
                              onClick={() => setPageMenuOpen((v) => !v)}
                              className="!min-h-0 !min-w-0 inline-flex items-center gap-1.5 h-6 px-2.5 rounded-full bg-[#F3F0F8] border border-[#E6DFF3] hover:bg-[#5F43A3] hover:text-white hover:border-[#CBB9F7] text-[11px] font-medium text-[#2B2740] transition-colors disabled:opacity-45 disabled:cursor-not-allowed"
                            >
                              <span className="truncate max-w-[180px]" title={selectedPage}>
                                {formatPageDisplayTitle(selectedPage, htmlInput)}
                              </span>
                              <ChevronDown
                                className={`w-3 h-3 text-[#5E5A78] transition-transform duration-150 ${pageMenuOpen ? 'rotate-180' : ''
                                  }`}
                              />
                            </button>
                            {pageMenuOpen && (
                              <div className="absolute left-0 top-full mt-1.5 z-40 min-w-[200px] max-w-[280px] max-h-[260px] overflow-y-auto rounded-xl bg-white border border-[#CFC4EC] shadow-2xl p-1 space-y-0.5">
                                {activePages.map((p) => {
                                  const isSelected = p === selectedPage;
                                  return (
                                    <button
                                      key={p}
                                      type="button"
                                      onClick={async () => {
                                        if (p !== selectedPage) {
                                          cancelSinglePagePipeline();
                                        }
                                        setPageMenuOpen(false);
                                        setSelectedPage(p);
                                        setError('');
                                        setResult(null);
                                        setPriorityOrder([]);
                                        setReviewedMetricIds(new Set());
                                        if (uploadedProject) {
                                          setHtmlInput(bundleUploadedHtml(p, uploadedProject.files));
                                          return;
                                        }
                                        try {
                                          const res = await fetch(`/api/checklist?page=${encodeURIComponent(p)}`);
                                          const data = await res.json();
                                          if (res.ok && data.success) {
                                            setHtmlInput(data.html);
                                          } else {
                                            setError(data.error || 'Failed to load page');
                                          }
                                        } catch {
                                          setError('Failed to load baseline page');
                                        }
                                      }}
                                      className={`!min-h-0 !min-w-0 w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg text-left text-[11px] transition-colors ${isSelected
                                        ? 'bg-[#5B5470] text-white font-medium'
                                        : 'text-[#2B2740] hover:bg-[#F0EAFF] hover:text-[#2B2740]'
                                        }`}
                                    >
                                      <span className="truncate" title={p}>
                                        {formatPageDisplayTitle(p)}
                                      </span>
                                      {isSelected && <Check className="w-3 h-3 text-[#7052B8] shrink-0" />}
                                    </button>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {activePages.length > 1 && (
                          <div
                            className="inline-flex items-center rounded-full bg-[#F3F0F8] p-0.5 border border-[#E6DFF3] gap-0.5"
                            title="Choose audit scope"
                          >
                            <button
                              type="button"
                              disabled={loadingPhase !== 'idle'}
                              onClick={() => setAuditScope('current')}
                              className={`!min-h-0 !min-w-0 inline-flex items-center h-6 px-2.5 rounded-full text-[11px] transition-colors disabled:opacity-50 ${auditScope === 'current'
                                ? 'bg-[#5B5470] text-white font-medium shadow-sm'
                                : 'text-[#5E5A78] hover:text-[#2B2740]'
                                }`}
                            >
                              Current Page
                            </button>
                            <button
                              type="button"
                              disabled={loadingPhase !== 'idle'}
                              onClick={() => setAuditScope('all')}
                              className={`!min-h-0 !min-w-0 inline-flex items-center h-6 px-2.5 rounded-full text-[11px] transition-colors disabled:opacity-50 ${auditScope === 'all'
                                ? 'bg-[#5B5470] text-white font-medium shadow-sm'
                                : 'text-[#5E5A78] hover:text-[#2B2740]'
                                }`}
                            >
                              All Pages ({activePages.length})
                            </button>
                          </div>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            if (activePages.length > 1 && auditScope === 'all') {
                              void runBatchAudit();
                            } else {
                              void runPipeline('audit');
                            }
                          }}
                          disabled={
                            loadingPhase !== 'idle' ||
                            (!(activePages.length > 1 && auditScope === 'all') && !htmlInput.trim())
                          }
                          className="!min-h-0 !min-w-0 inline-flex items-center gap-1.5 h-7 px-3.5 rounded-full bg-[#7052B8] text-white font-medium text-xs hover:bg-[#5F43A3] transition-colors disabled:opacity-50"
                        >
                          {loadingPhase === 'audit' || loadingPhase === 'batch' ? (
                            <Loader2 className="w-3 h-3 animate-spin" />
                          ) : (
                            <Play className="w-3 h-3" />
                          )}
                          {batchProgress
                            ? `Auditing ${batchProgress.current}/${batchProgress.total}: ${batchProgress.currentPage}`
                            : loadingPhase === 'audit' || loadingPhase === 'batch'
                              ? 'Auditing...'
                              : 'Run Audit'}
                        </button>
                      </div>
                    </div>
                    {baselineViewMode === 'preview' ? (
                      <div className="rounded-lg border border-[#CFC4EC] bg-white overflow-hidden">
                        <iframe
                          title="Baseline Input Preview"
                          srcDoc={htmlInput}
                          sandbox="allow-same-origin"
                          className="w-full h-[460px] bg-white border-0"
                        />
                      </div>
                    ) : (
                      <textarea
                        ref={pasteTextareaRef}
                        value={htmlInput}
                        disabled={loadingPhase !== 'idle'}
                        onChange={(e) => setHtmlInput(e.target.value)}
                        rows={18}
                        placeholder="Paste HTML source..."
                        className="w-full p-3 rounded-lg bg-[#FBF9FF] border border-[#CFC4EC] font-mono text-xs text-[#2B2740] focus:outline-none focus:border-white/30 disabled:opacity-65"
                      />
                    )}
                    <div className="flex justify-end">
                      <div className="inline-flex items-center rounded-full bg-[#F3F0F8] p-0.5 border border-[#E6DFF3] gap-0.5">
                        <button
                          type="button"
                          onClick={() => setBaselineViewMode('preview')}
                          title="Preview"
                          aria-label="Preview"
                          className={`!min-h-0 !min-w-0 inline-flex items-center justify-center h-6 px-2 rounded-full transition-colors ${baselineViewMode === 'preview'
                            ? 'bg-[#5B5470] text-white shadow-sm'
                            : 'text-[#5E5A78] hover:text-[#2B2740]'
                            }`}
                        >
                          <Eye className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setBaselineViewMode('code')}
                          title="Source Code"
                          aria-label="Source Code"
                          className={`!min-h-0 !min-w-0 inline-flex items-center justify-center h-6 px-2 rounded-full transition-colors ${baselineViewMode === 'code'
                            ? 'bg-[#5B5470] text-white shadow-sm'
                            : 'text-[#5E5A78] hover:text-[#2B2740]'
                            }`}
                        >
                          <Code2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  </div>
                )}

                {error && <div className="text-xs text-[#B42318]">{error}</div>}
              </section>
            )}

            {/* Stage 2: Summary & Report (Header + 4 Tiles first, then Batch Table, Pillar Breakdown, Top Issues) */}
            {activeStage === 'audit' && result && activeSnapshot && (
              <div className="space-y-5">
                <div className="rounded-2xl bg-white border border-[#E6DFF3] p-5 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-xs text-[#5E5A78]">Project Summary &amp; Report</div>
                    <div className="flex flex-wrap items-center gap-2 mt-0.5">
                      <span className="relative group/pagetitle inline-flex items-center">
                        <h1 className="text-xl font-bold text-[#2B2740]">
                          {formatPageDisplayTitle(selectedPage, htmlInput)}
                        </h1>
                        <span
                          role="tooltip"
                          className="pointer-events-none absolute left-0 top-full mt-1 px-2 py-0.5 rounded-md bg-[#2B2740] text-white font-mono text-[11px] font-normal whitespace-nowrap shadow-lg opacity-0 group-hover/pagetitle:opacity-100 transition-opacity duration-150 z-30"
                        >
                          {selectedPage}
                        </span>
                      </span>
                      {approvedIter !== null ? (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#7052B8] text-white font-semibold">
                          Approved ({activeSnapshot.summary.passRate}%)
                        </span>
                      ) : hasOptimizationRuns ? (
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#FEEAA7] border border-[#E6AE35] text-[#783F04] font-semibold">
                          Draft ({activeSnapshot.summary.passRate}%)
                        </span>
                      ) : null}
                    </div>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <div
                      className="relative"
                      onMouseDown={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => setSummaryExportOpen((prev) => !prev)}
                        aria-haspopup="menu"
                        aria-expanded={summaryExportOpen}
                        className="inline-flex items-center gap-1.5 h-9 px-3.5 rounded-xl border border-[#CBB9F7] bg-white hover:bg-[#F8F5FF] text-xs font-medium text-[#2B2740] transition-colors"
                      >
                        <Download className="w-3.5 h-3.5 text-[#7052B8]" />
                        <span>Export</span>
                        <ChevronDown
                          className={`w-3.5 h-3.5 text-[#5E5A78] transition-transform ${summaryExportOpen ? 'rotate-180' : ''
                            }`}
                        />
                      </button>
                      {summaryExportOpen && (
                        <div
                          role="menu"
                          className="absolute right-0 mt-1.5 w-52 rounded-xl bg-white border border-[#E6DFF3] shadow-xl overflow-hidden text-xs z-30"
                        >
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setSummaryExportOpen(false);
                              const md = buildMarkdownAuditReport({
                                name: uploadedProject?.name ? `${uploadedProject.name} — ${selectedPage}` : selectedPage,
                                pageCount: uploadedProject?.htmlPages.length || (usingExample ? baselinePages.length : 1),
                                isApproved: approvedIter !== null,
                                snapshot: activeSnapshot,
                              });
                              triggerFileDownload(
                                `${toSafeSlug(selectedPage)}-audit-report.md`,
                                md,
                                'text/markdown;charset=utf-8'
                              );
                            }}
                            className="w-full px-3 py-2 text-left flex items-center gap-2 text-[#2B2740] hover:bg-[#F5F0FF] transition-colors"
                          >
                            <FileText className="w-3.5 h-3.5 text-[#7052B8]" />
                            <span>Audit Report (.md)</span>
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setSummaryExportOpen(false);
                              downloadJsonFile(`${selectedPage.replace(/\.html?$/i, '')}-audit.json`, activeSnapshot);
                            }}
                            className="w-full px-3 py-2 text-left flex items-center gap-2 text-[#2B2740] hover:bg-[#F5F0FF] transition-colors"
                          >
                            <Download className="w-3.5 h-3.5 text-[#5E5A78]" />
                            <span>Page Audit (.json)</span>
                          </button>
                          {batchReport && (
                            <>
                              <div className="border-t border-[#F0EAFF]" />
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setSummaryExportOpen(false);
                                  downloadJsonFile('report.json', batchReport);
                                }}
                                className="w-full px-3 py-2 text-left flex items-center gap-2 text-[#2B2740] hover:bg-[#F5F0FF] transition-colors"
                              >
                                <Layers className="w-3.5 h-3.5 text-[#7052B8]" />
                                <span>Site Report (report.json)</span>
                              </button>
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setSummaryExportOpen(false);
                                  downloadJsonFile('feedback.json', batchReport.feedback);
                                }}
                                className="w-full px-3 py-2 text-left flex items-center gap-2 text-[#2B2740] hover:bg-[#F5F0FF] transition-colors"
                              >
                                <Code2 className="w-3.5 h-3.5 text-[#5E5A78]" />
                                <span>Feedback (feedback.json)</span>
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => setActiveStage('input')}
                      className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl border border-[#CBB9F7] bg-white hover:bg-[#F8F5FF] text-xs font-medium text-[#2B2740] transition-colors"
                    >
                      Back to Setup
                    </button>
                    <button
                      type="button"
                      onClick={() => setActiveStage('optimize')}
                      className="inline-flex items-center gap-1.5 h-9 px-4 rounded-xl bg-[#7052B8] hover:bg-[#5F43A3] text-white text-xs font-semibold transition-colors"
                    >
                      Open Studio &rarr;
                    </button>
                  </div>
                </div>

                {(() => {
                  const hasMultiPage = Boolean(batchReport && batchReport.completedPages > 1);
                  const isOverall = hasMultiPage && summaryScope === 'overall';
                  const tilePassed = isOverall
                    ? batchReport!.aggregate.totalPassed
                    : activeSnapshot.summary.totalPassed;
                  const tileFailed = isOverall
                    ? batchReport!.aggregate.totalFailed
                    : activeSnapshot.summary.totalFailed;
                  const tileReview = isOverall
                    ? batchReport!.aggregate.totalNeedsReview
                    : activeSnapshot.summary.totalNeedsReview;
                  const tileRate = isOverall
                    ? batchReport!.aggregate.avgPassRate
                    : activeSnapshot.summary.passRate;
                  const tileTotal = isOverall
                    ? tilePassed + tileFailed + tileReview
                    : activeSnapshot.summary.totalMetrics;
                  return (
                    <div className="space-y-2.5">
                      {hasMultiPage && (
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="inline-flex items-center rounded-full bg-[#F3F0F8] p-0.5 border border-[#E6DFF3] gap-0.5">
                            <button
                              type="button"
                              onClick={() => setSummaryScope('overall')}
                              style={{ minHeight: 0, minWidth: 0 }}
                              className={`h-7 px-3 rounded-full text-xs font-semibold transition-colors cursor-pointer ${summaryScope === 'overall'
                                ? 'bg-[#7052B8] text-white shadow-sm'
                                : 'text-[#5E5A78] hover:text-[#2B2740]'
                                }`}
                            >
                              Overall ({batchReport!.completedPages} pages)
                            </button>
                            <button
                              type="button"
                              onClick={() => setSummaryScope('page')}
                              style={{ minHeight: 0, minWidth: 0 }}
                              className={`h-7 px-3 rounded-full text-xs font-semibold transition-colors cursor-pointer truncate max-w-[240px] ${summaryScope === 'page'
                                ? 'bg-[#7052B8] text-white shadow-sm'
                                : 'text-[#5E5A78] hover:text-[#2B2740]'
                                }`}
                            >
                              Selected: {formatPageDisplayTitle(selectedPage, htmlInput)}
                            </button>
                          </div>
                        </div>
                      )}

                      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
                        <div className="rounded-2xl bg-[#BCEFD5] border border-[#48B884] p-4 flex items-center gap-3.5">
                          <span className="text-3xl font-bold text-[#0E6B47] leading-none">
                            {isOverall
                              ? `${tileTotal > 0 ? Math.round((tilePassed / tileTotal) * 100) : 0}%`
                              : tilePassed}
                          </span>
                          <div>
                            <div className="text-sm font-semibold text-[#0E6B47]">Pass</div>
                            <div className="text-xs font-medium text-[#115239]">
                              {isOverall ? `${tilePassed} / ${tileTotal} checks` : 'Verified checks'}
                            </div>
                          </div>
                        </div>
                        <div className="rounded-2xl bg-[#FED7C3] border border-[#E88B68] p-4 flex items-center gap-3.5">
                          <span className="text-3xl font-bold text-[#B83B24] leading-none">
                            {isOverall
                              ? `${tileTotal > 0 ? Math.round((tileFailed / tileTotal) * 100) : 0}%`
                              : tileFailed}
                          </span>
                          <div>
                            <div className="text-sm font-semibold text-[#B83B24]">Candidate fail</div>
                            <div className="text-xs font-medium text-[#7C2B1B]">
                              {isOverall ? `${tileFailed} / ${tileTotal} checks` : 'Needs fix'}
                            </div>
                          </div>
                        </div>
                        <div className="rounded-2xl bg-[#FEEAA7] border border-[#E6AE35] p-4 flex items-center gap-3.5">
                          <span className="text-3xl font-bold text-[#C27803] leading-none">
                            {isOverall
                              ? `${tileTotal > 0 ? Math.round((tileReview / tileTotal) * 100) : 0}%`
                              : tileReview}
                          </span>
                          <div>
                            <div className="text-sm font-semibold text-[#C27803]">Needs review</div>
                            <div className="text-xs font-medium text-[#783F04]">
                              {isOverall ? `${tileReview} / ${tileTotal} checks` : 'Designer judgment'}
                            </div>
                          </div>
                        </div>
                        <div className="rounded-2xl bg-white border border-[#E6DFF3] p-4 flex items-center gap-3.5">
                          <span className="text-3xl font-bold text-[#7052B8] leading-none">
                            {tileRate}%
                          </span>
                          <div>
                            <div className="text-sm font-semibold text-[#2B2740]">
                              {isOverall ? 'Overall avg' : 'Pass rate'}
                            </div>
                            <div className="text-xs text-[#5E5A78]">
                              {isOverall
                                ? `Across ${batchReport!.completedPages} pages`
                                : `${tileTotal} applicable`}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })()}

                {/* Compact Scrollable Batch Audit Table (click a row to inspect that page's summary) */}
                {batchReport && (
                  <section className="rounded-2xl bg-white border border-[#E6DFF3] p-5 space-y-3">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <Layers className="w-4 h-4 text-[#7052B8]" />
                        <h2
                          onDoubleClick={() => setShowBatchRedesignTrigger((v) => !v)}
                          className="text-sm font-bold text-[#2B2740] select-none"
                        >
                          Pages Overview
                        </h2>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#F0EAFF] text-[#5F43A3] font-semibold">
                          {batchReport.completedPages}/{batchReport.totalPages} pages
                        </span>
                        {batchApprovedCount > 0 && (
                          <span className="text-[11px] px-2 py-0.5 rounded-full bg-[#7052B8] text-white font-semibold">
                            {batchApprovedCount}/{batchReport.completedPages} Approved
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-2">
                        {loadingPhase === 'batch-optimize' && batchOptimizeProgress ? (
                          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-[#F0EAFF] border border-[#CBB9F7] text-[11px] text-[#5F43A3] font-medium">
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            <span>
                              Redesigning {batchOptimizeProgress.current}/{batchOptimizeProgress.total}:{' '}
                              {formatPageDisplayTitle(batchOptimizeProgress.currentPage)}
                            </span>
                            <button
                              type="button"
                              onClick={() => {
                                batchOptimizeCancelRef.current = true;
                                batchOptimizeAbortRef.current?.abort();
                              }}
                              style={{ minHeight: 0, minWidth: 0 }}
                              className="px-2 py-0.5 rounded-full bg-white border border-[#CBB9F7] text-[10px] font-semibold text-[#B42318] hover:bg-[#FED7C3]"
                            >
                              Stop
                            </button>
                          </div>
                        ) : showBatchRedesignTrigger ? (
                          (() => {
                            const pendingCount = batchReport.pages.filter(
                              (p) => !p.error && !batchApprovals[p.page] && p.summary.totalFailed > 0
                            ).length;
                            if (pendingCount === 0) {
                              return (
                                <span className="text-[11px] text-[#5E5A78]">
                                  Click any row to preview summary above
                                </span>
                              );
                            }
                            return (
                              <button
                                type="button"
                                disabled={loadingPhase !== 'idle'}
                                onClick={() => void runOptimizeAllPages()}
                                style={{ minHeight: 28, minWidth: 0 }}
                                className="inline-flex items-center gap-1.5 h-7 px-3 rounded-xl bg-[#7052B8] hover:bg-[#5F43A3] text-white text-[11px] font-semibold transition-colors disabled:opacity-50"
                                title="Run Full Redesign across all unapproved pages with failing checks"
                              >
                                <Sparkles className="w-3 h-3" />
                                <span>Full Redesign All ({pendingCount})</span>
                              </button>
                            );
                          })()
                        ) : (
                          <span className="text-[11px] text-[#5E5A78]">
                            Click any row to preview summary above
                          </span>
                        )}
                      </div>
                    </div>

                    {error && (
                      <div className="px-3 py-2 rounded-xl bg-[#FED7C3] border border-[#E88B68] text-xs text-[#7C2B1B] flex items-center justify-between gap-2">
                        <span>{error}</span>
                        <button
                          type="button"
                          onClick={() => setError('')}
                          style={{ minHeight: 0, minWidth: 0 }}
                          className="text-[#7C2B1B] hover:text-[#2B2740] font-semibold"
                        >
                          Dismiss
                        </button>
                      </div>
                    )}

                    <div className="max-h-[280px] overflow-y-auto overflow-x-auto rounded-xl border border-[#E6DFF3]">
                      <table className="w-full text-left text-xs">
                        <thead className="sticky top-0 z-10 bg-[#FBF9FF] text-[#5E5A78] border-b border-[#E6DFF3]">
                          <tr>
                            {(
                              [
                                { key: 'page', label: 'Page', defaultDir: 'asc' },
                                { key: 'passRate', label: 'Pass Rate', defaultDir: 'asc' },
                                { key: 'ux', label: 'UX', defaultDir: 'asc' },
                                { key: 'ui', label: 'UI', defaultDir: 'asc' },
                                { key: 'failed', label: 'Failed', defaultDir: 'desc' },
                                { key: 'review', label: 'Review', defaultDir: 'desc' },
                              ] as const
                            ).map((col) => {
                              const isActive = batchSortKey === col.key;
                              return (
                                <th key={col.key} className="px-3 py-2 font-medium">
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if (batchSortKey === col.key) {
                                        setBatchSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
                                      } else {
                                        setBatchSortKey(col.key);
                                        setBatchSortDir(col.defaultDir);
                                      }
                                    }}
                                    style={{ minHeight: 0, minWidth: 0 }}
                                    className={`inline-flex items-center gap-1 cursor-pointer transition-colors ${isActive
                                      ? 'text-[#5F43A3] font-semibold'
                                      : 'text-[#5E5A78] hover:text-[#2B2740]'
                                      }`}
                                  >
                                    <span>{col.label}</span>
                                    {isActive ? (
                                      batchSortDir === 'asc' ? (
                                        <ArrowUp className="w-3 h-3" />
                                      ) : (
                                        <ArrowDown className="w-3 h-3" />
                                      )
                                    ) : (
                                      <ArrowUpDown className="w-3 h-3 opacity-40" />
                                    )}
                                  </button>
                                </th>
                              );
                            })}
                            <th className="px-3 py-2 font-medium text-right">Action</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#E6DFF3]">
                          {[...batchReport.pages]
                            .sort((a, b) => {
                              if (a.error && !b.error) return 1;
                              if (!a.error && b.error) return -1;
                              const dir = batchSortDir === 'asc' ? 1 : -1;
                              if (batchSortKey === 'page') {
                                return a.page.localeCompare(b.page) * dir;
                              }
                              if (batchSortKey === 'passRate') {
                                const aRate = batchApprovals[a.page]?.passRate ?? a.summary.passRate;
                                const bRate = batchApprovals[b.page]?.passRate ?? b.summary.passRate;
                                return (aRate - bRate) * dir || a.page.localeCompare(b.page);
                              }
                              if (batchSortKey === 'ux') {
                                const aUx = a.summary.ux.passed / Math.max(1, a.summary.ux.total);
                                const bUx = b.summary.ux.passed / Math.max(1, b.summary.ux.total);
                                return (aUx - bUx) * dir || a.page.localeCompare(b.page);
                              }
                              if (batchSortKey === 'ui') {
                                const aUi = a.summary.ui.passed / Math.max(1, a.summary.ui.total);
                                const bUi = b.summary.ui.passed / Math.max(1, b.summary.ui.total);
                                return (aUi - bUi) * dir || a.page.localeCompare(b.page);
                              }
                              if (batchSortKey === 'failed') {
                                return (
                                  (a.summary.totalFailed - b.summary.totalFailed) * dir ||
                                  a.page.localeCompare(b.page)
                                );
                              }
                              return (
                                (a.summary.totalNeedsReview - b.summary.totalNeedsReview) * dir ||
                                a.page.localeCompare(b.page)
                              );
                            })
                            .map((p) => {
                              const isCurrent = p.page === selectedPage;
                              const isWorst = p.page === batchReport.aggregate.worstPage;
                              const approvedInfo = batchApprovals[p.page];
                              const hasDraftRuns = !approvedInfo && p.result.iterations.length > 1;
                              return (
                                <tr
                                  key={p.page}
                                  onClick={() => !p.error && void selectBatchPageForOptimize(p, false)}
                                  className={`transition-colors ${p.error ? '' : 'cursor-pointer'
                                    } ${isCurrent ? 'bg-[#F0EAFF]/75' : 'hover:bg-[#FBF9FF]'}`}
                                >
                                  <td className="px-3 py-2 font-medium text-[#2B2740]">
                                    <span className="relative group/pagename inline-block">
                                      <span>
                                        {formatPageDisplayTitle(p.page, p.result.iterations[0]?.html)}
                                      </span>
                                      <span
                                        role="tooltip"
                                        className="pointer-events-none absolute left-0 top-full mt-1 px-2 py-0.5 rounded-md bg-[#2B2740] text-white font-mono text-[10px] font-normal whitespace-nowrap shadow-lg opacity-0 group-hover/pagename:opacity-100 transition-opacity duration-150 z-30"
                                      >
                                        {p.page}
                                      </span>
                                    </span>
                                    {approvedInfo && (
                                      <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-[#7052B8] text-white font-sans font-semibold">
                                        Approved ({approvedInfo.passRate}%)
                                      </span>
                                    )}
                                    {hasDraftRuns && (
                                      <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-[#FEEAA7] border border-[#E6AE35] text-[#783F04] font-sans font-semibold">
                                        Draft ({p.summary.passRate}%)
                                      </span>
                                    )}
                                    {isWorst && !approvedInfo && !hasDraftRuns && (
                                      <span className="ml-2 text-[10px] px-1.5 py-0.5 rounded bg-[#FED7C3] text-[#7C2B1B] font-sans">
                                        Worst
                                      </span>
                                    )}
                                  </td>
                                  {p.error ? (
                                    <td colSpan={5} className="px-3 py-2 text-[#B42318]">
                                      {p.error}
                                    </td>
                                  ) : (
                                    <>
                                      <td className="px-3 py-2 font-semibold text-[#2B2740]">
                                        {approvedInfo ? (
                                          <span>
                                            <span className="text-[#7052B8]">{approvedInfo.passRate}%</span>
                                            <span className="ml-1 text-[10px] font-normal text-[#5E5A78]">
                                              (was {p.summary.passRate}%)
                                            </span>
                                          </span>
                                        ) : (
                                          `${p.summary.passRate}%`
                                        )}
                                      </td>
                                      <td className="px-3 py-2 text-[#2B2740]">
                                        {p.summary.ux.passed}/{p.summary.ux.total}
                                      </td>
                                      <td className="px-3 py-2 text-[#2B2740]">
                                        {p.summary.ui.passed}/{p.summary.ui.total}
                                      </td>
                                      <td className="px-3 py-2 text-[#B42318] font-medium">{p.summary.totalFailed}</td>
                                      <td className="px-3 py-2 text-[#783F04] font-medium">{p.summary.totalNeedsReview}</td>
                                    </>
                                  )}
                                  <td className="px-3 py-1.5 text-right">
                                    {isCurrent ? (
                                      <button
                                        type="button"
                                        disabled={Boolean(p.error)}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          void selectBatchPageForOptimize(p, true);
                                        }}
                                        style={{ minHeight: 28, minWidth: 0 }}
                                        className="inline-flex items-center h-7 px-3 rounded-xl text-[11px] font-medium bg-[#7052B8] hover:bg-[#5F43A3] text-white transition-colors disabled:opacity-40"
                                      >
                                        Open Studio &rarr;
                                      </button>
                                    ) : null}
                                  </td>
                                </tr>
                              );
                            })}
                        </tbody>
                      </table>
                    </div>
                  </section>
                )}

                {/* Pillar Score Breakdown (High-level summary; full metric details live in Studio Checklist Drawer) */}
                <div className="rounded-2xl bg-white border border-[#E6DFF3] p-5 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-bold text-[#2B2740]">Pillar Score Breakdown</h2>
                      <p className="text-xs text-[#5E5A78]">
                        Pass rate across 6 UX/UI pillars
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => {
                        setOptimizeTab('checklist');
                        setActiveStage('optimize');
                      }}
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-xl bg-[#F0EAFF] hover:bg-[#E6DCFF] text-xs font-semibold text-[#5F43A3] transition-colors"
                    >
                      Inspect Metrics Score &rarr;
                    </button>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                    {activeSnapshot.summary.pillars.map((pillar) => {
                      const pct = pillar.total > 0 ? Math.round((pillar.passed / pillar.total) * 100) : 0;
                      const failCount = pillar.items.filter((i) => i.status === 'fail').length;
                      const reviewCount = pillar.items.filter((i) => i.status === 'needsReview').length;
                      return (
                        <div
                          key={pillar.id}
                          className="rounded-xl bg-[#FBF9FF] border border-[#E6DFF3] p-3.5 space-y-2"
                        >
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-xs font-semibold text-[#2B2740]">{pillar.label}</span>
                            <span className="text-xs font-mono font-semibold text-[#7052B8]">
                              {pillar.passed}/{pillar.total} ({pct}%)
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-[#E6DFF3] overflow-hidden">
                            <div className="h-full bg-[#7052B8] transition-all" style={{ width: `${pct}%` }} />
                          </div>
                          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                            {failCount > 0 && (
                              <span className="px-2 py-0.5 rounded-full bg-[#FED7C3]/80 text-[#7C2B1B] font-semibold">
                                {failCount} fail
                              </span>
                            )}
                            {reviewCount > 0 && (
                              <span className="px-2 py-0.5 rounded-full bg-[#FEEAA7] text-[#783F04] font-semibold">
                                {reviewCount} review
                              </span>
                            )}
                            {failCount === 0 && reviewCount === 0 && (
                              <span className="px-2 py-0.5 rounded-full bg-[#BCEFD5] text-[#0E6B47] font-semibold">
                                All clear
                              </span>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                {/* Top Priority Blockers Preview */}
                {(() => {
                  const topIssues = activeSnapshot.summary.priorityList
                    .filter((item) => item.status === 'fail' || item.status === 'needsReview')
                    .slice(0, 5);
                  if (topIssues.length === 0) return null;
                  return (
                    <div className="rounded-2xl bg-white border border-[#E6DFF3] p-5 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <h2 className="text-sm font-bold text-[#2B2740]">Top Priority Issues</h2>
                        <span className="text-xs text-[#5E5A78]">Showing top {topIssues.length}</span>
                      </div>
                      <div className="space-y-2">
                        {topIssues.map((item) => (
                          <div
                            key={item.id}
                            className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-[#FBF9FF] border border-[#E6DFF3]"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <StatusIcon status={item.status} />
                              <div className="min-w-0">
                                <div className="text-xs font-semibold text-[#2B2740] truncate">{item.title}</div>
                                <div className="text-[11px] text-[#5E5A78] truncate">{item.measuredSummary}</div>
                              </div>
                            </div>
                            <span className="text-[10px] px-2 py-0.5 rounded-full bg-[#E6DFF3] text-[#5E5A78] font-semibold shrink-0">
                              {item.priority}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
              </div>
            )}

            {/* Unified Full-Screen Studio (Priorities + Canvas + Checklist + Inspector + Export) */}
            {activeStage === 'optimize' && result && (
              <StudioCanvas
                selectedPage={selectedPage}
                result={result}
                selectedIter={selectedIter}
                onSelectIter={setSelectedIter}
                activeTab={optimizeTab === 'checklist' ? 'checklist' : 'canvas'}
                onTabChange={(tab) => setOptimizeTab(tab === 'checklist' ? 'checklist' : 'compare')}
                viewportPreset={canvasViewport}
                onViewportPresetChange={setCanvasViewport}
                compareMode={canvasCompareMode}
                onCompareModeChange={setCanvasCompareMode}
                approvedIter={approvedIter}
                savedApprovalInfo={savedApprovalInfo}
                onApprove={handleApproveSnapshot}
                onCopyHtml={handleCopyHtml}
                copied={copied}
                onDownloadHtml={handleDownloadHtml}
                onBackToInput={() => setActiveStage('audit')}
                onOpenChecklistTab={() => setOptimizeTab('checklist')}
                injectHighlightCss={injectHighlightCss}
                priorityOrder={priorityOrder}
                selectedMetricIds={selectedMetricIds}
                reviewedMetricIds={reviewedMetricIds}
                onToggleMetric={toggleMetric}
                onReorderPriority={reorderPriority}
                onConfirmNeedsReview={confirmNeedsReview}
                maxIterations={maxIterations}
                onMaxIterationsChange={setMaxIterations}
                customPrompt={optimizationGoal}
                onCustomPromptChange={setOptimizationGoal}
                isOptimizing={loadingPhase === 'iterate' || loadingPhase === 'redesign'}
                isRedesigning={loadingPhase === 'redesign'}
                onRunOptimization={() => void runPipeline('iterate')}
                onRunRedesign={() => void runPipeline('redesign')}
                nextBatchPage={nextBatchPage ? { page: nextBatchPage.page, passRate: nextBatchPage.summary.passRate } : null}
                onNextBatchPage={() => nextBatchPage && void selectBatchPageForOptimize(nextBatchPage)}
                batchApprovedCount={batchApprovedCount}
                batchTotalCount={batchReport?.completedPages}
                error={error}
                onClearError={() => setError('')}
              />
            )}
          </div>
        </main>
      </div>
      {homeToast && (
        <div className="fixed bottom-5 right-5 z-50 flex items-center gap-3 rounded-xl bg-[#2B2740] text-white px-4 py-2.5 text-xs shadow-xl border border-[#7052B8]/40">
          <span>{homeToast.message}</span>
          {homeToast.undoProject && (
            <button
              type="button"
              onClick={undoDeleteProject}
              className="inline-flex items-center gap-1 rounded-lg bg-[#7052B8] hover:bg-[#5E41A3] px-2.5 py-1 font-semibold text-white transition-colors"
            >
              <RotateCcw className="w-3 h-3" />
              Undo
            </button>
          )}
          <button
            type="button"
            onClick={() => setHomeToast(null)}
            aria-label="Dismiss notification"
            className="text-white/70 hover:text-white"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
}

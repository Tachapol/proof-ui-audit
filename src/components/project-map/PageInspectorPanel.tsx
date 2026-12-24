'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CrossPageFinding,
  DesignIntentProfile,
  EvidenceRecord,
  ProjectGraph,
  ProjectPageNode,
  ProjectStateNode,
  SharedComponentCluster,
  UserJourneyEvaluation,
  UserJourneyManifest,
} from '@/lib/project';
import type { Measurement } from '@/lib/project/backend/measurements';
import { CHECKLIST_METRICS, type ChecklistItemResult } from '@/lib/checklist/types';
import { getPageResult, type JobResponse, type PageResult } from '@/lib/project-map/api';
import { buildProjectGraphIndex } from '@/lib/project-map/graph-index';
import type { JourneyOverlayModel } from '@/lib/project-map/journey-state';
import type { JourneySessionController } from '@/lib/project-map/use-journey-session';
import {
  bindEvidenceRecordsToCheckpoint,
  matchesAuditCheckpoint,
  resolveEvidenceProvenance,
  type BoundEvidenceResolution,
  type EvidenceProvenanceMode,
} from '@/lib/project-map/session-state';
import type {
  FindingScopeFilter,
  InspectorTabId,
  JourneyOverlayMode,
} from '@/lib/project-map/view-types';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clock,
} from 'lucide-react';
import { JourneyInspectorPanel } from './JourneyInspectorPanel';
import {
  CoverageBar,
  PriorityTag,
  ProvenanceLabel,
  ScopeLabel,
  StatusDot,
  StatusTextBadge,
} from './StatusBadges';
import styles from './project-map.module.css';

interface PageInspectorPanelProps {
  projectId: string;
  selectedPage: ProjectPageNode;
  onSelectPage: (pageId: string) => void;
  selectedFindingId: string | null;
  onSelectFindingId: (findingId: string | null) => void;
  activeTab: InspectorTabId;
  onTabChange: (tab: InspectorTabId) => void;
  pageStates: ProjectStateNode[];
  findings: CrossPageFinding[];
  evidence: EvidenceRecord[];
  scopeFilter: FindingScopeFilter;
  onScopeFilterChange: (scope: FindingScopeFilter) => void;
  sharedComponents: SharedComponentCluster[];
  intentProfile?: DesignIntentProfile;
  journeyManifest?: UserJourneyManifest;
  journeyEvaluations: UserJourneyEvaluation[];
  journeyMode: JourneyOverlayMode;
  onJourneyModeChange: (mode: JourneyOverlayMode) => void;
  journeySession?: JourneySessionController;
  journeyOverlay?: JourneyOverlayModel | null;
  graph: ProjectGraph;
  pages: ProjectPageNode[];
  selectedJob?: JobResponse;
  auditPage?: JobResponse['pages'][number];
  onSelectJob: (jobId: string) => void;
  widthPx: number;
}

const MAX_CHECKPOINT_CACHE = 250;
const pageCheckpointCache = new Map<string, PageResult>();

function cachePageCheckpoint(cacheKey: string, result: PageResult) {
  if (pageCheckpointCache.has(cacheKey)) pageCheckpointCache.delete(cacheKey);
  pageCheckpointCache.set(cacheKey, result);
  if (pageCheckpointCache.size > MAX_CHECKPOINT_CACHE) {
    const oldestKey = pageCheckpointCache.keys().next().value;
    if (oldestKey) pageCheckpointCache.delete(oldestKey);
  }
}

function formatUtcTimestamp(iso?: string): string | undefined {
  if (!iso) return undefined;
  return `${iso.slice(0, 19).replace('T', ' ')} UTC`;
}

const METRIC_CATALOG_BY_ID = new Map(
  CHECKLIST_METRICS.map((definition) => [definition.id, definition])
);

const TABS: { id: InspectorTabId; label: string }[] = [
  { id: 'issues', label: 'Checks' },
  { id: 'intent', label: 'Intent' },
  { id: 'journey', label: 'Journey' },
];

const SCOPE_CHIPS: { value: FindingScopeFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'shared_component', label: 'Shared' },
  { value: 'cross_page_consistency', label: 'Drift' },
  { value: 'page_local', label: 'Local' },
  { value: 'journey', label: 'Journey' },
];

const PRIORITY_RANK = { P0: 0, P1: 1, P2: 2, P3: 3 } as const;
const FINDING_STATUS_RANK = { failed: 0, needs_review: 1, not_evaluated: 2, passed: 3 } as const;
const METRIC_STATUS_RANK: Record<ChecklistItemResult['status'] | 'notEvaluated', number> = {
  fail: 0,
  needsReview: 1,
  notEvaluated: 2,
  pass: 3,
  notApplicable: 4,
};

function splitFindingTitle(rawTitle: string): {
  technicalId: string | null;
  readableTitle: string;
} {
  const sepIndex = rawTitle.indexOf(' · ');
  if (sepIndex > 0) {
    return {
      technicalId: rawTitle.slice(0, sepIndex).trim(),
      readableTitle: rawTitle.slice(sepIndex + 3).trim(),
    };
  }
  return {
    technicalId: null,
    readableTitle: rawTitle,
  };
}

export function PageInspectorPanel({
  projectId,
  selectedPage,
  onSelectPage,
  selectedFindingId,
  onSelectFindingId,
  activeTab,
  onTabChange,
  pageStates,
  findings,
  evidence,
  scopeFilter,
  onScopeFilterChange,
  sharedComponents,
  intentProfile,
  journeyManifest,
  journeyEvaluations,
  journeyMode,
  onJourneyModeChange,
  journeySession,
  journeyOverlay,
  graph,
  pages,
  selectedJob,
  auditPage,
  onSelectJob,
  widthPx,
}: PageInspectorPanelProps) {
  const tabRefs = useRef<Partial<Record<InspectorTabId, HTMLButtonElement | null>>>({});

  const pageFindings = useMemo(() => {
    return findings
      .filter((f) => {
        if (!f.affectedPageIds.includes(selectedPage.pageId)) return false;
        if (scopeFilter !== 'all' && f.findingScope !== scopeFilter) return false;
        return true;
      })
      .sort((a, b) => {
        const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
        if (pDiff !== 0) return pDiff;
        const sDiff = FINDING_STATUS_RANK[a.status] - FINDING_STATUS_RANK[b.status];
        if (sDiff !== 0) return sDiff;
        return a.findingId.localeCompare(b.findingId);
      });
  }, [findings, selectedPage.pageId, scopeFilter]);

  const evidenceMap = useMemo(
    () => new Map(evidence.map((e) => [e.evidenceId, e])),
    [evidence]
  );
  const pageShort = selectedPage.title;
  const titleFor = (id: string) => pages.find((page) => page.pageId === id)?.title ?? id;
  const pageEvidence = useMemo(
    () => evidence.filter((item) => item.pageId === selectedPage.pageId),
    [evidence, selectedPage.pageId]
  );

  const [checkpointState, setCheckpointState] = useState<{
    cacheKey: string;
    result?: PageResult;
    error?: string;
    loading: boolean;
  }>({ cacheKey: '', loading: false });
  const [checkpointRetry, setCheckpointRetry] = useState(0);
  const checkpointSeqRef = useRef(0);

  // Determine provenance and whether workspace evidence already satisfies the expected
  // immutable checkpoint tuple `(jobId, revisionId, completedAt)` before fetching.
  const baseProvenance = useMemo(
    () =>
      resolveEvidenceProvenance({
        page: selectedPage,
        selectedJob,
        auditPage,
        pageEvidence,
      }),
    [selectedPage, selectedJob, auditPage, pageEvidence]
  );

  const preliminaryBinding = useMemo(
    () =>
      bindEvidenceRecordsToCheckpoint({
        projectId,
        pageId: selectedPage.pageId,
        provenanceMode: baseProvenance.mode,
        expectedCheckpoint: baseProvenance.expectedCheckpoint,
        resultsUrl: auditPage?.resultsUrl,
        workspaceEvidence: pageEvidence,
      }),
    [
      projectId,
      selectedPage.pageId,
      baseProvenance.mode,
      baseProvenance.expectedCheckpoint,
      auditPage?.resultsUrl,
      pageEvidence,
    ]
  );

  const fetchUrl =
    preliminaryBinding.status === 'needs_checkpoint_fetch'
      ? preliminaryBinding.fetchUrl
      : undefined;
  const expectedCp = baseProvenance.expectedCheckpoint;
  const revisionId = expectedCp?.revisionId ?? selectedJob?.job.lockedRevisionId ?? '';
  const jobId = expectedCp?.jobId ?? selectedJob?.job.jobId ?? '';
  const completedAtKey = expectedCp?.completedAt ?? '';
  const checkpointCacheKey = fetchUrl
    ? `${projectId}:${revisionId}:${jobId}:${selectedPage.pageId}:${completedAtKey}:${fetchUrl}`
    : '';

  useEffect(() => {
    if (!fetchUrl || !checkpointCacheKey) {
      setCheckpointState({ cacheKey: '', loading: false });
      return;
    }

    const cached = pageCheckpointCache.get(checkpointCacheKey);
    if (cached && checkpointRetry === 0) {
      setCheckpointState({ cacheKey: checkpointCacheKey, result: cached, loading: false });
      return;
    }

    const controller = new AbortController();
    const seq = ++checkpointSeqRef.current;
    setCheckpointState({ cacheKey: checkpointCacheKey, loading: true });

    getPageResult(fetchUrl, controller.signal)
      .then((result) => {
        if (controller.signal.aborted || seq !== checkpointSeqRef.current) return;
        if (
          result.pageId !== selectedPage.pageId ||
          (expectedCp && result.checkpoint && !matchesAuditCheckpoint(result.checkpoint, expectedCp))
        ) {
          setCheckpointState({
            cacheKey: checkpointCacheKey,
            error:
              'Checkpoint response did not match the expected page, job, revision, or completion timestamp.',
            loading: false,
          });
          return;
        }
        cachePageCheckpoint(checkpointCacheKey, result);
        setCheckpointState({ cacheKey: checkpointCacheKey, result, loading: false });
      })
      .catch((error: Error) => {
        if (!controller.signal.aborted && seq === checkpointSeqRef.current) {
          setCheckpointState({
            cacheKey: checkpointCacheKey,
            error: error.message,
            loading: false,
          });
        }
      });

    return () => controller.abort();
  }, [fetchUrl, checkpointCacheKey, checkpointRetry, selectedPage.pageId, expectedCp]);

  const activeCheckpointResult =
    checkpointCacheKey && checkpointState.cacheKey === checkpointCacheKey
      ? checkpointState.result
      : checkpointCacheKey && checkpointRetry === 0
        ? pageCheckpointCache.get(checkpointCacheKey)
        : undefined;
  const activeCheckpointError =
    checkpointCacheKey && checkpointState.cacheKey === checkpointCacheKey
      ? checkpointState.error
      : undefined;
  const provenance = useMemo(
    () =>
      resolveEvidenceProvenance({
        page: selectedPage,
        selectedJob,
        auditPage,
        pageEvidence,
        resultCheckpoint: activeCheckpointResult?.checkpoint,
      }),
    [selectedPage, selectedJob, auditPage, pageEvidence, activeCheckpointResult?.checkpoint]
  );

  const boundEvidence = useMemo(
    () =>
      bindEvidenceRecordsToCheckpoint({
        projectId,
        pageId: selectedPage.pageId,
        provenanceMode: provenance.mode,
        expectedCheckpoint: provenance.expectedCheckpoint,
        resultsUrl: auditPage?.resultsUrl,
        workspaceEvidence: pageEvidence,
        pageResult: activeCheckpointResult,
        pageResultError: activeCheckpointError,
      }),
    [
      projectId,
      selectedPage.pageId,
      provenance.mode,
      provenance.expectedCheckpoint,
      auditPage?.resultsUrl,
      pageEvidence,
      activeCheckpointResult,
      activeCheckpointError,
    ]
  );

  const activeCheckpointLoading =
    boundEvidence.status === 'needs_checkpoint_fetch' ||
    (Boolean(checkpointCacheKey) &&
      !activeCheckpointResult &&
      !activeCheckpointError &&
      checkpointState.loading);

  const effectiveCoverage =
    provenance.mode === 'current_result' || provenance.mode === 'archived_result'
      ? (auditPage?.coverage ?? activeCheckpointResult?.coverage ?? selectedPage.coverage)
      : selectedPage.coverage;

  const graphIndex = useMemo(() => buildProjectGraphIndex(graph), [graph]);
  const linkSummary = graphIndex.outgoingByPage.get(selectedPage.pageId);

  const activeFindingIndex = selectedFindingId
    ? pageFindings.findIndex((f) => f.findingId === selectedFindingId)
    : -1;
  const activeFinding =
    activeFindingIndex >= 0 ? pageFindings[activeFindingIndex] : undefined;

  const selectedEnv =
    journeyMode === 'off' ? journeyEvaluations[0]?.executionEnvironment : journeyMode;
  const activeJourneyEval = journeyEvaluations.find(
    (e) => e.executionEnvironment === selectedEnv
  );

  const handleTabKeyDown = (e: React.KeyboardEvent, idx: number) => {
    let nextIdx: number | null = null;
    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % TABS.length;
    else if (e.key === 'ArrowLeft') nextIdx = (idx - 1 + TABS.length) % TABS.length;
    else if (e.key === 'Home') nextIdx = 0;
    else if (e.key === 'End') nextIdx = TABS.length - 1;

    if (nextIdx !== null) {
      e.preventDefault();
      const targetTab = TABS[nextIdx];
      onTabChange(targetTab.id);
      tabRefs.current[targetTab.id]?.focus();
    }
  };

  const renderFindingDetail = (finding: CrossPageFinding, idx: number) => {
    const firstEvidence = finding.evidenceIds
      .map((id) => evidenceMap.get(id))
      .find(Boolean);
    const { technicalId, readableTitle } = splitFindingTitle(finding.title);

    return (
      <div className="flex flex-col">
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-[#EFEBF7] bg-[#FAF9FC] px-3.5 py-2">
          <button
            type="button"
            onClick={() => onSelectFindingId(null)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#5E5A78] hover:text-[#1F1B2E]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            All project findings ({pageFindings.length})
          </button>
          <div className="flex items-center gap-1">
            <span className="mr-1 font-mono text-[11px] text-[#7C7694]">
              {idx + 1} / {pageFindings.length}
            </span>
            <button
              type="button"
              disabled={idx <= 0}
              aria-label="Previous finding"
              onClick={() => onSelectFindingId(pageFindings[idx - 1]?.findingId ?? null)}
              className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#E5DFEF] bg-white text-[#5E5A78] hover:text-[#1F1B2E] disabled:opacity-40"
            >
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={idx >= pageFindings.length - 1}
              aria-label="Next finding"
              onClick={() => onSelectFindingId(pageFindings[idx + 1]?.findingId ?? null)}
              className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#E5DFEF] bg-white text-[#5E5A78] hover:text-[#1F1B2E] disabled:opacity-40"
            >
              <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div className="space-y-4 p-4">
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              <PriorityTag priority={finding.priority} />
              <StatusTextBadge status={finding.status} />
              <span className="text-[#CFC4EC]">·</span>
              <ScopeLabel scope={finding.findingScope} />
              <span className="text-[#CFC4EC]">·</span>
              <ProvenanceLabel provenance={finding.provenance} />
            </div>

            <h3 className="text-[13.5px] font-semibold leading-snug text-[#1F1B2E]">
              {readableTitle}
            </h3>
            <div className="flex flex-wrap items-center gap-1.5 font-mono text-[11px] text-[#7C7694]">
              {technicalId && (
                <>
                  <span>{technicalId}</span>
                  <span>·</span>
                </>
              )}
              <span>{finding.findingId}</span>
            </div>
            <p className="text-xs leading-relaxed text-[#5E5A78]">{finding.description}</p>
          </div>

          {firstEvidence && (
            <div className="space-y-2.5 rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] p-3 text-xs">
              <div className="flex items-center justify-between text-[11px] font-semibold uppercase tracking-wide text-[#5E5A78]">
                <span>Evidence · {firstEvidence.metricId}</span>
                <span className="font-mono font-normal text-[#7C7694]">
                  {firstEvidence.evidenceKind}
                </span>
              </div>

              {firstEvidence.selector && (
                <div className="rounded border border-[#EAE4F4] bg-white px-2 py-1 font-mono text-[11px] text-[#4E3494] break-all">
                  {firstEvidence.selector}
                </div>
              )}

              <p className="text-[11.5px] leading-relaxed text-[#1F1B2E]">
                {firstEvidence.measuredSummary}
              </p>

              <div className="grid grid-cols-2 gap-2 pt-1 text-[11px]">
                <div className="rounded border border-[#EAE4F4] bg-white p-2">
                  <div className="font-medium text-[#7C7694]">Observed</div>
                  <div className="mt-0.5 font-mono text-[10.5px] text-[#B42318] break-words">
                    {JSON.stringify(firstEvidence.observed)}
                  </div>
                </div>
                <div className="rounded border border-[#EAE4F4] bg-white p-2">
                  <div className="font-medium text-[#7C7694]">Expected</div>
                  <div className="mt-0.5 font-mono text-[10.5px] text-[#0E6B47] break-words">
                    {JSON.stringify(firstEvidence.expected)}
                  </div>
                </div>
              </div>

              {firstEvidence.sandboxAnnotations.length > 0 && (
                <div className="flex items-start gap-2 rounded border border-[#EED28C] bg-[#FFFBEB] p-2 text-[11px] text-[#8C5300]">
                  <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  <span>{firstEvidence.sandboxAnnotations[0]}</span>
                </div>
              )}
            </div>
          )}

          {finding.proposedFix && (
            <div className="space-y-1.5 rounded-lg border border-[#E5DFEF] bg-white p-3 text-xs">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-[#5E5A78]">
                Proposed Fix ({finding.proposedFix.targetScope})
              </div>
              <p className="text-[11.5px] text-[#1F1B2E]">{finding.proposedFix.summary}</p>
              {finding.proposedFix.recommendedCssOrPatch && (
                <pre className="rounded bg-[#F5F3F9] p-2 font-mono text-[11px] text-[#4E3494]">
                  {finding.proposedFix.recommendedCssOrPatch}
                </pre>
              )}
            </div>
          )}

          {finding.affectedPageIds.length > 1 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[#5E5A78]">
                Affected pages ({finding.affectedPageIds.length}):
              </div>
              <div className="flex flex-wrap gap-1.5">
                {finding.affectedPageIds.map((pid) => {
                  const target = titleFor(pid);
                  const active = pid === selectedPage.pageId;
                  return (
                    <button
                      key={pid}
                      type="button"
                      disabled={active}
                      onClick={() => onSelectPage(pid)}
                      className={`h-6 rounded border px-2 text-[11px] font-medium ${
                        active
                          ? 'border-[#7052B8] bg-[#F4F0FC] text-[#4E3494]'
                          : 'border-[#E5DFEF] bg-white text-[#5E5A78] hover:text-[#1F1B2E]'
                      }`}
                    >
                      {target}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  const actionableCount = effectiveCoverage.failed + effectiveCoverage.needsReview;

  return (
    <aside
      aria-label="Selected page detail and issue inspector"
      style={{ '--inspector-w': `${widthPx}px` } as React.CSSProperties}
      className="w-full lg:w-[var(--inspector-w)] shrink-0 bg-white flex flex-col min-h-0 overflow-hidden"
    >
      {/* Compact Page Summary Header */}
      <div className="shrink-0 border-b border-[#EFEBF7] px-4 py-3 space-y-2.5">
        <div className="flex items-start gap-2.5">
          {selectedPage.thumbnailRef && (
            <img
              src={selectedPage.thumbnailRef}
              alt={`${pageShort} preview`}
              className="h-9 w-14 shrink-0 rounded border border-[#E5DFEF] object-cover object-top"
            />
          )}
          <div className="min-w-0 flex-1">
            <h2 className="truncate text-sm font-semibold text-[#1F1B2E]">{pageShort}</h2>
            <div className="truncate font-mono text-[11px] text-[#7C7694]">
              {selectedPage.routePath} · {selectedPage.contentHash.slice(0, 10)}…
            </div>
          </div>
        </div>

        <CoverageBar coverage={effectiveCoverage} />
      </div>

      {/* Restrained WAI-ARIA Tablist */}
      <div role="tablist" aria-label="Inspector sections" className={styles.tabList}>
        {TABS.map((tab, idx) => {
          const isSelected = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              ref={(el) => {
                tabRefs.current[tab.id] = el;
              }}
              id={`tab-${tab.id}`}
              type="button"
              role="tab"
              aria-selected={isSelected}
              tabIndex={isSelected ? 0 : -1}
              onClick={() => onTabChange(tab.id)}
              onKeyDown={(e) => handleTabKeyDown(e, idx)}
              className={styles.tabButton}
            >
              <span>{tab.label}</span>
              {tab.id === 'issues' && (
                <span className="font-mono text-[10.5px] text-[#7C7694]">
                  {actionableCount > 0 ? actionableCount : pageFindings.length}
                </span>
              )}
              {tab.id === 'journey' && journeySession && journeySession.state.runs.length > 0 && (
                <span
                  aria-hidden="true"
                  className={`h-1.5 w-1.5 rounded-full ${
                    journeySession.state.overlayEnabled ? 'bg-[#0E6B47]' : 'bg-[#7052B8]'
                  }`}
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Scrollable Inspector Body */}
      <div className={`${styles.scrollRegion} flex-1 min-h-0 overflow-y-auto`}>
        <div
          role="tabpanel"
          id="panel-issues"
          aria-labelledby="tab-issues"
          hidden={activeTab !== 'issues'}
        >
          {activeFinding ? (
            renderFindingDetail(activeFinding, activeFindingIndex)
          ) : (
            <div className="divide-y divide-[#EFEBF7]">
              {/* Explicit Evidence Provenance Banner */}
              <div className="px-4 py-2.5 text-[11px] bg-[#FAF9FC]">
                {provenance.mode === 'current_result' ? (
                  <div
                    role="note"
                    aria-label="Current job result provenance"
                    className="space-y-0.5 text-[#0E6B47]"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold">
                        Current result ·{' '}
                        <code className="font-mono text-[10.5px]">
                          {provenance.sourceJobId?.slice(0, 14) ?? 'checkpoint'}
                        </code>
                      </span>
                      <span className="font-mono text-[10px] text-[#5E5A78]">
                        {provenance.revisionId ?? 'current revision'}
                      </span>
                    </div>
                    <div className="text-[10.5px] text-[#5E5A78]">
                      {provenance.completedAt
                        ? `Completed ${formatUtcTimestamp(provenance.completedAt)}`
                        : 'Verified checkpoint'}
                      {provenance.isLegacyUnknownProvenance
                        ? ' · Legacy result without stored checkpoint timestamp'
                        : ''}
                    </div>
                  </div>
                ) : provenance.mode === 'archived_result' ? (
                  <div
                    role="note"
                    aria-label="Archived job result notice"
                    className="rounded-lg border border-[#D4CAE8] bg-[#F6F4FB] px-2.5 py-2 text-[#4E3494] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span>
                        Archived result ·{' '}
                        <code className="font-mono text-[10.5px]">
                          {provenance.sourceJobId?.slice(0, 14)}
                        </code>
                      </span>
                      {provenance.newerJobId && (
                        <button
                          type="button"
                          onClick={() => onSelectJob(provenance.newerJobId!)}
                          className="shrink-0 font-semibold underline"
                        >
                          Switch to latest run
                        </button>
                      )}
                    </div>
                    <p className="text-[10.5px] text-[#5E5A78]">
                      Revision <code className="font-mono">{provenance.revisionId}</code>
                      {provenance.completedAt
                        ? ` · Completed ${formatUtcTimestamp(provenance.completedAt)}`
                        : ''}
                      {provenance.newerJobId
                        ? ` · Superseded by ${provenance.newerJobId.slice(0, 14)}${
                            provenance.newerCompletedAt
                              ? ` (${formatUtcTimestamp(provenance.newerCompletedAt)})`
                              : ''
                          }`
                        : ''}
                    </p>
                  </div>
                ) : provenance.mode === 'retained_previous_evidence' ? (
                  <div
                    role="note"
                    aria-label="Retained previous run evidence notice"
                    className="rounded-lg border border-[#EED28C] bg-[#FFFBEB] px-2.5 py-2 text-[#784700] space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span className="flex items-center gap-1.5">
                        <Clock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        <span>
                          Retained previous result
                          {selectedJob
                            ? ` · selected job (${selectedJob.job.jobId.slice(0, 10)}) ${
                                auditPage ? auditPage.status : 'not in scope'
                              }`
                            : ''}
                        </span>
                      </span>
                      {provenance.sourceJobId &&
                        provenance.sourceJobId !== selectedJob?.job.jobId && (
                          <button
                            type="button"
                            onClick={() => onSelectJob(provenance.sourceJobId!)}
                            className="shrink-0 font-semibold underline"
                          >
                            Open source job
                          </button>
                        )}
                    </div>
                    {provenance.isLegacyUnknownProvenance ? (
                      <p className="text-[10.5px]">
                        Unknown job provenance (legacy snapshot
                        {provenance.completedAt
                          ? ` recorded ${formatUtcTimestamp(provenance.completedAt)}`
                          : ''}
                        ). Re-audit to record job and viewport provenance.
                      </p>
                    ) : (
                      <p className="text-[10.5px]">
                        Showing evidence from{' '}
                        <code className="font-mono">{provenance.sourceJobId?.slice(0, 14)}</code> ·
                        revision <code className="font-mono">{provenance.revisionId}</code>
                        {provenance.completedAt
                          ? ` · completed ${formatUtcTimestamp(provenance.completedAt)}`
                          : ''}
                        .
                      </p>
                    )}
                  </div>
                ) : (
                  <div className="text-[#5E5A78]">
                    {selectedJob && auditPage
                      ? `Selected job (${selectedJob.job.jobId.slice(0, 14)}) · Page ${auditPage.status} · No checkpoint committed`
                      : 'Not yet audited · 36 checks not evaluated'}
                  </div>
                )}
              </div>

              {/* Section A: Granular Page Audit Checks (36 Metrics) */}
              <PageAuditEvidence
                key={`${selectedPage.pageId}:${jobId}:${checkpointCacheKey}`}
                activeJobId={jobId || undefined}
                provenanceMode={provenance.mode}
                boundEvidence={boundEvidence}
                checkpoint={activeCheckpointResult}
                checkpointLoading={activeCheckpointLoading}
                onRetryCheckpoint={() => setCheckpointRetry((count) => count + 1)}
              />

              {/* Section B: Consolidated Cross-Page Project Findings */}
              <section aria-label="Consolidated project findings" className="bg-white">
                <div className="flex items-center justify-between gap-2 px-4 py-2 bg-[#FAF9FC] border-b border-[#F1EDF8]">
                  <h3 className="text-[11.5px] font-semibold text-[#1F1B2E]">
                    Project findings ({pageFindings.length})
                  </h3>
                  <span className="text-[10.5px] text-[#7C7694]">Cross-page / Intent / Journey</span>
                </div>

                {findings.length > 0 && (
                  <div className="flex items-center gap-1 border-b border-[#F1EDF8] px-3 py-1.5 overflow-x-auto">
                    {SCOPE_CHIPS.map((chip) => {
                      const active = scopeFilter === chip.value;
                      return (
                        <button
                          key={chip.value}
                          type="button"
                          aria-pressed={active}
                          onClick={() => onScopeFilterChange(chip.value)}
                          className={`h-6 shrink-0 rounded px-2 text-[11px] font-medium transition-colors ${
                            active
                              ? 'bg-[#EFEBF8] text-[#4E3494] font-semibold'
                              : 'text-[#5E5A78] hover:bg-[#FAF9FC] hover:text-[#1F1B2E]'
                          }`}
                        >
                          {chip.label}
                        </button>
                      );
                    })}
                  </div>
                )}

                {pageFindings.length === 0 ? (
                  <p className="px-4 py-2.5 text-xs text-[#5E5A78]">
                    No project findings are recorded for this page.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#F1EDF8]">
                    {pageFindings.map((finding) => {
                      const { readableTitle } = splitFindingTitle(finding.title);
                      return (
                        <li key={finding.findingId}>
                          <button
                            type="button"
                            onClick={() => onSelectFindingId(finding.findingId)}
                            className="group flex w-full items-start gap-2.5 px-4 py-2.5 text-left hover:bg-[#FAF9FC]"
                          >
                            <span className="mt-1.5">
                              <StatusDot status={finding.status} />
                            </span>
                            <div className="min-w-0 flex-1 space-y-1">
                              <div className="flex items-start gap-2">
                                <span className="mt-0.5 shrink-0">
                                  <PriorityTag priority={finding.priority} />
                                </span>
                                <span className="line-clamp-2 text-[12.5px] font-medium leading-snug text-[#1F1B2E] group-hover:text-[#4E3494]">
                                  {readableTitle}
                                </span>
                              </div>
                              <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#7C7694]">
                                <span>
                                  {finding.affectedPageIds.length > 1
                                    ? `Shared · ${finding.affectedPageIds.length} pages`
                                    : finding.findingScope === 'cross_page_consistency'
                                      ? 'Cross-page drift'
                                      : finding.findingScope === 'journey'
                                        ? 'Journey'
                                        : 'Page-local'}
                                </span>
                                <span>·</span>
                                <ProvenanceLabel provenance={finding.provenance} />
                              </div>
                            </div>
                            <ChevronRight
                              className="mt-1 h-3.5 w-3.5 shrink-0 text-[#9B95B0] group-hover:text-[#7052B8]"
                              aria-hidden="true"
                            />
                          </button>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </section>

              {/* Section C: Outgoing Links & Targets (M2 visibility for duplicates/missing/external/self) */}
              {linkSummary && linkSummary.totalOutgoingCount > 0 && (
                <section aria-label="Outgoing links" className="px-4 py-2.5">
                  <details className="text-xs">
                    <summary className="cursor-pointer font-medium text-[#1F1B2E]">
                      Outgoing links ({linkSummary.totalOutgoingCount})
                      {linkSummary.missingTargets.length > 0 && (
                        <span className="ml-1.5 text-[11px] text-[#B42318]">
                          · {linkSummary.missingTargets.length} missing
                        </span>
                      )}
                    </summary>
                    <ul className="mt-2 space-y-1 text-[11px] text-[#5E5A78]">
                      {linkSummary.internalTargets.map((edge) => (
                        <li key={edge.key} className="flex items-center justify-between gap-2">
                          <span className="truncate">
                            {edge.primaryLabel} → {titleFor(edge.toNodeId)}
                          </span>
                          {edge.count > 1 && (
                            <span className="shrink-0 font-mono text-[10px] text-[#7C7694]">
                              ×{edge.count}
                            </span>
                          )}
                        </li>
                      ))}
                      {linkSummary.missingTargets.map((edge) => (
                        <li key={edge.edgeId} className="text-[#B42318] break-all">
                          Missing target: {edge.actionLabel} ({edge.hrefOrAction})
                        </li>
                      ))}
                      {linkSummary.externalTargets.map((edge) => (
                        <li key={edge.edgeId} className="break-all">
                          External: {edge.actionLabel} ({edge.hrefOrAction})
                        </li>
                      ))}
                      {linkSummary.selfLinks.map((edge) => (
                        <li key={edge.edgeId} className="break-all">
                          Self link: {edge.actionLabel} ({edge.hrefOrAction})
                        </li>
                      ))}
                    </ul>
                  </details>
                </section>
              )}

              {pageStates.length > 0 && (
                <div className="px-4 py-3 space-y-1.5 bg-[#FCFBFE]">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#7C7694]">
                    Captured UI States ({pageStates.length})
                  </div>
                  <div className="space-y-1">
                    {pageStates.map((st) => (
                      <div
                        key={st.stateId}
                        className="flex items-center justify-between gap-2 rounded border border-[#EAE4F4] bg-white px-2.5 py-1.5 text-[11px]"
                      >
                        <span className="truncate font-medium text-[#1F1B2E]">{st.label}</span>
                        <span className="shrink-0 font-mono text-[10px] text-[#7C7694]">
                          {st.stateKind}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Tab 2: Approved Design Intent & Shared Clusters */}
        <div
          role="tabpanel"
          id="panel-intent"
          aria-labelledby="tab-intent"
          hidden={activeTab !== 'intent'}
        >
          <div className="space-y-4 p-4 text-xs">
            {!intentProfile && (
              <p className="text-[#5E5A78]">No design intent has been recorded for this project.</p>
            )}
            {intentProfile && (
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[#1F1B2E]">Design Intent Contract</h3>
                  <span className="text-[11px] font-medium text-[#0E6B47]">
                    {intentProfile.approvalStatus.replaceAll('_', ' ')} · v{intentProfile.intentVersion}
                  </span>
                </div>
                <p className="text-[11.5px] leading-relaxed text-[#5E5A78]">
                  {intentProfile.globalIntent.visualLanguage}
                </p>

                <div className="divide-y divide-[#F1EDF8] rounded-lg border border-[#E5DFEF] bg-white">
                  {intentProfile.globalIntent.tokens.map((token) => (
                    <div
                      key={token.ruleId}
                      className="flex items-center justify-between gap-2 px-3 py-2"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        {token.category === 'color' && (
                          <span
                            className="h-3 w-3 shrink-0 rounded-full border border-black/15"
                            style={{ backgroundColor: token.value }}
                            aria-hidden="true"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="text-[11.5px] font-medium text-[#1F1B2E]">{token.name}</div>
                          <div className="truncate font-mono text-[10.5px] text-[#7C7694]">
                            {token.value}
                          </div>
                        </div>
                      </div>
                      <ProvenanceLabel provenance={token.provenance} />
                    </div>
                  ))}
                </div>

                {intentProfile.exceptions.map((exc) => (
                  <div
                    key={exc.exceptionId}
                    className="rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] p-2.5 text-[11px]"
                  >
                    <div className="font-semibold text-[#4E3494]">
                      Designer Exception · <code className="font-mono">{exc.selector}</code>
                    </div>
                    <p className="mt-0.5 text-[#5E5A78]">{exc.rationale}</p>
                  </div>
                ))}
              </section>
            )}

            <section className="space-y-2 border-t border-[#EFEBF7] pt-3">
              <h3 className="text-xs font-semibold text-[#1F1B2E]">Shared Component Clusters</h3>
              {sharedComponents.length === 0 && (
                <p className="text-[#5E5A78]">Shared components have not been evaluated.</p>
              )}
              {sharedComponents.map((cluster) => (
                <div key={cluster.clusterId} className="rounded-lg border border-[#E5DFEF] bg-white">
                  <div className="flex items-center justify-between border-b border-[#F1EDF8] px-3 py-2">
                    <span className="text-[12px] font-semibold text-[#1F1B2E]">{cluster.label}</span>
                    <span className="font-mono text-[10.5px] text-[#7C7694]">
                      {new Set(cluster.instances.map((instance) => instance.pageId)).size}/
                      {pages.length} pages
                    </span>
                  </div>
                  <ul className="divide-y divide-[#F6F4FA]">
                    {cluster.instances.map((inst) => (
                      <li key={`${cluster.clusterId}-${inst.pageId}`} className="px-3 py-1.5">
                        <div className="flex items-center justify-between text-[11.5px]">
                          <button
                            type="button"
                            onClick={() => onSelectPage(inst.pageId)}
                            className="font-medium text-[#4E3494] hover:underline"
                          >
                            {titleFor(inst.pageId)}
                          </button>
                          <span
                            className={
                              inst.matchesCanonical
                                ? 'text-[#0E6B47]'
                                : 'font-medium text-[#B54708]'
                            }
                          >
                            {inst.matchesCanonical ? 'Canonical' : 'Drifted'}
                          </span>
                        </div>
                        {inst.driftNotes.map((note) => (
                          <div key={note} className="mt-0.5 text-[10.5px] text-[#7C7694]">
                            {note}
                          </div>
                        ))}
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </section>
          </div>
        </div>

        {/* Tab 3: Interactive Journey Inspection (Phase 4 M3) */}
        <div
          role="tabpanel"
          id="panel-journey"
          aria-labelledby="tab-journey"
          hidden={activeTab !== 'journey'}
        >
          {activeTab === 'journey' &&
            (journeySession &&
            (journeySession.state.runs.length > 0 ||
              journeySession.state.runPinned ||
              journeySession.state.runsStatus === 'error' ||
              journeySession.state.detailStatus === 'error' ||
              journeyEvaluations.length === 0) ? (
              <JourneyInspectorPanel
                journey={journeySession}
                overlay={journeyOverlay ?? null}
                pages={pages}
                onSelectPage={onSelectPage}
              />
            ) : (
              <div className="space-y-3.5 p-4 text-xs">
                {journeyManifest && (
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-xs font-semibold text-[#1F1B2E]">
                        {journeyManifest.name}
                      </h3>
                      <span className="text-[10.5px] font-medium text-[#0E6B47]">
                        Non-payment stub
                      </span>
                    </div>
                    <p className="text-[11.5px] leading-relaxed text-[#5E5A78]">
                      {journeyManifest.goal}
                    </p>
                  </div>
                )}

                {journeyEvaluations.length > 0 && (
                  <div className="flex flex-wrap gap-2">
                    {journeyEvaluations.map(({ executionEnvironment }) => (
                      <button
                        key={executionEnvironment}
                        type="button"
                        aria-pressed={selectedEnv === executionEnvironment}
                        onClick={() => onJourneyModeChange(executionEnvironment)}
                        className="rounded-md border border-[#E5DFEF] px-2 py-1 text-[11px]"
                      >
                        {executionEnvironment.replaceAll('_', ' ')}
                      </button>
                    ))}
                  </div>
                )}

                {!activeJourneyEval && (
                  <p className="text-[#5E5A78]">
                    Journey checks have not been evaluated for this project.
                  </p>
                )}
                {activeJourneyEval && (
                  <div className="space-y-3">
                    <div className="flex items-center justify-between rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] px-3 py-2">
                      <StatusTextBadge status={activeJourneyEval.overallStatus} />
                      <span className="text-[11px] text-[#5E5A78] tabular-nums">
                        {activeJourneyEval.intentionalActionCounts.clicks} clicks ·{' '}
                        {activeJourneyEval.scriptedDurationMs !== null
                          ? `${activeJourneyEval.scriptedDurationMs} ms (scripted automation)`
                          : 'N/A'}
                      </span>
                    </div>

                    {activeJourneyEval.notEvaluatedReason ? (
                      <div className="rounded-lg border border-[#EED28C] bg-[#FFFBEB] p-3 text-[11.5px] text-[#784700]">
                        <strong>Explicit Not-Evaluated Reason:</strong>{' '}
                        {activeJourneyEval.notEvaluatedReason}
                      </div>
                    ) : (
                      <ol className="divide-y divide-[#F1EDF8] rounded-lg border border-[#E5DFEF] bg-white">
                        {activeJourneyEval.stepTraces.map((trace) => (
                          <li key={trace.stepNumber} className="px-3 py-2 space-y-0.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="font-medium text-[#1F1B2E]">
                                Step {trace.stepNumber} · {titleFor(trace.pageId)}
                              </span>
                              <button
                                type="button"
                                onClick={() => onSelectPage(trace.pageId)}
                                className="text-[11px] font-medium text-[#7052B8] hover:underline"
                              >
                                Focus page
                              </button>
                            </div>
                            <div className="font-mono text-[10.5px] text-[#7C7694]">
                              {trace.selector} · {trace.durationMs} ms
                            </div>
                            <p className="text-[11px] text-[#5E5A78]">{trace.note}</p>
                          </li>
                        ))}
                      </ol>
                    )}
                  </div>
                )}
              </div>
            ))}
        </div>
      </div>
    </aside>
  );
}

type MetricFilter = 'actionable' | 'all' | 'fail' | 'needsReview' | 'pass' | 'notApplicable';

function PageAuditEvidence({
  activeJobId,
  provenanceMode,
  boundEvidence,
  checkpoint,
  checkpointLoading,
  onRetryCheckpoint,
}: {
  activeJobId?: string;
  provenanceMode: EvidenceProvenanceMode;
  boundEvidence: BoundEvidenceResolution;
  checkpoint?: PageResult;
  checkpointLoading: boolean;
  onRetryCheckpoint: () => void;
}) {
  const [metricFilter, setMetricFilter] = useState<MetricFilter>('all');

  const sortedEvidence = useMemo(() => {
    if (boundEvidence.status !== 'bound') return [];
    const metrics = new Map(checkpoint?.summary.items.map((item) => [item.id, item]));
    const rows =
      !boundEvidence.isLegacySummaryOnly
        ? boundEvidence.records.map((item) => ({
            key: `${activeJobId ?? 'latest'}:${item.evidenceId}`,
            metricId: item.metricId,
            status: item.status,
            applicability: item.applicability,
            measuredSummary: item.measuredSummary,
            notEvaluatedReason: item.notEvaluatedReason,
            selector: item.selector,
            observed: item.observed,
            metric: metrics.get(item.metricId),
            catalogDef: METRIC_CATALOG_BY_ID.get(item.metricId),
          }))
        : (boundEvidence.summaryItems ?? []).map((metric) => ({
            key: `${activeJobId ?? 'latest'}:chk_${metric.id}`,
            metricId: metric.id,
            status:
              metric.status === 'fail'
                ? ('failed' as const)
                : metric.status === 'needsReview'
                  ? ('needs_review' as const)
                  : metric.status === 'notEvaluated'
                    ? ('not_evaluated' as const)
                    : metric.status === 'notApplicable'
                      ? ('not_applicable' as const)
                      : ('passed' as const),
            applicability:
              metric.status === 'notApplicable'
                ? ('not_applicable' as const)
                : ('applicable' as const),
            measuredSummary: metric.measuredSummary,
            notEvaluatedReason: undefined,
            selector: metric.rawSelectors?.[0],
            observed: undefined,
            metric,
            catalogDef: METRIC_CATALOG_BY_ID.get(metric.id),
          }));

    return rows
      .sort((a, b) => {
        const pA = a.metric?.priority ?? a.catalogDef?.priority ?? 'P2';
        const pB = b.metric?.priority ?? b.catalogDef?.priority ?? 'P2';
        const pDiff = PRIORITY_RANK[pA] - PRIORITY_RANK[pB];
        if (pDiff !== 0) return pDiff;
        const mStatusA = a.metric
          ? METRIC_STATUS_RANK[a.metric.status]
          : FINDING_STATUS_RANK[a.status === 'not_applicable' ? 'passed' : a.status];
        const mStatusB = b.metric
          ? METRIC_STATUS_RANK[b.metric.status]
          : FINDING_STATUS_RANK[b.status === 'not_applicable' ? 'passed' : b.status];
        if (mStatusA !== mStatusB) return mStatusA - mStatusB;
        return a.metricId.localeCompare(b.metricId);
      })
      .filter(({ status, applicability, metric }) => {
        if (metricFilter === 'all') return true;
        const isNa = applicability === 'not_applicable' || metric?.status === 'notApplicable';
        if (metricFilter === 'notApplicable') return isNa;
        if (isNa) return false;
        const effStatus =
          metric?.status ??
          (status === 'failed'
            ? 'fail'
            : status === 'needs_review'
              ? 'needsReview'
              : 'pass');
        if (metricFilter === 'actionable') return effStatus === 'fail' || effStatus === 'needsReview';
        return effStatus === metricFilter;
      });
  }, [boundEvidence, checkpoint, activeJobId, metricFilter]);

  const totalCount =
    boundEvidence.status === 'bound'
      ? boundEvidence.isLegacySummaryOnly
        ? (boundEvidence.summaryItems?.length ?? 0)
        : boundEvidence.records.length
      : 0;
  const unavailableError =
    boundEvidence.status === 'unavailable' ? boundEvidence.reason : undefined;

  return (
    <section className="space-y-2 py-2.5" aria-label="Page audit evidence">
      <div className="flex items-center justify-between gap-2 px-4">
        <h3 className="text-[11.5px] font-semibold text-[#1F1B2E]">
          Page audit evidence ({totalCount})
        </h3>
        <span className="text-[10.5px] text-[#7C7694]">
          {provenanceMode === 'archived_result'
            ? 'Archived job metrics'
            : provenanceMode === 'current_result'
              ? 'Current job metrics'
              : provenanceMode === 'retained_previous_evidence'
                ? 'Retained metrics'
                : '36 checklist metrics'}
        </span>
      </div>

      {boundEvidence.status === 'bound' && boundEvidence.isLegacySummaryOnly && (
        <p className="px-4 text-[11px] text-[#5E5A78]">
          Legacy job result predates per-job evidence arrays; displaying recorded metric summaries.
        </p>
      )}

      {checkpoint &&
        'executionErrors' in checkpoint.summary &&
        checkpoint.summary.executionErrors.map((error) => (
          <p key={error} className="px-4 break-words text-xs text-[#B42318]">
            {error}
          </p>
        ))}

      {totalCount > 0 && (
        <div className="flex items-center gap-1 px-3 overflow-x-auto">
          {(
            [
              { value: 'all', label: 'All' },
              { value: 'actionable', label: 'Actionable' },
              { value: 'fail', label: 'Failed' },
              { value: 'needsReview', label: 'Review' },
              { value: 'pass', label: 'Passed' },
              { value: 'notApplicable', label: 'N/A' },
            ] as const
          ).map((chip) => (
            <button
              key={chip.value}
              type="button"
              aria-pressed={metricFilter === chip.value}
              onClick={() => setMetricFilter(chip.value)}
              className={`h-6 shrink-0 rounded px-2 text-[11px] font-medium ${
                metricFilter === chip.value
                  ? 'bg-[#EFEBF8] text-[#4E3494] font-semibold'
                  : 'text-[#5E5A78] hover:bg-[#FAF9FC]'
              }`}
            >
              {chip.label}
            </button>
          ))}
        </div>
      )}

      {checkpointLoading && (
        <p role="status" className="px-4 text-xs text-[#5E5A78]">
          Loading page results…
        </p>
      )}

      {unavailableError && !checkpointLoading && (
        <div role="alert" className="px-4 text-xs text-[#B42318]">
          {unavailableError}{' '}
          <button type="button" className="underline" onClick={onRetryCheckpoint}>
            Retry page results
          </button>
        </div>
      )}

      {checkpointLoading || unavailableError ? null : totalCount === 0 ? (
        <p className="px-4 text-xs text-[#5E5A78]">No page audit evidence has been recorded.</p>
      ) : sortedEvidence.length === 0 ? (
        <p className="px-4 text-xs text-[#5E5A78]">
          No checks match this filter ({metricFilter}).
        </p>
      ) : (
        <ul className="divide-y divide-[#F1EDF8] px-4">
          {sortedEvidence.map(({ key, metricId, status: itemStatus, applicability, measuredSummary, notEvaluatedReason, selector, observed, metric, catalogDef }) => {
            const measurements = Array.isArray(
              (observed as Record<string, unknown> | undefined)?.viewportMeasurements
            )
              ? ((observed as Record<string, unknown>).viewportMeasurements as Measurement[])
              : metric && 'measurements' in metric && Array.isArray(metric.measurements)
                ? metric.measurements
                : [];
            const status =
              applicability === 'not_applicable'
                ? 'Not applicable'
                : itemStatus === 'not_evaluated'
                  ? 'Not evaluated'
                  : itemStatus.replaceAll('_', ' ');
            const dotStatus =
              itemStatus === 'not_applicable' ? ('passed' as const) : itemStatus;
            const resolvedPriority = metric?.priority ?? catalogDef?.priority;
            const resolvedTitle = metric?.title ?? catalogDef?.title ?? metricId;
            const resolvedCriterion = metric?.criterion ?? catalogDef?.criterion;

            return (
              <li key={key}>
                <details className="py-2 text-xs">
                  <summary className="flex cursor-pointer items-center justify-between gap-2 text-[#1F1B2E]">
                    <span className="flex min-w-0 items-center gap-2">
                      <StatusDot status={dotStatus} />
                      {resolvedPriority && <PriorityTag priority={resolvedPriority} />}
                      <span className="truncate font-medium">
                        {resolvedTitle}
                      </span>
                    </span>
                    <span className="shrink-0 text-[11px] text-[#5E5A78]">{status}</span>
                  </summary>
                  <div className="mt-1.5 space-y-1 pl-4 text-[#5E5A78]">
                    {measurements.length === 0 && (
                      <p className="text-[11px] text-[#8C5300]">
                        Legacy result, viewport unverified. Re-audit to verify.
                      </p>
                    )}
                    <p>{measuredSummary}</p>
                    {measurements.map(({ viewport, executionStatus, outcome, reason, applicability: vpApp }) => (
                      <p key={viewport.width} className="break-words text-[11px] text-[#5E5A78]">
                        {viewport.width}×{viewport.height} · {executionStatus} ·{' '}
                        {vpApp === 'not_applicable'
                          ? 'Not applicable'
                          : outcome === 'needsReview'
                            ? 'Needs review'
                            : outcome ?? 'Not evaluated'}
                        {reason && executionStatus !== 'completed' && ` · ${reason}`}
                      </p>
                    ))}
                    {notEvaluatedReason && notEvaluatedReason !== measuredSummary && (
                      <p className="text-[#8C5300]">{notEvaluatedReason}</p>
                    )}
                    {selector && (
                      <p className="font-mono text-[11px] break-all text-[#4E3494]">
                        {selector}
                      </p>
                    )}
                    {resolvedCriterion && (
                      <p className="text-[11px] text-[#7C7694]">{resolvedCriterion}</p>
                    )}
                  </div>
                </details>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

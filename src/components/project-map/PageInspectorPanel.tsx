'use client';

import { useEffect, useRef, useState } from 'react';
import type {
  CrossPageFinding,
  DesignIntentProfile,
  EvidenceRecord,
  ProjectPageNode,
  ProjectStateNode,
  SharedComponentCluster,
  UserJourneyEvaluation,
  UserJourneyManifest,
} from '@/lib/project';
import type { Measurement } from '@/lib/project/backend/measurements';
import { projectRequest, type JobResponse, type PageResult } from '@/lib/project-map/api';
import {
  type FindingScopeFilter,
  type InspectorTabId,
  type JourneyOverlayMode,
} from '@/lib/project-map/view-types';
import {
  AlertTriangle,
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  ChevronUp,
} from 'lucide-react';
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
  pages: ProjectPageNode[];
  auditPage?: JobResponse['pages'][number];
  widthPx: number;
}

const TABS: { id: InspectorTabId; label: string }[] = [
  { id: 'issues', label: 'Issues' },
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

export function PageInspectorPanel({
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
  pages,
  auditPage,
  widthPx,
}: PageInspectorPanelProps) {
  const tabRefs = useRef<Partial<Record<InspectorTabId, HTMLButtonElement | null>>>({});

  const pageFindings = findings.filter((f) => {
    if (!f.affectedPageIds.includes(selectedPage.pageId)) return false;
    if (scopeFilter !== 'all' && f.findingScope !== scopeFilter) return false;
    return true;
  });

  const evidenceMap = new Map(evidence.map((e) => [e.evidenceId, e]));
  const pageShort = selectedPage.title;
  const titleFor = (id: string) => pages.find((page) => page.pageId === id)?.title ?? id;
  const pageEvidence = evidence.filter((item) => item.pageId === selectedPage.pageId);


  const activeFindingIndex = selectedFindingId
    ? pageFindings.findIndex((f) => f.findingId === selectedFindingId)
    : -1;
  const activeFinding =
    activeFindingIndex >= 0 ? pageFindings[activeFindingIndex] : undefined;

  const selectedEnv = journeyMode === 'off' ? journeyEvaluations[0]?.executionEnvironment : journeyMode;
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
    return (
      <div className="flex flex-col">
        {/* Detail Navigation Breadcrumb */}
        <div className="sticky top-0 z-10 flex items-center justify-between gap-2 border-b border-[#EFEBF7] bg-[#FAF9FC] px-3.5 py-2">
          <button
            type="button"
            onClick={() => onSelectFindingId(null)}
            className="inline-flex items-center gap-1 text-xs font-medium text-[#5E5A78] hover:text-[#1F1B2E]"
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            All issues ({pageFindings.length})
          </button>
          <div className="flex items-center gap-1">
            <span className="mr-1 font-mono text-[11px] text-[#7C7694]">
              {idx + 1} / {pageFindings.length}
            </span>
            <button
              type="button"
              disabled={idx <= 0}
              aria-label="Previous issue"
              onClick={() => onSelectFindingId(pageFindings[idx - 1]?.findingId ?? null)}
              className="inline-flex h-6 w-6 items-center justify-center rounded border border-[#E5DFEF] bg-white text-[#5E5A78] hover:text-[#1F1B2E] disabled:opacity-40"
            >
              <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
            <button
              type="button"
              disabled={idx >= pageFindings.length - 1}
              aria-label="Next issue"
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
              {finding.title}
            </h3>
            <p className="text-xs leading-relaxed text-[#5E5A78]">
              {finding.description}
            </p>
          </div>

          {/* Evidence Block */}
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

  return (
    <aside
      aria-label="Selected page detail and issue inspector"
      style={{ '--inspector-w': `${widthPx}px` } as React.CSSProperties}
      className="w-full lg:w-[var(--inspector-w)] shrink-0 bg-white flex flex-col min-h-0 min-w-0 overflow-hidden [overflow-wrap:anywhere]"
    >
      {/* Compact Page Summary Header */}
      <div className="shrink-0 border-b border-[#EFEBF7] px-4 py-3 space-y-2.5">
        <div className="flex items-start gap-2.5">
          {selectedPage.thumbnailRef && <img src={selectedPage.thumbnailRef} alt="" className="h-9 w-14 shrink-0 rounded border border-[#E5DFEF] object-cover object-top" />}
          <div className="min-w-0 flex-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="truncate text-sm font-semibold text-[#1F1B2E]">
                {pageShort}
              </h2>
            </div>
            <div className="truncate font-mono text-[11px] text-[#7C7694]">
              {selectedPage.canonicalFilename} · {selectedPage.contentHash.slice(0, 10)}…
            </div>
          </div>
        </div>

        <CoverageBar coverage={selectedPage.coverage} />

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
                  {pageFindings.length}
                </span>
              )}
            </button>
          );
        })}
      </div>

      {/* Scrollable Inspector Body */}
      <div className={`${styles.scrollRegion} flex-1 min-h-0 overflow-y-auto`}>
        {/* Tab 1: Master-Detail Issues */}
        <div
          role="tabpanel"
          id="panel-issues"
          aria-labelledby="tab-issues"
          hidden={activeTab !== 'issues'}
        >
          {activeFinding ? (
            renderFindingDetail(activeFinding, activeFindingIndex)
          ) : (
            <div>
              {/* Quiet Scope Filter Row */}
              <div className="flex items-center gap-1 border-b border-[#F1EDF8] px-3 py-2 overflow-x-auto">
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

              {pageFindings.length === 0 ? (
                <div className="p-6 text-center text-xs text-[#5E5A78]">
                  {scopeFilter === 'all' ? 'No project findings are recorded for this page.' : 'No project findings match this filter.'}
                </div>
              ) : (
                <ul className="divide-y divide-[#F1EDF8]">
                  {pageFindings.map((finding) => {
                    const disp = finding.designerReview?.disposition;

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
                          <div className="min-w-0 flex-1 space-y-0.5">
                            <div className="flex items-center gap-1.5">
                              <PriorityTag priority={finding.priority} />
                              <span className="truncate text-[12px] font-medium text-[#1F1B2E] group-hover:text-[#4E3494]">
                                {finding.title}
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
                              {disp && (
                                <>
                                  <span>·</span>
                                  <span className="font-medium text-[#7052B8]">
                                    {disp.replaceAll('_', ' ')}
                                  </span>
                                </>
                              )}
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

              {pageStates.length > 0 && (
                <div className="border-t border-[#EFEBF7] px-4 py-3 space-y-1.5 bg-[#FCFBFE]">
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
          {!activeFinding && (scopeFilter === 'all' || scopeFilter === 'page_local') && (
            <PageAuditEvidence key={selectedPage.pageId + ':' + (auditPage?.resultsUrl ?? '')}
              evidence={pageEvidence} auditPage={auditPage} />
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
            {!intentProfile && <p className="text-[#5E5A78]">No design intent has been recorded for this project.</p>}
            {intentProfile && (
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-semibold text-[#1F1B2E]">
                    Design Intent Contract
                  </h3>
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
                          <div className="text-[11.5px] font-medium text-[#1F1B2E]">
                            {token.name}
                          </div>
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
              <h3 className="text-xs font-semibold text-[#1F1B2E]">
                Shared Component Clusters
              </h3>
              {sharedComponents.length === 0 && <p className="text-[#5E5A78]">Shared components have not been evaluated.</p>}
              {sharedComponents.map((cluster) => (
                <div
                  key={cluster.clusterId}
                  className="rounded-lg border border-[#E5DFEF] bg-white"
                >
                  <div className="flex items-center justify-between border-b border-[#F1EDF8] px-3 py-2">
                    <span className="text-[12px] font-semibold text-[#1F1B2E]">
                      {cluster.label}
                    </span>
                    <span className="font-mono text-[10.5px] text-[#7C7694]">
                      {new Set(cluster.instances.map((instance) => instance.pageId)).size}/{pages.length} pages
                    </span>
                  </div>
                  <ul className="divide-y divide-[#F6F4FA]">
                    {cluster.instances.map((inst) => {
                      const short =
                        titleFor(inst.pageId);
                      return (
                        <li key={`${cluster.clusterId}-${inst.pageId}`} className="px-3 py-1.5">
                          <div className="flex items-center justify-between text-[11.5px]">
                            <button
                              type="button"
                              onClick={() => onSelectPage(inst.pageId)}
                              className="font-medium text-[#4E3494] hover:underline"
                            >
                              {short}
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
                      );
                    })}
                  </ul>
                </div>
              ))}
            </section>
          </div>
        </div>

        {/* Tab 3: Checkout Journey Evaluation */}
        <div
          role="tabpanel"
          id="panel-journey"
          aria-labelledby="tab-journey"
          hidden={activeTab !== 'journey'}
        >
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
                  <button key={executionEnvironment} type="button" aria-pressed={selectedEnv === executionEnvironment}
                    onClick={() => onJourneyModeChange(executionEnvironment)}
                    className="rounded-md border border-[#E5DFEF] px-2 py-1 text-[11px]">
                    {executionEnvironment.replaceAll('_', ' ')}
                  </button>
                ))}
              </div>
            )}

            {!activeJourneyEval && <p className="text-[#5E5A78]">Journey checks have not been evaluated for this project.</p>}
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
                    {activeJourneyEval.stepTraces.map((trace) => {
                      const short =
                        titleFor(trace.pageId);
                      return (
                        <li key={trace.stepNumber} className="px-3 py-2 space-y-0.5">
                          <div className="flex items-center justify-between gap-2">
                            <span className="font-medium text-[#1F1B2E]">
                              Step {trace.stepNumber} · {short}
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
                      );
                    })}
                  </ol>
                )}

                <div className="space-y-1.5 border-t border-[#EFEBF7] pt-2.5">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-[#7C7694]">
                    Interaction Signals
                  </div>
                  <div className="divide-y divide-[#F1EDF8] rounded-lg border border-[#E5DFEF] bg-white">
                    {activeJourneyEval.interactionMetrics.map((m) => (
                      <div key={m.metricId} className="px-3 py-2 space-y-0.5">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-mono text-[11px] font-medium text-[#1F1B2E]">
                            {m.metricId}
                          </span>
                          <StatusTextBadge status={m.status} />
                        </div>
                        <p className="text-[11px] text-[#5E5A78]">
                          {m.note ?? m.notEvaluatedReason}
                        </p>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </aside>
  );
}

function PageAuditEvidence({ evidence, auditPage }: { evidence: EvidenceRecord[]; auditPage?: JobResponse['pages'][number] }) {
  const [checkpoint, setCheckpoint] = useState<PageResult>();
  const [checkpointError, setCheckpointError] = useState<string>();
  const [retry, setRetry] = useState(0);
  const resultsUrl = auditPage?.resultsUrl;

  useEffect(() => {
    if (!resultsUrl) return;
    const controller = new AbortController();
    projectRequest<PageResult>(resultsUrl, { signal: controller.signal })
      .then((page) => { if (!controller.signal.aborted) setCheckpoint(page); })
      .catch((error: Error) => { if (!controller.signal.aborted) setCheckpointError(error.message); });
    return () => controller.abort();
  }, [resultsUrl, retry]);

  const metrics = new Map(checkpoint?.summary.items.map((item) => [item.id, item]));
  return (
    <section className="space-y-2 border-t border-[#EFEBF7] px-4 py-3" aria-label="Page audit evidence">
      <h3 className="text-xs font-semibold text-[#1F1B2E]">Page audit evidence</h3>
      {auditPage && <p className="text-[11px] text-[#5E5A78]">Latest job page status · {auditPage.status}</p>}
      {checkpoint && 'executionErrors' in checkpoint.summary && checkpoint.summary.executionErrors.map((error) => (
        <p key={error} className="break-words text-xs text-[#B42318]">{error}</p>
      ))}
      {resultsUrl && !checkpoint && !checkpointError && <p role="status" className="text-xs">Loading page results…</p>}
      {checkpointError && <div role="alert" className="text-xs text-[#B42318]">
        {checkpointError}{' '}
        <button type="button" className="underline" onClick={() => { setCheckpointError(undefined); setRetry((count) => count + 1); }}>
          Retry page results
        </button>
      </div>}
      {evidence.length === 0 ? <p className="text-xs text-[#5E5A78]">No page audit evidence has been recorded.</p> : (
        <ul className="divide-y divide-[#EFEBF7]">
          {evidence.map((item) => {
            const metric = metrics.get(item.metricId);
            const measurements = Array.isArray(item.observed.viewportMeasurements)
              ? item.observed.viewportMeasurements as Measurement[] : [];
            const status = item.applicability === 'not_applicable' ? 'Not applicable' :
              item.status === 'not_evaluated' ? 'Not evaluated' : item.status.replaceAll('_', ' ');
            return <li key={item.evidenceId}>
              <details className="py-2 text-xs">
                <summary className="cursor-pointer text-[#1F1B2E]">
                  {metric?.title ?? item.metricId} <span className="text-[#5E5A78]">· {status}</span>
                  {!measurements.length && <span> · Legacy result, viewport unverified. Re-audit to verify.</span>}
                </summary>
                <p className="mt-1 text-[#5E5A78]">{item.measuredSummary}</p>
                {measurements.map(({ viewport, executionStatus, outcome, reason, applicability }) => (
                  <p key={viewport.width} className="mt-1 break-words text-[#5E5A78]">
                    {viewport.width}×{viewport.height} · {executionStatus} · {applicability === 'not_applicable'
                      ? 'Not applicable' : outcome === 'needsReview' ? 'Needs review' : outcome ?? 'Not evaluated'}
                    {reason && executionStatus !== 'completed' && ` · ${reason}`}
                  </p>
                ))}
                {item.notEvaluatedReason && item.notEvaluatedReason !== item.measuredSummary && <p className="mt-1 text-[#5E5A78]">{item.notEvaluatedReason}</p>}
                {item.selector && <p className="mt-1 font-mono text-[11px] text-[#5E5A78]">{item.selector}</p>}
                {metric && <p className="mt-1 text-[#5E5A78]">{metric.criterion}</p>}
              </details>
            </li>;
          })}
        </ul>
      )}
    </section>
  );
}

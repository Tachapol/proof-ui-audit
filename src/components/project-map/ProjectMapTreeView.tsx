'use client';

import { useMemo, useState } from 'react';
import type {
  CrossPageFinding,
  ProjectGraph,
  SharedComponentCluster,
} from '@/lib/project';
import { buildProjectGraphIndex } from '@/lib/project-map/graph-index';
import type { JourneyOverlayModel } from '@/lib/project-map/journey-state';
import type { FindingScopeFilter } from '@/lib/project-map/view-types';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { CoverageBar, StatusDot } from './StatusBadges';
import styles from './project-map.module.css';

interface ProjectMapTreeViewProps {
  graph: ProjectGraph;
  findings: CrossPageFinding[];
  sharedComponents: SharedComponentCluster[];
  selectedPageId: string;
  onSelectPage: (pageId: string) => void;
  scopeFilter: FindingScopeFilter;
  journeyOverlay?: JourneyOverlayModel | null;
  onSelectJourneyStep?: (stepNumber: number, pageId?: string) => void;
}

const PAGE_SIZE = 20;
const INITIAL_VISIBLE_LINKS = 3;

export function ProjectMapTreeView({
  graph,
  findings,
  sharedComponents,
  selectedPageId,
  onSelectPage,
  scopeFilter,
  journeyOverlay,
  onSelectJourneyStep,
}: ProjectMapTreeViewProps) {
  const activeJourney = journeyOverlay?.status === 'ready' ? journeyOverlay : null;
  const [query, setQuery] = useState('');
  const [pageOffset, setPageOffset] = useState(0);
  const [expandedRows, setExpandedRows] = useState<Set<string>>(() => new Set());

  const graphIndex = useMemo(() => buildProjectGraphIndex(graph), [graph]);

  const headerStatusByPage = useMemo(() => {
    const map = new Map<string, boolean>();
    const header = sharedComponents.find((c) => c.componentRole === 'header_nav');
    for (const inst of header?.instances ?? []) {
      map.set(inst.pageId, inst.matchesCanonical);
    }
    return map;
  }, [sharedComponents]);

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

  const filteredPages = useMemo(() => {
    const trimmed = query.trim().toLowerCase();
    if (!trimmed) return graph.pages;
    return graph.pages.filter(
      (p) =>
        p.title.toLowerCase().includes(trimmed) ||
        p.routePath.toLowerCase().includes(trimmed) ||
        (p.canonicalFilename ?? '').toLowerCase().includes(trimmed)
    );
  }, [graph.pages, query]);

  const totalListPages = Math.max(1, Math.ceil(filteredPages.length / PAGE_SIZE));
  const safeOffset = Math.min(pageOffset, totalListPages - 1);
  const visiblePages = filteredPages.slice(
    safeOffset * PAGE_SIZE,
    (safeOffset + 1) * PAGE_SIZE
  );

  const toggleRowLinks = (pageId: string) => {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(pageId)) next.delete(pageId);
      else next.add(pageId);
      return next;
    });
  };

  return (
    <div className={`${styles.scrollRegion} h-full w-full overflow-auto bg-[#F8F7FC] p-3 sm:p-4`}>
      <div className="mx-auto max-w-5xl overflow-hidden rounded-xl border border-[#E5DFEF] bg-white shadow-xs">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E5DFEF] px-4 py-2.5">
          <div>
            <h2 className="text-xs font-semibold text-[#1F1B2E]">
              Accessible Site Matrix &amp; Transitions
            </h2>
            <p className="text-[11px] text-[#5E5A78]">
              Browse pages, aggregated links, dead ends, external targets, and 4-state coverage.
            </p>
          </div>

          <div className="flex items-center gap-2">
            {graph.pages.length > 5 && (
              <div className="relative">
                <Search
                  className="pointer-events-none absolute left-2 top-1/2 h-3 w-3 -translate-y-1/2 text-[#7C7694]"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  aria-label="Filter pages by title or route"
                  placeholder="Filter route…"
                  value={query}
                  onChange={(e) => {
                    setQuery(e.target.value);
                    setPageOffset(0);
                  }}
                  className="h-7 w-40 rounded-lg border border-[#E5DFEF] bg-[#FAF9FC] pl-6 pr-2 text-[11px] text-[#1F1B2E]"
                />
              </div>
            )}
            <span className="font-mono text-[11px] text-[#7C7694]">
              {filteredPages.length} {filteredPages.length === 1 ? 'page' : 'pages'}
            </span>
          </div>
        </div>

        <div
          className="overflow-x-auto focus-visible:outline focus-visible:outline-[#7052B8]"
          role="region"
          aria-label="Scrollable page matrix"
          tabIndex={0}
        >
          <table className="w-full border-collapse text-left text-xs">
            <caption className="sr-only">
              {filteredPages.length} {filteredPages.length === 1 ? 'page' : 'pages'} · Aggregated navigation links and audit coverage
            </caption>
            <thead>
              <tr className="border-b border-[#E5DFEF] bg-[#FAF9FC] text-[11px] font-medium text-[#5E5A78]">
                <th scope="col" className="px-4 py-2.5">Page</th>
                <th scope="col" className="px-4 py-2.5">Coverage (36 metrics)</th>
                <th scope="col" className="px-4 py-2.5">Transitions &amp; Links</th>
                <th scope="col" className="px-4 py-2.5">Shared Header</th>
                <th scope="col" className="px-4 py-2.5 text-right">Select</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1EDF8]">
              {visiblePages.map((page) => {
                const isSelected = page.pageId === selectedPageId;
                const matchCount = findingCountByPage.get(page.pageId) ?? 0;
                const headerCanonical = headerStatusByPage.get(page.pageId);
                const summary = graphIndex.outgoingByPage.get(page.pageId);
                const isExpanded = expandedRows.has(page.pageId);

                const flatItems: {
                  key: string;
                  dotStatus: 'passed' | 'failed' | 'not_evaluated';
                  label: string;
                  target: string;
                }[] = [];

                for (const edge of summary?.internalTargets ?? []) {
                  const targetTitle =
                    graphIndex.pageById.get(edge.toNodeId)?.title ?? edge.toNodeId;
                  flatItems.push({
                    key: edge.key,
                    dotStatus: edge.allVerified ? 'passed' : 'not_evaluated',
                    label: edge.count > 1 ? `${edge.primaryLabel} (×${edge.count})` : edge.primaryLabel,
                    target: `→ ${targetTitle}`,
                  });
                }
                for (const m of summary?.missingTargets ?? []) {
                  flatItems.push({
                    key: m.edgeId,
                    dotStatus: 'failed',
                    label: m.actionLabel,
                    target: `→ Missing (${m.hrefOrAction})`,
                  });
                }
                for (const s of summary?.selfLinks ?? []) {
                  flatItems.push({
                    key: s.edgeId,
                    dotStatus: 'not_evaluated',
                    label: s.actionLabel,
                    target: '↺ Self link',
                  });
                }
                for (const ext of summary?.externalTargets ?? []) {
                  flatItems.push({
                    key: ext.edgeId,
                    dotStatus: 'not_evaluated',
                    label: ext.actionLabel,
                    target: `↗ ${ext.hrefOrAction}`,
                  });
                }

                const shownItems = isExpanded
                  ? flatItems
                  : flatItems.slice(0, INITIAL_VISIBLE_LINKS);
                const hiddenCount = flatItems.length - shownItems.length;

                return (
                  <tr
                    key={page.pageId}
                    className={isSelected ? 'bg-[#F4F0FC]/70' : 'hover:bg-[#FAF9FC]'}
                  >
                    <td className="px-4 py-3 align-top">
                      <div className="flex items-start gap-2.5">
                        {page.thumbnailRef && (
                          <img
                            src={page.thumbnailRef}
                            alt=""
                            className="h-10 w-16 shrink-0 rounded border border-[#E5DFEF] object-cover object-top"
                          />
                        )}
                        <div className="min-w-0">
                          <div className="font-semibold text-[#1F1B2E]">{page.title}</div>
                          <div className="font-mono text-[11px] text-[#7C7694]">
                            {page.canonicalFilename ?? page.routePath} · {matchCount} findings
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="min-w-[210px] px-4 py-3 align-top">
                      <CoverageBar coverage={page.coverage} />
                    </td>

                    <td className="min-w-[200px] px-4 py-3 align-top">
                      {activeJourney &&
                        (activeJourney.stepsByPageId.get(page.pageId)?.length ?? 0) > 0 && (
                          <div className="mb-2 flex flex-wrap gap-1">
                            {activeJourney.stepsByPageId.get(page.pageId)!.map((step) => {
                              const targetTitle = step.destinationPageId
                                ? (graphIndex.pageById.get(step.destinationPageId)?.title ??
                                  step.destinationPageId)
                                : 'Unresolved';
                              const badgeNum = step.intentionalActionNumber ?? step.stepNumber;
                              return (
                                <button
                                  key={`tree-jstep-${step.stepNumber}`}
                                  type="button"
                                  onClick={() =>
                                    onSelectJourneyStep?.(step.stepNumber, step.sourcePageId)
                                  }
                                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                                    step.status === 'failed'
                                      ? 'border-[#F0B4A4] bg-[#FEF3F2] text-[#B42318]'
                                      : step.status === 'not_evaluated'
                                        ? 'border-[#D4CAE8] bg-[#F5F3F9] text-[#5E5A78]'
                                        : step.transitionKind === 'same_page_state'
                                          ? 'border-[#99F6E4] bg-[#F0FDFA] text-[#0F766E]'
                                          : 'border-[#B7E1CD] bg-[#ECFDF3] text-[#0E6B47]'
                                  }`}
                                >
                                  <span className="font-mono">#{badgeNum}</span>
                                  <span>
                                    {step.transitionKind === 'same_page_state'
                                      ? `Same-page state · ${step.actionLabel}`
                                      : `Route → ${targetTitle}`}
                                  </span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      {shownItems.length === 0 ? (
                        <span className="text-[11px] text-[#7C7694]">No outgoing links</span>
                      ) : (
                        <div className="space-y-1">
                          <ul className="space-y-1 text-[11.5px]">
                            {shownItems.map((item) => (
                              <li key={item.key} className="flex items-start gap-1.5">
                                <span className="mt-1.5">
                                  <StatusDot status={item.dotStatus} />
                                </span>
                                <span className="font-medium text-[#1F1B2E]">{item.label}</span>
                                <span className="text-[#7C7694] break-all">{item.target}</span>
                              </li>
                            ))}
                          </ul>
                          {flatItems.length > INITIAL_VISIBLE_LINKS && (
                            <button
                              type="button"
                              onClick={() => toggleRowLinks(page.pageId)}
                              className="text-[11px] font-medium text-[#7052B8] hover:underline"
                            >
                              {isExpanded
                                ? 'Show fewer links'
                                : `+${hiddenCount} more ${hiddenCount === 1 ? 'link' : 'links'}`}
                            </button>
                          )}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3 align-top text-[11.5px]">
                      {headerCanonical === true ? (
                        <span className="font-medium text-[#0E6B47]">Canonical</span>
                      ) : headerCanonical === false ? (
                        <span className="font-medium text-[#B54708]">Drifted</span>
                      ) : (
                        <span className="text-[#5E5A78]">Not evaluated</span>
                      )}
                    </td>

                    <td className="px-4 py-3 align-top text-right">
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => onSelectPage(page.pageId)}
                        className={`h-7 rounded-lg border px-2.5 text-[11px] font-medium ${
                          isSelected
                            ? 'border-[#7052B8] bg-[#7052B8] text-white'
                            : 'border-[#E5DFEF] bg-white text-[#1F1B2E] hover:bg-[#F5F3F9]'
                        }`}
                      >
                        {isSelected ? 'Selected' : 'Inspect'}
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        {totalListPages > 1 && (
          <div className="flex items-center justify-between border-t border-[#E5DFEF] bg-[#FAF9FC] px-4 py-2 text-[11px] text-[#5E5A78]">
            <span>
              Page {safeOffset + 1} of {totalListPages}
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safeOffset === 0}
                onClick={() => setPageOffset((p) => Math.max(0, p - 1))}
                className="inline-flex h-6 items-center gap-1 rounded border border-[#E5DFEF] bg-white px-2 disabled:opacity-40"
              >
                <ChevronLeft className="h-3 w-3" aria-hidden="true" />
                Prev
              </button>
              <button
                type="button"
                disabled={safeOffset >= totalListPages - 1}
                onClick={() => setPageOffset((p) => Math.min(totalListPages - 1, p + 1))}
                className="inline-flex h-6 items-center gap-1 rounded border border-[#E5DFEF] bg-white px-2 disabled:opacity-40"
              >
                Next
                <ChevronRight className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

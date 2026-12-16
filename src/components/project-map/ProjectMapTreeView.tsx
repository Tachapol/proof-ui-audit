'use client';

import type {
  CrossPageFinding,
  ProjectGraph,
  SharedComponentCluster,
} from '@/lib/project';
import {
  type FindingScopeFilter,
} from '@/lib/project-map/view-types';
import { CoverageBar, StatusDot } from './StatusBadges';
import styles from './project-map.module.css';

interface ProjectMapTreeViewProps {
  graph: ProjectGraph;
  findings: CrossPageFinding[];
  sharedComponents: SharedComponentCluster[];
  selectedPageId: string;
  onSelectPage: (pageId: string) => void;
  scopeFilter: FindingScopeFilter;
}

export function ProjectMapTreeView({
  graph,
  findings,
  sharedComponents,
  selectedPageId,
  onSelectPage,
  scopeFilter,
}: ProjectMapTreeViewProps) {
  return (
    <div className={`${styles.scrollRegion} h-full w-full overflow-auto bg-[#F8F7FC] p-4`}>
      <div className="mx-auto max-w-5xl overflow-hidden rounded-xl border border-[#E5DFEF] bg-white shadow-xs">
        <div className="border-b border-[#E5DFEF] px-4 py-2.5 flex items-center justify-between gap-2">
          <div>
            <h2 className="text-xs font-semibold text-[#1F1B2E]">
              Accessible Site Matrix &amp; Transitions
            </h2>
            <p className="text-[11px] text-[#5E5A78]">
              Browse pages, outgoing links, and audit coverage.
            </p>
          </div>
          <span className="font-mono text-[11px] text-[#7C7694]">{graph.pages.length} {graph.pages.length === 1 ? 'page' : 'pages'}</span>
        </div>

        <div className="overflow-x-auto focus-visible:outline focus-visible:outline-[#7052B8]" role="region" aria-label="Scrollable page matrix" tabIndex={0}>
          <table className="w-full border-collapse text-left text-xs">
            <caption className="sr-only">
              {graph.pages.length} pages · Static navigation and audit coverage
            </caption>
            <thead>
              <tr className="border-b border-[#E5DFEF] bg-[#FAF9FC] text-[11px] font-medium text-[#5E5A78]">
                <th scope="col" className="px-4 py-2.5">Page</th>
                <th scope="col" className="px-4 py-2.5">Coverage (36 metrics)</th>
                <th scope="col" className="px-4 py-2.5">Transitions</th>
                <th scope="col" className="px-4 py-2.5">Shared Header</th>
                <th scope="col" className="px-4 py-2.5 text-right">Select</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#F1EDF8]">
              {graph.pages.map((page) => {
                const isSelected = page.pageId === selectedPageId;
                const pageEdges = graph.edges.filter((e) => e.fromNodeId === page.pageId);
                const matchCount = findings.filter(
                  (f) =>
                    f.affectedPageIds.includes(page.pageId) &&
                    (scopeFilter === 'all' || f.findingScope === scopeFilter)
                ).length;
                const headerInst = sharedComponents
                  .find((c) => c.componentRole === 'header_nav')
                  ?.instances.find((i) => i.pageId === page.pageId);
                return (
                  <tr
                    key={page.pageId}
                    className={
                      isSelected ? 'bg-[#F4F0FC]/70' : 'hover:bg-[#FAF9FC]'
                    }
                  >
                    <td className="px-4 py-3 align-top">
                      <div className="flex items-start gap-2.5">
                        {page.thumbnailRef && <img src={page.thumbnailRef} alt="" className="h-10 w-16 shrink-0 rounded border border-[#E5DFEF] object-cover object-top" />}
                        <div>
                          <div className="font-semibold text-[#1F1B2E]">
                            {page.title}
                          </div>
                          <div className="font-mono text-[11px] text-[#7C7694]">
                            {page.canonicalFilename} · {matchCount} findings
                          </div>
                        </div>
                      </div>
                    </td>

                    <td className="min-w-[210px] px-4 py-3 align-top">
                      <CoverageBar coverage={page.coverage} />
                    </td>

                    <td className="min-w-[190px] px-4 py-3 align-top">
                      <ul className="space-y-1 text-[11.5px]">
                        {pageEdges.map((edge) => {
                          const dead = edge.verificationStatus === 'confirmed_dead_end';
                          return (
                            <li key={edge.edgeId} className="flex items-center gap-1.5">
                              <StatusDot status={dead ? 'failed' : edge.verificationStatus === 'verified_reachable' ? 'passed' : 'not_evaluated'} />
                              <span className="font-medium text-[#1F1B2E]">
                                {edge.actionLabel}
                              </span>
                              <span className="text-[#7C7694]">
                                → {dead ? 'Dead end' : graph.pages.find(({ pageId }) => pageId === edge.toNodeId)?.title ?? edge.toNodeId} · {edge.verificationStatus.replaceAll('_', ' ')}
                              </span>
                            </li>
                          );
                        })}
                      </ul>
                    </td>

                    <td className="px-4 py-3 align-top text-[11.5px]">
                      {headerInst?.matchesCanonical ? (
                        <span className="text-[#0E6B47] font-medium">Canonical</span>
                      ) : (
                        <span className="text-[#5E5A78]">{headerInst ? 'Drifted' : 'Not evaluated'}</span>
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
      </div>
    </div>
  );
}

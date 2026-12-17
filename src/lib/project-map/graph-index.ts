import type {
  ProjectGraph,
  ProjectPageNode,
  ProjectTransitionEdge,
} from '@/lib/project';

export interface AggregatedInternalEdge {
  key: string;
  fromNodeId: string;
  toNodeId: string;
  count: number;
  primaryLabel: string;
  labels: string[];
  hasDeadEnd: boolean;
  allVerified: boolean;
  edges: ProjectTransitionEdge[];
}

export interface PageLinkSummary {
  pageId: string;
  internalTargets: AggregatedInternalEdge[];
  missingTargets: ProjectTransitionEdge[];
  externalTargets: ProjectTransitionEdge[];
  selfLinks: ProjectTransitionEdge[];
  totalOutgoingCount: number;
}

export interface ProjectGraphIndex {
  pageById: Map<string, ProjectPageNode>;
  internalEdges: AggregatedInternalEdge[];
  outgoingByPage: Map<string, PageLinkSummary>;
}

/**
 * Single O(P + E) pass over ProjectGraph to eliminate O(P * E) quadratic table scans
 * and preserve duplicate anchors, self-links, external links, and missing targets (M2).
 */
export function buildProjectGraphIndex(graph: ProjectGraph): ProjectGraphIndex {
  const pageById = new Map<string, ProjectPageNode>();
  const outgoingByPage = new Map<string, PageLinkSummary>();

  for (const page of graph.pages) {
    pageById.set(page.pageId, page);
    outgoingByPage.set(page.pageId, {
      pageId: page.pageId,
      internalTargets: [],
      missingTargets: [],
      externalTargets: [],
      selfLinks: [],
      totalOutgoingCount: 0,
    });
  }

  const pairGroups = new Map<string, AggregatedInternalEdge>();

  for (const edge of graph.edges) {
    const sourceSummary = outgoingByPage.get(edge.fromNodeId);
    if (!sourceSummary) continue;
    sourceSummary.totalOutgoingCount += 1;

    if (edge.targetKind === 'missing_target' || edge.verificationStatus === 'confirmed_dead_end') {
      sourceSummary.missingTargets.push(edge);
      continue;
    }

    if (edge.targetKind === 'external_url') {
      sourceSummary.externalTargets.push(edge);
      continue;
    }

    if (edge.fromNodeId === edge.toNodeId) {
      sourceSummary.selfLinks.push(edge);
      continue;
    }

    if (!pageById.has(edge.toNodeId)) {
      sourceSummary.missingTargets.push(edge);
      continue;
    }

    const pairKey = `${edge.fromNodeId}->${edge.toNodeId}`;
    let group = pairGroups.get(pairKey);
    if (!group) {
      group = {
        key: pairKey,
        fromNodeId: edge.fromNodeId,
        toNodeId: edge.toNodeId,
        count: 0,
        primaryLabel: edge.actionLabel,
        labels: [],
        hasDeadEnd: false,
        allVerified: true,
        edges: [],
      };
      pairGroups.set(pairKey, group);
      sourceSummary.internalTargets.push(group);
    }

    group.count += 1;
    group.edges.push(edge);
    if (!group.labels.includes(edge.actionLabel)) {
      group.labels.push(edge.actionLabel);
    }
    if (edge.verificationStatus !== 'verified_reachable') {
      group.allVerified = false;
    }
  }

  return {
    pageById,
    internalEdges: Array.from(pairGroups.values()),
    outgoingByPage,
  };
}

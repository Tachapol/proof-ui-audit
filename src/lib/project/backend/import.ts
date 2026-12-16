import { createHash, randomUUID } from 'node:crypto';
import { load } from 'cheerio';
import type { z } from 'zod';
import { CHECKLIST_METRICS } from '@/lib/checklist/types';
import { createDeterministicId, PROJECT_SCHEMA_VERSION, type Provenance } from '../ids';
import { ProjectWorkspaceDocumentSchema, type ProjectTransitionEdge } from '../schema';
import { ProjectApiError, type ImportRequestSchema } from './contracts';

const BUNDLE_ORIGIN = 'https://project-bundle.invalid';
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');

function resolveHttpUrl(href: string, base: string): URL | undefined {
  try {
    const url = new URL(href, base);
    if (url.protocol === 'http:' || url.protocol === 'https:') return url;
  } catch {
    // Invalid hrefs cannot describe an HTTP navigation edge.
  }
}

export function buildImportedProject(input: z.infer<typeof ImportRequestSchema>) {
  const projectId = 'prj_' + randomUUID();
  const revisionId = 'rev_' + randomUUID();
  const timestamp = new Date().toISOString();
  const ownership = { projectId, revisionId, ownerScope: 'workspace' as const };
  const manifest = input.pages.map(({ routePath, filename, html }) => ({
    pageId: createDeterministicId('page', JSON.stringify([projectId, routePath])),
    filename,
    routePath,
    contentHash: sha256(html),
    byteLength: Buffer.byteLength(html),
  }));
  const byRoute = new Map(manifest.map((entry) => [entry.routePath, entry.pageId]));
  const htmlByPage: Record<string, string> = {};
  const edges: ProjectTransitionEdge[] = [];
  const provenance: Provenance = {
    sourceKind: 'observed',
    method: 'static_html_parse',
    confidence: 1,
    producerVersion: PROJECT_SCHEMA_VERSION,
    recordedAt: timestamp,
  };

  const pages = manifest.map(({ pageId, routePath, contentHash, filename }, index) => {
    const { html } = input.pages[index];
    htmlByPage[pageId] = html;
    const $ = load(html);
    const pageUrl = new URL(routePath, BUNDLE_ORIGIN).href;
    const baseHref = $('base[href]').first().attr('href');
    const base = baseHref ? resolveHttpUrl(baseHref, pageUrl)?.href ?? pageUrl : pageUrl;
    const anchors = $('a[href]');
    if (anchors.length > 1000) {
      throw new ProjectApiError('invalid_request', 'Each page may contain up to 1,000 anchor links.');
    }
    anchors.each((position, anchor) => {
      const href = $(anchor).attr('href')?.trim();
      if (!href) return;
      const target = resolveHttpUrl(href, base);
      if (!target) return;
      const isInternal = target.origin === BUNDLE_ORIGIN;
      const targetPageId = isInternal ? byRoute.get(target.pathname) : undefined;
      edges.push({
        edgeId: createDeterministicId('edge', JSON.stringify([pageId, position, href])),
        fromNodeId: pageId,
        toNodeId: targetPageId ?? (isInternal ? target.pathname : target.href),
        targetKind: targetPageId ? 'internal_page' : isInternal ? 'missing_target' : 'external_url',
        actionLabel: $(anchor).text().trim().slice(0, 255) || href.slice(0, 255),
        sourceSelector: `:nth-match(a[href], ${position + 1})`,
        hrefOrAction: href,
        discoveryStatus: 'statically_discovered',
        verificationStatus: isInternal ? 'unverified' : 'external_unchecked',
        prerequisites: [],
        provenance,
      });
    });

    return {
      pageId, routePath, contentHash,
      canonicalFilename: filename,
      title: $('title').first().text().trim().slice(0, 255) || filename,
      sourceMode: 'static_bundle',
      coverage: {
        applicable: 0, passed: 0, failed: 0, needsReview: 0,
        notEvaluated: CHECKLIST_METRICS.length, notApplicable: 0,
      },
    };
  });

  const project = ProjectWorkspaceDocumentSchema.parse({
    schemaVersion: PROJECT_SCHEMA_VERSION,
    projectId,
    projectName: input.projectName,
    revision: {
      schemaVersion: PROJECT_SCHEMA_VERSION, projectId, revisionId,
      kind: 'baseline', sourceMode: 'static_bundle', status: 'locked',
      label: 'Imported baseline', createdAt: timestamp, createdBy: 'project_import', lockedAt: timestamp,
      contentManifest: manifest,
      bundleSha256: sha256(JSON.stringify(manifest.map(({ routePath, contentHash }) => [routePath, contentHash]).sort())),
    },
    graph: {
      schemaVersion: PROJECT_SCHEMA_VERSION, ownership, graphVersion: 1,
      createdAt: timestamp, updatedAt: timestamp,
      entryPageId: byRoute.get(input.entryRoute ?? pages[0].routePath),
      pages, edges,
    },
  });

  return { project, htmlByPage, results: {} };
}

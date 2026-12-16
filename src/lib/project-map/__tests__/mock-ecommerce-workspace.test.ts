import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  PROJECT_SCHEMA_VERSION,
  ProjectWorkspaceDocumentSchema,
} from '@/lib/project';
import {
  MOCK_ECOMMERCE_WORKSPACE,
  getValidatedMockEcommerceWorkspace,
} from './fixtures/mock-ecommerce-workspace';

describe('MOCK_ECOMMERCE_WORKSPACE (Project Map Mock Data)', () => {
  it('validates cleanly against ProjectWorkspaceDocumentSchema v2.0.0', () => {
    const parsed = ProjectWorkspaceDocumentSchema.parse(MOCK_ECOMMERCE_WORKSPACE);
    expect(parsed.schemaVersion).toBe(PROJECT_SCHEMA_VERSION);
    expect(parsed.projectId).toBe('prj_loom_clay_v1');
    expect(parsed.graph.pages).toHaveLength(5);
    expect(getValidatedMockEcommerceWorkspace().projectId).toBe('prj_loom_clay_v1');
  });

  it('references valid existing preview thumbnails in the test fixtures', () => {
    for (const page of MOCK_ECOMMERCE_WORKSPACE.graph.pages) {
      expect(page.thumbnailRef).toBeTruthy();
      const rel = page.thumbnailRef!.replace(/^\//, '');
      const absPath = path.join(process.cwd(), 'src/lib/project-map/__tests__/fixtures', rel);
      expect(fs.existsSync(absPath)).toBe(true);
    }
  });

  it('resolves every finding evidenceId and preserves 4-state journey comparisons', () => {
    const evidenceIds = new Set(MOCK_ECOMMERCE_WORKSPACE.evidence.map((e) => e.evidenceId));
    for (const finding of MOCK_ECOMMERCE_WORKSPACE.findings) {
      expect(finding.evidenceIds.length).toBeGreaterThan(0);
      for (const id of finding.evidenceIds) {
        expect(evidenceIds.has(id)).toBe(true);
      }
    }

    const runnable = MOCK_ECOMMERCE_WORKSPACE.journeyEvaluations.find(
      (e) => e.executionEnvironment === 'runnable_http'
    );
    const snippet = MOCK_ECOMMERCE_WORKSPACE.journeyEvaluations.find(
      (e) => e.executionEnvironment === 'static_snippet'
    );

    expect(runnable?.overallStatus).toBe('passed');
    expect(runnable?.taskCompleted).toBe(true);
    expect(runnable?.intentionalActionCounts.clicks).toBe(3);

    expect(snippet?.overallStatus).toBe('not_evaluated');
    expect(snippet?.taskCompleted).toBeNull();
    expect(snippet?.notEvaluatedReason).toContain('Static HTML snippet sandbox');
  });
});

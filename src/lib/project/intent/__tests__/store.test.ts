import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { enqueueAudit, ProjectAuditWorker } from '../../backend/jobs';
import { buildImportedProject } from '../../backend/import';
import { ProjectStore } from '../../backend/store';
import { contractVersion, extractorVersion, stateDefinition, stateId, viewports, type CaptureSet } from '../contract';
import { fixtureRoute, manifest, sha256 } from '../fixtures';
import { IntentCaptureStore, observationIdentity, pngDimensions } from '../store';

describe('immutable intent evidence', () => {
  let root: string;
  let bytes: Buffer;
  let projects: ProjectStore;
  let store: IntentCaptureStore;
  let set: CaptureSet;
  let trusted: typeof manifest;
  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'proofui-intent-test-'));
    projects = new ProjectStore(path.join(root, 'projects'));
    const snapshot = buildImportedProject({ projectName: 'Synthetic store control', pages: [
      { filename: 'cart.html', routePath: '/cart.html', html: '<main><button id="cta">Continue</button></main>' },
    ] });
    await projects.create(snapshot);
    const { projectId, revision } = snapshot.project;
    const { pageId, byteLength, contentHash: sourceContentSha256 } = revision.contentManifest[0];
    trusted = { ...manifest, bundleSha256: sha256('synthetic bundle'), pages: [{
      id: 'cart', filename: 'cart.html', title: 'Synthetic cart', bytes: byteLength, sha256: sourceContentSha256,
    }] };
    store = new IntentCaptureStore(projects, path.join(root, 'intent'), trusted);
    const browser = await chromium.launch({ timeout: 10000 });
    try {
      const page = await browser.newPage({ viewport: viewports[1] });
      await page.setContent('<main>Screenshot storage control</main>');
      bytes = await page.screenshot();
    } finally { await browser.close(); }
    const scope = { projectId, revisionId: revision.revisionId };
    const captureSetId = 'set_' + randomUUID();
    const captureId = 'cap_' + randomUUID();
    const slot = { pageId, route: '/cart.html', filename: 'cart.html', sourceContentSha256, viewport: viewports[1] };
    set = {
      ...scope, contractVersion, captureSetId, bundleSha256: trusted.bundleSha256,
      stateId, renderMode: 'frozen_original_http', screenshotLimitBytes: 5_000_000,
      slots: [slot],
      observations: [{
        ...scope, contractVersion, captureSetId, captureId, observationId: observationIdentity(captureId, pageId + ':#cta'),
        pageId, route: slot.route, url: 'http://127.0.0.1:9999' + fixtureRoute + slot.filename + '?reset=1&seed=default',
        stateId, stateDefinition, stateFingerprint: sha256(JSON.stringify(stateDefinition)),
        renderMode: 'frozen_original_http', sourceContentSha256, bundleSha256: trusted.bundleSha256,
        viewport: slot.viewport, renderEnvironment: { browser: 'chromium', version: 'test', reducedMotion: 'reduce', colorScheme: 'light' },
        capturedAt: new Date().toISOString(),
        provenance: { sourceKind: 'observed', method: 'deterministic_dom', producerVersion: extractorVersion },
        ctaRole: 'primary_cta',
        element: { key: pageId + ':#cta', selector: '#cta', accessibleName: 'Continue', bounds: { x: 0, y: 0, width: 30, height: 40 } },
        classification: { cohort: 'test', method: 'semantic_context', version: 1, browserRole: 'button', workflowAction: 'submit', basis: 'Test receipt' },
        color: { property: 'background-color', computed: 'rgb(49, 92, 143)', normalized: '#315C8F' },
        artifact: { id: 'art_' + randomUUID(), captureId, mimeType: 'image/png', sha256: sha256(bytes),
          byteLength: bytes.length, width: 320, height: 640 },
        evaluationStatus: 'verified', reason: null, durationMs: 10,
      }],
      timings: { fixtureVerificationMs: 1, chromiumLaunchMs: 100, chromiumLaunches: 1, sessionMs: 200, attemptedSlots: 1, blockedRequests: 0 },
    };
  }, 15000);
  afterAll(async () => { if (root) await rm(root, { force: true, recursive: true }); });
  const payloads = () => new Map([[set.observations[0].artifact!.id, bytes]]);

  it('rejects wrong revision, state, viewport, capture ID, absent screenshot and hash mismatch', async () => {
    const wrongRevision = structuredClone(set);
    wrongRevision.revisionId = 'rev_wrong';
    wrongRevision.observations[0].revisionId = 'rev_wrong';
    await expect(store.publish(wrongRevision, payloads())).rejects.toThrow(/identity|revision/i);
    for (const mutation of [
      (bad: CaptureSet) => { bad.observations[0].stateFingerprint = '0'.repeat(64); },
      (bad: CaptureSet) => { bad.observations[0].viewport = viewports[0]; },
      (bad: CaptureSet) => { bad.observations[0].artifact!.captureId = 'cap_' + randomUUID(); },
      (bad: CaptureSet) => { bad.observations[0].artifact = null; },
      (bad: CaptureSet) => { bad.observations[0].artifact!.sha256 = '0'.repeat(64); },
    ]) {
      const bad = structuredClone(set);
      mutation(bad);
      await expect(store.publish(bad, payloads())).rejects.toThrow();
    }
    await expect(store.publish(set, new Map())).rejects.toThrow(/artifact/i);
  });

  it('publishes once, reloads checksummed bytes, and survives an ordinary 36-metric re-audit', async () => {
    expect(pngDimensions(bytes)).toEqual({ width: 320, height: 640 });
    const before = await projects.read(set.projectId);
    const receipt = await store.publish(set, payloads());
    expect(await projects.read(set.projectId)).toEqual(before);
    await expect(store.publish(set, payloads())).rejects.toThrow();
    const revision = set.revisionId;
    await enqueueAudit(projects, set.projectId, { revisionId: revision, idempotencyKey: 'audit-intent-isolation' });
    const worker = new ProjectAuditWorker(projects, async () => ({
      findings: { 'document-metadata': {
        id: 'document-metadata', status: 'pass', measuredSummary: 'Title and language present.',
        affectedCount: 0, samples: [], recommendation: 'Keep title and language.',
      } }, errors: [], issues: [], metricResults: [], focusPending: false,
      executions: viewports.map(({ width, height }) => ({
        viewport: { width, height }, loaded: true,
        completed: ['target-size'], noCandidates: ['target-size'], errors: {},
      })),
    }));
    await worker.runOnce();
    const audited = await projects.read(set.projectId);
    expect(audited.project.jobs[0].status).toBe('completed');
    expect(audited.project.evidence).toHaveLength(36);
    const restarted = new IntentCaptureStore(new ProjectStore(projects.directory), store.directory, trusted);
    const read = await restarted.read(set, set.captureSetId);
    expect(read).toEqual(set);
    const file = path.join(path.dirname(receipt), set.observations[0].captureId, set.observations[0].artifact!.id + '.png');
    expect(await readFile(file)).toEqual(bytes);
    // Tamper only with the synthetic test artifact.
    const corrupt = Buffer.from(bytes);
    corrupt[32] ^= 1;
    await writeFile(file, corrupt);
    await expect(restarted.read(set, set.captureSetId)).rejects.toThrow(/artifact integrity/i);
  });
});

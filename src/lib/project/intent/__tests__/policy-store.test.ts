import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { buildImportedProject } from '../../backend/import';
import { ProjectStore } from '../../backend/store';
import { contractVersion, extractorVersion, stateDefinition, stateId, viewports, type CaptureSet } from '../contract';
import { fixtureRoute, manifest, sha256 } from '../fixtures';
import type { PolicyDecisionRequest } from '../policy-contract';
import { IntentPolicyStore } from '../policy-store';
import { IntentCaptureStore, observationIdentity } from '../store';

vi.mock(import('node:fs/promises'), async importOriginal => {
  const fs = await importOriginal();
  return { ...fs, rename: vi.fn(fs.rename) };
});

describe('M2 immutable policy store & staging cleanup (T04, T13, T14, T21)', () => {
  let root: string;
  let pngBytes: Buffer;
  let projects: ProjectStore;
  let captureStore: IntentCaptureStore;
  let policyStore: IntentPolicyStore;
  let projectId: string;
  let revisionId: string;
  let cartPageId: string;
  let checkoutPageId: string;
  let captureSetId: string;
  let obsIds: string[];
  let receiptPath: string;
  let receiptBefore: string;
  let htmlBefore: Record<string, string>;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'proofui-m2-policy-'));
    projects = new ProjectStore(path.join(root, 'projects'));
    const snapshot = buildImportedProject({
      projectName: 'Synthetic M2 policy project',
      pages: [
        { filename: 'cart.html', routePath: '/cart.html', html: '<main><a id="cart-proceed-checkout" href="/checkout.html">Proceed to Checkout</a></main>' },
        { filename: 'checkout.html', routePath: '/checkout.html', html: '<main><button id="checkout-submit-btn" type="submit">Confirm Test Reservation (No Payment)</button></main>' },
      ],
    });
    await projects.create(snapshot);
    projectId = snapshot.project.projectId;
    revisionId = snapshot.project.revision.revisionId;
    htmlBefore = structuredClone(snapshot.htmlByPage);
    const cartEntry = snapshot.project.revision.contentManifest.find((e) => e.filename === 'cart.html')!;
    const checkoutEntry = snapshot.project.revision.contentManifest.find((e) => e.filename === 'checkout.html')!;
    cartPageId = cartEntry.pageId;
    checkoutPageId = checkoutEntry.pageId;

    const trusted = {
      ...manifest,
      bundleSha256: sha256('m2-policy-bundle'),
      pages: [
        { id: 'cart', filename: 'cart.html', title: 'Cart', bytes: cartEntry.byteLength, sha256: cartEntry.contentHash },
        { id: 'checkout', filename: 'checkout.html', title: 'Checkout', bytes: checkoutEntry.byteLength, sha256: checkoutEntry.contentHash },
      ],
    };
    captureStore = new IntentCaptureStore(projects, path.join(root, 'intent'), trusted);
    policyStore = new IntentPolicyStore(projects, captureStore.directory);

    const browser = await chromium.launch({ timeout: 10000 });
    try {
      const page = await browser.newPage({ viewport: viewports[0] });
      await page.setContent('<main>Policy test PNG</main>');
      pngBytes = await page.screenshot();
    } finally {
      await browser.close();
    }

    captureSetId = 'set_' + randomUUID();
    const cartCapId = 'cap_' + randomUUID();
    const checkoutCapId = 'cap_' + randomUUID();
    const cartArtId = 'art_' + randomUUID();
    const checkoutArtId = 'art_' + randomUUID();
    const set: CaptureSet = {
      projectId,
      revisionId,
      contractVersion,
      captureSetId,
      bundleSha256: trusted.bundleSha256,
      stateId,
      renderMode: 'frozen_original_http',
      screenshotLimitBytes: 5_000_000,
      slots: [
        { pageId: cartPageId, route: '/cart.html', filename: 'cart.html', sourceContentSha256: cartEntry.contentHash, viewport: viewports[0] },
        { pageId: checkoutPageId, route: '/checkout.html', filename: 'checkout.html', sourceContentSha256: checkoutEntry.contentHash, viewport: viewports[0] },
      ],
      observations: [
        {
          projectId, revisionId, contractVersion, captureSetId, captureId: cartCapId,
          observationId: observationIdentity(cartCapId, `${cartPageId}:#cart-proceed-checkout`),
          pageId: cartPageId, route: '/cart.html',
          url: `http://127.0.0.1:4567${fixtureRoute}cart.html?reset=1&seed=default`,
          stateId, stateDefinition, stateFingerprint: sha256(JSON.stringify(stateDefinition)),
          renderMode: 'frozen_original_http', sourceContentSha256: cartEntry.contentHash, bundleSha256: trusted.bundleSha256,
          viewport: viewports[0], renderEnvironment: { browser: 'chromium', version: 'test', colorScheme: 'light', reducedMotion: 'reduce' },
          capturedAt: '2026-12-22T00:00:00.000Z',
          provenance: { sourceKind: 'observed', method: 'deterministic_dom', producerVersion: extractorVersion },
          ctaRole: 'primary_cta',
          element: { key: `${cartPageId}:#cart-proceed-checkout`, selector: '#cart-proceed-checkout', accessibleName: 'Proceed to Checkout', bounds: { x: 0, y: 0, width: 100, height: 40 } },
          classification: { cohort: 'checkout_progression', method: 'semantic_context', version: 1, browserRole: 'link', workflowAction: 'navigate', basis: 'Test Cart' },
          color: { property: 'background-color', computed: 'rgb(158, 63, 28)', normalized: '#9E3F1C' },
          artifact: { id: cartArtId, captureId: cartCapId, mimeType: 'image/png', sha256: sha256(pngBytes), byteLength: pngBytes.length, width: 1280, height: 800 },
          evaluationStatus: 'verified', reason: null, durationMs: 10,
        },
        {
          projectId, revisionId, contractVersion, captureSetId, captureId: checkoutCapId,
          observationId: observationIdentity(checkoutCapId, `${checkoutPageId}:#checkout-submit-btn`),
          pageId: checkoutPageId, route: '/checkout.html',
          url: `http://127.0.0.1:4567${fixtureRoute}checkout.html?reset=1&seed=default`,
          stateId, stateDefinition, stateFingerprint: sha256(JSON.stringify(stateDefinition)),
          renderMode: 'frozen_original_http', sourceContentSha256: checkoutEntry.contentHash, bundleSha256: trusted.bundleSha256,
          viewport: viewports[0], renderEnvironment: { browser: 'chromium', version: 'test', colorScheme: 'light', reducedMotion: 'reduce' },
          capturedAt: '2026-12-22T00:00:00.000Z',
          provenance: { sourceKind: 'observed', method: 'deterministic_dom', producerVersion: extractorVersion },
          ctaRole: 'primary_cta',
          element: { key: `${checkoutPageId}:#checkout-submit-btn`, selector: '#checkout-submit-btn', accessibleName: 'Confirm Test Reservation (No Payment)', bounds: { x: 0, y: 0, width: 140, height: 40 } },
          classification: { cohort: 'checkout_progression', method: 'semantic_context', version: 1, browserRole: 'button', workflowAction: 'submit', basis: 'Test Checkout' },
          color: { property: 'background-color', computed: 'rgb(49, 92, 143)', normalized: '#315C8F' },
          artifact: { id: checkoutArtId, captureId: checkoutCapId, mimeType: 'image/png', sha256: sha256(pngBytes), byteLength: pngBytes.length, width: 1280, height: 800 },
          evaluationStatus: 'verified', reason: null, durationMs: 10,
        },
      ],
      timings: { fixtureVerificationMs: 1, chromiumLaunchMs: 50, chromiumLaunches: 1, sessionMs: 100, attemptedSlots: 2, blockedRequests: 0 },
    };
    receiptPath = await captureStore.publish(set, new Map([
      [cartArtId, pngBytes],
      [checkoutArtId, pngBytes],
    ]));
    receiptBefore = await readFile(receiptPath, 'utf8');
    obsIds = set.observations.map((o) => o.observationId);
  }, 15000);

  afterAll(async () => {
    if (root) await rm(root, { recursive: true, force: true });
  });

  it('publishes immutable history, recovers interrupted publication, and leaves HTML and receipts untouched', async () => {
    const actor = { actorId: 'designer-a', authMode: 'owner_session' as const };
    const request: PolicyDecisionRequest = {
      action: 'standardize',
      expectedPriorVersion: 0,
      cohort: 'checkout_progression',
      property: 'background-color',
      targetColor: '#9E3F1C',
      applicableRevisionIds: [revisionId],
      scope: {
        pageIds: [cartPageId, checkoutPageId],
        elementKeys: [`${cartPageId}:#cart-proceed-checkout`, `${checkoutPageId}:#checkout-submit-btn`],
        browserRoles: ['link', 'button'],
        stateIds: [stateId],
        viewports: [viewports[0]],
      },
      evidenceRefs: [{ revisionId, captureSetId, observationIds: obsIds }],
      rationale: 'Standardize checkout progression to terracotta.',
    };

    const [first, competing] = await Promise.allSettled([
      policyStore.recordDecision(projectId, request, actor, captureStore),
      policyStore.recordDecision(projectId, { ...request, targetColor: '#315C8F' }, actor, captureStore),
    ]);
    expect(first.status).toBe('fulfilled');
    expect(competing).toMatchObject({ status: 'rejected', reason: { code: 'conflict' } });
    const v1 = await policyStore.readVersion(projectId, 1);
    const v1Path = path.join(policyStore.directory, projectId, 'policy', 'versions', 'v1.json');
    const v1Bytes = await readFile(v1Path);

    // Interrupt publication after the version file is staged, before index rename.
    const actual = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
    vi.mocked(rename).mockImplementationOnce(actual.rename)
      .mockRejectedValueOnce(new Error('Injected failure publishing policy index'));
    await expect(policyStore.recordDecision(projectId, { ...request, expectedPriorVersion: 1 }, actor, captureStore))
      .rejects.toThrow('Injected failure publishing policy index');

    const reopened = new IntentPolicyStore(new ProjectStore(projects.directory), captureStore.directory);
    expect(await reopened.listVersions(projectId)).toEqual([v1]);
    await expect(reopened.readVersion(projectId, 2)).rejects.toMatchObject({ code: 'not_found' });
    const v2 = await reopened.recordDecision(projectId, {
      ...request, expectedPriorVersion: 1, targetColor: '#315C8F',
    }, actor, captureStore);
    expect(v2).toMatchObject({ policyVersion: 2, rule: { targetColor: '#315C8F' }, constraintsOptimization: false });
    expect(await reopened.listVersions(projectId)).toEqual([v1, v2]);
    expect(await readFile(v1Path)).toEqual(v1Bytes);

    const afterProject = await projects.read(projectId);
    expect(afterProject.project.revision.revisionId).toBe(revisionId);
    expect(afterProject.htmlByPage).toEqual(htmlBefore);
    expect(await readFile(receiptPath, 'utf8')).toBe(receiptBefore);
  });

  it('T21: cleanupStaging deletes only unpublished staging entries and preserves published artifacts', async () => {
    const scopeDir = path.join(captureStore.directory, projectId, revisionId);
    const orphanTempFile = path.join(scopeDir, 'orphan.tmp');
    const unpublishedDir = path.join(scopeDir, 'set_' + randomUUID());
    await writeFile(orphanTempFile, 'temp');
    await mkdir(unpublishedDir, { recursive: true });
    await writeFile(path.join(unpublishedDir, 'partial.png'), 'not published');

    const result = await captureStore.cleanupStaging({ projectId, revisionId });
    expect(result.removed).toContain('orphan.tmp');
    expect(result.removed).toContain(path.basename(unpublishedDir));

    // Published receipt and PNGs remain intact.
    const inspected = await captureStore.inspect({ projectId, revisionId }, captureSetId);
    expect(inspected.integrityFailures).toHaveLength(0);
    expect(inspected.observations).toHaveLength(2);
    expect(inspected.observations.every((o) => o.evaluationStatus === 'verified')).toBe(true);
  });
});

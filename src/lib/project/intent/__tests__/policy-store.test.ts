import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildImportedProject } from '../../backend/import';
import { ProjectStore } from '../../backend/store';
import { contractVersion, extractorVersion, stateDefinition, stateId, viewports, type CaptureSet } from '../contract';
import { fixtureRoute, manifest, sha256 } from '../fixtures';
import { IntentPolicyStore } from '../policy-store';
import { IntentCaptureStore, observationIdentity } from '../store';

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

  it('persists immutable v1/v2/v3 history, rejects stale/conflicting writes, and leaves HTML/receipts untouched', async () => {
    const actor = { actorId: 'designer-a', authMode: 'local_workspace' as const };
    const evidenceRefs = [{ revisionId, captureSetId, observationIds: obsIds }];

    // Concurrent v1 writes -> exactly one succeeds, one fails with conflict.
    const [r1, r2] = await Promise.allSettled([
      policyStore.recordDecision(projectId, {
        action: 'standardize',
        expectedPriorVersion: 0,
        cohort: 'checkout_progression',
        property: 'background-color',
        targetColor: '#9E3F1C',
        applicableRevisionIds: [revisionId],
        scope: { pageIds: [cartPageId, checkoutPageId], elementKeys: 'all', browserRoles: 'all', stateIds: [stateId], viewports: 'all' },
        evidenceRefs,
        rationale: 'Standardize checkout progression to terracotta.',
      }, actor, captureStore),
      policyStore.recordDecision(projectId, {
        action: 'keep_pending_review',
        expectedPriorVersion: 0,
        applicableRevisionIds: [revisionId],
        evidenceRefs,
        rationale: 'Concurrent pending review attempt.',
      }, actor, captureStore),
    ]);
    const fulfilled = [r1, r2].filter((r) => r.status === 'fulfilled');
    const rejected = [r1, r2].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const v1 = (await policyStore.readVersion(projectId, 1));
    expect(v1.policyVersion).toBe(1);
    expect(v1.constraintsOptimization).toBe(false);

    // Ensure v1 is an approved rule for subsequent exception tests.
    let current = v1;
    if (v1.status !== 'approved') {
      current = await policyStore.recordDecision(projectId, {
        action: 'standardize',
        expectedPriorVersion: 1,
        cohort: 'checkout_progression',
        property: 'background-color',
        targetColor: '#9E3F1C',
        applicableRevisionIds: [revisionId],
        scope: { pageIds: [cartPageId, checkoutPageId], elementKeys: 'all', browserRoles: 'all', stateIds: [stateId], viewports: 'all' },
        evidenceRefs,
        rationale: 'Approve standardized rule.',
      }, actor, captureStore);
    }

    const ruleId = current.rule!.ruleId;

    // Reject stale expectedPriorVersion.
    await expect(policyStore.recordDecision(projectId, {
      action: 'keep_pending_review',
      expectedPriorVersion: 0,
      applicableRevisionIds: [revisionId],
      evidenceRefs,
      rationale: 'Stale decision.',
    }, actor, captureStore)).rejects.toThrow(/expected prior policy version/i);

    // Reject exception matching targetColor.
    await expect(policyStore.recordDecision(projectId, {
      action: 'approve_scoped_exception',
      expectedPriorVersion: current.policyVersion,
      ruleId,
      allowedColor: '#9E3F1C',
      applicableRevisionIds: [revisionId],
      scope: { pageId: checkoutPageId, elementKey: 'all', browserRole: 'button', stateId, viewport: viewports[0] },
      evidenceRefs,
      rationale: 'Invalid same-color exception.',
    }, actor, captureStore)).rejects.toThrow(/must differ/i);

    // Reject exception widening outside rule scope (pageId: 'all' when rule pins specific pageIds).
    await expect(policyStore.recordDecision(projectId, {
      action: 'approve_scoped_exception',
      expectedPriorVersion: current.policyVersion,
      ruleId,
      allowedColor: '#315C8F',
      applicableRevisionIds: [revisionId],
      scope: { pageId: 'all', elementKey: 'all', browserRole: 'button', stateId, viewport: viewports[0] },
      evidenceRefs,
      rationale: 'Too broad exception scope.',
    }, actor, captureStore)).rejects.toThrow(/strictly within/i);

    // Approve valid scoped exception.
    const withExc = await policyStore.recordDecision(projectId, {
      action: 'approve_scoped_exception',
      expectedPriorVersion: current.policyVersion,
      ruleId,
      allowedColor: '#315C8F',
      applicableRevisionIds: [revisionId],
      scope: { pageId: checkoutPageId, elementKey: `${checkoutPageId}:#checkout-submit-btn`, browserRole: 'button', stateId, viewport: viewports[0] },
      evidenceRefs,
      rationale: 'Allow Checkout blue at desktop.',
    }, actor, captureStore);
    expect(withExc.exceptions).toHaveLength(1);

    // Reject conflicting overlapping exception (same scope, different color).
    await expect(policyStore.recordDecision(projectId, {
      action: 'approve_scoped_exception',
      expectedPriorVersion: withExc.policyVersion,
      ruleId,
      allowedColor: '#224466',
      applicableRevisionIds: [revisionId],
      scope: { pageId: checkoutPageId, elementKey: `${checkoutPageId}:#checkout-submit-btn`, browserRole: 'button', stateId, viewport: viewports[0] },
      evidenceRefs,
      rationale: 'Conflicting color exception.',
    }, actor, captureStore)).rejects.toThrow(/overlaps/i);

    // Simulate restart with fresh store instances; verify historical versions remain immutable.
    const restartedPolicy = new IntentPolicyStore(new ProjectStore(projects.directory), captureStore.directory);
    const list = await restartedPolicy.listVersions(projectId);
    expect(list.length).toBe(withExc.policyVersion);
    expect(await restartedPolicy.readVersion(projectId, 1)).toEqual(v1);
    expect(await restartedPolicy.readVersion(projectId, withExc.policyVersion)).toEqual(withExc);

    // T14: zero mutation of project HTML, revision ID, or receipt bytes.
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

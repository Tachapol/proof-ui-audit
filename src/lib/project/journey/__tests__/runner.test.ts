import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { buildImportedProject } from '../../backend/import';
import { ProjectStore } from '../../backend/store';
import {
  loadFrozenFixtures,
  manifest as frozenManifest,
  sha256,
  type FrozenPage,
} from '../../intent/fixtures';
import { CHECKOUT_JOURNEY_DEFINITION, type ApprovedJourneyDefinition } from '../definitions';
import { runScriptedJourney } from '../runner';
import { JourneyRunStore } from '../store';

const frozenDir = process.env.PROOFUI_FROZEN_FIXTURE_DIR;
const tempDirs: string[] = [];

async function makeTempDir(prefix: string) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function buildManifestFromPages(pages: FrozenPage[]) {
  const entries = pages.map((p) => ({
    id: p.id,
    filename: p.filename,
    title: p.title,
    bytes: p.bytes.length,
    sha256: sha256(p.bytes),
  }));
  return {
    bundleSha256: sha256(entries.map((e) => `${e.filename}:${e.sha256}`).join('\n')),
    pages: entries,
  };
}

async function setupProjectFromPages(pages: FrozenPage[]) {
  const root = await makeTempDir('proofui-journey-runner-');
  const projects = new ProjectStore(path.join(root, 'projects'));
  const trusted = buildManifestFromPages(pages);
  const snapshot = buildImportedProject({
    projectName: 'Journey Runner Test Store',
    pages: pages.map((p) => ({
      filename: p.filename,
      routePath: '/' + p.filename,
      html: p.bytes.toString('utf8'),
    })),
  });
  await projects.create(snapshot);
  const store = new JourneyRunStore(projects, path.join(root, 'journeys'), trusted);
  return {
    root,
    projects,
    store,
    trusted,
    scope: {
      projectId: snapshot.project.projectId,
      revisionId: snapshot.project.revision.revisionId,
    },
  };
}

function mutatePage(
  basePages: FrozenPage[],
  filename: string,
  transform: (html: string) => string,
): FrozenPage[] {
  return basePages.map((p) => {
    if (p.filename !== filename) return p;
    const html = transform(p.bytes.toString('utf8'));
    const bytes = Buffer.from(html, 'utf8');
    return { ...p, bytes, sha256: sha256(bytes) };
  });
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase 4 M1 Checkout Journey runner (real Playwright)', () => {
  it('completes the original 3-click frozen benchmark at 1280x800 and 320x640 with state preservation and screenshots', async () => {
    const pages = await loadFrozenFixtures(frozenDir);
    const root = await makeTempDir('proofui-journey-live-');
    const projects = new ProjectStore(path.join(root, 'projects'));
    const snapshot = buildImportedProject({
      projectName: 'Frozen ecommerce-bench v1.0.0',
      pages: pages.map((p) => ({
        filename: p.filename,
        routePath: '/' + p.filename,
        html: p.bytes.toString('utf8'),
      })),
    });
    await projects.create(snapshot);
    const store = new JourneyRunStore(projects, path.join(root, 'journeys'));
    const scope = {
      projectId: snapshot.project.projectId,
      revisionId: snapshot.project.revision.revisionId,
    };

    const { receipt, receiptPath } = await runScriptedJourney(
      { scope, captureScreenshots: true },
      projects,
      store,
    );

    expect(receiptPath).not.toBeNull();
    expect(receipt.bundleSha256).toBe(frozenManifest.bundleSha256);
    expect(receipt.isScriptedAutomationTiming).toBe(true);
    expect(receipt.claimsGlobalOptimalPath).toBe(false);
    expect(receipt.isWcagResult).toBe(false);
    expect(receipt.constraintsOptimization).toBe(false);
    expect(receipt.timings.chromiumLaunches).toBe(1);
    expect(receipt.timings.totalBlockedRequests).toBe(0);
    expect(receipt.timings.totalBlockedMutations).toBe(0);
    expect(receipt.viewportRuns).toHaveLength(2);

    for (const vpRun of receipt.viewportRuns) {
      expect(vpRun.overallStatus).toBe('passed');
      expect(vpRun.taskCompleted).toBe(true);
      expect(vpRun.initialStateVerified).toBe(true);
      expect(vpRun.intentionalClickCount).toBe(3);
      expect(vpRun.attemptedActions.clicks).toBe(3);
      expect(vpRun.completedActions.clicks).toBe(3);
      expect(vpRun.unsuccessfulAttempts).toHaveLength(0);
      expect(vpRun.clickBudget.withinBudget).toBe(true);
      expect(vpRun.clickBudget.maxIntentionalClicks).toBe(3);
      expect(vpRun.clickBudget.isConfigurableStudyTarget).toBe(true);
      expect(vpRun.clickBudget.isUniversalUsabilityRequirement).toBe(false);
      expect(vpRun.goalVerification.passed).toBe(true);
      expect(vpRun.goalVerification.productPresent).toBe(true);
      expect(vpRun.goalVerification.statePreserved).toBe(true);
      expect(vpRun.goalVerification.nonPaymentGuardVerified).toBe(true);
      expect(vpRun.totalDurationMs).toBeGreaterThan(0);
      expect(vpRun.stepTraces.map((s) => s.durationMs).every((d) => d > 0)).toBe(true);
      expect(vpRun.stepTraces.map((s) => s.statePreserved)).toEqual([true, true, true]);
      // Initial + 3 step screenshots = 4 PNGs per viewport
      expect(vpRun.artifacts).toHaveLength(4);
      for (const art of vpRun.artifacts) {
        expect(art.width).toBe(vpRun.viewport.width);
        expect(art.height).toBe(vpRun.viewport.height);
        expect(art.actualStateFingerprint).toMatch(/^[a-f0-9]{64}$/);
      }
      // Step 2 verifies real accessible name "View Cart" while keeping semantic label "Proceed to Cart"
      expect(vpRun.stepTraces[1].expectedAccessibleName).toBe('View Cart');
      expect(vpRun.stepTraces[1].observedAccessibleName).toBe('View Cart');
      expect(vpRun.stepTraces[1].actionLabel).toBe('Proceed to Cart');
    }

    const inspected = await store.inspect(scope, receipt.runId);
    expect(inspected.integrityFailures).toHaveLength(0);
  });

  it('flags journey exceeding configured click budget (maxIntentionalClicks=2 on 3-click journey)', async () => {
    const pages = await loadFrozenFixtures(frozenDir);
    const { projects, store, scope, trusted } = await setupProjectFromPages(pages);

    const { receipt } = await runScriptedJourney(
      {
        scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        maxIntentionalClicks: 2,
        captureScreenshots: false,
        trustedManifest: trusted,
        fixtureLoader: async () => pages,
      },
      projects,
      store,
    );

    const run = receipt.viewportRuns[0];
    expect(run.taskCompleted).toBe(true);
    expect(run.intentionalClickCount).toBe(3);
    expect(run.clickBudget.withinBudget).toBe(false);
    expect(run.clickBudget.exceededBy).toBe(1);
    expect(run.overallStatus).toBe('failed');
    const budgetMetric = run.interactionMetrics.find((m) => m.metricId === 'configurable-click-budget');
    expect(budgetMetric?.status).toBe('failed');
  });

  it('records dispatched extra step failure without bypassing when a synthetic 4-step definition is misconfigured', async () => {
    const basePages = await loadFrozenFixtures(frozenDir);
    const fourStepFixedPages = mutatePage(basePages, 'product-detail.html', (html) =>
      html
        .replace(
          '</body>',
          '<script>document.getElementById("pdp-pre-confirm")?.addEventListener("click",function(){window.__preConfirmed=true;});</script></body>',
        )
        .replace(
          '<button id="pdp-add-to-cart"',
          '<button id="pdp-pre-confirm" type="button" class="lc-btn lc-btn-secondary">Confirm Glaze</button>\n          <button id="pdp-add-to-cart"',
        ),
    );
    const env = await setupProjectFromPages(fourStepFixedPages);

    const fourStepDefinition: ApprovedJourneyDefinition = {
      ...CHECKOUT_JOURNEY_DEFINITION,
      steps: [
        {
          stepNumber: 1,
          stepId: 'step-pre-confirm',
          filename: 'product-detail.html',
          actionType: 'click',
          selector: '#pdp-pre-confirm',
          expectedRole: 'button',
          expectedAccessibleName: 'Confirm Glaze',
          actionLabel: 'Confirm Glaze',
          expectsNavigation: false,
          expectedDestinationFilename: 'product-detail.html',
          expectedTransition: 'Stays on PDP before Add to Cart.',
          postCheck: 'pdp_added_to_cart',
          decisionScope: CHECKOUT_JOURNEY_DEFINITION.steps[0].decisionScope,
        },
        ...CHECKOUT_JOURNEY_DEFINITION.steps.map((s) => ({ ...s, stepNumber: s.stepNumber + 1 })),
      ],
    };

    const { receipt } = await runScriptedJourney(
      {
        scope: env.scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        definition: fourStepDefinition,
        trustedManifest: env.trusted,
        fixtureLoader: async () => fourStepFixedPages,
      },
      env.projects,
      env.store,
    );
    expect(receipt.viewportRuns[0].intentionalClickCount).toBe(1);
    expect(receipt.viewportRuns[0].stepTraces).toHaveLength(1);
    expect(receipt.viewportRuns[0].stepTraces[0].actionDispatched).toBe(true);
    expect(receipt.viewportRuns[0].stepTraces[0].actionCompleted).toBe(false);
    expect(receipt.viewportRuns[0].unsuccessfulAttempts).toHaveLength(1);
  });

  it('detects missing action without bypassing via direct navigation', async () => {
    const basePages = await loadFrozenFixtures(frozenDir);
    const missingAddBtn = mutatePage(basePages, 'product-detail.html', (html) =>
      html.replace('id="pdp-add-to-cart"', 'id="pdp-add-to-cart-removed"'),
    );
    const env1 = await setupProjectFromPages(missingAddBtn);
    const res1 = await runScriptedJourney(
      {
        scope: env1.scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: env1.trusted,
        fixtureLoader: async () => missingAddBtn,
      },
      env1.projects,
      env1.store,
    );

    const run1 = res1.receipt.viewportRuns[0];
    expect(run1.overallStatus).toBe('failed');
    expect(run1.taskCompleted).toBe(false);
    expect(run1.intentionalClickCount).toBe(0);
    expect(run1.attemptedActions.clicks).toBe(1);
    expect(run1.completedActions.clicks).toBe(0);
    expect(run1.unsuccessfulAttempts).toHaveLength(1);
    expect(run1.unsuccessfulAttempts[0].code).toBe('action_missing');
    expect(run1.stepTraces[0].actualAfterPathname).toBe('/fixtures/ecommerce-bench/product-detail.html');

    // Also verify missing #pdp-proceed-cart after Add to Cart does not bypass to cart.html
    const missingProceed = mutatePage(basePages, 'product-detail.html', (html) =>
      html.replace('id="pdp-proceed-cart"', 'id="pdp-proceed-cart-removed"'),
    );
    const env2 = await setupProjectFromPages(missingProceed);
    const res2 = await runScriptedJourney(
      {
        scope: env2.scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: env2.trusted,
        fixtureLoader: async () => missingProceed,
      },
      env2.projects,
      env2.store,
    );
    const run2 = res2.receipt.viewportRuns[0];
    expect(run2.overallStatus).toBe('failed');
    expect(run2.taskCompleted).toBe(false);
    expect(run2.intentionalClickCount).toBe(1);
    expect(run2.stepTraces[0].actualAfterPathname).toBe('/fixtures/ecommerce-bench/product-detail.html');
    expect(run2.unsuccessfulAttempts).toHaveLength(1);
    expect(run2.unsuccessfulAttempts[0].code).toBe('state_transition_failed');
  });

  it('detects disabled action with 0 dispatched clicks and 1 unsuccessful attempt', async () => {
    const basePages = await loadFrozenFixtures(frozenDir);
    const mutated = mutatePage(basePages, 'product-detail.html', (html) =>
      html.replace('id="pdp-add-to-cart" type="button"', 'id="pdp-add-to-cart" type="button" disabled'),
    );
    const { projects, store, scope, trusted } = await setupProjectFromPages(mutated);

    const { receipt } = await runScriptedJourney(
      {
        scope,
        viewports: [{ width: 320, height: 640, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: trusted,
        fixtureLoader: async () => mutated,
      },
      projects,
      store,
    );

    const run = receipt.viewportRuns[0];
    expect(run.overallStatus).toBe('failed');
    expect(run.taskCompleted).toBe(false);
    expect(run.intentionalClickCount).toBe(0);
    expect(run.attemptedActions.clicks).toBe(1);
    expect(run.completedActions.clicks).toBe(0);
    expect(run.unsuccessfulAttempts[0].code).toBe('action_disabled');
  });

  it('detects unexpected internal destination and blocks external destination redirect', async () => {
    const basePages = await loadFrozenFixtures(frozenDir);
    const internalRedirect = mutatePage(basePages, 'product-detail.html', (html) =>
      html.replace('id="pdp-proceed-cart" href="cart.html"', 'id="pdp-proceed-cart" href="products.html"'),
    );
    const env1 = await setupProjectFromPages(internalRedirect);
    const res1 = await runScriptedJourney(
      {
        scope: env1.scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: env1.trusted,
        fixtureLoader: async () => internalRedirect,
      },
      env1.projects,
      env1.store,
    );
    expect(res1.receipt.viewportRuns[0].unsuccessfulAttempts[0].code).toBe('unexpected_destination');
    expect(res1.receipt.viewportRuns[0].stepTraces[1].actualAfterPathname).toBe('/fixtures/ecommerce-bench/products.html');

    const externalRedirect = mutatePage(basePages, 'product-detail.html', (html) =>
      html.replace('id="pdp-proceed-cart" href="cart.html"', 'id="pdp-proceed-cart" href="https://evil.example/checkout.html"'),
    );
    const env2 = await setupProjectFromPages(externalRedirect);
    const res2 = await runScriptedJourney(
      {
        scope: env2.scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: env2.trusted,
        fixtureLoader: async () => externalRedirect,
      },
      env2.projects,
      env2.store,
    );
    expect(res2.receipt.viewportRuns[0].unsuccessfulAttempts[0].code).toBe('unexpected_destination');
    expect(res2.receipt.viewportRuns[0].blockedRequests).toBeGreaterThanOrEqual(1);
    expect(res2.receipt.viewportRuns[0].taskCompleted).toBe(false);
  });

  it('detects lost cart state across navigation at mobile viewport', async () => {
    const basePages = await loadFrozenFixtures(frozenDir);
    const trulyWipedCart = mutatePage(basePages, 'cart.html', (html) =>
      html.replace(
        'applyQueryReset();',
        'window.localStorage.setItem(STORAGE_KEY, JSON.stringify({version:"1.0.0",items:[],promoCode:"",shippingMethod:"standard",lastOrderId:null})); applyQueryReset();',
      ),
    );
    const { projects, store, scope, trusted } = await setupProjectFromPages(trulyWipedCart);
    const { receipt } = await runScriptedJourney(
      {
        scope,
        viewports: [{ width: 320, height: 640, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: trusted,
        fixtureLoader: async () => trulyWipedCart,
      },
      projects,
      store,
    );
    const run = receipt.viewportRuns[0];
    expect(run.overallStatus).toBe('failed');
    expect(run.taskCompleted).toBe(false);
    expect(run.unsuccessfulAttempts[0].code).toBe('state_not_preserved');
  });

  it('detects failed Checkout goal condition after executing all 3 clicks', async () => {
    const basePages = await loadFrozenFixtures(frozenDir);
    const missingBanner = mutatePage(basePages, 'checkout.html', (html) =>
      html.replace(
        'id="checkout-test-mode-notice"',
        'id="checkout-test-mode-notice" style="display:none;"',
      ),
    );
    const { projects, store, scope, trusted } = await setupProjectFromPages(missingBanner);
    const { receipt } = await runScriptedJourney(
      {
        scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: trusted,
        fixtureLoader: async () => missingBanner,
      },
      projects,
      store,
    );
    const run = receipt.viewportRuns[0];
    expect(run.overallStatus).toBe('failed');
    expect(run.taskCompleted).toBe(false);
    expect(run.intentionalClickCount).toBe(3);
    expect(run.goalVerification.evaluated).toBe(true);
    expect(run.goalVerification.passed).toBe(false);
    expect(run.goalVerification.missingSelectors).toContain('#checkout-test-mode-notice');
    expect(run.goalVerification.reason?.code).toBe('goal_condition_failed');
    expect(run.goalVerification.nonPaymentGuardVerified).toBe(true);
  });

  it('fails closed on missing or tampered frozen fixtures', async () => {
    const pages = await loadFrozenFixtures(frozenDir);
    const { projects, store, scope } = await setupProjectFromPages(pages);

    await expect(
      runScriptedJourney(
        { scope, fixtureLoader: () => loadFrozenFixtures('') },
        projects,
        store,
      ),
    ).rejects.toMatchObject({ code: 'frozen_fixture_unavailable' });

    const tamperedDir = await makeTempDir('proofui-journey-tampered-');
    await writeFile(path.join(tamperedDir, 'index.html'), 'tampered');
    await expect(
      runScriptedJourney(
        { scope, fixtureLoader: () => loadFrozenFixtures(tamperedDir) },
        projects,
        store,
      ),
    ).rejects.toMatchObject({ code: 'frozen_fixture_integrity_mismatch' });
  });

  it('returns not_evaluated with execution_interrupted when aborted', async () => {
    const pages = await loadFrozenFixtures(frozenDir);
    const { projects, store, scope, trusted } = await setupProjectFromPages(pages);
    const controller = new AbortController();
    controller.abort();

    const { receipt } = await runScriptedJourney(
      {
        scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: trusted,
        fixtureLoader: async () => pages,
        abortSignal: controller.signal,
      },
      projects,
      store,
    );
    const run = receipt.viewportRuns[0];
    expect(run.overallStatus).toBe('not_evaluated');
    expect(run.taskCompleted).toBeNull();
    expect(run.notEvaluatedReason).toContain('execution_interrupted');
    expect(run.intentionalClickCount).toBe(0);
  });
});

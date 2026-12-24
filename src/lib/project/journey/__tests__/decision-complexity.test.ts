import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/projects/[[...parts]]/route';
import { buildImportedProject } from '../../backend/import';
import { ProjectStore } from '../../backend/store';
import {
  loadFrozenFixtures,
  manifest as frozenManifest,
  sha256,
  type FrozenPage,
} from '../../intent/fixtures';
import {
  DECISION_COMPLEXITY_METRIC_ID,
  DECISION_COMPLEXITY_METRIC_VERSION,
  EMPTY_CART_STATE_ID,
  HICK_1952_DOI,
  JOURNEY_CONTRACT_VERSION,
  JOURNEY_CONTRACT_VERSION_M1,
  JOURNEY_RUNNER_VERSION,
  JOURNEY_RUNNER_VERSION_M1,
} from '../contract';
import { computeHickProxyIndex } from '../decision-point';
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

async function setupEnv(pages: FrozenPage[]) {
  const root = await makeTempDir('proofui-m2-dc-');
  const projects = new ProjectStore(path.join(root, 'projects'));
  const trusted = buildManifestFromPages(pages);
  const snapshot = buildImportedProject({
    projectName: 'M2 Decision Complexity Store',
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
    snapshot,
    scope: {
      projectId: snapshot.project.projectId,
      revisionId: snapshot.project.revision.revisionId,
    },
  };
}

afterEach(async () => {
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase 4 M2 decision complexity & decision-point evidence', () => {
  it('computes D = log2(n + 1) dynamically and rejects zero choices', () => {
    expect(computeHickProxyIndex(0)).toBeNull();
    expect(computeHickProxyIndex(-1)).toBeNull();
    expect(computeHickProxyIndex(1)).toBe(1);
    expect(computeHickProxyIndex(2)).toBe(1.585);
    expect(computeHickProxyIndex(6)).toBe(2.8074);
  });

  it('collects pre-action candidate evidence across all 3 steps on the frozen benchmark (n=6, 1, 2) without affecting M1 pass status', async () => {
    const pages = await loadFrozenFixtures(frozenDir);
    const root = await makeTempDir('proofui-m2-frozen-');
    vi.stubEnv('PROOFUI_PROJECT_DATA_DIR', path.join(root, 'projects'));
    vi.stubEnv('PROOFUI_JOURNEY_ARTIFACT_DIR', path.join(root, 'journeys'));
    vi.stubEnv('PROOFUI_FROZEN_FIXTURE_DIR', frozenDir ?? '');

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

    const { receipt } = await runScriptedJourney(
      { scope, captureScreenshots: true },
      projects,
      store,
    );

    expect(receipt.contractVersion).toBe(JOURNEY_CONTRACT_VERSION);
    expect(receipt.runnerVersion).toBe(JOURNEY_RUNNER_VERSION);
    expect(receipt.bundleSha256).toBe(frozenManifest.bundleSha256);
    expect(receipt.deferredMetrics).toEqual([]);

    for (const vpRun of receipt.viewportRuns) {
      expect(vpRun.overallStatus).toBe('passed');
      expect(vpRun.taskCompleted).toBe(true);
      expect(vpRun.intentionalClickCount).toBe(3);

      const dc = vpRun.decisionComplexity!;
      expect(dc.availability).toBe('collected');
      expect(dc.metricId).toBe(DECISION_COMPLEXITY_METRIC_ID);
      expect(dc.metricVersion).toBe(DECISION_COMPLEXITY_METRIC_VERSION);
      expect(dc.reference.doi).toBe(HICK_1952_DOI);
      expect(dc.methodology.hasPassFailThreshold).toBe(false);
      expect(dc.methodology.isMeasuredHumanReactionTime).toBe(false);
      expect(dc.methodology.isMeasuredCognitiveLoad).toBe(false);
      expect(dc.methodology.includedInLegacy36MetricPassRate).toBe(false);
      expect(dc.interpretation.hasPolicyOrPassFailForce).toBe(false);
      expect(dc.observed.coverage).toEqual({
        plannedDecisionPoints: 3,
        collectedDecisionPoints: 3,
        evaluatedDecisionPoints: 3,
        notEvaluatedDecisionPoints: 0,
        coverageRatio: 1,
      });

      // Dynamically observed counts on frozen ecommerce-bench:
      // Step 1 (#pdp-action-cluster): 6 buttons
      // Step 2 (#pdp-cart-feedback): 1 link (View Cart)
      // Step 3 (aside[aria-labelledby="cart-summary-heading"]): 2 choices (Apply, Proceed to Checkout); #cart-promo-input excluded
      expect(dc.observed.perStep.map((s) => s.eligibleChoiceCount)).toEqual([6, 1, 2]);
      expect(dc.observed.perStep.map((s) => s.decisionComplexityIndex)).toEqual([2.8074, 1, 1.585]);
      expect(dc.observed.peakDecisionComplexity?.stepNumber).toBe(1);
      expect(dc.observed.peakDecisionComplexity?.eligibleChoiceCount).toBe(6);

      // Step 3 explicitly excludes #cart-promo-input as non_choice_control
      const step3Dp = vpRun.stepTraces[2].decisionPoint!;
      const promoInput = step3Dp.candidates.find((c) => c.selector === '#cart-promo-input');
      expect(promoInput?.inclusionStatus).toBe('excluded');
      expect(promoInput?.inclusionOrExclusionReason).toBe('non_choice_control');

      // Out-of-scope nav links are recorded separately and NOT counted in eligibleChoiceCount
      const step1Dp = vpRun.stepTraces[0].decisionPoint!;
      expect(step1Dp.outOfScopeCandidateCount).toBeGreaterThan(0);
      expect(
        step1Dp.candidates.every((c) =>
          c.inDecisionScope
            ? c.inclusionOrExclusionReason !== 'out_of_scope'
            : c.inclusionOrExclusionReason === 'out_of_scope',
        ),
      ).toBe(true);

      // 7th interaction metric is hick-inspired-decision-complexity with descriptive 'observed' status
      const dcMetric = vpRun.interactionMetrics.find(
        (m) => m.metricId === DECISION_COMPLEXITY_METRIC_ID,
      );
      expect(dcMetric?.status).toBe('observed');
      expect(dcMetric?.metricVersion).toBe(DECISION_COMPLEXITY_METRIC_VERSION);
    }

    // Dedicated M3 read-only evaluation endpoint separates provenance, observed, and interpretation
    const evalRes = await GET(
      new Request(
        `http://127.0.0.1:3123/api/projects/${scope.projectId}/journeys/runs/${receipt.runId}/evaluation?revisionId=${scope.revisionId}`,
      ),
      {
        params: Promise.resolve({
          parts: [scope.projectId, 'journeys', 'runs', receipt.runId, 'evaluation'],
        }),
      },
    );
    expect(evalRes.status).toBe(200);
    const evalJson = await evalRes.json();
    expect(evalJson.provenance.historicalM1Receipt).toBe(false);
    expect(evalJson.provenance.includedInLegacy36MetricPassRate).toBe(false);
    expect(evalJson.observed.viewports).toHaveLength(2);
    expect(evalJson.observed.viewports[0].decisionPoints).toHaveLength(3);
    expect(evalJson.interpretation.isMeasuredFact).toBe(false);
    expect(evalJson.interpretation.hasPolicyOrPassFailForce).toBe(false);
    expect(evalJson.interpretation.reference.doi).toBe(HICK_1952_DOI);
  });

  it('excludes hidden and disabled choices and treats zero eligible choices as not_evaluated', async () => {
    const base = await loadFrozenFixtures(frozenDir);

    // Hide 2 buttons and disable 2 buttons -> 2 eligible choices remain (Add to Cart + Ask the Potter)
    const partialHiddenDisabled = mutatePage(base, 'product-detail.html', (html) =>
      html
        .replace('id="pdp-buy-sample-btn" type="button"', 'id="pdp-buy-sample-btn" type="button" hidden')
        .replace('id="pdp-gift-order-btn" type="button"', 'id="pdp-gift-order-btn" type="button" style="display:none;"')
        .replace('id="pdp-save-wishlist" type="button"', 'id="pdp-save-wishlist" type="button" disabled')
        .replace('id="pdp-compare-btn" type="button"', 'id="pdp-compare-btn" type="button" aria-disabled="true"'),
    );
    const env1 = await setupEnv(partialHiddenDisabled);
    const res1 = await runScriptedJourney(
      {
        scope: env1.scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: env1.trusted,
        fixtureLoader: async () => partialHiddenDisabled,
      },
      env1.projects,
      env1.store,
    );
    const dp1 = res1.receipt.viewportRuns[0].stepTraces[0].decisionPoint!;
    expect(dp1.status).toBe('observed');
    expect(dp1.eligibleChoiceCount).toBe(2);
    expect(dp1.decisionComplexityIndex).toBe(1.585);
    expect(dp1.candidates.filter((c) => c.inclusionOrExclusionReason === 'hidden')).toHaveLength(2);
    expect(dp1.candidates.filter((c) => c.inclusionOrExclusionReason === 'disabled')).toHaveLength(2);

    // Disable ALL buttons in #pdp-action-cluster -> zero eligible choices -> MUST be not_evaluated
    const allDisabled = mutatePage(base, 'product-detail.html', (html) =>
      html
        .replace('id="pdp-add-to-cart" type="button"', 'id="pdp-add-to-cart" type="button" disabled')
        .replace('id="pdp-buy-sample-btn" type="button"', 'id="pdp-buy-sample-btn" type="button" disabled')
        .replace('id="pdp-gift-order-btn" type="button"', 'id="pdp-gift-order-btn" type="button" disabled')
        .replace('id="pdp-save-wishlist" type="button"', 'id="pdp-save-wishlist" type="button" disabled')
        .replace('id="pdp-compare-btn" type="button"', 'id="pdp-compare-btn" type="button" disabled')
        .replace('id="pdp-ask-potter-btn" type="button"', 'id="pdp-ask-potter-btn" type="button" disabled'),
    );
    const env2 = await setupEnv(allDisabled);
    const res2 = await runScriptedJourney(
      {
        scope: env2.scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: env2.trusted,
        fixtureLoader: async () => allDisabled,
      },
      env2.projects,
      env2.store,
    );
    const dpZero = res2.receipt.viewportRuns[0].stepTraces[0].decisionPoint!;
    expect(dpZero.status).toBe('not_evaluated');
    expect(dpZero.eligibleChoiceCount).toBe(0);
    expect(dpZero.decisionComplexityIndex).toBeNull();
    expect(dpZero.notEvaluatedReason?.code).toBe('zero_eligible_choices');
    // Step itself still fails as action_disabled
    expect(res2.receipt.viewportRuns[0].unsuccessfulAttempts[0].code).toBe('action_disabled');
  });

  it('deduplicates duplicate visible choices and excludes out-of-scope header navigation', async () => {
    const base = await loadFrozenFixtures(frozenDir);
    const withDupAndNav = mutatePage(base, 'product-detail.html', (html) =>
      html
        .replace(
          '</nav>',
          '<a href="products.html" class="lc-nav-link">Extra Nav 1</a><a href="index.html" class="lc-nav-link">Extra Nav 2</a></nav>',
        )
        .replace(
          '<button id="pdp-add-to-cart" type="button" class="lc-btn lc-btn-primary">Add to Cart</button>',
          '<button id="pdp-add-to-cart" type="button" class="lc-btn lc-btn-primary">Add to Cart</button>\n          <button id="pdp-add-to-cart-dup" type="button" class="lc-btn lc-btn-secondary">Add to Cart</button>',
        ),
    );
    const env = await setupEnv(withDupAndNav);
    const res = await runScriptedJourney(
      {
        scope: env.scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: env.trusted,
        fixtureLoader: async () => withDupAndNav,
      },
      env.projects,
      env.store,
    );
    const dp = res.receipt.viewportRuns[0].stepTraces[0].decisionPoint!;
    expect(dp.status).toBe('observed');
    expect(dp.eligibleChoiceCount).toBe(6);
    expect(dp.decisionComplexityIndex).toBe(2.8074);
    const dup = dp.candidates.find((c) => c.selector === '#pdp-add-to-cart-dup');
    expect(dup?.inclusionStatus).toBe('excluded');
    expect(dup?.inclusionOrExclusionReason).toBe('duplicate_choice');
    expect(dup?.duplicateOfCandidateId).not.toBeNull();
    expect(dp.candidates.some((c) => c.accessibleName === 'Extra Nav 1' && c.inclusionOrExclusionReason === 'out_of_scope')).toBe(true);
  });

  it('returns not_evaluated for ambiguous, target-outside, and missing decision scopes', async () => {
    const base = await loadFrozenFixtures(frozenDir);

    // Duplicate #pdp-action-cluster container
    const ambiguous = mutatePage(base, 'product-detail.html', (html) =>
      html.replace(
        '<div id="pdp-action-cluster"',
        '<div id="pdp-action-cluster" aria-hidden="true"></div>\n        <div id="pdp-action-cluster"',
      ),
    );
    const envAmb = await setupEnv(ambiguous);
    const resAmb = await runScriptedJourney(
      {
        scope: envAmb.scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: envAmb.trusted,
        fixtureLoader: async () => ambiguous,
      },
      envAmb.projects,
      envAmb.store,
    );
    const dpAmb = resAmb.receipt.viewportRuns[0].stepTraces[0].decisionPoint!;
    expect(dpAmb.status).toBe('not_evaluated');
    expect(dpAmb.decisionComplexityIndex).toBeNull();
    expect(dpAmb.notEvaluatedReason?.code).toBe('decision_scope_ambiguous');

    // Missing scope container (renamed)
    const missing = mutatePage(base, 'product-detail.html', (html) =>
      html.replace('id="pdp-action-cluster"', 'id="pdp-other-cluster"'),
    );
    const envMiss = await setupEnv(missing);
    const resMiss = await runScriptedJourney(
      {
        scope: envMiss.scope,
        viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
        captureScreenshots: false,
        trustedManifest: envMiss.trusted,
        fixtureLoader: async () => missing,
      },
      envMiss.projects,
      envMiss.store,
    );
    const dpMiss = resMiss.receipt.viewportRuns[0].stepTraces[0].decisionPoint!;
    expect(dpMiss.status).toBe('not_evaluated');
    expect(dpMiss.decisionComplexityIndex).toBeNull();
    expect(dpMiss.notEvaluatedReason?.code).toBe('decision_scope_missing');
  });

  it('captures different desktop vs mobile eligible choice counts on responsive layouts', async () => {
    const base = await loadFrozenFixtures(frozenDir);
    const responsive = mutatePage(base, 'product-detail.html', (html) =>
      html.replace(
        '</head>',
        '<style>@media (max-width: 640px) { #pdp-compare-btn, #pdp-ask-potter-btn { display: none !important; } }</style></head>',
      ),
    );
    const env = await setupEnv(responsive);
    const res = await runScriptedJourney(
      {
        scope: env.scope,
        captureScreenshots: false,
        trustedManifest: env.trusted,
        fixtureLoader: async () => responsive,
      },
      env.projects,
      env.store,
    );
    const desktopDp = res.receipt.viewportRuns[0].stepTraces[0].decisionPoint!;
    const mobileDp = res.receipt.viewportRuns[1].stepTraces[0].decisionPoint!;
    expect(desktopDp.eligibleChoiceCount).toBe(6);
    expect(desktopDp.decisionComplexityIndex).toBe(2.8074);
    expect(mobileDp.eligibleChoiceCount).toBe(4);
    expect(mobileDp.decisionComplexityIndex).toBe(2.3219);
    expect(mobileDp.candidates.filter((c) => c.inclusionOrExclusionReason === 'hidden')).toHaveLength(2);
  });

  it('preserves historical M1 receipts unchanged without reconstructing evidence and enforces ownership', async () => {
    const pages = await loadFrozenFixtures(frozenDir);
    const root = await makeTempDir('proofui-m2-m1compat-');
    vi.stubEnv('PROOFUI_PROJECT_DATA_DIR', path.join(root, 'projects'));
    vi.stubEnv('PROOFUI_JOURNEY_ARTIFACT_DIR', path.join(root, 'journeys'));
    vi.stubEnv('PROOFUI_FROZEN_FIXTURE_DIR', frozenDir ?? '');

    const projects = new ProjectStore(path.join(root, 'projects'));
    const snapshot = buildImportedProject({
      projectName: 'M1 Legacy Receipt Store',
      pages: pages.map((p) => ({
        filename: p.filename,
        routePath: '/' + p.filename,
        html: p.bytes.toString('utf8'),
      })),
    });
    await projects.create(snapshot);
    const projectId = snapshot.project.projectId;
    const revisionId = snapshot.project.revision.revisionId;
    const pdpId = snapshot.project.revision.contentManifest.find((p) => p.filename === 'product-detail.html')!.pageId;
    const runId = `jrun_${randomUUID()}`;
    const vpRunId = `jvpr_${randomUUID()}`;
    const now = '2026-12-25T00:00:00.000Z';

    const m1Receipt = {
      contractVersion: JOURNEY_CONTRACT_VERSION_M1,
      runnerVersion: JOURNEY_RUNNER_VERSION_M1,
      projectId,
      revisionId,
      runId,
      journeyId: 'jrn_checkout_v1',
      manifestVersion: '1.0.0',
      bundleSha256: frozenManifest.bundleSha256,
      renderMode: 'frozen_original_http',
      configuredClickBudget: 3,
      captureScreenshots: false,
      screenshotLimitBytes: 5_000_000,
      isWcagResult: false,
      constraintsOptimization: false,
      isScriptedAutomationTiming: true,
      claimsGlobalOptimalPath: false,
      deferredMetrics: ['hicks-law-decision-complexity'],
      viewports: [{ width: 1280, height: 800, deviceScaleFactor: 1 }],
      viewportRuns: [
        {
          viewportRunId: vpRunId,
          viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
          renderEnvironment: { browser: 'chromium', version: '153.0.8010.12', colorScheme: 'light', reducedMotion: 'reduce' },
          initialStateId: EMPTY_CART_STATE_ID,
          initialStateVerified: true,
          initialStateFingerprint: sha256('empty'),
          startUrl: 'http://127.0.0.1:40000/fixtures/ecommerce-bench/product-detail.html',
          startContentSha256: frozenManifest.pages[2].sha256,
          overallStatus: 'passed',
          notEvaluatedReason: null,
          taskCompleted: true,
          intentionalClickCount: 1,
          attemptedActions: { clicks: 1, formEntries: 0, navigations: 0, total: 1 },
          completedActions: { clicks: 1, formEntries: 0, navigations: 0, total: 1 },
          unsuccessfulAttempts: [],
          clickBudget: {
            maxIntentionalClicks: 3,
            measuredIntentionalClicks: 1,
            withinBudget: true,
            exceededBy: 0,
            isConfigurableStudyTarget: true,
            isUniversalUsabilityRequirement: false,
            claimsGlobalOptimalPath: false,
            note: 'M1 target.',
          },
          goalVerification: {
            evaluated: true,
            passed: true,
            destinationPageId: pdpId,
            destinationFilename: 'checkout.html',
            actualPathname: '/fixtures/ecommerce-bench/checkout.html',
            requiredSelectorsChecked: ['#checkout-form'],
            missingSelectors: [],
            expectedProductSku: 'lc-mug-01',
            expectedProductName: 'Kiln-Glazed Stoneware Mug',
            productPresent: true,
            statePreserved: true,
            nonPaymentGuardVerified: true,
            reason: null,
          },
          totalDurationMs: 120,
          isScriptedAutomationTiming: true,
          claimsGlobalOptimalPath: false,
          blockedRequests: 0,
          blockedMutationAttempts: 0,
          stepTraces: [
            {
              stepNumber: 1,
              stepId: 'step-add-to-cart',
              actionLabel: 'Add to Cart',
              expectedPageId: pdpId,
              expectedFilename: 'product-detail.html',
              actionType: 'click',
              selector: '#pdp-add-to-cart',
              expectedRole: 'button',
              observedRole: 'button',
              expectedAccessibleName: 'Add to Cart',
              observedAccessibleName: 'Add to Cart',
              actionAttempted: true,
              actionDispatched: true,
              actionCompleted: true,
              countsAsIntentionalClick: true,
              status: 'passed',
              reason: null,
              expectedDestinationPathname: '/fixtures/ecommerce-bench/product-detail.html',
              actualBeforeUrl: 'http://127.0.0.1:40000/fixtures/ecommerce-bench/product-detail.html',
              actualAfterUrl: 'http://127.0.0.1:40000/fixtures/ecommerce-bench/product-detail.html',
              actualAfterPathname: '/fixtures/ecommerce-bench/product-detail.html',
              servedContentSha256: frozenManifest.pages[2].sha256,
              stateBeforeFingerprint: sha256('empty'),
              stateAfterFingerprint: sha256('one'),
              statePreserved: true,
              startedAt: now,
              completedAt: now,
              durationMs: 120,
              artifactId: null,
            },
          ],
          artifacts: [],
          interactionMetrics: [],
          blockers: [],
          startedAt: now,
          completedAt: now,
        },
      ],
      timings: {
        fixtureVerificationMs: 1,
        chromiumLaunchMs: 50,
        chromiumLaunches: 1,
        sessionMs: 170,
        totalBlockedRequests: 0,
        totalBlockedMutations: 0,
      },
      createdAt: now,
      completedAt: now,
    };

    const runDir = path.join(root, 'journeys', projectId, revisionId, runId);
    await mkdir(runDir, { recursive: true });
    const receiptPath = path.join(runDir, 'receipt.json');
    const serialized = JSON.stringify(m1Receipt, null, 2);
    await writeFile(receiptPath, serialized);

    const evalRes = await GET(
      new Request(
        `http://127.0.0.1:3123/api/projects/${projectId}/journeys/runs/${runId}/evaluation?revisionId=${revisionId}`,
      ),
      { params: Promise.resolve({ parts: [projectId, 'journeys', 'runs', runId, 'evaluation'] }) },
    );
    expect(evalRes.status).toBe(200);
    const evalJson = await evalRes.json();
    expect(evalJson.provenance.historicalM1Receipt).toBe(true);
    expect(evalJson.provenance.contractVersion).toBe(JOURNEY_CONTRACT_VERSION_M1);
    expect(evalJson.observed.viewports[0].decisionComplexity.availability).toBe('historical_m1_not_collected');
    expect(evalJson.observed.viewports[0].decisionComplexity.observed.peakDecisionComplexity).toBeNull();
    expect(evalJson.observed.viewports[0].decisionComplexity.observed.perStep[0].notEvaluatedReason.code).toBe('historical_m1_receipt');
    expect(evalJson.observed.viewports[0].decisionPoints).toEqual([]);
    // Disk bytes untouched
    expect(await readFile(receiptPath, 'utf8')).toBe(serialized);

    // Ownership enforcement: wrong revisionId -> 404
    const wrongRevRes = await GET(
      new Request(
        `http://127.0.0.1:3123/api/projects/${projectId}/journeys/runs/${runId}/evaluation?revisionId=rev_${randomUUID()}`,
      ),
      { params: Promise.resolve({ parts: [projectId, 'journeys', 'runs', runId, 'evaluation'] }) },
    );
    expect(wrongRevRes.status).toBe(404);
  });
});

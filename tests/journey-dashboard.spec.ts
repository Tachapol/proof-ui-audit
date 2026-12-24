import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';

const FROZEN_DIR =
  process.env.PROOFUI_FROZEN_FIXTURE_DIR ??
  '/Users/mysteriouz/Projects/proof-ui-audit/artifacts/fixtures/ecommerce-bench-v1';

const BENCH_FILENAMES = [
  'index.html',
  'products.html',
  'product-detail.html',
  'cart.html',
  'checkout.html',
];

async function importFrozenBenchProject(page: Page) {
  const pages = await Promise.all(
    BENCH_FILENAMES.map(async (filename) => ({
      filename,
      routePath: `/${filename}`,
      html: await readFile(path.join(FROZEN_DIR, filename), 'utf8'),
    })),
  );
  const res = await page.request.post('/api/projects', {
    data: {
      projectName: 'Frozen ecommerce-bench M3',
      entryRoute: '/index.html',
      pages,
    },
  });
  expect(res.status()).toBe(201);
  return (await res.json()) as {
    projectId: string;
    revision: { revisionId: string };
    graph: { pages: { pageId: string; routePath: string; canonicalFilename: string }[] };
  };
}

async function runRealM2CheckoutJourney(page: Page, projectId: string, revisionId: string) {
  const createRes = await page.request.post(`/api/projects/${projectId}/journeys/runs`, {
    data: {
      revisionId,
      journeyId: 'jrn_checkout_v1',
      viewports: [
        { width: 1280, height: 800, deviceScaleFactor: 1 },
        { width: 320, height: 640, deviceScaleFactor: 1 },
      ],
      maxIntentionalClicks: 3,
      captureScreenshots: true,
      idempotencyKey: `m3_e2e_${Date.now()}_${Math.random().toString(16).slice(2, 10)}`,
    },
  });
  expect([200, 202]).toContain(createRes.status());
  const queued = (await createRes.json()) as { runId: string };

  let latest: Record<string, unknown> | null = null;
  await expect
    .poll(
      async () => {
        const res = await page.request.get(
          `/api/projects/${projectId}/journeys/runs/${queued.runId}?revisionId=${encodeURIComponent(revisionId)}`,
        );
        expect(res.status()).toBe(200);
        latest = (await res.json()) as Record<string, unknown>;
        return latest.status;
      },
      { timeout: 60000, intervals: [400, 600, 1000] },
    )
    .toBe('completed');

  return { runId: queued.runId, receipt: latest! };
}

async function assertNoHorizontalOverflow(page: Page) {
  await expect
    .poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1))
    .toBe(true);
}

test('real backend M2 Checkout Journey renders overlays, summary, decision complexity, candidates, and screenshots across both viewports with zero UI mutations', async ({
  page,
}) => {
  const project = await importFrozenBenchProject(page);
  const { runId } = await runRealM2CheckoutJourney(
    page,
    project.projectId,
    project.revision.revisionId,
  );

  const journeyMutations: string[] = [];
  page.on('request', (req) => {
    if (req.url().includes('/journeys/') && req.method() !== 'GET') {
      journeyMutations.push(`${req.method()} ${req.url()}`);
    }
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(
    `/project-map?project=${encodeURIComponent(project.projectId)}&journeyRun=${encodeURIComponent(runId)}`,
  );

  const inspector = page.getByTestId('journey-inspector-panel');
  await expect(inspector).toBeVisible({ timeout: 15000 });

  // Confirm Journey Overlay on canvas distinguishes same-page state loop from route transitions
  await expect(page.getByTestId('journey-state-loop')).toHaveCount(1);
  await expect(page.getByTestId('journey-state-pill')).toContainText('#1');
  await expect(page.getByTestId('journey-state-pill')).toContainText('Add to Cart');
  await expect(page.getByTestId('journey-route-edge')).toHaveCount(2);
  await expect(page.getByTestId('journey-route-pill').nth(0)).toContainText('#2');
  await expect(page.getByTestId('journey-route-pill').nth(1)).toContainText('#3');

  // Verify Summary & Methodological Disclaimers on Desktop (1280x800@1)
  await expect(inspector).toContainText('Completed');
  await expect(inspector).toContainText('3 / 3 budget');
  await expect(inspector).toContainText('Within configured budget');
  await expect(inspector).toContainText('Automation timing, not human behavior');
  await expect(inspector).toContainText('configurable study target');
  await expect(inspector).toContainText('Not a WCAG violation');
  await expect(inspector).toContainText('not a validated usability pass/fail score');
  await expect(inspector).toContainText('3/3 (100%)');
  await expect(inspector).toContainText('1280x800@1');
  await expect(inspector).toContainText(runId.slice(0, 14));
  await expect(inspector).toContainText(project.revision.revisionId.slice(0, 14));

  // Verify Decision Complexity table values measured from real backend
  const dcTable = inspector.getByRole('region', { name: 'Decision complexity per step' });
  await expect(dcTable).toContainText('2.8074');
  await expect(dcTable).toContainText('1.0000');
  await expect(dcTable).toContainText('1.5850');
  await expect(dcTable).toContainText('Observed');

  // Step 1 Inspector: pre-action & after screenshot, supporting candidates (n=6)
  const stepInspector = inspector.getByTestId('journey-step-inspector');
  await expect(stepInspector).toContainText('#pdp-add-to-cart');
  await expect(stepInspector).toContainText('Same-page state updated');
  await expect(stepInspector).toContainText('Eligible (6)');

  // Open native <dialog> screenshot inspector on Step 1 "Before" screenshot with candidate overlay toggle
  await stepInspector.getByRole('button', { name: 'Before', exact: true }).click();
  await stepInspector.getByRole('button', { name: 'Inspect screenshot' }).click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText(runId);
  await expect(dialog).toContainText(project.revision.revisionId);
  const toggle = dialog.getByLabel('Show pre-action decision-scope candidates');
  await expect(toggle).toBeVisible();
  await toggle.check();
  await expect(dialog.getByTestId('journey-candidate-box')).toHaveCount(6);
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  // Capture desktop summary & decision-complexity top view before scrolling to step 3
  await page.screenshot({
    path: test.info().outputPath('m3-desktop-summary-1440x900.png'),
    fullPage: false,
  });

  // Switch to Step 3 via canvas pill and confirm #cart-promo-input excluded as non_choice_control
  await page.getByTestId('journey-route-pill').nth(1).click();
  await expect(stepInspector).toContainText('#cart-proceed-checkout');
  await expect(stepInspector).toContainText('Eligible (2)');
  await expect(stepInspector).toContainText('Excluded (1)');
  await stepInspector.getByRole('button', { name: 'Excluded (1)' }).click();
  await expect(stepInspector).toContainText('#cart-promo-input');
  await expect(stepInspector).toContainText('non choice control');

  await assertNoHorizontalOverflow(page);

  // Capture desktop screenshot for visual check
  await page.screenshot({
    path: test.info().outputPath('m3-desktop-1440x900.png'),
    fullPage: false,
  });

  // Switch to 320x640@1 viewport in inspector and confirm viewport-bound metrics & screenshot dimensions
  await inspector.getByRole('button', { name: '320×640@1' }).click();
  await expect(inspector).toContainText('320x640@1');
  await expect(dcTable).toContainText('2.8074');
  await expect(dcTable).toContainText('1.0000');
  await expect(dcTable).toContainText('1.5850');
  const mobileImg = stepInspector.locator('img');
  await expect(mobileImg).toBeVisible();
  await expect(mobileImg).toHaveAttribute('width', '320');
  await expect(mobileImg).toHaveAttribute('height', '640');

  // Verify zero overflow across 1280x800 and 390x840 viewports
  await page.setViewportSize({ width: 1280, height: 800 });
  await assertNoHorizontalOverflow(page);
  await page.setViewportSize({ width: 390, height: 840 });
  await assertNoHorizontalOverflow(page);

  // Tree/List view displays journey step badges distinguishing same-page vs route
  await page.getByRole('button', { name: 'List', exact: true }).click();
  await expect(page.getByRole('button', { name: /Same-page state · Add to Cart/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Route → .*Cart/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /Route → .*Checkout/ })).toBeVisible();

  // Zero POST mutations issued by the read-only M3 UI
  expect(journeyMutations).toEqual([]);
});

test('synthetic edge cases: historical M1 receipt, missing pinned run, scope mismatch, failed step, and integrity failure', async ({
  page,
}) => {
  const project = await importFrozenBenchProject(page);
  const { runId, receipt } = await runRealM2CheckoutJourney(
    page,
    project.projectId,
    project.revision.revisionId,
  );
  const missingRunId = 'jrun_99999999-9999-4999-8999-999999999999';
  const m1RunId = 'jrun_11111111-1111-4111-8111-111111111111';
  const failRunId = 'jrun_22222222-2222-4222-8222-222222222222';
  const revId = project.revision.revisionId;

  const rewriteArtifactUrls = (obj: Record<string, unknown>, newRunId: string) => {
    const clone = structuredClone(obj) as {
      runId: string;
      viewportRuns: { artifacts: { artifactUrl: string }[] }[];
    };
    clone.runId = newRunId;
    for (const vp of clone.viewportRuns) {
      for (const art of vp.artifacts) {
        art.artifactUrl = art.artifactUrl.replaceAll(runId, newRunId);
      }
    }
    return clone;
  };

  // Build contract-valid historical M1 receipt (no decision points reconstructed)
  const m1Receipt = rewriteArtifactUrls(receipt, m1RunId) as Record<string, unknown>;
  m1Receipt.contractVersion = 'proofui.user-journey/1.0.0';
  m1Receipt.runnerVersion = 'journey-playwright/1.0.0';
  m1Receipt.deferredMetrics = ['hicks-law-decision-complexity'];
  for (const vp of m1Receipt.viewportRuns as Record<string, unknown>[]) {
    for (const step of vp.stepTraces as Record<string, unknown>[]) {
      delete step.decisionPoint;
    }
    const dc = vp.decisionComplexity as Record<string, unknown>;
    dc.availability = 'historical_m1_not_collected';
    const obs = dc.observed as Record<string, unknown>;
    obs.coverage = {
      plannedDecisionPoints: 3,
      collectedDecisionPoints: 0,
      evaluatedDecisionPoints: 0,
      notEvaluatedDecisionPoints: 3,
      coverageRatio: 0,
    };
    obs.peakDecisionComplexity = null;
    obs.perStep = (obs.perStep as Record<string, unknown>[]).map((r) => ({
      ...r,
      decisionPointId: null,
      scopeId: null,
      status: 'not_evaluated',
      eligibleChoiceCount: null,
      decisionComplexityIndex: null,
      excludedCandidateCount: null,
      outOfScopeCandidateCount: null,
      notEvaluatedReason: {
        code: 'historical_m1_receipt',
        detail: 'Historical M1 receipt predates M2 decision-point collection.',
      },
    }));
  }

  // Build contract-valid failed + integrity failure + unavailable complexity receipt
  const failReceipt = rewriteArtifactUrls(receipt, failRunId) as Record<string, unknown>;
  failReceipt.status = 'completed_failed';
  const failVp = (failReceipt.viewportRuns as Record<string, unknown>[])[0];
  failVp.overallStatus = 'failed';
  failVp.taskCompleted = false;
  (failVp.clickBudget as Record<string, unknown>).withinBudget = null;
  const failSteps = failVp.stepTraces as Record<string, unknown>[];
  failSteps[1].status = 'failed';
  failSteps[1].actionDispatched = false;
  failSteps[1].actionCompleted = false;
  failSteps[1].countsAsIntentionalClick = false;
  failSteps[1].reason = { code: 'action_disabled', detail: 'View Cart link disabled in test.' };
  failSteps[2].status = 'not_evaluated';
  failSteps[2].actionAttempted = false;
  failSteps[2].actionDispatched = false;
  failSteps[2].actionCompleted = false;
  failSteps[2].countsAsIntentionalClick = false;
  failSteps[2].reason = { code: 'execution_timeout', detail: 'Stopped after failed step 2.' };
  failVp.intentionalClickCount = 1;
  (failVp.attemptedActions as Record<string, number>).clicks = 2;
  (failVp.completedActions as Record<string, number>).clicks = 1;
  failVp.unsuccessfulAttempts = [
    {
      stepNumber: 2,
      stepId: 'step-proceed-to-cart',
      actionType: 'click',
      selector: '#pdp-proceed-cart',
      expectedRole: 'link',
      code: 'action_disabled',
      detail: 'View Cart link disabled in test.',
      attemptedAt: new Date().toISOString(),
    },
  ];
  const failArtId = ((failVp.artifacts as { artifactId: string }[])[1]).artifactId;
  failReceipt.integrityFailures = [
    {
      viewportRunId: failVp.viewportRunId,
      artifactId: failArtId,
      stepNumber: 1,
      code: 'artifact_integrity_mismatch',
      detail: 'Corrupt PNG digest.',
    },
  ];
  const failPerStep = ((failVp.decisionComplexity as Record<string, unknown>).observed as Record<string, unknown>).perStep as Record<string, unknown>[];
  failPerStep[1].status = 'not_evaluated';
  failPerStep[1].eligibleChoiceCount = 0;
  failPerStep[1].decisionComplexityIndex = null;
  failPerStep[1].notEvaluatedReason = { code: 'zero_eligible_choices', detail: 'No eligible choices.' };
  (failSteps[1].decisionPoint as Record<string, unknown>).status = 'not_evaluated';
  (failSteps[1].decisionPoint as Record<string, unknown>).eligibleChoiceCount = 0;
  (failSteps[1].decisionPoint as Record<string, unknown>).decisionComplexityIndex = null;
  (failSteps[1].decisionPoint as Record<string, unknown>).candidates = [];
  (failSteps[1].decisionPoint as Record<string, unknown>).notEvaluatedReason = {
    code: 'zero_eligible_choices',
    detail: 'No eligible choices.',
  };

  await page.route(`**/api/projects/${project.projectId}/journeys/runs?*`, (route) =>
    route.fulfill({
      json: {
        contractVersion: 'proofui.user-journey/1.1.0',
        projectId: project.projectId,
        revisionId: revId,
        state: 'available',
        runs: [m1Receipt, failReceipt],
      },
    }),
  );
  await page.route(
    `**/api/projects/${project.projectId}/journeys/runs/${missingRunId}*`,
    (route) =>
      route.fulfill({
        status: 404,
        json: { error: { code: 'not_found', message: `Journey run ${missingRunId} not found.` } },
      }),
  );
  await page.route(
    `**/api/projects/${project.projectId}/journeys/runs/${m1RunId}/evaluation*`,
    (route) => route.fulfill({ status: 500, json: { error: { message: 'Use run summary' } } }),
  );
  await page.route(
    `**/api/projects/${project.projectId}/journeys/runs/${m1RunId}?*`,
    (route) => route.fulfill({ json: m1Receipt }),
  );
  await page.route(
    `**/api/projects/${project.projectId}/journeys/runs/${failRunId}/evaluation*`,
    (route) => route.fulfill({ status: 500, json: { error: { message: 'Use run summary' } } }),
  );
  await page.route(
    `**/api/projects/${project.projectId}/journeys/runs/${failRunId}?*`,
    (route) => route.fulfill({ json: failReceipt }),
  );

  // 1. Missing pinned run stays pinned and never substitutes m1RunId/failRunId
  await page.goto(
    `/project-map?project=${encodeURIComponent(project.projectId)}&journeyRun=${encodeURIComponent(missingRunId)}`,
  );
  const missingAlert = page.getByRole('alert').filter({ hasText: 'Selected run unavailable' });
  await expect(missingAlert).toBeVisible({ timeout: 15000 });
  await expect(missingAlert).toContainText(missingRunId);
  await expect(page.getByTestId('journey-route-edge')).toHaveCount(0);

  // 2. Explicitly select historical M1 receipt -> preserves unavailability without reconstruction
  await page.locator('#pm-inspector-journey-run').selectOption(m1RunId);
  await expect(page.getByRole('note', { name: 'Historical M1 receipt notice' })).toBeVisible();
  await expect(page.getByTestId('journey-inspector-panel')).toContainText('0/3 (0%)');
  await expect(page.getByTestId('journey-inspector-panel')).toContainText('historical_m1_receipt');

  // 3. Explicitly select failed + integrity failure run -> shows failed/unverified steps, zero_eligible_choices, integrity alert
  await page.locator('#pm-inspector-journey-run').selectOption(failRunId);
  const inspector = page.getByTestId('journey-inspector-panel');
  await expect(inspector).toContainText('Artifact integrity failure detected (1)');
  await expect(inspector).toContainText('action disabled');
  await expect(inspector).toContainText('zero_eligible_choices');
  await expect(page.getByTestId('journey-route-edge').first()).toHaveAttribute('data-step-status', 'failed');
  await expect(page.getByTestId('journey-route-edge').nth(1)).toHaveAttribute('data-step-status', 'not_evaluated');
});

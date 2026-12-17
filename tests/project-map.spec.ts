import { expect, test, type Page } from '@playwright/test';

const routes = ['index', 'products', 'product-detail', 'cart', 'checkout'];
const htmlFiles = routes.map((route, index) => ({
  name: `${route}.html`,
  mimeType: 'text/html',
  buffer: Buffer.from(`<!doctype html><html lang="en"><title>${route}</title><main><h1>${route}</h1>
    <a href="${routes[(index + 1) % routes.length]}.html">Next page</a>
    <button style="width:18px;height:18px">Go</button></main></html>`),
}));

async function importPages(page: Page, name: string) {
  await page.goto('/project-map');
  const importButton = page.getByRole('button', { name: 'Import', exact: true });
  await expect(importButton.or(page.getByLabel('Project name'))).toBeVisible();
  if (await importButton.isVisible()) await importButton.click();
  await page.getByLabel('Project name').fill(name);
  await page.getByLabel('HTML files').setInputFiles(htmlFiles);
  const imported = page.waitForResponse((res) => res.url().endsWith('/api/projects') && res.request().method() === 'POST');
  await page.getByRole('button', { name: 'Import project', exact: true }).click();
  const response = await imported;
  expect(response.status()).toBe(201);
  const project = await response.json();
  await expect(page).toHaveURL(new RegExp(`project=${project.projectId}`));
  await expect(page.getByRole('button', { name: 'Run Audit', exact: true })).toBeVisible();
  return project as { projectId: string; graph: { pages: unknown[] } };
}

async function assertNoDocumentOverflow(page: Page) {
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
}

test('imports five pages, reconnects after reload, and shows only recorded audit evidence', async ({ page }) => {
  const { projectId, graph } = await importPages(page, 'Five-page Project Map verification');
  expect(graph.pages).toHaveLength(5);
  await expect(page.getByText('No page audit evidence has been recorded.')).toBeVisible();

  const queuedResponse = page.waitForResponse((res) => res.url().endsWith(`/${projectId}/jobs`) && res.status() === 202);
  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
  const queued = await (await queuedResponse).json();
  expect(queued.job.status).toBe('queued');
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`job=${queued.job.jobId}`));
  await expect(page.getByText(/Audit (queued|running|completed)/)).toBeVisible();
  await expect(page.getByText('Audit completed · 5/5 pages audited')).toBeVisible({ timeout: 65000 });
  const result = await page.request.get(`/api/projects/${projectId}/jobs/${queued.job.jobId}`);
  expect((await result.json()).job.jobId).toBe(queued.job.jobId);

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: '/Users/mysteriouz/.gemini/antigravity/brain/68059eaf-99b8-4c2b-b068-e2e9993a370f/track-a-screenshots/track-a-desktop-1440x900.png',
    fullPage: false,
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({
    path: '/Users/mysteriouz/.gemini/antigravity/brain/68059eaf-99b8-4c2b-b068-e2e9993a370f/track-a-screenshots/track-a-desktop-1280x800.png',
    fullPage: false,
  });

  const evidence = page.getByRole('region', { name: 'Page audit evidence' });
  await expect(evidence.locator('details')).toHaveCount(36);
  const headings = evidence.locator('details').filter({ hasText: 'Heading Hierarchy' });
  await expect(headings.locator('summary')).toContainText('Not evaluated');
  await headings.locator('summary').click();
  await expect(headings).toContainText('No comparable heading transition');
  await headings.locator('summary').click();
  const reflow = evidence.locator('details').filter({ hasText: 'Mobile Reflow (320px)' });
  await reflow.locator('summary').click();
  await expect(reflow).toContainText('320×640 · completed');
  await expect(reflow).not.toContainText('1280×800');
  await reflow.locator('summary').click();
  const targets = evidence.locator('details').filter({ hasText: 'Target Size' });
  await targets.locator('summary').click();
  await expect(targets).toContainText('1280×800 · completed');
  await expect(targets).toContainText('320×640 · completed');
  await targets.locator('summary').click();
  await expect(page.getByText('No project findings are recorded for this page.')).toBeVisible();
  await expect(page.getByText(/prototype|simulated/i)).toHaveCount(0);
  const inspector = page.getByRole('complementary', { name: 'Selected page detail and issue inspector' });
  await expect(inspector.getByRole('heading', { name: 'index' })).toBeVisible();
  let bounds = await inspector.boundingBox();
  expect(bounds?.x).toBeGreaterThan(700);
  const initialInspectorWidth = bounds!.width;
  const splitter = page.getByRole('separator', { name: 'Resize inspector panel' });
  await splitter.focus();
  await splitter.press('ArrowLeft');
  await expect.poll(async () => (await inspector.boundingBox())?.width).toBeGreaterThan(initialInspectorWidth);
  await page.getByRole('button', { name: 'Hide inspector panel' }).click();
  await expect(inspector).toHaveCount(0);
  await page.getByRole('button', { name: 'Show inspector panel' }).click();
  await page.getByRole('button', { name: 'checkout · /checkout.html' }).click();
  await expect(inspector.getByRole('heading', { name: 'checkout' })).toBeVisible();
  await expect(evidence.locator('details')).toHaveCount(36);
  await page.getByRole('button', { name: 'index · /index.html' }).click();
  await assertNoDocumentOverflow(page);
  await page.screenshot({ path: test.info().outputPath('desktop.png'), fullPage: true });

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 840 });
    await assertNoDocumentOverflow(page);
    await page.screenshot({ path: test.info().outputPath(`mobile-graph-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await expect(page.getByRole('table')).toBeVisible();
    await assertNoDocumentOverflow(page);
    await expect(inspector.getByRole('heading', { name: 'index' })).toBeVisible();
    bounds = await inspector.boundingBox();
    expect(bounds?.width).toBeLessThanOrEqual(width);
    await page.screenshot({ path: test.info().outputPath(`mobile-${width}.png`), fullPage: true });
    await page.getByRole('button', { name: 'Graph', exact: true }).click();
  }
  await page.reload();
  await expect(page.getByText('Audit completed · 5/5 pages audited')).toBeVisible();
  await expect(evidence.locator('details')).toHaveCount(36);
  await reflow.locator('summary').click();
  await expect(reflow).toContainText('320×640 · completed');
  await expect(reflow).not.toContainText('1280×800');
  await expect(headings.locator('summary')).toContainText('Not evaluated');
});

test('cancels an audit, then starts a fresh job when retrying', async ({ page }) => {
  const { projectId } = await importPages(page, 'Cancellation verification');
  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();

  const cancelResponse = page.waitForResponse((res) => res.url().endsWith('/cancel') && res.ok());
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const cancelled = await (await cancelResponse).json();
  await expect(page.getByText(/Audit cancelled · \d+\/5 completed · \d+ cancelled/)).toBeVisible({ timeout: 55000 });
  await expect(page.getByText(/Audit cancelled.*100%/)).toHaveCount(0);

  const retryResponse = page.waitForResponse((res) => res.url().endsWith(`/${projectId}/jobs`) && res.status() === 202);
  await page.getByRole('button', { name: 'Retry Audit', exact: true }).click();
  const retried = await (await retryResponse).json();
  expect(retried.job.jobId).not.toBe(cancelled.job.jobId);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByText(/Audit cancelled · \d+\/5 completed · \d+ cancelled/)).toBeVisible({ timeout: 55000 });
  await expect(page.getByText(/Audit cancelled.*100%/)).toHaveCount(0);
});

test('offers a real retry after a workspace request fails', async ({ page }) => {
  const { projectId } = await importPages(page, 'Workspace error verification');
  let failGraph = true;
  await page.route(`**/api/projects/${projectId}/graph`, (route) => {
    if (failGraph) {
      return route.fulfill({
        status: 503,
        json: { error: { code: 'internal_error', message: 'Workspace temporarily unavailable.' } },
      });
    }
    return route.continue();
  });
  await page.reload();
  await expect(page.getByText('Workspace temporarily unavailable.')).toBeVisible();
  failGraph = false;
  await page.getByRole('button', { name: 'Retry workspace load' }).click();
  await expect(page.getByRole('button', { name: 'Run Audit', exact: true })).toBeVisible();
});

test('tracks two tabs independently across reloads via URL project and job params', async ({ context, page }) => {
  const { projectId } = await importPages(page, 'Two-tab job isolation');
  const workspaceRes = await page.request.get(`/api/projects/${projectId}`);
  const workspaceJson = await workspaceRes.json();
  const revisionId = workspaceJson.project.revision.revisionId as string;

  const jobARes = await page.request.post(`/api/projects/${projectId}/jobs`, {
    data: { revisionId, idempotencyKey: 'e2e_two_tab_job_a_0001' },
  });
  expect(jobARes.status()).toBe(202);
  const jobA = (await jobARes.json()).job.jobId as string;

  const jobBRes = await page.request.post(`/api/projects/${projectId}/jobs`, {
    data: { revisionId, idempotencyKey: 'e2e_two_tab_job_b_0002' },
  });
  expect(jobBRes.status()).toBe(202);
  const jobB = (await jobBRes.json()).job.jobId as string;
  expect(jobA).not.toBe(jobB);

  const tab2 = await context.newPage();
  await page.goto(`/project-map?project=${encodeURIComponent(projectId)}&job=${encodeURIComponent(jobA)}`);
  await tab2.goto(`/project-map?project=${encodeURIComponent(projectId)}&job=${encodeURIComponent(jobB)}`);

  await expect(page.getByText(new RegExp(jobA.slice(0, 14)))).toBeVisible();
  await expect(tab2.getByText(new RegExp(jobB.slice(0, 14)))).toBeVisible();

  await page.reload();
  await tab2.reload();
  await expect(page).toHaveURL(new RegExp(`job=${jobA}`));
  await expect(tab2).toHaveURL(new RegExp(`job=${jobB}`));
  await expect(page.getByText(new RegExp(jobA.slice(0, 14)))).toBeVisible();
  await expect(tab2.getByText(new RegExp(jobB.slice(0, 14)))).toBeVisible();

  await page.request.post(`/api/projects/${projectId}/jobs/${jobA}/cancel`);
  await page.request.post(`/api/projects/${projectId}/jobs/${jobB}/cancel`);
  await tab2.close();
});

test('discards out-of-order polls, skips redundant mid-run workspace refetches (M1), and clears stale errors on refresh (L1)', async ({ page }) => {
  const { projectId } = await importPages(page, 'Out-of-order and M1 polling');
  const baseWorkspace = (await (await page.request.get(`/api/projects/${projectId}`)).json()).project;
  const pageIds = (baseWorkspace.graph.pages as { pageId: string }[]).map((p) => p.pageId);

  // L1: First Run Audit attempt fails 500 -> error shown -> Refresh project clears error
  await page.route(
    `**/api/projects/${projectId}/jobs`,
    async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill({
          status: 500,
          json: { error: { code: 'internal_error', message: 'Simulated job submission failure.' } },
        });
        return;
      }
      await route.continue();
    },
    { times: 1 }
  );

  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
  await expect(page.getByText('Simulated job submission failure.')).toBeVisible();
  await page.getByRole('button', { name: 'Refresh project', exact: true }).click();
  await expect(page.getByText('Simulated job submission failure.')).toHaveCount(0);

  // M1 + Out-of-order polling
  const makeSyntheticJob = (
    status: 'running' | 'cancelled',
    finishedCount: number
  ) => ({
    job: {
      schemaVersion: baseWorkspace.schemaVersion,
      ownership: { projectId, ownerId: 'usr_e2e' },
      jobId: 'job_ooo_sync_1',
      mode: 'full_project_audit',
      scope: { targetType: 'project', pageIds, journeyIds: [] },
      status,
      lockedRevisionId: baseWorkspace.revision.revisionId,
      idempotencyKey: 'e2e_ooo_sync_key_0001',
      createdAt: '2026-12-17T00:00:00.000Z',
      cancellationRequestedAt: status === 'cancelled' ? '2026-12-17T00:00:03.000Z' : undefined,
      tasks: [],
      coverage: { totalTasks: pageIds.length, completedTasks: finishedCount, failedTasks: 0 },
    },
    progress: {
      totalPages: pageIds.length,
      finishedPages: finishedCount,
      percent: Math.round((finishedCount / pageIds.length) * 100),
    },
    pages: pageIds.map((pid, idx) => ({
      pageId: pid,
      status:
        idx < finishedCount
          ? 'completed'
          : status === 'cancelled'
            ? 'cancelled'
            : 'running',
      attemptCount: idx < finishedCount ? 1 : 0,
    })),
    location: `/api/projects/${projectId}/jobs/job_ooo_sync_1`,
  });

  let pollTick = 0;
  let workspaceGetCount = 0;
  await page.route(`**/api/projects/${projectId}`, async (route) => {
    if (route.request().method() === 'GET') workspaceGetCount += 1;
    await route.continue();
  });
  await page.route(`**/api/projects/${projectId}/jobs`, async (route) => {
    if (route.request().method() === 'POST') {
      await route.fulfill({ status: 202, json: makeSyntheticJob('running', 2) });
      return;
    }
    await route.continue();
  });
  await page.route(`**/api/projects/${projectId}/jobs/job_ooo_sync_1`, async (route) => {
    pollTick += 1;
    if (pollTick === 1) {
      // Out-of-order regressing poll (1/5 < 2/5) must be ignored
      await route.fulfill({ status: 200, json: makeSyntheticJob('running', 1) });
      return;
    }
    if (pollTick === 2) {
      await route.fulfill({ status: 200, json: makeSyntheticJob('cancelled', 2) });
      return;
    }
    // Late stale running poll must not overwrite cancelled state
    await route.fulfill({ status: 200, json: makeSyntheticJob('running', 4) });
  });

  workspaceGetCount = 0;
  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
  await expect(page.getByText(/Audit running · 2\/5 completed/)).toBeVisible();
  // Mid-run poll tick #1 returns 1/5 -> ignored, zero mid-run workspace GETs
  await page.waitForTimeout(1300);
  expect(workspaceGetCount).toBe(0);
  await expect(page.getByText(/Audit running · 1\/5 completed/)).toHaveCount(0);

  // Poll tick #2 transitions to cancelled
  await expect(page.getByText(/Audit cancelled · 2\/5 completed · 3 cancelled/)).toBeVisible({ timeout: 5000 });
  // Only 1 final workspace snapshot sync may occur on terminal transition
  expect(workspaceGetCount).toBeLessThanOrEqual(1);
});

test('shows Retained previous result banner when selected halted run has prior page evidence', async ({ page }) => {
  const { projectId } = await importPages(page, 'Retained evidence verification');
  const workspace = (await (await page.request.get(`/api/projects/${projectId}`)).json()).project;
  const firstPageId = workspace.graph.pages[0].pageId as string;

  const syntheticEvidence = [
    {
      schemaVersion: workspace.schemaVersion,
      ownership: { projectId, ownerId: 'usr_e2e' },
      evidenceId: 'ev_prior_1',
      metricId: 'M-CONTRAST-01',
      pageId: firstPageId,
      scope: 'page_local',
      status: 'passed',
      applicability: 'applicable',
      confidence: 0.95,
      summary: 'Prior text contrast passed.',
      provenance: {
        detector: 'dom_rule',
        recordedAt: '2026-12-16T10:00:00.000Z',
        revisionId: workspace.revision.revisionId,
      },
    },
  ];
  const failedJob = {
    schemaVersion: workspace.schemaVersion,
    ownership: { projectId, ownerId: 'usr_e2e' },
    jobId: 'job_failed_prior_1',
    mode: 'full_project_audit',
    scope: { targetType: 'project', pageIds: [firstPageId], journeyIds: [] },
    status: 'failed',
    lockedRevisionId: workspace.revision.revisionId,
    idempotencyKey: 'e2e_retained_evidence_0001',
    createdAt: '2026-12-17T00:00:00.000Z',
    completedAt: '2026-12-17T00:00:10.000Z',
    tasks: [],
    coverage: { totalTasks: 1, completedTasks: 0, failedTasks: 1 },
  };

  await page.route(`**/api/projects/${projectId}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({
      status: 200,
      json: {
        project: {
          ...workspace,
          evidence: syntheticEvidence,
          jobs: [failedJob],
        },
      },
    });
  });
  await page.route(`**/api/projects/${projectId}/jobs/job_failed_prior_1`, async (route) => {
    await route.fulfill({
      status: 200,
      json: {
        job: failedJob,
        progress: { totalPages: 1, finishedPages: 1, percent: 100 },
        pages: [{ pageId: firstPageId, status: 'failed', attemptCount: 1 }],
      },
    });
  });

  await page.reload();
  const notice = page.getByRole('note', { name: 'Retained previous run evidence notice' });
  await expect(notice).toBeVisible();
  await expect(notice).toContainText('Retained previous result');
  await expect(notice).toContainText('2026-12-16 10:00:00');
});

test('renders 20-page dense graph with aggregated edges, list filtering, and zero mobile overflow (M2)', async ({ page }) => {
  const { projectId } = await importPages(page, 'Dense 20-page scaling');
  const workspace = (await (await page.request.get(`/api/projects/${projectId}`)).json()).project;
  const tplPage = workspace.graph.pages[0];
  const tplEdge = {
    edgeId: 'ed_tpl',
    fromNodeId: tplPage.pageId,
    toNodeId: tplPage.pageId,
    targetKind: 'internal_page',
    actionLabel: 'Browse Catalog',
    sourceSelector: 'nav a',
    hrefOrAction: '/page-1',
    prerequisites: [],
    discoveryStatus: 'statically_discovered',
    verificationStatus: 'verified_reachable',
    provenance: {
      detector: 'dom_rule',
      recordedAt: '2026-12-17T00:00:00.000Z',
      revisionId: workspace.revision.revisionId,
    },
  };

  const densePages = Array.from({ length: 20 }, (_, i) => ({
    ...tplPage,
    pageId: `page_dense_${i}`,
    routePath: `/route-${i}`,
    canonicalFilename: `route-${i}.html`,
    title: `Dense Page ${i}`,
  }));
  const denseEdges = [
    // Duplicate x3 internal links from page 0 -> page 1
    { ...tplEdge, edgeId: 'e_d1', fromNodeId: 'page_dense_0', toNodeId: 'page_dense_1', actionLabel: 'Catalog' },
    { ...tplEdge, edgeId: 'e_d2', fromNodeId: 'page_dense_0', toNodeId: 'page_dense_1', actionLabel: 'Shop All' },
    { ...tplEdge, edgeId: 'e_d3', fromNodeId: 'page_dense_0', toNodeId: 'page_dense_1', actionLabel: 'Featured' },
    // Missing target + external + self links
    { ...tplEdge, edgeId: 'e_miss', fromNodeId: 'page_dense_0', toNodeId: 'missing_promo', targetKind: 'missing_target', verificationStatus: 'confirmed_dead_end', actionLabel: 'Promo 404' },
    { ...tplEdge, edgeId: 'e_ext', fromNodeId: 'page_dense_0', toNodeId: 'ext_site', targetKind: 'external_url', verificationStatus: 'external_unchecked', actionLabel: 'Terms PDF' },
    { ...tplEdge, edgeId: 'e_self', fromNodeId: 'page_dense_0', toNodeId: 'page_dense_0', targetKind: 'internal_page', actionLabel: 'Skip to main' },
    ...Array.from({ length: 18 }, (_, i) => ({
      ...tplEdge,
      edgeId: `e_chain_${i}`,
      fromNodeId: `page_dense_${i + 1}`,
      toNodeId: `page_dense_${(i + 2) % 20}`,
      actionLabel: `Next ${i + 2}`,
    })),
  ];

  const denseGraph = { ...workspace.graph, pages: densePages, edges: denseEdges };

  await page.route(`**/api/projects/${projectId}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({
      status: 200,
      json: { project: { ...workspace, graph: denseGraph } },
    });
  });
  await page.route(`**/api/projects/${projectId}/graph`, async (route) => {
    await route.fulfill({ status: 200, json: { graph: denseGraph } });
  });

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.reload();

  await expect(page.locator('#pm-page-jump')).toBeVisible();
  await expect(page.getByText(/Catalog ×3/)).toBeVisible();
  await page.screenshot({
    path: '/Users/mysteriouz/.gemini/antigravity/brain/68059eaf-99b8-4c2b-b068-e2e9993a370f/track-a-screenshots/track-a-dense-20p-1440x900.png',
    fullPage: false,
  });

  await page.getByRole('button', { name: 'List', exact: true }).click();
  await page.getByLabel('Filter pages by title or route').fill('Dense Page 17');
  await expect(page.getByText('1 page', { exact: true })).toBeVisible();

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 840 });
    await assertNoDocumentOverflow(page);
  }
});

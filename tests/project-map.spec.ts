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
  await expect(importButton.or(page.getByLabel('Project name'))).toBeVisible({ timeout: 15000 });
  if (await importButton.isVisible()) await importButton.click();
  await page.getByLabel('Project name').fill(name);
  await page.getByLabel('HTML files').setInputFiles(htmlFiles);
  const imported = page.waitForResponse(
    (res) => res.url().endsWith('/api/projects') && res.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Import project', exact: true }).click();
  const response = await imported;
  expect(response.status()).toBe(201);
  const project = await response.json();
  await expect(page).toHaveURL(new RegExp(`project=${project.projectId}`));
  await expect(page.getByRole('button', { name: 'Run Audit', exact: true })).toBeVisible();
  return project as {
    projectId: string;
    revision: { revisionId: string };
    graph: { pages: { pageId: string; routePath: string }[] };
  };
}

async function assertNoDocumentOverflow(page: Page) {
  await expect
    .poll(() =>
      page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)
    )
    .toBe(true);
}

test('imports five pages, displays verified provenance and viewport measurements, reconnects after reload', async ({
  page,
}) => {
  const { projectId, revision, graph } = await importPages(
    page,
    'Five-page Project Map verification'
  );
  expect(graph.pages).toHaveLength(5);
  await expect(page.getByText('No page audit evidence has been recorded.')).toBeVisible();

  const queuedResponse = page.waitForResponse(
    (res) => res.url().endsWith(`/${projectId}/jobs`) && res.status() === 202
  );
  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
  const queued = await (await queuedResponse).json();
  expect(queued.job.status).toBe('queued');
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  await page.reload();
  await expect(page).toHaveURL(new RegExp(`job=${queued.job.jobId}`));
  await expect(page.getByText(/Audit (queued|running|completed)/)).toBeVisible();
  await expect(page.getByText('Audit completed · 5/5 pages audited')).toBeVisible({
    timeout: 65000,
  });

  const currentProv = page.getByRole('note', { name: 'Current job result provenance' });
  await expect(currentProv).toBeVisible();
  await expect(currentProv).toContainText('Current result');
  await expect(currentProv).toContainText(queued.job.jobId.slice(0, 14));
  await expect(currentProv).toContainText(revision.revisionId);
  await expect(currentProv).toContainText('UTC');

  await page.setViewportSize({ width: 1440, height: 900 });
  await page.screenshot({
    path: test.info().outputPath('track-b-desktop-1440x900.png'),
    fullPage: false,
  });
  await page.setViewportSize({ width: 1280, height: 800 });
  await page.screenshot({
    path: test.info().outputPath('track-b-desktop-1280x800.png'),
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

  const inspector = page.getByRole('complementary', {
    name: 'Selected page detail and issue inspector',
  });
  await expect(inspector.getByRole('heading', { name: 'index' })).toBeVisible();
  let bounds = await inspector.boundingBox();
  expect(bounds?.x).toBeGreaterThan(700);
  const initialInspectorWidth = bounds!.width;
  const splitter = page.getByRole('separator', { name: 'Resize inspector panel' });
  await splitter.focus();
  await splitter.press('ArrowLeft');
  await expect
    .poll(async () => (await inspector.boundingBox())?.width)
    .toBeGreaterThan(initialInspectorWidth);
  await page.getByRole('button', { name: 'Hide inspector panel' }).click();
  await expect(inspector).toHaveCount(0);
  await page.getByRole('button', { name: 'Show inspector panel' }).click();
  await page.getByRole('button', { name: 'checkout · /checkout.html' }).click();
  await expect(inspector.getByRole('heading', { name: 'checkout' })).toBeVisible();
  await expect(evidence.locator('details')).toHaveCount(36);
  await page.getByRole('button', { name: 'index · /index.html' }).click();
  await assertNoDocumentOverflow(page);

  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 840 });
    await assertNoDocumentOverflow(page);
    await page.getByRole('button', { name: 'List', exact: true }).click();
    await expect(page.getByRole('table')).toBeVisible();
    await assertNoDocumentOverflow(page);
    await expect(inspector.getByRole('heading', { name: 'index' })).toBeVisible();
    bounds = await inspector.boundingBox();
    expect(bounds?.width).toBeLessThanOrEqual(width);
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

test('shows an advisory worker delay and keeps technical details in the Developer Drawer', async ({ page }) => {
  const { projectId, graph } = await importPages(page, 'Worker availability indicator');
  const badge = page.getByLabel('Audit worker status');
  await expect(badge).toHaveText('Audit worker ready');
  const request = page.waitForResponse((res) => res.url().endsWith(`/${projectId}/jobs`) && res.status() === 202);
  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
  const queued = await (await request).json();

  let showDelay = true;
  await page.route(`**/api/projects/${projectId}/jobs/${queued.job.jobId}`, async (route) => {
    if (!showDelay) return route.continue();
    const at = queued.job.createdAt;
    await route.fulfill({ json: {
      ...queued,
      worker: {
        status: 'unavailable', reason: 'heartbeat_stale', phase: 'processing',
        startedAt: at, lastHeartbeatAt: at, lastProbeAt: at, lastSuccessfulProbeAt: at,
      },
      diagnostics: {
        code: 'page_attempt_stalled', stalled: true, lastProgressAt: at,
        pageId: graph.pages[0].pageId, pollAfterMs: 5000,
      },
    } });
  });

  await expect(badge).toHaveText('Audit is taking longer than expected');
  await expect(page.getByText('heartbeat_stale', { exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Dev', exact: true }).click();
  const drawer = page.getByRole('region', { name: 'Worker diagnostics' });
  await expect(drawer).toContainText('heartbeat_stale');
  await expect(drawer).toContainText('page_attempt_stalled');
  await expect(drawer).toContainText('Last heartbeat');
  await expect(drawer).toContainText(graph.pages[0].pageId);
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();
  for (const width of [320, 390]) {
    await page.setViewportSize({ width, height: 840 });
    await assertNoDocumentOverflow(page);
  }

  showDelay = false;
  await expect(page.getByText('Audit completed · 5/5 pages audited')).toBeVisible({ timeout: 65000 });
  await expect(badge).toHaveText('Audit worker ready');
  await expect(drawer).not.toContainText('page_attempt_stalled');
});

test('handles 409 active_job_conflict across two tabs, cancels cleanly, and creates a fresh job on retry', async ({
  context,
  page,
}) => {
  const { projectId } = await importPages(page, 'One-active-audit conflict verification');

  // Open a second tab BEFORE starting so both show "Run Audit"
  const tab2 = await context.newPage();
  await tab2.goto(`/project-map?project=${encodeURIComponent(projectId)}`);
  await expect(tab2.getByRole('button', { name: 'Run Audit', exact: true })).toBeVisible();

  // Tab 1 starts an audit (202)
  const submit1Promise = page.waitForResponse(
    (res) => res.url().endsWith(`/${projectId}/jobs`) && res.request().method() === 'POST'
  );
  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
  const submit1 = await submit1Promise;
  expect(submit1.status()).toBe(202);
  const job1 = (await submit1.json()).job.jobId as string;
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();

  // Tab 2 attempts a competing Run Audit -> receives 409 active_job_conflict -> attaches to job1
  const conflictPromise = tab2.waitForResponse(
    (res) => res.url().endsWith(`/${projectId}/jobs`) && res.request().method() === 'POST'
  );
  await tab2.getByRole('button', { name: 'Run Audit', exact: true }).click();
  const conflictRes = await conflictPromise;
  expect(conflictRes.status()).toBe(409);
  const conflictBody = await conflictRes.json();
  expect(conflictBody.error.code).toBe('active_job_conflict');
  expect(conflictBody.error.activeJobId).toBe(job1);

  await expect(tab2).toHaveURL(new RegExp(`job=${job1}`));
  const conflictBanner = tab2.getByRole('status', {
    name: 'Active job conflict attached notice',
  });
  await expect(conflictBanner).toBeVisible();
  await expect(conflictBanner).toContainText('No new audit was created');
  await expect(conflictBanner).toContainText('full project (5 pages)');
  await expect(tab2.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();

  // Cancel via Tab 1 (verify never shows 100%)
  const cancelResponse = page.waitForResponse(
    (res) => res.url().endsWith('/cancel') && res.ok()
  );
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  const cancelled = await (await cancelResponse).json();
  expect(cancelled.job.jobId).toBe(job1);
  await expect(
    page.getByText(/Audit cancelled · \d+\/5 completed · \d+ cancelled/)
  ).toBeVisible({ timeout: 55000 });
  await expect(page.getByText(/Audit cancelled.*100%/)).toHaveCount(0);
  await expect(
    tab2.getByText(/Audit cancelled · \d+\/5 completed · \d+ cancelled/)
  ).toBeVisible({ timeout: 10000 });

  // Clean retry creates a brand-new job ID
  const retryResponse = page.waitForResponse(
    (res) => res.url().endsWith(`/${projectId}/jobs`) && res.status() === 202
  );
  await page.getByRole('button', { name: 'Retry Audit', exact: true }).click();
  const retried = await (await retryResponse).json();
  expect(retried.job.jobId).not.toBe(job1);

  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(
    page.getByText(/Audit cancelled · \d+\/5 completed · \d+ cancelled/)
  ).toBeVisible({ timeout: 55000 });
  await tab2.close();
});

test('distinguishes current, archived, and retained previous evidence and preserves two-tab selection across reloads', async ({
  context,
  page,
}) => {
  const { projectId, revision, graph } = await importPages(
    page,
    'Provenance and two-tab selection'
  );
  const indexPage = graph.pages.find((p) => p.routePath.includes('index')) ?? graph.pages[0];

  // Job 1: full 5-page audit
  const job1Res = await page.request.post(`/api/projects/${projectId}/jobs`, {
    data: {
      revisionId: revision.revisionId,
      idempotencyKey: 'e2e_prov_full_job_1',
    },
  });
  expect(job1Res.status()).toBe(202);
  const job1 = (await job1Res.json()).job.jobId as string;

  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/projects/${projectId}/jobs/${job1}`)).json()).job
          .status,
      { timeout: 65000 }
    )
    .toBe('completed');

  // Job 2: selected-page rerun on index ONLY
  const job2Res = await page.request.post(`/api/projects/${projectId}/jobs`, {
    data: {
      revisionId: revision.revisionId,
      idempotencyKey: 'e2e_prov_selected_job_2',
      pageIds: [indexPage.pageId],
    },
  });
  expect(job2Res.status()).toBe(202);
  const job2 = (await job2Res.json()).job.jobId as string;
  expect(job2).not.toBe(job1);

  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/projects/${projectId}/jobs/${job2}`)).json()).job
          .status,
      { timeout: 45000 }
    )
    .toBe('completed');

  // Tab 1 pinned to older full job1
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto(
    `/project-map?project=${encodeURIComponent(projectId)}&job=${encodeURIComponent(job1)}`
  );
  const archivedNote = page.getByRole('note', { name: 'Archived job result notice' });
  await expect(archivedNote).toBeVisible();
  await expect(archivedNote).toContainText('Archived result');
  await expect(archivedNote).toContainText(job1.slice(0, 14));
  await expect(archivedNote).toContainText(revision.revisionId);
  await expect(archivedNote).toContainText('UTC');
  await expect(archivedNote).toContainText(job2.slice(0, 14));
  await expect(archivedNote.getByRole('button', { name: 'Switch to latest run' })).toBeVisible();
  await expect(
    page.getByRole('region', { name: 'Page audit evidence' }).locator('details')
  ).toHaveCount(36);
  await page.screenshot({
    path: test.info().outputPath('track-b-archived-1440x900.png'),
    fullPage: false,
  });

  // Tab 2 pinned to newer selected-page job2
  const tab2 = await context.newPage();
  await tab2.setViewportSize({ width: 1440, height: 900 });
  await tab2.goto(
    `/project-map?project=${encodeURIComponent(projectId)}&job=${encodeURIComponent(job2)}`
  );
  const currentNote2 = tab2.getByRole('note', { name: 'Current job result provenance' });
  await expect(currentNote2).toBeVisible();
  await expect(currentNote2).toContainText(job2.slice(0, 14));
  await expect(currentNote2).toContainText(revision.revisionId);

  // Switch Tab 2 to out-of-scope page (products) -> shows Retained previous result from job1
  await tab2.getByRole('button', { name: 'products · /products.html' }).click();
  const retainedNote = tab2.getByRole('note', { name: 'Retained previous run evidence notice' });
  await expect(retainedNote).toBeVisible();
  await expect(retainedNote).toContainText('Retained previous result');
  await expect(retainedNote).toContainText('not in scope');
  await expect(retainedNote).toContainText(job1.slice(0, 14));
  await expect(retainedNote).toContainText(revision.revisionId);
  await expect(retainedNote).toContainText('UTC');
  await expect(retainedNote.getByRole('button', { name: 'Open source job' })).toBeVisible();
  const retainedEvidenceRegion = tab2.getByRole('region', { name: 'Page audit evidence' });
  await expect(retainedEvidenceRegion.locator('details')).toHaveCount(36);
  await expect(retainedEvidenceRegion).toContainText('Target Size');
  await expect(retainedEvidenceRegion).toContainText('Ergonomic Touch Target (44px)');
  await expect(retainedEvidenceRegion.getByText('ergonomic-target-advisory')).toHaveCount(0);
  await tab2.screenshot({
    path: test.info().outputPath('track-b-provenance-1440x900.png'),
    fullPage: false,
  });

  // Reload both tabs and verify explicit job selections remain isolated
  await page.reload();
  await tab2.reload();
  await expect(page).toHaveURL(new RegExp(`job=${job1}`));
  await expect(tab2).toHaveURL(new RegExp(`job=${job2}`));
  await expect(page.getByRole('note', { name: 'Archived job result notice' })).toBeVisible();
  await expect(tab2.getByRole('note', { name: 'Current job result provenance' })).toBeVisible();
  await tab2.close();
});

test('offers a real retry after a workspace request fails', async ({ page }) => {
  const { projectId } = await importPages(page, 'Workspace error verification');
  let failGraph = true;
  await page.route(`**/api/projects/${projectId}/graph`, (route) => {
    if (failGraph) {
      return route.fulfill({
        status: 503,
        json: {
          error: { code: 'internal_error', message: 'Workspace temporarily unavailable.' },
        },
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

test('recovers a lost submit response and ignores a job link from another project', async ({ page }) => {
  const { projectId } = await importPages(page, 'Lost submit response');
  let submissions = 0;
  let acceptedJobId: string | undefined;
  await page.route(`**/api/projects/${projectId}/jobs`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    submissions++;
    const accepted = await route.fetch();
    expect(accepted.status()).toBe(202);
    acceptedJobId = (await accepted.json()).job.jobId;
    // Simulate outage blocking both the submit reply and the immediate recovery probe
    await page.route(`**/api/projects/${projectId}`, (wsRoute) => {
      if (wsRoute.request().method() === 'GET') {
        return wsRoute.fulfill({ status: 503, json: { error: { code: 'internal_error', message: 'Temporary outage.' } } });
      }
      return wsRoute.continue();
    }, { times: 1 });
    await route.fulfill({ status: 502, json: { error: { code: 'internal_error', message: 'Audit response was lost.' } } });
  });

  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
  await expect(page.getByText('Audit response was lost.', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Refresh project', exact: true }).click();
  await expect(page.getByText('Audit response was lost.', { exact: true })).toHaveCount(0);
  expect(acceptedJobId).toBeTruthy();
  await expect(page).toHaveURL(new RegExp(`job=${acceptedJobId}`));
  expect(submissions).toBe(1);

  // A queued or running audit may finish during the refresh. Either outcome keeps the same job selected.
  await page.request.post(`/api/projects/${projectId}/jobs/${acceptedJobId}/cancel`);
  const other = await page.request.post('/api/projects', { data: {
    projectName: 'Foreign job owner',
    pages: [{ filename: 'index.html', routePath: '/', html: '<title>Foreign project</title>' }],
  } });
  expect(other.status()).toBe(201);
  const foreign = await other.json();
  const foreignJobResponse = await page.request.post(`/api/projects/${foreign.projectId}/jobs`, { data: {
    revisionId: foreign.revision.revisionId, idempotencyKey: 'foreign-job-scope',
  } });
  expect(foreignJobResponse.status()).toBe(202);
  const foreignJob = await foreignJobResponse.json();
  await page.request.post(foreignJob.cancelUrl);

  await page.goto(`/project-map?project=${projectId}&job=${foreignJob.job.jobId}`);
  await expect(page).toHaveURL(new RegExp(`project=${projectId}&job=${acceptedJobId}`));
  expect(submissions).toBe(1);
});

test('discards out-of-order polls, skips redundant mid-run workspace refetches (M1), and clears stale errors on refresh (L1)', async ({
  page,
}) => {
  const { projectId } = await importPages(page, 'Out-of-order and M1 polling');
  const baseWorkspace = (
    await (await page.request.get(`/api/projects/${projectId}`)).json()
  ).project;
  const pageIds = (baseWorkspace.graph.pages as { pageId: string }[]).map((p) => p.pageId);

  // L1: First Run Audit attempt fails 500 -> error shown -> Refresh project clears error
  await page.route(
    `**/api/projects/${projectId}/jobs`,
    async (route) => {
      if (route.request().method() === 'POST') {
        await route.fulfill({
          status: 500,
          json: {
            error: { code: 'internal_error', message: 'Simulated job submission failure.' },
          },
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
  const makeSyntheticJob = (status: 'running' | 'cancelled', finishedCount: number) => ({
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
      cancellationRequestedAt:
        status === 'cancelled' ? '2026-12-17T00:00:03.000Z' : undefined,
      tasks: [],
      coverage: {
        totalTasks: pageIds.length,
        completedTasks: finishedCount,
        failedTasks: 0,
      },
    },
    jobUrl: `/api/projects/${projectId}/jobs/job_ooo_sync_1`,
    cancelUrl: `/api/projects/${projectId}/jobs/job_ooo_sync_1/cancel`,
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
      await route.fulfill({ status: 200, json: makeSyntheticJob('running', 1) });
      return;
    }
    if (pollTick === 2) {
      await route.fulfill({ status: 200, json: makeSyntheticJob('cancelled', 2) });
      return;
    }
    await route.fulfill({ status: 200, json: makeSyntheticJob('running', 4) });
  });

  workspaceGetCount = 0;
  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
  await expect(page.getByText(/Audit running · 2\/5 completed/)).toBeVisible();
  await page.waitForTimeout(1300);
  expect(workspaceGetCount).toBe(0);
  await expect(page.getByText(/Audit running · 1\/5 completed/)).toHaveCount(0);

  await expect(
    page.getByText(/Audit cancelled · 2\/5 completed · 3 cancelled/)
  ).toBeVisible({ timeout: 5000 });
  expect(workspaceGetCount).toBeLessThanOrEqual(1);
});

for (const pageCount of [20, 50]) {
  test(`renders a ${pageCount}-page dense graph with aggregated edges, list filtering, and zero mobile overflow (M2)`, async ({
    page,
  }) => {
    const { projectId, revision } = await importPages(page, `Dense ${pageCount}-page scaling`);
    const workspace = (
      await (await page.request.get(`/api/projects/${projectId}`)).json()
    ).project;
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
        revisionId: revision.revisionId,
      },
    };

    const densePages = Array.from({ length: pageCount }, (_, i) => ({
      ...tplPage,
      pageId: `page_dense_${i}`,
      routePath: `/route-${i}`,
      canonicalFilename: `route-${i}.html`,
      title: `Dense Page ${i}`,
    }));
    const denseEdges = [
      {
        ...tplEdge,
        edgeId: 'e_d1',
        fromNodeId: 'page_dense_0',
        toNodeId: 'page_dense_1',
        actionLabel: 'Catalog',
      },
      {
        ...tplEdge,
        edgeId: 'e_d2',
        fromNodeId: 'page_dense_0',
        toNodeId: 'page_dense_1',
        actionLabel: 'Shop All',
      },
      {
        ...tplEdge,
        edgeId: 'e_d3',
        fromNodeId: 'page_dense_0',
        toNodeId: 'page_dense_1',
        actionLabel: 'Featured',
      },
      {
        ...tplEdge,
        edgeId: 'e_miss',
        fromNodeId: 'page_dense_0',
        toNodeId: 'missing_promo',
        targetKind: 'missing_target',
        verificationStatus: 'confirmed_dead_end',
        actionLabel: 'Promo 404',
      },
      {
        ...tplEdge,
        edgeId: 'e_ext',
        fromNodeId: 'page_dense_0',
        toNodeId: 'ext_site',
        targetKind: 'external_url',
        verificationStatus: 'external_unchecked',
        actionLabel: 'Terms PDF',
      },
      {
        ...tplEdge,
        edgeId: 'e_self',
        fromNodeId: 'page_dense_0',
        toNodeId: 'page_dense_0',
        targetKind: 'internal_page',
        actionLabel: 'Skip to main',
      },
      ...Array.from({ length: pageCount - 1 }, (_, i) => ({
        ...tplEdge,
        edgeId: `e_chain_${i}`,
        fromNodeId: `page_dense_${i + 1}`,
        toNodeId: `page_dense_${(i + 2) % pageCount}`,
        actionLabel: `Next ${i + 2}`,
      })),
    ];

    if (pageCount === 50) {
      // Keep the target count small and exercise the maximum supported source-link count.
      for (let from = 0; from < pageCount; from++) {
        const existing = from === 0 ? 6 : 1;
        const target = from === 0 ? 2 : (from + 1) % pageCount;
        for (let link = existing; link < 1000; link++) {
          denseEdges.push({
            ...tplEdge, edgeId: `e_bulk_${from}_${link}`, fromNodeId: `page_dense_${from}`,
            toNodeId: `page_dense_${target}`, actionLabel: 'Repeated route',
          });
        }
      }
      expect(denseEdges).toHaveLength(50_000);
    }

    const denseGraph = { ...workspace.graph, pages: densePages, edges: denseEdges };

    await page.route(`**/api/projects/${projectId}`, async (route) => {
      if (route.request().method() !== 'GET') return route.continue();
      await route.fulfill({
        status: 200,
        json: {
          project: { ...workspace, graph: denseGraph },
          auditSelection: {
            revisionId: revision.revisionId,
            activeJobId: null,
            defaultJobId: null,
          },
        },
      });
    });
    await page.route(`**/api/projects/${projectId}/graph`, async (route) => {
      await route.fulfill({ status: 200, json: { graph: denseGraph } });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.reload();

    await expect(page.locator('#pm-page-jump')).toBeVisible();
    await expect(page.getByText(/Catalog ×3/)).toBeVisible();

    await page.getByRole('button', { name: 'List', exact: true }).click();
    const firstRow = page.getByRole('row').filter({ has: page.getByText('Dense Page 0', { exact: true }) });
    const showMore = firstRow.getByRole('button', { name: /more links?$/ });
    await showMore.focus();
    await showMore.press('Enter');
    await expect(firstRow.getByText('Catalog (×3)', { exact: true })).toBeVisible();
    await expect(firstRow.getByText('Promo 404', { exact: true })).toBeVisible();
    await expect(firstRow.getByText('Skip to main', { exact: true })).toBeVisible();
    await expect(firstRow.getByText('Terms PDF', { exact: true })).toBeVisible();
    await firstRow.getByRole('button', { name: 'Show fewer links' }).press('Enter');
    await expect(showMore).toBeFocused();
    await page.getByLabel('Filter pages by title or route').fill('Dense Page 17');
    await expect(page.getByText('1 page', { exact: true })).toBeVisible();

    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 840 });
      await assertNoDocumentOverflow(page);
    }
  });
}

test('H3/M2: refuses to relabel stale job1 evidence under job2 metadata and fetches matching immutable checkpoint', async ({
  page,
}) => {
  const { projectId, revision, graph } = await importPages(
    page,
    'Strict checkpoint evidence binding'
  );
  const firstPage = graph.pages[0];
  const cp1 = {
    jobId: 'job_stale_1',
    revisionId: revision.revisionId,
    completedAt: '2026-12-17T10:00:00.000Z',
  };
  const cp2 = {
    jobId: 'job_newer_2',
    revisionId: revision.revisionId,
    completedAt: '2026-12-17T12:00:00.000Z',
  };

  const baseWs = (await (await page.request.get(`/api/projects/${projectId}`)).json()).project;
  const staleEvidence = [
    {
      schemaVersion: baseWs.schemaVersion,
      ownership: { projectId, ownerId: 'usr_e2e', revisionId: revision.revisionId },
      evidenceId: 'ev_target_size',
      auditCheckpoint: cp1,
      metricId: 'target-size',
      pageId: firstPage.pageId,
      scope: 'page_local',
      status: 'failed',
      applicability: 'applicable',
      confidence: 1,
      measuredSummary: 'STALE_JOB1_EVIDENCE_SHOULD_NOT_SHOW',
      provenance: {
        detector: 'dom_rule',
        recordedAt: cp1.completedAt,
        revisionId: revision.revisionId,
      },
    },
  ];
  const cancelledJob3 = {
    schemaVersion: baseWs.schemaVersion,
    ownership: { projectId, ownerId: 'usr_e2e', revisionId: revision.revisionId },
    jobId: 'job_cancelled_3',
    mode: 'quick_audit',
    scope: { targetType: 'project', pageIds: [firstPage.pageId], journeyIds: [] },
    status: 'cancelled',
    lockedRevisionId: revision.revisionId,
    idempotencyKey: 'e2e_stale_binding_job3',
    createdAt: '2026-12-17T12:05:00.000Z',
    completedAt: '2026-12-17T12:05:10.000Z',
    tasks: [],
    coverage: { totalTasks: 1, completedTasks: 0, failedTasks: 0, skippedTasks: 0 },
  };

  // Workspace graph latestAuditCheckpoint = cp2 while doc.evidence still holds stale cp1 records
  await page.route(`**/api/projects/${projectId}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({
      status: 200,
      json: {
        project: {
          ...baseWs,
          graph: {
            ...baseWs.graph,
            pages: baseWs.graph.pages.map((p: Record<string, unknown>, i: number) =>
              i === 0 ? { ...p, latestAuditCheckpoint: cp2 } : p
            ),
          },
          evidence: staleEvidence,
          jobs: [cancelledJob3],
        },
        auditSelection: {
          revisionId: revision.revisionId,
          activeJobId: null,
          defaultJobId: cancelledJob3.jobId,
        },
      },
    });
  });
  await page.route(`**/api/projects/${projectId}/graph`, async (route) => {
    await route.fulfill({
      status: 200,
      json: {
        graph: {
          ...baseWs.graph,
          pages: baseWs.graph.pages.map((p: Record<string, unknown>, i: number) =>
            i === 0 ? { ...p, latestAuditCheckpoint: cp2 } : p
          ),
        },
      },
    });
  });
  await page.route(`**/api/projects/${projectId}/jobs/${cancelledJob3.jobId}`, async (route) => {
    await route.fulfill({
      status: 200,
      json: {
        job: cancelledJob3,
        progress: { totalPages: 1, finishedPages: 1, percent: 100 },
        pages: [{ pageId: firstPage.pageId, status: 'cancelled', attemptCount: 0 }],
      },
    });
  });

  let failCheckpointFetch = true;
  await page.route(
    `**/api/projects/${projectId}/jobs/${cp2.jobId}/results/${firstPage.pageId}`,
    async (route) => {
      if (failCheckpointFetch) {
        await route.fulfill({
          status: 500,
          json: { error: { code: 'internal_error', message: 'Checkpoint store temporarily unavailable.' } },
        });
        return;
      }
      await route.fulfill({
        status: 200,
        json: {
          pageId: firstPage.pageId,
          summary: {
            totalPassed: 1,
            totalFailed: 0,
            totalNeedsReview: 0,
            totalNotApplicable: 0,
            totalMetrics: 1,
            passRate: 100,
            ux: { passed: 1, total: 1 },
            ui: { passed: 0, total: 0 },
            pillars: [],
            items: [],
            priorityList: [],
          },
          coverage: {
            applicable: 1,
            passed: 1,
            failed: 0,
            needsReview: 0,
            notEvaluated: 0,
            notApplicable: 0,
          },
          checkpoint: cp2,
          evidence: [
            {
              ...staleEvidence[0],
              auditCheckpoint: cp2,
              status: 'passed',
              measuredSummary: 'FRESH_JOB2_CHECKPOINT_EVIDENCE',
              provenance: {
                detector: 'dom_rule',
                recordedAt: cp2.completedAt,
                revisionId: revision.revisionId,
              },
            },
          ],
        },
      });
    }
  );

  await page.reload();
  const evidenceRegion = page.getByRole('region', { name: 'Page audit evidence' });
  await expect(evidenceRegion.getByRole('button', { name: 'Retry page results' })).toBeVisible();
  await expect(page.getByText('STALE_JOB1_EVIDENCE_SHOULD_NOT_SHOW')).toHaveCount(0);

  failCheckpointFetch = false;
  await evidenceRegion.getByRole('button', { name: 'Retry page results' }).click();
  await expect(evidenceRegion).toContainText('Target Size');
  await evidenceRegion.locator('details').first().locator('summary').click();
  await expect(evidenceRegion).toContainText('FRESH_JOB2_CHECKPOINT_EVIDENCE');
  await expect(page.getByText('STALE_JOB1_EVIDENCE_SHOULD_NOT_SHOW')).toHaveCount(0);
});

test('H3/M1: latest overlapping job switch wins even when an earlier switch resolves later', async ({
  page,
}) => {
  const { projectId, revision, graph } = await importPages(
    page,
    'Overlapping job switch ordering'
  );
  const firstPage = graph.pages[0];

  const startAndWait = async (key: string) => {
    const res = await page.request.post(`/api/projects/${projectId}/jobs`, {
      data: { revisionId: revision.revisionId, idempotencyKey: key, pageIds: [firstPage.pageId] },
    });
    expect(res.status()).toBe(202);
    const jobId = (await res.json()).job.jobId as string;
    await expect
      .poll(
        async () =>
          (await (await page.request.get(`/api/projects/${projectId}/jobs/${jobId}`)).json()).job
            .status,
        { timeout: 30000 }
      )
      .toBe('completed');
    return jobId;
  };

  const jobA = await startAndWait('e2e_overlap_job_a');
  const jobB = await startAndWait('e2e_overlap_job_b');
  const jobC = await startAndWait('e2e_overlap_job_c');

  await page.goto(
    `/project-map?project=${encodeURIComponent(projectId)}&job=${encodeURIComponent(jobC)}`
  );
  await expect(page.getByText(new RegExp(jobC.slice(0, 14))).first()).toBeVisible();

  // Delay Job A response by 800ms; Job B returns immediately
  await page.route(`**/api/projects/${projectId}/jobs/${jobA}`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 800));
    await route.continue();
  });

  await page.getByRole('button', { name: 'Dev', exact: true }).click();
  const drawer = page.getByRole('region', { name: 'Project audit details' });
  await drawer.locator('li').filter({ hasText: jobA }).getByRole('button', { name: 'Switch' }).click();
  await page.waitForTimeout(50);
  await drawer.locator('li').filter({ hasText: jobB }).getByRole('button', { name: 'Switch' }).click();

  await expect(page).toHaveURL(new RegExp(`job=${jobB}`));
  await page.waitForTimeout(1000);
  await expect(page).toHaveURL(new RegExp(`job=${jobB}`));
  await expect(page.getByText(new RegExp(jobB.slice(0, 14))).first()).toBeVisible();
});

test('H3/M1: resumes active polling immediately when an attempted job switch fails', async ({
  page,
}) => {
  const { projectId, revision, graph } = await importPages(
    page,
    'Failed job switch resumes polling'
  );
  const firstPage = graph.pages[0];

  const job1Res = await page.request.post(`/api/projects/${projectId}/jobs`, {
    data: { revisionId: revision.revisionId, idempotencyKey: 'e2e_resume_done_1', pageIds: [firstPage.pageId] },
  });
  expect(job1Res.status()).toBe(202);
  const job1 = (await job1Res.json()).job.jobId as string;
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/projects/${projectId}/jobs/${job1}`)).json()).job
          .status,
      { timeout: 30000 }
    )
    .toBe('completed');

  // Reload so Dev drawer already lists job1 before starting job2
  await page.goto(
    `/project-map?project=${encodeURIComponent(projectId)}&job=${encodeURIComponent(job1)}`
  );
  await expect(page.getByText(new RegExp(job1.slice(0, 14))).first()).toBeVisible();

  // Start full 5-page active job2
  const job2ResPromise = page.waitForResponse(
    (res) => res.url().endsWith(`/${projectId}/jobs`) && res.status() === 202
  );
  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
  const job2 = (await (await job2ResPromise).json()).job.jobId as string;
  await expect(page.getByText(/Audit (queued|running)/)).toBeVisible();

  // Open Dev drawer and fail switching to job1 while job2 is actively running
  await page.getByRole('button', { name: 'Dev', exact: true }).click();
  const drawer = page.getByRole('region', { name: 'Project audit details' });
  await expect(drawer.locator('li').filter({ hasText: job1 })).toBeVisible();

  await page.route(`**/api/projects/${projectId}/jobs/${job1}`, async (route) => {
    await route.fulfill({
      status: 500,
      json: { error: { code: 'internal_error', message: 'Failed to inspect prior job.' } },
    });
  });

  await drawer.locator('li').filter({ hasText: job1 }).getByRole('button', { name: 'Switch' }).click();
  await expect(page.getByText('Failed to inspect prior job.')).toBeVisible();

  // Active polling on job2 MUST resume and reach completion without user intervention
  await expect(page.getByText('Audit completed · 5/5 pages audited')).toBeVisible({
    timeout: 65000,
  });
  await expect(page).toHaveURL(new RegExp(`job=${job2}`));
});

test('H3/M1: prevents delayed workspace refresh from clobbering a newer user job switch', async ({
  page,
}) => {
  const { projectId, revision, graph } = await importPages(
    page,
    'Delayed refresh ordering'
  );
  const firstPage = graph.pages[0];

  const runShortJob = async (key: string) => {
    const res = await page.request.post(`/api/projects/${projectId}/jobs`, {
      data: { revisionId: revision.revisionId, idempotencyKey: key, pageIds: [firstPage.pageId] },
    });
    expect(res.status()).toBe(202);
    const jobId = (await res.json()).job.jobId as string;
    await expect
      .poll(
        async () =>
          (await (await page.request.get(`/api/projects/${projectId}/jobs/${jobId}`)).json()).job
            .status,
        { timeout: 30000 }
      )
      .toBe('completed');
    return jobId;
  };

  const job1 = await runShortJob('e2e_refresh_race_1');
  const job2 = await runShortJob('e2e_refresh_race_2');

  await page.goto(
    `/project-map?project=${encodeURIComponent(projectId)}&job=${encodeURIComponent(job1)}`
  );
  await page.getByRole('button', { name: 'Dev', exact: true }).click();
  const drawer = page.getByRole('region', { name: 'Project audit details' });

  // Trigger an error alert to reveal Refresh project
  await page.route(
    `**/api/projects/${projectId}/jobs/${job2}`,
    async (route) => {
      await route.fulfill({
        status: 500,
        json: { error: { code: 'internal_error', message: 'Transient switch blip.' } },
      });
    },
    { times: 1 }
  );
  await drawer.locator('li').filter({ hasText: job2 }).getByRole('button', { name: 'Switch' }).click();
  await expect(page.getByText('Transient switch blip.')).toBeVisible();

  // Delay refresh's job1 status fetch by 900ms while user switches to job2
  await page.route(
    `**/api/projects/${projectId}/jobs/${job1}`,
    async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 900));
      await route.continue();
    },
    { times: 1 }
  );

  await page.getByRole('button', { name: 'Refresh project', exact: true }).click();
  await page.waitForTimeout(120);
  await drawer.locator('li').filter({ hasText: job2 }).getByRole('button', { name: 'Switch' }).click();
  await expect(page).toHaveURL(new RegExp(`job=${job2}`));

  await page.waitForTimeout(1100);
  await expect(page).toHaveURL(new RegExp(`job=${job2}`));
});

test('H3/M1: recovers accepted audit submission after dropped response even when prior job was selected', async ({
  page,
}) => {
  const { projectId, revision, graph } = await importPages(
    page,
    'Lost submit recovery with prior job'
  );
  const firstPage = graph.pages[0];

  const job1Res = await page.request.post(`/api/projects/${projectId}/jobs`, {
    data: { revisionId: revision.revisionId, idempotencyKey: 'e2e_lost_prior_1', pageIds: [firstPage.pageId] },
  });
  expect(job1Res.status()).toBe(202);
  const job1 = (await job1Res.json()).job.jobId as string;
  await expect
    .poll(
      async () =>
        (await (await page.request.get(`/api/projects/${projectId}/jobs/${job1}`)).json()).job
          .status,
      { timeout: 30000 }
    )
    .toBe('completed');

  await page.goto(
    `/project-map?project=${encodeURIComponent(projectId)}&job=${encodeURIComponent(job1)}`
  );
  await expect(page.getByText(new RegExp(job1.slice(0, 14))).first()).toBeVisible();

  // Forward real POST /jobs so backend accepts job2, then simulate dropped 502 to browser
  let acceptedJob2 = '';
  await page.route(
    `**/api/projects/${projectId}/jobs`,
    async (route) => {
      if (route.request().method() !== 'POST') return route.continue();
      const realResponse = await route.fetch();
      const body = await realResponse.json();
      acceptedJob2 = body.job.jobId as string;
      await route.fulfill({
        status: 502,
        json: { error: { code: 'internal_error', message: 'Simulated dropped response after persist.' } },
      });
    },
    { times: 1 }
  );

  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
  await expect
    .poll(() => acceptedJob2, { timeout: 10000 })
    .not.toBe('');
  await expect(page).toHaveURL(new RegExp(`job=${acceptedJob2}`), { timeout: 10000 });
  await expect(page.getByText('Audit completed · 5/5 pages audited')).toBeVisible({
    timeout: 65000,
  });

  // Verify no duplicate job was created (exactly job1 and job2 exist)
  const finalWs = await (await page.request.get(`/api/projects/${projectId}`)).json();
  expect(finalWs.project.jobs).toHaveLength(2);
});

test('HIGH-01: reselecting the active job while switching away preserves progress and terminal polling updates', async ({
  page,
}) => {
  const { projectId } = await importPages(page, 'HIGH-01 active reselect polling');
  const baseWs = (await (await page.request.get(`/api/projects/${projectId}`)).json()).project;
  const pageIds = (baseWs.graph.pages as { pageId: string }[]).map((p) => p.pageId);
  const rev = baseWs.revision.revisionId as string;

  const makeMockJob = (
    jobId: string,
    status: 'running' | 'completed',
    finishedCount: number
  ) => ({
    job: {
      schemaVersion: baseWs.schemaVersion,
      ownership: { projectId, ownerId: 'usr_e2e', revisionId: rev },
      jobId,
      mode: 'quick_audit',
      scope: { targetType: 'project', pageIds, journeyIds: [] },
      status,
      lockedRevisionId: rev,
      idempotencyKey: `key_${jobId}`,
      createdAt: '2026-12-18T10:00:00.000Z',
      ...(status === 'completed' ? { completedAt: '2026-12-18T10:00:20.000Z' } : {}),
      tasks: pageIds.map((pid, idx) => ({
        taskId: `task_${jobId}_${idx}`,
        kind: 'audit_page',
        targetId: pid,
        dependsOnTaskIds: [],
        status: idx < finishedCount ? 'completed' : 'running',
        attemptCount: idx < finishedCount ? 1 : 0,
        maxAttempts: 2,
        cacheHit: false,
      })),
      coverage: {
        totalTasks: pageIds.length,
        completedTasks: finishedCount,
        failedTasks: 0,
        skippedTasks: 0,
      },
    },
    jobUrl: `/api/projects/${projectId}/jobs/${jobId}`,
    cancelUrl: `/api/projects/${projectId}/jobs/${jobId}/cancel`,
    progress: {
      totalPages: pageIds.length,
      finishedPages: finishedCount,
      percent: Math.round((finishedCount / pageIds.length) * 100),
    },
    pages: pageIds.map((pid, idx) => ({
      pageId: pid,
      status: idx < finishedCount ? 'completed' : 'running',
      attemptCount: idx < finishedCount ? 1 : 0,
      checkpoint:
        idx < finishedCount
          ? { jobId, revisionId: rev, completedAt: '2026-12-18T10:00:20.000Z' }
          : undefined,
      resultsUrl:
        idx < finishedCount ? `/api/projects/${projectId}/jobs/${jobId}/results/${pid}` : undefined,
    })),
  });

  const jobOld = makeMockJob('job_old_done', 'completed', 5);
  let activeCalls = 0;

  await page.route(`**/api/projects/${projectId}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    const isTerminal = activeCalls >= 2;
    const activeDoc = makeMockJob('job_active_poll', isTerminal ? 'completed' : 'running', isTerminal ? 5 : 1);
    await route.fulfill({
      status: 200,
      json: {
        project: {
          ...baseWs,
          jobs: [jobOld.job, activeDoc.job],
        },
        auditSelection: {
          revisionId: rev,
          activeJobId: isTerminal ? null : 'job_active_poll',
          defaultJobId: 'job_active_poll',
        },
      },
    });
  });

  await page.route(`**/api/projects/${projectId}/jobs/job_old_done`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    await route.fulfill({ status: 200, json: jobOld });
  });

  await page.route(`**/api/projects/${projectId}/jobs/job_active_poll`, async (route) => {
    activeCalls += 1;
    if (activeCalls === 1) {
      await route.fulfill({ status: 200, json: makeMockJob('job_active_poll', 'running', 1) });
      return;
    }
    if (activeCalls === 2) {
      await route.fulfill({ status: 200, json: makeMockJob('job_active_poll', 'running', 3) });
      return;
    }
    await route.fulfill({ status: 200, json: makeMockJob('job_active_poll', 'completed', 5) });
  });

  await page.goto(`/project-map?project=${encodeURIComponent(projectId)}&job=job_active_poll`);
  await expect(page.getByText(/Audit running · 1\/5 completed/)).toBeVisible();

  await page.getByRole('button', { name: 'Dev', exact: true }).click();
  const drawer = page.getByRole('region', { name: 'Project audit details' });
  await drawer.locator('li').filter({ hasText: 'job_old_done' }).getByRole('button', { name: 'Switch' }).click();
  await page.waitForTimeout(50);
  await drawer.locator('li').filter({ hasText: 'job_active_poll' }).getByRole('button', { name: 'Inspecting' }).click();

  await expect(page.getByText('Audit completed · 5/5 pages audited')).toBeVisible({ timeout: 10000 });
  await expect(page).toHaveURL(/job=job_active_poll/);
});

test('HIGH-02: switching jobs during in-flight cancellation releases busy state and keeps the newly selected job', async ({
  page,
}) => {
  const { projectId } = await importPages(page, 'HIGH-02 cancel switch race');
  const baseWs = (await (await page.request.get(`/api/projects/${projectId}`)).json()).project;
  const pageIds = (baseWs.graph.pages as { pageId: string }[]).map((p) => p.pageId);
  const rev = baseWs.revision.revisionId as string;

  const makeMockJob = (
    jobId: string,
    status: 'running' | 'completed' | 'cancelled',
    finishedCount: number
  ) => ({
    job: {
      schemaVersion: baseWs.schemaVersion,
      ownership: { projectId, ownerId: 'usr_e2e', revisionId: rev },
      jobId,
      mode: 'quick_audit',
      scope: { targetType: 'project', pageIds, journeyIds: [] },
      status,
      lockedRevisionId: rev,
      idempotencyKey: `key_${jobId}`,
      createdAt: '2026-12-18T10:00:00.000Z',
      ...(status === 'completed' || status === 'cancelled'
        ? { completedAt: '2026-12-18T10:00:20.000Z' }
        : {}),
      tasks: pageIds.map((pid, idx) => ({
        taskId: `task_${jobId}_${idx}`,
        kind: 'audit_page',
        targetId: pid,
        dependsOnTaskIds: [],
        status: idx < finishedCount ? 'completed' : status === 'cancelled' ? 'cancelled' : 'running',
        attemptCount: idx < finishedCount ? 1 : 0,
        maxAttempts: 2,
        cacheHit: false,
      })),
      coverage: {
        totalTasks: pageIds.length,
        completedTasks: finishedCount,
        failedTasks: 0,
        skippedTasks: 0,
      },
    },
    jobUrl: `/api/projects/${projectId}/jobs/${jobId}`,
    cancelUrl: `/api/projects/${projectId}/jobs/${jobId}/cancel`,
    progress: {
      totalPages: pageIds.length,
      finishedPages: finishedCount,
      percent: Math.round((finishedCount / pageIds.length) * 100),
    },
    pages: pageIds.map((pid, idx) => ({
      pageId: pid,
      status: idx < finishedCount ? 'completed' : status === 'cancelled' ? 'cancelled' : 'running',
      attemptCount: idx < finishedCount ? 1 : 0,
      checkpoint:
        idx < finishedCount
          ? { jobId, revisionId: rev, completedAt: '2026-12-18T10:00:20.000Z' }
          : undefined,
      resultsUrl:
        idx < finishedCount ? `/api/projects/${projectId}/jobs/${jobId}/results/${pid}` : undefined,
    })),
  });

  const jobOld = makeMockJob('job_old_view', 'completed', 5);
  const jobActive = makeMockJob('job_cancel_target', 'running', 1);
  const jobCancelled = makeMockJob('job_cancel_target', 'cancelled', 1);
  let cancelled = false;

  await page.route(`**/api/projects/${projectId}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({
      status: 200,
      json: {
        project: {
          ...baseWs,
          jobs: [jobOld.job, cancelled ? jobCancelled.job : jobActive.job],
        },
        auditSelection: {
          revisionId: rev,
          activeJobId: cancelled ? null : 'job_cancel_target',
          defaultJobId: 'job_cancel_target',
        },
      },
    });
  });

  await page.route(`**/api/projects/${projectId}/jobs/job_old_view`, async (route) => {
    await route.fulfill({ status: 200, json: jobOld });
  });
  await page.route(`**/api/projects/${projectId}/jobs/job_cancel_target`, async (route) => {
    await route.fulfill({ status: 200, json: cancelled ? jobCancelled : jobActive });
  });
  await page.route(`**/api/projects/${projectId}/jobs/job_cancel_target/cancel`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    cancelled = true;
    await route.fulfill({ status: 200, json: jobCancelled });
  });

  await page.goto(`/project-map?project=${encodeURIComponent(projectId)}&job=job_cancel_target`);
  await expect(page.getByRole('button', { name: 'Cancel', exact: true })).toBeVisible();

  await page.getByRole('button', { name: 'Dev', exact: true }).click();
  const drawer = page.getByRole('region', { name: 'Project audit details' });

  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await drawer.locator('li').filter({ hasText: 'job_old_view' }).getByRole('button', { name: 'Switch' }).click();

  await expect(page).toHaveURL(/job=job_old_view/);
  await expect(page.getByRole('button', { name: 'Run Audit', exact: true })).toBeEnabled({ timeout: 5000 });
  await expect(page).toHaveURL(/job=job_old_view/);
  await expect(drawer.locator('li').filter({ hasText: 'job_cancel_target' })).toContainText('cancelled');
});

test('HIGH-02: switching jobs during in-flight audit submission releases busy state and keeps the newly selected job', async ({
  page,
}) => {
  const { projectId } = await importPages(page, 'HIGH-02 submit switch race');
  const baseWs = (await (await page.request.get(`/api/projects/${projectId}`)).json()).project;
  const pageIds = (baseWs.graph.pages as { pageId: string }[]).map((p) => p.pageId);
  const rev = baseWs.revision.revisionId as string;

  const makeMockJob = (
    jobId: string,
    status: 'queued' | 'running' | 'completed',
    finishedCount: number
  ) => ({
    job: {
      schemaVersion: baseWs.schemaVersion,
      ownership: { projectId, ownerId: 'usr_e2e', revisionId: rev },
      jobId,
      mode: 'quick_audit',
      scope: { targetType: 'project', pageIds, journeyIds: [] },
      status,
      lockedRevisionId: rev,
      idempotencyKey: `key_${jobId}`,
      createdAt: '2026-12-18T10:00:00.000Z',
      ...(status === 'completed' ? { completedAt: '2026-12-18T10:00:20.000Z' } : {}),
      tasks: pageIds.map((pid, idx) => ({
        taskId: `task_${jobId}_${idx}`,
        kind: 'audit_page',
        targetId: pid,
        dependsOnTaskIds: [],
        status: idx < finishedCount ? 'completed' : 'pending',
        attemptCount: idx < finishedCount ? 1 : 0,
        maxAttempts: 2,
        cacheHit: false,
      })),
      coverage: {
        totalTasks: pageIds.length,
        completedTasks: finishedCount,
        failedTasks: 0,
        skippedTasks: 0,
      },
    },
    jobUrl: `/api/projects/${projectId}/jobs/${jobId}`,
    cancelUrl: `/api/projects/${projectId}/jobs/${jobId}/cancel`,
    progress: {
      totalPages: pageIds.length,
      finishedPages: finishedCount,
      percent: Math.round((finishedCount / pageIds.length) * 100),
    },
    pages: pageIds.map((pid, idx) => ({
      pageId: pid,
      status: idx < finishedCount ? 'completed' : 'pending',
      attemptCount: idx < finishedCount ? 1 : 0,
      checkpoint:
        idx < finishedCount
          ? { jobId, revisionId: rev, completedAt: '2026-12-18T10:00:20.000Z' }
          : undefined,
      resultsUrl:
        idx < finishedCount ? `/api/projects/${projectId}/jobs/${jobId}/results/${pid}` : undefined,
    })),
  });

  const jobOld = makeMockJob('job_old_base', 'completed', 5);
  const jobOther = makeMockJob('job_other_target', 'completed', 5);
  const jobSubmitted = makeMockJob('job_new_submitted', 'running', 1);
  let submitted = false;

  await page.route(`**/api/projects/${projectId}`, async (route) => {
    if (route.request().method() !== 'GET') return route.continue();
    await route.fulfill({
      status: 200,
      json: {
        project: {
          ...baseWs,
          jobs: submitted ? [jobOld.job, jobOther.job, jobSubmitted.job] : [jobOld.job, jobOther.job],
        },
        auditSelection: {
          revisionId: rev,
          activeJobId: submitted ? 'job_new_submitted' : null,
          defaultJobId: submitted ? 'job_new_submitted' : 'job_other_target',
        },
      },
    });
  });

  await page.route(`**/api/projects/${projectId}/jobs/job_old_base`, async (route) => {
    await route.fulfill({ status: 200, json: jobOld });
  });
  await page.route(`**/api/projects/${projectId}/jobs/job_other_target`, async (route) => {
    await route.fulfill({ status: 200, json: jobOther });
  });
  await page.route(`**/api/projects/${projectId}/jobs/job_new_submitted`, async (route) => {
    await route.fulfill({ status: 200, json: jobSubmitted });
  });
  await page.route(`**/api/projects/${projectId}/jobs`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    await new Promise((resolve) => setTimeout(resolve, 600));
    submitted = true;
    await route.fulfill({ status: 202, json: jobSubmitted });
  });

  await page.goto(`/project-map?project=${encodeURIComponent(projectId)}&job=job_old_base`);
  await expect(page.getByRole('button', { name: 'Run Audit', exact: true })).toBeEnabled();

  await page.getByRole('button', { name: 'Dev', exact: true }).click();
  const drawer = page.getByRole('region', { name: 'Project audit details' });

  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
  await drawer.locator('li').filter({ hasText: 'job_other_target' }).getByRole('button', { name: 'Switch' }).click();

  await expect(page).toHaveURL(/job=job_other_target/);
  await expect(page.getByRole('button', { name: 'Run Audit', exact: true })).toBeEnabled({ timeout: 5000 });
  await expect(page).toHaveURL(/job=job_other_target/);
  await expect(drawer.locator('li').filter({ hasText: 'job_new_submitted' })).toBeVisible();
});

function holdAuditResponse() {
  let release!: () => void;
  const response = new Promise<void>((resolve) => { release = resolve; });
  return { response, release };
}

async function committedSelectionFixture(page: Page, activeAtStart = false) {
  const { projectId, revision, graph } = await importPages(page, 'Committed job selection');
  const base = (await (await page.request.get(`/api/projects/${projectId}`)).json()).project;
  const root = `/api/projects/${projectId}`;
  const a = 'job_pinned_a';
  const b = 'job_submitted_b';
  const c = 'job_archive_c';
  const pageId = graph.pages[0].pageId;
  const revisionId = revision.revisionId;
  const key = `proofui:project-selected-job:${projectId}`;
  const makeJob = (
    jobId: string,
    status: 'running' | 'completed' | 'cancelled',
    idempotencyKey = jobId,
    cancellationRequested = false,
  ) => {
    const completedAt = jobId === a ? '2026-12-18T10:00:10Z' : '2026-12-18T10:00:20Z';
    const checkpoint = { jobId, revisionId, completedAt };
    const pageStatus = status === 'running' ? 'running' : 'completed';
    return {
      job: {
        schemaVersion: base.schemaVersion,
        ownership: base.graph.ownership,
        jobId, status, idempotencyKey, lockedRevisionId: revisionId,
        mode: 'quick_audit',
        scope: { targetType: 'selected_pages', pageIds: [pageId], journeyIds: [] },
        createdAt: '2026-12-18T10:00:00Z',
        ...(cancellationRequested ? { cancellationRequestedAt: completedAt } : {}),
        tasks: [],
        coverage: { totalTasks: 1, completedTasks: status === 'running' ? 0 : 1, failedTasks: 0 },
      },
      jobUrl: `${root}/jobs/${jobId}`,
      cancelUrl: `${root}/jobs/${jobId}/cancel`,
      progress: { totalPages: 1, finishedPages: status === 'running' ? 0 : 1, percent: status === 'running' ? 0 : 100 },
      pages: [{
        pageId, status: pageStatus, attemptCount: 1,
        ...(pageStatus === 'completed' ? { checkpoint, resultsUrl: `${root}/jobs/${jobId}/results/${pageId}` } : {}),
      }],
    };
  };
  let pinned = makeJob(a, activeAtStart ? 'running' : 'completed');
  const archive = makeJob(c, 'completed');
  let submitted: ReturnType<typeof makeJob> | undefined;
  const submit = holdAuditResponse();
  const switchJob = holdAuditResponse();
  const cancel = holdAuditResponse();
  const poll = holdAuditResponse();
  let submitCount = 0;
  let switchCount = 0;
  let cancelCount = 0;
  let aReads = 0;
  let bReads = 0;
  let failSwitch = false;
  let loseSubmitReply = false;

  await page.route(`**${root}`, (route) => route.fulfill({
    json: {
      project: { ...base, jobs: [pinned.job, archive.job, ...(submitted ? [submitted.job] : [])] },
      auditSelection: {
        revisionId,
        activeJobId: submitted?.job.jobId ?? (pinned.job.status === 'running' ? a : null),
        defaultJobId: submitted?.job.jobId ?? a,
      },
    },
  }));
  await page.route(`**${root}/jobs`, async (route) => {
    const { idempotencyKey } = route.request().postDataJSON();
    submitCount += 1;
    submitted = makeJob(b, 'running', idempotencyKey);
    await submit.response;
    if (loseSubmitReply) await route.fulfill({ status: 502, json: { error: { message: 'Submission reply lost' } } });
    else await route.fulfill({ status: 202, json: submitted });
  });
  await page.route(`**${root}/jobs/${a}`, async (route) => {
    aReads += 1;
    if (activeAtStart && aReads > 1) await poll.response;
    await route.fulfill({ json: pinned });
  });
  await page.route(`**${root}/jobs/${b}`, (route) => {
    bReads += 1;
    return route.fulfill({ json: submitted });
  });
  await page.route(`**${root}/jobs/${c}`, async (route) => {
    switchCount += 1;
    await switchJob.response;
    if (failSwitch) await route.fulfill({ status: 503, json: { error: { message: 'Archive C could not load.' } } });
    else await route.fulfill({ json: archive });
  });
  await page.route(`**${root}/jobs/${a}/cancel`, async (route) => {
    cancelCount += 1;
    await cancel.response;
    pinned = makeJob(a, 'running', a, true);
    await route.fulfill({ json: pinned });
  });

  for (const job of [makeJob(a, 'completed'), archive]) {
    const result = job.pages[0];
    await page.route(`**${result.resultsUrl}`, (route) => route.fulfill({
      json: {
        pageId,
        checkpoint: result.checkpoint,
        evidence: [{
          schemaVersion: base.schemaVersion,
          ownership: base.graph.ownership,
          evidenceId: `ev_${job.job.jobId}`,
          auditCheckpoint: result.checkpoint,
          metricId: 'target-size',
          pageId,
          scope: 'page_local',
          status: 'passed',
          applicability: 'applicable',
          confidence: 1,
          measuredSummary: `Measurement from ${job.job.jobId}`,
          provenance: {
            detector: 'dom_rule',
            recordedAt: result.checkpoint?.completedAt,
            revisionId,
          },
        }],
        summary: { items: [] },
        coverage: { applicable: 1, passed: 1, failed: 0, needsReview: 0, notEvaluated: 0, notApplicable: 0 },
      },
    }));
  }

  await page.goto(`/project-map?project=${projectId}&job=${a}`);
  const drawer = page.getByRole('region', { name: 'Project audit details' });
  const openDrawer = () => page.getByRole('button', { name: 'Dev', exact: true }).click();
  const jobRow = (jobId: string) => drawer.locator('li').filter({ hasText: jobId });
  const assertCommitted = async (jobId: string) => {
    await expect(jobRow(jobId).getByRole('button', { name: 'Inspecting' })).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`[?&]job=${jobId}$`));
    await expect.poll(() => page.evaluate((name) => sessionStorage.getItem(name), key)).toBe(jobId);
  };
  const assertCheckpoint = async (jobId: string) => {
    await expect(page.getByRole('note', { name: /job result (provenance|notice)/i })).toContainText(jobId);
    const card = page.getByRole('region', { name: 'Page audit evidence' })
      .locator('details').filter({ hasText: 'Target Size' });
    await expect(card).toHaveCount(1);
    if (await card.getAttribute('open') === null) await card.locator('summary').click();
    await expect(card).toContainText(`Measurement from ${jobId}`);
  };

  return {
    a, b, c, cancel, openDrawer, jobRow, assertCommitted, assertCheckpoint,
    get readsOfA() { return aReads; },
    get readsOfB() { return bReads; },
    get cancellations() { return cancelCount; },
    get submissions() { return submitCount; },
    get switches() { return switchCount; },
    settleSubmit({ lost = false } = {}) { loseSubmitReply = lost; submit.release(); },
    settleSwitch({ fails = false } = {}) { failSwitch = fails; switchJob.release(); },
    completeCancelledJob() { pinned = makeJob(a, 'cancelled'); poll.release(); },
  };
}

// These barriers preserve the acceptance-review reproduction without relying on request delays.
for (const { fails, submissionFirst } of [
  { fails: true, submissionFirst: true },
  { fails: false, submissionFirst: true },
  { fails: true, submissionFirst: false },
  { fails: false, submissionFirst: false },
]) {
  test(`HIGH-02 committed selection survives a ${fails ? 'failed' : 'successful'} switch when ${submissionFirst ? 'submission' : 'switch'} returns first`, async ({ page }) => {
    const fixture = await committedSelectionFixture(page);
    const { a, b, c, jobRow, assertCommitted, assertCheckpoint } = fixture;
    await fixture.openDrawer();
    await assertCommitted(a);
    await assertCheckpoint(a);
    await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
    await expect.poll(() => fixture.submissions).toBe(1);
    await jobRow(c).getByRole('button', { name: 'Switch' }).click();
    await expect.poll(() => fixture.switches).toBe(1);
    if (submissionFirst) {
      fixture.settleSubmit();
      await expect(jobRow(b)).toBeVisible();
      await assertCommitted(a);
      await assertCheckpoint(a);
    }
    fixture.settleSwitch({ fails });
    if (fails) await expect(page.getByRole('alert').filter({ hasText: 'Archive C could not load.' })).toBeVisible();
    const selected = fails ? a : c;
    await assertCommitted(selected);
    await assertCheckpoint(selected);
    if (!submissionFirst) {
      fixture.settleSubmit();
      await expect(jobRow(b)).toBeVisible();
      await assertCommitted(selected);
      await assertCheckpoint(selected);
    }
    await page.reload();
    await fixture.openDrawer();
    await assertCommitted(selected);
    await assertCheckpoint(selected);
    expect(fixture.readsOfB).toBe(0);
    expect(fixture.submissions).toBe(1);
  });
}

for (const superseded of [true, false]) {
  test(`HIGH-02 committed selection restores the ${superseded ? 'newer switch' : 'accepted submission'} on reload`, async ({ page }) => {
    const fixture = await committedSelectionFixture(page);
    const { a, b, c, jobRow, assertCommitted, assertCheckpoint } = fixture;
    await fixture.openDrawer();
    await assertCommitted(a);
    await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
    await expect.poll(() => fixture.submissions).toBe(1);
    if (superseded) {
      await jobRow(c).getByRole('button', { name: 'Switch' }).click();
      await expect.poll(() => fixture.switches).toBe(1);
      fixture.settleSwitch();
      await assertCommitted(c);
    }

    // The server accepted B before navigation, while its reply is still held.
    await page.reload();
    await fixture.openDrawer();
    await expect(jobRow(b)).toBeVisible();
    await assertCommitted(superseded ? c : b);
    if (superseded) {
      await assertCheckpoint(c);
      expect(fixture.readsOfB).toBe(0);
    } else {
      await expect.poll(() => fixture.readsOfB).toBeGreaterThan(1);
    }
    expect(fixture.submissions).toBe(1);
    fixture.settleSubmit();
  });
}

test('HIGH-02 committed selection resumes polling a cancelled job after a failed switch', async ({ page }) => {
  const fixture = await committedSelectionFixture(page, true);
  const { a, c, jobRow, assertCommitted } = fixture;
  await fixture.openDrawer();
  await assertCommitted(a);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect.poll(() => fixture.cancellations).toBe(1);
  await jobRow(c).getByRole('button', { name: 'Switch' }).click();
  await expect.poll(() => fixture.switches).toBe(1);
  fixture.cancel.release();
  await expect(page.getByRole('button', { name: 'Cancelling…', exact: true })).toBeVisible();
  await assertCommitted(a);

  // The cancelled job is still committed while C is pending, but a pending
  // switch must never start polling the destination before it is committed.
  fixture.settleSwitch({ fails: true });
  await expect(page.getByRole('alert').filter({ hasText: 'Archive C could not load.' })).toBeVisible();
  await assertCommitted(a);
  await expect.poll(() => fixture.readsOfA).toBeGreaterThan(1);
  fixture.completeCancelledJob();
  await expect(page.getByText(/Audit cancelled ·/)).toBeVisible();
  await assertCommitted(a);
});

test('HIGH-02 committed selection recovers a lost submission reply without a newer switch', async ({ page }) => {
  const fixture = await committedSelectionFixture(page);
  const { a, b, assertCommitted } = fixture;
  await fixture.openDrawer();
  await assertCommitted(a);
  await page.getByRole('button', { name: 'Run Audit', exact: true }).click();
  await expect.poll(() => fixture.submissions).toBe(1);
  fixture.settleSubmit({ lost: true });
  await assertCommitted(b);
  await expect.poll(() => fixture.readsOfB).toBeGreaterThan(1);
  await page.reload();
  await fixture.openDrawer();
  await assertCommitted(b);
  expect(fixture.submissions).toBe(1);
});

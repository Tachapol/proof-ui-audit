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
  await expect(page.getByText(/Audit (queued|running).*pages finished/)).toBeVisible();
  await expect(page.getByText('Audit completed · 5/5 pages finished · 100%')).toBeVisible({ timeout: 65000 });
  const result = await page.request.get(`/api/projects/${projectId}/jobs/${queued.job.jobId}`);
  expect((await result.json()).job.jobId).toBe(queued.job.jobId);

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
  await expect(page.getByText('Audit completed · 5/5 pages finished · 100%')).toBeVisible();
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
  await expect(page.getByText(/Audit cancelled.*100%/)).toBeVisible({ timeout: 55000 });

  const retryResponse = page.waitForResponse((res) => res.url().endsWith(`/${projectId}/jobs`) && res.status() === 202);
  await page.getByRole('button', { name: 'Retry Audit', exact: true }).click();
  const retried = await (await retryResponse).json();
  expect(retried.job.jobId).not.toBe(cancelled.job.jobId);
  await page.getByRole('button', { name: 'Cancel', exact: true }).click();
  await expect(page.getByText(/Audit cancelled.*100%/)).toBeVisible({ timeout: 55000 });
});

test('offers a real retry after a workspace request fails', async ({ page }) => {
  const { projectId } = await importPages(page, 'Workspace error verification');
  await page.route(`**/api/projects/${projectId}/graph`, (route) => route.fulfill({
    status: 503, json: { error: { code: 'internal_error', message: 'Workspace temporarily unavailable.' } },
  }), { times: 1 });
  await page.reload();
  await expect(page.getByText('Workspace temporarily unavailable.')).toBeVisible();
  await page.getByRole('button', { name: 'Retry workspace load' }).click();
  await expect(page.getByRole('button', { name: 'Run Audit', exact: true })).toBeVisible();
});

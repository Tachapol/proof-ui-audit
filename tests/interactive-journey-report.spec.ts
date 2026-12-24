import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import type { ApiJourneyEvaluationResponse, ApiJourneyRunResponse } from '../src/lib/project/journey/contract';
import type { DesignerEvaluationReport } from '../src/lib/project/report/contract';

type Project = { projectId: string; revision: { revisionId: string } };

async function importBenchmark(page: Page): Promise<Project> {
  const fixtureDir = process.env.PROOFUI_FROZEN_FIXTURE_DIR;
  if (!fixtureDir) throw new Error('Set PROOFUI_FROZEN_FIXTURE_DIR to the original frozen benchmark.');
  const filenames = ['index.html', 'products.html', 'product-detail.html', 'cart.html', 'checkout.html'];
  const pages = await Promise.all(filenames.map(async (filename) => ({
    filename,
    routePath: '/' + filename,
    html: await readFile(path.join(fixtureDir, filename), 'utf8'),
  })));
  const response = await page.request.post('/api/projects', {
    data: { projectName: 'Frozen ecommerce-bench M4', entryRoute: '/index.html', pages },
  });
  expect(response.status()).toBe(201);
  return response.json();
}

async function treeDigests(dir: string, prefix = ''): Promise<[string, string][]> {
  const digests: [string, string][] = [];
  for (const entry of (await readdir(dir, { withFileTypes: true })).sort((a, b) => a.name.localeCompare(b.name))) {
    const file = path.join(dir, entry.name);
    const relative = path.join(prefix, entry.name);
    if (entry.isDirectory()) digests.push(...await treeDigests(file, relative));
    else digests.push([relative, createHash('sha256').update(await readFile(file)).digest('hex')]);
  }
  return digests;
}

test('zero-mock frozen Checkout Journey report across both viewports and historical pins', async ({ page }, testInfo) => {
  const { projectId, revision: { revisionId } } = await importBenchmark(page);
  const dataDir = process.env.PROOFUI_PROJECT_DATA_DIR!;
  const beforeProject = await treeDigests(dataDir);
  const runsUrl = `/api/projects/${projectId}/journeys/runs`;
  const reportUrl = `/api/projects/${projectId}/report`;
  const revision = `revisionId=${revisionId}`;
  const requests: string[] = [];
  const reportRequests: string[] = [];
  page.on('request', (request) => {
    const url = new URL(request.url());
    if (request.method() !== 'GET') requests.push(`${request.method()} ${url.pathname}`);
    if (url.pathname === reportUrl) reportRequests.push(url.search);
  });

  await page.goto(`/project-map?project=${projectId}`);
  await page.getByRole('tab', { name: /^Journey/ }).click();
  await page.getByRole('link', { name: 'Open Journey Report' }).click();
  const runButton = page.getByRole('button', { name: 'Run Checkout Journey' });
  await expect(runButton).toBeEnabled();
  expect(requests).toEqual([]);
  async function runFromUi(status: string) {
    const admission = page.waitForResponse((response) =>
      response.url().endsWith(runsUrl) && response.request().method() === 'POST');
    await runButton.click();
    const response = await admission;
    expect(response.status()).toBe(202);
    const { runId } = await response.json();
    await expect(page.getByRole('status').filter({ hasText: `finished (${status})` })).toBeVisible({ timeout: 35_000 });
    await expect(page.getByLabel('Journey run', { exact: true }).locator(`option[value="${runId}"]`)).toHaveCount(1);
    return runId as string;
  }

  const runId = await runFromUi('completed');
  const view = page.getByTestId('interactive-journey-report');
  const runSelect = page.getByLabel('Journey run', { exact: true });
  const viewportSelect = page.getByLabel('Journey viewport');
  await expect(runSelect).toHaveValue('');
  await runSelect.selectOption(runId);
  await expect(page.getByRole('button', { name: 'Export JSON' })).toBeDisabled();

  const detail: ApiJourneyRunResponse = await (await page.request.get(`${runsUrl}/${runId}?${revision}`)).json();
  const evaluation: ApiJourneyEvaluationResponse = await (await page.request.get(`${runsUrl}/${runId}/evaluation?${revision}`)).json();
  const stored = path.join(dataDir, '..', 'journeys', projectId, revisionId, runId);
  const beforeReads = await treeDigests(stored);
  const beforeExports: DesignerEvaluationReport[] = [];

  async function download(format: 'JSON' | 'Markdown') {
    const pending = page.waitForEvent('download');
    await page.getByRole('button', { name: `Export ${format}`, exact: true }).click();
    const file = await pending;
    const dest = testInfo.outputPath(file.suggestedFilename());
    await file.saveAs(dest);
    const content = await readFile(dest, 'utf8');
    expect(content).not.toMatch(/(?:\/private\/tmp\/|\/Users\/|\/var\/folders\/|data:image\/[^;]+;base64|iVBORw0KGgo|idempotencyKey|ownerSecret|bearerToken|127\.0\.0\.1:)/i);
    return content;
  }

  for (const viewportKey of ['1280x800@1', '320x640@1']) {
    const modelResponse = page.waitForResponse((response) =>
      response.url().includes(reportUrl) && new URL(response.url()).searchParams.get('viewport') === viewportKey);
    await viewportSelect.selectOption(viewportKey);
    const model: DesignerEvaluationReport = await (await modelResponse).json();
    const journey = model.userJourneys.interactive!;
    await expect(view).toContainText(viewportKey);
    await expect(view).toContainText(runId);
    await expect(view).toContainText('3 / 3 evaluated');
    await expect(view).toContainText('Designer interpretation');
    const independent = evaluation.observed.viewports.find((vp) => vp.viewportKey === viewportKey)!;
    const trace = detail.viewportRuns.find((vp) => vp.viewportKey === viewportKey)!;
    expect(journey.provenance).toMatchObject({ projectId, revisionId, runId, viewportKey, viewportRunId: trace.viewportRunId });
    expect(journey.observed).toMatchObject({
      taskCompleted: true, intentionalClickCount: 3, nonPaymentGuard: 'verified', blockedMutationAttempts: 0,
    });
    expect(journey.observed.totalDurationMs).toBe(independent.totalDurationMs);
    expect(journey.observed.steps.map((step) => step.decision.decisionPointId)).toEqual(
      independent.decisionPoints.map((dp) => dp.decisionPointId),
    );
    expect(new Set(independent.decisionPoints.map((dp) => dp.decisionPointId)).size).toBe(3);
    for (const [index, step] of journey.observed.steps.entries()) {
      const point = independent.decisionPoints[index];
      expect(step.decision.eligibleChoiceCount).toBe(point.candidates.filter((choice) => choice.inclusionStatus === 'included').length);
      expect(step.decision.index).toBe(Number(Math.log2(point.eligibleChoiceCount! + 1).toFixed(4)));
      expect(step.beforeScreenshot.status).toBe('verified');
      expect(step.afterScreenshot.status).toBe('verified');
      const png = await page.request.get(step.afterScreenshot.href!);
      expect(png.status()).toBe(200);
      expect(createHash('sha256').update(await png.body()).digest('hex')).toBe(step.afterScreenshot.sha256);
    }
    const fetchedReportCount = reportRequests.length;
    expect(JSON.parse(await download('JSON'))).toEqual(model);
    const markdown = await download('Markdown');
    for (const value of [model.generatedAt, projectId, revisionId, runId, viewportKey,
      journey.goal, journey.observed.totalDurationMs + ' ms', '3 / 3 evaluated']) {
      expect(markdown).toContain(value);
    }
    expect(markdown).toContain(journey.observed.steps[0].afterScreenshot.href!);
    expect(reportRequests).toHaveLength(fetchedReportCount);
    beforeExports.push(model);
    const mobile = viewportKey.startsWith('320');
    await page.setViewportSize(mobile ? { width: 320, height: 640 } : { width: 1440, height: 900 });
    await page.getByRole('link', { name: 'View pinned journey evidence' }).click();
    await page.screenshot({ path: testInfo.outputPath(mobile ? 'report-mobile.png' : 'report-desktop.png') });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  }
  expect(await treeDigests(stored)).toEqual(beforeReads);
  expect(beforeExports[0].pageAudit).toEqual(beforeExports[1].pageAudit);
  expect(beforeExports[0].ctaIntent).toEqual(beforeExports[1].ctaIntent);
  await writeFile(testInfo.outputPath('journey-evaluation.json'), JSON.stringify(evaluation, null, 2));

  await page.getByLabel('Click budget (study target)').fill('2');
  const newerRun = await runFromUi('completed_failed');
  expect(newerRun).not.toBe(runId);
  await expect(view).toContainText(runId);
  await expect(runSelect).toHaveValue(runId);
  await page.reload();
  await expect(runSelect).toHaveValue(runId);
  await expect(viewportSelect).toHaveValue('320x640@1');
  await expect(view).toContainText(runId);
  const failed = await page.request.get(`${reportUrl}?${revision}&journeyRunId=${newerRun}&viewport=320x640%401`);
  expect(failed.status()).toBe(200);
  const failure: DesignerEvaluationReport = await failed.json();
  expect(failure.userJourneys.interactive?.observed).toMatchObject({
    taskCompleted: true, outcome: 'failed', clickBudget: { maxIntentionalClicks: 2, withinBudget: false },
  });
  await writeFile(testInfo.outputPath('over-budget-report.json'), JSON.stringify(failure, null, 2));
  expect(requests).toEqual([`POST ${runsUrl}`, `POST ${runsUrl}`]);
  expect(await treeDigests(dataDir)).toEqual(beforeProject);
  expect(await treeDigests(stored)).toEqual(beforeReads);
});

test('journey launch reports conflict and missing fixture, with the same idempotency key on retry', async ({ page }) => {
  const { projectId, revision: { revisionId } } = await importBenchmark(page);
  const attempts: { idempotencyKey: string; revisionId: string }[] = [];
  await page.route(`**/api/projects/${projectId}/journeys/runs`, async (route) => {
    if (route.request().method() !== 'POST') return route.continue();
    attempts.push(route.request().postDataJSON());
    if (attempts.length === 1) {
      await route.fulfill({ status: 409, json: { error: { code: 'active_journey_conflict', message: 'Run active.' } } });
    } else {
      await route.fulfill({ status: 503, json: { error: { code: 'frozen_fixture_unavailable', message: 'Fixture unavailable.' } } });
    }
  });
  await page.goto(`/report?project=${projectId}&revision=${revisionId}`);
  const button = page.getByRole('button', { name: 'Run Checkout Journey' });
  await expect(button).toBeEnabled();
  expect(attempts).toHaveLength(0);
  await button.click();
  await expect(page.getByRole('alert').filter({ hasText: 'Another journey is running' })).toBeVisible();
  await button.click();
  await expect(page.getByRole('alert').filter({ hasText: 'frozen benchmark fixture is unavailable' })).toBeVisible();
  expect(attempts).toHaveLength(2);
  expect(attempts[1].idempotencyKey).toBe(attempts[0].idempotencyKey);
  expect(attempts[0].revisionId).toBe(revisionId);
  await expect(page.getByLabel('Journey run', { exact: true })).toHaveValue('');
});

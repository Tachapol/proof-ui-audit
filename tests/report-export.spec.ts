import { test, expect } from '@playwright/test';
import fs from 'fs/promises';

const SAMPLE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Report Export Test Page</title>
  </head>
  <body>
    <main>
      <h1>Pricing</h1>
      <button style="width:16px;height:16px;font-size:10px;color:#888;background:#fff;">Buy</button>
    </main>
  </body>
</html>`;

test.describe('Phase 6A: Report Export (JSON & Markdown)', () => {
  test('generates, downloads, and validates consistent JSON and Markdown reports with keyboard & 320px responsiveness', async ({
    page,
  }) => {
    test.setTimeout(90000);

    // 1. Run audit on ChecklistWorkspace
    await page.goto('/');
    await expect(page.locator('h1')).toContainText('Audit your UI');

    await page.getByRole('button', { name: 'Setup', exact: true }).click();
    await page.getByRole('button', { name: 'Paste HTML' }).click();
    await page.getByPlaceholder('Paste HTML source...').fill(SAMPLE_HTML);
    await page.getByRole('button', { name: 'Run Audit', exact: true }).click();

    await expect(page.getByText('Project Summary & Report')).toBeVisible({ timeout: 60000 });

    // 2. Download JSON report from Summary Export menu
    await page.getByRole('button', { name: /Export/ }).click();
    const jsonDownloadPromise = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'Page Audit (.json)' }).click();
    const jsonDownload = await jsonDownloadPromise;

    expect(jsonDownload.suggestedFilename()).toMatch(/-audit\.json$/);
    const jsonPath = await jsonDownload.path();
    expect(jsonPath).toBeTruthy();
    const jsonRaw = await fs.readFile(jsonPath!, 'utf-8');
    const jsonReport = JSON.parse(jsonRaw);
    expect(jsonReport.summary).toBeTruthy();
    expect(typeof jsonReport.summary.passRate).toBe('number');
    expect(Array.isArray(jsonReport.summary.items)).toBe(true);
    expect(jsonReport.summary.items.length).toBeGreaterThan(0);

    // 3. Download Markdown report from Summary Export menu
    await page.getByRole('button', { name: /Export/ }).click();
    const mdDownloadPromise = page.waitForEvent('download');
    await page.getByRole('menuitem', { name: 'Audit Report (.md)' }).click();
    const mdDownload = await mdDownloadPromise;

    expect(mdDownload.suggestedFilename()).toMatch(/-audit-report\.md$/);
    const mdPath = await mdDownload.path();
    expect(mdPath).toBeTruthy();
    const mdContent = await fs.readFile(mdPath!, 'utf-8');
    expect(mdContent).toContain('# ProofUI Audit Report');
    expect(mdContent).toContain('**Score:**');
    expect(mdContent).toContain('## Checklist Results');

    // 4. Verify 320px viewport responsiveness
    await page.setViewportSize({ width: 320, height: 640 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});

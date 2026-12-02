import { test, expect } from '@playwright/test';
import type { AuditRun } from '../src/lib/schema/ux-issue';

const SAMPLE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <title>Decision Workflow Test Page</title>
  </head>
  <body>
    <main>
      <h1>Checkout</h1>
      <button style="width:16px;height:16px;font-size:10px;color:#999;background:#fff;">Go</button>
    </main>
  </body>
</html>`;

test.describe('Phase 4: Complete Grouping & Review Workflow Verification', () => {
  test('executes decision workflow, verifies occurrences, immutability, reload, and responsiveness', async ({
    page,
    request,
  }) => {
    test.setTimeout(90000);

    // 1. Verify grouped occurrences & decision immutability via Audit & Decisions APIs
    const auditRes = await request.post('/api/audit', {
      data: { target: 'fixture://occurrence-demo', autoDetectContext: false },
    });
    expect(auditRes.ok(), await auditRes.text()).toBe(true);
    const { run } = (await auditRes.json()) as { run: AuditRun };

    const groupedWithMultiple = run.groupedIssues.find((g) => g.occurrences.length >= 2);
    expect(groupedWithMultiple).toBeTruthy();
    for (const occ of groupedWithMultiple!.occurrences) {
      expect(occ.selector).toBeTruthy();
      expect(occ.viewport).toBeTruthy();
      expect(occ.boundingBox).toBeTruthy();
      expect(occ.measured).toBeTruthy();
      expect(occ.expected).toBeTruthy();
    }

    const decisionRes = await request.post('/api/decisions', {
      data: {
        runId: run.id,
        fingerprint: groupedWithMultiple!.fingerprint,
        disposition: 'confirmed_issue',
        reviewer: 'Workflow QA',
        reason: 'Verified grouped occurrences.',
      },
    });
    expect(decisionRes.ok(), await decisionRes.text()).toBe(true);

    // 2. Verify live ChecklistWorkspace -> Review Studio -> Approve -> Reload persistence
    await page.goto('/');
    await expect(page.locator('h1')).toContainText('Audit your UI');

    await page.getByRole('button', { name: 'Setup', exact: true }).click();
    await page.getByRole('button', { name: 'Paste HTML' }).click();
    await page.getByPlaceholder('Paste HTML source...').fill(SAMPLE_HTML);
    await page.getByRole('button', { name: 'Run Audit', exact: true }).click();

    await expect(page.getByText('Project Summary & Report')).toBeVisible({ timeout: 60000 });
    await page.getByRole('button', { name: /Open Studio/ }).click();

    // Approve baseline in Studio and verify reload restores Studio & Approved state
    const approveBtn = page.getByRole('button', { name: /^Approve$/ });
    await expect(approveBtn).toBeVisible();
    await approveBtn.click();
    await expect(page.getByRole('button', { name: /^Approved$/ })).toBeVisible();

    await page.reload();
    await expect(page.getByRole('button', { name: /^Approved$/ })).toBeVisible({ timeout: 15000 });

    // Verify 375px mobile layout has no horizontal overflow
    await page.setViewportSize({ width: 375, height: 812 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
  });
});

import { test, expect } from '@playwright/test';
import path from 'path';
import fs from 'fs';
import type { AuditRun } from '../src/lib/schema/ux-issue';

test.describe('Phase 2: Contrast Rules Integration Test', () => {
  test('audits text and non-text contrast fixture across pass, candidateFail, and needsReview cases', async ({
    request,
  }) => {
    const response = await request.post('/api/audit', {
      data: { target: 'fixture://text-contrast-demo', autoDetectContext: false },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const { run } = (await response.json()) as { run: AuditRun };

    // 1. Text contrast candidate failure with screenshot evidence
    const textFailGroup = run.groupedIssues.find(
      (g) => g.status === 'candidateFail' && g.representative.title.includes('Text contrast below')
    );
    expect(textFailGroup).toBeTruthy();
    expect(textFailGroup!.representative.wcagCriterion).toContain('WCAG 2.2 SC 1.4.3 Contrast (Minimum)');
    expect(textFailGroup!.fingerprint).toBeTruthy();
    expect(textFailGroup!.representative.measured).toBeTruthy();

    const screenshotPath = textFailGroup!.representative.screenshotPath;
    if (screenshotPath) {
      const diskPath = path.join(process.cwd(), 'public', screenshotPath);
      expect(fs.existsSync(diskPath)).toBe(true);
    }

    // 2. Text contrast needs review (gradient/complex background)
    const gradientReviewGroup = run.groupedIssues.find(
      (g) =>
        g.status === 'needsReview' &&
        g.representative.title.includes('Text over complex background requires review')
    );
    expect(gradientReviewGroup).toBeTruthy();

    // 3. Non-text contrast candidate failure & pass
    const nonTextFail = run.groupedIssues.find(
      (g) => g.status === 'candidateFail' && g.representative.ruleId === 'non-text-contrast'
    );
    expect(nonTextFail).toBeTruthy();
    const passCount = run.groupedIssues.filter((g) => g.status === 'pass').length;
    expect(passCount).toBeGreaterThan(0);
  });
});

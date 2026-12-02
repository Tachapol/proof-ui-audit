import { test, expect } from '@playwright/test';
import type { AuditRun } from '../src/lib/schema/ux-issue';

test.describe('Phase 1: Target Size Vertical Slice', () => {
  test('executes end-to-end target size audit on local fixture and persists designer decision', async ({
    request,
  }) => {
    // 1. Run target-size fixture audit via API
    const response = await request.post('/api/audit', {
      data: { target: 'fixture://target-size-demo', autoDetectContext: false },
    });
    expect(response.ok(), await response.text()).toBe(true);
    const { run } = (await response.json()) as { run: AuditRun };

    // 2. Verify candidate failure grouped issue & WCAG metadata
    const failGroup = run.groupedIssues.find(
      (g) =>
        g.status === 'candidateFail' &&
        g.representative.title.includes('Interactive target below 24×24 CSS px')
    );
    expect(failGroup).toBeTruthy();
    expect(failGroup!.fingerprint).toBeTruthy();
    expect(failGroup!.representative.wcagCriterion).toContain(
      'WCAG 2.2 SC 2.5.8 Target Size (Minimum)'
    );

    // 3. Record designer decision (reprioritize with rationale)
    const decisionRes = await request.post('/api/decisions', {
      data: {
        runId: run.id,
        fingerprint: failGroup!.fingerprint,
        decision: 'reprioritize',
        newPriority: 'P0',
        reason: 'High-traffic action on mobile: verified candidate issue.',
      },
    });
    expect(decisionRes.ok(), await decisionRes.text()).toBe(true);

    // 4. Reload / re-fetch persisted run and verify decision
    const reloadedRes = await request.get(`/api/audit?id=${encodeURIComponent(run.id)}`);
    expect(reloadedRes.ok(), await reloadedRes.text()).toBe(true);
    const { run: reloadedRun } = (await reloadedRes.json()) as { run: AuditRun };
    const reloadedGroup = reloadedRun.groupedIssues.find(
      (g) => g.fingerprint === failGroup!.fingerprint
    );
    expect(reloadedGroup).toBeTruthy();
    expect(reloadedGroup!.currentPriority).toBe('P0');
    expect(reloadedGroup!.decisionHistory.length).toBeGreaterThan(0);
    expect(reloadedGroup!.decisionHistory.at(-1)?.reason).toBe(
      'High-traffic action on mobile: verified candidate issue.'
    );
  });
});

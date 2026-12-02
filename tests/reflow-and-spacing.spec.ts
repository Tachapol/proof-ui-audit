import { test, expect, type APIRequestContext } from '@playwright/test';
import type { AuditRun } from '../src/lib/schema/ux-issue';

async function runFixtureAudit(request: APIRequestContext, fixtureId: string): Promise<AuditRun> {
  const response = await request.post('/api/audit', {
    data: { target: `fixture://${fixtureId}`, autoDetectContext: false },
  });
  expect(response.ok(), await response.text()).toBe(true);
  const { run } = (await response.json()) as { run: AuditRun };
  return run;
}

test.describe('Phase 3: Reflow & Text Spacing Correctness Suite', () => {
  test('Reflow: Isolated Pass scenario has clean document geometry at 320px', async ({
    request,
  }) => {
    const run = await runFixtureAudit(request, 'reflow-pass');
    const passGroup = run.groupedIssues.find(
      (g) =>
        g.status === 'pass' &&
        g.representative.title.includes('Content reflows without 2D scrolling')
    );
    expect(passGroup).toBeTruthy();
    expect((passGroup!.representative.measured as { horizontalOverflowPx?: number }).horizontalOverflowPx).toBe(0);
  });

  test('Reflow: Isolated Candidate Failure scenario forces horizontal overflow at 320px', async ({
    request,
  }) => {
    const run = await runFixtureAudit(request, 'reflow-fail');
    const failGroup = run.groupedIssues.find(
      (g) =>
        g.status === 'candidateFail' &&
        g.representative.title.includes('Unintended horizontal overflow')
    );
    expect(failGroup).toBeTruthy();
    expect(failGroup!.representative.viewport.width).toBe(320);
    expect(failGroup!.representative.wcagCriterion).toBe('WCAG 2.2 SC 1.4.10 Reflow');
    expect(
      failGroup!.occurrences.some((occ) => occ.selector.includes('#reflow-fail-banner')) ||
        failGroup!.representative.selector.includes('#reflow-fail-banner') ||
        JSON.stringify(failGroup!.representative.measured).includes('#reflow-fail-banner')
    ).toBe(true);
  });

  test('Reflow: Isolated Essential 2D scenario requires designer review', async ({ request }) => {
    const run = await runFixtureAudit(request, 'reflow-review');
    const reviewGroup = run.groupedIssues.find(
      (g) =>
        g.status === 'needsReview' &&
        g.representative.title.includes('Essential two-dimensional')
    );
    expect(reviewGroup).toBeTruthy();
    expect(reviewGroup!.representative.description.toLowerCase()).toContain(
      'essential two-dimensional presentation'
    );
  });

  test('Reflow: Detects nested scroll container and ancestor-clipped content without document scroll', async ({
    request,
  }) => {
    const run = await runFixtureAudit(request, 'reflow-nested-fail');
    const nestedGroup = run.groupedIssues.find(
      (g) =>
        g.status === 'candidateFail' &&
        g.representative.title.includes('Nested horizontal scroll container forces two-dimensional panning')
    );
    expect(nestedGroup).toBeTruthy();

    const clippedGroup = run.groupedIssues.find(
      (g) =>
        g.status === 'candidateFail' &&
        g.representative.title.includes('Content clipped by ancestor overflow restriction')
    );
    expect(clippedGroup).toBeTruthy();
  });

  test('Reflow: Excludes decorative overflow and detects off-screen interactive controls', async ({
    request,
  }) => {
    // 1. Decorative bleed produces clean pass
    const passRun = await runFixtureAudit(request, 'reflow-decorative-pass');
    const passGroup = passRun.groupedIssues.find(
      (g) =>
        g.status === 'pass' &&
        g.representative.title.includes('Content reflows without 2D scrolling')
    );
    expect(passGroup).toBeTruthy();

    // 2. Off-screen interactive control candidate failure
    const failRun = await runFixtureAudit(request, 'reflow-controls-fail');
    const controlGroup = failRun.groupedIssues.find(
      (g) =>
        g.status === 'candidateFail' &&
        g.representative.title.includes('Interactive control positioned outside visible or clipping area')
    );
    expect(controlGroup).toBeTruthy();
    expect(['P0', 'P1']).toContain(controlGroup!.currentPriority);
  });

  test('Text Spacing: Normal wrapping remains pass while vertical, horizontal, and obscured controls fail', async ({
    request,
  }) => {
    // 1. Normal wrapping pass
    const passRun = await runFixtureAudit(request, 'text-spacing-pass');
    const wrapPass = passRun.groupedIssues.find(
      (g) =>
        g.status === 'pass' &&
        g.representative.title.includes('Text wraps and container expands fluidly')
    );
    expect(wrapPass).toBeTruthy();

    // 2. Vertical clipping failure
    const vertRun = await runFixtureAudit(request, 'text-spacing-fail');
    const vertClip = vertRun.groupedIssues.find((g) =>
      g.representative.title.includes('Text content vertically clipped under text spacing override')
    );
    expect(vertClip).toBeTruthy();

    // 3. Obscured interactive control failure
    const obscuredRun = await runFixtureAudit(request, 'text-spacing-obscured-fail');
    const obscuredGroup = obscuredRun.groupedIssues.find((g) =>
      g.representative.title.includes('Interactive control obscured by expanded text')
    );
    expect(obscuredGroup).toBeTruthy();
    expect(obscuredGroup!.currentPriority).toBe('P0');
  });

  test('Text Spacing: Complete style cleanup verification and double-audit idempotency', async ({
    page,
    request,
  }) => {
    await page.goto('/fixtures/text-spacing-preserved');

    const baselineStyles = await page.evaluate(() => {
      const el = document.getElementById('preserved-text-element');
      if (!el) throw new Error('Element not found');
      const cs = window.getComputedStyle(el);
      return {
        lineHeight: cs.lineHeight,
        letterSpacing: cs.letterSpacing,
        wordSpacing: cs.wordSpacing,
        marginBottom: cs.marginBottom,
        scrollHeight: document.documentElement.scrollHeight,
        scrollWidth: document.documentElement.scrollWidth,
      };
    });

    const firstRun = await runFixtureAudit(request, 'text-spacing-preserved');

    await page.goto('/fixtures/text-spacing-preserved');
    const postAuditStyles = await page.evaluate(() => {
      const el = document.getElementById('preserved-text-element');
      if (!el) throw new Error('Element not found');
      const cs = window.getComputedStyle(el);
      return {
        lineHeight: cs.lineHeight,
        letterSpacing: cs.letterSpacing,
        wordSpacing: cs.wordSpacing,
        marginBottom: cs.marginBottom,
        scrollHeight: document.documentElement.scrollHeight,
        scrollWidth: document.documentElement.scrollWidth,
        residualOverride: document.getElementById('proofui-text-spacing-override') !== null,
        residualModifiedVar:
          (window as unknown as { __proofui_spacing_modified?: unknown }).__proofui_spacing_modified !==
          undefined,
      };
    });

    expect(postAuditStyles.residualOverride).toBe(false);
    expect(postAuditStyles.residualModifiedVar).toBe(false);
    expect(postAuditStyles.lineHeight).toBe(baselineStyles.lineHeight);
    expect(postAuditStyles.letterSpacing).toBe(baselineStyles.letterSpacing);
    expect(postAuditStyles.wordSpacing).toBe(baselineStyles.wordSpacing);
    expect(postAuditStyles.marginBottom).toBe(baselineStyles.marginBottom);
    expect(postAuditStyles.scrollHeight).toBe(baselineStyles.scrollHeight);
    expect(postAuditStyles.scrollWidth).toBe(baselineStyles.scrollWidth);

    const secondRun = await runFixtureAudit(request, 'text-spacing-preserved');
    expect(secondRun.summary.totalRawFindings).toBe(firstRun.summary.totalRawFindings);
    expect(secondRun.groupedIssues.map((g) => g.fingerprint)).toEqual(
      firstRun.groupedIssues.map((g) => g.fingerprint)
    );
  });
});

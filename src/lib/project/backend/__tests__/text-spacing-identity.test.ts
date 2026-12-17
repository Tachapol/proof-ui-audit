import { once } from 'node:events';
import { createServer } from 'node:http';
import { describe, expect, it } from 'vitest';
import { runBrowserAudit, type ViewportExecution } from '@/lib/audit/browser';
import { adaptChecklistSummaryToEvidence } from '../../adapters';
import { desktop, mobile, summarizeProjectMeasurements } from '../measurements';

const viewports = [desktop, mobile];

async function auditSpacing(body: string, duringOverride = '') {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html' });
    response.end(`<!doctype html><html lang="en"><title>Spacing identity</title>
      <style>
        p { font: 16px/16px monospace; margin: 0; width: 200px }
        .clip { height: 18px; overflow: hidden }
      </style><body><main>${body}</main>
      <script>
        const [first, second] = document.querySelectorAll('p');
        const observer = new MutationObserver(() => {
          if (!first.style.lineHeight) return;
          observer.disconnect();
          ${duringOverride}
        });
        observer.observe(first, { attributes: true, attributeFilter: ['style'] });
      </script></body></html>`);
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected a local TCP server.');
    const localOrigin = `http://127.0.0.1:${address.port}`;
    const executions: ViewportExecution[] = [];
    const audit = await runBrowserAudit({
      url: localOrigin + '/', localOrigin, viewports, onExecution: (entry) => executions.push(entry),
      captureScreenshots: false, captureIssueScreenshots: false,
    });
    expect(executions.map((entry) => entry.loaded)).toEqual([true, true]);
    const summary = summarizeProjectMeasurements({ ...audit, executions, findings: {} });
    const metric = summary.items.find((item) => item.id === 'text-spacing')!;
    const evidence = adaptChecklistSummaryToEvidence({
      ownership: { projectId: 'prj_spacing', revisionId: 'rev_spacing', ownerScope: 'workspace' },
      pageId: 'page_spacing', summary,
    }).find((item) => item.metricId === metric.id)!;
    expect(evidence.observed.occurrences).toEqual(metric.occurrences);
    expect(evidence.observed.viewportMeasurements).toEqual(metric.measurements);
    return { metric, evidence, executions };
  } finally {
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
}

describe('Project text-spacing measurement identity', () => {
  it.each([
    ['no IDs', '', ''],
    ['duplicate IDs', 'id="shared"', ''],
    ['reordered nodes', '', 'first.before(second)'],
  ])('measures each paragraph independently with %s', async (_, id, mutation) => {
    const { metric, evidence } = await auditSpacing(`
      <p ${id} data-text-spacing-target="true">Good</p>
      <p ${id} data-text-spacing-target="true" class="clip">Second</p>`, mutation);

    expect(evidence.status).toBe('failed');
    expect(metric.measurements).toEqual(viewports.map((viewport) => ({
      viewport, executionStatus: 'completed', applicability: 'applicable', outcome: 'fail',
    })));
    const selectors = metric.occurrences.slice(0, 2).map((row) => row.selector);
    expect(new Set(selectors).size).toBe(2);
    for (const viewport of viewports) {
      const rows = metric.occurrences.filter((row) => row.viewport.width === viewport.width);
      expect(rows).toMatchObject([
        { viewport, selector: selectors[0], status: 'pass', measured: {
          baselineHeight: 16, candidateScrollHeight: 24, candidateClientHeight: 24, clipDeficitPx: 0,
        } },
        { viewport, selector: selectors[1], status: 'candidateFail', measured: {
          baselineHeight: 18, candidateScrollHeight: 24, candidateClientHeight: 18, clipDeficitPx: 6,
        } },
      ]);
    }
  }, 15_000);

  it.each([
    ['removed', 'second.remove()'],
    ['replaced by an identical clone', 'second.replaceWith(second.cloneNode(true))'],
    ['duplicated during the override', 'second.after(second.cloneNode(true))'],
  ])('cannot certify a pass when a target is %s', async (_, mutation) => {
    const { metric, evidence, executions } = await auditSpacing(`
      <p data-text-spacing-target="true">Good</p>
      <p data-text-spacing-target="true">Second</p>`, mutation);

    expect(evidence.status).toBe('not_evaluated');
    expect(evidence.notEvaluatedReason).toMatch(/1280px: .+320px: .+/);
    for (const [index, viewport] of viewports.entries()) {
      expect(executions[index].completed).not.toContain('text-spacing');
      expect(metric.measurements[index]).toMatchObject({
        viewport, executionStatus: 'partial', outcome: null, reason: expect.stringMatching(/target/i),
      });
    }
  }, 15_000);

  it('keeps a desktop pass local when the only mobile target is replaced', async () => {
    const { metric, evidence } = await auditSpacing(
      '<p id="only" data-text-spacing-target="true">Good</p>',
      'if (innerWidth === 320) first.replaceWith(first.cloneNode(true))',
    );

    expect(evidence.status).toBe('not_evaluated');
    expect(evidence.viewport).toEqual(desktop);
    expect(evidence.notEvaluatedReason).toMatch(/^320px: .+target/i);
    expect(metric.measurements).toMatchObject([
      { viewport: desktop, executionStatus: 'completed', outcome: 'pass' },
      { viewport: mobile, executionStatus: 'error', outcome: null },
    ]);
    expect(metric.occurrences).toMatchObject([{ viewport: desktop, selector: '#only', status: 'pass' }]);
  }, 15_000);

  it('preserves a measured failure when another target is replaced under the same ID', async () => {
    const { metric, evidence } = await auditSpacing(`
      <p id="clip" data-text-spacing-target="true" class="clip">Clipped</p>
      <p id="other" data-text-spacing-target="true">Other</p>`, 'second.replaceWith(second.cloneNode(true))');

    expect(evidence.status).toBe('failed');
    expect(metric.occurrences).toMatchObject(viewports.map((viewport) => ({
      viewport, selector: '#clip', status: 'candidateFail', measured: { clipDeficitPx: 6 },
    })));
    expect(metric.measurements).toMatchObject(viewports.map((viewport) => ({
      viewport, executionStatus: 'partial', outcome: 'fail', reason: expect.stringMatching(/target/i),
    })));
  }, 15_000);

  it('keeps a genuine clean pass and the original unique ID selector', async () => {
    const { metric, evidence } = await auditSpacing('<p id="clean" data-text-spacing-target="true">Good</p>');
    expect(evidence.status).toBe('passed');
    expect(metric.occurrences).toMatchObject(viewports.map((viewport) => ({
      viewport, selector: '#clean', status: 'pass',
    })));
  }, 15_000);
});

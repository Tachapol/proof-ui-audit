import { runBrowserAudit, type ViewportExecution } from '@/lib/audit/browser';
import { evaluateDomChecklistMetrics } from '@/lib/checklist/dom-evaluators';
import { saveSandboxSnippet } from '@/lib/sandbox/store';
import { desktop, mobile, type PageMeasurements } from './measurements';

export async function measureProjectPage(html: string, localOrigin: string): Promise<PageMeasurements> {
  const snippet = saveSandboxSnippet(html);
  const url = `${localOrigin}/api/sandbox/render?id=${snippet.id}`;
  const executions: ViewportExecution[] = [];
  let findings: PageMeasurements['findings'] = {};
  let focusPending = false;
  let domError: string | undefined;
  const [audit] = await Promise.all([
    runBrowserAudit({
      url, localOrigin, viewports: [desktop, mobile], enablePilotMetrics: true,
      captureScreenshots: false, captureIssueScreenshots: false, timeoutMs: 15000,
      onExecution: (execution) => executions.push(execution),
    }),
    evaluateDomChecklistMetrics(url, localOrigin, (partial, pending) => {
      findings = partial;
      focusPending = pending;
    })
      .then((result) => { findings = result.findings; })
      .catch((error: unknown) => { domError = error instanceof Error ? error.message : 'DOM extraction failed.'; }),
  ]);
  return { executions, findings, domError, focusPending, issues: audit.issues, metricResults: audit.metricResults, errors: audit.errors };
}

import { runFullChecklistAudit } from '@/lib/checklist/dom-evaluators';
import { projectAuditOrigin } from './config';
import { ProjectAuditWorker } from './jobs';
import { ProjectStore } from './store';

const workerGlobals = globalThis as typeof globalThis & { proofuiProjectWorkerStarted?: boolean };

export function startProjectWorker() {
  const origin = projectAuditOrigin();
  if (!origin || workerGlobals.proofuiProjectWorkerStarted) return;
  workerGlobals.proofuiProjectWorkerStarted = true;
  const worker = new ProjectAuditWorker(new ProjectStore(), async (html) =>
    (await runFullChecklistAudit({ html, localOrigin: origin })).summary,
  );
  const poll = async () => {
    let processed = false;
    try {
      // The sandbox endpoint returning 400 with no snippet ID confirms the route is ready.
      const response = await fetch(origin + '/api/sandbox/render', {
        signal: AbortSignal.timeout(5000), cache: 'no-store', redirect: 'error',
      }).catch(() => undefined);
      if (response?.status === 400) processed = await worker.runOnce();
      await response?.body?.cancel();
    } catch (error) {
      console.error('Project audit worker poll failed', error);
    } finally {
      setTimeout(poll, processed ? 0 : 1000).unref();
    }
  };
  setTimeout(poll, 1000).unref();
}

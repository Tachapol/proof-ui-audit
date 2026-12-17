import { measureProjectPage } from './audit-page';
import { projectAuditOrigin } from './config';
import { ProjectAuditWorker } from './jobs';
import { ProjectStore } from './store';
import { recordQueueError, recordWorkerHeartbeat, recordWorkerProbe, registerWorkerHealth } from './worker-health';

export async function pollProjectWorker(origin: string, runOnce: () => Promise<boolean>) {
  recordWorkerHeartbeat('probing');
  try {
    // The sandbox endpoint returning 400 with no snippet ID confirms the route is ready.
    const response = await fetch(origin + '/api/sandbox/render', {
      signal: AbortSignal.timeout(5000), cache: 'no-store', redirect: 'error',
    }).catch(() => undefined);
    const failure = !response ? 'sandbox_unreachable' :
      response.status !== 400 ? 'unexpected_sandbox_response' : undefined;
    recordWorkerProbe(failure);
    await response?.body?.cancel().catch(() => undefined);
    if (failure) return false;

    recordWorkerHeartbeat('processing');
    return await runOnce();
  } catch (error) {
    recordQueueError();
    console.error('Project audit worker poll failed', error);
    return false;
  } finally {
    recordWorkerHeartbeat('idle');
  }
}

export function startProjectWorker() {
  const origin = projectAuditOrigin();
  if (!origin || !registerWorkerHealth()) return;
  const worker = new ProjectAuditWorker(new ProjectStore(), (html) => measureProjectPage(html, origin));
  const poll = async () => {
    const processed = await pollProjectWorker(origin, () => worker.runOnce());
    setTimeout(poll, processed ? 0 : 1000).unref();
  };
  setTimeout(poll, 1000).unref();
}

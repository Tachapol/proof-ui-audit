import type { ProjectJobRecord } from '../schema';
import { projectAuditOrigin } from './config';

const HEARTBEAT_STALE_MS = 15_000;
const PAGE_STALL_MS = 120_000;
const DIAGNOSTIC_POLL_MS = 5_000;

type WorkerFailure = 'sandbox_unreachable' | 'unexpected_sandbox_response' | 'queue_error';
type WorkerPhase = 'idle' | 'probing' | 'processing';
type WorkerState = {
  phase: WorkerPhase;
  startedAt: number;
  lastHeartbeatAt: number;
  lastProbeAt?: number;
  lastSuccessfulProbeAt?: number;
  failure?: WorkerFailure;
};

const workerGlobals = globalThis as typeof globalThis & { proofuiProjectWorkerHealth?: WorkerState };

export function registerWorkerHealth() {
  if (workerGlobals.proofuiProjectWorkerHealth) return false;
  const at = Date.now();
  workerGlobals.proofuiProjectWorkerHealth = { phase: 'idle', startedAt: at, lastHeartbeatAt: at };
  return true;
}

export function recordWorkerHeartbeat(phase: WorkerPhase) {
  const state = workerGlobals.proofuiProjectWorkerHealth;
  if (!state) return;
  state.phase = phase;
  state.lastHeartbeatAt = Date.now();
}

export function recordWorkerProbe(failure?: Exclude<WorkerFailure, 'queue_error'>) {
  const state = workerGlobals.proofuiProjectWorkerHealth;
  if (!state) return;
  state.lastProbeAt = Date.now();
  if (!failure) state.lastSuccessfulProbeAt = state.lastProbeAt;
  state.failure = failure;
}

export function recordQueueError() {
  const state = workerGlobals.proofuiProjectWorkerHealth;
  if (state) state.failure = 'queue_error';
}

export type WorkerHealth = {
  status: 'disabled' | 'starting' | 'ready' | 'unavailable';
  reason: WorkerFailure | 'not_configured' | 'invalid_configuration' | 'worker_not_started' | 'heartbeat_stale' | null;
  phase: WorkerPhase | null;
  startedAt: string | null;
  lastHeartbeatAt: string | null;
  lastProbeAt: string | null;
  lastSuccessfulProbeAt: string | null;
};

const timestamp = (at?: number) => at === undefined ? null : new Date(at).toISOString();

export function workerHealth(at = Date.now()): WorkerHealth {
  const empty = { phase: null, startedAt: null, lastHeartbeatAt: null, lastProbeAt: null, lastSuccessfulProbeAt: null };
  try {
    if (!projectAuditOrigin()) return { ...empty, status: 'disabled', reason: 'not_configured' };
  } catch {
    return { ...empty, status: 'unavailable', reason: 'invalid_configuration' };
  }

  const state = workerGlobals.proofuiProjectWorkerHealth;
  if (!state) return { ...empty, status: 'unavailable', reason: 'worker_not_started' };
  // A polling cycle can spend much longer rendering a page than checking the sandbox.
  const staleAfter = state.phase === 'processing' ? PAGE_STALL_MS : HEARTBEAT_STALE_MS;
  const reason = at - state.lastHeartbeatAt >= staleAfter ? 'heartbeat_stale' : state.failure ?? null;
  return {
    status: reason ? 'unavailable' : state.lastSuccessfulProbeAt === undefined ? 'starting' : 'ready',
    reason,
    phase: state.phase,
    startedAt: timestamp(state.startedAt),
    lastHeartbeatAt: timestamp(state.lastHeartbeatAt),
    lastProbeAt: timestamp(state.lastProbeAt),
    lastSuccessfulProbeAt: timestamp(state.lastSuccessfulProbeAt),
  };
}

export function jobAvailability(job: ProjectJobRecord, at = Date.now()) {
  if (job.status !== 'queued' && job.status !== 'running') return undefined;
  const worker = workerHealth(at);

  // Job progress is read from durable state. A worker restart resets health, but keeps these timestamps.
  const lastProgress = job.tasks.reduce((latest, task) => Math.max(
    latest, Date.parse(task.startedAt ?? job.createdAt), Date.parse(task.completedAt ?? job.createdAt),
  ), Date.parse(job.startedAt ?? job.createdAt));
  const runningPage = job.tasks.find((task) => task.kind === 'audit_page' && task.status === 'running');
  const pageStalled = runningPage?.startedAt && at - Date.parse(runningPage.startedAt) >= PAGE_STALL_MS;
  const code = pageStalled ? 'page_attempt_stalled' : worker.status !== 'ready' ? 'worker_not_ready' : null;
  return {
    worker,
    diagnostics: {
      code,
      stalled: !!pageStalled || (worker.status !== 'ready' && at - lastProgress >= HEARTBEAT_STALE_MS),
      lastProgressAt: timestamp(lastProgress),
      pageId: pageStalled ? runningPage.targetId : null,
      pollAfterMs: code ? DIAGNOSTIC_POLL_MS : 1000,
    },
  };
}

export type JobAvailabilityDiagnostics = NonNullable<ReturnType<typeof jobAvailability>>['diagnostics'];

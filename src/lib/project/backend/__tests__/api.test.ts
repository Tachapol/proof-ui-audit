import { once } from 'node:events';
import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from '@playwright/test';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { evaluateTargetSize } from '@/lib/audit/rules/target-size';
import { evaluateReflow } from '@/lib/audit/rules/reflow';
import { unavailablePilotMetric } from '@/lib/audit/pilot-metrics';
import { evaluateDomChecklistMetrics } from '@/lib/checklist/dom-evaluators';
import { GET, POST } from '@/app/api/projects/[[...parts]]/route';
import { desktop, mobile, summarizeProjectMeasurements, type PageMeasurements } from '../measurements';
import { measureProjectPage } from '../audit-page';
import { ProjectAuditWorker } from '../jobs';
import { ProjectStore } from '../store';
import { pollProjectWorker } from '../worker';
import { registerWorkerHealth } from '../worker-health';

const measurements: PageMeasurements = {
  issues: [], metricResults: [], errors: [],
  executions: [desktop, mobile].map((viewport) => ({ viewport, loaded: true, completed: [], noCandidates: [], errors: {} })),
  findings: {
    'document-metadata': {
      id: 'document-metadata', status: 'pass', measuredSummary: 'Title and language present.',
      affectedCount: 0, samples: [], recommendation: 'Keep title and language.',
    },
  },
};
const bundle = {
  projectName: 'Storefront',
  entryRoute: '/store/',
  pages: [
    { filename: 'index.html', routePath: '/store/', html: '<title>Store</title><a href="cart.html?x=1#top">Cart</a><a href="../missing.html">Missing</a><a href="https://example.com">External</a>' },
    { filename: 'cart.html', routePath: '/store/cart.html', html: '<title>Cart</title><base href="/store/"><a href="./">Store</a><a href="mailto:store@example.com">Email</a>' },
  ],
};
const call = (method: 'GET' | 'POST', parts: string[] = [], body?: unknown) => {
  const request = new Request('http://localhost/api/projects/' + parts.join('/'), {
    method,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return (method === 'GET' ? GET : POST)(request, { params: Promise.resolve({ parts }) });
};

async function importBundle() {
  const response = await call('POST', [], bundle);
  expect(response.status).toBe(201);
  return response.json();
}

describe('P0 project API and durable jobs', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await mkdtemp(path.join(tmpdir(), 'proofui-p0-'));
    vi.stubEnv('PROOFUI_PROJECT_DATA_DIR', directory);
    vi.stubEnv('PROOFUI_PROJECT_AUDIT_ORIGIN', 'http://127.0.0.1:3123');
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.restoreAllMocks();
    await rm(directory, { recursive: true, force: true });
  });

  it('imports HTML, builds static navigation, and reads the graph from a fresh store', async () => {
    const { projectId, revision, graph } = await importBundle();
    const [home, cart] = graph.pages;
    expect(graph.entryPageId).toBe(home.pageId);
    expect(home.coverage).toMatchObject({ applicable: 0, notEvaluated: 36 });
    expect(cart.title).toBe('Cart');
    expect(graph.edges).toMatchObject([
      { fromNodeId: home.pageId, toNodeId: cart.pageId, hrefOrAction: 'cart.html?x=1#top', targetKind: 'internal_page' },
      { toNodeId: '/missing.html', targetKind: 'missing_target' },
      { toNodeId: 'https://example.com/', verificationStatus: 'external_unchecked' },
      { fromNodeId: cart.pageId, toNodeId: home.pageId },
    ]);
    const stored = await new ProjectStore(directory).read(projectId);
    expect(stored.htmlByPage[cart.pageId]).toBe(bundle.pages[1].html);
    expect(revision.contentManifest[1].contentHash).toBe(cart.contentHash);
    const read = await call('GET', [projectId, 'graph']);
    expect(read.headers.get('cache-control')).toBe('no-store');
    expect(await read.json()).toEqual({ graph });
    expect(await (await call('GET')).json()).toEqual({
      projects: [{ projectId, projectName: bundle.projectName, revisionId: revision.revisionId, pageCount: 2 }],
    });
    expect(await (await call('GET', [projectId])).text()).not.toContain('<title>');
  });

  it('validates routes, input size, IDs, and disabled workers', async () => {
    expect((await call('POST', [], { ...bundle, pages: [bundle.pages[0], bundle.pages[0]] })).status).toBe(400);
    expect((await call('POST', [], { ...bundle, entryRoute: '/missing' })).status).toBe(400);
    expect((await call('GET', ['../oops'])).status).toBe(400);
    expect((await call('GET', ['prj_missing'])).status).toBe(404);
    const huge = new Request('http://localhost/api/projects', {
      method: 'POST', headers: { 'Content-Length': '9000000' }, body: '{}',
    });
    expect((await POST(huge, { params: Promise.resolve({}) })).status).toBe(413);
    const { projectId } = await importBundle();
    vi.stubEnv('PROOFUI_PROJECT_AUDIT_ORIGIN', '');
    expect((await call('POST', [projectId, 'jobs'], {})).status).toBe(503);
  });

  it('reports worker startup, probe failures and recovery without replacing queued jobs', async () => {
    const origin = 'http://127.0.0.1:3123';
    vi.stubGlobal('proofuiProjectWorkerHealth', undefined);
    vi.useFakeTimers({ toFake: ['Date'] });
    const startedAt = new Date('2026-12-17T12:00:00Z');
    vi.setSystemTime(startedAt);

    vi.stubEnv('PROOFUI_PROJECT_AUDIT_ORIGIN', '');
    const disabled = await call('GET', ['worker']);
    expect(disabled.status).toBe(200);
    expect(disabled.headers.get('cache-control')).toBe('no-store');
    expect((await disabled.json()).worker).toMatchObject({
      status: 'disabled', reason: 'not_configured', lastHeartbeatAt: null, lastSuccessfulProbeAt: null,
    });

    vi.stubEnv('PROOFUI_PROJECT_AUDIT_ORIGIN', origin);
    expect((await (await call('GET', ['worker'])).json()).worker).toMatchObject({
      status: 'unavailable', reason: 'worker_not_started',
    });
    expect(registerWorkerHealth()).toBe(true);
    expect(registerWorkerHealth()).toBe(false);
    expect((await (await call('GET', ['worker'])).json()).worker).toMatchObject({
      status: 'starting', reason: null, startedAt: startedAt.toISOString(), lastProbeAt: null,
    });

    const { projectId, revision, graph } = await importBundle();
    const body = { revisionId: revision.revisionId, idempotencyKey: 'worker-recovery', pageIds: [graph.pages[0].pageId] };
    const submission = await call('POST', [projectId, 'jobs'], body);
    expect(submission.status).toBe(202);
    const queued = await submission.json();
    const location = [projectId, 'jobs', queued.job.jobId];
    const audit = vi.fn(async () => measurements);
    const worker = new ProjectAuditWorker(new ProjectStore(directory), audit);
    const runOnce = vi.fn(() => worker.runOnce());
    const probe = vi.fn().mockRejectedValueOnce(new Error('Internal connection detail'))
      .mockResolvedValueOnce(new Response(null, { status: 503 }))
      .mockResolvedValueOnce(new Response(null, { status: 400 }));
    vi.stubGlobal('fetch', probe);

    await expect(pollProjectWorker(origin, runOnce)).resolves.toBe(false);
    const paused = await (await call('GET', location)).json();
    expect(paused.worker).toMatchObject({ status: 'unavailable', reason: 'sandbox_unreachable', lastSuccessfulProbeAt: null });
    expect(paused.diagnostics).toMatchObject({ code: 'worker_not_ready', stalled: false, pollAfterMs: 5000 });
    expect(JSON.stringify(paused.worker)).not.toContain('Internal connection detail');

    vi.setSystemTime(startedAt.getTime() + 20_000);
    await expect(pollProjectWorker(origin, runOnce)).resolves.toBe(false);
    const stalled = await (await call('GET', location)).json();
    expect(stalled.job).toEqual(queued.job);
    expect(stalled.pages[0]).toMatchObject({ status: 'pending', attemptCount: 0 });
    expect(stalled.worker).toMatchObject({
      status: 'unavailable', reason: 'unexpected_sandbox_response',
      lastHeartbeatAt: new Date().toISOString(), lastProbeAt: new Date().toISOString(),
    });
    expect(stalled.diagnostics).toMatchObject({
      code: 'worker_not_ready', stalled: true, lastProgressAt: queued.job.createdAt,
    });
    expect(runOnce).not.toHaveBeenCalled();
    const replay = await call('POST', [projectId, 'jobs'], body);
    expect(replay.status).toBe(200);
    expect(await replay.json()).toEqual(queued);

    await expect(pollProjectWorker(origin, runOnce)).resolves.toBe(true);
    expect(audit).toHaveBeenCalledTimes(1);
    const done = await (await call('GET', location)).json();
    expect(done.job).toMatchObject({ jobId: queued.job.jobId, status: 'completed' });
    expect(done.pages[0].checkpoint.jobId).toBe(queued.job.jobId);
    expect(done).not.toHaveProperty('diagnostics');
    expect((await (await call('GET', ['worker'])).json()).worker).toMatchObject({
      status: 'ready', reason: null, phase: 'idle', lastSuccessfulProbeAt: new Date().toISOString(),
    });
  });

  it('keeps cancellation and conflict behavior while the worker heartbeat is stale', async () => {
    vi.stubGlobal('proofuiProjectWorkerHealth', undefined);
    vi.useFakeTimers({ toFake: ['Date'] });
    registerWorkerHealth();
    const { projectId, revision } = await importBundle();
    const body = { revisionId: revision.revisionId, idempotencyKey: 'before-heartbeat-loss' };
    const queued = await (await call('POST', [projectId, 'jobs'], body)).json();

    vi.setSystemTime(Date.now() + 16_000);
    const location = [projectId, 'jobs', queued.job.jobId];
    const stale = await (await call('GET', location)).json();
    expect(stale.worker).toMatchObject({ status: 'unavailable', reason: 'heartbeat_stale' });
    expect(stale.diagnostics).toMatchObject({ code: 'worker_not_ready', stalled: true });
    const conflict = await call('POST', [projectId, 'jobs'], { ...body, idempotencyKey: 'competing-while-stale' });
    expect(conflict.status).toBe(409);
    expect(conflict.headers.get('location')).toBe(queued.jobUrl);
    expect((await conflict.json()).error.activeJobId).toBe(queued.job.jobId);

    const cancellation = await call('POST', [...location, 'cancel']);
    expect(cancellation.status).toBe(200);
    const cancelled = await cancellation.json();
    expect(cancelled.job.status).toBe('cancelled');
    expect(await (await call('GET', location)).json()).toEqual(cancelled);
  });

  it('distinguishes busy processing from an overdue page attempt without changing job state', async () => {
    vi.stubGlobal('proofuiProjectWorkerHealth', undefined);
    vi.useFakeTimers({ toFake: ['Date'] });
    registerWorkerHealth();
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(null, { status: 400 })));

    const { projectId, revision, graph } = await importBundle();
    const pageId = graph.pages[0].pageId;
    const { job } = await (await call('POST', [projectId, 'jobs'], {
      revisionId: revision.revisionId, idempotencyKey: 'slow-page-attempt', pageIds: [pageId],
    })).json();
    let release!: (result: PageMeasurements) => void;
    let signal!: () => void;
    const started = new Promise<void>((resolve) => { signal = resolve; });
    const audit = new Promise<PageMeasurements>((resolve) => { release = resolve; });
    const worker = new ProjectAuditWorker(new ProjectStore(directory), () => { signal(); return audit; });
    const poll = pollProjectWorker('http://127.0.0.1:3123', () => worker.runOnce());
    await started;

    const location = [projectId, 'jobs', job.jobId];
    try {
      vi.setSystemTime(Date.now() + 30_000);
      const busy = await (await call('GET', location)).json();
      expect(busy.worker).toMatchObject({ status: 'ready', phase: 'processing' });
      expect(busy.diagnostics).toMatchObject({ stalled: false, code: null, pollAfterMs: 1000 });

      vi.setSystemTime(Date.now() + 90_000);
      const overdue = await (await call('GET', location)).json();
      expect(overdue.worker).toMatchObject({ status: 'unavailable', reason: 'heartbeat_stale', phase: 'processing' });
      expect(overdue.diagnostics).toMatchObject({
        code: 'page_attempt_stalled', stalled: true, pageId, lastProgressAt: busy.job.tasks[0].startedAt,
      });
      expect(overdue.job).toEqual(busy.job);
      expect(overdue.pages[0]).not.toHaveProperty('checkpoint');
    } finally {
      release(measurements);
      await poll;
    }
    const done = await (await call('GET', location)).json();
    expect(done.job.status).toBe('completed');
    expect(done.pages[0].checkpoint.jobId).toBe(job.jobId);
  });

  it('deduplicates concurrent submissions and checkpoints partial coverage after a page fails twice', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { projectId, revision, graph } = await importBundle();
    const request = { revisionId: revision.revisionId, idempotencyKey: 'first-audit' };
    const responses = await Promise.all([call('POST', [projectId, 'jobs'], request), call('POST', [projectId, 'jobs'], request)]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 202]);
    const [{ job }, replay] = await Promise.all(responses.map((response) => response.json()));
    expect(replay.job.jobId).toBe(job.jobId);
    const incompatible = await call('POST', [projectId, 'jobs'], { ...request, pageIds: [graph.pages[0].pageId] });
    expect(incompatible.status).toBe(409);
    expect(await incompatible.json()).toMatchObject({
      error: { code: 'conflict', activeJobId: job.jobId, revisionId: revision.revisionId },
    });
    const location = [projectId, 'jobs', job.jobId];
    const pageId = graph.pages[0].pageId;
    expect((await call('GET', [...location, 'results', pageId])).status).toBe(404);

    const run = vi.fn(async (html: string) => {
      if (html.includes('<title>Cart')) throw new Error('injected browser failure');
      return measurements;
    });
    const firstWorker = new ProjectAuditWorker(new ProjectStore(directory), run);
    await Promise.all([firstWorker.runOnce(), firstWorker.runOnce()]);
    expect(run).toHaveBeenCalledTimes(1);
    expect((await (await call('GET', location)).json()).progress.percent).toBe(50);

    const restarted = new ProjectAuditWorker(new ProjectStore(directory), run);
    expect(await restarted.runOnce()).toBe(true);
    expect(await restarted.runOnce()).toBe(true);
    expect(await restarted.runOnce()).toBe(false);
    const final = await (await call('GET', location)).json();
    expect(final.job.status).toBe('completed_partial');
    expect(final.progress).toEqual({ totalPages: 2, finishedPages: 2, percent: 100 });
    expect(final.pages[1]).toMatchObject({ status: 'failed', attemptCount: 2 });
    const result = await (await call('GET', [...location, 'results', pageId])).json();
    expect(result.summary).toEqual(summarizeProjectMeasurements(measurements));
    expect(result.coverage.applicable + result.coverage.notApplicable + result.coverage.notEvaluated).toBe(36);
    const { project } = await (await call('GET', [projectId])).json();
    expect(project.evidence).toHaveLength(36);
    expect(project.graph.pages[1].coverage.notEvaluated).toBe(36);
  });

  it('admits only one active job for concurrent distinct keys and recovers job selection', async () => {
    const { projectId, revision, graph } = await importBundle();
    const request = { revisionId: revision.revisionId };
    const jobs = [projectId, 'jobs'];
    const requests = graph.pages.map((page: { pageId: string }, index: number) => ({
      ...request, idempotencyKey: `client-key-${index}`, pageIds: [page.pageId],
    }));
    const responses = await Promise.all(requests.map((body: unknown) => call('POST', jobs, body)));
    expect(responses.map((response) => response.status).sort()).toEqual([202, 409]);
    const winner = responses.findIndex((response) => response.status === 202);
    const accepted = await responses[winner].json();
    const rejected = responses[1 - winner];
    expect(rejected.headers.get('location')).toBe(accepted.jobUrl);
    expect(await rejected.json()).toMatchObject({
      error: { code: 'active_job_conflict', activeJobId: accepted.job.jobId, revisionId: revision.revisionId },
    });

    const replay = await call('POST', jobs, requests[winner]);
    expect(replay.status).toBe(200);
    expect((await replay.json()).job.jobId).toBe(accepted.job.jobId);
    const { project, auditSelection } = await (await call('GET', [projectId])).json();
    expect(project.jobs).toHaveLength(1);
    expect(auditSelection).toEqual({
      revisionId: revision.revisionId, activeJobId: accepted.job.jobId, defaultJobId: accepted.job.jobId,
    });

    const oldLocation = [...jobs, accepted.job.jobId];
    const cancelled = await (await call('POST', [...oldLocation, 'cancel'])).json();
    expect(cancelled.job.status).toBe('cancelled');
    expect(cancelled.pages[0]).not.toHaveProperty('resultsUrl');

    const retryResponse = await call('POST', jobs, { ...requests[winner], idempotencyKey: 'user-retry' });
    expect(retryResponse.status).toBe(202);
    const retry = await retryResponse.json();
    expect(retry.job.jobId).not.toBe(accepted.job.jobId);
    const replayOld = await call('POST', jobs, requests[winner]);
    expect(replayOld.status).toBe(200);
    expect(await replayOld.json()).toEqual(cancelled);
    expect(await (await call('POST', [...oldLocation, 'cancel'])).json()).toEqual(cancelled);

    const reopened = await (await call('GET', [projectId])).json();
    expect(reopened.auditSelection).toMatchObject({ activeJobId: retry.job.jobId, defaultJobId: retry.job.jobId });
    expect((await (await call('GET', [...jobs, retry.job.jobId])).json()).job.status).toBe('queued');
    await new ProjectAuditWorker(new ProjectStore(directory), async () => measurements).runOnce();
    const completed = await (await call('GET', [projectId])).json();
    expect(completed.auditSelection).toMatchObject({ activeJobId: null, defaultJobId: retry.job.jobId });
    expect(await (await call('GET', oldLocation)).json()).toEqual(cancelled);
  });

  it('isolates current-job checkpoints from retained evidence after a cancelled rerun', async () => {
    const { projectId, revision, graph } = await importBundle();
    const [home, cart] = graph.pages;
    const start = (idempotencyKey: string) => call('POST', [projectId, 'jobs'], {
      revisionId: revision.revisionId, idempotencyKey,
    });
    const jobs = [projectId, 'jobs'];
    const baseline = await (await start('initial-audit')).json();
    const store = new ProjectStore(directory);
    const firstWorker = new ProjectAuditWorker(store, async () => measurements);
    await firstWorker.runOnce();
    await firstWorker.runOnce();

    const baselinePath = [...jobs, baseline.job.jobId];
    const original = await (await call('GET', [...baselinePath, 'results', home.pageId])).json();
    const originalJob = await (await call('GET', baselinePath)).json();
    expect(original.checkpoint).toEqual({
      jobId: baseline.job.jobId, revisionId: revision.revisionId, completedAt: originalJob.job.tasks[0].completedAt,
    });
    expect(original.evidence).toHaveLength(36);
    for (const row of original.evidence) expect(row.auditCheckpoint).toEqual(original.checkpoint);

    const rerun = await (await start('second-audit')).json();
    const rerunPath = [...jobs, rerun.job.jobId];
    expect((await call('GET', [...rerunPath, 'results', home.pageId])).status).toBe(404);
    expect(rerun.pages[0]).not.toHaveProperty('checkpoint');
    const beforeRerun = await (await call('GET', [projectId])).json();
    expect(beforeRerun.project.graph.pages[0].latestAuditCheckpoint).toEqual(original.checkpoint);

    let release!: (result: PageMeasurements) => void;
    let signal!: () => void;
    const started = new Promise<void>((resolve) => { signal = resolve; });
    const audit = new Promise<PageMeasurements>((resolve) => { release = resolve; });
    const tick = new ProjectAuditWorker(store, () => { signal(); return audit; }).runOnce();
    await started;
    try {
      const cancelling = await (await call('POST', [...rerunPath, 'cancel'])).json();
      expect(cancelling.job.status).toBe('running');
      expect(cancelling.pages[1]).toMatchObject({ status: 'cancelled' });
      const conflict = await start('third-audit');
      expect(conflict.status).toBe(409);
      expect((await conflict.json()).error.activeJobId).toBe(rerun.job.jobId);
    } finally {
      release({ ...measurements, findings: { 'document-metadata': {
        ...measurements.findings['document-metadata'], status: 'fail', measuredSummary: 'Updated result',
      } } });
      await tick;
    }

    const end = await (await call('GET', rerunPath)).json();
    expect(end.job.status).toBe('cancelled');
    expect(end.progress.percent).toBe(100);
    const updated = await (await call('GET', [...rerunPath, 'results', home.pageId])).json();
    expect(end.pages[0].checkpoint).toEqual(updated.checkpoint);
    expect(updated.checkpoint).toEqual({
      jobId: rerun.job.jobId, revisionId: revision.revisionId, completedAt: end.job.tasks[0].completedAt,
    });
    expect(updated.evidence).toContainEqual(expect.objectContaining({
      metricId: 'document-metadata', status: 'failed', auditCheckpoint: updated.checkpoint,
    }));
    expect(end.pages[1]).not.toHaveProperty('resultsUrl');
    expect((await call('GET', [...rerunPath, 'results', cart.pageId])).status).toBe(404);
    expect(await (await call('GET', [...baselinePath, 'results', home.pageId])).json()).toEqual(original);

    const reopened = await (await call('GET', [projectId])).json();
    expect(reopened.project.graph.pages.map((page: { latestAuditCheckpoint: { jobId: string } }) =>
      page.latestAuditCheckpoint.jobId)).toEqual([rerun.job.jobId, baseline.job.jobId]);
    expect(reopened.project.evidence).toHaveLength(72);
    expect(reopened.project.evidence).toContainEqual(expect.objectContaining({
      pageId: cart.pageId, auditCheckpoint: expect.objectContaining({ jobId: baseline.job.jobId }),
    }));
    expect(reopened.auditSelection.activeJobId).toBeNull();
  });

  it('keeps historical summaries readable without assigning a job to legacy workspace evidence', async () => {
    const { projectId, revision, graph } = await importBundle();
    const pageId = graph.pages[0].pageId;
    const { job } = await (await call('POST', [projectId, 'jobs'], {
      revisionId: revision.revisionId, idempotencyKey: 'legacy-audit', pageIds: [pageId],
    })).json();
    const store = new ProjectStore(directory);
    await new ProjectAuditWorker(store, async () => measurements).runOnce();
    const location = [projectId, 'jobs', job.jobId, 'results', pageId];
    const current = await (await call('GET', location)).json();
    await store.update(projectId, (snapshot) => {
      const { project, results } = snapshot;
      delete results[job.jobId][pageId].checkpoint;
      delete results[job.jobId][pageId].evidence;
      delete project.graph.pages[0].latestAuditCheckpoint;
      for (const row of project.evidence) delete row.auditCheckpoint;
      return { changed: true, value: undefined };
    });
    const historical = await (await call('GET', location)).json();
    expect(historical).toEqual({ ...current, evidence: null });
    const { project } = await (await call('GET', [projectId])).json();
    expect(project.evidence[0]).not.toHaveProperty('auditCheckpoint');
    expect(project.graph.pages[0]).not.toHaveProperty('latestAuditCheckpoint');
  });

  it('discards a late result from an interrupted attempt after a retry checkpoints', async () => {
    const { projectId, revision, graph } = await importBundle();
    const pageId = graph.pages[0].pageId;
    const { job } = await (await call('POST', [projectId, 'jobs'], {
      revisionId: revision.revisionId, idempotencyKey: 'late-attempt', pageIds: [pageId],
    })).json();
    let release!: (result: PageMeasurements) => void;
    let signal!: () => void;
    const started = new Promise<void>((resolve) => { signal = resolve; });
    const audit = new Promise<PageMeasurements>((resolve) => { release = resolve; });
    const tick = new ProjectAuditWorker(new ProjectStore(directory), () => { signal(); return audit; }).runOnce();
    await started;
    const jobLocation = [projectId, 'jobs', job.jobId];
    const resultLocation = [...jobLocation, 'results', pageId];
    let checkpoint;
    let final;
    try {
      const recovered = new ProjectAuditWorker(new ProjectStore(directory), async () => measurements);
      await recovered.runOnce();
      checkpoint = await (await call('GET', resultLocation)).json();
      final = await (await call('GET', jobLocation)).json();
      expect(final.pages[0]).toMatchObject({ attemptCount: 2, status: 'completed' });
      expect(final.job.status).toBe('completed');
    } finally {
      release({ ...measurements, findings: { 'document-metadata': {
        ...measurements.findings['document-metadata'], status: 'fail',
      } } });
      await tick;
    }
    expect(await (await call('GET', resultLocation)).json()).toEqual(checkpoint);
    expect(await (await call('GET', jobLocation)).json()).toEqual(final);
    const { project } = await (await call('GET', [projectId])).json();
    expect(project.evidence).toEqual(checkpoint.evidence);
  });

  it('rejects a loaded page with no measurements even when the checklist has 36 definitions', () => {
    expect(() => summarizeProjectMeasurements({ ...measurements, findings: {} })).toThrow('No usable browser measurements');
  });

  it('preserves within-viewport violations and incomplete pilot coverage after interruption', () => {
    const result = summarizeProjectMeasurements({
      ...measurements, focusPending: true, domError: 'Keyboard probe interrupted',
      findings: {
        'focus-visible': { id: 'focus-visible', status: 'fail', measuredSummary: 'Outline suppressed',
          affectedCount: 1, samples: ['button'], recommendation: 'Restore the outline.' },
      },
      executions: [{ ...measurements.executions[0], error: 'Target measurement interrupted' }],
      issues: [evaluateTargetSize({ selector: '#a', element: 'button', width: 12, height: 12,
        x: 0, y: 0, isInline: false, hasSufficientSpacing: false }, '/', desktop)],
      metricResults: [{
        ...unavailablePilotMetric('heading-hierarchy', '/', desktop, 'error', 'Invalid heading level'),
        applicability: 'applicable', executionStatus: 'partial', measurements: [{ level: 2, outcome: 'pass' }],
      }],
    });
    expect(result.totalPassed).toBe(0);
    expect(result.totalFailed).toBe(2);
    expect(result.totalNotEvaluated).toBe(34);
    for (const id of ['focus-visible', 'target-size']) {
      const metric = result.items.find((item) => item.id === id)!;
      expect(metric.status).toBe('fail');
      expect(metric.measurements[0]).toMatchObject({ executionStatus: 'partial', outcome: 'fail', viewport: desktop });
      expect(metric.measurements[0].reason).toContain('interrupted');
    }
    const pilot = result.items.find((item) => item.id === 'heading-hierarchy')!;
    expect(pilot.status).toBe('notEvaluated');
    expect(pilot.measuredSummary).toContain('Invalid heading level');
    expect(pilot.measurements[0].measurements).toEqual([{ level: 2, outcome: 'pass' }]);
  });

  it('reports a measured keyboard violation when a later Tab sample fails', async () => {
    const browser = {
      newContext: vi.fn().mockResolvedValue({
        newPage: vi.fn().mockResolvedValue({
          goto: vi.fn().mockResolvedValue({ ok: () => true }),
          content: vi.fn().mockResolvedValue('<button id="save">Save</button>'),
          evaluate: vi.fn()
            .mockResolvedValueOnce({
              'focus-visible': { id: 'focus-visible', status: 'pass', measuredSummary: 'No suppression found' },
            })
            .mockResolvedValueOnce({ selector: '#save', hasIndicator: false }),
          keyboard: { press: vi.fn().mockResolvedValueOnce(undefined).mockRejectedValueOnce(new Error('Tab interrupted')) },
        }),
      }),
      close: vi.fn().mockResolvedValue(undefined),
    };
    vi.spyOn(chromium, 'launch').mockResolvedValue(browser as unknown as Awaited<ReturnType<typeof chromium.launch>>);
    const onMeasured = vi.fn();

    await expect(evaluateDomChecklistMetrics('http://localhost/', 'http://localhost', onMeasured)).rejects.toThrow('Tab interrupted');

    expect(onMeasured.mock.calls[0]).toEqual([{}, true]);
    expect(onMeasured).toHaveBeenLastCalledWith({
      'focus-visible': expect.objectContaining({ status: 'fail', affectedCount: 1, samples: ['#save'] }),
    }, true);
  });

  it.each(['HTTP 404', 'Browser launch failure'])('retries %s without publishing a false checkpoint', async (error) => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { projectId, revision, graph } = await importBundle();
    const { job } = await (await call('POST', [projectId, 'jobs'], {
      revisionId: revision.revisionId, idempotencyKey: 'render-failure',
    })).json();

    // Return a valid-looking document with a failing status to exercise both real navigation checks.
    const server = createServer((_request, response) => {
      response.writeHead(404, { 'Content-Type': 'text/html' });
      response.end('<html lang="en"><title>Missing page</title><main><h1>Missing page</h1></main></html>');
    });
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    try {
      const address = server.address();
      if (!address || typeof address === 'string') throw new Error('Expected a TCP test server.');
      const origin = `http://127.0.0.1:${address.port}`;
      if (error === 'Browser launch failure') {
        vi.spyOn(chromium, 'launch').mockRejectedValue(new Error('Injected browser launch failure'));
      }
      const worker = new ProjectAuditWorker(new ProjectStore(directory), async (html) =>
        html.includes('<title>Cart') ? measureProjectPage(html, origin) : measurements);
      for (let i = 0; i < 3; i++) expect(await worker.runOnce()).toBe(true);
      const location = [projectId, 'jobs', job.jobId];
      const final = await (await call('GET', location)).json();
      expect(final.job.status).toBe('completed_partial');
      expect(final.job.tasks[1]).toMatchObject({ status: 'failed', attemptCount: 2, error: expect.stringContaining(error) });
      if (error === 'HTTP 404') {
        expect(final.job.tasks[1].error).toContain('DOM render failed (HTTP 404)');
        expect(final.job.tasks[1].error).toContain('at 320px (HTTP 404)');
      }
      expect((await call('GET', [...location, 'results', graph.pages[1].pageId])).status).toBe(404);
      const { project } = await new ProjectStore(directory).read(projectId);
      expect(project.evidence).toHaveLength(36);
      expect(project.graph.pages[1].viewportsAudited).toEqual([]);
      expect(project.graph.pages[1].coverage.notEvaluated).toBe(36);
    } finally {
      await new Promise<void>((resolve, reject) => server.close((error) => error ? reject(error) : resolve()));
    }
  }, 15_000);

  it('retains a partial failure but never certifies a partial pass or an absent measurement', async () => {
    const { projectId, revision } = await importBundle();
    const { job } = await (await call('POST', [projectId, 'jobs'], {
      revisionId: revision.revisionId, idempotencyKey: 'incomplete',
    })).json();
    const worker = new ProjectAuditWorker(new ProjectStore(directory), async (html) => {
      const size = html.includes('<title>Cart') ? 48 : 12;
      return {
        ...measurements,
        executions: [
          { ...measurements.executions[0], completed: ['target-size'] },
          { ...measurements.executions[1], errors: { reflow: '320px extraction failed' }, error: 'Comparison interrupted' },
        ],
        issues: [evaluateTargetSize({ selector: '#a', element: 'button', width: size, height: size,
          x: 0, y: 0, isInline: false, hasSufficientSpacing: false }, '/', desktop)],
        metricResults: [desktop, mobile].flatMap((viewport) => [
          unavailablePilotMetric('heading-hierarchy', '/', viewport, 'error', 'Heading extraction failed'),
          { ...unavailablePilotMetric('touch-target-spacing', '/', viewport, 'skipped', 'No pairs'),
            applicability: 'not_applicable' as const },
        ]),
      };
    });
    await worker.runOnce();
    await worker.runOnce();
    const { project } = await new ProjectStore(directory).read(projectId);
    for (const [index, page] of project.graph.pages.entries()) {
      const record = (id: string) => project.evidence.find((e) => e.pageId === page.pageId && e.metricId === id)!;
      expect(record('document-metadata')).toMatchObject({ status: 'passed', viewport: desktop });
      expect(record('focus-visible').notEvaluatedReason).toContain('DOM measurement missing');
      expect(record('reflow')).toMatchObject({ status: 'not_evaluated', applicability: 'unknown' });
      expect(record('reflow').viewport).toBeUndefined();
      expect(record('reflow').notEvaluatedReason).toContain('320px extraction failed');
      expect(record('heading-hierarchy').notEvaluatedReason).toContain('Heading extraction failed');
      expect(record('touch-target-spacing').applicability).toBe('not_applicable');
      expect(record('target-size')).toMatchObject({
        status: index ? 'not_evaluated' : 'failed', applicability: 'applicable', viewport: desktop,
      });
      expect(page.viewportsAudited).toEqual([desktop]);
      expect(page.coverage).toEqual({ passed: 1, failed: index ? 0 : 1, needsReview: 0, applicable: 2,
        notApplicable: 1, notEvaluated: index ? 34 : 33 });
      const checkpoint = await (await call('GET', [projectId, 'jobs', job.jobId, 'results', page.pageId])).json();
      expect(checkpoint.coverage).toEqual(page.coverage);
      expect(checkpoint.summary.executionErrors).toContain('320px extraction failed');
      expect(checkpoint.summary.totalNotEvaluated).toBe(page.coverage.notEvaluated);
    }
  });

  it('persists mobile reflow and mixed target observations once per page and metric', async () => {
    const { projectId, revision } = await (await call('POST', [], {
      projectName: 'Viewport control', pages: Array.from({ length: 5 }, (_, i) => ({
        filename: i + '.html', routePath: '/' + i + '.html', html: '<title>Example</title>',
      })),
    })).json();
    const { job } = await (await call('POST', [projectId, 'jobs'], {
      revisionId: revision.revisionId, idempotencyKey: 'viewports',
    })).json();
    const worker = new ProjectAuditWorker(new ProjectStore(directory), async () => ({
      ...measurements,
      executions: measurements.executions.map((e) => ({ ...e, completed: ['target-size', 'reflow'] })),
      issues: [
        ...evaluateReflow({ viewport: mobile, scrollWidth: 640, clientWidth: 320, horizontalOverflowPx: 320,
          hasDocumentHorizontalScroll: true, overflowingElements: [] }, '/'),
        ...[desktop, mobile].map((viewport) => evaluateTargetSize({ selector: '#a', element: 'button',
          width: viewport === mobile ? 12 : 44, height: 44, x: 0, y: 0, isInline: false,
          hasSufficientSpacing: false }, '/', viewport)),
      ],
    }));
    for (let i = 0; i < 5; i++) await worker.runOnce();
    const { project, results } = await new ProjectStore(directory).read(projectId);
    expect(project.evidence).toHaveLength(180);
    expect(new Set(project.evidence.map((e) => e.evidenceId)).size).toBe(180);
    for (const { pageId } of project.graph.pages) {
      const evidence = project.evidence.filter((e) => e.pageId === pageId);
      const summary = results[job.jobId][pageId].summary;
      expect(new Set(evidence.map((e) => e.metricId))).toEqual(new Set(summary.items.map((i) => i.id)));
      expect(evidence.find((e) => e.metricId === 'reflow')).toMatchObject({ status: 'failed', viewport: mobile });
      const target = evidence.find((e) => e.metricId === 'target-size')!;
      expect(target.viewport).toBeUndefined();
      expect(target.observed.occurrences).toMatchObject([
        { viewport: desktop, status: 'pass', measured: { width: 44 } },
        { viewport: mobile, status: 'candidateFail', measured: { width: 12 } },
      ]);
      expect(target.status).toBe('failed');
      expect(summary.totalFailed).toBe(2);
    }
  });

  it('isolates projects, page evidence, jobs and idempotency keys', async () => {
    const left = await importBundle();
    const right = await importBundle();
    const key = 'shared-client-key';
    const rightPage = right.graph.pages[0].pageId;
    const leftPage = left.graph.pages[0].pageId;
    expect(right.projectId).not.toBe(left.projectId);
    expect(rightPage).not.toBe(leftPage);
    const target = (projectId: string) => [projectId, 'jobs'];
    const startLeft = {
      revisionId: left.revision.revisionId, idempotencyKey: key, pageIds: [leftPage],
    };
    expect((await call('POST', target(right.projectId), startLeft)).status).toBe(409);
    expect((await call('POST', target(right.projectId), {
      ...startLeft, revisionId: right.revision.revisionId,
    })).status).toBe(400);

    const leftResponse = await call('POST', target(left.projectId), startLeft);
    const rightResponse = await call('POST', target(right.projectId), {
      revisionId: right.revision.revisionId, idempotencyKey: key, pageIds: [rightPage],
    });
    expect(leftResponse.status).toBe(202);
    expect(rightResponse.status).toBe(202);
    const { job: leftJob } = await leftResponse.json();
    const { job: rightJob } = await rightResponse.json();
    const rightLocation = [...target(right.projectId), rightJob.jobId];
    expect(rightJob.jobId).not.toBe(leftJob.jobId);
    expect((await call('GET', [...target(right.projectId), leftJob.jobId])).status).toBe(404);
    expect((await call('POST', [...target(left.projectId), rightJob.jobId, 'cancel'])).status).toBe(404);
    const cancelled = await (await call('POST', [...rightLocation, 'cancel'])).json();
    expect(cancelled.job.status).toBe('cancelled');
    expect(cancelled.pages[0]).toMatchObject({ status: 'cancelled', attemptCount: 0 });

    const audit = vi.fn(async () => measurements);
    const worker = new ProjectAuditWorker(new ProjectStore(directory), audit);
    expect(await worker.runOnce()).toBe(true);
    expect(await worker.runOnce()).toBe(false);
    expect(audit).toHaveBeenCalledTimes(1);
    const leftLocation = [...target(left.projectId), leftJob.jobId, 'results'];
    expect((await call('GET', [...leftLocation, leftPage])).status).toBe(200);
    expect((await call('GET', [...leftLocation, rightPage])).status).toBe(404);
    expect((await call('GET', [...rightLocation, 'results', leftPage])).status).toBe(404);

    const leftDoc = (await (await call('GET', [left.projectId])).json()).project;
    const rightDoc = (await (await call('GET', [right.projectId])).json()).project;
    expect(leftDoc.evidence).toHaveLength(36);
    expect(leftDoc.evidence.every((item: { pageId: string }) => item.pageId === leftPage)).toBe(true);
    expect(rightDoc.evidence).toEqual([]);
    expect(rightDoc.graph.pages[0].coverage.notEvaluated).toBe(36);
  });

  it('recovers an interrupted task and lets an in-flight checkpoint finish on cancellation', async () => {
    const { projectId, revision } = await importBundle();
    const response = await call('POST', [projectId, 'jobs'], {
      revisionId: revision.revisionId, idempotencyKey: 'interrupt-audit',
    });
    const { job } = await response.json();
    const store = new ProjectStore(directory);
    await store.update(projectId, ({ project }) => {
      project.jobs[0].status = 'running';
      project.jobs[0].tasks[0].status = 'running';
      project.jobs[0].tasks[0].attemptCount = 1;
      return { changed: true, value: undefined };
    });
    let finish!: (value: typeof measurements) => void;
    let signal!: () => void;
    const started = new Promise<void>((resolve) => { signal = resolve; });
    const audit = new Promise<typeof measurements>((resolve) => { finish = resolve; });
    const worker = new ProjectAuditWorker(store, () => { signal(); return audit; });
    const tick = worker.runOnce();
    await started;
    const location = [projectId, 'jobs', job.jobId];
    const during = await (await call('POST', [...location, 'cancel'])).json();
    expect(during.job.status).toBe('running');
    expect(during.pages.map((page: { status: string }) => page.status)).toEqual(['running', 'cancelled']);
    finish(measurements);
    await tick;
    const end = await (await call('POST', [...location, 'cancel'])).json();
    expect(end.job.status).toBe('cancelled');
    expect(end.pages[0]).toMatchObject({ status: 'completed', attemptCount: 2 });
    expect(end.progress.percent).toBe(100);
    expect(await worker.runOnce()).toBe(false);
  });
});

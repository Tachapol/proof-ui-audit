import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '@/app/api/projects/[[...parts]]/route';
import { buildChecklistSummary } from '@/lib/checklist/aggregator';
import { ProjectAuditWorker } from '../jobs';
import { ProjectStore } from '../store';

const auditSummary = buildChecklistSummary([], {});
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

  it('deduplicates concurrent submissions and checkpoints partial coverage after a page fails twice', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const { projectId, revision, graph } = await importBundle();
    const request = { revisionId: revision.revisionId, idempotencyKey: 'first-audit' };
    const responses = await Promise.all([call('POST', [projectId, 'jobs'], request), call('POST', [projectId, 'jobs'], request)]);
    expect(responses.map((response) => response.status).sort()).toEqual([200, 202]);
    const [{ job }, replay] = await Promise.all(responses.map((response) => response.json()));
    expect(replay.job.jobId).toBe(job.jobId);
    expect((await call('POST', [projectId, 'jobs'], { ...request, pageIds: [graph.pages[0].pageId] })).status).toBe(409);
    const location = [projectId, 'jobs', job.jobId];
    const pageId = graph.pages[0].pageId;
    expect((await call('GET', [...location, 'results', pageId])).status).toBe(404);

    const run = vi.fn(async (html: string) => {
      if (html.includes('<title>Cart')) throw new Error('injected browser failure');
      return auditSummary;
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
    expect(result.summary).toEqual(auditSummary);
    expect(result.coverage.applicable + result.coverage.notApplicable + result.coverage.notEvaluated).toBe(36);
    const { project } = await (await call('GET', [projectId])).json();
    expect(project.evidence).toHaveLength(36);
    expect(project.graph.pages[1].coverage.notEvaluated).toBe(36);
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

    const audit = vi.fn(async () => auditSummary);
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
    let finish!: (value: typeof auditSummary) => void;
    let signal!: () => void;
    const started = new Promise<void>((resolve) => { signal = resolve; });
    const audit = new Promise<typeof auditSummary>((resolve) => { finish = resolve; });
    const worker = new ProjectAuditWorker(store, () => { signal(); return audit; });
    const tick = worker.runOnce();
    await started;
    const location = [projectId, 'jobs', job.jobId];
    const during = await (await call('POST', [...location, 'cancel'])).json();
    expect(during.job.status).toBe('running');
    expect(during.pages.map((page: { status: string }) => page.status)).toEqual(['running', 'cancelled']);
    finish(auditSummary);
    await tick;
    const end = await (await call('POST', [...location, 'cancel'])).json();
    expect(end.job.status).toBe('cancelled');
    expect(end.pages[0]).toMatchObject({ status: 'completed', attemptCount: 2 });
    expect(end.progress.percent).toBe(100);
    expect(await worker.runOnce()).toBe(false);
  });
});

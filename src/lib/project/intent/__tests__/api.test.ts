import { randomUUID } from 'node:crypto';
import { mkdtemp, open, readFile, readdir, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { chromium } from 'playwright';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { POST as signIn } from '@/app/api/intent/owner-session/route';
import { GET, POST } from '@/app/api/projects/[[...parts]]/route';
import { respond } from '../../backend/http';
import { enqueueAudit, ProjectAuditWorker } from '../../backend/jobs';
import { buildImportedProject } from '../../backend/import';
import { ProjectStore } from '../../backend/store';
import { handleIntentGet, handleIntentPost, type IntentApiDependencies } from '../api';
import { IntentCaptureManager, type CaptureRunner } from '../capture-jobs';
import { contractVersion, extractorVersion, stateDefinition, stateId, viewports, type CaptureSet } from '../contract';
import { fixtureRoute, loadFrozenFixtures, manifest, sha256 } from '../fixtures';
import type { PolicyDecisionRequest } from '../policy-contract';
import { IntentPolicyStore } from '../policy-store';
import { IntentCaptureStore, observationIdentity } from '../store';

const configuredFrozenFixtureDir = process.env.PROOFUI_FROZEN_FIXTURE_DIR;
const ownerOrigin = 'http://127.0.0.1:3123';
const browserHeaders = { Host: '127.0.0.1:3123', Origin: ownerOrigin, 'Sec-Fetch-Site': 'same-origin' };

function standardize(
  set: CaptureSet,
  targetColor = '#9E3F1C',
  expectedPriorVersion = 0,
): Extract<PolicyDecisionRequest, { action: 'standardize' }> {
  return {
    action: 'standardize',
    expectedPriorVersion,
    cohort: 'checkout_progression',
    property: 'background-color',
    targetColor,
    applicableRevisionIds: [set.revisionId],
    scope: {
      pageIds: [...new Set(set.observations.map(obs => obs.pageId))],
      elementKeys: [...new Set(set.observations.map(obs => obs.element!.key))],
      browserRoles: [...new Set(set.observations.map(obs => obs.classification!.browserRole))],
      stateIds: [stateId],
      viewports: [...viewports],
    },
    evidenceRefs: [{
      revisionId: set.revisionId,
      captureSetId: set.captureSetId,
      observationIds: set.observations.map(obs => obs.observationId),
    }],
    rationale: 'Standardize the verified CTA comparison.',
  };
}

async function ownerHeaders() {
  const ownerSecret = randomUUID().replaceAll('-', '').repeat(2);
  vi.stubEnv('PROOFUI_INTENT_POLICY_WRITES_ENABLED', '1');
  vi.stubEnv('PROOFUI_INTENT_OWNER_ORIGIN', ownerOrigin);
  vi.stubEnv('PROOFUI_INTENT_OWNER_SECRET', ownerSecret);
  const session = await signIn(makeRequest('POST', '/api/intent/owner-session', { ownerSecret }, browserHeaders));
  expect(session.status).toBe(200);
  return { ...browserHeaders, Cookie: session.headers.get('set-cookie')!.split(';')[0] };
}

vi.mock(import('node:fs/promises'), async (importOriginal) => {
  const fs = await importOriginal();
  return { ...fs, open: vi.fn(fs.open), writeFile: vi.fn(fs.writeFile) };
});

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => { resolve = done; });
  return { promise, resolve };
}

function makeRequest(method: 'GET' | 'POST', urlPath: string, body?: unknown, headers?: Record<string, string>) {
  return new Request(`http://127.0.0.1:3123${urlPath}`, {
    method,
    headers: {
      ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      ...(headers ?? {}),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function callRoute(method: 'GET' | 'POST', parts: string[], search = '', body?: unknown, headers?: Record<string, string>) {
  const req = makeRequest(method, `/api/projects/${parts.join('/')}${search}`, body, headers);
  return (method === 'GET' ? GET : POST)(req, { params: Promise.resolve({ parts }) });
}

describe('M2 HTTP intent API matrix (T09, T10, T12, T14–T16, T19, L1)', () => {
  let root: string;
  let pngDesktop: Buffer;
  let pngMobile: Buffer;
  let projects: ProjectStore;
  let captureStore: IntentCaptureStore;
  let policyStore: IntentPolicyStore;
  let projectId: string;
  let revisionId: string;
  let cartPageId: string;
  let checkoutPageId: string;
  let trusted: typeof manifest;
  let cartEntry: { pageId: string; routePath: string; filename: string; byteLength: number; contentHash: string };
  let checkoutEntry: { pageId: string; routePath: string; filename: string; byteLength: number; contentHash: string };

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'proofui-m2-api-'));
    vi.stubEnv('PROOFUI_PROJECT_DATA_DIR', path.join(root, 'projects'));
    vi.stubEnv('PROOFUI_INTENT_ARTIFACT_DIR', path.join(root, 'intent'));
    vi.stubEnv('PROOFUI_FROZEN_FIXTURE_DIR', '');
    vi.stubEnv('PROOFUI_INTENT_AUTH_TOKEN', '');
    vi.stubEnv('PROOFUI_INTENT_REVIEWER_ID', 'reviewer-m2');
    vi.stubEnv('PROOFUI_INTENT_POLICY_WRITES_ENABLED', undefined);

    projects = new ProjectStore(path.join(root, 'projects'));
    const snapshot = buildImportedProject({
      projectName: 'Synthetic M2 API store',
      pages: [
        { filename: 'cart.html', routePath: '/cart.html', html: '<main><a id="cart-proceed-checkout" href="/checkout.html">Proceed to Checkout</a></main>' },
        { filename: 'checkout.html', routePath: '/checkout.html', html: '<main><button id="checkout-submit-btn" type="submit">Confirm Test Reservation (No Payment)</button></main>' },
      ],
    });
    await projects.create(snapshot);
    projectId = snapshot.project.projectId;
    revisionId = snapshot.project.revision.revisionId;
    cartEntry = snapshot.project.revision.contentManifest.find((e) => e.filename === 'cart.html')!;
    checkoutEntry = snapshot.project.revision.contentManifest.find((e) => e.filename === 'checkout.html')!;
    cartPageId = cartEntry.pageId;
    checkoutPageId = checkoutEntry.pageId;

    trusted = {
      ...manifest,
      bundleSha256: sha256('m2-api-bundle'),
      pages: [
        { id: 'cart', filename: 'cart.html', title: 'Cart', bytes: cartEntry.byteLength, sha256: cartEntry.contentHash },
        { id: 'checkout', filename: 'checkout.html', title: 'Checkout', bytes: checkoutEntry.byteLength, sha256: checkoutEntry.contentHash },
      ],
    };
    captureStore = new IntentCaptureStore(projects, path.join(root, 'intent'), trusted);
    policyStore = new IntentPolicyStore(projects, captureStore.directory);

    if (!pngDesktop) {
      const browser = await chromium.launch({ timeout: 10000 });
      try {
        const p1 = await browser.newPage({ viewport: viewports[0] });
        await p1.setContent('<main>Desktop PNG</main>');
        pngDesktop = await p1.screenshot();
        const p2 = await browser.newPage({ viewport: viewports[1] });
        await p2.setContent('<main>Mobile PNG</main>');
        pngMobile = await p2.screenshot();
      } finally {
        await browser.close();
      }
    }
  }, 20000);

  afterEach(async () => {
    vi.mocked(open).mockReset();
    vi.mocked(writeFile).mockReset();
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  async function publishPair(captureSetId = 'set_' + randomUUID(), checkoutColor = '#9E3F1C') {
    const observations = [
      { entry: cartEntry, vp: viewports[0], png: pngDesktop, selector: '#cart-proceed-checkout', role: 'link' as const, action: 'navigate' as const, color: 'rgb(158, 63, 28)', hex: '#9E3F1C' },
      { entry: cartEntry, vp: viewports[1], png: pngMobile, selector: '#cart-proceed-checkout', role: 'link' as const, action: 'navigate' as const, color: 'rgb(158, 63, 28)', hex: '#9E3F1C' },
      { entry: checkoutEntry, vp: viewports[0], png: pngDesktop, selector: '#checkout-submit-btn', role: 'button' as const, action: 'submit' as const, color: checkoutColor === '#9E3F1C' ? 'rgb(158, 63, 28)' : 'rgb(49, 92, 143)', hex: checkoutColor },
      { entry: checkoutEntry, vp: viewports[1], png: pngMobile, selector: '#checkout-submit-btn', role: 'button' as const, action: 'submit' as const, color: checkoutColor === '#9E3F1C' ? 'rgb(158, 63, 28)' : 'rgb(49, 92, 143)', hex: checkoutColor },
    ];
    const blobs = new Map<string, Buffer>();
    const set: CaptureSet = {
      projectId,
      revisionId,
      contractVersion,
      captureSetId,
      bundleSha256: trusted.bundleSha256,
      stateId,
      renderMode: 'frozen_original_http',
      screenshotLimitBytes: 5_000_000,
      slots: observations.map((item) => ({
        pageId: item.entry.pageId,
        route: item.entry.routePath,
        filename: item.entry.filename,
        sourceContentSha256: item.entry.contentHash,
        viewport: item.vp,
      })),
      observations: observations.map((item) => {
        const capId = 'cap_' + randomUUID();
        const artId = 'art_' + randomUUID();
        blobs.set(artId, item.png);
        return {
          projectId, revisionId, contractVersion, captureSetId, captureId: capId,
          observationId: observationIdentity(capId, `${item.entry.pageId}:${item.selector}`),
          pageId: item.entry.pageId, route: item.entry.routePath,
          url: `http://127.0.0.1:4567${fixtureRoute}${item.entry.filename}?reset=1&seed=default`,
          stateId, stateDefinition, stateFingerprint: sha256(JSON.stringify(stateDefinition)),
          renderMode: 'frozen_original_http', sourceContentSha256: item.entry.contentHash, bundleSha256: trusted.bundleSha256,
          viewport: item.vp, renderEnvironment: { browser: 'chromium', version: 'test', colorScheme: 'light', reducedMotion: 'reduce' },
          capturedAt: '2026-12-22T00:00:00.000Z',
          provenance: { sourceKind: 'observed', method: 'deterministic_dom', producerVersion: extractorVersion },
          ctaRole: 'primary_cta',
          element: { key: `${item.entry.pageId}:${item.selector}`, selector: item.selector, accessibleName: 'Control', bounds: { x: 0, y: 0, width: 100, height: 40 } },
          classification: { cohort: 'checkout_progression', method: 'semantic_context', version: 1, browserRole: item.role, workflowAction: item.action, basis: 'API test' },
          color: { property: 'background-color', computed: item.color, normalized: item.hex },
          artifact: { id: artId, captureId: capId, mimeType: 'image/png', sha256: sha256(item.png), byteLength: item.png.length, width: item.vp.width, height: item.vp.height },
          evaluationStatus: 'verified', reason: null, durationMs: 10,
        };
      }),
      timings: { fixtureVerificationMs: 1, chromiumLaunchMs: 50, chromiumLaunches: 1, sessionMs: 100, attemptedSlots: 4, blockedRequests: 0 },
    };
    const receiptPath = await captureStore.publish(set, blobs);
    return { set, receiptPath };
  }

  it('T19: rejects missing/tampered frozen fixtures with 503 and rejects sandbox_snippet with 400', async () => {
    const missing = await callRoute('POST', [projectId, 'intent', 'capture-sets'], '', {
      revisionId,
      idempotencyKey: 'missing-fixture-key',
      pageIds: [cartPageId, checkoutPageId],
      stateId,
      viewports,
      renderMode: 'frozen_original_http',
    });
    expect(missing.status).toBe(503);
    const missingText = await missing.text();
    expect(missingText).toContain('frozen_fixture_unavailable');
    expect(missingText).not.toContain(root);

    const badMode = await callRoute('POST', [projectId, 'intent', 'capture-sets'], '', {
      revisionId,
      idempotencyKey: 'sandbox-mode-key',
      pageIds: [cartPageId, checkoutPageId],
      stateId,
      viewports,
      renderMode: 'sandbox_snippet',
    });
    expect(badMode.status).toBe(400);

    const invalidProvisioning = await mkdtemp(path.join(root, 'fixture-provisioning-'));
    vi.stubEnv('PROOFUI_FROZEN_FIXTURE_DIR', invalidProvisioning);
    const runner = vi.fn<CaptureRunner>(async () => { throw new Error('Fixture errors must not reach the runner.'); });
    const captureManager = new IntentCaptureManager(projects, captureStore, runner);
    const requestCapture = () => respond(() => handleIntentPost(
      makeRequest('POST', `/api/projects/${projectId}/intent/capture-sets`, {
        revisionId, idempotencyKey: 'invalid-fixture-key', pageIds: [cartPageId, checkoutPageId],
        stateId, viewports, renderMode: 'frozen_original_http',
      }),
      projectId, ['capture-sets'], { projects, captureStore, policyStore, captureManager },
    ));
    const missingPage = await requestCapture();
    expect(missingPage.status).toBe(503);
    expect(await missingPage.json()).toMatchObject({ error: { code: 'frozen_fixture_unavailable' } });
    const first = manifest.pages[0];
    await writeFile(path.join(invalidProvisioning, first.filename), Buffer.alloc(first.bytes));
    const tampered = await requestCapture();
    expect(tampered.status).toBe(503);
    const diagnostic = await tampered.json();
    expect(diagnostic.error.code).toBe('frozen_fixture_integrity_mismatch');
    expect(JSON.stringify(diagnostic)).not.toContain(root);
    expect(runner).not.toHaveBeenCalled();
    expect(captureManager.activeCaptureSetIds().size).toBe(0);
    expect(await captureManager.listRequestRecords({ projectId, revisionId })).toEqual([]);
  });

  it.skipIf(!configuredFrozenFixtureDir)('checks the whole locked benchmark revision before pair admission', async () => {
    const directory = configuredFrozenFixtureDir!;
    vi.stubEnv('PROOFUI_FROZEN_FIXTURE_DIR', directory);
    const original = (await loadFrozenFixtures(directory)).map(page => ({
      filename: page.filename, routePath: '/' + page.filename, html: page.bytes.toString('utf8'),
    }));
    const captureStore = new IntentCaptureStore(projects, path.join(root, 'intent'));
    const runner = vi.fn<CaptureRunner>(async () => { throw new Error('Rejected requests must never reach the runner.'); });
    const captureManager = new IntentCaptureManager(projects, captureStore, runner);
    const deps = { projects, captureStore, policyStore, captureManager };

    for (const { pages, reason } of [
      { pages: original.filter(page => ['cart.html', 'checkout.html'].includes(page.filename)), reason: 'missing_page' },
      {
        pages: original.map(page => page.filename === 'index.html' ? { ...page, html: page.html + '<!-- changed -->' } : page),
        reason: 'invalid_page',
      },
    ]) {
      const imported = await callRoute('POST', [], '', { projectName: 'Admission prerequisite test', pages });
      expect(imported.status).toBe(201);
      const { projectId, revision } = await imported.json();
      expect(revision.status).toBe('locked');
      const body = {
        revisionId: revision.revisionId,
        idempotencyKey: 'benchmark-prerequisite',
        pageIds: revision.contentManifest
          .filter((page: { filename: string }) => ['cart.html', 'checkout.html'].includes(page.filename))
          .map((page: { pageId: string }) => page.pageId),
        stateId, viewports, renderMode: 'frozen_original_http',
      };
      const denied = await respond(() => handleIntentPost(
        makeRequest('POST', `/api/projects/${projectId}/intent/capture-sets`, body), projectId, ['capture-sets'], deps,
      ));
      await captureManager.waitForIdle();
      expect(denied.status).toBe(422);
      expect(denied.headers.get('Location')).toBeNull();
      const diagnostic = await denied.json();
      expect(diagnostic).toMatchObject({ error: {
        code: 'frozen_revision_prerequisite', reason, filename: 'index.html',
        message: expect.stringContaining('Import the complete original bundle'),
      } });
      expect(JSON.stringify(diagnostic)).not.toContain(root);
      expect(JSON.stringify(diagnostic)).not.toContain(directory);
      expect(captureManager.activeCaptureSetIds().size).toBe(0);
      expect(runner).not.toHaveBeenCalled();
      await expect(readFile(path.join(captureStore.directory, projectId, 'capture-requests.json')))
        .rejects.toMatchObject({ code: 'ENOENT' });
    }
  });

  it('T12: supports 202 admission, 409 active conflict, 200 idempotent replay, 409 incompatible reuse, and interrupted status', async () => {
    let releaseRunner!: () => void;
    const gate = new Promise<void>((resolve) => { releaseRunner = resolve; });
    const manager = new IntentCaptureManager(
      projects,
      captureStore,
      async (req) => {
        await gate;
        const published = await publishPair(req.captureSetId);
        return { set: published.set };
      },
      async () => trusted.pages.map((p) => ({
        ...p,
        bytes: Buffer.from(p.filename === 'cart.html' ? '<main><a id="cart-proceed-checkout" href="/checkout.html">Proceed to Checkout</a></main>' : '<main><button id="checkout-submit-btn" type="submit">Confirm Test Reservation (No Payment)</button></main>'),
      })),
      undefined,
      trusted,
    );
    const deps: IntentApiDependencies = { projects, captureStore, policyStore, captureManager: manager };

    const body = {
      revisionId,
      idempotencyKey: 'async-capture-key-1',
      pageIds: [cartPageId, checkoutPageId],
      stateId,
      viewports,
      renderMode: 'frozen_original_http' as const,
    };
    const start = await respond(() => handleIntentPost(
      makeRequest('POST', `/api/projects/${projectId}/intent/capture-sets`, body),
      projectId, ['capture-sets'], deps,
    ));
    expect(start.status).toBe(202);
    const startJson = await start.json();
    expect(start.headers.get('location')).toContain(startJson.captureSetId);

    // Concurrent different request -> 409 active_capture_conflict.
    const conflict = await respond(() => handleIntentPost(
      makeRequest('POST', `/api/projects/${projectId}/intent/capture-sets`, { ...body, idempotencyKey: 'async-capture-key-2' }),
      projectId, ['capture-sets'], deps,
    ));
    expect(conflict.status).toBe(409);
    expect((await conflict.json()).error.code).toBe('active_capture_conflict');

    // Idempotent replay with same key & scope -> 200 preserving captureSetId.
    const replay = await respond(() => handleIntentPost(
      makeRequest('POST', `/api/projects/${projectId}/intent/capture-sets`, body),
      projectId, ['capture-sets'], deps,
    ));
    expect(replay.status).toBe(200);
    expect((await replay.json()).captureSetId).toBe(startJson.captureSetId);

    // Incompatible scope reuse of same key -> 409 conflict.
    const incompatible = await respond(() => handleIntentPost(
      makeRequest('POST', `/api/projects/${projectId}/intent/capture-sets`, { ...body, pageIds: [cartPageId] }),
      projectId, ['capture-sets'], deps,
    ));
    expect(incompatible.status).toBe(409);

    // Evaluations while unpublished -> 409 conflict.
    const evalPending = await respond(() => handleIntentGet(
      makeRequest('GET', `/api/projects/${projectId}/intent/evaluations?revisionId=${revisionId}&captureSetId=${startJson.captureSetId}`),
      projectId, ['evaluations'], deps,
    ));
    expect(evalPending.status).toBe(409);

    // Let capture complete cleanly.
    releaseRunner();
    await manager.waitForIdle();

    const completed = await respond(() => handleIntentGet(
      makeRequest('GET', `/api/projects/${projectId}/intent/capture-sets/${startJson.captureSetId}?revisionId=${revisionId}`),
      projectId, ['capture-sets', startJson.captureSetId], deps,
    ));
    expect(completed.status).toBe(200);
    const completedJson = await completed.json();
    expect(completedJson.status).toBe('completed');
    expect(completedJson.summary.verified).toBe(4);
    expect(JSON.stringify(completedJson)).not.toContain(root);
    expect(JSON.stringify(completedJson)).not.toContain('data:image/png;base64');

    // Simulate interrupted request ledger record (no receipt published).
    const interruptedId = 'set_' + randomUUID();
    const ledgerPath = path.join(captureStore.directory, projectId, 'capture-requests.json');
    const ledger = JSON.parse(await readFile(ledgerPath, 'utf8'));
    ledger.requests.push({
      captureSetId: interruptedId,
      projectId,
      revisionId,
      idempotencyKey: 'interrupted-key-1',
      requestScopeHash: 'c'.repeat(64),
      mode: 'pair',
      pageIds: [cartPageId, checkoutPageId],
      viewports,
      stateId,
      renderMode: 'frozen_original_http',
      verifiedPairCaptureSetId: null,
      status: 'running',
      createdAt: '2026-12-22T00:00:00.000Z',
      updatedAt: '2026-12-22T00:00:00.000Z',
      completedAt: null,
      error: null,
    });
    await writeFile(ledgerPath, JSON.stringify(ledger, null, 2));
    const interruptedRes = await respond(() => handleIntentGet(
      makeRequest('GET', `/api/projects/${projectId}/intent/capture-sets/${interruptedId}?revisionId=${revisionId}`),
      projectId, ['capture-sets', interruptedId], deps,
    ));
    expect(interruptedRes.status).toBe(200);
    const interruptedJson = await interruptedRes.json();
    expect(interruptedJson.status).toBe('interrupted');
    expect(interruptedJson.observations).toEqual([]);
  });

  it.each(['temporary file write', 'directory sync after rename'])(
    'recovers admission after a failed %s with concurrent submissions',
    async (failure) => {
      const realFs = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
      const directory = path.join(captureStore.directory, projectId);
      const ledgerPath = path.join(directory, 'capture-requests.json');
      const faultReached = deferred<string>();
      const releaseFault = deferred<void>();
      const releaseRunner = deferred<void>();
      const runner = vi.fn<CaptureRunner>(async (request) => {
        await releaseRunner.promise;
        return publishPair(request.captureSetId);
      });
      const loadFixtures = async () => {
        const { htmlByPage } = await projects.read(projectId);
        return trusted.pages.map((page) => ({
          ...page,
          bytes: Buffer.from(htmlByPage[page.filename === 'cart.html' ? cartPageId : checkoutPageId]),
        }));
      };
      const manager = new IntentCaptureManager(projects, captureStore, runner, loadFixtures, undefined, trusted);
      const deps = { projects, captureStore, policyStore, captureManager: manager };
      const peer = new IntentCaptureManager(projects, captureStore, runner, loadFixtures, undefined, trusted);
      const url = `/api/projects/${projectId}/intent/capture-sets`;
      const key = 'capture-ledger-fault-key';
      const recoveryKey = failure === 'temporary file write' ? key : 'capture-recovery-key';
      const recoveryEntered = deferred<void>();
      let recoveryCalls = 0;
      const post = (idempotencyKey: string, captureManager = manager) => respond(() => handleIntentPost(
        makeRequest('POST', url, {
          revisionId, idempotencyKey, pageIds: [cartPageId, checkoutPageId], stateId, viewports,
          renderMode: 'frozen_original_http',
        }),
        projectId, ['capture-sets'], { ...deps, captureManager },
      ));
      const injectedFailure = Object.assign(new Error('Injected ledger I/O failure'), { code: 'EIO' });
      if (failure === 'temporary file write') {
        vi.mocked(writeFile).mockImplementationOnce(async (file, data, options) => {
          await realFs.writeFile(file, '{', options);
          faultReached.resolve(JSON.parse(String(data)).requests[0].captureSetId);
          await releaseFault.promise;
          throw injectedFailure;
        });
      } else {
        vi.mocked(open).mockImplementationOnce(async () => {
          const ledger = JSON.parse(await readFile(ledgerPath, 'utf8'));
          faultReached.resolve(ledger.requests[0].captureSetId);
          await releaseFault.promise;
          throw injectedFailure;
        });
      }

      const failed = post(key);
      const failedSetId = await Promise.race([
        faultReached.promise,
        failed.then((response) => { throw new Error(`Admission returned ${response.status} before the injected fault.`); }),
      ]);
      for (const target of [manager, peer]) {
        const enqueue = target.enqueueCaptureSet.bind(target);
        vi.spyOn(target, 'enqueueCaptureSet').mockImplementation((id, request) => {
          const admission = enqueue(id, request);
          if (request.idempotencyKey === recoveryKey && ++recoveryCalls === 2) recoveryEntered.resolve();
          return admission;
        });
      }
      const recovery = [post(recoveryKey), post(recoveryKey, peer)];
      const interruptedReplay = failure === 'directory sync after rename' ? post(key) : undefined;

      try {
        await recoveryEntered.promise;
        releaseFault.resolve();
        const failureResponse = await failed;
        expect(failureResponse.status).toBe(500);
        expect(failureResponse.headers.get('location')).toBeNull();
        const [first, second] = await Promise.all(recovery);
        expect([first.status, second.status].sort()).toEqual([200, 202]);
        const admitted = await first.json();
        expect((await second.json()).captureSetId).toBe(admitted.captureSetId);
        expect(admitted.captureSetId).not.toBe(failedSetId);
        expect([...manager.activeCaptureSetIds()]).toEqual([admitted.captureSetId]);

        const contender = await post('distinct-capture-key', peer);
        expect(contender.status).toBe(409);
        expect(contender.headers.get('location')).toBe(first.headers.get('location'));
        const records = await manager.listRequestRecords({ projectId, revisionId });
        if (interruptedReplay) {
          const replay = await interruptedReplay;
          expect(replay.status).toBe(200);
          expect(await replay.json()).toMatchObject({ captureSetId: failedSetId, status: 'interrupted' });
          expect(records.find((item) => item.captureSetId === failedSetId)).toMatchObject({
            status: 'interrupted', error: { code: 'capture_interrupted' },
          });
        } else {
          expect(records.map((item) => item.captureSetId)).toEqual([admitted.captureSetId]);
        }
        releaseRunner.resolve();
        await Promise.all([manager.waitForIdle(), peer.waitForIdle()]);
        expect((await readdir(directory)).filter((name) => name.endsWith('.tmp'))).toEqual([]);
        expect(runner).toHaveBeenCalledTimes(1);
        expect(runner.mock.calls[0][0].captureSetId).toBe(admitted.captureSetId);
        const replay = await post(recoveryKey);
        expect(replay.status).toBe(200);
        expect(await replay.json()).toMatchObject({ captureSetId: admitted.captureSetId, status: 'completed' });
      } finally {
        releaseFault.resolve();
        releaseRunner.resolve();
        await Promise.allSettled([...recovery, interruptedReplay, failed]);
        await Promise.all([manager.waitForIdle(), peer.waitForIdle()]);
      }
    },
  );

  it.each([false, true])('denies policy writes by default with bearer token configured = %s', async (withToken) => {
    const { set } = await publishPair();
    const captureManager = new IntentCaptureManager(projects, captureStore);
    const deps = { projects, captureStore, policyStore, captureManager };
    const url = `/api/projects/${projectId}/intent/policy-decisions`;
    const headers = withToken ? { Authorization: 'Bearer test-token' } : undefined;
    if (withToken) vi.stubEnv('PROOFUI_INTENT_AUTH_TOKEN', 'test-token');
    const denied = await respond(() => handleIntentPost(makeRequest('POST', url, {
      action: 'keep_pending_review',
      expectedPriorVersion: 0,
      applicableRevisionIds: [revisionId],
      evidenceRefs: [{
        revisionId, captureSetId: set.captureSetId, observationIds: [set.observations[0].observationId],
      }],
      rationale: 'Keep pending until M4.',
    }, headers), projectId, ['policy-decisions'], deps));
    expect(denied.status).toBe(403);
    expect(denied.headers.get('cache-control')).toBe('no-store');
    expect(await denied.json()).toMatchObject({ error: { code: 'policy_writes_disabled' } });
    expect(await readdir(path.join(captureStore.directory, projectId))).not.toContain('policy');
    const history = await callRoute('GET', [projectId, 'intent', 'policy-decisions']);
    expect(history.status).toBe(200);
    expect(await history.json()).toMatchObject({ latestVersion: 0, versions: [] });
  });

  it('T09, T10, T13, T14, T15, L1: pins reads, handles tampered PNG per-slot, enforces auth, and isolates 36-metric re-audit', async () => {
    const manager = new IntentCaptureManager(projects, captureStore);
    const deps: IntentApiDependencies = { projects, captureStore, policyStore, captureManager: manager };

    // Empty state for current revision (L1).
    const empty = await respond(() => handleIntentGet(
      makeRequest('GET', `/api/projects/${projectId}/intent/capture-sets?revisionId=${revisionId}`),
      projectId, ['capture-sets'], deps,
    ));
    expect(empty.status).toBe(200);
    expect(await empty.json()).toMatchObject({ state: 'empty', captureSets: [] });

    const { set, receiptPath } = await publishPair(undefined, '#315C8F');
    const receiptBefore = await readFile(receiptPath, 'utf8');
    const cartDesktop = set.observations[0];

    // Wrong revision returns 404 (never falls back to latest).
    const wrongRev = await respond(() => handleIntentGet(
      makeRequest('GET', `/api/projects/${projectId}/intent/capture-sets/${set.captureSetId}?revisionId=rev_wrong`),
      projectId, ['capture-sets', set.captureSetId], deps,
    ));
    expect(wrongRev.status).toBe(404);

    // Valid artifact serves raw PNG with nosniff and no-store.
    const artRes = await respond(() => handleIntentGet(
      makeRequest('GET', `/api/projects/${projectId}/intent/artifacts/${cartDesktop.artifact!.id}?revisionId=${revisionId}&captureSetId=${set.captureSetId}&captureId=${cartDesktop.captureId}`),
      projectId, ['artifacts', cartDesktop.artifact!.id], deps,
    ));
    expect(artRes.status).toBe(200);
    expect(artRes.headers.get('content-type')).toBe('image/png');
    expect(artRes.headers.get('cache-control')).toBe('no-store');
    expect(artRes.headers.get('x-content-type-options')).toBe('nosniff');
    expect(Buffer.from(await artRes.arrayBuffer())).toEqual(pngDesktop);

    // Cross-capture artifact substitution returns scoped 404 (T09).
    const wrongCapture = await respond(() => handleIntentGet(
      makeRequest('GET', `/api/projects/${projectId}/intent/artifacts/${cartDesktop.artifact!.id}?revisionId=${revisionId}&captureSetId=${set.captureSetId}&captureId=${set.observations[1].captureId}`),
      projectId, ['artifacts', cartDesktop.artifact!.id], deps,
    ));
    expect(wrongCapture.status).toBe(404);

    // Exercise the retained policy implementation only in this test.
    vi.stubEnv('PROOFUI_INTENT_POLICY_WRITES_ENABLED', '1');
    vi.stubEnv('PROOFUI_INTENT_AUTH_TOKEN', 'secret-token');
    const unauth = await respond(() => handleIntentPost(
      makeRequest('POST', `/api/projects/${projectId}/intent/policy-decisions`, {}),
      projectId, ['policy-decisions'], deps,
    ));
    expect(unauth.status).toBe(401);

    // Reject client-supplied approvedBy.
    const spoofed = await respond(() => handleIntentPost(
      makeRequest('POST', `/api/projects/${projectId}/intent/policy-decisions`,
        { ...standardize(set), approvedBy: 'impostor' }, { Authorization: 'Bearer secret-token' }),
      projectId, ['policy-decisions'], deps,
    ));
    expect(spoofed.status).toBe(400);

    // Record v1 policy via authenticated request.
    const v1Res = await respond(() => handleIntentPost(
      makeRequest('POST', `/api/projects/${projectId}/intent/policy-decisions`,
        standardize(set), { Authorization: 'Bearer secret-token' }),
      projectId, ['policy-decisions'], deps,
    ));
    expect(v1Res.status).toBe(201);
    const v1 = await v1Res.json();
    expect(v1.authMode).toBe('token_authenticated');
    expect(v1.decidedBy).toBe('reviewer-m2');
    expect(v1.constraintsOptimization).toBe(false);

    const policyDir = path.join(captureStore.directory, projectId, 'policy');
    const indexPath = path.join(policyDir, 'index.json');
    const versionsDir = path.join(policyDir, 'versions');
    const versionPath = path.join(versionsDir, 'v1.json');
    const [indexBefore, versionBefore] = await Promise.all([readFile(indexPath), readFile(versionPath)]);
    vi.stubEnv('PROOFUI_INTENT_POLICY_WRITES_ENABLED', '0');
    const decision = {
      expectedPriorVersion: 1,
      applicableRevisionIds: [revisionId],
      evidenceRefs: [{ revisionId, captureSetId: set.captureSetId, observationIds: [cartDesktop.observationId] }],
      rationale: 'Exercise all M4 policy write actions.',
    };
    const allowedScope = { pageIds: 'all', elementKeys: 'all', browserRoles: 'all', stateIds: 'all', viewports: 'all' };
    for (const action of [
      { action: 'keep_pending_review' },
      { action: 'standardize', cohort: 'checkout_progression', property: 'background-color', targetColor: '#315C8F', scope: allowedScope },
      {
        action: 'approve_scoped_exception', ruleId: v1.rule.ruleId, allowedColor: '#315C8F',
        scope: { pageId: cartPageId, elementKey: 'all', browserRole: 'link', stateId, viewport: viewports[0] },
      },
    ]) {
      const denied = await callRoute(
        'POST', [projectId, 'intent', 'policy-decisions'], '', { ...decision, ...action },
        { Authorization: 'Bearer secret-token' },
      );
      expect(denied.status).toBe(403);
      expect(await denied.json()).toMatchObject({ error: { code: 'policy_writes_disabled' } });
    }
    expect(await readFile(indexPath)).toEqual(indexBefore);
    expect(await readdir(versionsDir)).toEqual(['v1.json']);
    expect(await readFile(versionPath)).toEqual(versionBefore);
    const history = await callRoute('GET', [projectId, 'intent', 'policy-decisions']);
    expect(history.status).toBe(200);
    expect(await history.json()).toMatchObject({ latestVersion: 1, versions: [v1] });
    const exactVersion = await callRoute('GET', [projectId, 'intent', 'policy-decisions', '1']);
    expect(exactVersion.status).toBe(200);
    expect(await exactVersion.json()).toEqual(v1);

    // Evaluation without policyVersion = advisory only; with policyVersion=1 = policy_violation.
    const evalObserved = await (await respond(() => handleIntentGet(
      makeRequest('GET', `/api/projects/${projectId}/intent/evaluations?revisionId=${revisionId}&captureSetId=${set.captureSetId}`),
      projectId, ['evaluations'], deps,
    ))).json();
    expect(evalObserved.policyVersion).toBeNull();
    expect(evalObserved.viewports[0].effectiveOutcome).toBe('difference_needs_review');

    const evalV1 = await (await respond(() => handleIntentGet(
      makeRequest('GET', `/api/projects/${projectId}/intent/evaluations?revisionId=${revisionId}&captureSetId=${set.captureSetId}&policyVersion=1`),
      projectId, ['evaluations'], deps,
    ))).json();
    expect(evalV1.policyVersion).toBe(1);
    expect(evalV1.viewports[0].approved.outcome).toBe('policy_violation');

    // T15: Run ordinary 36-metric audit; confirm intent receipts untouched and counts separate.
    await enqueueAudit(projects, projectId, { revisionId, idempotencyKey: 'm2-reaudit-isolation' });
    const worker = new ProjectAuditWorker(projects, async () => ({
      findings: { 'document-metadata': {
        id: 'document-metadata', status: 'pass', measuredSummary: 'Title ok.',
        affectedCount: 0, samples: [], recommendation: 'Keep.',
      } }, errors: [], issues: [], metricResults: [], focusPending: false,
      executions: viewports.map(({ width, height }) => ({
        viewport: { width, height }, loaded: true,
        completed: ['target-size'], noCandidates: ['target-size'], errors: {},
      })),
    }));
    await worker.runOnce();
    await worker.runOnce();
    const afterAudit = await projects.read(projectId);
    expect(afterAudit.project.evidence).toHaveLength(72); // 2 pages * 36 metrics
    expect(await readFile(receiptPath, 'utf8')).toBe(receiptBefore);

    // T10: Tamper 1 byte of Cart desktop PNG -> capture-set degrades only that slot, artifact endpoint returns 422.
    const pngFile = path.join(path.dirname(receiptPath), cartDesktop.captureId, cartDesktop.artifact!.id + '.png');
    const tamperedBytes = Buffer.from(pngDesktop);
    tamperedBytes[32] ^= 1;
    await writeFile(pngFile, tamperedBytes);

    const degradedRes = await respond(() => handleIntentGet(
      makeRequest('GET', `/api/projects/${projectId}/intent/capture-sets/${set.captureSetId}?revisionId=${revisionId}`),
      projectId, ['capture-sets', set.captureSetId], deps,
    ));
    expect(degradedRes.status).toBe(200);
    const degradedJson = await degradedRes.json();
    expect(degradedJson.status).toBe('partial');
    expect(degradedJson.integrityFailures).toHaveLength(1);
    const degradedSlot = degradedJson.observations.find((o: { captureId: string }) => o.captureId === cartDesktop.captureId);
    expect(degradedSlot.evaluationStatus).toBe('not_evaluated');
    expect(degradedSlot.artifact).toBeNull();
    expect(degradedSlot.color.normalized).toBeNull();
    expect(degradedSlot.reason.code).toBe('artifact_integrity_mismatch');
    expect(await readFile(receiptPath, 'utf8')).toBe(receiptBefore);

    const tamperedArt = await respond(() => handleIntentGet(
      makeRequest('GET', `/api/projects/${projectId}/intent/artifacts/${cartDesktop.artifact!.id}?revisionId=${revisionId}&captureSetId=${set.captureSetId}&captureId=${cartDesktop.captureId}`),
      projectId, ['artifacts', cartDesktop.artifact!.id], deps,
    ));
    expect(tamperedArt.status).toBe(422);
    expect((await tamperedArt.json()).error.code).toBe('artifact_integrity_mismatch');
  });

  it.each(['screenshot_missing', 'artifact_integrity_mismatch'] as const)(
    'reports %s without leaking storage details or mutating the receipt',
    async (reasonCode) => {
      const { set, receiptPath } = await publishPair();
      const originalReceipt = await readFile(receiptPath);
      const mobileCart = set.observations[1];
      const artifactId = mobileCart.artifact!.id;
      const blob = path.join(path.dirname(receiptPath), mobileCart.captureId, artifactId + '.png');
      const captureManager = new IntentCaptureManager(projects, captureStore);
      const deps = { projects, captureStore, policyStore, captureManager };
      const base = `/api/projects/${projectId}/intent`;
      const query = `revisionId=${revisionId}&captureSetId=${set.captureSetId}`;
      const detail = () => respond(() => handleIntentGet(
        makeRequest('GET', `${base}/capture-sets/${set.captureSetId}?revisionId=${revisionId}`),
        projectId, ['capture-sets', set.captureSetId], deps,
      ));
      const evaluation = () => respond(() => handleIntentGet(
        makeRequest('GET', `${base}/evaluations?${query}`), projectId, ['evaluations'], deps,
      ));
      const artifact = () => respond(() => handleIntentGet(
        makeRequest('GET', `${base}/artifacts/${artifactId}?${query}&captureId=${mobileCart.captureId}`),
        projectId, ['artifacts', artifactId], deps,
      ));

      if (reasonCode === 'screenshot_missing') {
        await unlink(blob);
      } else {
        const corrupt = Buffer.from(pngMobile);
        corrupt[32] ^= 1;
        await writeFile(blob, corrupt);
      }
      const [detailResponse, evaluationResponse, artifactResponse] = await Promise.all([detail(), evaluation(), artifact()]);
      expect([detailResponse.status, evaluationResponse.status, artifactResponse.status]).toEqual([200, 200, 422]);
      const [record, result, error] = await Promise.all([detailResponse.json(), evaluationResponse.json(), artifactResponse.json()]);
      const message = reasonCode === 'screenshot_missing'
        ? 'The stored screenshot is missing.'
        : 'The stored screenshot failed integrity verification.';
      const failure = {
        code: 'artifact_integrity_mismatch', reasonCode, detail: message,
        captureId: mobileCart.captureId, observationId: mobileCart.observationId, artifactId,
      };
      expect(record.integrityFailures).toEqual([failure]);
      expect(result.integrityFailures).toEqual([failure]);
      expect(error).toEqual({ error: { code: 'artifact_integrity_mismatch', reasonCode, message } });
      expect(record.observations[1]).toMatchObject({
        evaluationStatus: 'not_evaluated', artifact: null, color: { normalized: null },
        reason: { code: reasonCode, detail: message },
      });
      expect(record.summary.verified).toBe(3);
      expect(result.viewports.map((viewport: { observed: { outcome: string } }) => viewport.observed.outcome))
        .toEqual(['equal', 'not_evaluated']);
      expect(JSON.stringify([record, result, error])).not.toContain(root);
      expect(await readFile(receiptPath)).toEqual(originalReceipt);

      await writeFile(blob, pngMobile);
      const restored = await detail();
      expect((await restored.json()).summary.verified).toBe(4);
      const restoredArtifact = await artifact();
      expect(restoredArtifact.status).toBe(200);
      expect(Buffer.from(await restoredArtifact.arrayBuffer())).toEqual(pngMobile);
      expect(await readFile(receiptPath)).toEqual(originalReceipt);
    },
  );

  it('authorizes only evidence-matched exceptions and preserves prior versions and viewport scope', async () => {
    const { set, receiptPath } = await publishPair(undefined, '#315C8F');
    const receiptBefore = await readFile(receiptPath);
    const headers = await ownerHeaders();
    const deps = { projects, captureStore, policyStore, captureManager: new IntentCaptureManager(projects, captureStore) };
    const base = `/api/projects/${projectId}/intent`;
    const post = (body: unknown, requestHeaders: Record<string, string> = headers) => respond(() => handleIntentPost(
      makeRequest('POST', base + '/policy-decisions', body, requestHeaders), projectId, ['policy-decisions'], deps,
    ));
    const evaluate = async (version: number) => {
      const result = await respond(() => handleIntentGet(
        makeRequest('GET', base + `/evaluations?revisionId=${revisionId}&captureSetId=${set.captureSetId}&policyVersion=${version}`),
        projectId, ['evaluations'], deps,
      ));
      expect(result.status).toBe(200);
      return result.json();
    };
    const submission = standardize(set);
    expect((await post(submission, {})).status).toBe(401);
    expect((await post(submission, { ...headers, Origin: 'http://127.0.0.1:4001' })).status).toBe(403);
    expect((await post({ ...submission, decidedBy: 'impostor' })).status).toBe(400);
    expect(await policyStore.listVersions(projectId)).toEqual([]);
    const approved = await post(submission);
    expect(approved.status).toBe(201);
    const v1 = await approved.json();
    expect(v1).toMatchObject({ policyVersion: 1, authMode: 'owner_session', decidedBy: 'reviewer-m2' });
    const exceptionFor = (obs: CaptureSet['observations'][number], expectedPriorVersion: number) => ({
      action: 'approve_scoped_exception',
      expectedPriorVersion,
      ruleId: v1.rule.ruleId,
      allowedColor: '#315C8F',
      applicableRevisionIds: [revisionId],
      scope: {
        pageId: obs.pageId, elementKey: obs.element!.key, browserRole: obs.classification!.browserRole,
        stateId: obs.stateId, viewport: obs.viewport,
      },
      evidenceRefs: [{ revisionId, captureSetId: set.captureSetId, observationIds: [obs.observationId] }],
      rationale: 'Allow the verified Checkout fill in this viewport only.',
    });
    const desktop = exceptionFor(set.observations[2], 1);
    expect((await post({ ...desktop, allowedColor: '#112233' })).status).toBe(400);
    expect((await post({ ...desktop, scope: { ...desktop.scope, elementKey: 'all' } })).status).toBe(400);
    expect((await post({ ...desktop, scope: { ...desktop.scope, viewport: viewports[1] } })).status).toBe(400);
    const artifact = set.observations[2].artifact!;
    const blob = path.join(path.dirname(receiptPath), artifact.captureId, artifact.id + '.png');
    await unlink(blob);
    const corrupt = await post(desktop);
    expect(corrupt.status).toBe(422);
    expect(await corrupt.json()).toMatchObject({ error: { code: 'artifact_integrity_mismatch' } });
    await writeFile(blob, pngDesktop);

    const desktopApproved = await post(desktop);
    expect(desktopApproved.status).toBe(201);
    const v2 = await desktopApproved.json();
    expect(v2.exceptions).toEqual([expect.objectContaining({
      policyVersion: 2, approvedBy: 'reviewer-m2', scope: desktop.scope, allowedColor: '#315C8F',
    })]);
    const stale = await post(desktop);
    expect(stale.status).toBe(409);
    expect(await stale.json()).toMatchObject({ error: { currentPolicyVersion: 2, expectedPriorVersion: 1 } });
    const overlap = await post({ ...desktop, expectedPriorVersion: 2 });
    expect(overlap.status).toBe(409);
    expect(await overlap.json()).toMatchObject({ error: { conflictingExceptionId: v2.exceptions[0].exceptionId } });

    const v2Result = await evaluate(2);
    expect(v2Result.viewports.map((vp: { approved: { outcome: string } }) => vp.approved.outcome))
      .toEqual(['approved_exception', 'policy_violation']);
    const mobileApproved = await post(exceptionFor(set.observations[3], 2));
    expect(mobileApproved.status).toBe(201);
    const v3 = await mobileApproved.json();
    expect(v3.exceptions.map((entry: { policyVersion: number }) => entry.policyVersion)).toEqual([2, 3]);
    expect((await evaluate(3)).viewports.map((vp: { approved: { outcome: string } }) => vp.approved.outcome))
      .toEqual(['approved_exception', 'approved_exception']);
    expect(await evaluate(2)).toEqual({ ...v2Result, evaluatedAt: expect.any(String) });
    expect((await evaluate(1)).viewports[0].approved.outcome).toBe('policy_violation');
    const reloaded = new IntentPolicyStore(new ProjectStore(projects.directory), captureStore.directory);
    expect(await reloaded.listVersions(projectId)).toEqual([v1, v2, v3]);
    expect(await readFile(receiptPath)).toEqual(receiptBefore);
  });

  it.skipIf(!configuredFrozenFixtureDir)(
    'evaluates real frozen agreement independently from the selected owner-approved target',
    async () => {
      const frozenDir = configuredFrozenFixtureDir!;
      vi.stubEnv('PROOFUI_FROZEN_FIXTURE_DIR', frozenDir);
      const pages = await loadFrozenFixtures(frozenDir);
      const imported = buildImportedProject({
        projectName: 'Frozen ecommerce-bench M2 HTTP check',
        pages: pages.map((p) => ({ filename: p.filename, routePath: '/' + p.filename, html: p.bytes.toString('utf8') })),
      });
      await projects.create(imported);
      const fProjectId = imported.project.projectId;
      const fRevisionId = imported.project.revision.revisionId;
      const fCart = imported.project.revision.contentManifest.find((e) => e.filename === 'cart.html')!;
      const fCheckout = imported.project.revision.contentManifest.find((e) => e.filename === 'checkout.html')!;

      const fStore = new IntentCaptureStore(projects, path.join(root, 'intent'));
      const fPolicy = new IntentPolicyStore(projects, fStore.directory);
      const fManager = new IntentCaptureManager(projects, fStore);
      const deps: IntentApiDependencies = { projects, captureStore: fStore, policyStore: fPolicy, captureManager: fManager };

      const enqueue = await respond(() => handleIntentPost(
        makeRequest('POST', `/api/projects/${fProjectId}/intent/capture-sets`, {
          revisionId: fRevisionId,
          idempotencyKey: 'frozen-m2-http-pair',
          pageIds: [fCart.pageId, fCheckout.pageId],
          stateId,
          viewports,
          renderMode: 'frozen_original_http',
        }),
        fProjectId, ['capture-sets'], deps,
      ));
      expect(enqueue.status).toBe(202);
      const { captureSetId } = await enqueue.json();
      await fManager.waitForIdle();

      const readRes = await respond(() => handleIntentGet(
        makeRequest('GET', `/api/projects/${fProjectId}/intent/capture-sets/${captureSetId}?revisionId=${fRevisionId}`),
        fProjectId, ['capture-sets', captureSetId], deps,
      ));
      expect(readRes.status).toBe(200);
      const readJson = await readRes.json();
      expect(readJson.status).toBe('completed');
      expect(readJson.summary.verified).toBe(4);
      expect(JSON.stringify(readJson)).not.toContain(frozenDir);
      expect(JSON.stringify(readJson)).not.toContain(root);

      const evalRes = await respond(() => handleIntentGet(
        makeRequest('GET', `/api/projects/${fProjectId}/intent/evaluations?revisionId=${fRevisionId}&captureSetId=${captureSetId}`),
        fProjectId, ['evaluations'], deps,
      ));
      expect(evalRes.status).toBe(200);
      const evalJson = await evalRes.json();
      for (const vp of evalJson.viewports) {
        expect(vp.observed.outcome).toBe('equal');
        expect(vp.observed.matchingColor).toBe('#9E3F1C');
        const cartObs = vp.observed.slots.find((s: { route: string }) => s.route === '/cart.html');
        const checkoutObs = vp.observed.slots.find((s: { route: string }) => s.route === '/checkout.html');
        expect(cartObs.classification.workflowAction).toBe('navigate_to_checkout');
        expect(checkoutObs.classification.workflowAction).toBe('submit_test_reservation');
        const imgRes = await respond(() => handleIntentGet(
          makeRequest('GET', cartObs.artifact.href),
          fProjectId,
          ['artifacts', cartObs.artifact.id],
          deps,
        ));
        expect(imgRes.status).toBe(200);
        expect(imgRes.headers.get('content-type')).toBe('image/png');
      }

      const captured = await fStore.read({ projectId: fProjectId, revisionId: fRevisionId }, captureSetId);
      const headers = await ownerHeaders();
      const approve = (body: unknown) => respond(() => handleIntentPost(
        makeRequest('POST', `/api/projects/${fProjectId}/intent/policy-decisions`, body, headers),
        fProjectId, ['policy-decisions'], deps,
      ));
      const verifiedScope = standardize(captured);
      const unrelatedRevision = 'rev_' + randomUUID();
      const wrongRevision = await approve({ ...verifiedScope, applicableRevisionIds: [unrelatedRevision] });
      expect(wrongRevision.status).toBe(400);
      const incomplete = await approve({ ...verifiedScope, evidenceRefs: [{
        ...verifiedScope.evidenceRefs[0], observationIds: [captured.observations[0].observationId],
      }] });
      expect(incomplete.status).toBe(400);
      expect(await fPolicy.listVersions(fProjectId)).toEqual([]);

      const accepted = await approve(verifiedScope);
      expect(accepted.status).toBe(201);
      expect(accepted.headers.get('location')).toBe(`/api/projects/${fProjectId}/intent/policy-decisions/1`);
      const v1 = await accepted.json();
      expect(v1).toMatchObject({
        constraintsOptimization: false, decidedBy: 'reviewer-m2', authMode: 'owner_session',
        rule: { approvedBy: 'reviewer-m2', targetColor: '#9E3F1C' },
      });
      const newTarget = await approve(standardize(captured, '#315C8F', 1));
      expect(newTarget.status).toBe(201);
      for (const [version, outcome] of [[1, 'conforms'], [2, 'policy_violation']] as const) {
        const result = await respond(() => handleIntentGet(
          makeRequest('GET', `/api/projects/${fProjectId}/intent/evaluations?revisionId=${fRevisionId}&captureSetId=${captureSetId}&policyVersion=${version}`),
          fProjectId, ['evaluations'], deps,
        ));
        expect(result.status).toBe(200);
        const evaluation = await result.json();
        expect(evaluation).toMatchObject({ policyVersion: version, constraintsOptimization: false });
        for (const vp of evaluation.viewports) {
          expect(vp.observed).toMatchObject({ outcome: 'equal', matchingColor: '#9E3F1C' });
          expect(vp.inferred).toMatchObject({ advisoryOnly: true, hasPolicyForce: false });
          expect(vp.approved).toMatchObject({ applicable: true, outcome });
        }
      }
      expect((await projects.read(fProjectId)).htmlByPage).toEqual(imported.htmlByPage);
      expect(await fStore.read({ projectId: fProjectId, revisionId: fRevisionId }, captureSetId)).toEqual(captured);
      expect((await loadFrozenFixtures(frozenDir)).map(page => page.bytes)).toEqual(pages.map(page => page.bytes));
    },
    60000,
  );
});

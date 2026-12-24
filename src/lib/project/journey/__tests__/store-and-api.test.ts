import { randomUUID } from 'node:crypto';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET, POST } from '@/app/api/projects/[[...parts]]/route';
import { buildImportedProject } from '../../backend/import';
import { ProjectStore } from '../../backend/store';
import { loadFrozenFixtures, sha256 } from '../../intent/fixtures';
import { handleJourneyGet } from '../api';
import { CHECKOUT_JOURNEY_ID, prescribedJourneyViewports } from '../contract';
import { JourneyJobManager } from '../jobs';
import { runScriptedJourney } from '../runner';
import { JourneyRunStore } from '../store';

const frozenDir = process.env.PROOFUI_FROZEN_FIXTURE_DIR;
const tempDirs: string[] = [];

async function makeTempDir(prefix: string) {
  const dir = await mkdtemp(path.join(tmpdir(), prefix));
  tempDirs.push(dir);
  return dir;
}

function makeRequest(method: 'GET' | 'POST', urlPath: string, body?: unknown) {
  return new Request(`http://127.0.0.1:3123${urlPath}`, {
    method,
    headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

afterEach(async () => {
  vi.unstubAllEnvs();
  while (tempDirs.length > 0) {
    await rm(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('Phase 4 M1 journey store, ownership, isolation & HTTP API', () => {
  let root: string;
  let projects: ProjectStore;
  let journeyStore: JourneyRunStore;
  let manager: JourneyJobManager;
  let projectId: string;
  let revisionId: string;

  beforeEach(async () => {
    root = await makeTempDir('proofui-journey-api-');
    vi.stubEnv('PROOFUI_PROJECT_DATA_DIR', path.join(root, 'projects'));
    vi.stubEnv('PROOFUI_JOURNEY_ARTIFACT_DIR', path.join(root, 'journeys'));
    vi.stubEnv('PROOFUI_INTENT_ARTIFACT_DIR', path.join(root, 'intent'));
    vi.stubEnv('PROOFUI_FROZEN_FIXTURE_DIR', frozenDir ?? '');

    const pages = await loadFrozenFixtures(frozenDir);
    projects = new ProjectStore(path.join(root, 'projects'));
    const snapshot = buildImportedProject({
      projectName: 'API Test Frozen Benchmark',
      pages: pages.map((p) => ({
        filename: p.filename,
        routePath: '/' + p.filename,
        html: p.bytes.toString('utf8'),
      })),
    });
    await projects.create(snapshot);
    projectId = snapshot.project.projectId;
    revisionId = snapshot.project.revision.revisionId;

    journeyStore = new JourneyRunStore(projects, path.join(root, 'journeys'));
    manager = new JourneyJobManager(projects, journeyStore);
  });

  it('rejects incorrect revision ownership and unsupported viewports', async () => {
    await expect(
      runScriptedJourney(
        {
          scope: { projectId, revisionId: 'rev_' + randomUUID() },
          captureScreenshots: false,
        },
        projects,
        journeyStore,
      ),
    ).rejects.toThrow(/locked revision/i);

    await expect(
      runScriptedJourney(
        {
          scope: { projectId, revisionId },
          viewports: [{ width: 1440 as 1280, height: 900 as 800, deviceScaleFactor: 1 }],
          captureScreenshots: false,
        },
        projects,
        journeyStore,
      ),
    ).rejects.toThrow(/Unsupported viewport/i);

    const badVpRes = await POST(
      makeRequest('POST', `/api/projects/${projectId}/journeys/runs`, {
        revisionId,
        journeyId: CHECKOUT_JOURNEY_ID,
        viewports: [{ width: 1440, height: 900, deviceScaleFactor: 1 }],
        idempotencyKey: 'idem_bad_vp_1',
      }),
      { params: Promise.resolve({ parts: [projectId, 'journeys', 'runs'] }) },
    );
    expect(badVpRes.status).toBe(400);
  });

  it('runs the full HTTP lifecycle, enforces idempotency/active conflicts, serves verified PNGs, and stays isolated from legacy/Phase 3 stores', async () => {
    const deps = { projects, journeyStore, journeyManager: manager };

    // 1. Read approved manifest
    const manifestRes = await GET(
      makeRequest('GET', `/api/projects/${projectId}/journeys/manifests?revisionId=${revisionId}`),
      { params: Promise.resolve({ parts: [projectId, 'journeys', 'manifests'] }) },
    );
    expect(manifestRes.status).toBe(200);
    const manifestJson = await manifestRes.json();
    expect(manifestJson.manifests).toHaveLength(1);
    expect(manifestJson.manifests[0].journeyId).toBe(CHECKOUT_JOURNEY_ID);
    expect(manifestJson.manifests[0].defaultMaxIntentionalClicks).toBe(3);

    // 2. Empty runs list
    const emptyRes = await GET(
      makeRequest('GET', `/api/projects/${projectId}/journeys/runs?revisionId=${revisionId}`),
      { params: Promise.resolve({ parts: [projectId, 'journeys', 'runs'] }) },
    );
    expect(emptyRes.status).toBe(200);
    expect((await emptyRes.json()).state).toBe('empty');

    // 3. Enqueue real run via Next.js route handler
    const enqueueReq = makeRequest('POST', `/api/projects/${projectId}/journeys/runs`, {
      revisionId,
      journeyId: CHECKOUT_JOURNEY_ID,
      viewports: [...prescribedJourneyViewports],
      maxIntentionalClicks: 3,
      captureScreenshots: true,
      idempotencyKey: 'idem_real_journey_01',
    });
    const enqueueRes = await POST(enqueueReq, {
      params: Promise.resolve({ parts: [projectId, 'journeys', 'runs'] }),
    });
    expect(enqueueRes.status).toBe(202);
    const queued = await enqueueRes.json();
    const runId = queued.runId as string;

    try {
      // 4. Idempotent replay returns same runId (200)
      const replayRes = await POST(
        makeRequest('POST', `/api/projects/${projectId}/journeys/runs`, {
          revisionId,
          journeyId: CHECKOUT_JOURNEY_ID,
          viewports: [...prescribedJourneyViewports],
          maxIntentionalClicks: 3,
          captureScreenshots: true,
          idempotencyKey: 'idem_real_journey_01',
        }),
        { params: Promise.resolve({ parts: [projectId, 'journeys', 'runs'] }) },
      );
      expect(replayRes.status).toBe(200);
      expect((await replayRes.json()).runId).toBe(runId);

      // 5. Idempotency key with different scope returns 409
      const conflictKeyRes = await POST(
        makeRequest('POST', `/api/projects/${projectId}/journeys/runs`, {
          revisionId,
          journeyId: CHECKOUT_JOURNEY_ID,
          viewports: [...prescribedJourneyViewports],
          maxIntentionalClicks: 2,
          captureScreenshots: true,
          idempotencyKey: 'idem_real_journey_01',
        }),
        { params: Promise.resolve({ parts: [projectId, 'journeys', 'runs'] }) },
      );
      expect(conflictKeyRes.status).toBe(409);

      // 6. Second distinct run while active returns 409 active_journey_conflict
      const activeConflictRes = await POST(
        makeRequest('POST', `/api/projects/${projectId}/journeys/runs`, {
          revisionId,
          journeyId: CHECKOUT_JOURNEY_ID,
          viewports: [...prescribedJourneyViewports],
          maxIntentionalClicks: 3,
          captureScreenshots: true,
          idempotencyKey: 'idem_real_journey_02',
        }),
        { params: Promise.resolve({ parts: [projectId, 'journeys', 'runs'] }) },
      );
      expect(activeConflictRes.status).toBe(409);
      expect((await activeConflictRes.json()).error.code).toBe('active_journey_conflict');
    } finally {
      // Wait for the route-owned JourneyJobManager background run to reach a terminal state.
      const deadline = Date.now() + 20_000;
      while (Date.now() < deadline) {
        const pollRes = await GET(
          makeRequest('GET', `/api/projects/${projectId}/journeys/runs/${runId}?revisionId=${revisionId}`),
          { params: Promise.resolve({ parts: [projectId, 'journeys', 'runs', runId] }) },
        );
        const polled = await pollRes.json();
        if (polled.status !== 'queued' && polled.status !== 'running') break;
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      await manager.waitForIdle();
    }

    // 7. Fetch published run via Next.js GET route
    const getRunRes = await GET(
      makeRequest('GET', `/api/projects/${projectId}/journeys/runs/${runId}?revisionId=${revisionId}`),
      { params: Promise.resolve({ parts: [projectId, 'journeys', 'runs', runId] }) },
    );
    expect(getRunRes.status).toBe(200);
    const runText = await getRunRes.text();
    // Zero local filesystem path leakage
    expect(runText).not.toContain(root);
    expect(runText).not.toContain('/private/tmp/');
    const runJson = JSON.parse(runText);
    expect(runJson.status).toBe('completed');
    expect(runJson.viewportRuns).toHaveLength(2);
    expect(runJson.integrityFailures).toHaveLength(0);

    // 8. Fetch verified PNG artifact
    const firstArtifact = runJson.viewportRuns[0].artifacts[0];
    const artRes = await handleJourneyGet(
      makeRequest('GET', firstArtifact.artifactUrl),
      projectId,
      ['runs', runId, 'artifacts', firstArtifact.artifactId],
      deps,
    );
    expect(artRes.status).toBe(200);
    expect(artRes.headers.get('content-type')).toBe('image/png');
    expect(artRes.headers.get('x-content-type-options')).toBe('nosniff');
    const pngBytes = Buffer.from(await artRes.arrayBuffer());
    expect(sha256(pngBytes)).toBe(firstArtifact.sha256);

    // 9. Strict separation: ProjectStore.results untouched, no Phase 3 intent directory created
    const afterSnapshot = await projects.read(projectId);
    expect(afterSnapshot.results).toEqual({});
    expect(afterSnapshot.project.evidence).toEqual([]);
    const intentExists = await readFile(path.join(root, 'intent', projectId, 'capture-requests.json'))
      .then(() => true)
      .catch(() => false);
    expect(intentExists).toBe(false);

    // 10. Tampered PNG triggers integrityFailure without mutating receipt.json
    const receiptFile = path.join(journeyStore.directory, projectId, revisionId, runId, 'receipt.json');
    const receiptBefore = await readFile(receiptFile, 'utf8');
    const artPath = path.join(
      journeyStore.directory,
      projectId,
      revisionId,
      runId,
      runJson.viewportRuns[0].viewportKey,
      `${firstArtifact.artifactId}.png`,
    );
    await writeFile(artPath, Buffer.from('corrupted-bytes'));

    const inspectedAfterTamper = await journeyStore.inspect({ projectId, revisionId }, runId);
    expect(inspectedAfterTamper.integrityFailures).toHaveLength(1);
    expect(inspectedAfterTamper.integrityFailures[0].code).toBe('artifact_integrity_mismatch');
    expect(await readFile(receiptFile, 'utf8')).toBe(receiptBefore);

    // 11. Staging cleanup removes orphan dirs without touching published run
    const orphanDir = path.join(journeyStore.directory, projectId, revisionId, `jrun_${randomUUID()}`);
    await mkdir(orphanDir, { recursive: true });
    const cleaned = await journeyStore.cleanupStaging({ projectId, revisionId });
    expect(cleaned.removed).toHaveLength(1);
    expect(await journeyStore.listRunIds({ projectId, revisionId })).toContain(runId);

    // 12. Historical run provenance retained even if project advances to a new revision
    const oldRevisionId = revisionId;
    const newRevisionId = `rev_${randomUUID()}`;
    await projects.update(projectId, (snap) => {
      snap.project.revision.revisionId = newRevisionId;
      snap.project.graph.ownership.revisionId = newRevisionId;
      return { value: undefined, changed: true };
    });
    const historicalInspect = await journeyStore.inspect({ projectId, revisionId: oldRevisionId }, runId);
    expect(historicalInspect.receipt.revisionId).toBe(oldRevisionId);
    expect(historicalInspect.receipt.bundleSha256).toBe(runJson.bundleSha256);
    expect(historicalInspect.integrityFailures).toHaveLength(1);
  });

  it('reports interrupted status when a ledger record stays queued/running without an active runner', async () => {
    const fakeRunId = `jrun_${randomUUID()}`;
    const ledgerDir = path.join(journeyStore.directory, projectId);
    await mkdir(ledgerDir, { recursive: true });
    const now = new Date().toISOString();
    await writeFile(
      path.join(ledgerDir, 'journey-requests.json'),
      JSON.stringify({
        projectId,
        requests: [
          {
            runId: fakeRunId,
            projectId,
            revisionId,
            journeyId: CHECKOUT_JOURNEY_ID,
            idempotencyKey: 'idem_orphan_running_01',
            requestScopeHash: sha256('scope'),
            viewports: [...prescribedJourneyViewports],
            maxIntentionalClicks: 3,
            captureScreenshots: true,
            renderMode: 'frozen_original_http',
            status: 'running',
            createdAt: now,
            updatedAt: now,
            completedAt: null,
            error: null,
          },
        ],
      }),
    );

    const record = await manager.getRequestRecord({ projectId, revisionId }, fakeRunId);
    expect(record?.status).toBe('interrupted');
    expect(record?.error?.code).toBe('execution_interrupted');
  });
});

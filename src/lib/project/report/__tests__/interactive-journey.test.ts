import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/projects/[[...parts]]/route';
import { buildImportedProject } from '../../backend/import';
import { ProjectStore, type ProjectSnapshot } from '../../backend/store';
import { loadFrozenFixtures } from '../../intent/fixtures';
import { evaluateViewportDecisionComplexity } from '../../journey/decision-point';
import {
  JOURNEY_CONTRACT_VERSION_M1, JOURNEY_RUNNER_VERSION_M1, prescribedJourneyViewports,
  type JourneyRunReceipt,
} from '../../journey/contract';
import { runScriptedJourney } from '../../journey/runner';
import { JourneyRunStore } from '../../journey/store';
import { buildInteractiveJourneyReport } from '../journey';
import type { DesignerEvaluationReport } from '../contract';

const viewport = '1280x800@1';
const otherViewport = '320x640@1';

describe('Interactive Checkout Journey report', () => {
  let root: string;
  let snapshot: ProjectSnapshot;
  let store: JourneyRunStore;
  let completed: Awaited<ReturnType<typeof runScriptedJourney>>;
  let projectId: string;
  let revisionId: string;
  let otherProject: ProjectSnapshot;

  beforeAll(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'm4-report-'));
    vi.stubEnv('PROOFUI_PROJECT_DATA_DIR', path.join(root, 'projects'));
    vi.stubEnv('PROOFUI_JOURNEY_ARTIFACT_DIR', path.join(root, 'journeys'));
    vi.stubEnv('PROOFUI_INTENT_ARTIFACT_DIR', path.join(root, 'intent'));
    const pages = (await loadFrozenFixtures()).map((page) => ({
      filename: page.filename,
      routePath: '/' + page.filename,
      html: page.bytes.toString('utf8'),
    }));
    const projects = new ProjectStore();
    snapshot = buildImportedProject({ projectName: 'M4 receipt projection', pages });
    await projects.create(snapshot);
    otherProject = buildImportedProject({ projectName: 'M4 other project', pages });
    await projects.create(otherProject);
    projectId = snapshot.project.projectId;
    revisionId = snapshot.project.revision.revisionId;
    store = new JourneyRunStore(projects);
    completed = await runScriptedJourney({
      scope: { projectId, revisionId },
      viewports: [prescribedJourneyViewports[0]],
      fixtureLoader: () => loadFrozenFixtures(),
    }, projects, store);
    expect(completed.receipt.viewportRuns[0].taskCompleted).toBe(true);
  }, 25_000);

  afterAll(async () => {
    vi.unstubAllEnvs();
    if (root) await rm(root, { recursive: true, force: true });
  });

  function report(pins: Record<string, string> = {}, targetProject = projectId) {
    const query = new URLSearchParams({
      revisionId, journeyRunId: completed.receipt.runId, viewport, ...pins,
    });
    return GET(new Request(`http://localhost/api/projects/${targetProject}/report?${query}`), {
      params: Promise.resolve({ parts: [targetProject, 'report'] }),
    });
  }

  it('rejects scope mismatches and partial pins without substituting a run or viewport', async () => {
    expect((await report({ viewport: otherViewport })).status).toBe(404);
    expect((await report({ viewport: '800x800@1' })).status).toBe(400);
    expect((await report({ viewport: '' })).status).toBe(400);
    expect((await report({ revisionId: '' })).status).toBe(400);
    expect((await report({ revisionId: `rev_${randomUUID()}` })).status).toBe(409);
    expect((await report({ journeyRunId: `jrun_${randomUUID()}` })).status).toBe(404);
    const otherProjectId = otherProject.project.projectId;
    expect((await report({ revisionId: otherProject.project.revision.revisionId }, otherProjectId)).status).toBe(404);
    expect(() => buildInteractiveJourneyReport(snapshot, {
      receipt: { ...completed.receipt, projectId: otherProjectId }, integrityFailures: [],
    }, viewport)).toThrow(/does not match the selected manifest/);

    const wrongViewport = structuredClone(completed.receipt);
    wrongViewport.viewportRuns[0].stepTraces[0].decisionPoint!.viewport = prescribedJourneyViewports[1];
    expect(() => buildInteractiveJourneyReport(snapshot, { receipt: wrongViewport, integrityFailures: [] }, viewport))
      .toThrow(/does not match the selected step and viewport/);
  });

  it('keeps zero choices and unreached steps unavailable in an incomplete run', () => {
    const receipt = structuredClone(completed.receipt);
    const vp = receipt.viewportRuns[0];
    const trace = vp.stepTraces[0];
    const dp = trace.decisionPoint!;
    trace.decisionPoint = {
      ...dp, status: 'not_evaluated', eligibleChoiceCount: 0, decisionComplexityIndex: null,
      notEvaluatedReason: { code: 'zero_eligible_choices', detail: 'No eligible choices.' },
      candidates: [], excludedCandidateCount: 0, outOfScopeCandidateCount: 0,
    };
    vp.stepTraces = [trace];
    vp.decisionComplexity = evaluateViewportDecisionComplexity(vp.stepTraces, vp.decisionComplexity!.observed.coverage.plannedDecisionPoints);
    vp.overallStatus = 'not_evaluated';
    vp.notEvaluatedReason = 'execution_interrupted: Test execution stopped.';
    vp.taskCompleted = null;
    vp.goalVerification = { ...vp.goalVerification, passed: false, evaluated: false, nonPaymentGuardVerified: false };
    const model = buildInteractiveJourneyReport(snapshot, { receipt, integrityFailures: [] }, viewport);
    expect(model.observed).toMatchObject({ outcome: 'not_evaluated', taskCompleted: null, unavailableReason: 'execution_interrupted' });
    expect(model.observed.decisionComplexity.observed).toMatchObject({
      peakDecisionComplexity: null, coverage: { plannedDecisionPoints: 3, evaluatedDecisionPoints: 0 },
    });
    expect(model.observed.steps[0].decision).toMatchObject({
      status: 'not_evaluated', eligibleChoiceCount: 0, index: null, reason: 'zero_eligible_choices',
    });
    expect(model.observed.steps[1]).toMatchObject({
      trace: null, decision: { reason: 'decision_evidence_missing', eligibleChoiceCount: null, index: null },
      beforeScreenshot: { status: 'step_not_reached', href: null },
    });
  });

  it('reads historical M1 action and screenshot evidence without reconstructing measurements or writing receipts', async () => {
    const receipt: JourneyRunReceipt = structuredClone(completed.receipt);
    receipt.runId = `jrun_${randomUUID()}`;
    receipt.contractVersion = JOURNEY_CONTRACT_VERSION_M1;
    receipt.runnerVersion = JOURNEY_RUNNER_VERSION_M1;
    for (const vp of receipt.viewportRuns) {
      delete vp.decisionComplexity;
      vp.interactionMetrics = vp.interactionMetrics.filter((metric) => metric.metricId !== 'hick-inspired-decision-complexity');
      for (const step of vp.stepTraces) delete step.decisionPoint;
    }
    const receiptFile = await store.publish(receipt, completed.blobs);
    const before = await readFile(receiptFile);
    const response = await report({ journeyRunId: receipt.runId });
    expect(response.status).toBe(200);
    const model: DesignerEvaluationReport = await response.json();
    const journey = model.userJourneys.interactive!;
    expect(journey.observed.decisionComplexity).toMatchObject({
      availability: 'historical_m1_not_collected', observed: {
        coverage: { evaluatedDecisionPoints: 0 }, peakDecisionComplexity: null,
      },
    });
    expect(journey.observed.steps.every(({ decision }) =>
      decision.reason === 'historical_m1_receipt' && !decision.scope && !decision.candidates.length &&
      decision.eligibleChoiceCount === null && decision.index === null,
    )).toBe(true);
    expect(journey.observed.steps[0].afterScreenshot.status).toBe('verified');
    const markdown = await report({ journeyRunId: receipt.runId, format: 'md' });
    expect(markdown.status).toBe(200);
    expect(await markdown.text()).toContain('Designer interpretation');
    expect(await readFile(receiptFile)).toEqual(before);
  });

  it('suppresses missing and corrupt screenshot links while retaining scoped action and decision evidence', async () => {
    const receiptFile = completed.receiptPath!;
    const before = await readFile(receiptFile);
    const vp = completed.receipt.viewportRuns[0];
    const initial = vp.artifacts.find((artifact) => artifact.capturePhase === 'initial')!;
    const after = vp.artifacts.find((artifact) => artifact.artifactId === vp.stepTraces[0].artifactId)!;
    const initialFile = path.join(path.dirname(receiptFile), viewport, initial.artifactId + '.png');
    const afterFile = path.join(path.dirname(receiptFile), viewport, after.artifactId + '.png');
    const original = await readFile(afterFile);
    await rename(initialFile, initialFile + '.test-backup');
    try {
      await writeFile(afterFile, Buffer.from('Corrupt PNG'));
      const response = await report();
      expect(response.status).toBe(200);
      const raw = await response.text();
      const model: DesignerEvaluationReport = JSON.parse(raw);
      const journey = model.userJourneys.interactive!;
      expect(journey.provenance.status).toBe('partial');
      expect(journey.observed.steps[0]).toMatchObject({
        beforeScreenshot: { status: 'screenshot_missing', artifactId: initial.artifactId, href: null },
        afterScreenshot: { status: 'artifact_integrity_mismatch', artifactId: after.artifactId, href: null },
        decision: { status: 'observed' },
      });
      expect(journey.observed.steps[1].beforeScreenshot.href).toBeNull();
      expect(journey.observed.integrityFailures).toHaveLength(2);
      expect(raw).not.toMatch(/(?:\/private\/tmp\/|\/Users\/|\/var\/folders\/|data:image\/|iVBORw0KGgo|127\.0\.0\.1:|ownerSecret|idempotencyKey)/i);
      const md = await (await report({ format: 'markdown' })).text();
      expect(md).toContain('artifact\\_integrity\\_mismatch');
      expect(md).not.toContain('/artifacts/' + after.artifactId);
      expect(await readFile(receiptFile)).toEqual(before);
    } finally {
      await writeFile(afterFile, original);
      await rename(initialFile + '.test-backup', initialFile);
    }
  });
});

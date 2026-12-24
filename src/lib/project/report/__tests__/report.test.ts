import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { deflateSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GET } from '@/app/api/projects/[[...parts]]/route';
import { buildImportedProject } from '../../backend/import';
import { ProjectStore, type ProjectSnapshot } from '../../backend/store';
import { respond } from '../../backend/http';
import { createDeterministicId, PROJECT_SCHEMA_VERSION } from '../../ids';
import { IntentCaptureManager } from '../../intent/capture-jobs';
import {
  contractVersion as intentContractVersion,
  extractorVersion,
  stateDefinition,
  stateId,
  viewports,
  type CaptureSet,
} from '../../intent/contract';
import { fixtureRoute, loadFrozenFixtures, manifest, sha256 } from '../../intent/fixtures';
import type { PolicyDecisionRequest } from '../../intent/policy-contract';
import { IntentPolicyStore } from '../../intent/policy-store';
import { IntentCaptureStore, observationIdentity } from '../../intent/store';
import { handleProjectReportGet } from '../api';
import { buildDesignerEvaluationReport } from '../builder';
import { DesignerEvaluationReportSchema } from '../contract';
import { formatDesignerEvaluationMarkdown } from '../markdown';

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (c & 1 ? 0xedb88320 : 0);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeAndData = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(typeAndData), 0);
  return Buffer.concat([len, typeAndData, crc]);
}

function makeSolidPng(width: number, height: number, r: number, g: number, b: number): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const raw = Buffer.alloc((1 + width * 3) * height);
  for (let y = 0; y < height; y++) {
    const start = y * (1 + width * 3);
    raw[start] = 0;
    for (let x = 0; x < width; x++) {
      const px = start + 1 + x * 3;
      raw[px] = r;
      raw[px + 1] = g;
      raw[px + 2] = b;
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', deflateSync(raw)),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

const PNG_DESKTOP = makeSolidPng(1280, 800, 158, 63, 28);
const PNG_MOBILE = makeSolidPng(320, 640, 158, 63, 28);
const configuredFrozenFixtureDir = process.env.PROOFUI_FROZEN_FIXTURE_DIR;

function makePageSummary(opts: { failContrast: boolean; reviewHeading?: boolean }) {
  const items = [
    {
      id: 'color-contrast',
      pillar: 'accessibility' as const,
      group: 'ui' as const,
      title: 'Color contrast',
      criterion: 'WCAG 1.4.3',
      priority: 'P1' as const,
      status: opts.failContrast ? ('fail' as const) : ('pass' as const),
      applicability: 'applicable' as const,
      viewport: '1280px + 320px',
      affectedCount: opts.failContrast ? 2 : 0,
      measuredSummary: opts.failContrast ? '2.9:1 below 4.5:1' : 'All text meets 4.5:1',
      recommendation: 'Darken foreground text to reach 4.5:1.',
      samples: opts.failContrast ? ['#777 on #eee'] : [],
      measurements: [],
      occurrences: [],
    },
    {
      id: 'heading-hierarchy',
      pillar: 'structure' as const,
      group: 'ux' as const,
      title: 'Heading hierarchy',
      criterion: 'Project Advisory',
      priority: 'P2' as const,
      status: opts.reviewHeading ? ('needsReview' as const) : ('pass' as const),
      applicability: 'applicable' as const,
      viewport: '1280px',
      affectedCount: opts.reviewHeading ? 1 : 0,
      measuredSummary: opts.reviewHeading ? 'Skipped h2 to h4' : 'Sequential headings',
      recommendation: 'Review heading nesting order.',
      samples: [],
      measurements: [],
      occurrences: [],
    },
  ];
  const totalPassed = items.filter((i) => i.status === 'pass').length;
  const totalFailed = items.filter((i) => i.status === 'fail').length;
  const totalNeedsReview = items.filter((i) => i.status === 'needsReview').length;
  return {
    pageName: 'page',
    totalMetrics: items.length,
    totalPassed,
    totalFailed,
    totalNeedsReview,
    totalNotApplicable: 0,
    totalNotEvaluated: 0,
    ui: { passed: items.filter((i) => i.group === 'ui' && i.status === 'pass').length, total: items.filter((i) => i.group === 'ui').length },
    ux: { passed: items.filter((i) => i.group === 'ux' && i.status === 'pass').length, total: items.filter((i) => i.group === 'ux').length },
    passRate: items.length > 0 ? Math.round((totalPassed / items.length) * 100) : 0,
    executionErrors: [],
    items,
    pillars: [],
    priorityList: items.filter((i) => i.status === 'fail' || i.status === 'needsReview'),
  };
}

function standardizeReq(
  set: CaptureSet,
  targetColor: string,
  expectedPriorVersion: number,
  rationale = 'Approve standard CTA background.',
): Extract<PolicyDecisionRequest, { action: 'standardize' }> {
  return {
    action: 'standardize',
    expectedPriorVersion,
    cohort: 'checkout_progression',
    property: 'background-color',
    targetColor,
    applicableRevisionIds: [set.revisionId],
    scope: {
      pageIds: [...new Set(set.observations.map((o) => o.pageId))],
      elementKeys: [...new Set(set.observations.map((o) => o.element!.key))],
      browserRoles: [...new Set(set.observations.map((o) => o.classification!.browserRole))],
      stateIds: [stateId],
      viewports: [...viewports],
    },
    evidenceRefs: [
      {
        revisionId: set.revisionId,
        captureSetId: set.captureSetId,
        observationIds: set.observations.map((o) => o.observationId),
      },
    ],
    rationale,
  };
}

describe('Phase 3 M5 Designer Evaluation Report', () => {
  let root: string;
  let projects: ProjectStore;
  let captureStore: IntentCaptureStore;
  let policyStore: IntentPolicyStore;
  let captureManager: IntentCaptureManager;
  let projectId: string;
  let revisionId: string;
  let cartEntry: { pageId: string; routePath: string; filename: string; byteLength: number; contentHash: string };
  let checkoutEntry: { pageId: string; routePath: string; filename: string; byteLength: number; contentHash: string };
  let homeEntry: { pageId: string; routePath: string; filename: string; byteLength: number; contentHash: string };
  let trusted: typeof manifest;
  let jobId: string;

  beforeEach(async () => {
    root = await mkdtemp(path.join(tmpdir(), 'proofui-m5-report-'));
    vi.stubEnv('PROOFUI_PROJECT_DATA_DIR', path.join(root, 'projects'));
    vi.stubEnv('PROOFUI_INTENT_ARTIFACT_DIR', path.join(root, 'intent'));
    vi.stubEnv('PROOFUI_INTENT_POLICY_WRITES_ENABLED', undefined);

    projects = new ProjectStore(path.join(root, 'projects'));
    const snapshot = buildImportedProject({
      projectName: 'Store <script>alert(1)</script> =SUM(A1:A2)',
      entryRoute: '/index.html',
      pages: [
        { filename: 'index.html', routePath: '/index.html', html: '<main><h1>Home</h1><a href="/cart.html">Cart</a></main>' },
        { filename: 'cart.html', routePath: '/cart.html', html: '<main><a id="cart-proceed-checkout" href="/checkout.html">Proceed to Checkout</a></main>' },
        { filename: 'checkout.html', routePath: '/checkout.html', html: '<main><button id="checkout-submit-btn" type="submit">Confirm Test Reservation</button></main>' },
      ],
    });
    projectId = snapshot.project.projectId;
    revisionId = snapshot.project.revision.revisionId;
    homeEntry = snapshot.project.revision.contentManifest.find((e) => e.filename === 'index.html')!;
    cartEntry = snapshot.project.revision.contentManifest.find((e) => e.filename === 'cart.html')!;
    checkoutEntry = snapshot.project.revision.contentManifest.find((e) => e.filename === 'checkout.html')!;

    // Add a committed partial audit job (cart & checkout completed; home intentionally out of scope).
    jobId = 'job_' + randomUUID();
    const completedAt = '2026-12-24T10:00:00.000Z';
    const cartSummary = makePageSummary({ failContrast: true, reviewHeading: true });
    const checkoutSummary = makePageSummary({ failContrast: true, reviewHeading: false });
    snapshot.project.jobs.push({
      schemaVersion: PROJECT_SCHEMA_VERSION,
      ownership: snapshot.project.graph.ownership,
      jobId,
      mode: 'quick_audit',
      scope: {
        targetType: 'selected_pages',
        pageIds: [cartEntry.pageId, checkoutEntry.pageId],
        journeyIds: [],
      },
      status: 'completed',
      lockedRevisionId: revisionId,
      idempotencyKey: 'm5-test-audit-job',
      createdAt: '2026-12-24T09:59:00.000Z',
      startedAt: '2026-12-24T09:59:10.000Z',
      completedAt,
      tasks: [
        {
          taskId: createDeterministicId('task', `${jobId}:${cartEntry.pageId}`),
          kind: 'audit_page',
          targetId: cartEntry.pageId,
          dependsOnTaskIds: [],
          status: 'completed',
          attemptCount: 1,
          maxAttempts: 2,
          cacheHit: false,
          completedAt,
        },
        {
          taskId: createDeterministicId('task', `${jobId}:${checkoutEntry.pageId}`),
          kind: 'audit_page',
          targetId: checkoutEntry.pageId,
          dependsOnTaskIds: [],
          status: 'completed',
          attemptCount: 1,
          maxAttempts: 2,
          cacheHit: false,
          completedAt,
        },
      ],
      coverage: { totalTasks: 2, completedTasks: 2, failedTasks: 0, skippedTasks: 0 },
    });
    const results: ProjectSnapshot['results'] = snapshot.results;
    results[jobId] = {
      [cartEntry.pageId]: {
        summary: cartSummary,
        coverage: { applicable: 2, passed: 0, failed: 1, needsReview: 1, notEvaluated: 0, notApplicable: 0 },
        checkpoint: { jobId, revisionId, completedAt },
      },
      [checkoutEntry.pageId]: {
        summary: checkoutSummary,
        coverage: { applicable: 2, passed: 1, failed: 1, needsReview: 0, notEvaluated: 0, notApplicable: 0 },
        checkpoint: { jobId, revisionId, completedAt },
      },
    };

    await projects.create(snapshot);

    trusted = {
      ...manifest,
      bundleSha256: sha256('m5-report-bundle'),
      pages: [
        { id: 'home', filename: 'index.html', title: 'Home', bytes: homeEntry.byteLength, sha256: homeEntry.contentHash },
        { id: 'cart', filename: 'cart.html', title: 'Cart', bytes: cartEntry.byteLength, sha256: cartEntry.contentHash },
        { id: 'checkout', filename: 'checkout.html', title: 'Checkout', bytes: checkoutEntry.byteLength, sha256: checkoutEntry.contentHash },
      ],
    };
    captureStore = new IntentCaptureStore(projects, path.join(root, 'intent'), trusted);
    policyStore = new IntentPolicyStore(projects, captureStore.directory);
    captureManager = new IntentCaptureManager(projects, captureStore);
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await rm(root, { recursive: true, force: true });
  });

  async function publishPair(opts?: {
    captureSetId?: string;
    checkoutColor?: string;
    checkoutRgb?: string;
  }) {
    const captureSetId = opts?.captureSetId ?? 'set_' + randomUUID();
    const checkoutHex = opts?.checkoutColor ?? '#9E3F1C';
    const checkoutRgb = opts?.checkoutRgb ?? 'rgb(158, 63, 28)';
    const slots = [
      { entry: cartEntry, vp: viewports[0], png: PNG_DESKTOP, selector: '#cart-proceed-checkout', role: 'link' as const, action: 'navigate' as const, rgb: 'rgb(158, 63, 28)', hex: '#9E3F1C' },
      { entry: cartEntry, vp: viewports[1], png: PNG_MOBILE, selector: '#cart-proceed-checkout', role: 'link' as const, action: 'navigate' as const, rgb: 'rgb(158, 63, 28)', hex: '#9E3F1C' },
      { entry: checkoutEntry, vp: viewports[0], png: PNG_DESKTOP, selector: '#checkout-submit-btn', role: 'button' as const, action: 'submit' as const, rgb: checkoutRgb, hex: checkoutHex },
      { entry: checkoutEntry, vp: viewports[1], png: PNG_MOBILE, selector: '#checkout-submit-btn', role: 'button' as const, action: 'submit' as const, rgb: checkoutRgb, hex: checkoutHex },
    ];
    const blobs = new Map<string, Buffer>();
    const set: CaptureSet = {
      projectId,
      revisionId,
      contractVersion: intentContractVersion,
      captureSetId,
      bundleSha256: trusted.bundleSha256,
      stateId,
      renderMode: 'frozen_original_http',
      screenshotLimitBytes: 5_000_000,
      slots: slots.map((item) => ({
        pageId: item.entry.pageId,
        route: item.entry.routePath,
        filename: item.entry.filename,
        sourceContentSha256: item.entry.contentHash,
        viewport: item.vp,
      })),
      observations: slots.map((item) => {
        const capId = 'cap_' + randomUUID();
        const artId = 'art_' + randomUUID();
        blobs.set(artId, item.png);
        return {
          projectId,
          revisionId,
          contractVersion: intentContractVersion,
          captureSetId,
          captureId: capId,
          observationId: observationIdentity(capId, `${item.entry.pageId}:${item.selector}`),
          pageId: item.entry.pageId,
          route: item.entry.routePath,
          url: `http://127.0.0.1:4567${fixtureRoute}${item.entry.filename}?reset=1&seed=default`,
          stateId,
          stateDefinition,
          stateFingerprint: sha256(JSON.stringify(stateDefinition)),
          renderMode: 'frozen_original_http',
          sourceContentSha256: item.entry.contentHash,
          bundleSha256: trusted.bundleSha256,
          viewport: item.vp,
          renderEnvironment: { browser: 'chromium', version: 'test', colorScheme: 'light', reducedMotion: 'reduce' },
          capturedAt: '2026-12-24T10:05:00.000Z',
          provenance: { sourceKind: 'observed', method: 'deterministic_dom', producerVersion: extractorVersion },
          ctaRole: 'primary_cta',
          element: {
            key: `${item.entry.pageId}:${item.selector}`,
            selector: item.selector,
            accessibleName: 'Control',
            bounds: { x: 20, y: 40, width: 120, height: 44 },
          },
          classification: {
            cohort: 'checkout_progression',
            method: 'semantic_context',
            version: 1,
            browserRole: item.role,
            workflowAction: item.action,
            basis: 'M5 test',
          },
          color: { property: 'background-color', computed: item.rgb, normalized: item.hex },
          artifact: {
            id: artId,
            captureId: capId,
            mimeType: 'image/png',
            sha256: sha256(item.png),
            byteLength: item.png.length,
            width: item.vp.width,
            height: item.vp.height,
          },
          evaluationStatus: 'verified',
          reason: null,
          durationMs: 12,
        };
      }),
      timings: {
        fixtureVerificationMs: 2,
        chromiumLaunchMs: 40,
        chromiumLaunches: 1,
        sessionMs: 120,
        attemptedSlots: 4,
        blockedRequests: 0,
      },
    };
    const receiptPath = await captureStore.publish(set, blobs);
    return { set, receiptPath, blobs };
  }

  async function callReport(search = '') {
    const req = new Request(`http://127.0.0.1:3123/api/projects/${projectId}/report${search}`);
    return respond(() =>
      handleProjectReportGet(req, projectId, {
        projects,
        captureStore,
        policyStore,
        captureManager,
      }),
    );
  }

  it('compiles explicit not_evaluated states and enforces core invariants when job/captureSet/policy are omitted', async () => {
    const snapshot = await projects.read(projectId);
    const report = DesignerEvaluationReportSchema.parse(
      buildDesignerEvaluationReport({
        snapshot,
        job: null,
        inspectedCaptureSet: null,
        captureRecord: null,
        selectedPolicy: null,
        policyHistory: [],
        generatedAt: '2026-12-24T12:00:00.000Z',
      }),
    );

    expect(report.invariants).toEqual({
      hasCollapsedCompositeScore: false,
      isReadOnly: true,
      constraintsOptimization: false,
      ctaIntentIsWcagResult: false,
    });
    expect(report.pageAudit.status).toBe('not_evaluated');
    expect(report.ctaIntent.status).toBe('not_evaluated');
    expect(report.userJourneys.status).toBe('not_evaluated');
    expect(report.executiveSummary.approvedPolicyStatus).toBe('not_selected');
    expect(report.executiveSummary.pagesAuditedInSelectedJob).toBe(0);
    expect(report.projectMap.pages.every((p) => p.selectedJobStatus === 'no_job_selected')).toBe(true);
  });

  it('consolidates repeated metrics across pages, excludes out-of-scope pages, and keeps Observed equal separate from Approved policy_violation', async () => {
    const { set } = await publishPair();
    const policy = await policyStore.recordDecision(
      projectId,
      standardizeReq(set, '#7B3F00', 0, '# Spoofed Heading\n=FORMULA(1)'),
      { actorId: 'local-designer', authMode: 'owner_session' },
      captureStore,
    );

    const snapshot = await projects.read(projectId);
    const job = snapshot.project.jobs.find((j) => j.jobId === jobId)!;
    const inspected = await captureStore.inspect({ projectId, revisionId }, set.captureSetId);

    const report = DesignerEvaluationReportSchema.parse(
      buildDesignerEvaluationReport({
        snapshot,
        job,
        inspectedCaptureSet: inspected,
        captureRecord: null,
        selectedPolicy: policy,
        policyHistory: [policy],
        generatedAt: '2026-12-24T12:00:00.000Z',
      }),
    );

    // Home page was outside job scope and must NOT be counted as passed.
    expect(report.executiveSummary.totalPages).toBe(3);
    expect(report.executiveSummary.pagesAuditedInSelectedJob).toBe(2);
    expect(report.projectMap.pages.find((p) => p.routePath === '/index.html')?.selectedJobStatus).toBe(
      'not_in_job_scope',
    );
    expect(report.executiveSummary.pageAuditCoverage).toEqual({
      applicable: 4,
      passed: 1,
      failed: 2,
      needsReview: 1,
      notEvaluated: 0,
      notApplicable: 0,
    });

    // Repeated color-contrast failure across Cart and Checkout is consolidated once.
    const contrastRec = report.prioritizedRecommendations.find((r) => r.id === 'rec:page_metric:color-contrast');
    expect(contrastRec).toBeDefined();
    expect(contrastRec?.isWcagResult).toBe(true);
    expect(contrastRec?.sourceDomain).toBe('page_audit_wcag');
    expect(contrastRec?.affectedPages.map((p) => p.routePath)).toEqual(['/cart.html', '/checkout.html']);

    // Observed equal (#9E3F1C) and Approved policy_violation (#7B3F00) stay separate!
    for (const vp of report.ctaIntent.evaluation!.viewports) {
      expect(vp.observed.outcome).toBe('equal');
      expect(vp.approved?.outcome).toBe('policy_violation');
    }
    const policyRecs = report.prioritizedRecommendations.filter(
      (r) => r.sourceDomain === 'cta_intent_policy',
    );
    expect(policyRecs).toHaveLength(2);
    expect(policyRecs.every((r) => r.isWcagResult === false && r.priority === 'P1')).toBe(true);

    // Markdown export neutralizes HTML, heading spoofing, and spreadsheet formulas; leaks zero local paths/base64.
    const md = formatDesignerEvaluationMarkdown(report);
    expect(md).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
    expect(md).not.toContain('<script>');
    expect(md).toContain('\\# Spoofed Heading');
    expect(md).toContain("'=FORMULA(1)");
    expect(md).not.toContain(root);
    expect(md).not.toContain('data:image/png;base64');
  });

  it('HTTP API enforces explicit policyVersion pinning, export headers, error codes, and byte-immutability', async () => {
    const { set, receiptPath } = await publishPair();
    const v1 = await policyStore.recordDecision(
      projectId,
      standardizeReq(set, '#9E3F1C', 0, 'Accept current color.'),
      { actorId: 'local-designer', authMode: 'owner_session' },
      captureStore,
    );
    const v2 = await policyStore.recordDecision(
      projectId,
      standardizeReq(set, '#7B3F00', 1, 'Require espresso brown.'),
      { actorId: 'local-designer', authMode: 'owner_session' },
      captureStore,
    );

    const projectFile = path.join(root, 'projects', `${projectId}.json`);
    const beforeProject = await readFile(projectFile);
    const beforeReceipt = await readFile(receiptPath);

    // 1. Omitting policyVersion MUST NOT auto-evaluate latestVersion (v2).
    const observedOnlyRes = await callReport(`?revisionId=${revisionId}&jobId=${jobId}&captureSetId=${set.captureSetId}`);
    expect(observedOnlyRes.status).toBe(200);
    expect(observedOnlyRes.headers.get('cache-control')).toBe('no-store');
    expect(observedOnlyRes.headers.get('x-content-type-options')).toBe('nosniff');
    const observedOnly = await observedOnlyRes.json();
    expect(observedOnly.selection.policyVersion).toBeNull();
    expect(observedOnly.executiveSummary.approvedPolicyStatus).toBe('not_selected');
    expect(observedOnly.executiveSummary.latestPolicyVersion).toBe(2);
    expect(observedOnly.ctaIntent.policyHistory.totalVersions).toBe(2);
    expect(observedOnly.ctaIntent.evaluation.viewports.every((vp: { approved: unknown }) => vp.approved === null)).toBe(true);

    // 2. Explicit v1 -> conforms; explicit v2 -> policy_violation.
    const v1Res = await callReport(`?revisionId=${revisionId}&captureSetId=${set.captureSetId}&policyVersion=${v1.policyVersion}`);
    expect(v1Res.status).toBe(200);
    const v1Body = await v1Res.json();
    expect(v1Body.ctaIntent.evaluation.viewports.every((vp: { approved: { outcome: string } }) => vp.approved.outcome === 'conforms')).toBe(true);

    const v2Res = await callReport(`?revisionId=${revisionId}&captureSetId=${set.captureSetId}&policyVersion=${v2.policyVersion}`);
    expect(v2Res.status).toBe(200);
    const v2Body = await v2Res.json();
    expect(v2Body.ctaIntent.evaluation.viewports.every((vp: { approved: { outcome: string } }) => vp.approved.outcome === 'policy_violation')).toBe(true);

    // 3. Markdown download & JSON download headers.
    const mdRes = await callReport(`?revisionId=${revisionId}&jobId=${jobId}&captureSetId=${set.captureSetId}&policyVersion=2&format=markdown`);
    expect(mdRes.status).toBe(200);
    expect(mdRes.headers.get('content-type')).toContain('text/markdown');
    expect(mdRes.headers.get('content-disposition')).toMatch(/^attachment; filename="proofui-evaluation-report-.*\.md"$/);
    const mdText = await mdRes.text();
    expect(mdText).toContain('# ProofUI Designer Evaluation Report');
    expect(mdText).not.toContain(root);

    const jsonDownloadRes = await callReport(`?download=1&format=json`);
    expect(jsonDownloadRes.status).toBe(200);
    expect(jsonDownloadRes.headers.get('content-disposition')).toMatch(/^attachment; filename="proofui-evaluation-report-.*\.json"$/);

    // 4. Error codes.
    expect((await callReport('?revisionId=rev_other0000')).status).toBe(409);
    expect((await callReport('?jobId=job_missing000')).status).toBe(404);
    expect((await callReport('?policyVersion=99')).status).toBe(404);
    expect((await callReport('?policyVersion=abc')).status).toBe(400);
    expect((await callReport('?format=pdf')).status).toBe(400);

    // 5. Byte-for-byte immutability after all reads/exports.
    expect(await readFile(projectFile)).toEqual(beforeProject);
    expect(await readFile(receiptPath)).toEqual(beforeReceipt);
  });

  it('returns 200 with path-free P0 integrity alert when a PNG artifact is deleted without mutating receipt', async () => {
    const { set, receiptPath } = await publishPair();
    const beforeReceipt = await readFile(receiptPath);
    const mobileCartObs = set.observations.find(
      (o) => o.route === '/cart.html' && o.viewport.width === 320,
    )!;
    const artifactFile = path.join(
      path.dirname(receiptPath),
      mobileCartObs.captureId,
      `${mobileCartObs.artifact!.id}.png`,
    );
    await unlink(artifactFile);

    const res = await callReport(`?revisionId=${revisionId}&captureSetId=${set.captureSetId}`);
    expect(res.status).toBe(200);
    const text = await res.text();
    expect(text).not.toContain(root);
    const body = JSON.parse(text);
    expect(body.ctaIntent.integrityFailures).toHaveLength(1);
    expect(body.executiveSummary.integrityFailureCount).toBe(1);
    expect(body.prioritizedRecommendations[0].sourceDomain).toBe('evidence_integrity');
    expect(body.prioritizedRecommendations[0].priority).toBe('P0');
    expect(await readFile(receiptPath)).toEqual(beforeReceipt);

    // Ensure route handler GET dispatch works via standard Next route signature.
    const routeRes = await GET(
      new Request(`http://127.0.0.1:3123/api/projects/${projectId}/report?revisionId=${revisionId}`),
      { params: Promise.resolve({ parts: [projectId, 'report'] }) },
    );
    expect(routeRes.status).toBe(200);
  });

  it('records advisory difference_needs_review without policy violation when no policy is selected', async () => {
    const { set } = await publishPair({
      checkoutColor: '#315C8F',
      checkoutRgb: 'rgb(49, 92, 143)',
    });
    const res = await callReport(`?revisionId=${revisionId}&captureSetId=${set.captureSetId}`);
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.ctaIntent.evaluation.viewports.every((vp: { observed: { outcome: string }; approved: unknown }) => vp.observed.outcome === 'difference_needs_review' && vp.approved === null)).toBe(true);
    const advisory = body.prioritizedRecommendations.filter(
      (r: { sourceDomain: string }) => r.sourceDomain === 'cta_intent_advisory',
    );
    expect(advisory).toHaveLength(2);
    expect(advisory.every((r: { isWcagResult: boolean; priority: string }) => r.isWcagResult === false && r.priority === 'P2')).toBe(true);
  });

  it.skipIf(!configuredFrozenFixtureDir)(
    'compiles a valid report against real frozen benchmark bytes without mutating the fixture',
    async () => {
      const loaded = await loadFrozenFixtures(configuredFrozenFixtureDir);
      const beforeDigests = loaded.map((p) => sha256(p.bytes));
      const frozenStore = new ProjectStore(path.join(root, 'frozen-projects'));
      const snap: ProjectSnapshot = buildImportedProject({
        projectName: 'Frozen E-Commerce Report',
        entryRoute: '/index.html',
        pages: loaded.map((p) => ({
          filename: p.filename,
          routePath: `/${p.filename}`,
          html: p.bytes.toString('utf8'),
        })),
      });
      await frozenStore.create(snap);
      const frozenCaptures = new IntentCaptureStore(frozenStore, path.join(root, 'frozen-intent'));
      const frozenPolicies = new IntentPolicyStore(frozenStore, frozenCaptures.directory);
      const frozenManager = new IntentCaptureManager(frozenStore, frozenCaptures);

      const req = new Request(
        `http://127.0.0.1:3123/api/projects/${snap.project.projectId}/report?format=json`,
      );
      const res = await respond(() =>
        handleProjectReportGet(req, snap.project.projectId, {
          projects: frozenStore,
          captureStore: frozenCaptures,
          policyStore: frozenPolicies,
          captureManager: frozenManager,
        }),
      );
      expect(res.status).toBe(200);
      const parsed = DesignerEvaluationReportSchema.parse(await res.json());
      expect(parsed.invariants.hasCollapsedCompositeScore).toBe(false);
      expect(parsed.projectMap.pages).toHaveLength(5);

      const reloaded = await loadFrozenFixtures(configuredFrozenFixtureDir);
      expect(reloaded.map((p) => sha256(p.bytes))).toEqual(beforeDigests);
      await writeFile(path.join(root, 'frozen-checked.txt'), 'ok');
    },
  );
});

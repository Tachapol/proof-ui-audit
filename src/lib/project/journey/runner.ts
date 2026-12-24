import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { chromium, type Browser, type Page } from 'playwright';
import type { ProjectStore } from '../backend/store';
import {
  fixtureRoute,
  FrozenFixtureError,
  loadFrozenFixtures,
  manifest as defaultManifest,
  sha256,
  type FrozenPage,
} from '../intent/fixtures';
import { frozenRevisionSlots, pngDimensions } from '../intent/store';
import {
  BenchCartStateSchema,
  DEFAULT_CHECKOUT_CLICK_BUDGET,
  DEFAULT_JOURNEY_SCREENSHOT_LIMIT,
  DEFERRED_JOURNEY_METRICS,
  JOURNEY_CONTRACT_VERSION,
  JOURNEY_RUNNER_VERSION,
  JourneyRunReceiptSchema,
  journeyViewportKey,
  prescribedJourneyViewports,
  type ActionCounts,
  type BenchCartState,
  type ClickBudgetEvaluation,
  type GoalVerification,
  type JourneyReason,
  type JourneyRunReceipt,
  type JourneyStepArtifact,
  type JourneyStepTraceRecord,
  type JourneyViewport,
  type UnsuccessfulAttempt,
  type ViewportJourneyRun,
} from './contract';
import {
  collectDecisionPointEvidence,
  evaluateViewportDecisionComplexity,
} from './decision-point';
import {
  CHECKOUT_JOURNEY_DEFINITION,
  resolvePageIdForFilename,
  type ApprovedJourneyDefinition,
  type ApprovedJourneyStepDefinition,
} from './definitions';
import { evaluateViewportJourneyMetrics } from './metrics';
import type { JourneyRunStore } from './store';

type SourceManifest = Pick<typeof defaultManifest, 'bundleSha256' | 'pages'>;

export interface RunScriptedJourneyOptions {
  scope: { projectId: string; revisionId: string };
  runId?: string;
  viewports?: readonly JourneyViewport[];
  maxIntentionalClicks?: number;
  captureScreenshots?: boolean;
  screenshotLimitBytes?: number;
  definition?: ApprovedJourneyDefinition;
  fixtureLoader?: () => Promise<FrozenPage[]>;
  trustedManifest?: SourceManifest;
  stepTimeoutMs?: number;
  viewportDeadlineMs?: number;
  abortSignal?: AbortSignal;
}

export interface RunScriptedJourneyResult {
  receipt: JourneyRunReceipt;
  blobs: Map<string, Buffer>;
  receiptPath: string | null;
}

interface VerifiedFixtureServer {
  origin: string;
  routes: Map<string, Buffer>;
  close: () => Promise<void>;
}

export async function startVerifiedFixtureServer(
  pages: FrozenPage[],
): Promise<VerifiedFixtureServer> {
  const routes = new Map(pages.map((p) => [fixtureRoute + p.filename, p.bytes]));
  let host = '';
  const server = createServer((req, res) => {
    const pathname = (req.url ?? '').split('?')[0];
    const bytes = routes.get(pathname);
    if (req.method !== 'GET') {
      res.writeHead(405).end();
      return;
    }
    if (!bytes || req.headers.host !== host) {
      res.writeHead(404).end();
      return;
    }
    res
      .writeHead(200, {
        'Content-Type': 'text/html; charset=utf-8',
        'Content-Length': bytes.length,
        'Cache-Control': 'no-store',
      })
      .end(bytes);
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });

  const address = server.address();
  if (!address || typeof address === 'string') {
    server.close();
    throw new Error('Missing verified benchmark loopback address.');
  }
  host = `127.0.0.1:${address.port}`;
  return {
    origin: `http://${host}`,
    routes,
    close: () =>
      new Promise<void>((resolve, reject) => {
        server.close((error) => (error ? reject(error) : resolve()));
        server.closeAllConnections();
      }),
  };
}

function canonicalStateFingerprint(state: BenchCartState): string {
  const normalized = {
    version: state.version,
    items: [...state.items].map((i) => ({ sku: i.sku, quantity: i.quantity, glaze: i.glaze })),
    promoCode: state.promoCode,
    shippingMethod: state.shippingMethod,
    lastOrderId: state.lastOrderId,
  };
  return sha256(JSON.stringify(normalized));
}

function isEqualCartState(a: BenchCartState, b: BenchCartState): boolean {
  return canonicalStateFingerprint(a) === canonicalStateFingerprint(b);
}

function hasExpectedMugInCart(state: BenchCartState, sku: string, glaze = 'Ochre Ash'): boolean {
  return (
    state.items.length === 1 &&
    state.items[0].sku === sku &&
    state.items[0].quantity === 1 &&
    state.items[0].glaze === glaze &&
    state.lastOrderId === null
  );
}

function isPrescribedViewport(vp: JourneyViewport): boolean {
  return prescribedJourneyViewports.some(
    (allowed) =>
      allowed.width === vp.width &&
      allowed.height === vp.height &&
      allowed.deviceScaleFactor === vp.deviceScaleFactor,
  );
}

function actionCountsFromTraces(
  traces: JourneyStepTraceRecord[],
  predicate: (trace: JourneyStepTraceRecord) => boolean,
): ActionCounts {
  const clicks = traces.filter((t) => t.actionType === 'click' && predicate(t)).length;
  const formEntries = traces.filter(
    (t) => (t.actionType === 'fill' || t.actionType === 'select') && predicate(t),
  ).length;
  const navigations = traces.filter((t) => t.actionType === 'navigate' && predicate(t)).length;
  return {
    clicks,
    formEntries,
    navigations,
    total: clicks + formEntries + navigations,
  };
}

function buildClickBudget(
  maxIntentionalClicks: number,
  measuredIntentionalClicks: number,
  taskCompleted: boolean | null,
): ClickBudgetEvaluation {
  const evaluated = taskCompleted === true;
  const withinBudget = evaluated ? measuredIntentionalClicks <= maxIntentionalClicks : null;
  const exceededBy = evaluated
    ? Math.max(0, measuredIntentionalClicks - maxIntentionalClicks)
    : 0;
  return {
    maxIntentionalClicks,
    measuredIntentionalClicks,
    withinBudget,
    exceededBy,
    isConfigurableStudyTarget: true,
    isUniversalUsabilityRequirement: false,
    claimsGlobalOptimalPath: false,
    note: 'Configurable study target for this scenario; not a universal usability law. Security, accessibility, and clear confirmation remain higher priority.',
  };
}

async function readBenchState(page: Page): Promise<BenchCartState | null> {
  try {
    const raw = await page.evaluate(() => {
      const win = window as unknown as {
        __PROOFUI_BENCH__?: { getState?: () => unknown };
      };
      return win.__PROOFUI_BENCH__?.getState?.() ?? null;
    });
    const parsed = BenchCartStateSchema.safeParse(raw);
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

async function waitPageSettled(page: Page, timeoutMs: number): Promise<void> {
  await page.waitForFunction(
    () => document.readyState === 'complete' && document.fonts.status === 'loaded',
    undefined,
    { timeout: timeoutMs },
  );
}

async function captureStepPng(
  page: Page,
  viewport: JourneyViewport,
  viewportRunId: string,
  stepNumber: number,
  capturePhase: 'initial' | 'after_step' | 'goal',
  pageId: string | null,
  stateFingerprint: string | null,
  limitBytes: number,
  blobs: Map<string, Buffer>,
): Promise<{ artifact: JourneyStepArtifact | null; failure: JourneyReason | null }> {
  try {
    const png = await page.screenshot({ type: 'png', animations: 'disabled', timeout: 5000 });
    if (png.length > limitBytes) {
      return {
        artifact: null,
        failure: {
          code: 'artifact_integrity_mismatch',
          detail: `Step screenshot exceeded configured byte limit (${png.length} > ${limitBytes}).`,
        },
      };
    }
    const dims = pngDimensions(png);
    if (dims.width !== viewport.width || dims.height !== viewport.height) {
      return {
        artifact: null,
        failure: {
          code: 'artifact_integrity_mismatch',
          detail: `Screenshot dimensions ${dims.width}x${dims.height} did not match requested viewport ${viewport.width}x${viewport.height}.`,
        },
      };
    }
    const url = page.url();
    const pathname = new URL(url).pathname;
    const artifactId = `jart_${randomUUID()}`;
    blobs.set(artifactId, png);
    return {
      artifact: {
        artifactId,
        viewportRunId,
        stepNumber,
        capturePhase,
        pageId,
        actualUrl: url,
        actualPathname: pathname,
        actualStateFingerprint: stateFingerprint,
        mimeType: 'image/png',
        byteLength: png.length,
        sha256: sha256(png),
        width: dims.width,
        height: dims.height,
        capturedAt: new Date().toISOString(),
      },
      failure: null,
    };
  } catch {
    return {
      artifact: null,
      failure: {
        code: 'artifact_integrity_mismatch',
        detail: 'Could not capture PNG screenshot for journey step.',
      },
    };
  }
}

async function detectElementRole(page: Page, selector: string): Promise<string | null> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const explicit = el.getAttribute('role');
    if (explicit) return explicit.trim().toLowerCase();
    const tag = el.tagName.toLowerCase();
    if (tag === 'a' && el.hasAttribute('href')) return 'link';
    if (tag === 'button') return 'button';
    if (tag === 'input') {
      const type = (el.getAttribute('type') ?? '').toLowerCase();
      if (type === 'button' || type === 'submit' || type === 'reset') return 'button';
    }
    return tag;
  }, selector);
}

async function detectAccessibleName(page: Page, selector: string): Promise<string | null> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return null;
    const aria = el.getAttribute('aria-label');
    if (aria && aria.trim()) return aria.trim();
    const txt = (el.textContent ?? '').replace(/\s+/g, ' ').trim();
    return txt || null;
  }, selector);
}

async function isAriaOrNativeDisabled(page: Page, selector: string): Promise<boolean> {
  return page.evaluate((sel) => {
    const el = document.querySelector(sel);
    if (!el) return false;
    if (el.hasAttribute('disabled')) return true;
    if ((el.getAttribute('aria-disabled') ?? '').toLowerCase() === 'true') return true;
    if ('disabled' in el && Boolean((el as HTMLButtonElement).disabled)) return true;
    return false;
  }, selector);
}

function emptyGoalVerification(
  destinationFilename: string,
  destinationPageId: string | null,
  requiredSelectors: string[],
  expectedProductSku: string,
  expectedProductName: string,
  nonPaymentGuardVerified: boolean,
  reason: JourneyReason | null,
  actualPathname: string | null = null,
): GoalVerification {
  return {
    evaluated: false,
    passed: false,
    destinationPageId,
    destinationFilename,
    actualPathname,
    requiredSelectorsChecked: requiredSelectors,
    missingSelectors: [],
    expectedProductSku,
    expectedProductName,
    productPresent: null,
    statePreserved: null,
    nonPaymentGuardVerified,
    reason,
  };
}

function makeUnreachedStepResult(
  viewportRunId: string,
  viewport: JourneyViewport,
  renderEnvironment: ViewportJourneyRun['renderEnvironment'],
  definition: ApprovedJourneyDefinition,
  maxIntentionalClicks: number,
  reason: JourneyReason,
  startedAt: string,
  startTimePerf: number,
  blockedRequests = 0,
  blockedMutationAttempts = 0,
  destinationPageId: string | null = null,
  partialTraces: JourneyStepTraceRecord[] = [],
  partialArtifacts: JourneyStepArtifact[] = [],
  initialStateVerified = false,
  initialStateFingerprint: string | null = null,
  startUrl: string | null = null,
  startContentSha256: string | null = null,
): ViewportJourneyRun {
  const completedAt = new Date().toISOString();
  const totalDurationMs = Number((performance.now() - startTimePerf).toFixed(2));
  const intentionalClickCount = partialTraces.filter(
    (s) => s.actionType === 'click' && s.actionDispatched,
  ).length;
  const clickBudget = buildClickBudget(maxIntentionalClicks, intentionalClickCount, null);
  const goalVerification = emptyGoalVerification(
    definition.goalCriteria.destinationFilename,
    destinationPageId,
    definition.goalCriteria.requiredVisibleSelectors,
    definition.goalCriteria.expectedProductSku,
    definition.goalCriteria.expectedProductName,
    blockedMutationAttempts === 0,
    reason,
  );
  const decisionComplexity = evaluateViewportDecisionComplexity(
    partialTraces,
    definition.steps.length,
  );
  const interactionMetrics = evaluateViewportJourneyMetrics({
    overallStatus: 'not_evaluated',
    notEvaluatedReason: `${reason.code}: ${reason.detail}`,
    taskCompleted: null,
    intentionalClickCount,
    clickBudget,
    goalVerification,
    stepTraces: partialTraces,
    unsuccessfulAttempts: [],
    totalDurationMs,
    blockedRequests,
    blockedMutationAttempts,
    decisionComplexity,
  });

  return {
    viewportRunId,
    viewport,
    renderEnvironment,
    initialStateId: definition.initialStateId,
    initialStateVerified,
    initialStateFingerprint,
    startUrl,
    startContentSha256,
    overallStatus: 'not_evaluated',
    notEvaluatedReason: `${reason.code}: ${reason.detail}`,
    taskCompleted: null,
    intentionalClickCount,
    attemptedActions: actionCountsFromTraces(partialTraces, (t) => t.actionAttempted),
    completedActions: actionCountsFromTraces(partialTraces, (t) => t.actionCompleted),
    unsuccessfulAttempts: [],
    clickBudget,
    goalVerification,
    totalDurationMs,
    isScriptedAutomationTiming: true,
    claimsGlobalOptimalPath: false,
    blockedRequests,
    blockedMutationAttempts,
    stepTraces: partialTraces,
    artifacts: partialArtifacts,
    interactionMetrics,
    decisionComplexity,
    blockers: [`${reason.code}: ${reason.detail}`],
    startedAt,
    completedAt,
  };
}

export async function runScriptedJourney(
  options: RunScriptedJourneyOptions,
  projects: ProjectStore,
  store?: JourneyRunStore,
): Promise<RunScriptedJourneyResult> {
  const startedWall = performance.now();
  const createdAt = new Date().toISOString();
  const definition = options.definition ?? CHECKOUT_JOURNEY_DEFINITION;
  const trustedManifest = options.trustedManifest ?? defaultManifest;
  const fixtureLoader = options.fixtureLoader ?? (() => loadFrozenFixtures());
  const requestedViewports = options.viewports ?? prescribedJourneyViewports;
  const maxIntentionalClicks = options.maxIntentionalClicks ?? definition.defaultMaxIntentionalClicks;
  const captureScreenshots = options.captureScreenshots ?? true;
  const screenshotLimitBytes = options.screenshotLimitBytes ?? DEFAULT_JOURNEY_SCREENSHOT_LIMIT;
  const stepTimeoutMs = options.stepTimeoutMs ?? 3000;
  const viewportDeadlineMs = options.viewportDeadlineMs ?? 20_000;
  const runId = options.runId ?? `jrun_${randomUUID()}`;

  if (!Number.isSafeInteger(maxIntentionalClicks) || maxIntentionalClicks <= 0) {
    throw new Error('maxIntentionalClicks must be a positive integer.');
  }
  if (!Number.isSafeInteger(screenshotLimitBytes) || screenshotLimitBytes <= 0) {
    throw new Error('screenshotLimitBytes must be a positive integer.');
  }
  if (requestedViewports.length === 0 || requestedViewports.length > 2) {
    throw new Error('At least one and at most two prescribed viewports must be specified.');
  }
  for (const vp of requestedViewports) {
    if (!isPrescribedViewport(vp)) {
      throw new Error(
        `Unsupported viewport ${journeyViewportKey(vp)}. Only 1280x800@1 and 320x640@1 are supported.`,
      );
    }
  }

  // Gate 1: Verify frozen/trusted fixture SHA-256 bytes BEFORE launching Chromium.
  const fixtureStart = performance.now();
  const pages = await fixtureLoader();
  const fixtureVerificationMs = Number((performance.now() - fixtureStart).toFixed(2));
  const expectedPageHashByFilename = new Map(trustedManifest.pages.map((p) => [p.filename, p.sha256]));

  // Gate 2: Validate project + locked revision ownership against trusted manifest.
  const snapshot = await projects.read(options.scope.projectId);
  if (
    snapshot.project.projectId !== options.scope.projectId ||
    snapshot.project.revision.revisionId !== options.scope.revisionId ||
    !snapshot.project.revision.lockedAt ||
    !['locked', 'approved'].includes(snapshot.project.revision.status)
  ) {
    throw new Error('Journey requires a locked revision matching the requested projectId and revisionId.');
  }
  frozenRevisionSlots(snapshot, options.scope, trustedManifest);

  const pageIdByFilename = new Map<string, string>();
  for (const p of trustedManifest.pages) {
    pageIdByFilename.set(p.filename, resolvePageIdForFilename(snapshot, p.filename));
  }
  const destinationPageId = pageIdByFilename.get(definition.goalCriteria.destinationFilename) ?? null;

  const blobs = new Map<string, Buffer>();
  const viewportRuns: ViewportJourneyRun[] = [];
  let server: VerifiedFixtureServer | undefined;
  let browser: Browser | undefined;
  let chromiumLaunchMs = 0;
  let chromiumLaunches = 0;
  let totalBlockedRequests = 0;
  let totalBlockedMutations = 0;

  try {
    server = await startVerifiedFixtureServer(pages);

    const launchStart = performance.now();
    try {
      browser = await chromium.launch({ headless: true, timeout: 10_000 });
      chromiumLaunches = 1;
    } catch {
      browser = undefined;
    }
    chromiumLaunchMs = Number((performance.now() - launchStart).toFixed(2));

    for (const vp of requestedViewports) {
      const vpRunId = `jvpr_${randomUUID()}`;
      const vpStartedAt = new Date().toISOString();
      const vpStartPerf = performance.now();

      if (options.abortSignal?.aborted) {
        viewportRuns.push(
          makeUnreachedStepResult(
            vpRunId,
            vp,
            browser
              ? {
                  browser: 'chromium',
                  version: browser.version(),
                  colorScheme: 'light',
                  reducedMotion: 'reduce',
                }
              : null,
            definition,
            maxIntentionalClicks,
            { code: 'execution_interrupted', detail: 'Journey execution was aborted before viewport start.' },
            vpStartedAt,
            vpStartPerf,
            0,
            0,
            destinationPageId,
          ),
        );
        continue;
      }

      if (!browser) {
        viewportRuns.push(
          makeUnreachedStepResult(
            vpRunId,
            vp,
            null,
            definition,
            maxIntentionalClicks,
            { code: 'browser_launch_failed', detail: 'Playwright Chromium failed to launch.' },
            vpStartedAt,
            vpStartPerf,
            0,
            0,
            destinationPageId,
          ),
        );
        continue;
      }

      const renderEnvironment = {
        browser: 'chromium' as const,
        version: browser.version(),
        colorScheme: 'light' as const,
        reducedMotion: 'reduce' as const,
      };

      const vpResult = await executeSingleViewport({
        browser,
        server,
        vp,
        vpRunId,
        vpStartedAt,
        vpStartPerf,
        renderEnvironment,
        definition,
        expectedPageHashByFilename,
        pageIdByFilename,
        destinationPageId,
        maxIntentionalClicks,
        captureScreenshots,
        screenshotLimitBytes,
        stepTimeoutMs,
        viewportDeadlineMs,
        abortSignal: options.abortSignal,
        blobs,
      });

      totalBlockedRequests += vpResult.blockedRequests;
      totalBlockedMutations += vpResult.blockedMutationAttempts;
      viewportRuns.push(vpResult);
    }
  } finally {
    try {
      await browser?.close();
    } finally {
      if (server) await server.close();
    }
  }

  const completedAt = new Date().toISOString();
  const receipt = JourneyRunReceiptSchema.parse({
    contractVersion: JOURNEY_CONTRACT_VERSION,
    runnerVersion: JOURNEY_RUNNER_VERSION,
    projectId: options.scope.projectId,
    revisionId: options.scope.revisionId,
    runId,
    journeyId: definition.journeyId,
    manifestVersion: definition.manifestVersion,
    bundleSha256: trustedManifest.bundleSha256,
    renderMode: 'frozen_original_http',
    configuredClickBudget: maxIntentionalClicks,
    captureScreenshots,
    screenshotLimitBytes,
    isWcagResult: false,
    constraintsOptimization: false,
    isScriptedAutomationTiming: true,
    claimsGlobalOptimalPath: false,
    deferredMetrics: [...DEFERRED_JOURNEY_METRICS],
    viewports: [...requestedViewports],
    viewportRuns,
    timings: {
      fixtureVerificationMs,
      chromiumLaunchMs,
      chromiumLaunches,
      sessionMs: Number((performance.now() - startedWall).toFixed(2)),
      totalBlockedRequests,
      totalBlockedMutations,
    },
    createdAt,
    completedAt,
  });

  const receiptPath = store ? await store.publish(receipt, blobs) : null;
  return { receipt, blobs, receiptPath };
}

interface SingleViewportContext {
  browser: Browser;
  server: VerifiedFixtureServer;
  vp: JourneyViewport;
  vpRunId: string;
  vpStartedAt: string;
  vpStartPerf: number;
  renderEnvironment: NonNullable<ViewportJourneyRun['renderEnvironment']>;
  definition: ApprovedJourneyDefinition;
  expectedPageHashByFilename: Map<string, string>;
  pageIdByFilename: Map<string, string>;
  destinationPageId: string | null;
  maxIntentionalClicks: number;
  captureScreenshots: boolean;
  screenshotLimitBytes: number;
  stepTimeoutMs: number;
  viewportDeadlineMs: number;
  abortSignal?: AbortSignal;
  blobs: Map<string, Buffer>;
}

async function executeSingleViewport(ctx: SingleViewportContext): Promise<ViewportJourneyRun> {
  const {
    browser,
    server,
    vp,
    vpRunId,
    vpStartedAt,
    vpStartPerf,
    renderEnvironment,
    definition,
    expectedPageHashByFilename,
    pageIdByFilename,
    destinationPageId,
    maxIntentionalClicks,
    captureScreenshots,
    screenshotLimitBytes,
    stepTimeoutMs,
    viewportDeadlineMs,
    abortSignal,
    blobs,
  } = ctx;

  const context = await browser.newContext({
    viewport: { width: vp.width, height: vp.height },
    deviceScaleFactor: vp.deviceScaleFactor,
    colorScheme: 'light',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
    acceptDownloads: false,
  });

  let blockedRequests = 0;
  let blockedMutationAttempts = 0;
  let blockedMainFrameNavigationUrl: string | null = null;
  let resolveBlockedNavigation: (() => void) | null = null;
  let lastServedDocumentHash: string | null = null;
  let lastServedDocumentPathname: string | null = null;
  const responseHashes = new Map<string, string>();
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;

  try {
    const work = async (): Promise<ViewportJourneyRun> => {
      await context.route('**/*', (route) => {
        const request = route.request();
        let target: URL;
        try {
          target = new URL(request.url());
        } catch {
          blockedRequests++;
          return route.abort();
        }
        const isAllowed =
          request.method() === 'GET' &&
          target.origin === server.origin &&
          server.routes.has(target.pathname);
        if (isAllowed) {
          return route.continue();
        }
        blockedRequests++;
        if (request.method() !== 'GET') {
          blockedMutationAttempts++;
        }
        if (request.isNavigationRequest() && request.frame() === request.frame().page().mainFrame()) {
          blockedMainFrameNavigationUrl = request.url();
          resolveBlockedNavigation?.();
        }
        return route.abort();
      });

      await context.routeWebSocket('**', (socket) => {
        blockedRequests++;
        socket.close();
      });

      const page = await context.newPage();
      page.setDefaultTimeout(stepTimeoutMs);

      page.on('response', (response) => {
        const req = response.request();
        if (req.isNavigationRequest() && req.resourceType() === 'document') {
          void response
            .body()
            .then((body) => {
              const pathname = new URL(response.url()).pathname;
              const digest = sha256(body);
              responseHashes.set(pathname, digest);
              lastServedDocumentHash = digest;
              lastServedDocumentPathname = pathname;
            })
            .catch(() => undefined);
        }
      });

      const startPathname = fixtureRoute + definition.startFilename;
      const startUrl = server.origin + startPathname + definition.startQuery;
      const startResponse = await page.goto(startUrl, { waitUntil: 'load', timeout: 6000 });
      if (!startResponse?.ok()) {
        return makeUnreachedStepResult(
          vpRunId,
          vp,
          renderEnvironment,
          definition,
          maxIntentionalClicks,
          { code: 'served_bytes_mismatch', detail: `Start page returned status ${startResponse?.status() ?? 'none'}.` },
          vpStartedAt,
          vpStartPerf,
          blockedRequests,
          blockedMutationAttempts,
          destinationPageId,
        );
      }

      const startBody = await startResponse.body();
      const startContentSha256 = sha256(startBody);
      lastServedDocumentHash = startContentSha256;
      lastServedDocumentPathname = new URL(startResponse.url()).pathname;
      const expectedStartHash = expectedPageHashByFilename.get(definition.startFilename);
      if (!expectedStartHash || startContentSha256 !== expectedStartHash) {
        return makeUnreachedStepResult(
          vpRunId,
          vp,
          renderEnvironment,
          definition,
          maxIntentionalClicks,
          { code: 'served_bytes_mismatch', detail: `Served start page bytes did not match ${definition.startFilename} SHA-256.` },
          vpStartedAt,
          vpStartPerf,
          blockedRequests,
          blockedMutationAttempts,
          destinationPageId,
          [],
          [],
          false,
          null,
          page.url(),
          startContentSha256,
        );
      }

      await waitPageSettled(page, stepTimeoutMs);

      // Verify exact viewport inside browser
      const actualViewport = await page.evaluate(() => ({
        width: window.innerWidth,
        height: window.innerHeight,
        devicePixelRatio: window.devicePixelRatio,
      }));
      if (
        actualViewport.width !== vp.width ||
        actualViewport.height !== vp.height ||
        actualViewport.devicePixelRatio !== vp.deviceScaleFactor
      ) {
        return makeUnreachedStepResult(
          vpRunId,
          vp,
          renderEnvironment,
          definition,
          maxIntentionalClicks,
          {
            code: 'viewport_mismatch',
            detail: `Expected viewport ${vp.width}x${vp.height}@${vp.deviceScaleFactor}, observed ${actualViewport.width}x${actualViewport.height}@${actualViewport.devicePixelRatio}.`,
          },
          vpStartedAt,
          vpStartPerf,
          blockedRequests,
          blockedMutationAttempts,
          destinationPageId,
          [],
          [],
          false,
          null,
          page.url(),
          startContentSha256,
        );
      }

      // Verify documented initial empty cart state
      const initialState = await readBenchState(page);
      const initialNavCount = (await page.locator('#nav-cart-count').textContent().catch(() => null))?.trim() ?? null;
      const initialTitle = (await page.locator('#pdp-title').textContent().catch(() => null))?.trim() ?? null;
      const feedbackVisibleInitially = await page.locator('#pdp-cart-feedback').isVisible().catch(() => false);
      if (
        !initialState ||
        !isEqualCartState(initialState, definition.expectedInitialState) ||
        initialNavCount !== '0' ||
        initialTitle !== definition.expectedInitialProductTitle ||
        feedbackVisibleInitially
      ) {
        return makeUnreachedStepResult(
          vpRunId,
          vp,
          renderEnvironment,
          definition,
          maxIntentionalClicks,
          {
            code: 'initial_state_unverified',
            detail: 'Documented initial empty cart state or product detail view could not be verified.',
          },
          vpStartedAt,
          vpStartPerf,
          blockedRequests,
          blockedMutationAttempts,
          destinationPageId,
          [],
          [],
          false,
          initialState ? canonicalStateFingerprint(initialState) : null,
          page.url(),
          startContentSha256,
        );
      }

      const initialStateFingerprint = canonicalStateFingerprint(initialState);
      const artifacts: JourneyStepArtifact[] = [];
      const stepTraces: JourneyStepTraceRecord[] = [];
      const unsuccessfulAttempts: UnsuccessfulAttempt[] = [];
      const blockers: string[] = [];

      if (captureScreenshots) {
        const initShot = await captureStepPng(
          page,
          vp,
          vpRunId,
          0,
          'initial',
          pageIdByFilename.get(definition.startFilename) ?? null,
          initialStateFingerprint,
          screenshotLimitBytes,
          blobs,
        );
        if (initShot.artifact) {
          artifacts.push(initShot.artifact);
        } else if (initShot.failure) {
          return makeUnreachedStepResult(
            vpRunId,
            vp,
            renderEnvironment,
            definition,
            maxIntentionalClicks,
            initShot.failure,
            vpStartedAt,
            vpStartPerf,
            blockedRequests,
            blockedMutationAttempts,
            destinationPageId,
            stepTraces,
            artifacts,
            true,
            initialStateFingerprint,
            page.url(),
            startContentSha256,
          );
        }
      }

      let failedReason: JourneyReason | null = null;
      let notEvaluatedReasonObj: JourneyReason | null = null;

      for (const step of definition.steps) {
        if (abortSignal?.aborted) {
          notEvaluatedReasonObj = {
            code: 'execution_interrupted',
            detail: `Journey execution was aborted before step ${step.stepNumber} (${step.stepId}).`,
          };
          break;
        }

        const stepStartPerf = performance.now();
        const stepStartedAt = new Date().toISOString();
        const expectedPageId = pageIdByFilename.get(step.filename)!;
        const expectedDestinationPathname = fixtureRoute + step.expectedDestinationFilename;
        const actualBeforeUrl = page.url();
        const stateBefore = await readBenchState(page);
        const stateBeforeFingerprint = stateBefore ? canonicalStateFingerprint(stateBefore) : null;

        // Collect fresh pre-action decision-point evidence immediately BEFORE executing the step.
        const decisionPoint = await collectDecisionPointEvidence({
          page,
          stepNumber: step.stepNumber,
          stepId: step.stepId,
          pageId: expectedPageId,
          targetSelector: step.selector,
          scope: step.decisionScope,
          viewport: vp,
          stateFingerprint: stateBeforeFingerprint,
        });

        // Safety gate: never click forbidden reservation/payment submit selectors
        if (definition.forbiddenSubmitSelectors.includes(step.selector)) {
          const reason: JourneyReason = {
            code: 'non_payment_guard_violated',
            detail: `Refused to execute forbidden submit selector ${step.selector}.`,
          };
          const stepCompletedAt = new Date().toISOString();
          stepTraces.push({
            stepNumber: step.stepNumber,
            stepId: step.stepId,
            actionLabel: step.actionLabel,
            expectedPageId,
            expectedFilename: step.filename,
            actionType: step.actionType,
            selector: step.selector,
            expectedRole: step.expectedRole,
            observedRole: null,
            expectedAccessibleName: step.expectedAccessibleName,
            observedAccessibleName: null,
            actionAttempted: true,
            actionDispatched: false,
            actionCompleted: false,
            countsAsIntentionalClick: false,
            status: 'failed',
            reason,
            expectedDestinationPathname,
            actualBeforeUrl,
            actualAfterUrl: page.url(),
            actualAfterPathname: new URL(page.url()).pathname,
            servedContentSha256: lastServedDocumentHash,
            stateBeforeFingerprint,
            stateAfterFingerprint: stateBeforeFingerprint,
            statePreserved: true,
            startedAt: stepStartedAt,
            completedAt: stepCompletedAt,
            durationMs: Number((performance.now() - stepStartPerf).toFixed(2)),
            artifactId: null,
            decisionPoint,
          });
          unsuccessfulAttempts.push({
            stepNumber: step.stepNumber,
            stepId: step.stepId,
            actionType: step.actionType,
            selector: step.selector,
            expectedRole: step.expectedRole,
            code: reason.code,
            detail: reason.detail,
            attemptedAt: stepStartedAt,
          });
          failedReason = reason;
          blockers.push(`${reason.code}: ${reason.detail}`);
          break;
        }

        const recordFailedStep = async (
          reason: JourneyReason,
          opts: {
            actionDispatched: boolean;
            observedRole?: string | null;
            observedAccessibleName?: string | null;
            stateAfterFingerprint?: string | null;
            statePreserved?: boolean | null;
            servedHash?: string | null;
          },
        ) => {
          const actualAfterUrl = page.url();
          const actualAfterPathname = (() => {
            try {
              return new URL(actualAfterUrl).pathname;
            } catch {
              return null;
            }
          })();
          let artifactId: string | null = null;
          if (captureScreenshots) {
            const shot = await captureStepPng(
              page,
              vp,
              vpRunId,
              step.stepNumber,
              'after_step',
              expectedPageId,
              opts.stateAfterFingerprint ?? stateBeforeFingerprint,
              screenshotLimitBytes,
              blobs,
            );
            if (shot.artifact) {
              artifacts.push(shot.artifact);
              artifactId = shot.artifact.artifactId;
            }
          }
          const stepCompletedAt = new Date().toISOString();
          stepTraces.push({
            stepNumber: step.stepNumber,
            stepId: step.stepId,
            actionLabel: step.actionLabel,
            expectedPageId,
            expectedFilename: step.filename,
            actionType: step.actionType,
            selector: step.selector,
            expectedRole: step.expectedRole,
            observedRole: opts.observedRole ?? null,
            expectedAccessibleName: step.expectedAccessibleName,
            observedAccessibleName: opts.observedAccessibleName ?? null,
            actionAttempted: true,
            actionDispatched: opts.actionDispatched,
            actionCompleted: false,
            countsAsIntentionalClick: step.actionType === 'click' && opts.actionDispatched,
            status: 'failed',
            reason,
            expectedDestinationPathname,
            actualBeforeUrl,
            actualAfterUrl,
            actualAfterPathname,
            servedContentSha256: opts.servedHash ?? lastServedDocumentHash,
            stateBeforeFingerprint,
            stateAfterFingerprint: opts.stateAfterFingerprint ?? stateBeforeFingerprint,
            statePreserved: opts.statePreserved ?? null,
            startedAt: stepStartedAt,
            completedAt: stepCompletedAt,
            durationMs: Number((performance.now() - stepStartPerf).toFixed(2)),
            artifactId,
            decisionPoint,
          });
          unsuccessfulAttempts.push({
            stepNumber: step.stepNumber,
            stepId: step.stepId,
            actionType: step.actionType,
            selector: step.selector,
            expectedRole: step.expectedRole,
            code: reason.code,
            detail: reason.detail,
            attemptedAt: stepStartedAt,
          });
          failedReason = reason;
          blockers.push(`${reason.code}: ${reason.detail}`);
        };

        const locator = page.locator(step.selector);
        const matchCount = await locator.count();
        if (matchCount === 0) {
          await recordFailedStep(
            { code: 'action_missing', detail: `Required element ${step.selector} was not found.` },
            { actionDispatched: false },
          );
          break;
        }
        if (matchCount > 1) {
          await recordFailedStep(
            { code: 'action_missing', detail: `Selector ${step.selector} matched ${matchCount} elements (must be unique).` },
            { actionDispatched: false },
          );
          break;
        }

        const visible = await locator.isVisible();
        if (!visible) {
          await recordFailedStep(
            { code: 'action_not_visible', detail: `Target element ${step.selector} is not visible.` },
            { actionDispatched: false },
          );
          break;
        }

        const disabled = await isAriaOrNativeDisabled(page, step.selector);
        if (disabled) {
          const observedRole = await detectElementRole(page, step.selector);
          const observedAccessibleName = await detectAccessibleName(page, step.selector);
          await recordFailedStep(
            { code: 'action_disabled', detail: `Target element ${step.selector} is disabled.` },
            { actionDispatched: false, observedRole, observedAccessibleName },
          );
          break;
        }

        const observedRole = await detectElementRole(page, step.selector);
        const observedAccessibleName = await detectAccessibleName(page, step.selector);
        if (observedRole !== step.expectedRole) {
          await recordFailedStep(
            {
              code: 'action_role_mismatch',
              detail: `Expected role "${step.expectedRole}" for ${step.selector}, observed "${observedRole ?? 'none'}".`,
            },
            { actionDispatched: false, observedRole, observedAccessibleName },
          );
          break;
        }

        // Dispatch actual Playwright click (never bypass with page.goto!)
        blockedMainFrameNavigationUrl = null;
        const blockedNavPromise = new Promise<boolean>((resolve) => {
          resolveBlockedNavigation = () => resolve(false);
        });
        const previousPathname = new URL(page.url()).pathname;
        const navigationPromise = step.expectsNavigation
          ? Promise.race([
              page
                .waitForURL((url) => url.pathname !== previousPathname, {
                  waitUntil: 'load',
                  timeout: stepTimeoutMs,
                })
                .then(() => true)
                .catch(() => false),
              blockedNavPromise,
            ])
          : null;

        try {
          await locator.click({ timeout: stepTimeoutMs });
        } catch {
          resolveBlockedNavigation = null;
          await recordFailedStep(
            { code: 'action_click_failed', detail: `Playwright click failed on ${step.selector}.` },
            { actionDispatched: false, observedRole, observedAccessibleName },
          );
          break;
        }

        if (navigationPromise) {
          const navigated = await navigationPromise;
          resolveBlockedNavigation = null;
          if (blockedMainFrameNavigationUrl) {
            await recordFailedStep(
              {
                code: 'unexpected_destination',
                detail: `Navigation to unauthorized/external destination was blocked: ${blockedMainFrameNavigationUrl}.`,
              },
              { actionDispatched: true, observedRole, observedAccessibleName },
            );
            break;
          }
          const actualPathnameAfterClick = new URL(page.url()).pathname;
          if (!navigated || actualPathnameAfterClick !== expectedDestinationPathname) {
            await recordFailedStep(
              {
                code: 'unexpected_destination',
                detail: `Expected navigation to ${expectedDestinationPathname}, observed ${actualPathnameAfterClick}.`,
              },
              { actionDispatched: true, observedRole, observedAccessibleName },
            );
            break;
          }
          await waitPageSettled(page, stepTimeoutMs);
        } else {
          resolveBlockedNavigation = null;
          const actualPathnameAfterClick = new URL(page.url()).pathname;
          if (actualPathnameAfterClick !== expectedDestinationPathname) {
            await recordFailedStep(
              {
                code: 'unexpected_destination',
                detail: `Expected to remain on ${expectedDestinationPathname}, observed ${actualPathnameAfterClick}.`,
              },
              { actionDispatched: true, observedRole, observedAccessibleName },
            );
            break;
          }
        }

        const currentPathname = new URL(page.url()).pathname;
        const servedHash =
          responseHashes.get(currentPathname) ??
          (lastServedDocumentPathname === currentPathname ? lastServedDocumentHash : null);
        if (step.expectsNavigation) {
          const expectedDestHash = expectedPageHashByFilename.get(step.expectedDestinationFilename);
          if (!servedHash || !expectedDestHash || servedHash !== expectedDestHash) {
            notEvaluatedReasonObj = {
              code: 'served_bytes_mismatch',
              detail: `Served bytes for ${step.expectedDestinationFilename} did not match verified manifest SHA-256.`,
            };
            break;
          }
        }

        const stateAfter = await readBenchState(page);
        const stateAfterFingerprint = stateAfter ? canonicalStateFingerprint(stateAfter) : null;

        const verification = await verifyStepPostCondition(page, step, stateAfter, definition);
        if (!verification.ok) {
          await recordFailedStep(verification.reason, {
            actionDispatched: true,
            observedRole,
            observedAccessibleName,
            stateAfterFingerprint,
            statePreserved: verification.statePreserved,
            servedHash,
          });
          break;
        }

        let artifactId: string | null = null;
        if (captureScreenshots) {
          const afterPageId = pageIdByFilename.get(step.expectedDestinationFilename) ?? expectedPageId;
          const shot = await captureStepPng(
            page,
            vp,
            vpRunId,
            step.stepNumber,
            'after_step',
            afterPageId,
            stateAfterFingerprint,
            screenshotLimitBytes,
            blobs,
          );
          if (shot.artifact) {
            artifacts.push(shot.artifact);
            artifactId = shot.artifact.artifactId;
          } else if (shot.failure) {
            notEvaluatedReasonObj = shot.failure;
            break;
          }
        }

        const stepCompletedAt = new Date().toISOString();
        stepTraces.push({
          stepNumber: step.stepNumber,
          stepId: step.stepId,
          actionLabel: step.actionLabel,
          expectedPageId,
          expectedFilename: step.filename,
          actionType: step.actionType,
          selector: step.selector,
          expectedRole: step.expectedRole,
          observedRole,
          expectedAccessibleName: step.expectedAccessibleName,
          observedAccessibleName,
          actionAttempted: true,
          actionDispatched: true,
          actionCompleted: true,
          countsAsIntentionalClick: step.actionType === 'click',
          status: 'passed',
          reason: null,
          expectedDestinationPathname,
          actualBeforeUrl,
          actualAfterUrl: page.url(),
          actualAfterPathname: currentPathname,
          servedContentSha256: servedHash,
          stateBeforeFingerprint,
          stateAfterFingerprint,
          statePreserved: verification.statePreserved,
          startedAt: stepStartedAt,
          completedAt: stepCompletedAt,
          durationMs: Number((performance.now() - stepStartPerf).toFixed(2)),
          artifactId,
          decisionPoint,
        });
      }

      if (notEvaluatedReasonObj) {
        return makeUnreachedStepResult(
          vpRunId,
          vp,
          renderEnvironment,
          definition,
          maxIntentionalClicks,
          notEvaluatedReasonObj,
          vpStartedAt,
          vpStartPerf,
          blockedRequests,
          blockedMutationAttempts,
          destinationPageId,
          stepTraces,
          artifacts,
          true,
          initialStateFingerprint,
          startUrl,
          startContentSha256,
        );
      }

      // Check goal condition only if all approved steps completed without error
      let goalVerification: GoalVerification;
      if (failedReason) {
        goalVerification = emptyGoalVerification(
          definition.goalCriteria.destinationFilename,
          destinationPageId,
          definition.goalCriteria.requiredVisibleSelectors,
          definition.goalCriteria.expectedProductSku,
          definition.goalCriteria.expectedProductName,
          blockedMutationAttempts === 0,
          failedReason,
          new URL(page.url()).pathname,
        );
      } else {
        goalVerification = await verifyGoalCondition(
          page,
          definition,
          destinationPageId,
          blockedMutationAttempts,
        );
        if (!goalVerification.passed && goalVerification.reason) {
          failedReason = goalVerification.reason;
          blockers.push(`${goalVerification.reason.code}: ${goalVerification.reason.detail}`);
        }
      }

      const intentionalClickCount = stepTraces.filter(
        (s) => s.actionType === 'click' && s.actionDispatched,
      ).length;
      const taskCompleted = goalVerification.passed && !failedReason;
      const clickBudget = buildClickBudget(
        maxIntentionalClicks,
        intentionalClickCount,
        taskCompleted ? true : false,
      );

      let overallStatus: 'passed' | 'failed';
      if (taskCompleted && clickBudget.withinBudget === true && unsuccessfulAttempts.length === 0) {
        overallStatus = 'passed';
      } else {
        overallStatus = 'failed';
        if (taskCompleted && clickBudget.withinBudget === false) {
          blockers.push(
            `click_budget_exceeded: Measured ${intentionalClickCount} intentional clicks exceeding configured target ${maxIntentionalClicks}.`,
          );
        }
      }

      const totalDurationMs = Number((performance.now() - vpStartPerf).toFixed(2));
      const decisionComplexity = evaluateViewportDecisionComplexity(
        stepTraces,
        definition.steps.length,
      );
      const interactionMetrics = evaluateViewportJourneyMetrics({
        overallStatus,
        notEvaluatedReason: null,
        taskCompleted,
        intentionalClickCount,
        clickBudget,
        goalVerification,
        stepTraces,
        unsuccessfulAttempts,
        totalDurationMs,
        blockedRequests,
        blockedMutationAttempts,
        decisionComplexity,
      });

      return {
        viewportRunId: vpRunId,
        viewport: vp,
        renderEnvironment,
        initialStateId: definition.initialStateId,
        initialStateVerified: true,
        initialStateFingerprint,
        startUrl,
        startContentSha256,
        overallStatus,
        notEvaluatedReason: null,
        taskCompleted,
        intentionalClickCount,
        attemptedActions: actionCountsFromTraces(stepTraces, (t) => t.actionAttempted),
        completedActions: actionCountsFromTraces(stepTraces, (t) => t.actionCompleted),
        unsuccessfulAttempts,
        clickBudget,
        goalVerification,
        totalDurationMs,
        isScriptedAutomationTiming: true,
        claimsGlobalOptimalPath: false,
        blockedRequests,
        blockedMutationAttempts,
        stepTraces,
        artifacts,
        interactionMetrics,
        decisionComplexity,
        blockers,
        startedAt: vpStartedAt,
        completedAt: new Date().toISOString(),
      };
    };

    const deadline = new Promise<ViewportJourneyRun>((resolve) => {
      deadlineTimer = setTimeout(() => {
        resolve(
          makeUnreachedStepResult(
            vpRunId,
            vp,
            renderEnvironment,
            definition,
            maxIntentionalClicks,
            { code: 'execution_timeout', detail: `Viewport journey exceeded ${viewportDeadlineMs} ms deadline.` },
            vpStartedAt,
            vpStartPerf,
            blockedRequests,
            blockedMutationAttempts,
            destinationPageId,
          ),
        );
      }, viewportDeadlineMs);
    });

    return await Promise.race([deadline, work()]);
  } finally {
    clearTimeout(deadlineTimer);
    await context.close();
  }
}

async function verifyStepPostCondition(
  page: Page,
  step: ApprovedJourneyStepDefinition,
  stateAfter: BenchCartState | null,
  definition: ApprovedJourneyDefinition,
): Promise<{ ok: true; statePreserved: boolean } | { ok: false; statePreserved: boolean | null; reason: JourneyReason }> {
  const sku = definition.goalCriteria.expectedProductSku;
  const productName = definition.goalCriteria.expectedProductName;
  const navCount = (await page.locator('#nav-cart-count').textContent().catch(() => null))?.trim() ?? null;

  if (step.postCheck === 'pdp_added_to_cart') {
    if (!stateAfter || !hasExpectedMugInCart(stateAfter, sku)) {
      return {
        ok: false,
        statePreserved: false,
        reason: {
          code: 'state_transition_failed',
          detail: 'Add to Cart did not record 1 × lc-mug-01 (Ochre Ash) in local cart state.',
        },
      };
    }
    const feedbackVisible = await page.locator('#pdp-cart-feedback').isVisible().catch(() => false);
    const proceedVisible = await page.locator('#pdp-proceed-cart').isVisible().catch(() => false);
    if (navCount !== '1' || !feedbackVisible || !proceedVisible) {
      return {
        ok: false,
        statePreserved: true,
        reason: {
          code: 'state_transition_failed',
          detail: 'Expected #nav-cart-count="1", #pdp-cart-feedback visible, and #pdp-proceed-cart visible after Add to Cart.',
        },
      };
    }
    return { ok: true, statePreserved: true };
  }

  if (step.postCheck === 'cart_loaded_with_item') {
    if (!stateAfter || !hasExpectedMugInCart(stateAfter, sku)) {
      return {
        ok: false,
        statePreserved: false,
        reason: {
          code: 'state_not_preserved',
          detail: 'Cart state was not preserved after navigating to cart.html.',
        },
      };
    }
    const rowCount = await page.locator(`.lc-cart-row[data-sku="${sku}"]`).count();
    const containerText = (await page.locator('#cart-items-container').textContent().catch(() => '')) ?? '';
    const proceedVisible = await page.locator('#cart-proceed-checkout').isVisible().catch(() => false);
    if (navCount !== '1' || rowCount !== 1 || !containerText.includes(productName) || !proceedVisible) {
      return {
        ok: false,
        statePreserved: true,
        reason: {
          code: 'state_transition_failed',
          detail: `Expected ${productName} row and #cart-proceed-checkout visible on cart.html.`,
        },
      };
    }
    return { ok: true, statePreserved: true };
  }

  // checkout_arrived_with_item
  if (!stateAfter || !hasExpectedMugInCart(stateAfter, sku)) {
    return {
      ok: false,
      statePreserved: false,
      reason: {
        code: 'state_not_preserved',
        detail: 'Cart state was not preserved after navigating to checkout.html.',
      },
    };
  }
  if (navCount !== '1') {
    return {
      ok: false,
      statePreserved: true,
      reason: {
        code: 'state_transition_failed',
        detail: `Expected #nav-cart-count="1" on checkout.html, observed "${navCount ?? 'null'}".`,
      },
    };
  }
  return { ok: true, statePreserved: true };
}

async function verifyGoalCondition(
  page: Page,
  definition: ApprovedJourneyDefinition,
  destinationPageId: string | null,
  blockedMutationAttempts: number,
): Promise<GoalVerification> {
  const { goalCriteria } = definition;
  const expectedPathname = fixtureRoute + goalCriteria.destinationFilename;
  const actualPathname = new URL(page.url()).pathname;

  const missingSelectors: string[] = [];
  for (const sel of goalCriteria.requiredVisibleSelectors) {
    const visible = await page.locator(sel).isVisible().catch(() => false);
    if (!visible) missingSelectors.push(sel);
  }

  const summaryText =
    (await page.locator(goalCriteria.summaryContainerSelector).textContent().catch(() => '')) ?? '';
  const productPresent = summaryText.includes(goalCriteria.expectedProductName);

  const state = await readBenchState(page);
  const statePreserved = Boolean(state && hasExpectedMugInCart(state, goalCriteria.expectedProductSku));
  const confirmationVisible = await page
    .locator(goalCriteria.forbiddenConfirmationSelector)
    .isVisible()
    .catch(() => false);

  const nonPaymentGuardVerified =
    blockedMutationAttempts === 0 && !confirmationVisible && (state?.lastOrderId ?? null) === null;

  if (!nonPaymentGuardVerified) {
    return {
      evaluated: true,
      passed: false,
      destinationPageId,
      destinationFilename: goalCriteria.destinationFilename,
      actualPathname,
      requiredSelectorsChecked: goalCriteria.requiredVisibleSelectors,
      missingSelectors,
      expectedProductSku: goalCriteria.expectedProductSku,
      expectedProductName: goalCriteria.expectedProductName,
      productPresent,
      statePreserved,
      nonPaymentGuardVerified: false,
      reason: {
        code: 'non_payment_guard_violated',
        detail: 'Reservation confirmation, non-null order ID, or unauthorized mutation request detected.',
      },
    };
  }

  if (actualPathname !== expectedPathname) {
    return {
      evaluated: true,
      passed: false,
      destinationPageId,
      destinationFilename: goalCriteria.destinationFilename,
      actualPathname,
      requiredSelectorsChecked: goalCriteria.requiredVisibleSelectors,
      missingSelectors,
      expectedProductSku: goalCriteria.expectedProductSku,
      expectedProductName: goalCriteria.expectedProductName,
      productPresent,
      statePreserved,
      nonPaymentGuardVerified: true,
      reason: {
        code: 'unexpected_destination',
        detail: `Expected goal pathname ${expectedPathname}, observed ${actualPathname}.`,
      },
    };
  }

  if (missingSelectors.length > 0 || !productPresent) {
    const details: string[] = [];
    if (missingSelectors.length > 0) {
      details.push(`missing visible selectors: ${missingSelectors.join(', ')}`);
    }
    if (!productPresent) {
      details.push(`missing product "${goalCriteria.expectedProductName}" in ${goalCriteria.summaryContainerSelector}`);
    }
    return {
      evaluated: true,
      passed: false,
      destinationPageId,
      destinationFilename: goalCriteria.destinationFilename,
      actualPathname,
      requiredSelectorsChecked: goalCriteria.requiredVisibleSelectors,
      missingSelectors,
      expectedProductSku: goalCriteria.expectedProductSku,
      expectedProductName: goalCriteria.expectedProductName,
      productPresent,
      statePreserved,
      nonPaymentGuardVerified: true,
      reason: {
        code: 'goal_condition_failed',
        detail: `Checkout goal condition failed (${details.join('; ')}).`,
      },
    };
  }

  if (!statePreserved) {
    return {
      evaluated: true,
      passed: false,
      destinationPageId,
      destinationFilename: goalCriteria.destinationFilename,
      actualPathname,
      requiredSelectorsChecked: goalCriteria.requiredVisibleSelectors,
      missingSelectors,
      expectedProductSku: goalCriteria.expectedProductSku,
      expectedProductName: goalCriteria.expectedProductName,
      productPresent,
      statePreserved: false,
      nonPaymentGuardVerified: true,
      reason: {
        code: 'state_not_preserved',
        detail: 'Expected cart item lc-mug-01 was not preserved at Checkout arrival.',
      },
    };
  }

  return {
    evaluated: true,
    passed: true,
    destinationPageId,
    destinationFilename: goalCriteria.destinationFilename,
    actualPathname,
    requiredSelectorsChecked: goalCriteria.requiredVisibleSelectors,
    missingSelectors: [],
    expectedProductSku: goalCriteria.expectedProductSku,
    expectedProductName: goalCriteria.expectedProductName,
    productPresent: true,
    statePreserved: true,
    nonPaymentGuardVerified: true,
    reason: null,
  };
}

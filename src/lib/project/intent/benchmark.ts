import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import path from 'node:path';
import { chromium, type Browser, type Page } from 'playwright';
import { buildImportedProject } from '../backend/import';
import { ProjectStore } from '../backend/store';
import { capturePrimaryCta, unavailable, type CaptureMeasurement, type CtaRule } from './capture';
import {
  contractVersion, defaultScreenshotLimit, extractorVersion, ScopeSchema, SetIdSchema,
  StateDefinitionSchema, stateDefinition, stateId, viewports, type CaptureSet, type Observation, type Slot,
} from './contract';
import { fixtureRoute, loadFrozenFixtures, manifest, sha256, type FrozenPage } from './fixtures';
import { IntentCaptureStore, observationIdentity, pngDimensions, validateRevisionSlot } from './store';

// Benchmark context is separate from the general extractor. It describes the
// approved actions by semantics and destination, without using element selectors.
const cartCheckoutRules: Record<string, CtaRule> = {
  'cart.html': {
    cohort: 'checkout_progression', role: 'link', names: ['Proceed to Checkout'],
    action: { kind: 'navigate', destination: fixtureRoute + 'checkout.html' },
  },
  'checkout.html': {
    cohort: 'checkout_progression', role: 'button', names: ['Confirm Test Reservation (No Payment)'],
    action: { kind: 'submit', formId: 'checkout-form' },
  },
};

// These slots have their own workflows. They do not join the approved
// Cart–Checkout cohort. Multiple qualifying controls stay ambiguous.
const additionalPageRules: Record<string, CtaRule> = {
  'index.html': {
    cohort: 'catalog_entry', role: 'link', names: ['Browse Collection'],
    action: { kind: 'navigate', destination: fixtureRoute + 'products.html' },
  },
  'products.html': {
    cohort: 'product_selection', role: 'link', names: ['View Item'],
    action: { kind: 'navigate', destination: fixtureRoute + 'product-detail.html' },
  },
  'product-detail.html': {
    cohort: 'product_actions', role: 'button',
    names: ['Add to Cart', 'Reserve Studio Box', 'Express Gift Wrap'], action: { kind: 'button_action' },
  },
};

const fingerprint = sha256(JSON.stringify(stateDefinition));
const query = '?reset=1&seed=default';
const slotDeadlineMs = 15_000;

async function startFixtureServer(pages: FrozenPage[]) {
  const routes = new Map(pages.map(p => [fixtureRoute + p.filename, p.bytes]));
  const server = createServer((req, res) => {
    const pathname = req.url?.split('?')[0] ?? '';
    const bytes = routes.get(pathname);
    if (req.method !== 'GET') { res.writeHead(405).end(); return; }
    if (!bytes || req.headers.host !== host) { res.writeHead(404).end(); return; }
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8', 'Content-Length': bytes.length,
      'Cache-Control': 'no-store',
    }).end(bytes);
  });
  let host = '';
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Missing benchmark loopback address.');
  host = '127.0.0.1:' + address.port;
  return {
    origin: 'http://' + host, routes,
    close: () => new Promise<void>((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve());
      server.closeAllConnections();
    }),
  };
}

async function readSeededState(page: Page) {
  const actual = await page.evaluate(() => {
    const api = (window as unknown as { __PROOFUI_BENCH__?: { getState?: () => unknown } }).__PROOFUI_BENCH__;
    return api?.getState?.() ?? null;
  });
  if (!actual || typeof actual !== 'object' || !('version' in actual)) return null;
  const result = StateDefinitionSchema.safeParse({
    ...actual, fixtureVersion: actual.version, seed: 'default', interaction: 'resting',
  });
  return result.success ? sha256(JSON.stringify(result.data)) : null;
}

async function measureSlot(browser: Browser, server: Awaited<ReturnType<typeof startFixtureServer>>, slot: Slot,
  limit: number, onBlocked: () => void,
): Promise<{ measurement: CaptureMeasurement; url: string | null; stateFingerprint: string | null }> {
  const context = await browser.newContext({
    viewport: { width: slot.viewport.width, height: slot.viewport.height },
    deviceScaleFactor: slot.viewport.deviceScaleFactor, colorScheme: 'light', reducedMotion: 'reduce',
    serviceWorkers: 'block', acceptDownloads: false,
  });
  let url: string | null = null;
  let stateFingerprint: string | null = null;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const run = async () => {
      await context.route('**/*', route => {
        const request = route.request();
        const target = new URL(request.url());
        if (request.method() === 'GET' && target.origin === server.origin && server.routes.has(target.pathname)) {
          return route.continue();
        }
        onBlocked();
        return route.abort();
      });
      await context.routeWebSocket('**', socket => { onBlocked(); socket.close(); });
      const page = await context.newPage();
      page.setDefaultTimeout(2500);
      const targetUrl = server.origin + fixtureRoute + slot.filename + query;
      const response = await page.goto(targetUrl, { waitUntil: 'load', timeout: 6000 });
      if (!response?.ok() || page.url() !== targetUrl || sha256(await response.body()) !== slot.sourceContentSha256) {
        return unavailable('capture_identity_mismatch', 'The route or served bytes did not match the locked fixture slot.');
      }
      url = page.url();
      await page.waitForFunction(() => document.readyState === 'complete' && document.fonts.status === 'loaded', undefined, { timeout: 2500 });
      stateFingerprint = await readSeededState(page);
      if (stateFingerprint !== fingerprint) return unavailable('state_unverified', 'Fixture state did not match the declared default cart.');
      const rule = cartCheckoutRules[slot.filename] ?? additionalPageRules[slot.filename];
      if (!rule) return unavailable('element_unavailable', 'This page has no verified primary CTA mapping for the declared state.');
      const measurement = await capturePrimaryCta(page, rule, slot.viewport, fingerprint, () => readSeededState(page), limit);
      if (measurement.reason?.code === 'state_unverified') stateFingerprint = null;
      if (measurement.png) {
        try {
          const { width, height } = pngDimensions(measurement.png);
          if (width !== slot.viewport.width || height !== slot.viewport.height) throw new Error('Wrong screenshot viewport');
        } catch {
          return unavailable('capture_identity_mismatch', 'The PNG is invalid or disagrees with the requested viewport.');
        }
      }
      return measurement;
    };
    const deadline = new Promise<CaptureMeasurement>(resolve => {
      timer = setTimeout(() => resolve(unavailable('capture_failed', 'The slot exceeded its capture deadline.')), slotDeadlineMs);
    });
    const measurement = await Promise.race([deadline, run()]);
    return { measurement, url, stateFingerprint };
  } catch {
    return { measurement: unavailable('capture_failed', 'Chromium could not complete this capture slot.'), url, stateFingerprint };
  } finally {
    clearTimeout(timer);
    await context.close();
  }
}

type Scope = { projectId: string; revisionId: string };
type Request =
  | { mode: 'pair'; scope?: Scope; captureSetId?: string }
  | { mode: 'all'; scope: Scope; verifiedPairCaptureSetId: string; captureSetId?: string };

export function screenshotLimit(value = process.env.PROOFUI_INTENT_MAX_SCREENSHOT_BYTES) {
  const limit = value === undefined ? defaultScreenshotLimit : Number(value);
  if (!Number.isSafeInteger(limit) || limit <= 0 || (value !== undefined && !/^\d+$/.test(value))) {
    throw new Error('PROOFUI_INTENT_MAX_SCREENSHOT_BYTES must be a positive integer.');
  }
  return limit;
}

export async function runFrozenCapture(request: Request, projects: ProjectStore, store: IntentCaptureStore) {
  const startedAt = performance.now();
  const limit = screenshotLimit();
  const pages = await loadFrozenFixtures();
  const fixtureVerificationMs = performance.now() - startedAt;
  let scope = request.scope && ScopeSchema.parse(request.scope);
  if (!scope) {
    const snapshot = buildImportedProject({
      projectName: 'Frozen ecommerce-bench v1.0.0',
      pages: pages.map(p => ({ filename: p.filename, routePath: '/' + p.filename, html: p.bytes.toString('utf8') })),
    });
    scope = { projectId: snapshot.project.projectId, revisionId: snapshot.project.revision.revisionId };
    await projects.create(snapshot);
  }

  const snapshot = await projects.read(scope.projectId);
  const allSlots = pages.flatMap(p => {
    const entry = snapshot.project.revision.contentManifest.find(e => e.filename === p.filename);
    if (!entry) throw new Error(`Capture revision is missing ${p.filename}.`);
    return viewports.map(viewport => {
      const slot = { pageId: entry.pageId, route: entry.routePath, filename: p.filename, sourceContentSha256: p.sha256, viewport };
      validateRevisionSlot(snapshot, scope, slot);
      return slot;
    });
  });
  const pairSlots = allSlots.filter(slot => Boolean(cartCheckoutRules[slot.filename]));
  if (request.mode === 'all') {
    const pair = await store.read(scope, request.verifiedPairCaptureSetId);
    if (pair.slots.length !== pairSlots.length || pair.observations.some(o => o.evaluationStatus !== 'verified') ||
        pairSlots.some(slot => !pair.slots.some(p => p.pageId === slot.pageId && p.viewport.width === slot.viewport.width))) {
      throw new Error('The five-page run requires a verified four-slot Cart and Checkout capture set for this revision.');
    }
  }
  const slots = request.mode === 'pair' ? pairSlots : allSlots;
  const captureSetId = request.captureSetId ? SetIdSchema.parse(request.captureSetId) : 'set_' + randomUUID();
  const observations: Observation[] = [];
  const blobs = new Map<string, Buffer>();
  const server = await startFixtureServer(pages);
  let browser: Browser | undefined;
  const launchStartedAt = performance.now();
  let chromiumLaunchMs = 0;
  let attemptedSlots = 0;
  let blockedRequests = 0;
  try {
    try { browser = await chromium.launch({ headless: true, timeout: 10000 }); } catch { /* Slot results record the launch failure. */ }
    chromiumLaunchMs = performance.now() - launchStartedAt;
    for (const slot of slots) {
      const captureId = 'cap_' + randomUUID();
      const captureStartedAt = performance.now();
      if (browser) attemptedSlots++;
      const { measurement, url, stateFingerprint } = browser
        ? await measureSlot(browser, server, slot, limit, () => blockedRequests++).catch(() => ({
          measurement: unavailable('capture_failed', 'Chromium context could not be opened or closed.'),
          url: null, stateFingerprint: null,
        }))
        : { measurement: unavailable('capture_failed', 'Chromium did not launch.'), url: null, stateFingerprint: null };
      const { png, ...evidence } = measurement;
      const element = evidence.element && { ...evidence.element, key: slot.pageId + ':' + evidence.element.key };
      const artifactId = png ? 'art_' + randomUUID() : null;
      if (artifactId && png) blobs.set(artifactId, png);
      observations.push({
        ...scope, contractVersion, captureSetId, captureId, observationId: observationIdentity(captureId, element?.key),
        pageId: slot.pageId, route: slot.route, url, stateId, stateDefinition, stateFingerprint,
        renderMode: 'frozen_original_http', sourceContentSha256: slot.sourceContentSha256, bundleSha256: manifest.bundleSha256,
        viewport: slot.viewport, renderEnvironment: browser ? {
          browser: 'chromium', version: browser.version(), colorScheme: 'light', reducedMotion: 'reduce',
        } : null,
        capturedAt: new Date().toISOString(), provenance: {
          sourceKind: 'observed', method: 'deterministic_dom', producerVersion: extractorVersion,
        },
        ...evidence, element, ctaRole: element ? 'primary_cta' : null,
        artifact: artifactId && png ? {
          id: artifactId, captureId, mimeType: 'image/png', byteLength: png.length, sha256: sha256(png), ...pngDimensions(png),
        } : null,
        durationMs: performance.now() - captureStartedAt,
      });
    }
  } finally {
    try { await browser?.close(); } finally { await server.close(); }
  }
  const set: CaptureSet = {
    ...scope, contractVersion, captureSetId, bundleSha256: manifest.bundleSha256, stateId, renderMode: 'frozen_original_http',
    screenshotLimitBytes: limit, slots, observations, timings: {
      fixtureVerificationMs, chromiumLaunchMs, chromiumLaunches: browser ? 1 : 0, attemptedSlots,
      blockedRequests, sessionMs: performance.now() - startedAt,
    },
  };
  const receipt = await store.publish(set, blobs);
  const reloaded = await store.read(scope, captureSetId);
  return {
    receipt, set: reloaded, totalMs: performance.now() - startedAt,
    artifacts: reloaded.observations.flatMap(o => o.artifact ? [{
      captureId: o.captureId, filename: slotFilename(set, o.pageId), viewport: o.viewport,
      path: path.join(path.dirname(receipt), o.captureId, o.artifact.id + '.png'), sha256: o.artifact.sha256,
    }] : []),
  };
}

function slotFilename(set: CaptureSet, pageId: string) {
  return set.slots.find(s => s.pageId === pageId)?.filename;
}

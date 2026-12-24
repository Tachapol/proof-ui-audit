import { deflateSync } from 'node:zlib';
import { expect, test, type Locator, type Page } from '@playwright/test';

const PROJECT_ID = 'prj_11111111-1111-4111-8111-111111111111';
const REV_1 = 'rev_11111111-1111-4111-8111-111111111111';
const REV_2 = 'rev_22222222-2222-4222-8222-222222222222';
const REV_EMPTY = 'rev_empty0000';
const SET_A = 'set_aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SET_B = 'set_bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const SET_C = 'set_cccccccc-cccc-4ccc-8ccc-cccccccccccc';
const SET_MISSING = 'set_99999999-9999-4999-8999-999999999999';
const ART_CART_D = 'art_11111111-1111-4111-8111-111111111111';
const ART_CHECK_D = 'art_22222222-2222-4222-8222-222222222222';
const ART_CART_M = 'art_33333333-3333-4333-8333-333333333333';
const ART_CHECK_M = 'art_44444444-4444-4444-8444-444444444444';
const ART_B_CART_D = 'art_77777777-7777-4777-8777-777777777777';
const ART_C_CART_D = 'art_88888888-8888-4888-8888-888888888888';
const CAP_CART_D = 'cap_11111111-1111-4111-8111-111111111111';
const CAP_CHECK_D = 'cap_22222222-2222-4222-8222-222222222222';
const CAP_CART_M = 'cap_33333333-3333-4333-8333-333333333333';
const CAP_CHECK_M = 'cap_44444444-4444-4444-8444-444444444444';
const CAP_PD_D = 'cap_55555555-5555-4555-8555-555555555555';
const CAP_UNAVAIL_D = 'cap_66666666-6666-4666-8666-666666666666';
const CAP_B_CART_D = 'cap_77777777-7777-4777-8777-777777777777';
const CAP_C_CART_D = 'cap_88888888-8888-4888-8888-888888888888';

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
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // RGB
  const rowSize = 1 + width * 3;
  const raw = Buffer.alloc(rowSize * height);
  for (let y = 0; y < height; y++) {
    const rowStart = y * rowSize;
    raw[rowStart] = 0;
    for (let x = 0; x < width; x++) {
      const px = rowStart + 1 + x * 3;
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

const PNG_LANDSCAPE = makeSolidPng(1280, 800, 248, 245, 241);
const PNG_PORTRAIT = makeSolidPng(320, 640, 248, 245, 241);
const PNG_SET_B = makeSolidPng(1280, 800, 16, 120, 80);
const PNG_SET_C = makeSolidPng(1280, 800, 75, 59, 153);
const TINY_PNG = PNG_LANDSCAPE;

async function expectOverlayAligned(img: Locator, overlay: Locator, tolerancePx = 2) {
  await expect(img).toBeVisible();
  await expect(overlay).toBeVisible();
  const imgBox = await img.boundingBox();
  const overlayBox = await overlay.boundingBox();
  expect(imgBox).not.toBeNull();
  expect(overlayBox).not.toBeNull();
  const meta = await overlay.evaluate((el) => ({
    bx: Number(el.getAttribute('data-bounds-x')),
    by: Number(el.getAttribute('data-bounds-y')),
    bw: Number(el.getAttribute('data-bounds-width')),
    bh: Number(el.getAttribute('data-bounds-height')),
    aw: Number(el.getAttribute('data-artifact-width')),
    ah: Number(el.getAttribute('data-artifact-height')),
  }));
  const expectedLeft = imgBox!.x + (meta.bx / meta.aw) * imgBox!.width;
  const expectedTop = imgBox!.y + (meta.by / meta.ah) * imgBox!.height;
  const expectedWidth = (meta.bw / meta.aw) * imgBox!.width;
  const expectedHeight = (meta.bh / meta.ah) * imgBox!.height;
  expect(Math.abs(overlayBox!.x - expectedLeft)).toBeLessThanOrEqual(tolerancePx);
  expect(Math.abs(overlayBox!.y - expectedTop)).toBeLessThanOrEqual(tolerancePx);
  expect(Math.abs(overlayBox!.width - expectedWidth)).toBeLessThanOrEqual(tolerancePx);
  expect(Math.abs(overlayBox!.height - expectedHeight)).toBeLessThanOrEqual(tolerancePx);
}

const STATE_DEF = {
  seed: 'default',
  fixtureVersion: '1.0.0',
  items: [{ sku: 'lc-mug-01', glaze: 'Ochre Ash', quantity: 1 }],
  promoCode: '',
  shippingMethod: 'standard',
  lastOrderId: null,
  interaction: 'resting',
};

function artHref(setId: string, capId: string, artId: string, revisionId = REV_1) {
  return `/api/projects/${PROJECT_ID}/intent/artifacts/${artId}?revisionId=${revisionId}&captureSetId=${setId}&captureId=${capId}`;
}

function makeObs(opts: {
  revisionId?: string;
  setId: string;
  capId: string;
  artId?: string;
  obsSuffix: string;
  route: string;
  width: number;
  height: number;
  status: 'verified' | 'needs_review' | 'not_evaluated';
  computed?: string;
  normalized?: string | null;
  role?: 'link' | 'button';
  nativeAction?: 'navigate' | 'submit' | 'button_action';
  workflowAction?: string;
  selector?: string;
  name?: string;
  reason?: { code: string; detail: string } | null;
}) {
  const verified = opts.status === 'verified';
  const revisionId = opts.revisionId ?? REV_1;
  return {
    projectId: PROJECT_ID,
    revisionId,
    contractVersion: 'proofui.cta-intent/1.0.0',
    captureSetId: opts.setId,
    captureId: opts.capId,
    observationId: `obs_${opts.obsSuffix.repeat(64)}`,
    pageId: `page_${opts.obsSuffix}11111`,
    route: opts.route,
    url: `http://127.0.0.1:4567/fixtures/ecommerce-bench${opts.route}?reset=1&seed=default`,
    stateId: 'state_cart_default_v1',
    stateDefinition: STATE_DEF,
    stateFingerprint: 'a'.repeat(64),
    renderMode: 'frozen_original_http',
    sourceContentSha256: 'b'.repeat(64),
    bundleSha256: 'c'.repeat(64),
    viewport: { width: opts.width, height: opts.height, deviceScaleFactor: 1 },
    renderEnvironment: { browser: 'chromium', version: '153.0.0', colorScheme: 'light', reducedMotion: 'reduce' },
    capturedAt: '2026-12-22T00:00:00.000Z',
    provenance: { sourceKind: 'observed', method: 'deterministic_dom', producerVersion: 'cta-dom/1.0.2' },
    ctaRole: verified ? 'primary_cta' : null,
    element: verified
      ? {
          key: `page_${opts.obsSuffix}11111:${opts.selector ?? '#cta'}`,
          selector: opts.selector ?? '#cta',
          accessibleName: opts.name ?? 'Action',
          bounds: { x: 100, y: 200, width: 180, height: 48 },
        }
      : null,
    classification: verified
      ? {
          cohort: 'checkout_progression',
          method: 'semantic_context',
          version: 1,
          browserRole: opts.role ?? 'button',
          nativeAction: opts.nativeAction ?? 'submit',
          workflowAction: opts.workflowAction ?? 'submit_test_reservation',
          workflowMappingVersion: 'workflow-map/1.0.0',
          basis: 'Reviewed frozen mapping',
        }
      : null,
    color: opts.computed
      ? { property: 'background-color', computed: opts.computed, normalized: opts.normalized ?? null }
      : null,
    artifact:
      verified && opts.artId
        ? {
            id: opts.artId,
            captureId: opts.capId,
            href: artHref(opts.setId, opts.capId, opts.artId, revisionId),
            mimeType: 'image/png',
            sha256: 'd'.repeat(64),
            byteLength: TINY_PNG.length,
            width: opts.width,
            height: opts.height,
          }
        : null,
    evaluationStatus: opts.status,
    reason: opts.reason ?? null,
    durationMs: 15,
  };
}

function makeFixtures() {
  const cartDesktop = makeObs({
    setId: SET_A, capId: CAP_CART_D, artId: ART_CART_D, obsSuffix: '1', route: '/cart.html',
    width: 1280, height: 800, status: 'verified', computed: 'rgb(158, 63, 28)', normalized: '#9E3F1C',
    role: 'link', nativeAction: 'navigate', workflowAction: 'navigate_to_checkout',
    selector: '#cart-proceed-checkout', name: 'Proceed to Checkout',
  });
  const checkoutDesktop = makeObs({
    setId: SET_A, capId: CAP_CHECK_D, artId: ART_CHECK_D, obsSuffix: '2', route: '/checkout.html',
    width: 1280, height: 800, status: 'verified', computed: 'rgb(158, 63, 28)', normalized: '#9E3F1C',
    role: 'button', nativeAction: 'submit', workflowAction: 'submit_test_reservation',
    selector: '#checkout-submit-btn', name: 'Confirm Test Reservation (No Payment)',
  });
  const cartMobile = makeObs({
    setId: SET_A, capId: CAP_CART_M, artId: ART_CART_M, obsSuffix: '3', route: '/cart.html',
    width: 320, height: 640, status: 'verified', computed: 'rgb(158, 63, 28)', normalized: '#9E3F1C',
    role: 'link', nativeAction: 'navigate', workflowAction: 'navigate_to_checkout',
    selector: '#cart-proceed-checkout', name: 'Proceed to Checkout',
  });
  const checkoutMobile = makeObs({
    setId: SET_A, capId: CAP_CHECK_M, artId: ART_CHECK_M, obsSuffix: '4', route: '/checkout.html',
    width: 320, height: 640, status: 'verified', computed: 'rgb(49, 92, 143)', normalized: '#315C8F',
    role: 'button', nativeAction: 'submit', workflowAction: 'submit_test_reservation',
    selector: '#checkout-submit-btn', name: 'Confirm Test Reservation (No Payment)',
  });
  const ambiguous = makeObs({
    setId: SET_A, capId: CAP_PD_D, obsSuffix: '5', route: '/product-detail.html',
    width: 1280, height: 800, status: 'needs_review',
    reason: { code: 'ambiguous_primary_cta', detail: 'Multiple candidate action buttons found.' },
  });
  const unavailable = makeObs({
    setId: SET_A, capId: CAP_UNAVAIL_D, obsSuffix: '6', route: '/products.html',
    width: 1280, height: 800, status: 'not_evaluated',
    computed: 'linear-gradient(red, blue)', normalized: null,
    reason: { code: 'unsupported_background', detail: 'Gradient background cannot be normalized.' },
  });

  const setA = {
    contractVersion: 'proofui.cta-intent/1.0.0',
    projectId: PROJECT_ID,
    revisionId: REV_1,
    captureSetId: SET_A,
    status: 'partial',
    bundleSha256: 'c'.repeat(64),
    stateId: 'state_cart_default_v1',
    renderMode: 'frozen_original_http',
    screenshotLimitBytes: 5_000_000,
    producerVersions: ['cta-dom/1.0.2'],
    workflowMappingVersion: 'workflow-map/1.0.0',
    isWcagResult: false,
    constraintsOptimization: false,
    summary: { planned: 6, attempted: 6, verified: 4, needsReview: 1, notEvaluated: 1, integrityFailures: 0 },
    observations: [cartDesktop, checkoutDesktop, cartMobile, checkoutMobile, ambiguous, unavailable],
    integrityFailures: [] as Array<{ captureId: string; observationId: string; artifactId: string; code: string; detail: string }>,
    timings: null,
    error: null,
    createdAt: '2026-12-22T00:00:00.000Z',
    updatedAt: '2026-12-22T00:00:05.000Z',
    completedAt: '2026-12-22T00:00:05.000Z',
  };

  const evalA = {
    contractVersion: 'proofui.cta-intent/1.0.0',
    workflowMappingVersion: 'workflow-map/1.0.0',
    projectId: PROJECT_ID,
    revisionId: REV_1,
    captureSetId: SET_A,
    bundleSha256: 'c'.repeat(64),
    stateId: 'state_cart_default_v1',
    renderMode: 'frozen_original_http',
    producerVersions: ['cta-dom/1.0.2'],
    policyVersion: null,
    policyStatus: null,
    isWcagResult: false,
    constraintsOptimization: false,
    integrityFailures: [] as Array<{ captureId: string; observationId: string; artifactId: string; code: string; detail: string }>,
    excludedCount: 1,
    excludedSlots: [{
      captureId: CAP_PD_D,
      observationId: ambiguous.observationId,
      pageId: ambiguous.pageId,
      route: '/product-detail.html',
      viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
      cohort: 'product_actions',
      browserRole: 'button',
      workflowAction: 'product_page_action',
      exclusionReason: 'outside_approved_cohort',
    }],
    viewports: [
      {
        viewport: { width: 1280, height: 800, deviceScaleFactor: 1 },
        viewportKey: '1280x800@1',
        cohort: 'checkout_progression',
        missingSlots: [],
        incompatibleReasons: [],
        observed: { sourceKind: 'observed', outcome: 'equal', matchingColor: '#9E3F1C', slots: [cartDesktop, checkoutDesktop] },
        inferred: {
          sourceKind: 'inferred', method: 'cohort_color_observation', version: 1, advisoryOnly: true, hasPolicyForce: false,
          summary: 'Observed matching primary CTA fill (#9E3F1C) across Cart and Checkout at 1280x800.',
          observationIds: [cartDesktop.observationId, checkoutDesktop.observationId],
        },
        approved: null,
        effectiveOutcome: 'equal',
        isWcagResult: false,
        constraintsOptimization: false,
      },
      {
        viewport: { width: 320, height: 640, deviceScaleFactor: 1 },
        viewportKey: '320x640@1',
        cohort: 'checkout_progression',
        missingSlots: [],
        incompatibleReasons: [],
        observed: { sourceKind: 'observed', outcome: 'difference_needs_review', matchingColor: null, slots: [cartMobile, checkoutMobile] },
        inferred: {
          sourceKind: 'inferred', method: 'cohort_color_observation', version: 1, advisoryOnly: true, hasPolicyForce: false,
          summary: 'Observed different primary CTA fills (#9E3F1C vs #315C8F) across Cart and Checkout at 320x640.',
          observationIds: [cartMobile.observationId, checkoutMobile.observationId],
        },
        approved: null,
        effectiveOutcome: 'difference_needs_review',
        isWcagResult: false,
        constraintsOptimization: false,
      },
    ],
    evaluatedAt: '2026-12-22T00:00:06.000Z',
  };

  const setBCart = makeObs({
    setId: SET_B, capId: CAP_B_CART_D, artId: ART_B_CART_D, obsSuffix: '7', route: '/cart.html',
    width: 1280, height: 800, status: 'verified', computed: 'rgb(16, 120, 80)', normalized: '#107850',
    role: 'link', nativeAction: 'navigate', workflowAction: 'navigate_to_checkout',
    selector: '#cart-proceed-checkout', name: 'Proceed to Checkout (Set B)',
  });
  const setB = {
    ...setA,
    captureSetId: SET_B,
    status: 'completed',
    summary: { planned: 1, attempted: 1, verified: 1, needsReview: 0, notEvaluated: 0, integrityFailures: 0 },
    observations: [setBCart],
  };
  const evalB = {
    ...evalA,
    captureSetId: SET_B,
    excludedCount: 0,
    excludedSlots: [],
    viewports: [
      {
        ...evalA.viewports[0],
        missingSlots: ['/checkout.html'],
        observed: { sourceKind: 'observed', outcome: 'not_evaluated', matchingColor: null, slots: [setBCart] },
        inferred: null,
        effectiveOutcome: 'not_evaluated',
      },
    ],
  };

  const setCCart = makeObs({
    revisionId: REV_2,
    setId: SET_C, capId: CAP_C_CART_D, artId: ART_C_CART_D, obsSuffix: '8', route: '/cart.html',
    width: 1280, height: 800, status: 'verified', computed: 'rgb(75, 59, 153)', normalized: '#4B3B99',
    role: 'link', nativeAction: 'navigate', workflowAction: 'navigate_to_checkout',
    selector: '#cart-proceed-checkout', name: 'Proceed to Checkout (Rev 2 Set C)',
  });
  const setC = {
    ...setA,
    revisionId: REV_2,
    captureSetId: SET_C,
    status: 'completed',
    summary: { planned: 1, attempted: 1, verified: 1, needsReview: 0, notEvaluated: 0, integrityFailures: 0 },
    observations: [setCCart],
  };
  const evalC = {
    ...evalB,
    revisionId: REV_2,
    captureSetId: SET_C,
    viewports: [
      {
        ...evalB.viewports[0],
        observed: { sourceKind: 'observed', outcome: 'not_evaluated', matchingColor: null, slots: [setCCart] },
      },
    ],
  };

  return { setA, evalA, setB, evalB, setC, evalC };
}

async function routeDefaultApi(page: Page, fixtures: ReturnType<typeof makeFixtures>, seenMutations: string[]) {
  await page.route('**/api/projects', (route) => {
    if (route.request().method() !== 'GET') seenMutations.push(`${route.request().method()} ${route.request().url()}`);
    return route.fulfill({
      json: {
        projects: [{ projectId: PROJECT_ID, projectName: 'Frozen ecommerce-bench', revisionId: REV_1, pageCount: 5 }],
      },
    });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/artifacts/**`, (route) => {
    const url = route.request().url();
    const isPortrait = url.includes(ART_CART_M) || url.includes(ART_CHECK_M);
    const body = url.includes(ART_B_CART_D)
      ? PNG_SET_B
      : url.includes(ART_C_CART_D)
        ? PNG_SET_C
        : isPortrait
          ? PNG_PORTRAIT
          : PNG_LANDSCAPE;
    return route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      body,
    });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets?*`, (route) => {
    const rev = new URL(route.request().url()).searchParams.get('revisionId');
    if (rev === REV_EMPTY) {
      return route.fulfill({
        json: { contractVersion: 'proofui.cta-intent/1.0.0', workflowMappingVersion: 'workflow-map/1.0.0', projectId: PROJECT_ID, revisionId: REV_EMPTY, state: 'empty', captureSets: [] },
      });
    }
    if (rev === REV_2) {
      return route.fulfill({
        json: { contractVersion: 'proofui.cta-intent/1.0.0', workflowMappingVersion: 'workflow-map/1.0.0', projectId: PROJECT_ID, revisionId: REV_2, state: 'available', captureSets: [fixtures.setC] },
      });
    }
    return route.fulfill({
      json: { contractVersion: 'proofui.cta-intent/1.0.0', workflowMappingVersion: 'workflow-map/1.0.0', projectId: PROJECT_ID, revisionId: REV_1, state: 'available', captureSets: [fixtures.setA, fixtures.setB] },
    });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets/${SET_A}*`, (route) => {
    if (route.request().method() !== 'GET') seenMutations.push(`${route.request().method()} ${route.request().url()}`);
    return route.fulfill({ json: fixtures.setA });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets/${SET_B}*`, (route) => {
    return route.fulfill({ json: fixtures.setB });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets/${SET_C}*`, (route) => {
    return route.fulfill({ json: fixtures.setC });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/evaluations?*`, (route) => {
    const setId = new URL(route.request().url()).searchParams.get('captureSetId');
    const json = setId === SET_B ? fixtures.evalB : setId === SET_C ? fixtures.evalC : fixtures.evalA;
    return route.fulfill({ json });
  });
  await page.route('**/api/intent/owner-session', (route) => {
    if (route.request().method() !== 'GET') {
      seenMutations.push(`${route.request().method()} ${route.request().url()}`);
      return route.abort();
    }
    return route.fulfill({
      json: { writesEnabled: false, browserApprovalAvailable: false, session: null },
    });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/policy-decisions*`, (route) => {
    if (route.request().method() !== 'GET') {
      seenMutations.push(`${route.request().method()} ${route.request().url()}`);
      return route.abort();
    }
    return route.fulfill({
      json: {
        contractVersion: 'proofui.cta-intent/1.0.0',
        projectId: PROJECT_ID,
        latestVersion: 0,
        constraintsOptimization: false,
        versions: [],
      },
    });
  });
}

test('renders separated observed/inferred/M4-gated sections, tokens, states, and native screenshot inspector', async ({ page }) => {
  const fixtures = makeFixtures();
  const seenMutations: string[] = [];
  await routeDefaultApi(page, fixtures, seenMutations);

  await page.goto('/intent');
  await expect(page.getByRole('heading', { name: 'Primary CTA Intent Evidence' })).toBeVisible();
  await expect(page.getByText(/Not a WCAG result/)).toBeVisible();
  await expect(page.getByTestId('policy-writes-disabled-notice')).toBeVisible();
  await expect(page.getByRole('button', { name: 'View PNG' })).toHaveCount(0);

  // Comparison sections show Observed Match on desktop and Observed Difference — Review on mobile.
  await expect(page.getByText('Observed Match', { exact: true })).toBeVisible();
  await expect(page.getByText('Observed Difference — Review', { exact: true })).toBeVisible();
  await expect(page.getByText('Excluded Non-Cohort Controls (1)')).toBeVisible();
  await expect(page.getByText('ambiguous_primary_cta')).toBeVisible();
  await expect(page.getByText('unsupported_background')).toBeVisible();

  // Observed token table shows verified and diagnostic fills without policy violations.
  await expect(page.getByRole('table', { name: /Observed primary CTA background-color tokens/ })).toBeVisible();
  await expect(page.getByText('linear-gradient(red, blue)').first()).toBeVisible();

  // Verify section hierarchy order: Observed Tokens -> Cross-Page Comparison -> Candidate Intent -> Evidence.
  const orderOk = await page.evaluate(() => {
    const ids = ['tokens-heading', 'comparison-heading', 'inferred-heading', 'evidence-heading', 'policy-heading'];
    const tops = ids.map((id) => document.getElementById(id)?.getBoundingClientRect().top ?? -1);
    return tops.every((t, i) => t > 0 && (i === 0 || t > tops[i - 1]));
  });
  expect(orderOk).toBe(true);

  // Zero M4 write controls or POST requests.
  await expect(page.getByRole('button', { name: /standardize|approve exception|keep pending review/i })).toHaveCount(0);
  expect(seenMutations).toEqual([]);

  // Open native <dialog> screenshot inspector and toggle bounding-box overlay.
  await page.getByRole('button', { name: 'Inspect screenshot' }).first().click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  await expect(dialog.getByText(/Screenshot Evidence/)).toBeVisible();
  await expect(dialog.getByLabel('Show CTA bounding box')).toBeChecked();
  await dialog.getByLabel('Show CTA bounding box').uncheck();
  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  // Confirm no secret token or base64 PNG strings appear in rendered content.
  const bodyText = await page.content();
  expect(bodyText).not.toContain('PROOFUI_INTENT_AUTH_TOKEN');
  expect(bodyText).not.toContain('data:image/png;base64');
});

test('aligns CTA bounding boxes on landscape/portrait thumbnails, resized inspector, mobile inspector, and 34x34 token swatch', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 });
  const fixtures = makeFixtures();
  await routeDefaultApi(page, fixtures, []);
  await page.goto('/intent');
  await expect(page.getByRole('table', { name: /Observed primary CTA background-color tokens/ })).toBeVisible();

  // Token table swatches render at 34x34 CSS px with exact observed fill colors.
  const swatches = page.getByTestId('token-swatch');
  expect(await swatches.count()).toBe(2);
  for (let i = 0; i < 2; i++) {
    const box = await swatches.nth(i).boundingBox();
    expect(box).not.toBeNull();
    expect(Math.abs(box!.width - 34)).toBeLessThanOrEqual(1);
    expect(Math.abs(box!.height - 34)).toBeLessThanOrEqual(1);
  }
  const terracottaSwatch = page.locator('[data-testid="token-swatch"][aria-label="Color swatch #9E3F1C"]');
  expect(await terracottaSwatch.evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(158, 63, 28)');

  // Thumbnail overlays align within <=2px for both landscape (1280x800) and portrait (320x640).
  const overlays = page.getByTestId('cta-bounding-box');
  const images = page.getByTestId('cta-screenshot-img');
  expect(await overlays.count()).toBe(4);
  for (let i = 0; i < 4; i++) {
    await expectOverlayAligned(images.nth(i), overlays.nth(i), 2);
  }

  // Open inspector for landscape image, verify alignment across resizes (1440x900 -> 900x700 -> 390x844).
  await page.getByRole('button', { name: 'Inspect screenshot' }).first().click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toBeVisible();
  const dialogImg = dialog.getByTestId('cta-screenshot-img');
  const dialogOverlay = dialog.getByTestId('cta-bounding-box');
  await expectOverlayAligned(dialogImg, dialogOverlay, 2);

  await page.setViewportSize({ width: 900, height: 700 });
  await page.waitForTimeout(100);
  await expectOverlayAligned(dialogImg, dialogOverlay, 2);

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(100);
  await expectOverlayAligned(dialogImg, dialogOverlay, 2);
  const mobileDialogImgBox = await dialogImg.boundingBox();
  expect(mobileDialogImgBox).not.toBeNull();
  expect(mobileDialogImgBox!.width).toBeGreaterThanOrEqual(150);
  expect(mobileDialogImgBox!.height).toBeGreaterThanOrEqual(150);

  await dialog.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);
});

test('supports viewport, page, and pinned revision filtering including empty state', async ({ page }) => {
  const fixtures = makeFixtures();
  const seenMutations: string[] = [];
  await routeDefaultApi(page, fixtures, seenMutations);

  await page.goto('/intent');
  await expect(page.getByText('Observed Match', { exact: true })).toBeVisible();

  // Viewport filter to mobile hides desktop card.
  await page.getByRole('button', { name: '320×640' }).click();
  await expect(page.getByText('Observed Difference — Review', { exact: true })).toBeVisible();
  await expect(page.getByText('Observed Match', { exact: true })).toHaveCount(0);

  // Page filter narrows observations.
  await page.getByRole('button', { name: 'All viewports' }).click();
  await page.getByLabel('Page / Route').selectOption('/products.html');
  await expect(page.getByText('Slot & Screenshot Evidence (1)')).toBeVisible();

  // Applying a revision with no capture sets shows explicit empty state (no silent fallback).
  await page.getByLabel('Pinned Revision ID').fill(REV_EMPTY);
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('No capture sets for this revision')).toBeVisible();
  await expect(page.getByText('Observed Match', { exact: true })).toHaveCount(0);
});

test('T17: ignores delayed superseded response when switching capture sets', async ({ page }) => {
  const fixtures = makeFixtures();
  const seenMutations: string[] = [];
  await routeDefaultApi(page, fixtures, seenMutations);

  let releaseSetA!: () => void;
  const holdSetA = new Promise<void>((resolve) => { releaseSetA = resolve; });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets/${SET_A}*`, async (route) => {
    await holdSetA;
    await route.fulfill({ json: fixtures.setA });
  });

  await page.goto('/intent');
  await expect(page.locator('#intent-capture-set-select')).toHaveValue(SET_A);

  // Switch to Set B while Set A is still held.
  await page.locator('#intent-capture-set-select').selectOption(SET_B);
  await expect(page.getByText('Proceed to Checkout (Set B)')).toBeVisible();

  // Release delayed Set A response — Set B MUST remain displayed.
  releaseSetA();
  await page.waitForTimeout(200);
  await expect(page.getByText('Proceed to Checkout (Set B)')).toBeVisible();
  await expect(page.getByText('Observed Match', { exact: true })).toHaveCount(0);
});

test('displays per-slot integrity failure banner and fits cleanly on 320px mobile viewport', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const fixtures = makeFixtures();
  const corruptedSetA = {
    ...fixtures.setA,
    integrityFailures: [{
      captureId: CAP_CART_D,
      observationId: fixtures.setA.observations[0].observationId,
      artifactId: ART_CART_D,
      code: 'artifact_integrity_mismatch',
      detail: 'PNG digest mismatch.',
    }],
    summary: { ...fixtures.setA.summary, verified: 3, notEvaluated: 2, integrityFailures: 1 },
    observations: fixtures.setA.observations.map((obs, idx) =>
      idx === 0
        ? {
            ...obs,
            evaluationStatus: 'not_evaluated' as const,
            artifact: null,
            color: { property: 'background-color', computed: 'rgb(158, 63, 28)', normalized: null },
            reason: { code: 'artifact_integrity_mismatch', detail: 'PNG digest mismatch.' },
          }
        : obs,
    ),
  };

  await routeDefaultApi(page, { ...fixtures, setA: corruptedSetA }, []);
  await page.goto('/intent');
  await expect(page.getByRole('alert').filter({ hasText: 'Artifact integrity failure detected' })).toBeVisible();
  await expect(page.getByText('PNG digest mismatch.').first()).toBeVisible();

  // Confirm zero horizontal overflow at 320px width and observed tokens appear inside first mobile fold.
  const metrics = await page.evaluate(() => ({
    overflow: document.documentElement.scrollWidth - window.innerWidth,
    tokensTop: document.getElementById('tokens-heading')?.getBoundingClientRect().top ?? 9999,
  }));
  expect(metrics.overflow).toBeLessThanOrEqual(1);
  expect(metrics.tokensTop).toBeLessThan(600);
});

async function sampleImgCenterRgb(img: Locator): Promise<[number, number, number]> {
  return img.evaluate(async (el) => {
    const image = el as HTMLImageElement;
    if (!image.complete) {
      await new Promise<void>((resolve, reject) => {
        image.addEventListener('load', () => resolve(), { once: true });
        image.addEventListener('error', () => reject(new Error('Image failed to load')), { once: true });
      });
    }
    const canvas = document.createElement('canvas');
    canvas.width = image.naturalWidth;
    canvas.height = image.naturalHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to create 2D canvas context');
    ctx.drawImage(image, 0, 0);
    const data = ctx.getImageData(
      Math.floor(image.naturalWidth / 2),
      Math.floor(image.naturalHeight / 2),
      1,
      1,
    ).data;
    return [data[0], data[1], data[2]] as [number, number, number];
  });
}

test('M3.2 scenarios 1 & 6: preserves unavailable pinned capture, blocks substitution on refresh, and recovers only on explicit selection', async ({ page }) => {
  const fixtures = makeFixtures();
  await routeDefaultApi(page, fixtures, []);

  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets/${SET_MISSING}*`, (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: 'not_found', message: `Capture set ${SET_MISSING} was not found.` } },
    }),
  );

  await page.goto(`/intent?project=${PROJECT_ID}&revision=${REV_1}&captureSet=${SET_MISSING}`);
  const alert = page.getByRole('alert').filter({ hasText: SET_MISSING });
  await expect(alert).toBeVisible();
  await expect(alert).toContainText('not_found');
  expect(new URL(page.url()).searchParams.get('captureSet')).toBe(SET_MISSING);
  await expect(page.locator('#intent-capture-set-select')).toHaveValue(SET_MISSING);
  await expect(page.getByText('Observed Match', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Proceed to Checkout (Set B)')).toHaveCount(0);
  await expect(page.getByTestId('cta-screenshot-img')).toHaveCount(0);

  // Explicit user action switches to SET_B.
  await page.locator('#intent-capture-set-select').selectOption(SET_B);
  await expect(page.getByText('Proceed to Checkout (Set B)')).toBeVisible();
  await expect(page.getByText('#107850').first()).toBeVisible();
  expect(new URL(page.url()).searchParams.get('captureSet')).toBe(SET_B);
  await expect(page.locator('main').getByRole('alert')).toHaveCount(0);

  // Pinned SET_B disappears on refresh -> must stay pinned to SET_B and NOT auto-switch to SET_A.
  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets?*`, (route) =>
    route.fulfill({
      json: {
        contractVersion: 'proofui.cta-intent/1.0.0',
        workflowMappingVersion: 'workflow-map/1.0.0',
        projectId: PROJECT_ID,
        revisionId: REV_1,
        state: 'available',
        captureSets: [fixtures.setA],
      },
    }),
  );
  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets/${SET_B}*`, (route) =>
    route.fulfill({
      status: 404,
      json: { error: { code: 'not_found', message: `Capture set ${SET_B} was not found.` } },
    }),
  );
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('alert').filter({ hasText: SET_B })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('captureSet')).toBe(SET_B);
  await expect(page.locator('#intent-capture-set-select')).toHaveValue(SET_B);
  await expect(page.getByText('Observed Match', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Proceed to Checkout (Set B)')).toHaveCount(0);
});

test('M3.2 scenario 2: ignores delayed screenshot response from prior capture after switch', async ({ page }) => {
  const fixtures = makeFixtures();
  await routeDefaultApi(page, fixtures, []);

  let releaseSetAPng!: () => void;
  const holdSetAPng = new Promise<void>((resolve) => { releaseSetAPng = resolve; });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/artifacts/${ART_CART_D}*`, async (route) => {
    await holdSetAPng;
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      headers: { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' },
      body: PNG_LANDSCAPE,
    });
  });

  await page.goto(`/intent?project=${PROJECT_ID}&revision=${REV_1}&captureSet=${SET_A}`);
  await expect(page.locator('#intent-capture-set-select')).toHaveValue(SET_A);

  // Switch to SET_B while SET_A's PNG response is still in flight.
  await page.locator('#intent-capture-set-select').selectOption(SET_B);
  await expect(page.getByText('Proceed to Checkout (Set B)')).toBeVisible();
  const img = page.getByTestId('cta-screenshot-img').first();
  await expect(img).toBeVisible();
  expect(await sampleImgCenterRgb(img)).toEqual([16, 120, 80]);

  // Release delayed SET_A screenshot and confirm SET_B pixels, src, and provenance remain intact.
  releaseSetAPng();
  await page.waitForTimeout(200);
  const allImgs = page.getByTestId('cta-screenshot-img');
  expect(await allImgs.count()).toBe(1);
  const src = await allImgs.first().getAttribute('src');
  expect(src).toContain(`captureSetId=${SET_B}`);
  expect(src).toContain(ART_B_CART_D);
  expect(await sampleImgCenterRgb(allImgs.first())).toEqual([16, 120, 80]);

  await page.getByRole('button', { name: 'Inspect screenshot' }).first().click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText(CAP_B_CART_D);
  await expect(dialog).toContainText(ART_B_CART_D);
  await expect(dialog).not.toContainText(CAP_CART_D);
});

test('M3.2 scenario 3: rejects evaluation and detail responses belonging to a different capture', async ({ page }) => {
  const fixtures = makeFixtures();
  await routeDefaultApi(page, fixtures, []);

  // Case A: evaluation envelope belongs to SET_B while SET_A is requested.
  await page.route(`**/api/projects/${PROJECT_ID}/intent/evaluations?*`, (route) => {
    return route.fulfill({ json: fixtures.evalB });
  });
  await page.goto(`/intent?project=${PROJECT_ID}&revision=${REV_1}&captureSet=${SET_A}`);
  await expect(page.getByRole('alert').filter({ hasText: 'response_scope_mismatch' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('captureSet')).toBe(SET_A);
  await expect(page.getByTestId('cta-screenshot-img')).toHaveCount(0);
  await expect(page.getByText('#107850')).toHaveCount(0);

  // Case B: detail envelope belongs to SET_B while SET_A is requested.
  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets/${SET_A}*`, (route) => {
    return route.fulfill({ json: fixtures.setB });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/evaluations?*`, (route) => {
    return route.fulfill({ json: fixtures.evalA });
  });
  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'response_scope_mismatch' })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('captureSet')).toBe(SET_A);
  await expect(page.getByTestId('cta-screenshot-img')).toHaveCount(0);
  await expect(page.getByText('Proceed to Checkout (Set B)')).toHaveCount(0);
});

test('M3.2 scenario 4: failed refresh while pinned preserves pin and clears stale evidence', async ({ page }) => {
  const fixtures = makeFixtures();
  await routeDefaultApi(page, fixtures, []);

  await page.goto(`/intent?project=${PROJECT_ID}&revision=${REV_1}&captureSet=${SET_A}`);
  await expect(page.getByText('Observed Match', { exact: true })).toBeVisible();

  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets?*`, (route) =>
    route.fulfill({
      status: 500,
      json: { error: { code: 'internal_error', message: 'List endpoint unavailable.' } },
    }),
  );
  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets/${SET_A}*`, (route) =>
    route.fulfill({
      status: 500,
      json: { error: { code: 'internal_error', message: 'Detail endpoint unavailable.' } },
    }),
  );

  await page.getByRole('button', { name: 'Refresh' }).click();
  await expect(page.getByRole('alert').filter({ hasText: SET_A })).toBeVisible();
  expect(new URL(page.url()).searchParams.get('captureSet')).toBe(SET_A);
  await expect(page.locator('#intent-capture-set-select')).toHaveValue(SET_A);
  await expect(page.getByText('Observed Match', { exact: true })).toHaveCount(0);
  await expect(page.getByText('Proceed to Checkout (Set B)')).toHaveCount(0);
  await expect(page.getByTestId('cta-screenshot-img')).toHaveCount(0);
});

test('M3.2 scenario 5: rapid capture and revision switching plus same-revision re-apply keep authoritative pin', async ({ page }) => {
  const fixtures = makeFixtures();
  await routeDefaultApi(page, fixtures, []);

  let releaseSetA!: () => void;
  const holdSetA = new Promise<void>((resolve) => { releaseSetA = resolve; });
  let releaseRev2!: () => void;
  const holdRev2 = new Promise<void>((resolve) => { releaseRev2 = resolve; });

  let holdFirstSetA = true;
  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets/${SET_A}*`, async (route) => {
    if (holdFirstSetA) {
      holdFirstSetA = false;
      await holdSetA;
    }
    await route.fulfill({ json: fixtures.setA });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/capture-sets/${SET_C}*`, async (route) => {
    await holdRev2;
    await route.fulfill({ json: fixtures.setC });
  });

  await page.goto('/intent');
  await expect(page.locator('#intent-capture-set-select')).toHaveValue(SET_A);

  // Rapidly switch SET_B -> REV_2 -> REV_1 -> SET_B.
  await page.locator('#intent-capture-set-select').selectOption(SET_B);
  await page.getByLabel('Pinned Revision ID').fill(REV_2);
  await page.getByRole('button', { name: 'Apply' }).click();
  await page.getByLabel('Pinned Revision ID').fill(REV_1);
  await page.getByRole('button', { name: 'Apply' }).click();
  await page.locator('#intent-capture-set-select').selectOption(SET_B);
  await expect(page.getByText('Proceed to Checkout (Set B)')).toBeVisible();

  // Release delayed responses out of order.
  releaseRev2();
  releaseSetA();
  await page.waitForTimeout(200);

  expect(new URL(page.url()).searchParams.get('revision')).toBe(REV_1);
  expect(new URL(page.url()).searchParams.get('captureSet')).toBe(SET_B);
  await expect(page.getByText('Proceed to Checkout (Set B)')).toBeVisible();
  await expect(page.getByText('#4B3B99')).toHaveCount(0);
  await expect(page.getByText('Observed Match', { exact: true })).toHaveCount(0);
  const src = await page.getByTestId('cta-screenshot-img').first().getAttribute('src');
  expect(src).toContain(`captureSetId=${SET_B}`);
  expect(src).toContain(ART_B_CART_D);

  // Re-applying the same revision preserves SET_B and its evidence.
  await page.getByLabel('Pinned Revision ID').fill(REV_1);
  await page.getByRole('button', { name: 'Apply' }).click();
  await expect(page.getByText('Proceed to Checkout (Set B)')).toBeVisible();
  expect(new URL(page.url()).searchParams.get('captureSet')).toBe(SET_B);
  await expect(page.locator('#intent-capture-set-select')).toHaveValue(SET_B);
});

test('M3.2 scenario 7: reload preserves pinned non-default capture set, screenshot, and provenance', async ({ page }) => {
  const fixtures = makeFixtures();
  await routeDefaultApi(page, fixtures, []);

  await page.goto('/intent');
  await expect(page.locator('#intent-capture-set-select')).toHaveValue(SET_A);

  await page.locator('#intent-capture-set-select').selectOption(SET_B);
  await expect(page.getByText('Proceed to Checkout (Set B)')).toBeVisible();
  expect(new URL(page.url()).searchParams.get('captureSet')).toBe(SET_B);

  await page.reload();
  await expect(page.locator('#intent-capture-set-select')).toHaveValue(SET_B);
  expect(new URL(page.url()).searchParams.get('captureSet')).toBe(SET_B);
  await expect(page.getByText('Proceed to Checkout (Set B)')).toBeVisible();
  await expect(page.getByText('#107850').first()).toBeVisible();
  await expect(page.getByText('Observed Match', { exact: true })).toHaveCount(0);

  const img = page.getByTestId('cta-screenshot-img').first();
  const src = await img.getAttribute('src');
  expect(src).toContain(`captureSetId=${SET_B}`);
  expect(src).toContain(ART_B_CART_D);
  expect(await sampleImgCenterRgb(img)).toEqual([16, 120, 80]);

  await page.getByText('Technical Provenance & Digests').click();
  await expect(page.getByText(SET_B).first()).toBeVisible();

  await page.getByRole('button', { name: 'Inspect screenshot' }).first().click();
  const dialog = page.locator('dialog[open]');
  await expect(dialog).toContainText(CAP_B_CART_D);
  await expect(dialog).toContainText(ART_B_CART_D);
});

const RULE_1_ID = 'rule_11111111-1111-4111-8111-111111111111';
const DEC_1_ID = 'dec_11111111-1111-4111-8111-111111111111';
const DEC_2_ID = 'dec_22222222-2222-4222-8222-222222222222';
const EXC_1_ID = 'exc_11111111-1111-4111-8111-111111111111';

function makePolicyV1(fixtures: ReturnType<typeof makeFixtures>, targetColor = '#9E3F1C') {
  const [cartD, checkD, cartM, checkM] = fixtures.setA.observations;
  return {
    contractVersion: 'proofui.cta-intent/1.0.0',
    decisionId: DEC_1_ID,
    projectId: PROJECT_ID,
    policyVersion: 1,
    priorPolicyVersion: 0,
    action: 'standardize',
    status: 'approved',
    constraintsOptimization: false,
    applicableRevisionIds: [REV_1],
    rule: {
      ruleId: RULE_1_ID,
      cohort: 'checkout_progression',
      property: 'background-color',
      targetColor,
      applicableRevisionIds: [REV_1],
      scope: {
        pageIds: [...new Set([cartD.pageId, checkD.pageId, cartM.pageId, checkM.pageId])].sort(),
        elementKeys: [...new Set([cartD.element!.key, checkD.element!.key, cartM.element!.key, checkM.element!.key])].sort(),
        browserRoles: ['button', 'link'],
        stateIds: ['state_cart_default_v1'],
        viewports: [
          { width: 1280, height: 800, deviceScaleFactor: 1 },
          { width: 320, height: 640, deviceScaleFactor: 1 },
        ],
      },
      rationale: 'Standardize checkout progression CTA fill.',
      approvedBy: 'local-designer',
      approvedAt: '2026-12-24T12:00:00.000Z',
    },
    exceptions: [],
    evidenceRefs: [
      {
        revisionId: REV_1,
        captureSetId: SET_A,
        observationIds: [cartD.observationId, checkD.observationId, cartM.observationId, checkM.observationId].sort(),
      },
    ],
    rationale: 'Standardize checkout progression CTA fill.',
    decidedBy: 'local-designer',
    decidedAt: '2026-12-24T12:00:00.000Z',
    authMode: 'owner_session',
  };
}

function makeEvalWithPolicy(
  fixtures: ReturnType<typeof makeFixtures>,
  policyVersion: number,
  opts: {
    targetColor?: string;
    mobileApprovedException?: boolean;
    inapplicableReason?: 'revision_not_applicable' | 'scope_not_applicable';
  } = {},
) {
  const targetColor = opts.targetColor ?? '#9E3F1C';
  const [desktopVp, mobileVp] = fixtures.evalA.viewports;
  const [cartD, checkD] = desktopVp.observed.slots;
  const [cartM, checkM] = mobileVp.observed.slots;
  const inapplicable = Boolean(opts.inapplicableReason);

  return {
    ...fixtures.evalA,
    policyVersion,
    policyStatus: 'approved',
    viewports: [
      {
        ...desktopVp,
        approved: {
          sourceKind: 'designer_approved',
          policyVersion,
          ruleId: RULE_1_ID,
          targetColor,
          applicable: !inapplicable,
          inapplicabilityReason: opts.inapplicableReason ?? null,
          outcome: inapplicable ? null : 'conforms',
          slotOutcomes: inapplicable
            ? []
            : [cartD, checkD].map((s) => ({
                observationId: s.observationId,
                pageId: s.pageId,
                route: s.route,
                elementKey: s.element?.key ?? null,
                browserRole: s.classification?.browserRole ?? null,
                workflowAction: s.classification?.workflowAction ?? null,
                normalizedColor: s.color?.normalized ?? null,
                outcome: 'conforms',
                exceptionId: null,
                reason: null,
              })),
        },
        effectiveOutcome: inapplicable ? desktopVp.observed.outcome : 'conforms',
      },
      {
        ...mobileVp,
        approved: {
          sourceKind: 'designer_approved',
          policyVersion,
          ruleId: RULE_1_ID,
          targetColor,
          applicable: !inapplicable,
          inapplicabilityReason: opts.inapplicableReason ?? null,
          outcome: inapplicable
            ? null
            : opts.mobileApprovedException
              ? 'approved_exception'
              : 'policy_violation',
          slotOutcomes: inapplicable
            ? []
            : [
                {
                  observationId: cartM.observationId,
                  pageId: cartM.pageId,
                  route: cartM.route,
                  elementKey: cartM.element?.key ?? null,
                  browserRole: cartM.classification?.browserRole ?? null,
                  workflowAction: cartM.classification?.workflowAction ?? null,
                  normalizedColor: cartM.color?.normalized ?? null,
                  outcome: 'conforms',
                  exceptionId: null,
                  reason: null,
                },
                {
                  observationId: checkM.observationId,
                  pageId: checkM.pageId,
                  route: checkM.route,
                  elementKey: checkM.element?.key ?? null,
                  browserRole: checkM.classification?.browserRole ?? null,
                  workflowAction: checkM.classification?.workflowAction ?? null,
                  normalizedColor: checkM.color?.normalized ?? null,
                  outcome: opts.mobileApprovedException ? 'approved_exception' : 'policy_violation',
                  exceptionId: opts.mobileApprovedException ? EXC_1_ID : null,
                  reason: null,
                },
              ],
        },
        effectiveOutcome: inapplicable
          ? mobileVp.observed.outcome
          : opts.mobileApprovedException
            ? 'approved_exception'
            : 'policy_violation',
      },
    ],
  };
}

test('M4: disabled writes keep read-only history and explicit policy evaluation usable with zero POSTs', async ({ page }) => {
  const fixtures = makeFixtures();
  const seenMutations: string[] = [];
  await routeDefaultApi(page, fixtures, seenMutations);
  const v1 = makePolicyV1(fixtures);

  await page.route(`**/api/projects/${PROJECT_ID}/intent/policy-decisions*`, (route) => {
    if (route.request().method() !== 'GET') {
      seenMutations.push(`${route.request().method()} ${route.request().url()}`);
      return route.abort();
    }
    return route.fulfill({
      json: {
        contractVersion: 'proofui.cta-intent/1.0.0',
        projectId: PROJECT_ID,
        latestVersion: 1,
        constraintsOptimization: false,
        versions: [v1],
      },
    });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/evaluations?*`, (route) => {
    const pv = new URL(route.request().url()).searchParams.get('policyVersion');
    return route.fulfill({
      json: pv === '1' ? makeEvalWithPolicy(fixtures, 1) : fixtures.evalA,
    });
  });

  await page.goto('/intent');
  await expect(page.getByTestId('policy-writes-disabled-notice')).toBeVisible();
  await expect(page.getByText('Latest: v1')).toBeVisible();
  // Never implicitly evaluates latestVersion!
  await expect(page.getByTestId('approved-layer-1280x800@1')).toHaveCount(0);

  await page.getByRole('button', { name: 'Evaluate v1' }).click();
  await expect(page.getByTestId('approved-layer-1280x800@1')).toContainText('Conforms');
  await expect(page.getByTestId('approved-layer-320x640@1')).toContainText('Policy Violation');
  expect(seenMutations).toEqual([]);
});

test('M4: owner sign-in handles 401, clears credential immediately, never leaks secret, and supports sign-out', async ({ page }) => {
  const fixtures = makeFixtures();
  await routeDefaultApi(page, fixtures, []);

  let signedIn = false;
  let capturedAuthHeader: string | null = null;
  const fakeSecret = 'a'.repeat(64);
  await page.route('**/api/intent/owner-session', async (route) => {
    const method = route.request().method();
    capturedAuthHeader = route.request().headers()['authorization'] ?? null;
    if (method === 'GET') {
      return route.fulfill({
        json: {
          writesEnabled: true,
          browserApprovalAvailable: true,
          session: signedIn ? { reviewerId: 'local-designer', expiresAt: '2026-12-24T13:00:00.000Z' } : null,
        },
      });
    }
    if (method === 'POST') {
      const body = route.request().postDataJSON() as { ownerSecret?: string };
      if (body.ownerSecret !== fakeSecret) {
        return route.fulfill({
          status: 401,
          json: { error: { code: 'unauthorized', message: 'Invalid owner credential.' } },
        });
      }
      signedIn = true;
      return route.fulfill({
        json: {
          writesEnabled: true,
          browserApprovalAvailable: true,
          session: { reviewerId: 'local-designer', expiresAt: '2026-12-24T13:00:00.000Z' },
        },
      });
    }
    if (method === 'DELETE') {
      signedIn = false;
      return route.fulfill({ status: 204, body: '' });
    }
    return route.abort();
  });

  await page.goto('/intent');
  const input = page.getByLabel('Owner session credential');
  await input.fill('wrong-secret');
  await page.getByRole('button', { name: 'Sign in to approve' }).click();
  await expect(page.getByRole('alert').filter({ hasText: 'unauthorized' })).toBeVisible();
  // Input cleared immediately upon submission.
  await expect(input).toHaveValue('');

  await input.fill(fakeSecret);
  await page.getByRole('button', { name: 'Sign in to approve' }).click();
  await expect(page.getByText('Signed in as')).toBeVisible();
  await expect(page.getByText('local-designer').first()).toBeVisible();
  expect(capturedAuthHeader).toBeNull();
  expect(page.url()).not.toContain(fakeSecret);
  const content = await page.content();
  expect(content).not.toContain(fakeSecret);
  const storageKeys = await page.evaluate(() => ({
    local: Object.keys(localStorage),
    session: Object.keys(sessionStorage),
  }));
  expect(storageKeys).toEqual({ local: [], session: [] });

  await page.getByRole('button', { name: 'Sign out' }).click();
  await expect(page.getByLabel('Owner session credential')).toBeVisible();
});

test('M4: standardize workflow validates input, posts strict payload, selects v1, persists across reload, and supports scoped exception v2', async ({ page }) => {
  const fixtures = makeFixtures();
  await routeDefaultApi(page, fixtures, []);

  const v1 = makePolicyV1(fixtures);
  const mobileCheckout = fixtures.setA.observations[3];
  const v2 = {
    ...v1,
    decisionId: DEC_2_ID,
    policyVersion: 2,
    priorPolicyVersion: 1,
    action: 'approve_scoped_exception',
    exceptions: [
      {
        exceptionId: EXC_1_ID,
        ruleId: RULE_1_ID,
        policyVersion: 2,
        allowedColor: '#315C8F',
        applicableRevisionIds: [REV_1],
        scope: {
          pageId: mobileCheckout.pageId,
          elementKey: mobileCheckout.element!.key,
          browserRole: 'button',
          stateId: mobileCheckout.stateId,
          viewport: mobileCheckout.viewport,
        },
        rationale: 'Intentional mobile contrast accent.',
        approvedBy: 'local-designer',
        approvedAt: '2026-12-24T12:05:00.000Z',
      },
    ],
    evidenceRefs: [{ revisionId: REV_1, captureSetId: SET_A, observationIds: [mobileCheckout.observationId] }],
    rationale: 'Intentional mobile contrast accent.',
    decidedAt: '2026-12-24T12:05:00.000Z',
  };

  let versions: Array<typeof v1 | typeof v2> = [];
  const submittedPayloads: Array<Record<string, unknown>> = [];
  const authHeaders: Array<string | null> = [];

  await page.route('**/api/intent/owner-session', (route) =>
    route.fulfill({
      json: {
        writesEnabled: true,
        browserApprovalAvailable: true,
        session: { reviewerId: 'local-designer', expiresAt: '2026-12-24T13:00:00.000Z' },
      },
    }),
  );
  await page.route(`**/api/projects/${PROJECT_ID}/intent/policy-decisions*`, async (route) => {
    if (route.request().method() === 'GET') {
      return route.fulfill({
        json: {
          contractVersion: 'proofui.cta-intent/1.0.0',
          projectId: PROJECT_ID,
          latestVersion: versions.length,
          constraintsOptimization: false,
          versions,
        },
      });
    }
    authHeaders.push(route.request().headers()['authorization'] ?? null);
    const body = route.request().postDataJSON() as Record<string, unknown>;
    submittedPayloads.push(body);
    if (body.action === 'standardize') {
      versions = [v1];
      return route.fulfill({
        status: 201,
        headers: { Location: `/api/projects/${PROJECT_ID}/intent/policy-decisions/1` },
        json: v1,
      });
    }
    versions = [v1, v2];
    return route.fulfill({
      status: 201,
      headers: { Location: `/api/projects/${PROJECT_ID}/intent/policy-decisions/2` },
      json: v2,
    });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/evaluations?*`, (route) => {
    const pv = new URL(route.request().url()).searchParams.get('policyVersion');
    if (pv === '1') return route.fulfill({ json: makeEvalWithPolicy(fixtures, 1) });
    if (pv === '2') return route.fulfill({ json: makeEvalWithPolicy(fixtures, 2, { mobileApprovedException: true }) });
    return route.fulfill({ json: fixtures.evalA });
  });

  await page.goto(`/intent?project=${PROJECT_ID}&revision=${REV_1}&captureSet=${SET_A}`);
  await page.getByRole('button', { name: 'Standardize Primary CTA' }).click();
  const stdDialog = page.locator('dialog[open]');
  await expect(stdDialog.getByRole('heading', { name: 'Standardize Primary CTA Color' })).toBeVisible();

  // Client validation blocks invalid color and empty rationale.
  await stdDialog.getByLabel(/Target background color/).fill('not-hex');
  await stdDialog.getByRole('button', { name: 'Approve standard policy' }).click();
  await expect(stdDialog.getByLabel(/Target background color/)).toHaveAttribute('aria-invalid', 'true');
  await expect(stdDialog.getByText(/uppercase #RRGGBB/i).first()).toBeVisible();

  // Fix color & submit valid rationale.
  await stdDialog.getByLabel(/Target background color/).fill('#9e3f1c');
  await stdDialog.getByLabel(/Approval rationale/).fill('Standardize checkout progression CTA fill.');
  await stdDialog.getByRole('button', { name: 'Approve standard policy' }).click();

  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.getByRole('status').filter({ hasText: 'Approved policy v1' })).toContainText('Website code was not changed');
  await expect(page.getByTestId('approved-layer-1280x800@1')).toContainText('Conforms');
  await expect(page.getByTestId('approved-layer-320x640@1')).toContainText('Policy Violation');
  expect(new URL(page.url()).searchParams.get('policyVersion')).toBe('1');
  expect(authHeaders).toEqual([null]);
  expect(submittedPayloads[0]).toMatchObject({
    action: 'standardize',
    expectedPriorVersion: 0,
    targetColor: '#9E3F1C',
    applicableRevisionIds: [REV_1],
    scope: {
      browserRoles: ['button', 'link'],
      stateIds: ['state_cart_default_v1'],
    },
  });

  // Reload preserves explicit policyVersion=1 evaluation.
  await page.reload();
  expect(new URL(page.url()).searchParams.get('policyVersion')).toBe('1');
  await expect(page.locator('#intent-policy-version-select')).toHaveValue('1');
  await expect(page.getByTestId('approved-layer-320x640@1')).toContainText('Policy Violation');

  // Approve scoped exception for mobile Checkout (#315C8F) -> v2.
  await page.getByRole('button', { name: 'Approve Scoped Exception' }).click();
  const excDialog = page.locator('dialog[open]');
  await expect(excDialog.getByRole('heading', { name: 'Approve Scoped Exception' })).toBeVisible();
  await expect(excDialog).toContainText('#315C8F');
  await excDialog.getByLabel(/Exception rationale/).fill('Intentional mobile contrast accent.');
  await excDialog.getByRole('button', { name: 'Approve scoped exception' }).click();

  await expect(page.locator('dialog[open]')).toHaveCount(0);
  await expect(page.getByTestId('approved-layer-320x640@1')).toContainText('Approved Exception');
  expect(new URL(page.url()).searchParams.get('policyVersion')).toBe('2');
  expect(submittedPayloads[1]).toMatchObject({
    action: 'approve_scoped_exception',
    expectedPriorVersion: 1,
    ruleId: RULE_1_ID,
    allowedColor: '#315C8F',
  });

  // Switching back to v1 restores historical v1 violation; clearing returns observed-only.
  await page.getByRole('button', { name: 'Evaluate v1' }).click();
  await expect(page.getByTestId('approved-layer-320x640@1')).toContainText('Policy Violation');
  await page.locator('#intent-policy-version-select').selectOption('');
  await expect(page.getByTestId('approved-layer-1280x800@1')).toHaveCount(0);
});

test('M4: handles 409 stale conflict, 401 session expiry, 400 validation error, inapplicable policy, and 320px layout', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 640 });
  const fixtures = makeFixtures();
  await routeDefaultApi(page, fixtures, []);
  const v1 = makePolicyV1(fixtures);

  let signedIn = true;
  let postMode: '409' | '400' | '401' = '409';
  let historyCalls = 0;

  await page.route('**/api/intent/owner-session', (route) =>
    route.fulfill({
      json: {
        writesEnabled: true,
        browserApprovalAvailable: true,
        session: signedIn ? { reviewerId: 'local-designer', expiresAt: '2026-12-24T13:00:00.000Z' } : null,
      },
    }),
  );
  await page.route(`**/api/projects/${PROJECT_ID}/intent/policy-decisions*`, (route) => {
    if (route.request().method() === 'GET') {
      historyCalls++;
      return route.fulfill({
        json: {
          contractVersion: 'proofui.cta-intent/1.0.0',
          projectId: PROJECT_ID,
          latestVersion: historyCalls > 1 ? 1 : 0,
          constraintsOptimization: false,
          versions: historyCalls > 1 ? [v1] : [],
        },
      });
    }
    if (postMode === '409') {
      return route.fulfill({
        status: 409,
        json: {
          error: {
            code: 'conflict',
            message: 'Policy version has changed.',
            currentPolicyVersion: 1,
            expectedPriorVersion: 0,
          },
        },
      });
    }
    if (postMode === '400') {
      return route.fulfill({
        status: 400,
        json: {
          error: { code: 'invalid_request', message: 'Evidence scope does not match.' },
        },
      });
    }
    signedIn = false;
    return route.fulfill({
      status: 401,
      json: { error: { code: 'unauthorized', message: 'Session expired.' } },
    });
  });
  await page.route(`**/api/projects/${PROJECT_ID}/intent/evaluations?*`, (route) => {
    const pv = new URL(route.request().url()).searchParams.get('policyVersion');
    return route.fulfill({
      json: pv === '1'
        ? makeEvalWithPolicy(fixtures, 1, { inapplicableReason: 'revision_not_applicable' })
        : fixtures.evalA,
    });
  });

  await page.goto(`/intent?project=${PROJECT_ID}&revision=${REV_1}&captureSet=${SET_A}&policyVersion=1`);
  await expect(page.getByTestId('approved-layer-1280x800@1')).toContainText('Not Applicable');
  await expect(page.getByTestId('approved-layer-1280x800@1')).toContainText('does not cover the pinned revision');
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(1);

  await page.getByRole('button', { name: 'Standardize Primary CTA' }).click();
  const dialog = page.locator('dialog[open]');
  await dialog.getByLabel(/Approval rationale/).fill('Trying approval on stale version.');
  await dialog.getByRole('button', { name: 'Approve standard policy' }).click();

  // 409 refreshes history, shows both versions, and keeps dialog open without auto-resubmitting.
  await expect(dialog.getByRole('alert')).toContainText('Stale policy version conflict');
  await expect(dialog.getByRole('alert')).toContainText('v0');
  await expect(dialog.getByRole('alert')).toContainText('v1');
  expect(historyCalls).toBeGreaterThanOrEqual(2);

  // 400 validation error feedback.
  postMode = '400';
  await dialog.getByRole('button', { name: 'Approve standard policy' }).click();
  await expect(dialog.getByRole('alert')).toContainText('invalid_request');

  // 401 session expiry clears session and prompts sign-in.
  postMode = '401';
  await dialog.getByRole('button', { name: 'Approve standard policy' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Owner sign-in required');
  await dialog.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByLabel('Owner session credential')).toBeVisible();
});

test('M5: Generate Report supports observed-only preview, historic v1 vs v2 violation, scoped exception, and MD/JSON downloads', async ({ page }) => {
  const fixtures = makeFixtures();
  await routeDefaultApi(page, fixtures, []);

  const v1 = makePolicyV1(fixtures);
  const v2 = {
    ...v1,
    decisionId: 'dec_22222222-2222-4222-8222-222222222222',
    policyVersion: 2,
    priorPolicyVersion: 1,
    action: 'standardize' as const,
    rule: { ...v1.rule!, targetColor: '#7B3F00', rationale: 'Espresso target' },
    exceptions: [],
    rationale: 'Espresso target',
  };
  const v3 = {
    ...v1,
    decisionId: 'dec_33333333-3333-4333-8333-333333333333',
    policyVersion: 3,
    priorPolicyVersion: 2,
    action: 'approve_scoped_exception' as const,
    exceptions: [
      {
        exceptionId: EXC_1_ID,
        ruleId: v1.rule!.ruleId,
        policyVersion: 3,
        allowedColor: '#315C8F',
        applicableRevisionIds: [REV_1],
        scope: {
          pageId: 'page_checkout',
          elementKey: 'page_checkout:#checkout-submit-btn',
          browserRole: 'button' as const,
          stateId: 'state_cart_default_v1',
          viewport: { width: 320, height: 640, deviceScaleFactor: 1 },
        },
        rationale: 'Allow blue CTA on mobile checkout.',
        approvedBy: 'local-designer',
        approvedAt: '2026-12-24T12:15:00.000Z',
      },
    ],
    rationale: 'Allow blue CTA on mobile checkout.',
  };

  await page.route(`**/api/projects/${PROJECT_ID}/intent/policy-decisions*`, (route) =>
    route.fulfill({
      json: {
        contractVersion: 'proofui.cta-intent/1.0.0',
        projectId: PROJECT_ID,
        latestVersion: 3,
        constraintsOptimization: false,
        versions: [v1, v2, v3],
      },
    }),
  );
  await page.route(`**/api/projects/${PROJECT_ID}/intent/evaluations?*`, (route) => {
    const pv = new URL(route.request().url()).searchParams.get('policyVersion');
    if (pv === '1') return route.fulfill({ json: makeEvalWithPolicy(fixtures, 1) });
    if (pv === '2') {
      const e = makeEvalWithPolicy(fixtures, 2);
      return route.fulfill({
        json: {
          ...e,
          viewports: e.viewports.map((vp) => ({
            ...vp,
            approved: vp.approved
              ? {
                  ...vp.approved,
                  targetColor: '#7B3F00',
                  outcome: 'policy_violation',
                  slotOutcomes: vp.approved.slotOutcomes.map((s) => ({
                    ...s,
                    outcome: 'policy_violation',
                  })),
                }
              : null,
          })),
        },
      });
    }
    if (pv === '3') return route.fulfill({ json: makeEvalWithPolicy(fixtures, 3, { mobileApprovedException: true }) });
    return route.fulfill({ json: fixtures.evalA });
  });

  // 1. Observed-only report + Markdown & JSON preview + real downloads
  await page.goto(`/intent?project=${PROJECT_ID}&revision=${REV_1}&captureSet=${SET_A}`);
  await page.getByTestId('generate-report-btn').click();
  let dialog = page.getByTestId('evaluation-report-dialog');
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('Observations Only (No Policy Selected)');
  await expect(dialog.getByTestId('report-policy-coverage')).toContainText('zero policy-violation claims');

  await dialog.getByRole('button', { name: 'Markdown', exact: true }).click();
  await expect(dialog.getByTestId('report-markdown-preview')).toContainText('observations-only');

  const mdDownloadPromise = page.waitForEvent('download');
  await dialog.getByTestId('export-report-markdown-btn').click();
  const mdDownload = await mdDownloadPromise;
  expect(mdDownload.suggestedFilename()).toContain('observed-only.md');

  await dialog.getByRole('button', { name: 'JSON', exact: true }).click();
  await expect(dialog.getByTestId('report-json-preview')).toContainText('"reportMode": "observations_only"');

  const jsonDownloadPromise = page.waitForEvent('download');
  await dialog.getByTestId('export-report-json-btn').click();
  const jsonDownload = await jsonDownloadPromise;
  expect(jsonDownload.suggestedFilename()).toContain('observed-only.json');

  await dialog.getByRole('button', { name: 'Close' }).click();

  // 2. Historic v1 selection (even though latest is v3)
  await page.getByRole('button', { name: 'Evaluate v1' }).click();
  await expect(page.getByTestId('approved-layer-1280x800@1')).toContainText('Conforms');
  await page.getByTestId('generate-report-btn').click();
  dialog = page.getByTestId('evaluation-report-dialog');
  await expect(dialog).toContainText('Policy v1 Evaluated');
  await expect(dialog.getByTestId('report-policy-coverage')).toContainText('v1 active');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // 3. v2 Color Violation
  await page.getByRole('button', { name: 'Evaluate v2' }).click();
  await page.getByTestId('generate-report-btn').click();
  await expect(dialog.getByTestId('report-violations-list')).toBeVisible();
  await expect(dialog.getByTestId('report-violations-list')).toContainText('#7B3F00');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // 4. v3 Scoped Exception
  await page.getByRole('button', { name: 'Evaluate v3' }).click();
  await page.getByTestId('generate-report-btn').click();
  await expect(dialog.getByTestId('report-exceptions-list')).toContainText('Allow blue CTA on mobile checkout.');
  await dialog.getByRole('button', { name: 'Close' }).click();

  // 5. Mobile 320px zero horizontal overflow with Generate Report + open dialog
  await page.setViewportSize({ width: 320, height: 640 });
  const pageOverflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(pageOverflow).toBeLessThanOrEqual(1);
  await page.getByTestId('generate-report-btn').click();
  await expect(dialog).toBeVisible();
  const dialogOverflow = await dialog.evaluate((el) => el.scrollWidth - el.clientWidth);
  expect(dialogOverflow).toBeLessThanOrEqual(1);
});

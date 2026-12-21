import { chromium, type Browser, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { capturePrimaryCta, type CtaRule } from '../capture';

const viewport = { width: 320, height: 640, deviceScaleFactor: 1 } as const;
const rule: CtaRule = {
  cohort: 'synthetic', role: 'button', names: ['Continue'], action: { kind: 'submit' },
};
const navRule: CtaRule = {
  cohort: 'synthetic', role: 'link', names: ['Next'], action: { kind: 'navigate', destination: '/next' },
};
const button = '<button id="cta">Continue</button>';
const pageHtml = (body: string) => `<main><form>${body}</form></main><style>button,a{background:#315c8f;color:white}</style>`;
const fixedCta = `<style>#cta{position:fixed;left:40px;top:80px;width:200px;height:60px;
  background:#315c8f;color:white;border:none}</style><main><form>${button}</form></main>`;
const multilineName = 'Confirm Test Reservation (No Payment)';
const multilineRule: CtaRule = { ...rule, names: [multilineName] };
const multilineCta = `<style>#cta{position:fixed;left:33px;top:80px;width:254px;height:58px;padding:10px 18px;
  border:0;background:#315c8f;color:white;font:600 15px/18px Arial}</style>
  <main><form><button id="cta">${multilineName}</button></form></main>`;

describe('deterministic CTA evidence in Chromium', () => {
  let browser: Browser;
  let page: Page;
  beforeAll(async () => { browser = await chromium.launch({ timeout: 5000 }); });
  beforeEach(async () => {
    page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
    await page.route('http://127.0.0.1:31999/start', r => r.fulfill({ contentType: 'text/html', body: pageHtml(button) }));
    await page.goto('http://127.0.0.1:31999/start');
  });
  afterEach(async () => { await page.context().close(); });
  afterAll(async () => { await browser?.close(); });
  const capture = (selected = rule, state = async () => 'ready', size = 5_000_000) =>
    capturePrimaryCta(page, selected, viewport, 'ready', state, size);

  it('measures a visible submission button with screenshot and does not change HTML/CSS', async () => {
    const before = await page.content();
    const result = await capture();
    expect(result).toMatchObject({
      evaluationStatus: 'verified', reason: null,
      element: { selector: '#cta', accessibleName: 'Continue' },
      classification: { browserRole: 'button', workflowAction: 'submit' },
      color: { computed: 'rgb(49, 92, 143)', normalized: '#315C8F' },
    });
    expect(result.png?.length).toBeGreaterThan(100);
    expect(await page.content()).toBe(before);
  });

  it('preserves navigation role and ignores a different prominent action', async () => {
    await page.setContent(pageHtml('<a id="secondary" href="/help">Next</a><a id="next" href="/next">Next</a>'));
    expect(await capture(navRule)).toMatchObject({
      evaluationStatus: 'verified', element: { selector: '#next' },
      classification: { browserRole: 'link', workflowAction: 'navigate' },
    });
  });

  it.each([
    ['ambiguity', button + '<button id="other">Continue</button>', 'needs_review', 'ambiguous_primary_cta'],
    ['duplicate identity', button + '<span id="cta"></span>', 'not_evaluated', 'element_unavailable'],
    ['missing identity', '<button>Continue</button>', 'not_evaluated', 'element_unavailable'],
    ['wrong name', '<button id="cta">Cancel</button>', 'not_evaluated', 'element_unavailable'],
    ['hidden', '<button id="cta" hidden>Continue</button>', 'not_evaluated', 'element_unavailable'],
    ['gradient', '<button id="cta" style="background-image:linear-gradient(red,blue)">Continue</button>', 'not_evaluated', 'unsupported_background'],
    ['transparent', '<button id="cta" style="background:transparent">Continue</button>', 'not_evaluated', 'unsupported_background'],
    ['unsupported color', '<button id="cta" style="background:color(display-p3 1 0 0)">Continue</button>', 'not_evaluated', 'unsupported_background'],
    ['overlay', button + '<div style="position:fixed;inset:0;background:#333;pointer-events:none"></div>', 'not_evaluated', 'unsupported_background'],
  ])('rejects %s', async (_, html, status, code) => {
    await page.setContent(pageHtml(html));
    expect(await capture()).toMatchObject({ evaluationStatus: status, reason: { code }, png: null });
  });

  it('rejects missing screenshots and oversized screenshots', async () => {
    vi.spyOn(page, 'screenshot').mockRejectedValueOnce(new Error('failed'));
    expect(await capture()).toMatchObject({ reason: { code: 'screenshot_missing' }, color: null, png: null });
    expect(await capture(rule, async () => 'ready', 1)).toMatchObject({
      reason: { code: 'screenshot_size_limit_exceeded' }, color: null, png: null,
    });
  });

  it('rejects undecodable or wrong-sized screenshot bytes', async () => {
    const screenshot = page.screenshot.bind(page);
    const stub = vi.spyOn(page, 'screenshot').mockResolvedValueOnce(Buffer.from('invalid image'));
    expect(await capture()).toMatchObject({
      evaluationStatus: 'not_evaluated', reason: { code: 'screenshot_missing' }, color: null, png: null,
    });
    stub.mockImplementationOnce(options => screenshot({ ...options, clip: { x: 0, y: 0, width: 128, height: 128 } }));
    expect(await capture()).toMatchObject({
      evaluationStatus: 'not_evaluated', reason: { code: 'capture_identity_mismatch' }, color: null, png: null,
    });
  });

  it('rejects the wrong state and viewport', async () => {
    expect(await capture(rule, async () => 'other')).toMatchObject({ reason: { code: 'state_unverified' } });
    await page.setViewportSize({ width: 390, height: 640 });
    expect(await capture()).toMatchObject({ reason: { code: 'capture_identity_mismatch' } });
  });

  it('rejects a state change or identical element replacement during screenshot', async () => {
    let state = 'ready';
    const screenshot = page.screenshot.bind(page);
    vi.spyOn(page, 'screenshot').mockImplementationOnce(async options => {
      const png = await screenshot(options);
      state = 'changed';
      return png;
    });
    expect(await capture(rule, async () => state)).toMatchObject({ reason: { code: 'state_unverified' }, png: null });
    vi.spyOn(page, 'screenshot').mockImplementationOnce(async options => {
      const png = await screenshot(options);
      await page.locator('#cta').evaluate(el => el.replaceWith(el.cloneNode(true)));
      return png;
    });
    expect(await capture()).toMatchObject({ reason: { code: 'capture_unstable' }, png: null });
  });

  it.each(['auto', 'none'])('rejects a partial overlay above the CTA centerline with pointer-events:%s', async pointerEvents => {
    await page.setContent(fixedCta);
    expect(await capture()).toMatchObject({ evaluationStatus: 'verified', color: { normalized: '#315C8F' } });

    await page.setContent(fixedCta + `<div style="position:fixed;z-index:10;left:40px;top:80px;
      width:200px;height:24px;background:red;pointer-events:${pointerEvents}"></div>`);
    expect(await capture()).toMatchObject({
      evaluationStatus: 'not_evaluated', reason: { code: 'unsupported_background' }, color: null, png: null,
    });
  });

  it('rejects a transient CSSOM color change present only in the actual screenshot', async () => {
    await page.setContent(fixedCta);
    const screenshot = page.screenshot.bind(page);
    const setFill = (color: string) => page.evaluate(value => {
      (document.styleSheets[0].cssRules[0] as CSSStyleRule).style.backgroundColor = value;
      return getComputedStyle(document.querySelector('#cta')!).backgroundColor;
    }, color);
    vi.spyOn(page, 'screenshot').mockImplementationOnce(async options => {
      expect(await setFill('red')).toBe('rgb(255, 0, 0)');
      try {
        return await screenshot(options);
      } finally {
        expect(await setFill('#315c8f')).toBe('rgb(49, 92, 143)');
      }
    });

    expect(await capture()).toMatchObject({
      evaluationStatus: 'not_evaluated',
      reason: { code: 'capture_unstable', detail: 'The captured PNG does not corroborate the measured CTA fill.' },
      color: null, png: null,
    });
  });

  it('verifies a stable multi-word CTA with a visible wrapped label', async () => {
    await page.setContent(multilineCta);
    const screenshot = vi.spyOn(page, 'screenshot');
    expect(await capture(multilineRule)).toMatchObject({
      evaluationStatus: 'verified', element: { accessibleName: multilineName }, color: { normalized: '#315C8F' },
    });
    expect(screenshot).toHaveBeenCalledTimes(2);
  });

  it.each([1, 2])('rejects temporary white paint that erases the wrapped label in frame %i', async changedFrame => {
    await page.setContent(multilineCta);
    const layers = await page.locator('#cta').evaluate(el => {
      const box = el.getBoundingClientRect();
      const range = document.createRange();
      range.selectNodeContents(el);
      return [...range.getClientRects()].map(line => {
        const x = Math.ceil(line.left - box.left);
        const y = Math.ceil(line.top - box.top);
        const width = Math.floor(line.right - box.left) - x;
        const height = Math.floor(line.bottom - box.top) - y;
        return `linear-gradient(white,white) ${x}px ${y}px / ${width}px ${height}px no-repeat`;
      });
    });
    expect(layers).toHaveLength(2);
    const screenshot = page.screenshot.bind(page);
    const setBackground = (background: string) => page.evaluate(value => {
      (document.styleSheets[0].cssRules[0] as CSSStyleRule).style.background = value;
      return getComputedStyle(document.querySelector('#cta')!).backgroundImage;
    }, background);
    const frames = vi.spyOn(page, 'screenshot');
    if (changedFrame === 2) frames.mockImplementationOnce(screenshot);
    frames.mockImplementationOnce(async options => {
      expect(await setBackground(layers.join(', ') + ' #315c8f')).toContain('linear-gradient');
      try {
        return await screenshot(options);
      } finally {
        expect(await setBackground('#315c8f')).toBe('none');
      }
    });

    const result = await capture(multilineRule);
    expect({ status: result.evaluationStatus, code: result.reason?.code, color: result.color, hasPng: !!result.png }).toEqual({
      status: 'not_evaluated', code: 'capture_unstable', color: null, hasPng: false,
    });
    expect(result.reason?.detail).toBe('The CTA pixels disagree between the two viewport PNGs.');
    expect(frames).toHaveBeenCalledTimes(2);
  });

  it('does not publish a valid first frame when the corroborating frame is missing', async () => {
    const screenshot = page.screenshot.bind(page);
    vi.spyOn(page, 'screenshot').mockImplementationOnce(screenshot).mockRejectedValueOnce(new Error('failed'));
    expect(await capture()).toMatchObject({
      evaluationStatus: 'not_evaluated', reason: { code: 'screenshot_missing' }, color: null, png: null,
    });
  });
});

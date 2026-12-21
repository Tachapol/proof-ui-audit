import type { Locator, Page } from 'playwright';
import type { z } from 'zod';
import type { CaptureViewport, CaptureReason, ClassificationSchema, ColorSchema, ElementSchema } from './contract';
import { checkScreenshotFill, type FillRegion } from './screenshot-fill';

export interface CtaRule {
  cohort: string;
  role: 'link' | 'button';
  names: readonly string[];
  action:
    | { kind: 'navigate'; destination: string }
    | { kind: 'submit'; formId?: string }
    | { kind: 'button_action' };
}

export interface CaptureMeasurement {
  evaluationStatus: 'verified' | 'needs_review' | 'not_evaluated';
  reason: CaptureReason | null;
  element: z.infer<typeof ElementSchema> | null;
  classification: z.infer<typeof ClassificationSchema> | null;
  color: z.infer<typeof ColorSchema> | null;
  png: Buffer | null;
}

export function unavailable(code: CaptureReason['code'], detail: string,
  measured?: Pick<CaptureMeasurement, 'element' | 'classification' | 'color'>,
): CaptureMeasurement {
  return {
    element: null, classification: null, color: null, ...measured,
    evaluationStatus: code === 'ambiguous_primary_cta' ? 'needs_review' : 'not_evaluated',
    reason: { code, detail }, png: null,
  };
}

export function normalizeBackground(value: string): string | null {
  const match = /^rgba?\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)(?:\s*,\s*(1(?:\.0+)?))?\s*\)$/.exec(value);
  if (!match || (value.startsWith('rgba') !== Boolean(match[4]))) return null;
  const channels = match.slice(1, 4).map(Number);
  return channels.every(n => n <= 255)
    ? '#' + channels.map(n => n.toString(16).padStart(2, '0').toUpperCase()).join('')
    : null;
}

async function candidate(page: Page, rule: CtaRule) {
  const found: { locator: Locator; name: string }[] = [];
  for (const name of new Set(rule.names)) {
    for (const locator of await page.getByRole(rule.role, { name, exact: true }).all()) {
      if (!await locator.isVisible() || !await locator.isEnabled()) continue;
      const actionMatches = await locator.evaluate((el, action) => {
        if (!el.closest('main,[role=main]') || el.closest('nav,header,footer,[aria-hidden=true]')) return false;
        if (action.kind === 'navigate') {
          if (!(el instanceof HTMLAnchorElement) || !el.hasAttribute('href') || el.hasAttribute('download') ||
              !['', '_self'].includes(el.target)) return false;
          const href = new URL(el.href);
          return href.origin === location.origin && href.pathname === action.destination;
        }
        if (!(el instanceof HTMLButtonElement)) return false;
        if (action.kind === 'button_action') return el.type === 'button';
        return el.type === 'submit' && !!el.form && (!action.formId || el.form.id === action.formId) &&
          !el.hasAttribute('formaction') && !el.hasAttribute('formtarget');
      }, rule.action);
      if (actionMatches) found.push({ locator, name });
    }
  }
  return found;
}

export async function capturePrimaryCta(
  page: Page,
  rule: CtaRule,
  viewport: CaptureViewport,
  expectedState: string,
  readState: () => Promise<string | null>,
  screenshotLimit: number,
): Promise<CaptureMeasurement> {
  const hasViewport = () => page.evaluate(v =>
    innerWidth === v.width && innerHeight === v.height && devicePixelRatio === v.deviceScaleFactor, viewport);
  if (!await hasViewport()) return unavailable('capture_identity_mismatch', 'The rendered viewport does not match the capture slot.');
  if (await readState() !== expectedState) return unavailable('state_unverified', 'The expected initial state was not verified.');

  const found = await candidate(page, rule);
  if (found.length > 1) return unavailable('ambiguous_primary_cta', `${found.length} visible controls match the declared role and action (${[...new Set(found.map(item => item.name))].join(', ')}).`);
  if (!found.length) return unavailable('element_unavailable', 'No visible control matched the declared role, name and action.');

  const { locator, name } = found[0];
  await locator.scrollIntoViewIfNeeded({ timeout: 2000 });
  const node = await locator.elementHandle({ timeout: 2000 });
  const sample = () => node.evaluate(el => {
    const { x, y, width, height } = el.getBoundingClientRect();
    const bounds = { x, y, width, height };
    const selector = el.id ? '#' + CSS.escape(el.id) : null;
    const identified = selector && document.querySelectorAll(selector).length === 1;
    const visible = el.isConnected && el.getClientRects().length === 1 && width > 0 && height > 0 &&
      x >= 0 && y >= 0 && x + width <= innerWidth && y + height <= innerHeight;
    const points = [0.25, 0.5, 0.75].map(f => ({ x: x + width * f, y: y + height * 0.5 }));
    const topmost = visible && points.every(p => el.contains(document.elementFromPoint(p.x, p.y)));
    const styles = getComputedStyle(el);
    const solidSemantics = styles.backgroundImage === 'none' &&
      styles.backgroundClip !== 'text' && styles.visibility === 'visible' &&
      ['::before', '::after'].every(pseudo => ['none', 'normal'].includes(getComputedStyle(el, pseudo).content));
    let effects = false;
    for (let ancestor: Element | null = el; ancestor; ancestor = ancestor.parentElement) {
      const style = getComputedStyle(ancestor);
      if (style.opacity !== '1' || style.filter !== 'none' || style.backdropFilter !== 'none' ||
          style.mixBlendMode !== 'normal' || style.clipPath !== 'none' ||
          style.transform !== 'none' || style.translate !== 'none' || style.rotate !== 'none' || style.scale !== 'none' ||
          style.zoom !== '1' ||
          (style.maskImage && style.maskImage !== 'none') || ancestor.getAnimations().some(a => a.playState === 'running')) {
        effects = true;
        break;
      }
    }
    // Consider every intersecting box, including overlaps outside the CTA's
    // centerline. Hit order helps where available. An overlapping non-hit-testable
    // box is conservatively unverified, since it can still paint above the CTA.
    const overlay = visible && [...document.querySelectorAll('body *')].some(other => {
      if (other.contains(el) || el.contains(other)) return false;
      const box = other.getBoundingClientRect();
      const left = Math.max(x, box.left);
      const right = Math.min(x + width, box.right);
      const top = Math.max(y, box.top);
      const bottom = Math.min(y + height, box.bottom);
      if (left >= right || top >= bottom) return false;
      const style = getComputedStyle(other);
      if (style.visibility !== 'visible' || style.opacity === '0') return false;
      if (style.pointerEvents === 'none') return true;
      const stack = document.elementsFromPoint((left + right) / 2, (top + bottom) / 2);
      const otherIndex = stack.indexOf(other);
      const ctaIndex = stack.findIndex(hit => el.contains(hit));
      return otherIndex !== -1 && (ctaIndex === -1 || otherIndex < ctaIndex);
    });

    let region: FillRegion | null = null;
    // This solid-fill proof supports native text labels. Nested markup can
    // paint arbitrary content and does not have a reliable text-only mask.
    if (visible && el.childElementCount === 0 && styles.textShadow === 'none') {
      const inset = (border: string) => Number.parseFloat(border) + 1;
      const right = x + width;
      const bottom = y + height;
      const interior = {
        left: x + inset(styles.borderLeftWidth), top: y + inset(styles.borderTopWidth),
        right: right - inset(styles.borderRightWidth), bottom: bottom - inset(styles.borderBottomWidth),
      };
      const radius = (value: string, size: number) => Number.parseFloat(value) * (value.endsWith('%') ? size / 100 : 1);
      const corner = (value: string, edgeX: number, edgeY: number, directionX: number, directionY: number) => {
        const [horizontal, vertical = horizontal] = value.split(' ');
        const endX = edgeX + directionX * (radius(horizontal, width) + 1);
        const endY = edgeY + directionY * (radius(vertical, height) + 1);
        return { left: Math.min(edgeX, endX), top: Math.min(edgeY, endY), right: Math.max(edgeX, endX), bottom: Math.max(edgeY, endY) };
      };
      const exclusions = [
        corner(styles.borderTopLeftRadius, x, y, 1, 1),
        corner(styles.borderTopRightRadius, right, y, -1, 1),
        corner(styles.borderBottomLeftRadius, x, bottom, 1, -1),
        corner(styles.borderBottomRightRadius, right, bottom, -1, -1),
      ];
      const range = document.createRange();
      const textBounds = [];
      for (const child of el.childNodes) {
        if (child.nodeType !== Node.TEXT_NODE) continue;
        range.selectNodeContents(child);
        for (const text of range.getClientRects()) {
          // Allow for glyph overhang and antialiasing around the text box.
          textBounds.push({ left: text.left - 2, top: text.top - 2, right: text.right + 2, bottom: text.bottom + 2 });
        }
      }
      region = { box: { left: x, top: y, right, bottom }, interior, exclusions, textBounds, boxArea: width * height };
    }
    return {
      selector: identified ? selector : null, bounds, visible,
      computed: styles.backgroundColor, textColor: styles.webkitTextFillColor,
      supported: solidSemantics && !effects, occluded: !topmost || overlay, region,
      resting: !el.matches(':hover,:focus-within'), scroll: [scrollX, scrollY],
    };
  });

  const monitor = await page.evaluateHandle(() => {
    let changed = false;
    const observer = new MutationObserver(() => { changed = true; });
    observer.observe(document, { attributes: true, subtree: true, childList: true, characterData: true });
    return { stop() {
      const unstable = changed || observer.takeRecords().length > 0;
      observer.disconnect();
      return unstable;
    } };
  });
  let navigated = false;
  const navigation = () => { navigated = true; };
  page.on('framenavigated', navigation);
  try {
    const url = page.url();
    const before = await sample();
    if (!before.selector || !before.visible) {
      return unavailable('element_unavailable', 'CTA lacks a unique ID or a fully visible viewport box.');
    }
    if (!before.resting) return unavailable('state_unverified', 'CTA is hovered or focused.');
    const element = { key: before.selector, selector: before.selector, accessibleName: name, bounds: before.bounds };
    const classification = {
      cohort: rule.cohort, method: 'semantic_context' as const, version: 1 as const,
      browserRole: rule.role, workflowAction: rule.action.kind,
      basis: 'Unique enabled control in main content matching the declared accessible name, role and native action.',
    };
    const identity = { element, classification, color: null };
    if (before.occluded) return unavailable('unsupported_background', 'The CTA is obscured or its paint order could not be verified.', identity);
    const normalized = before.supported ? normalizeBackground(before.computed) : null;
    const textColor = normalizeBackground(before.textColor);
    const color = { property: 'background-color' as const, computed: before.computed, normalized };
    if (!normalized || !textColor || !before.region) {
      return unavailable('unsupported_background', 'A supported opaque solid sRGB fill region could not be established.', {
        ...identity, color: { ...color, normalized: null },
      });
    }

    const takeScreenshot = async (): Promise<Buffer | CaptureMeasurement> => {
      const frame = await page.screenshot({ type: 'png', fullPage: false, animations: 'allow', caret: 'initial', timeout: 5000 })
        .catch(() => null);
      if (!frame?.length) return unavailable('screenshot_missing', 'Chromium did not return a nonempty viewport PNG.', identity);
      if (frame.length > screenshotLimit) return unavailable('screenshot_size_limit_exceeded', 'A viewport PNG exceeds the configured byte limit.', identity);
      return frame;
    };
    const verifyState = async () => {
      if (page.url() !== url || navigated) return unavailable('capture_unstable', 'Navigation changed during capture.', identity);
      if (!await hasViewport()) return unavailable('capture_identity_mismatch', 'The viewport disagrees with the capture slot.', identity);
      if (await readState() !== expectedState) return unavailable('state_unverified', 'The declared state changed during capture.', identity);
      if (JSON.stringify(before) !== JSON.stringify(await sample())) {
        return unavailable('capture_unstable', 'CTA identity, geometry or computed style changed during capture.', identity);
      }
      return null;
    };

    const png = await takeScreenshot();
    if (!Buffer.isBuffer(png)) return png;
    const betweenFrames = await verifyState();
    if (betweenFrames) return betweenFrames;
    const reference = await takeScreenshot();
    if (!Buffer.isBuffer(reference)) return reference;
    const fill = await checkScreenshotFill(page, png, reference, viewport, before.region, normalized, textColor)
      .catch(() => 'decode_failed' as const);
    if (fill === 'viewport_mismatch') return unavailable('capture_identity_mismatch', 'The PNG dimensions disagree with the capture slot.', identity);
    const afterFrames = await verifyState();
    if (afterFrames) return afterFrames;
    const afterCandidates = await candidate(page, rule);
    const sameNode = afterCandidates.length === 1 && afterCandidates[0].name === name &&
      await afterCandidates[0].locator.evaluate((el, original) => el === original, node);
    if (!sameNode || navigated || await monitor.evaluate(m => m.stop())) {
      return unavailable('capture_unstable', 'CTA identity, DOM, geometry or computed style changed during capture.', identity);
    }
    if (fill === 'decode_failed') return unavailable('screenshot_missing', 'Chromium could not decode the captured viewport PNG.', identity);
    if (fill === 'insufficient_fill') return unavailable('unsupported_background', 'Too little of the CTA has a verifiable fill region in the captured PNG.', identity);
    if (fill === 'fill_mismatch') {
      return unavailable('capture_unstable', 'The captured PNG does not corroborate the measured CTA fill.', identity);
    }
    if (fill === 'frame_mismatch') {
      return unavailable('capture_unstable', 'The CTA pixels disagree between the two viewport PNGs.', identity);
    }
    return { ...identity, color, evaluationStatus: 'verified', reason: null, png };
  } finally {
    page.off('framenavigated', navigation);
    await monitor.evaluate(m => m.stop()).catch(() => {});
    await monitor.dispose().catch(() => {});
    await node.dispose().catch(() => {});
  }
}

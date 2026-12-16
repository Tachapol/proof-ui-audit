import * as cheerio from 'cheerio';

export interface LockedHtmlAssets {
  svgs: Map<string, string>;
  dataUris: Map<string, string>;
}

export interface ContentLossMetrics {
  beforeWords: number;
  afterWords: number;
  beforeInteractive: number;
  afterInteractive: number;
  beforeHeadings: number;
  afterHeadings: number;
  beforeForms: number;
  afterForms: number;
}

export interface ContentLossGuardResult {
  passed: boolean;
  reason?: string;
  metrics: ContentLossMetrics;
}

const DATA_BASE64_URI_RE =
  /data:(?:image|font|application)\/[a-zA-Z0-9.+-]+(?:;charset=[^;,\s"')]+)?;base64,[A-Za-z0-9+/=]+/g;
const DATA_SVG_INLINE_URI_RE = /data:image\/svg\+xml,[^"'\s)]+/gi;
const SVG_ELEMENT_RE = /<svg\b([^>]*)>[\s\S]*?<\/svg>/gi;
const BRAND_OR_LOGO_ATTR_RE = /(?:class|id|aria-label)\s*=\s*(?:"[^"]*\b(?:logo|brand)\b[^"]*"|'[^']*\b(?:logo|brand)\b[^']*')/i;

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function lockHtmlAssets(html: string): {
  maskedHtml: string;
  assets: LockedHtmlAssets;
} {
  const svgs = new Map<string, string>();
  const dataUris = new Map<string, string>();

  let dataIndex = 0;
  let maskedHtml = html.replace(DATA_BASE64_URI_RE, (match) => {
    if (match.length < 120) return match;
    const prefix = match.startsWith('data:image/') ? '__PROOFUI_IMG_DATA_' : '__PROOFUI_ASSET_DATA_';
    const token = `${prefix}${dataIndex++}__`;
    dataUris.set(token, match);
    return token;
  });

  maskedHtml = maskedHtml.replace(DATA_SVG_INLINE_URI_RE, (match) => {
    if (match.length < 120) return match;
    const token = `__PROOFUI_IMG_DATA_${dataIndex++}__`;
    dataUris.set(token, match);
    return token;
  });

  let svgIndex = 0;
  maskedHtml = maskedHtml.replace(SVG_ELEMENT_RE, (match, openAttrs: string) => {
    const isBrandOrLogo = BRAND_OR_LOGO_ATTR_RE.test(openAttrs || '');
    if (match.length < 120 && !isBrandOrLogo) {
      return match;
    }
    const token = `__PROOFUI_SVG_${svgIndex++}__`;
    svgs.set(token, match);
    return `<svg data-proofui-asset="${token}"></svg>`;
  });

  return {
    maskedHtml,
    assets: { svgs, dataUris },
  };
}

export function prepareRedesignSourceHtml(maskedHtml: string, maxChars = 80000): string {
  const cleaned = maskedHtml
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  if (cleaned.length <= maxChars) {
    return cleaned;
  }

  const bodyMatch = /<body\b/i.exec(cleaned);
  if (!bodyMatch || bodyMatch.index <= 0) {
    return cleaned.slice(0, maxChars);
  }

  const headPart = cleaned.slice(0, bodyMatch.index);
  const bodyPart = cleaned.slice(bodyMatch.index);
  const reserveHead = Math.min(headPart.length, Math.min(6000, Math.floor(maxChars * 0.25)));
  const bodyBudget = Math.min(bodyPart.length, Math.max(0, maxChars - reserveHead));
  const rawHeadBudget = Math.max(0, maxChars - bodyBudget);

  if (headPart.length <= rawHeadBudget) {
    return `${headPart}${bodyPart.slice(0, bodyBudget)}`;
  }

  const suffix = '\n</style>\n</head>\n';
  const sliceLen = Math.max(0, rawHeadBudget - suffix.length);
  let trimmedHead = headPart.slice(0, sliceLen);
  const lastOpenStyle = trimmedHead.lastIndexOf('<style');
  const lastCloseStyle = trimmedHead.lastIndexOf('</style>');
  if (lastOpenStyle > lastCloseStyle) {
    trimmedHead += '\n</style>';
  }
  if (!/<\/head>/i.test(trimmedHead) && /<head\b/i.test(trimmedHead)) {
    trimmedHead += '\n</head>\n';
  }
  return `${trimmedHead}${bodyPart.slice(0, bodyBudget)}`;
}

export function restoreHtmlAssets(html: string, assets: LockedHtmlAssets): string {
  let restored = html;

  for (const [token, originalSvg] of assets.svgs.entries()) {
    const escaped = escapeRegex(token);
    const svgPlaceholderRe = new RegExp(
      `<svg\\b[^>]*data-proofui-asset=["']${escaped}["'][^>]*>(?:[\\s\\S]*?<\\/svg>)?`,
      'gi'
    );
    restored = restored.replace(svgPlaceholderRe, () => originalSvg);
    const bareTokenRe = new RegExp(escaped, 'g');
    restored = restored.replace(bareTokenRe, () => originalSvg);
  }

  for (const [token, originalDataUri] of assets.dataUris.entries()) {
    const bareTokenRe = new RegExp(escapeRegex(token), 'g');
    restored = restored.replace(bareTokenRe, () => originalDataUri);
  }

  return restored;
}

function measureDocumentContent(html: string): {
  words: number;
  interactive: number;
  headings: number;
  forms: number;
} {
  const $ = cheerio.load(html);
  const interactive = $('a[href], button, input:not([type="hidden"]), select, textarea').length;
  const headings = $('h1, h2, h3').length;
  const forms = $('form').length;

  const $body = $('body').clone();
  $body.find('script, style, noscript, template').remove();
  let text = $body.text().replace(/\s+/g, ' ').trim();

  if (!text) {
    const $root = $.root().clone();
    $root.find('script, style, noscript, template').remove();
    text = $root.text().replace(/\s+/g, ' ').trim();
  }

  const words = text ? text.split(/\s+/).filter(Boolean).length : 0;

  return { words, interactive, headings, forms };
}

export function runContentLossGuard(
  beforeHtml: string,
  afterHtml: string
): ContentLossGuardResult {
  const before = measureDocumentContent(beforeHtml);
  const after = measureDocumentContent(afterHtml);

  const metrics: ContentLossMetrics = {
    beforeWords: before.words,
    afterWords: after.words,
    beforeInteractive: before.interactive,
    afterInteractive: after.interactive,
    beforeHeadings: before.headings,
    afterHeadings: after.headings,
    beforeForms: before.forms,
    afterForms: after.forms,
  };

  if (before.words >= 40 && after.words < Math.floor(before.words * 0.55)) {
    const dropPct = Math.round(((before.words - after.words) / before.words) * 100);
    return {
      passed: false,
      reason: `Content-Loss Guard: visible text dropped by ${dropPct}% (${before.words} -> ${after.words} words).`,
      metrics,
    };
  }

  if (before.interactive >= 6 && after.interactive < Math.floor(before.interactive * 0.5)) {
    return {
      passed: false,
      reason: `Content-Loss Guard: interactive controls dropped from ${before.interactive} to ${after.interactive}.`,
      metrics,
    };
  }

  if (before.forms >= 1 && after.forms === 0) {
    return {
      passed: false,
      reason: `Content-Loss Guard: ${before.forms} form(s) removed from the page.`,
      metrics,
    };
  }

  if (before.headings >= 2 && after.headings === 0) {
    return {
      passed: false,
      reason: `Content-Loss Guard: all ${before.headings} headings were removed.`,
      metrics,
    };
  }

  return { passed: true, metrics };
}

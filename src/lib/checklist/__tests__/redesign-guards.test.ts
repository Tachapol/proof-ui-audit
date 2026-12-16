import { describe, expect, it } from 'vitest';
import {
  lockHtmlAssets,
  prepareRedesignSourceHtml,
  restoreHtmlAssets,
  runContentLossGuard,
} from '../redesign-guards';

describe('lockHtmlAssets & restoreHtmlAssets', () => {
  it('masks brand/logo SVGs, long SVGs, and long base64 data URIs and restores them verbatim', () => {
    const brandSvg = '<svg class="brand-logo" viewBox="0 0 24 24"><path d="M0 0h24v24H0z"/></svg>';
    const longSvg = `<svg viewBox="0 0 100 100"><text>$& $1</text><path d="${'M10 10 L20 20 '.repeat(10)}"/></svg>`;
    const iconSvg = '<svg viewBox="0 0 16 16"><circle cx="8" cy="8" r="4"/></svg>';
    const longDataUri = `data:image/png;base64,${'ABCD1234'.repeat(20)}`;

    const html = `
      <html>
        <body>
          <header>${brandSvg}<span>Brand</span></header>
          <main>${longSvg}${iconSvg}<img src="${longDataUri}" alt="Hero" /></main>
        </body>
      </html>
    `;

    const { maskedHtml, assets } = lockHtmlAssets(html);

    expect(assets.svgs.size).toBe(2);
    expect(assets.dataUris.size).toBe(1);
    expect(maskedHtml).toContain('<svg data-proofui-asset="__PROOFUI_SVG_0__"></svg>');
    expect(maskedHtml).toContain('<svg data-proofui-asset="__PROOFUI_SVG_1__"></svg>');
    expect(maskedHtml).toContain('__PROOFUI_IMG_DATA_0__');
    // Short non-brand icon stays inline
    expect(maskedHtml).toContain(iconSvg);
    expect(maskedHtml).not.toContain(longDataUri);

    // Simulate AI adding class/width attributes onto placeholder SVG tag
    const aiModifiedHtml = maskedHtml.replace(
      '<svg data-proofui-asset="__PROOFUI_SVG_0__"></svg>',
      '<svg class="h-8 w-8" data-proofui-asset="__PROOFUI_SVG_0__" aria-hidden="true"></svg>'
    );

    const restored = restoreHtmlAssets(aiModifiedHtml, assets);
    expect(restored).toContain(brandSvg);
    expect(restored).toContain(longSvg);
    expect(restored).toContain('$& $1');
    expect(restored).toContain(longDataUri);
    expect(restored).not.toContain('__PROOFUI_SVG_0__');
    expect(restored).not.toContain('__PROOFUI_IMG_DATA_0__');
  });

  it('masks and restores font/application base64 URIs and long inline SVG data URIs', () => {
    const fontUri = `data:font/woff2;base64,${'QUJDREVGR0g'.repeat(16)}`;
    const appFontUri = `data:application/font-woff;base64,${'MTIzNDU2Nzg'.repeat(16)}`;
    const svgDataUri = `data:image/svg+xml,%3Csvg%20xmlns%3D%22http://www.w3.org/2000/svg%22%3E${'%3Ccircle%20cx%3D%225%22%20cy%3D%225%22%20r%3D%224%22/%3E'.repeat(4)}%3C/svg%3E`;
    const html = `
      <html>
        <head>
          <style>
            @font-face { font-family: 'CustomA'; src: url("${fontUri}"); }
            @font-face { font-family: 'CustomB'; src: url('${appFontUri}'); }
          </style>
        </head>
        <body><img src="${svgDataUri}" alt="Badge" /></body>
      </html>
    `;

    const { maskedHtml, assets } = lockHtmlAssets(html);
    expect(maskedHtml).toContain('__PROOFUI_ASSET_DATA_0__');
    expect(maskedHtml).toContain('__PROOFUI_ASSET_DATA_1__');
    expect(maskedHtml).toContain('__PROOFUI_IMG_DATA_2__');
    expect(maskedHtml).not.toContain(fontUri);
    expect(maskedHtml).not.toContain(appFontUri);
    expect(maskedHtml).not.toContain(svgDataUri);

    const restored = restoreHtmlAssets(maskedHtml, assets);
    expect(restored).toContain(fontUri);
    expect(restored).toContain(appFontUri);
    expect(restored).toContain(svgDataUri);
  });

  it('prepareRedesignSourceHtml strips scripts/comments and trims oversized head to preserve body', () => {
    const giantCss = `.rule { color: red; }\n`.repeat(500);
    const html = `
      <!DOCTYPE html>
      <html>
        <head>
          <!-- SingleFile comment -->
          <style>${giantCss}</style>
          <script>window.__cookieBanner = function() { console.log("heavy"); };</script>
        </head>
        <body>
          <main>
            <h1>Toronto Cupcake</h1>
            <img src="__PROOFUI_IMG_DATA_0__" alt="Cupcake Box" />
          </main>
        </body>
      </html>
    `;

    const prepared = prepareRedesignSourceHtml(html, 1500);
    expect(prepared.length).toBeLessThanOrEqual(1500);
    expect(prepared).not.toContain('<script');
    expect(prepared).not.toContain('SingleFile comment');
    expect(prepared).toContain('<h1>Toronto Cupcake</h1>');
    expect(prepared).toContain('__PROOFUI_IMG_DATA_0__');
  });
});

describe('runContentLossGuard', () => {
  const richBeforeHtml = `
    <html>
      <body>
        <header>
          <nav>
            <a href="/home">Home</a>
            <a href="/stays">Stays</a>
            <a href="/flights">Flights</a>
            <a href="/cars">Cars</a>
          </nav>
        </header>
        <main>
          <h1>Find your next stay in Tokyo</h1>
          <h2>Popular districts</h2>
          <form action="/search">
            <input type="text" name="q" />
            <button type="submit">Search</button>
          </form>
          <p>
            Compare hotels, guesthouses, and boutique stays across Shinjuku, Shibuya, Ginza, and Asakusa with flexible cancellation, transparent taxes and fees, verified guest reviews, neighborhood transit details, and curated seasonal offers for every type of traveler visiting Japan this year.
          </p>
        </main>
      </body>
    </html>
  `;

  it('passes when content, headings, forms, and interactive controls are preserved', () => {
    const afterHtml = richBeforeHtml.replace('Find your next stay in Tokyo', 'Discover top stays across Tokyo');
    const res = runContentLossGuard(richBeforeHtml, afterHtml);
    expect(res.passed).toBe(true);
    expect(res.reason).toBeUndefined();
  });

  it('rejects when visible text drops sharply', () => {
    const truncatedHtml = `
      <html>
        <body>
          <nav>
            <a href="/home">Home</a>
            <a href="/stays">Stays</a>
            <a href="/flights">Flights</a>
            <a href="/cars">Cars</a>
          </nav>
          <h1>Find your next stay in Tokyo</h1>
          <h2>Popular districts</h2>
          <form action="/search"><input type="text" name="q" /><button type="submit">Search</button></form>
          <p>Short text only.</p>
        </body>
      </html>
    `;
    const res = runContentLossGuard(richBeforeHtml, truncatedHtml);
    expect(res.passed).toBe(false);
    expect(res.reason).toContain('visible text dropped');
  });

  it('rejects when interactive controls drop below half', () => {
    const strippedControls = `
      <html>
        <body>
          <h1>Find your next stay in Tokyo</h1>
          <h2>Popular districts</h2>
          <form action="/search"><button type="submit">Search</button></form>
          <p>
            Compare hotels, guesthouses, and boutique stays across Shinjuku, Shibuya, Ginza, and Asakusa with flexible cancellation, transparent taxes and fees, verified guest reviews, neighborhood transit details, and curated seasonal offers for every type of traveler visiting Japan this year.
          </p>
        </body>
      </html>
    `;
    const res = runContentLossGuard(richBeforeHtml, strippedControls);
    expect(res.passed).toBe(false);
    expect(res.reason).toContain('interactive controls dropped');
  });

  it('rejects when forms are removed', () => {
    const noForm = richBeforeHtml
      .replace('<form action="/search">', '<div>')
      .replace('</form>', '</div>');
    const res = runContentLossGuard(richBeforeHtml, noForm);
    expect(res.passed).toBe(false);
    expect(res.reason).toContain('form(s) removed');
  });

  it('rejects when all headings are removed', () => {
    const noHeadings = richBeforeHtml
      .replace('<h1>Find your next stay in Tokyo</h1>', '<p>Find your next stay in Tokyo</p>')
      .replace('<h2>Popular districts</h2>', '<p>Popular districts</p>');
    const res = runContentLossGuard(richBeforeHtml, noHeadings);
    expect(res.passed).toBe(false);
    expect(res.reason).toContain('headings were removed');
  });
});

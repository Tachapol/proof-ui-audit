/**
 * Formats an HTML filename or HTML source into a human-readable page header
 * for designer-facing views, avoiding raw `.html` filenames in headings.
 */
export function formatPageDisplayTitle(pageName: string, html?: string): string {
  if (html) {
    const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
    if (titleMatch?.[1]) {
      const cleaned = titleMatch[1]
        .replace(/\s+/g, ' ')
        .replace(/&amp;/gi, '&')
        .replace(/&ndash;/gi, '–')
        .replace(/&mdash;/gi, '—')
        .trim();
      const withoutSiteSuffix = cleaned
        .replace(/\s+(?:-|–|—|\||·)\s+[^-|–—|·]{1,35}$/, '')
        .trim();
      const finalTitle = withoutSiteSuffix.length >= 3 ? withoutSiteSuffix : cleaned;
      if (
        finalTitle.length > 0 &&
        finalTitle.length <= 60 &&
        !/^(document|untitled|page)$/i.test(finalTitle)
      ) {
        return finalTitle;
      }
    }
  }

  const base = (pageName.split('/').pop() || pageName).replace(/\.html?$/i, '').trim();
  if (!base || /^index$/i.test(base)) return 'Home Page';
  if (/^untitled$/i.test(base)) return 'Untitled Page';

  return base
    .replace(/[-_]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

/**
 * Formats stored project names that may still contain `.html` suffixes.
 */
export function formatProjectDisplayName(name: string): string {
  return name.replace(/\b([a-z0-9_-]+)\.html?\b/gi, (_, stem: string) =>
    formatPageDisplayTitle(stem)
  );
}

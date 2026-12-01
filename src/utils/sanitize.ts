import DOMPurify from 'dompurify';

/**
 * Fallback sanitizer used only if invoked in a headless Node context without DOM.
 * In browser and jsdom environments, DOMPurify is always used.
 */
function fallbackStripUnsafe(markup: string): string {
  return markup
    .replace(/<(script|iframe|object|embed|foreignObject|style)\b[^>]*>[\s\S]*?<\/\1>/gi, '')
    .replace(/<(script|iframe|object|embed|foreignObject|style)\b[^>]*\/?>/gi, '')
    .replace(/\s+on[a-z]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:href|xlink:href|src)\s*=\s*(?:"[^"]*javascript:[^"]*"|'[^']*javascript:[^']*'|javascript:[^\s>]+)/gi, '');
}

function canUseDomPurify(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof DOMPurify !== 'undefined' &&
    typeof DOMPurify.sanitize === 'function'
  );
}

/**
 * Sanitizes untrusted HTML from Jupyter `text/html` MIME outputs (e.g., pandas DataFrames)
 * while stripping scripts, iframes, inline event handlers, and dangerous URIs.
 */
export function sanitizeHtmlOutput(html: string): string {
  if (!html) return '';
  if (!canUseDomPurify()) {
    return fallbackStripUnsafe(html);
  }
  return DOMPurify.sanitize(html, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: [
      'script',
      'iframe',
      'object',
      'embed',
      'form',
      'input',
      'textarea',
      'button',
      'meta',
      'link',
      'base',
      'style',
    ],
  });
}

/**
 * Sanitizes user-authored or reactive parametric SVG markup.
 * Preserves pure vector primitives, text labels, and filters while stripping scripts,
 * foreignObject, event handlers (including SMIL `onbegin`/`onend`), and `javascript:` links.
 */
export function sanitizeSvgOutput(rawSvg: string): string {
  const trimmed = rawSvg.trim();
  if (!trimmed) return '';
  if (!canUseDomPurify()) {
    return fallbackStripUnsafe(trimmed);
  }
  return DOMPurify.sanitize(trimmed, {
    USE_PROFILES: { svg: true, svgFilters: true },
    FORBID_TAGS: ['script', 'iframe', 'object', 'embed', 'foreignObject'],
    ADD_ATTR: ['viewBox', 'preserveAspectRatio', 'xmlns', 'xmlns:xlink'],
  });
}

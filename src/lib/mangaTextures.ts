/**
 * Shared Dark Manga / Film-Noir Ink SVG texture & gradient definitions.
 * Injected once into any SVG so models can use rich screentone, cross-hatching,
 * brick, wood, and volumetric light cones without spending output tokens redefining them.
 */
export const MANGA_SHARED_DEFS = `
  <pattern id="dw-hatch" width="12" height="12" patternUnits="userSpaceOnUse" patternTransform="rotate(35)">
    <line x1="0" y1="0" x2="0" y2="12" stroke="#060709" stroke-width="2.2" />
  </pattern>
  <pattern id="dw-cross" width="14" height="14" patternUnits="userSpaceOnUse">
    <path d="M0 14 L14 0 M-3 3 L3 -3 M11 17 L17 11" stroke="#060709" stroke-width="1.8" />
    <path d="M0 0 L14 14 M11 -3 L17 3 M-3 11 L3 17" stroke="#060709" stroke-width="1.3" opacity="0.72" />
  </pattern>
  <pattern id="dw-halftone" width="8" height="8" patternUnits="userSpaceOnUse">
    <circle cx="2" cy="2" r="1.4" fill="#060709" opacity="0.58" />
    <circle cx="6" cy="6" r="1.4" fill="#060709" opacity="0.58" />
  </pattern>
  <pattern id="dw-brick" width="72" height="36" patternUnits="userSpaceOnUse">
    <rect width="72" height="36" fill="#15171d" />
    <path d="M0 18 H72 M0 36 H72 M36 0 V18 M0 18 V36 M72 18 V36" stroke="#060709" stroke-width="2.5" />
  </pattern>
  <pattern id="dw-wood" width="120" height="24" patternUnits="userSpaceOnUse">
    <rect width="120" height="24" fill="#191616" />
    <path d="M0 6 Q35 2 70 7 T120 5" fill="none" stroke="#060709" stroke-width="1.8" />
    <path d="M0 16 Q45 20 90 15 T120 17" fill="none" stroke="#060709" stroke-width="1.4" />
  </pattern>
  <radialGradient id="dw-red-cone" cx="50%" cy="14%" r="68%">
    <stop offset="0%" stop-color="#e11d48" stop-opacity="0.58" />
    <stop offset="40%" stop-color="#9e1120" stop-opacity="0.24" />
    <stop offset="100%" stop-color="#060709" stop-opacity="0" />
  </radialGradient>
  <radialGradient id="dw-warm-cone" cx="50%" cy="18%" r="70%">
    <stop offset="0%" stop-color="#eae3d2" stop-opacity="0.68" />
    <stop offset="30%" stop-color="#cfa045" stop-opacity="0.32" />
    <stop offset="100%" stop-color="#060709" stop-opacity="0" />
  </radialGradient>
  <radialGradient id="dw-cold-glow" cx="50%" cy="50%" r="58%">
    <stop offset="0%" stop-color="#8ea3b8" stop-opacity="0.42" />
    <stop offset="55%" stop-color="#8ea3b8" stop-opacity="0.10" />
    <stop offset="100%" stop-color="#060709" stop-opacity="0" />
  </radialGradient>
`;

/**
 * Strips any model-redeclared `dw-*` patterns/gradients so the canonical shared
 * Dorawave textures and light cones can never be silently overwritten (e.g. turning
 * `dw-red-cone` into blue).
 */
export function stripDuplicateDwDefs(svgCode: string): string {
  return svgCode.replace(
    /<(pattern|radialGradient|linearGradient)\b[^>]*\bid\s*=\s*["']dw-[^"']+["'][^>]*>(?:[\s\S]*?<\/\1>|\s*)/gi,
    ''
  );
}

/**
 * Ensures an SVG string contains the shared `dw-*` Ink-Noir texture definitions
 * inside its `<defs>` block (creating `<defs>` if absent) without duplicating
 * or letting the model overwrite them.
 */
export function ensureMangaSharedDefs(svgCode: string): string {
  const trimmed = svgCode.trim();
  if (!trimmed || !trimmed.includes('<svg')) return svgCode;

  // Always strip model-redeclared dw-* defs first, then inject canonical shared defs once
  const cleaned = stripDuplicateDwDefs(trimmed);
  if (/<defs\b[^>]*>/i.test(cleaned)) {
    return cleaned.replace(/<defs\b[^>]*>/i, (match) => `${match}${MANGA_SHARED_DEFS}`);
  }
  return cleaned.replace(/<svg\b[^>]*>/i, (match) => `${match}<defs>${MANGA_SHARED_DEFS}</defs>`);
}

/**
 * Injects shared defs directly into a parsed SVGSVGElement DOM node (used for export & live preview).
 */
export function ensureMangaDefsOnElement(svgEl: SVGSVGElement): void {
  if (svgEl.querySelector('#dw-halftone')) return;
  let defs = svgEl.querySelector('defs');
  if (!defs) {
    defs = document.createElementNS('http://www.w3.org/2000/svg', 'defs');
    svgEl.insertBefore(defs, svgEl.firstChild);
  }
  defs.insertAdjacentHTML('afterbegin', MANGA_SHARED_DEFS);
}

/**
 * Namespaces every `id` declared inside `<defs>...</defs>` (except `dw-*` and IDs
 * already prefixed) and rewrites its `url(#...)`, `href="#..."`, and `xlink:href="#..."`
 * references across the SVG so multiple inline SVGs on the same page never hijack
 * each other's gradients or patterns.
 */
export function scopeSvgDefsIds(svg: string, rawPrefix: string): string {
  if (!svg || !svg.includes('<defs')) return svg;
  const prefix =
    rawPrefix
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'svg';

  const ids = new Set<string>();
  const defsRe = /<defs\b[^>]*>([\s\S]*?)<\/defs>/gi;
  let defsMatch: RegExpExecArray | null;
  while ((defsMatch = defsRe.exec(svg)) !== null) {
    const idRe = /\bid\s*=\s*["']([^"']+)["']/gi;
    let idMatch: RegExpExecArray | null;
    while ((idMatch = idRe.exec(defsMatch[1])) !== null) {
      const id = idMatch[1].trim();
      if (!id || id.startsWith('dw-') || id.startsWith(`${prefix}-`)) continue;
      ids.add(id);
    }
  }

  if (ids.size === 0 && !/<style\b/i.test(svg)) return svg;

  let out = svg;
  if (ids.size > 0) {
    const sortedIds = Array.from(ids).sort((a, b) => b.length - a.length);
    for (const oldId of sortedIds) {
      const escaped = oldId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const newId = `${prefix}-${oldId}`;
      out = out.replace(new RegExp(`\\bid\\s*=\\s*(["'])${escaped}\\1`, 'g'), (_m, q) => `id=${q}${newId}${q}`);
      out = out.replace(
        new RegExp(`url\\(\\s*(["']?)#${escaped}\\1\\s*\\)`, 'g'),
        (_m, q) => `url(${q}#${newId}${q})`
      );
      out = out.replace(
        new RegExp(`(\\b(?:xlink:)?href\\s*=\\s*)(["'])#${escaped}\\2`, 'g'),
        (_m, attr, q) => `${attr}${q}#${newId}${q}`
      );
    }
  }

  // Also scope any inline <style> rules to this SVG only so selectors like `path, circle { stroke: ... }`
  // never leak onto sibling inline SVGs on the same page.
  if (/<style\b[^>]*>[\s\S]*?<\/style>/i.test(out)) {
    const scopeAttr = `data-dw-scope="${prefix}"`;
    if (!/data-dw-scope\s*=/.test(out)) {
      out = out.replace(/<svg\b/i, `<svg ${scopeAttr}`);
    }
    const scopeSel = `[data-dw-scope="${prefix}"]`;
    out = out.replace(/<style\b([^>]*)>([\s\S]*?)<\/style>/gi, (_m, attrs, css) => {
      const scopedCss = String(css).replace(/([^{}@]+)\{/g, (_rm, selectorGroup: string) => {
        const trimmed = selectorGroup.trim();
        if (!trimmed || trimmed.startsWith(scopeSel)) return `${selectorGroup}{`;
        const prefixed = trimmed
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
          .map((s) => (s.startsWith(scopeSel) ? s : `${scopeSel} ${s}`))
          .join(', ');
        return `${prefixed} {`;
      });
      return `<style${attrs}>${scopedCss}</style>`;
    });
  }

  return out;
}

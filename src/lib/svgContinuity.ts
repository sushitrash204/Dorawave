import type {
  EntityDefinition,
  KeyframeAnimTrack,
  MotionStyleSignature,
  ProjectSvgAssets,
  SceneAmbience,
  SceneItem,
  SvgAssetSnippet,
} from '@/types/project';

export const DEFAULT_PROMPT_CHAR_BUDGET = 0; // 0 = full untrimmed SVG snippets (comments/defs/whitespace cleaned only)
export const OPENCODE_PROMPT_CHAR_BUDGET = 4200;

export interface SmartContinuitySummary {
  reusedCharacters: string[];
  newCharacters: string[];
  absentCharacters: string[];
  reusedLocations: string[];
  newLocations: string[];
  reusedProps: string[];
  newProps: string[];
  hasMotionSignature: boolean;
  totalChars: number;
  approxTokens: number;
  budget: number;
}

export interface SmartContinuityContext {
  promptBlock: string;
  expectedCharacterIds: string[];
  newCharacterIds: string[];
  absentCharacterIds: string[];
  expectedLocationKeys: string[];
  expectedRigIds: string[];
  summary: SmartContinuitySummary;
}

export function slugifyEntityId(raw: string): string {
  const clean = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'D')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return clean.slice(0, 32) || 'entity';
}

function normalizeForMatch(raw: string): string {
  return raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/đ/g, 'd')
    .replace(/Đ/g, 'd')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function getSvgViewBox(svg: string): string {
  const m = svg.match(/<svg\b[^>]*\bviewBox\s*=\s*["']([^"']+)["']/i);
  return m ? m[1].trim() : '0 0 1080 1920';
}

/**
 * Pure TypeScript balanced XML scanner to extract `<g ... id="targetId">...</g>`
 * (handles nested `<g>`, self-closing `<g .../>`, and quoted attributes).
 * Works identically in Node API routes and browsers with zero dependencies.
 */
export function extractSvgGroupById(svg: string, targetId: string): string | null {
  if (!svg || !targetId) return null;
  const escapedId = targetId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const openRe = new RegExp(`<g\\b[^>]*\\bid\\s*=\\s*["']${escapedId}["'][^>]*>`, 'i');
  const match = openRe.exec(svg);
  if (!match) return null;

  const startIdx = match.index;
  const openTag = match[0];
  if (/\/>\s*$/.test(openTag)) {
    return openTag;
  }

  let depth = 1;
  let pos = startIdx + openTag.length;
  const tagRe = /<\/?g\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
  tagRe.lastIndex = pos;

  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(svg)) !== null) {
    const tag = m[0];
    if (tag.startsWith('</')) {
      depth--;
      if (depth === 0) {
        return svg.slice(startIdx, m.index + tag.length);
      }
    } else if (!/\/>\s*$/.test(tag)) {
      depth++;
    }
    pos = m.index + tag.length;
  }

  return null;
}

/**
 * Replaces a balanced `<g id="targetId">...</g>` (or self-closing `<g id="targetId"/>`)
 * inside `svg` with `replacementGroup`. Inserts `replacementGroup` right before `<g id="subject">`
 * (or after `</defs>`) if `targetId` is absent.
 */
export function replaceSvgGroupById(
  svg: string,
  targetId: string,
  replacementGroup: string
): string {
  if (!svg || !replacementGroup) return svg;
  const escapedId = targetId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const openRe = new RegExp(`<g\\b[^>]*\\bid\\s*=\\s*["']${escapedId}["'][^>]*>`, 'i');
  const match = openRe.exec(svg);

  if (match) {
    const startIdx = match.index;
    const openTag = match[0];
    if (/\/>\s*$/.test(openTag)) {
      return svg.slice(0, startIdx) + replacementGroup + svg.slice(startIdx + openTag.length);
    }
    let depth = 1;
    const tagRe = /<\/?g\b(?:[^>"']|"[^"]*"|'[^']*')*>/gi;
    tagRe.lastIndex = startIdx + openTag.length;
    let m: RegExpExecArray | null;
    while ((m = tagRe.exec(svg)) !== null) {
      const tag = m[0];
      if (tag.startsWith('</')) {
        depth--;
        if (depth === 0) {
          return svg.slice(0, startIdx) + replacementGroup + svg.slice(m.index + tag.length);
        }
      } else if (!/\/>\s*$/.test(tag)) {
        depth++;
      }
    }
  }

  // Fallback insertion right before #subject, or right after </defs>, or right after <svg ...>
  const subjMatch = /<g\b[^>]*\bid\s*=\s*["']subject["'][^>]*>/i.exec(svg);
  if (subjMatch) {
    return svg.slice(0, subjMatch.index) + replacementGroup + svg.slice(subjMatch.index);
  }
  const defsEnd = /<\/defs>/i.exec(svg);
  if (defsEnd) {
    const idx = defsEnd.index + defsEnd[0].length;
    return svg.slice(0, idx) + replacementGroup + svg.slice(idx);
  }
  return svg.replace(/<svg\b[^>]*>/i, (m) => `${m}${replacementGroup}`);
}

/**
 * Verbatim Hard-Reuse merger: replaces `#bg` and `#mid` in `generatedSvg` with the exact
 * canonical `<g id="bg">` and `<g id="mid">` extracted from `canonicalLocationSvg`.
 */
export function applyLockedLocationLayers(
  generatedSvg: string,
  canonicalLocationSvg: string
): string {
  if (!generatedSvg || !canonicalLocationSvg) return generatedSvg;
  let out = generatedSvg;
  const bgGroup = extractSvgGroupById(canonicalLocationSvg, 'bg');
  const midGroup = extractSvgGroupById(canonicalLocationSvg, 'mid');
  if (bgGroup) out = replaceSvgGroupById(out, 'bg', bgGroup);
  if (midGroup) out = replaceSvgGroupById(out, 'mid', midGroup);
  return out;
}

/**
 * Verbatim Hard-Reuse merger for characters: for each `[charId, canonicalSvg]` entry,
 * replaces `<g id="char-<charId>-root">` (or fallback `<g id="char-root">`) with the exact
 * canonical character rig while PRESERVING any `transform="..."` the model placed on the
 * placeholder so position, scale, and horizontal flip still adapt to each scene!
 */
export function applyLockedCharacterRigs(
  generatedSvg: string,
  lockedCharacterSvgs: Record<string, string>
): string {
  if (!generatedSvg || !lockedCharacterSvgs) return generatedSvg;
  let out = generatedSvg;

  for (const [rawId, canonicalGroup] of Object.entries(lockedCharacterSvgs)) {
    const id = slugifyEntityId(rawId);
    if (!canonicalGroup || !canonicalGroup.trim()) continue;

    const rootId = `char-${id}-root`;
    const placeholder =
      extractSvgGroupById(out, rootId) ||
      (Object.keys(lockedCharacterSvgs).length === 1 ? extractSvgGroupById(out, 'char-root') : null);

    // Extract any transform attribute the model placed on the placeholder so framing/position/flip is kept
    let placementTransform = '';
    if (placeholder) {
      const openTagMatch = placeholder.match(/^<g\b([^>]*)>/i);
      const tMatch = openTagMatch?.[1].match(/\btransform\s*=\s*["']([^"']+)["']/i);
      if (tMatch) placementTransform = tMatch[1].trim();
    }

    // Wrap canonical group inside a fresh positioned wrapper if the model supplied a transform
    const mergedGroup = placementTransform
      ? `<g id="${rootId}" transform="${placementTransform}">${canonicalGroup.replace(
          new RegExp(`^<g\\b([^>]*)\\bid\\s*=\\s*["']${rootId}["']`, 'i'),
          `<g$1id="${rootId}-rig"`
        )}</g>`
      : canonicalGroup;

    if (extractSvgGroupById(out, rootId)) {
      out = replaceSvgGroupById(out, rootId, mergedGroup);
    } else if (Object.keys(lockedCharacterSvgs).length === 1 && extractSvgGroupById(out, 'char-root')) {
      out = replaceSvgGroupById(out, 'char-root', mergedGroup);
    } else {
      // Insert inside #subject if placeholder was omitted
      const subjOpen = /<g\b[^>]*\bid\s*=\s*["']subject["'][^>]*>/i.exec(out);
      if (subjOpen) {
        if (/\/>\s*$/.test(subjOpen[0])) {
          out =
            out.slice(0, subjOpen.index) +
            `<g id="subject">${mergedGroup}</g>` +
            out.slice(subjOpen.index + subjOpen[0].length);
        } else {
          const insertAt = subjOpen.index + subjOpen[0].length;
          out = out.slice(0, insertAt) + mergedGroup + out.slice(insertAt);
        }
      }
    }
  }

  return out;
}

/**
 * Collects all element IDs present in an SVG string.
 */
export function extractAllElementIds(svg: string): Set<string> {
  const ids = new Set<string>();
  const re = /\bid\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg)) !== null) {
    const id = m[1].trim();
    if (id) ids.add(id);
  }
  return ids;
}

export function extractRigMetadata(snippet: string): {
  rigIds: string[];
  pivots: Record<string, string>;
} {
  const rigIds: string[] = [];
  const pivots: Record<string, string> = {};
  const seen = new Set<string>();

  const tagRe = /<[a-zA-Z0-9:_-]+\b(?:[^>"']|"[^"]*"|'[^']*')*>/g;
  let m: RegExpExecArray | null;
  while ((m = tagRe.exec(snippet)) !== null) {
    const tag = m[0];
    const idMatch = tag.match(/\bid\s*=\s*["']([^"']+)["']/i);
    const id = idMatch ? idMatch[1].trim() : '';
    if (id && !seen.has(id)) {
      seen.add(id);
      rigIds.push(id);
    }
    if (id) {
      const pivotMatch = tag.match(/\bdata-pivot\s*=\s*["']([^"']+)["']/i);
      if (pivotMatch) {
        pivots[id] = pivotMatch[1].trim();
      }
    }
  }

  return { rigIds: rigIds.slice(0, 32), pivots };
}

/**
 * Keeps balanced `<g>` skeleton when trimming an oversized SVG snippet so the prompt
 * never receives broken/unclosed XML tags.
 */
function trimBalancedSnippet(markup: string, maxChars: number): string {
  if (markup.length <= maxChars) return markup;

  // First try stripping non-structural attributes like data-base-transform
  const light = markup.replace(/\s+data-base-transform\s*=\s*["'][^"']*["']/gi, '');
  if (light.length <= maxChars) return light;

  // Preserve outer wrapper and keep complete child `<g>` / primitive elements until budget is reached
  const outerMatch = light.match(/^(<g\b[^>]*>)([\s\S]*)(<\/g>)$/i);
  if (!outerMatch) {
    const { rigIds, pivots } = extractRigMetadata(light);
    const rootId = rigIds[0] || 'asset';
    const pivAttr = pivots[rootId] ? ` data-pivot="${pivots[rootId]}"` : '';
    return `<g id="${rootId}"${pivAttr}><!-- trimmed; ids=${rigIds.slice(0, 12).join(',')} --></g>`;
  }

  const openTag = outerMatch[1];
  const inner = outerMatch[2];
  const closeTag = outerMatch[3];
  const marker = '<!-- trimmed -->';
  const available = Math.max(0, maxChars - openTag.length - closeTag.length - marker.length);

  // Extract balanced top-level child tags from inner
  const children: string[] = [];
  let cursor = 0;
  while (cursor < inner.length) {
    const lt = inner.indexOf('<', cursor);
    if (lt === -1) break;
    if (inner.startsWith('<!--', lt)) {
      const endC = inner.indexOf('-->', lt + 4);
      cursor = endC === -1 ? inner.length : endC + 3;
      continue;
    }
    const gt = inner.indexOf('>', lt);
    if (gt === -1) break;
    const tagText = inner.slice(lt, gt + 1);
    const nameMatch = tagText.match(/^<([a-zA-Z0-9:_-]+)/);
    if (!nameMatch) {
      cursor = gt + 1;
      continue;
    }
    const tagName = nameMatch[1];
    if (/\/>\s*$/.test(tagText)) {
      children.push(tagText);
      cursor = gt + 1;
      continue;
    }
    const scanRe = new RegExp(`<\\/?${tagName}\\b(?:[^>"']|"[^"]*"|'[^']*')*>`, 'gi');
    scanRe.lastIndex = gt + 1;
    let depth = 1;
    let foundEnd = inner.length;
    let sm: RegExpExecArray | null;
    while ((sm = scanRe.exec(inner)) !== null) {
      if (sm[0].startsWith('</')) {
        depth--;
        if (depth === 0) {
          foundEnd = sm.index + sm[0].length;
          break;
        }
      } else if (!/\/>\s*$/.test(sm[0])) {
        depth++;
      }
    }
    children.push(inner.slice(lt, foundEnd));
    cursor = foundEnd;
  }

  let kept = '';
  let trimmedAny = false;
  for (const ch of children) {
    if (kept.length + ch.length <= available) {
      kept += ch;
    } else if (/^<g\b/i.test(ch) && available - kept.length > 140) {
      const nested = trimBalancedSnippet(ch, Math.max(120, Math.floor((available - kept.length) * 0.7)));
      if (kept.length + nested.length <= available) {
        kept += nested;
      }
      trimmedAny = true;
    } else {
      trimmedAny = true;
    }
  }

  // Always preserve at least ID skeleton if even 1 child exceeded available
  if (!kept && children.length > 0) {
    const { rigIds } = extractRigMetadata(inner);
    if (rigIds.length > 0) {
      return `${openTag}<!-- trimmed; childIds=${rigIds.slice(0, 14).join(',')} -->${closeTag}`;
    }
  }

  return `${openTag}${kept}${trimmedAny ? marker : ''}${closeTag}`;
}

/**
 * Strips comments, collapses whitespace, removes shared `dw-*` defs, and rounds
 * high-precision floating-point coordinates to 1 decimal place to save ~30–45% tokens.
 */
export function compactSvgMarkup(raw: string, maxChars = 3200): string {
  if (!raw) return '';
  let out = raw
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<defs\b[\s\S]*?<\/defs>/gi, '')
    .replace(/\s+/g, ' ')
    .replace(/>\s+</g, '><')
    .replace(/(-?\d+\.\d{2,})/g, (num) => {
      const n = Number(num);
      if (!Number.isFinite(n)) return num;
      return String(Math.round(n * 10) / 10);
    })
    .trim();

  if (maxChars > 0 && out.length > maxChars) {
    out = trimBalancedSnippet(out, maxChars);
  }
  return out;
}

export function extractCharacterAssetFromScene(
  scene: SceneItem,
  characterId: string,
  opts?: { pinned?: boolean; allowSingleFallback?: boolean; maxChars?: number }
): SvgAssetSnippet | null {
  const svg = scene.svgCode || '';
  if (!svg) return null;
  const id = slugifyEntityId(characterId);
  const candidates = [`char-${id}-root`, `char-${id}`, id];
  if (opts?.allowSingleFallback) {
    candidates.push('char-root', 'subject');
  }

  let rawGroup: string | null = null;
  for (const cand of candidates) {
    const found = extractSvgGroupById(svg, cand);
    if (found && found.length > 24) {
      // Rewrite single-character fallback wrapper ID to canonical char-<id>-root so multi-character reuse never collides
      if (cand === 'char-root' || cand === 'subject') {
        rawGroup = found.replace(
          new RegExp(`^<g\\b([^>]*)\\bid\\s*=\\s*["']${cand}["']`, 'i'),
          `<g$1id="char-${id}-root"`
        );
      } else {
        rawGroup = found;
      }
      break;
    }
  }
  if (!rawGroup) return null;

  const compacted = compactSvgMarkup(rawGroup, opts?.maxChars ?? 0);
  const { rigIds, pivots } = extractRigMetadata(compacted);
  return {
    kind: 'character',
    entityId: id,
    svg: compacted,
    sourceSceneId: scene.id,
    pinned: Boolean(opts?.pinned),
    rigIds,
    pivots,
    viewBox: getSvgViewBox(svg),
    updatedAt: new Date().toISOString(),
  };
}

export function extractLocationAssetFromScene(
  scene: SceneItem,
  locationKey: string,
  opts?: { pinned?: boolean; maxChars?: number }
): SvgAssetSnippet | null {
  const svg = scene.svgCode || '';
  if (!svg) return null;
  const key = slugifyEntityId(locationKey);
  const bg = extractSvgGroupById(svg, 'bg');
  const mid = extractSvgGroupById(svg, 'mid');
  if (!bg && !mid) return null;

  const budget = opts?.maxChars ?? 0;
  const bgPart = bg ? compactSvgMarkup(bg, budget > 0 ? Math.floor(budget * 0.45) : 0) : '';
  const midPart = mid ? compactSvgMarkup(mid, budget > 0 ? Math.floor(budget * 0.55) : 0) : '';
  const combined = `${bgPart}${midPart}`.trim();
  if (!combined) return null;

  const { rigIds, pivots } = extractRigMetadata(combined);
  return {
    kind: 'location',
    entityId: key,
    svg: combined,
    sourceSceneId: scene.id,
    pinned: Boolean(opts?.pinned),
    rigIds,
    pivots,
    viewBox: getSvgViewBox(svg),
    updatedAt: new Date().toISOString(),
  };
}

export function extractPropAssetFromScene(
  scene: SceneItem,
  propId: string,
  opts?: { pinned?: boolean; maxChars?: number }
): SvgAssetSnippet | null {
  const svg = scene.svgCode || '';
  if (!svg) return null;
  const id = slugifyEntityId(propId);
  const candidates = [`prop-${id}`, `char-prop-${id}`, id, 'char-prop'];
  let rawGroup: string | null = null;
  for (const cand of candidates) {
    const found = extractSvgGroupById(svg, cand);
    if (found && found.length > 20) {
      rawGroup = found;
      break;
    }
  }
  if (!rawGroup) return null;

  const compacted = compactSvgMarkup(rawGroup, opts?.maxChars ?? 0);
  const { rigIds, pivots } = extractRigMetadata(compacted);
  return {
    kind: 'prop',
    entityId: id,
    svg: compacted,
    sourceSceneId: scene.id,
    pinned: Boolean(opts?.pinned),
    rigIds,
    pivots,
    viewBox: getSvgViewBox(svg),
    updatedAt: new Date().toISOString(),
  };
}

export function extractMotionSignatureFromScene(
  scene: SceneItem,
  pinned = false
): MotionStyleSignature | null {
  const svg = scene.svgCode || '';
  if (!svg) return null;

  const strokeCounts = new Map<string, number>();
  const swRe = /stroke-width\s*=\s*["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = swRe.exec(svg)) !== null) {
    const val = m[1].trim();
    if (val) strokeCounts.set(val, (strokeCounts.get(val) || 0) + 1);
  }
  const strokeWidths = Array.from(strokeCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 4)
    .map(([v]) => v);

  const colorCounts = new Map<string, number>();
  const hexRe = /#[0-9a-fA-F]{6}\b/g;
  while ((m = hexRe.exec(svg)) !== null) {
    const hex = m[0].toLowerCase();
    colorCounts.set(hex, (colorCounts.get(hex) || 0) + 1);
  }
  const paletteColors = Array.from(colorCounts.entries())
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([hex]) => hex);

  const sampleTracks: KeyframeAnimTrack[] = Array.isArray(scene.animTracks)
    ? scene.animTracks.slice(0, 4)
    : [];

  return {
    sourceSceneId: scene.id,
    pinned,
    strokeWidths: strokeWidths.length > 0 ? strokeWidths : ['2', '3'],
    paletteColors,
    ambience: (scene.ambience || 'none') as SceneAmbience,
    sampleTracks,
  };
}

export function cloneSvgAssets(assets?: ProjectSvgAssets): ProjectSvgAssets {
  if (!assets) return {};
  return {
    cast: assets.cast ? assets.cast.map((c) => ({ ...c, aliases: c.aliases ? [...c.aliases] : undefined })) : undefined,
    locationCatalog: assets.locationCatalog
      ? assets.locationCatalog.map((l) => ({ ...l, aliases: l.aliases ? [...l.aliases] : undefined }))
      : undefined,
    propCatalog: assets.propCatalog
      ? assets.propCatalog.map((p) => ({ ...p, aliases: p.aliases ? [...p.aliases] : undefined }))
      : undefined,
    characters: assets.characters ? { ...assets.characters } : undefined,
    locations: assets.locations ? { ...assets.locations } : undefined,
    props: assets.props ? { ...assets.props } : undefined,
    motionSignature: assets.motionSignature
      ? {
          ...assets.motionSignature,
          strokeWidths: [...assets.motionSignature.strokeWidths],
          paletteColors: [...assets.motionSignature.paletteColors],
          sampleTracks: assets.motionSignature.sampleTracks.map((t) => ({ ...t })),
        }
      : undefined,
    promptCharBudget: assets.promptCharBudget,
  };
}

/**
 * Automatically harvests NEW canonical entity SVG snippets from a freshly generated scene.
 * Never overwrites an already-stored snippet unless explicitly forced via user Pin action.
 */
export function harvestSceneAssets(
  scene: SceneItem,
  existing?: ProjectSvgAssets
): { next: ProjectSvgAssets; harvested: string[] } {
  const next = cloneSvgAssets(existing);
  const harvested: string[] = [];
  if (!scene.svgCode || !scene.svgCode.trim()) return { next, harvested };

  const charIds = Array.isArray(scene.characterIds) ? scene.characterIds : [];
  if (charIds.length > 0) {
    if (!next.characters) next.characters = {};
    for (const rawId of charIds) {
      const id = slugifyEntityId(rawId);
      if (next.characters[id]) continue; // Never overwrite existing/pinned character automatically
      const snippet = extractCharacterAssetFromScene(scene, id, {
        pinned: false,
        allowSingleFallback: charIds.length === 1,
      });
      if (snippet) {
        next.characters[id] = snippet;
        harvested.push(`char:${id}`);
      }
    }
  }

  if (scene.locationKey) {
    const locKey = slugifyEntityId(scene.locationKey);
    if (!next.locations) next.locations = {};
    if (!next.locations[locKey]) {
      const locSnippet = extractLocationAssetFromScene(scene, locKey, { pinned: false });
      if (locSnippet) {
        next.locations[locKey] = locSnippet;
        harvested.push(`loc:${locKey}`);
      }
    }
  }

  if (Array.isArray(scene.propIds) && scene.propIds.length > 0) {
    if (!next.props) next.props = {};
    for (const rawProp of scene.propIds) {
      const propId = slugifyEntityId(rawProp);
      if (next.props[propId]) continue;
      const propSnippet = extractPropAssetFromScene(scene, propId, { pinned: false });
      if (propSnippet) {
        next.props[propId] = propSnippet;
        harvested.push(`prop:${propId}`);
      }
    }
  }

  if (!next.motionSignature) {
    const sig = extractMotionSignatureFromScene(scene, false);
    if (sig) {
      next.motionSignature = sig;
      harvested.push('motion');
    }
  }

  return { next, harvested };
}

/**
 * Safe-abstention entity resolution:
 * - If the scene explicitly carries `characterIds` (even `[]`), trust it verbatim.
 * - Otherwise, match ONLY declared `cast` / `locationCatalog` / `propCatalog` labels or aliases
 *   that visibly appear in the scene's text. Never guess blindly!
 */
export function resolveSceneEntitiesSafe(
  scene: SceneItem,
  assets?: ProjectSvgAssets
): { characterIds: string[]; locationKey?: string; propIds: string[] } {
  const haystack = normalizeForMatch(`${scene.title || ''} ${scene.visualPrompt || ''} ${scene.narration || ''}`);
  const matchTerms = (def: EntityDefinition): boolean => {
    const terms = [def.id.replace(/-/g, ' '), def.label, ...(def.aliases || [])]
      .map(normalizeForMatch)
      .filter((t) => t.length >= 2);
    return terms.some((term) => haystack.includes(term));
  };

  let characterIds: string[];
  if (Array.isArray(scene.characterIds)) {
    characterIds = Array.from(new Set(scene.characterIds.map(slugifyEntityId).filter(Boolean)));
  } else if (assets?.cast && assets.cast.length > 0) {
    characterIds = assets.cast.filter(matchTerms).map((c) => slugifyEntityId(c.id));
  } else {
    characterIds = [];
  }

  let locationKey: string | undefined;
  if (typeof scene.locationKey === 'string' && scene.locationKey.trim()) {
    locationKey = slugifyEntityId(scene.locationKey);
  } else if (assets?.locationCatalog && assets.locationCatalog.length > 0) {
    const hit = assets.locationCatalog.find(matchTerms);
    if (hit) locationKey = slugifyEntityId(hit.id);
  }

  let propIds: string[];
  if (Array.isArray(scene.propIds)) {
    propIds = Array.from(new Set(scene.propIds.map(slugifyEntityId).filter(Boolean)));
  } else if (assets?.propCatalog && assets.propCatalog.length > 0) {
    propIds = assets.propCatalog.filter(matchTerms).map((p) => slugifyEntityId(p.id));
  } else {
    propIds = [];
  }

  return { characterIds, locationKey, propIds };
}

/**
 * Rule-based zero-token scanner for legacy projects that have a `styleBible` or scene text
 * without structured `characterIds`/`locationKey` tags yet.
 * Runs only when user explicitly clicks "Quét nhanh từ kịch bản".
 */
export function scanCastAndLocationsHeuristic(
  scenes: SceneItem[],
  styleBible?: string,
  existing?: ProjectSvgAssets
): {
  assets: ProjectSvgAssets;
  scenesPatch: Record<string, { characterIds?: string[]; locationKey?: string }>;
} {
  const next = cloneSvgAssets(existing);
  const scenesPatch: Record<string, { characterIds?: string[]; locationKey?: string }> = {};

  if (!next.cast) next.cast = [];
  if (!next.locationCatalog) next.locationCatalog = [];

  // Parse existing styleBible clauses if cast/locations are empty
  const bible = (styleBible || '').trim();
  if (bible && next.cast.length === 0) {
    const charMatch = bible.match(/nhân vật(?: chính)?\s*:\s*([^;\n.]+)/i);
    if (charMatch) {
      const desc = charMatch[1].trim();
      const shortLabel = desc.split(',')[0].trim().slice(0, 32) || 'Nhân vật chính';
      next.cast.push({
        id: slugifyEntityId(shortLabel === 'Nhân vật chính' ? 'protagonist' : shortLabel),
        label: shortLabel,
        aliases: ['nhân vật chính', 'nhan vat chinh', 'protagonist', 'main character', 'he', 'she', 'his', 'her', 'tôi'],
        visualDesc: desc,
      });
    }
  }
  if (bible && next.locationCatalog.length === 0) {
    const locMatch = bible.match(/(?:ngoại cảnh|bối cảnh|địa điểm)(?: cố định)?\s*:\s*([^;\n.]+)/i);
    if (locMatch) {
      const desc = locMatch[1].trim();
      const shortLabel = desc.split(/[—–-]/)[0].trim().slice(0, 32) || 'Bối cảnh chính';
      next.locationCatalog.push({
        id: slugifyEntityId(shortLabel === 'Bối cảnh chính' ? 'main-location' : shortLabel),
        label: shortLabel,
        aliases: [shortLabel.toLowerCase()],
        visualDesc: desc,
      });
    }
  }

  for (const sc of scenes) {
    const hay = normalizeForMatch(`${sc.title} ${sc.visualPrompt} ${sc.narration}`);
    const emptyScene = /\b(empty corridor|empty room|no character|no people|object only|pov|hanh lang trong|khong co ai)\b/.test(
      hay
    );
    const patch: { characterIds?: string[]; locationKey?: string } = {};

    if (!Array.isArray(sc.characterIds)) {
      if (emptyScene && !/\b(leaning|standing|holding|pressing|looking|staring|walking)\b/.test(hay)) {
        patch.characterIds = [];
      } else if (next.cast.length === 1) {
        const c = next.cast[0];
        const terms = [c.label, c.id.replace(/-/g, ' '), ...(c.aliases || [])].map(normalizeForMatch).filter(Boolean);
        if (terms.some((t) => hay.includes(t))) {
          patch.characterIds = [c.id];
        }
      } else if (next.cast.length > 1) {
        const matched = next.cast
          .filter((c) => {
            const terms = [c.label, c.id.replace(/-/g, ' '), ...(c.aliases || [])]
              .map(normalizeForMatch)
              .filter((t) => t.length >= 2);
            return terms.some((t) => hay.includes(t));
          })
          .map((c) => c.id);
        if (matched.length > 0) patch.characterIds = matched;
      }
    }

    if (!sc.locationKey && next.locationCatalog.length > 0) {
      const hit = next.locationCatalog.find((l) => {
        const terms = [l.label, l.id.replace(/-/g, ' '), ...(l.aliases || [])]
          .map(normalizeForMatch)
          .filter((t) => t.length >= 2);
        return terms.some((t) => hay.includes(t));
      });
      if (hit) patch.locationKey = hit.id;
    }

    if (patch.characterIds !== undefined || patch.locationKey !== undefined) {
      scenesPatch[sc.id] = patch;
    }
  }

  return { assets: next, scenesPatch };
}

function getSceneOrderMap(allScenes: SceneItem[]): Map<string, number> {
  const m = new Map<string, number>();
  allScenes.forEach((s, idx) => m.set(s.id, idx + 1));
  return m;
}

/**
 * Builds the selective, deduplicated, proportionally budgeted Smart Entity Continuity block
 * for a single scene OR a multi-scene batch chunk.
 */
export function buildSmartContinuityContext(opts: {
  targetScenes: SceneItem[];
  allScenes: SceneItem[];
  svgAssets?: ProjectSvgAssets;
  isOpencode?: boolean;
}): SmartContinuityContext {
  const assets = opts.svgAssets;
  const orderMap = getSceneOrderMap(opts.allScenes);
  const budget =
    typeof assets?.promptCharBudget === 'number' && assets.promptCharBudget >= 0
      ? assets.promptCharBudget
      : opts.isOpencode
      ? OPENCODE_PROMPT_CHAR_BUDGET
      : DEFAULT_PROMPT_CHAR_BUDGET;
  const isUnlimited = budget === 0;

  const charDefMap = new Map((assets?.cast || []).map((c) => [slugifyEntityId(c.id), c]));
  const locDefMap = new Map((assets?.locationCatalog || []).map((l) => [slugifyEntityId(l.id), l]));
  const propDefMap = new Map((assets?.propCatalog || []).map((p) => [slugifyEntityId(p.id), p]));

  const presentCharSet = new Set<string>();
  const presentLocSet = new Set<string>();
  const presentPropSet = new Set<string>();

  for (const sc of opts.targetScenes) {
    const resolved = resolveSceneEntitiesSafe(sc, assets);
    resolved.characterIds.forEach((id) => presentCharSet.add(id));
    if (resolved.locationKey) presentLocSet.add(resolved.locationKey);
    resolved.propIds.forEach((id) => presentPropSet.add(id));
  }

  const reusedCharacters: string[] = [];
  const newCharacters: string[] = [];
  const absentCharacters: string[] = [];

  for (const id of presentCharSet) {
    if (assets?.characters?.[id]?.svg) reusedCharacters.push(id);
    else newCharacters.push(id);
  }
  const knownCharIds = new Set([
    ...Array.from(charDefMap.keys()),
    ...Object.keys(assets?.characters || {}),
  ]);
  for (const id of knownCharIds) {
    if (!presentCharSet.has(id)) absentCharacters.push(id);
  }

  const reusedLocations: string[] = [];
  const newLocations: string[] = [];
  for (const key of presentLocSet) {
    if (assets?.locations?.[key]?.svg) reusedLocations.push(key);
    else newLocations.push(key);
  }

  const reusedProps: string[] = [];
  const newProps: string[] = [];
  for (const id of presentPropSet) {
    if (assets?.props?.[id]?.svg) reusedProps.push(id);
    else newProps.push(id);
  }

  const motionSig = assets?.motionSignature;
  const lines: string[] = [];
  const expectedRigIds: string[] = [];

  // Proportional budget allocation across reused SVG snippets so NO character is silently starved
  const snippetEntries: Array<{
    kind: 'character' | 'location' | 'prop';
    id: string;
    snippet: SvgAssetSnippet;
    weight: number;
  }> = [];
  for (const id of reusedCharacters) {
    snippetEntries.push({ kind: 'character', id, snippet: assets!.characters![id], weight: 1.0 });
  }
  for (const key of reusedLocations) {
    snippetEntries.push({ kind: 'location', id: key, snippet: assets!.locations![key], weight: 0.85 });
  }
  for (const id of reusedProps) {
    snippetEntries.push({ kind: 'prop', id, snippet: assets!.props![id], weight: 0.45 });
  }

  const overheadReserve = motionSig ? 650 : 350;
  const svgBudgetTotal = isUnlimited ? 0 : Math.max(800, budget - overheadReserve);
  const weightSum = snippetEntries.reduce((sum, e) => sum + e.weight, 0);

  if (
    snippetEntries.length > 0 ||
    newCharacters.length > 0 ||
    newLocations.length > 0 ||
    absentCharacters.length > 0 ||
    motionSig
  ) {
    lines.push('SMART ENTITY CONTINUITY SHEET (ANTI-BLEED RULES — FOLLOW STRICTLY):');
  }

  // 1. REUSE existing characters
  if (reusedCharacters.length > 0) {
    lines.push(
      'REUSE EXISTING CHARACTER RIGS (keep exact silhouette/face style, hair, coat/collar/tie/outfit layers, proportions & IDs; change only pose/angle/lighting — do NOT simplify into flat wireframe rectangles or add forbidden facial features):'
    );
    for (const id of reusedCharacters) {
      const entry = snippetEntries.find((e) => e.kind === 'character' && e.id === id)!;
      const alloc = isUnlimited ? 0 : Math.max(550, Math.floor((svgBudgetTotal * entry.weight) / Math.max(weightSum, 1)));
      const trimmed = compactSvgMarkup(entry.snippet.svg, alloc);
      const def = charDefMap.get(id);
      const srcNum = orderMap.get(entry.snippet.sourceSceneId);
      expectedRigIds.push(`char-${id}-root`);
      lines.push(
        `[CHARACTER "${id}"${def ? ` (${def.label}: ${def.visualDesc})` : ''}${srcNum ? ` · from scene #${srcNum}` : ''}]`
      );
      if (entry.snippet.rigIds.length > 0) {
        lines.push(`Keep root id="char-${id}-root" and child IDs/pivots similar to: ${entry.snippet.rigIds.slice(0, 12).join(', ')}`);
      }
      lines.push(trimmed);
    }
  }

  // 2. NEW characters — NEVER pass another character's SVG
  if (newCharacters.length > 0) {
    lines.push(
      'CREATE NEW CHARACTERS (FIRST APPEARANCE — design DISTINCT silhouette/hair/outfit; DO NOT copy any existing character above!):'
    );
    for (const id of newCharacters) {
      const def = charDefMap.get(id);
      expectedRigIds.push(`char-${id}-root`);
      lines.push(
        `- NEW CHARACTER "${id}"${def ? ` (${def.label}): ${def.visualDesc}` : ''}. Wrap their entire body inside <g id="char-${id}-root" data-pivot="px,py"> with child IDs prefixed char-${id}-* (e.g. char-${id}-head, char-${id}-torso, char-${id}-arm-r).`
      );
    }
  }

  // 3. ABSENT characters — Anti-leak directive
  if (absentCharacters.length > 0) {
    lines.push(
      `ABSENT FROM THIS SCENE (DO NOT DRAW OR INCLUDE): ${absentCharacters
        .map((id) => `${id}${charDefMap.get(id) ? ` (${charDefMap.get(id)!.label})` : ''}`)
        .join(', ')}.`
    );
  }

  // 4. REUSE existing locations
  if (reusedLocations.length > 0) {
    lines.push(
      'REUSE EXISTING LOCATION ANCHORS (MANDATORY: keep at least 2–3 recognizable architectural landmarks from the reference SVG — columns, arches, windows, doors, clocks, lamps, signage & materials; vary camera angle/zoom/crop as requested, NEVER replace with empty black slabs or a flat triangle cone):'
    );
    for (const key of reusedLocations) {
      const entry = snippetEntries.find((e) => e.kind === 'location' && e.id === key)!;
      const alloc = isUnlimited ? 0 : Math.max(450, Math.floor((svgBudgetTotal * entry.weight) / Math.max(weightSum, 1)));
      const trimmed = compactSvgMarkup(entry.snippet.svg, alloc);
      const def = locDefMap.get(key);
      const srcNum = orderMap.get(entry.snippet.sourceSceneId);
      lines.push(
        `[LOCATION "${key}"${def ? ` (${def.label}: ${def.visualDesc})` : ''}${srcNum ? ` · from scene #${srcNum}` : ''}]`
      );
      lines.push(trimmed);
    }
  }

  // 5. NEW locations — NEVER send another room's <g>
  if (newLocations.length > 0) {
    lines.push(
      'NEW LOCATION (FIRST APPEARANCE — do NOT import doors/furniture/clocks from any other room; draw fresh architecture with 2–4 memorable anchors):'
    );
    for (const key of newLocations) {
      const def = locDefMap.get(key);
      lines.push(`- NEW LOCATION "${key}"${def ? ` (${def.label}): ${def.visualDesc}` : ''}.`);
    }
  }

  // 6. Props
  if (reusedProps.length > 0) {
    lines.push('REUSE RECURRING PROPS (wrap in <g id="prop-<id>">):');
    for (const id of reusedProps) {
      const entry = snippetEntries.find((e) => e.kind === 'prop' && e.id === id)!;
      const alloc = isUnlimited ? 0 : Math.max(250, Math.floor((svgBudgetTotal * entry.weight) / Math.max(weightSum, 1)));
      lines.push(`[PROP "${id}"]`);
      lines.push(compactSvgMarkup(entry.snippet.svg, alloc));
    }
  }
  if (newProps.length > 0) {
    lines.push('NEW PROPS (draw clearly & wrap in <g id="prop-<id>">):');
    for (const id of newProps) {
      const def = propDefMap.get(id);
      lines.push(`- NEW PROP "${id}"${def ? ` (${def.label}): ${def.visualDesc}` : ''}.`);
    }
  }

  // 7. Style & Motion Signature
  if (motionSig) {
    const sampleJson =
      motionSig.sampleTracks.length > 0
        ? JSON.stringify(
            motionSig.sampleTracks.slice(0, 3).map((t) => ({
              target: t.target,
              mode: t.mode,
              fromT: t.fromT,
              toT: t.toT,
              ...(t.rot ? { rot: t.rot } : {}),
              ...(t.tx ? { tx: t.tx } : {}),
              ...(t.ty ? { ty: t.ty } : {}),
              ...(t.scale ? { scale: t.scale } : {}),
              ...(t.opacity ? { opacity: t.opacity } : {}),
            }))
          ).slice(0, 360)
        : '';
    lines.push(
      `STYLE & MOTION SIGNATURE: stroke-widths [${motionSig.strokeWidths.join(', ')}], base colors [${motionSig.paletteColors.join(', ')}]${
        motionSig.ambience ? `, ambience "${motionSig.ambience}"` : ''
      }.${sampleJson ? ` Reference animTrack cadence: ${sampleJson}` : ''}`
    );
  }

  const promptBlock = lines.join('\n').trim();
  const totalChars = promptBlock.length;

  return {
    promptBlock,
    expectedCharacterIds: Array.from(presentCharSet),
    newCharacterIds: newCharacters,
    absentCharacterIds: absentCharacters,
    expectedLocationKeys: Array.from(presentLocSet),
    expectedRigIds,
    summary: {
      reusedCharacters,
      newCharacters,
      absentCharacters,
      reusedLocations,
      newLocations,
      reusedProps,
      newProps,
      hasMotionSignature: Boolean(motionSig),
      totalChars,
      approxTokens: Math.ceil(totalChars / 3.6),
      budget,
    },
  };
}

/**
 * Auto-remaps `animTracks[].target` values that miss the exact SVG ID
 * (e.g. `char-billy-weaver-head` -> `char-head` or `head` when only one exists)
 * so animations never break silently after generation.
 */
export function remapAnimTracksToSvgIds(
  svg: string,
  animTracks: unknown[] | undefined
): { tracks: unknown[]; remapped: Array<{ from: string; to: string }> } {
  if (!svg || !Array.isArray(animTracks) || animTracks.length === 0) {
    return { tracks: Array.isArray(animTracks) ? animTracks : [], remapped: [] };
  }
  const ids = extractAllElementIds(svg);
  const idArr = Array.from(ids).filter((x) => !x.startsWith('dw-'));
  const remapped: Array<{ from: string; to: string }> = [];

  const tracks = animTracks.map((raw) => {
    if (!raw || typeof raw !== 'object') return raw;
    const tr = raw as Record<string, unknown>;
    const target = String(tr.target || '').replace(/^#/, '').trim();
    if (!target || ids.has(target)) return raw;

    // Extract anatomical/part suffix (e.g. "head", "torso", "arm-l", "arm-r", "coat-tail", "legs", "prop")
    const partMatch = target.match(/(head|torso|body|coat-tail|coat|arm-l|arm-r|forearm-l|forearm-r|legs|leg-l|leg-r|prop|root|door|clock|lamp|light|fog|mist)$/i);
    if (!partMatch) return raw;
    const part = partMatch[1].toLowerCase();

    const candidate =
      idArr.find((id) => id.toLowerCase() === part) ||
      idArr.find((id) => id.toLowerCase() === `char-${part}`) ||
      idArr.find((id) => id.toLowerCase().endsWith(`-${part}`));

    if (candidate) {
      remapped.push({ from: target, to: candidate });
      return { ...tr, target: candidate };
    }
    return raw;
  });

  return { tracks, remapped };
}

/**
 * Non-blocking post-generation validator:
 * - Checks required 4-tier layers (`bg`, `mid`, `subject`, `light`, `fg`).
 * - Verifies expected character roots (`char-<id>-root`) exist (or single `#char-root` fallback).
 * - Flags absent characters that accidentally leaked into the generated SVG.
 * - Flags `animTracks[].target` values that reference nonexistent IDs.
 */
export function validateSvgContinuity(opts: {
  svg: string;
  animTracks?: unknown[];
  expectedCharacterIds?: string[];
  absentCharacterIds?: string[];
}): string[] {
  const warnings: string[] = [];
  if (!opts.svg) return warnings;

  const ids = extractAllElementIds(opts.svg);

  // 1. Core layer presence
  const requiredLayers = ['bg', 'mid', 'subject', 'light', 'fg'];
  const missingLayers = requiredLayers.filter((l) => !ids.has(l));
  if (missingLayers.length > 0) {
    warnings.push(`Thiếu lớp parallax: ${missingLayers.map((l) => `#${l}`).join(', ')}`);
  }

  // 2. Expected characters present
  const expected = (opts.expectedCharacterIds || []).map(slugifyEntityId);
  for (const cid of expected) {
    const hasPrefixed = ids.has(`char-${cid}-root`) || ids.has(`char-${cid}`);
    const hasSingleFallback = expected.length === 1 && ids.has('char-root');
    if (!hasPrefixed && !hasSingleFallback) {
      warnings.push(`Thiếu rig nhân vật "${cid}" (nên có <g id="char-${cid}-root">)`);
    }
  }

  // 3. Anti-leak check for absent characters
  const absent = (opts.absentCharacterIds || []).map(slugifyEntityId);
  for (const cid of absent) {
    if (ids.has(`char-${cid}-root`) || ids.has(`char-${cid}`)) {
      warnings.push(`Rò rỉ nhân vật vắng mặt "${cid}" trong SVG`);
    }
  }

  // 4. Animation track target integrity
  if (Array.isArray(opts.animTracks)) {
    const deadTargets: string[] = [];
    for (const raw of opts.animTracks) {
      if (!raw || typeof raw !== 'object') continue;
      const target = String((raw as { target?: unknown }).target || '').replace(/^#/, '').trim();
      if (target && !ids.has(target) && !deadTargets.includes(target)) {
        deadTargets.push(target);
      }
    }
    if (deadTargets.length > 0) {
      warnings.push(`animTracks trỏ vào ID không tồn tại: ${deadTargets.slice(0, 4).join(', ')}`);
    }
  }

  // 5. Detect baked subtitle/chapter <text> inside #fg or bottom area
  const fgGroup = extractSvgGroupById(opts.svg, 'fg') || '';
  if (/<text\b/i.test(fgGroup) || /\bCHAPTER\s+\d+/i.test(opts.svg)) {
    warnings.push('Phát hiện chữ phụ đề / tiêu đề chương (<text>) vẽ cứng trong SVG — dễ đè lên phụ đề Dorawave.');
  }

  // 6. Detect model-redeclared dw-* defs (silently stripped on save, flagged for visibility)
  if (/<(pattern|radialGradient|linearGradient)\b[^>]*\bid\s*=\s*["']dw-[^"']+["']/i.test(opts.svg)) {
    warnings.push('Model tự khai báo đè mã texture dw-* (đã tự lọc bỏ để giữ đúng bảng màu/ánh sáng chuẩn).');
  }

  return warnings;
}

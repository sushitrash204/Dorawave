import type {
  CharacterRigView,
  ContinuityLockMode,
  EntityDefinition,
  KeyframeAnimTrack,
  MotionStyleSignature,
  ProjectSvgAssets,
  SceneAmbience,
  SceneItem,
  SvgAssetSnippet,
} from '@/types/project';
import { detectPuppetDirective, isRemotePhoneCaller, renderPuppetSvg } from '@/lib/puppetEngine';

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
export function isCleanStandaloneLocationSvg(svg: string | undefined): boolean {
  if (!svg || !svg.trim()) return false;
  if (/<filter\b|feGaussianBlur/i.test(svg)) return false;
  return Boolean(extractSvgGroupById(svg, 'bg') || extractSvgGroupById(svg, 'mid'));
}

export function applyLockedLocationLayers(
  generatedSvg: string,
  canonicalLocationSvg: string
): string {
  if (!generatedSvg || !canonicalLocationSvg) return generatedSvg;
  let out = generatedSvg;
  let src = canonicalLocationSvg;

  // If the location plate is a standalone <svg>, namespace its <defs> (loc-*) and inject them cleanly
  if (/<svg\b/i.test(src)) {
    const defsMatch = src.match(/<defs\b[^>]*>([\s\S]*?)<\/defs>/i);
    let defsMarkup = defsMatch ? defsMatch[1].trim() : '';
    defsMarkup = defsMarkup.replace(
      /<(pattern|radialGradient|linearGradient)\b[^>]*\bid\s*=\s*["']dw-[^"']+["'][^>]*>(?:[\s\S]*?<\/\1>|\s*)/gi,
      ''
    );
    const defIds = Array.from(
      new Set(
        Array.from(defsMarkup.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi))
          .map((m) => m[1].trim())
          .filter((d) => Boolean(d) && !d.startsWith('dw-'))
      )
    );
    for (const oldDefId of defIds) {
      const newDefId = `loc-${oldDefId}`;
      const escaped = oldDefId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      defsMarkup = defsMarkup
        .replace(new RegExp(`\\bid\\s*=\\s*(["'])${escaped}\\1`, 'g'), `id="${newDefId}"`)
        .replace(new RegExp(`(href\\s*=\\s*["'])#${escaped}(["'])`, 'g'), `$1#${newDefId}$2`);
      src = src.replace(new RegExp(`url\\(#${escaped}\\)`, 'g'), `url(#${newDefId})`);
    }
    if (defsMarkup) out = injectDefsIntoSvg(out, defsMarkup);
  }

  const bgGroup = extractSvgGroupById(src, 'bg');
  const midGroup = extractSvgGroupById(src, 'mid');
  if (bgGroup) out = replaceSvgGroupById(out, 'bg', bgGroup);
  if (midGroup) out = replaceSvgGroupById(out, 'mid', midGroup);
  return out;
}

/**
 * Returns true if `svg` contains a clean standalone articulated character rig
 * `<g id="char-<entityId>-root">` safe for verbatim hard-merging into scenes
 * (no full-canvas background rect, no <filter>).
 */
export function isCleanStandaloneRigSvg(svg: string | undefined, entityId: string): boolean {
  if (!svg || !svg.trim()) return false;
  const id = slugifyEntityId(entityId);
  if (!extractSvgGroupById(svg, `char-${id}-root`)) return false;
  if (/<filter\b|feGaussianBlur/i.test(svg)) return false;
  if (/<rect\b[^>]*width\s*=\s*["'](?:600|100%)["'][^>]*height\s*=\s*["'](?:900|100%)["']/i.test(svg)) {
    return false;
  }
  return true;
}

/**
 * Builds a clean standalone 600×900 SVG wrapper for an uploaded transparent PNG/WebP sprite
 * so it integrates seamlessly with Hard Character Lock, left/right mirroring, parallax, and Cut-Out breathing.
 */
export function buildSpriteCharacterSvg(
  entityId: string,
  spriteUrl: string,
  mirror = false
): string {
  const id = slugifyEntityId(entityId);
  const flipAttr = mirror ? ' transform="translate(600,0) scale(-1,1)"' : '';
  const safeHref = spriteUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 900"><g id="char-${id}-root" data-pivot="300,840"><g id="char-${id}-flip"${flipAttr}><image href="${safeHref}" x="24" y="88" width="552" height="752" preserveAspectRatio="xMidYMax meet"/></g></g></svg>`;
}

/**
 * Extracts `<defs>` markup and balanced `<g id="char-<id>-root">` from either a
 * standalone `<svg>` character rig or a raw `<g>` snippet, namespacing every
 * non-`dw-*` def ID (`rig-<id>-<oldId>`) so multiple rigs & scene gradients never collide.
 */
function extractStandaloneRigParts(
  canonicalInput: string,
  entityId: string
): { defsMarkup: string; groupMarkup: string; isStandalone: boolean } {
  const id = slugifyEntityId(entityId);
  const rootId = `char-${id}-root`;
  const isStandalone = /<svg\b/i.test(canonicalInput);
  if (!isStandalone) {
    return { defsMarkup: '', groupMarkup: canonicalInput.trim(), isStandalone: false };
  }

  const groupRaw = extractSvgGroupById(canonicalInput, rootId);
  if (!groupRaw) {
    return { defsMarkup: '', groupMarkup: canonicalInput.trim(), isStandalone: true };
  }

  const defsMatch = canonicalInput.match(/<defs\b[^>]*>([\s\S]*?)<\/defs>/i);
  let defsMarkup = defsMatch ? defsMatch[1].trim() : '';
  let groupMarkup = groupRaw.trim();

  // Strip any stray dw-* defs inside the rig (shared canonically by Dorawave)
  defsMarkup = defsMarkup.replace(
    /<(pattern|radialGradient|linearGradient)\b[^>]*\bid\s*=\s*["']dw-[^"']+["'][^>]*>(?:[\s\S]*?<\/\1>|\s*)/gi,
    ''
  );

  // Collect all custom def IDs and namespace them uniquely for this character
  const defIds = Array.from(defsMarkup.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi))
    .map((m) => m[1].trim())
    .filter((d) => Boolean(d) && !d.startsWith('dw-'));
  const uniqueDefIds = Array.from(new Set(defIds));

  for (const oldDefId of uniqueDefIds) {
    const newDefId = `rig-${id}-${oldDefId}`;
    const escaped = oldDefId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const idAttrRe = new RegExp(`\\bid\\s*=\\s*(["'])${escaped}\\1`, 'g');
    const urlRefRe = new RegExp(`url\\(#${escaped}\\)`, 'g');
    const hrefRefRe = new RegExp(`(href\\s*=\\s*["'])#${escaped}(["'])`, 'g');
    defsMarkup = defsMarkup.replace(idAttrRe, `id="${newDefId}"`).replace(hrefRefRe, `$1#${newDefId}$2`);
    groupMarkup = groupMarkup.replace(urlRefRe, `url(#${newDefId})`);
  }

  return { defsMarkup, groupMarkup, isStandalone: true };
}

/**
 * Injects extra `<defs>` items into an SVG string (creating `<defs>` if absent).
 */
function injectDefsIntoSvg(svg: string, extraDefs: string): string {
  const trimmed = extraDefs.trim();
  if (!trimmed) return svg;
  if (/<defs\b[^>]*\/>/i.test(svg)) {
    return svg.replace(/<defs\b[^>]*\/>/i, `<defs>${trimmed}</defs>`);
  }
  if (/<defs\b[^>]*>/i.test(svg)) {
    return svg.replace(/<defs\b[^>]*>/i, (m) => `${m}${trimmed}`);
  }
  return svg.replace(/<svg\b[^>]*>/i, (m) => `${m}<defs>${trimmed}</defs>`);
}

const RIG_BACK_VIEW_RE =
  /\b(from\s+behind|rear\s+view|back\s+view|peephole|facing\s+the\s+door|facing\s+away|turns?\s+away|walks?\s+away|looking\s+out\s+(?:the\s+)?window|back\s+to\s+camera)\b|sau\s*lưng|phía\s*sau|mắt\s*thần|quay\s*lưng|nhìn\s*cửa|quay\s*mặt\s*đi|bước\s*vào\s*cửa|nhìn\s*ra\s*cửa\s*sổ/i;
const RIG_LEFT_VIEW_RE =
  /\b(facing\s+left|looking\s+left|walks?\s+left|turns?\s+left|moving\s+left|toward\s+the\s+left)\b|sang\s*trái|qua\s*trái|nhìn\s*trái|quay\s*trái|bước\s*trái/i;
const RIG_SIDE_VIEW_RE =
  /\b(side\s+view|profile|walking|approaches?|approaching|facing\s+right|looking\s+right|walks?\s+right|turns?\s+right|toward\s+the\s+door|toward\s+the\s+right|stepping)\b|nghiêng|đi\s*bộ|bước\s*tới|sang\s*phải|qua\s*phải|nhìn\s*phải|quay\s*phải|quay\s*sang/i;

/**
 * Automatically selects which character rig angle best matches a scene (0 tokens):
 * - 'back' for rear/peephole/facing-door shots
 * - 'side' (mirror:true for LEFT) for profile/walking/left-right shots
 * - 'front' otherwise
 */
export function detectCharacterRigView(scene: SceneItem): {
  view: CharacterRigView;
  mirror: boolean;
  label: string;
} {
  if (scene.facingOverride && scene.facingOverride !== 'auto') {
    if (scene.facingOverride === 'back') return { view: 'back', mirror: false, label: 'Sau lưng (chọn)' };
    if (scene.facingOverride === 'left') return { view: 'side', mirror: true, label: 'Trái ↔ (chọn)' };
    if (scene.facingOverride === 'right') return { view: 'side', mirror: false, label: 'Phải (chọn)' };
    return { view: 'front', mirror: false, label: 'Trước (chọn)' };
  }
  const text = `${scene.visualPrompt || ''} ${scene.narration || ''}`;
  if (RIG_BACK_VIEW_RE.test(text)) {
    return { view: 'back', mirror: false, label: 'Sau lưng' };
  }
  if (RIG_LEFT_VIEW_RE.test(text)) {
    return { view: 'side', mirror: true, label: 'Trái ↔' };
  }
  if (RIG_SIDE_VIEW_RE.test(text)) {
    return { view: 'side', mirror: false, label: 'Nghiêng phải' };
  }
  return { view: 'front', mirror: false, label: 'Chính diện' };
}

/**
 * Resolves the best available SVG rig markup for a character in `scene`,
 * wrapping with horizontal mirror (`translate(600,0) scale(-1,1)`) inside a dedicated
 * `#char-<id>-flip` group so outer placement & `data-pivot` stay completely clean.
 */
export function resolveCharacterRigSvgForScene(
  scene: SceneItem,
  asset: SvgAssetSnippet,
  entityDef?: Pick<EntityDefinition, 'id' | 'label' | 'visualDesc'>
): { svg: string; view: CharacterRigView; mirror: boolean; label: string } {
  const picked = detectCharacterRigView(scene);

  // Uploaded transparent PNG/WebP sprite cutout (0 token, zero broken joints!)
  if (asset.spriteUrl) {
    const mirror = picked.mirror;
    return {
      svg: buildSpriteCharacterSvg(asset.entityId, asset.spriteUrl, mirror),
      view: picked.view,
      mirror,
      label: mirror ? 'PNG · Trái ↔' : 'PNG · Chuẩn',
    };
  }

  // Parametric Puppet Engine: instant 0-token articulated pose + view + expression + hand prop!
  if (asset.puppetConfig) {
    const dir = detectPuppetDirective(scene, entityDef, asset.puppetConfig);
    const rendered = renderPuppetSvg(asset.entityId, asset.puppetConfig, {
      view: dir.view,
      mirror: dir.mirror,
      pose: dir.pose,
      expression: dir.expression,
      outfitStyle: dir.outfitStyle,
      heldProp: dir.heldProp,
      standalone: true,
    });
    const viewName =
      dir.view === 'back' ? 'Sau lưng' : dir.mirror ? 'Trái ↔' : dir.view === 'side' ? 'Phải' : 'Trước';
    return {
      svg: rendered.svg,
      view: dir.view,
      mirror: dir.mirror,
      label: `${viewName} · ${dir.pose}${dir.heldProp !== 'none' ? ` + ${dir.heldProp}` : ''}`,
    };
  }

  let chosenView: CharacterRigView = picked.view;
  let chosenSvg =
    picked.view === 'back'
      ? asset.views?.back || ''
      : picked.view === 'side'
      ? asset.views?.side || ''
      : asset.svg || asset.views?.front || '';

  let mirror = picked.mirror;
  if (!chosenSvg) {
    chosenView = 'front';
    chosenSvg = asset.svg || asset.views?.front || '';
    // Allow explicit left-mirroring even if only front view exists when user forces 'left'
    mirror = scene.facingOverride === 'left';
  }

  // Isolate mirror transform inside dedicated `#char-<id>-flip` while preserving root ID & data-pivot!
  if (mirror && chosenSvg) {
    const id = slugifyEntityId(asset.entityId);
    const rootId = `char-${id}-root`;
    const inner = extractSvgGroupById(chosenSvg, rootId);
    if (inner) {
      const hasFlipWrapper = new RegExp(`\\bid\\s*=\\s*["']char-${id}-flip["']`, 'i').test(inner);
      if (!hasFlipWrapper) {
        const innerRenamed = inner.replace(
          new RegExp(`^<g\\b([^>]*)\\bid\\s*=\\s*["']${rootId}["']`, 'i'),
          `<g$1id="${rootId}-m"`
        );
        const mirroredInner = `<g id="${rootId}" data-pivot="300,840"><g id="char-${id}-flip" transform="translate(600,0) scale(-1,1)">${innerRenamed}</g></g>`;
        chosenSvg = replaceSvgGroupById(chosenSvg, rootId, mirroredInner);
      }
    }
  }

  return {
    svg: chosenSvg,
    view: chosenView,
    mirror,
    label: chosenView === 'front' && !mirror ? 'Chính diện' : picked.label,
  };
}

/**
 * Normalizes / clamps placement transforms for standalone 600x900 character rigs.
 * ALWAYS outputs positive uniform `scale(s)` (NEVER negative scaleX/scaleY!) so
 * LLM placeholders can never flip characters upside-down or double-mirror them.
 */
export function sanitizeStandalonePlacement(
  rawTransform: string,
  vw: number,
  vh: number,
  slotIndex: number,
  totalSlots: number
): string {
  const heightRatio = totalSlots >= 3 ? 0.36 : totalSlots === 2 ? 0.42 : 0.48;
  const defaultScale = Math.round(((vh * heightRatio) / 750) * 100) / 100;
  const slotCenterX = totalSlots > 1 ? (vw / (totalSlots + 1)) * (slotIndex + 1) : vw / 2;
  const defaultTx = Math.round(slotCenterX - 300 * defaultScale);
  const defaultTy = Math.round(vh * 0.76 - 840 * defaultScale);
  const fallback = `translate(${defaultTx},${defaultTy}) scale(${defaultScale})`;

  if (!rawTransform) return fallback;

  const tMatch = rawTransform.match(/translate\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/i);
  const sMatch = rawTransform.match(/scale\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/i);
  const tx = tMatch ? Number.parseFloat(tMatch[1]) : NaN;
  const ty = tMatch && tMatch[2] !== undefined ? Number.parseFloat(tMatch[2]) : NaN;
  const sx = sMatch ? Number.parseFloat(sMatch[1]) : NaN;

  if (!Number.isFinite(sx) || Math.abs(sx) < 0.45 || Math.abs(sx) > 2.2) {
    return fallback;
  }
  const absScale = Math.round(Math.abs(sx) * 100) / 100;
  const finalTx = Number.isFinite(tx) ? tx : defaultTx;
  const finalTy = Number.isFinite(ty) ? ty : defaultTy;

  // If the LLM used negative scaleX/scaleY, discard its shifted origin X so the positive character stays centered where placed
  const compensatedTx = sx < 0 ? finalTx - 600 * absScale : finalTx;
  const feetX = compensatedTx + 300 * absScale;
  const feetY = finalTy + 840 * absScale;
  const headY = finalTy + 95 * absScale;

  if (
    feetY < vh * 0.54 ||
    feetY > vh * 0.86 ||
    headY < vh * 0.04 ||
    feetX < vw * 0.14 ||
    feetX > vw * 0.86
  ) {
    return fallback;
  }

  return `translate(${Math.round(compensatedTx)},${Math.round(finalTy)}) scale(${absScale})`;
}

/**
 * Verbatim Hard-Reuse merger for characters: for each `[charId, canonicalSvg]` entry,
 * replaces `<g id="char-<charId>-root">` (or fallback `<g id="char-root">`) with the exact
 * canonical character rig while PRESERVING any `transform="..."` the model placed on the
 * placeholder so position, scale, and horizontal flip still adapt to each scene!
 * Automatically extracts & namespaces `<defs>` for standalone `/api/char-rig` SVGs.
 */
export function applyLockedCharacterRigs(
  generatedSvg: string,
  lockedCharacterSvgs: Record<string, string>
): string {
  if (!generatedSvg || !lockedCharacterSvgs) return generatedSvg;
  let out = generatedSvg;
  let injectedDefs = '';
  const vbMatchGlobal = out.match(/viewBox\s*=\s*["']\s*[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
  const sceneVw = vbMatchGlobal ? Number.parseFloat(vbMatchGlobal[1]) : 1080;
  const sceneVh = vbMatchGlobal ? Number.parseFloat(vbMatchGlobal[2]) : 1920;

  interface PlannedRig {
    rawId: string;
    id: string;
    rootId: string;
    canonicalGroup: string;
    isStandalone: boolean;
    placementTransform: string;
    feetX: number;
    feetY: number;
    scale: number;
  }
  const planned: PlannedRig[] = [];
  const entries = Object.keys(lockedCharacterSvgs);

  for (const [rawId, canonicalInput] of Object.entries(lockedCharacterSvgs)) {
    const id = slugifyEntityId(rawId);
    if (!canonicalInput || !canonicalInput.trim()) continue;

    const { defsMarkup, groupMarkup: canonicalGroup, isStandalone } = extractStandaloneRigParts(
      canonicalInput,
      id
    );
    if (defsMarkup) injectedDefs += defsMarkup;

    const rootId = `char-${id}-root`;
    const placeholder =
      extractSvgGroupById(out, rootId) ||
      (entries.length === 1 ? extractSvgGroupById(out, 'char-root') : null);

    let placementTransform = '';
    if (placeholder) {
      const openTagMatch = placeholder.match(/^<g\b([^>]*)>/i);
      const tMatch = openTagMatch?.[1].match(/\btransform\s*=\s*["']([^"']+)["']/i);
      if (tMatch) placementTransform = tMatch[1].trim();
    }

    let feetX = sceneVw / 2;
    let feetY = sceneVh * 0.76;
    let scale = 1;
    if (isStandalone) {
      const slotIndex = Math.max(0, entries.indexOf(rawId));
      placementTransform = sanitizeStandalonePlacement(
        placementTransform,
        sceneVw,
        sceneVh,
        slotIndex,
        entries.length
      );
      const tM = placementTransform.match(/translate\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/i);
      const sM = placementTransform.match(/scale\(\s*([-\d.]+)(?:[\s,]+([-\d.]+))?\s*\)/i);
      const pTx = tM ? Number.parseFloat(tM[1]) : 0;
      const pTy = tM && tM[2] !== undefined ? Number.parseFloat(tM[2]) : 0;
      scale = sM ? Math.abs(Number.parseFloat(sM[1])) : 1;
      feetX = pTx + 300 * scale;
      feetY = pTy + 840 * scale;
    }

    planned.push({ rawId, id, rootId, canonicalGroup, isStandalone, placementTransform, feetX, feetY, scale });
  }

  // Deterministic anti-overlap pass: if 2+ standalone rigs crowd too close horizontally,
  // space them evenly across the safe width on a shared grounded baseline.
  const standalonePlanned = planned.filter((p) => p.isStandalone);
  if (standalonePlanned.length >= 2) {
    const sortedByX = [...standalonePlanned].sort((a, b) => a.feetX - b.feetX);
    const minGap = Math.max(190, (sceneVw * 0.72) / (standalonePlanned.length + 1));
    let hasOverlap = false;
    for (let i = 1; i < sortedByX.length; i++) {
      if (Math.abs(sortedByX[i].feetX - sortedByX[i - 1].feetX) < minGap) {
        hasOverlap = true;
        break;
      }
    }
    if (hasOverlap) {
      const n = sortedByX.length;
      const targetScale =
        Math.round(((sceneVh * (n >= 3 ? 0.36 : 0.42)) / 750) * 100) / 100;
      const avgFeetY =
        sortedByX.reduce((acc, p) => acc + p.feetY, 0) / n;
      const groundedFeetY = Math.round(
        Math.max(sceneVh * 0.58, Math.min(sceneVh * 0.82, avgFeetY))
      );
      sortedByX.forEach((item, idx) => {
        const cx = (sceneVw / (n + 1)) * (idx + 1);
        const tx = Math.round(cx - 300 * targetScale);
        const ty = Math.round(groundedFeetY - 840 * targetScale);
        item.scale = targetScale;
        item.feetX = cx;
        item.feetY = groundedFeetY;
        item.placementTransform = `translate(${tx},${ty}) scale(${targetScale})`;
      });
    }
  }

  for (const item of planned) {
    const { rootId, canonicalGroup, isStandalone, placementTransform, feetX, feetY } = item;
    const scenePivotAttr =
      isStandalone && placementTransform
        ? ` data-pivot="${Math.round(feetX)},${Math.round(feetY)}"`
        : '';

    const mergedGroup = placementTransform
      ? `<g id="${rootId}"${scenePivotAttr} transform="${placementTransform}">${canonicalGroup.replace(
          new RegExp(`^<g\\b([^>]*)\\bid\\s*=\\s*["']${rootId}["']`, 'i'),
          `<g$1id="${rootId}-rig"`
        )}</g>`
      : canonicalGroup;

    if (extractSvgGroupById(out, rootId)) {
      out = replaceSvgGroupById(out, rootId, mergedGroup);
    } else if (entries.length === 1 && extractSvgGroupById(out, 'char-root')) {
      out = replaceSvgGroupById(out, 'char-root', mergedGroup);
    } else {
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

  if (injectedDefs) {
    out = injectDefsIntoSvg(out, injectedDefs);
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
    characters: assets.characters
      ? Object.fromEntries(
          Object.entries(assets.characters).map(([k, v]) => [
            k,
            { ...v, views: v.views ? { ...v.views } : undefined, rigIds: [...v.rigIds], pivots: { ...v.pivots } },
          ])
        )
      : undefined,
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
const CHAR_POSE_OR_OUTFIT_CHANGE_RE =
  /\b(pajamas?|nightgown|robe|suit|uniform|dress|costume|armor|towel|bath|shower|swimming|sleeping|asleep|lying|sitting|sit|desk|chair|throne|typing|keyboard|computer|laptop|hiding|hide|bush|crouching|kneeling|crawling|climbing|driving|riding|running|jumping|falling|flying|binoculars?|telescope|key|keys|umbrella|phone|mirror|split[-\s]?screen|close[-\s]?up|extreme\s+close|pov|from\s+behind|rear\s+view)\b|đồ\s*ngủ|mặc\s+bộ|thay\s+đồ|ngồi|nằm|ngủ|núp|bụi\s*cây|quỳ|trèo|lái\s*xe|chạy|nhảy|bàn\s*phím|máy\s*tính|ống\s*nhòm|chìa\s*khóa|điện\s*thoại|tắm|cận\s*cảnh|sau\s*lưng|tách\s*màn/i;

const LOC_CAMERA_SHIFT_RE =
  /\b(split[-\s]?screen|close[-\s]?up|extreme\s+close|macro|pov|from\s+above|bird'?s?\s*eye|aerial|worm'?s?\s*eye|overhead|top[-\s]?down|inside\s+looking\s+out|outside\s+looking\s+in|flashback|dream|fantasy|imagining)\b|tách\s*màn|cận\s*cảnh|từ\s*trên\s*xuống|tưởng\s*tượng|hồi\s*tưởng|giấc\s*mơ/i;

/**
 * Decides whether a character asset should be HARD-merged verbatim (`true`)
 * or passed as a SOFT reference in the prompt so AI can freely change pose/outfit/props (`false`).
 */
export function shouldHardLockCharacter(
  scene: SceneItem,
  asset: SvgAssetSnippet | undefined,
  mode: ContinuityLockMode = 'auto'
): boolean {
  if (!asset?.svg) return false;
  // Parametric puppets already handle lie/sit/walk/peek/hold-phone/back/side/left natively
  // so they can stay hard-merged verbatim with ZERO missing limbs!
  if (asset.puppetConfig) {
    // Do NOT hard-insert a remote phone caller (e.g. landlord) standing physically inside the room!
    if (Array.isArray(scene.characterIds) && isRemotePhoneCaller(scene, asset.entityId, scene.characterIds)) {
      return false;
    }
    if (scene.lockCharacters === false) return false;
    if (scene.lockCharacters === true) return true;
    return mode !== 'soft';
  }
  // Standalone character rigs from /api/char-rig (clean <g id="char-<id>-root">, no bg rect, no <filter>)
  // are safe to hard-merge verbatim WITH namespaced <defs>! Unsafe manual full-scene SVGs stay soft.
  if (asset.sourceSceneId === 'manual' && !isCleanStandaloneRigSvg(asset.svg, asset.entityId)) {
    return false;
  }
  if (asset.sourceSceneId !== 'manual' && !asset.pinned && asset.sourceSceneId === scene.id) {
    return false;
  }
  if (scene.lockCharacters === false) return false;
  if (scene.lockCharacters === true) return true;
  if (mode === 'soft') return false;
  if (mode === 'hard') return true;
  // mode === 'auto': unlock automatically when the scene changes outfit, pose, camera, or hand prop
  const text = `${scene.visualPrompt || ''} ${scene.narration || ''}`;
  return !CHAR_POSE_OR_OUTFIT_CHANGE_RE.test(text);
}

/**
 * Decides whether a location #bg/#mid asset should be HARD-merged verbatim (`true`)
 * or passed as a SOFT architectural anchor reference (`false`).
 */
export function shouldHardLockLocation(
  scene: SceneItem,
  asset: SvgAssetSnippet | undefined,
  mode: ContinuityLockMode = 'auto'
): boolean {
  if (!asset?.svg) return false;
  if (asset.sourceSceneId === 'manual' && !isCleanStandaloneLocationSvg(asset.svg)) return false;
  if (asset.sourceSceneId !== 'manual' && !asset.pinned && asset.sourceSceneId === scene.id) {
    return false;
  }
  if (scene.lockLocationBg === false) return false;
  if (scene.lockLocationBg === true) return true;
  if (mode === 'soft') return false;
  if (mode === 'hard') return true;
  // mode === 'auto': unlock when camera angle/framing drastically shifts (e.g. split-screen, close-up, POV)
  const text = `${scene.visualPrompt || ''} ${scene.narration || ''}`;
  return !LOC_CAMERA_SHIFT_RE.test(text);
}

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
      const prevChar = next.characters[id];
      // Never overwrite pinned assets or assets harvested from a different scene;
      // DO refresh when re-drawing the very same unpinned source scene.
      if (prevChar && (prevChar.pinned || prevChar.sourceSceneId !== scene.id)) continue;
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
    const prevLoc = next.locations[locKey];
    if (!prevLoc || (!prevLoc.pinned && prevLoc.sourceSceneId === scene.id)) {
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
      const prevProp = next.props[propId];
      if (prevProp && (prevProp.pinned || prevProp.sourceSceneId !== scene.id)) continue;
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

  // 7. Detect dangerous single-arg negative scale(-x) that flips characters upside down
  if (/scale\(\s*-\s*[\d.]+\s*\)/i.test(opts.svg)) {
    warnings.push('Phát hiện lệnh scale âm 1 tham số (dễ lật ngược trục Y) — nên dùng bộ chọn hướng Trái/Phải của Dorawave.');
  }

  return warnings;
}

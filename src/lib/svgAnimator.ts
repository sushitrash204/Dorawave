import type { KeyframeAnimTrack, RigMotionMode, SceneItem } from '@/types/project';

export interface EvalOptions {
  /** 'cutout' (default, safe): disables limb/head bone rotations from LLM tracks to prevent joint flipping */
  rigMotionMode?: RigMotionMode;
  /** Optional per-character override map (keyed by slugified char id) */
  characterMotionModes?: Record<string, RigMotionMode>;
}

const CHAR_BONE_SUFFIX_RE =
  /-(head|torso|body|coat-tail|coat|arm-l|arm-r|arm|forearm-l|forearm-r|forearm|hand-l|hand-r|leg-l|leg-r|leg|calf-l|calf-r|calf|flip|rig)$/i;

const CHAR_ROOT_RE = /^char-(?:[a-z0-9-]+-)?root$/i;

function isCharBoneId(cleanId: string): boolean {
  return /^char-/i.test(cleanId) && CHAR_BONE_SUFFIX_RE.test(cleanId);
}

function getSafeRotLimit(cleanId: string, mode: RigMotionMode): number {
  if (/-head$/i.test(cleanId)) return mode === 'cutout' ? 0 : 12;
  if (CHAR_ROOT_RE.test(cleanId) || /-(torso|body)$/i.test(cleanId)) {
    return mode === 'cutout' ? 3 : 6;
  }
  if (/-(arm|forearm|hand|leg|calf)/i.test(cleanId)) {
    return mode === 'cutout' ? 0 : 28;
  }
  return 35;
}

function clampVal(v: number, limit: number): number {
  return Math.max(-limit, Math.min(limit, v));
}

function resolveCharMode(cleanId: string, opts?: EvalOptions): RigMotionMode {
  const defaultMode: RigMotionMode = opts?.rigMotionMode || 'cutout';
  if (!opts?.characterMotionModes) return defaultMode;
  const m = cleanId.match(/^char-([a-z0-9-]+?)(?:-(?:root|head|torso|body|arm|forearm|hand|leg|calf|coat|flip|rig))?$/i);
  if (m && opts.characterMotionModes[m[1]]) return opts.characterMotionModes[m[1]];
  return defaultMode;
}

export function clamp01(v: number): number {
  return Math.max(0, Math.min(1, v));
}

export function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

export function smoothstep(edge0: number, edge1: number, x: number): number {
  if (edge1 <= edge0) return x >= edge1 ? 1 : 0;
  const t = clamp01((x - edge0) / (edge1 - edge0));
  return t * t * (3 - 2 * t);
}

export function flickerNoise(sec: number): number {
  const n = Math.sin(sec * 17.3) * Math.sin(sec * 5.7) + Math.sin(sec * 31.1) * 0.4;
  return n > 0.72 ? 0.32 : n < -0.78 ? 0.65 : 0.96;
}

function getBaseTransform(el: Element): string {
  const cached = el.getAttribute('data-base-transform');
  if (cached !== null) return cached;
  const existing = el.getAttribute('transform') || '';
  el.setAttribute('data-base-transform', existing);
  return existing;
}

function getViewBoxCenter(svg: SVGSVGElement): { cx: number; cy: number; w: number; h: number } {
  const vb = svg.getAttribute('viewBox');
  if (vb) {
    const parts = vb.trim().split(/[\s,]+/).map(Number);
    if (parts.length === 4 && parts.every((n) => Number.isFinite(n)) && parts[2] > 0 && parts[3] > 0) {
      return { cx: parts[0] + parts[2] / 2, cy: parts[1] + parts[3] / 2, w: parts[2], h: parts[3] };
    }
  }
  return { cx: 540, cy: 960, w: 1080, h: 1920 };
}

export function applyPivot(
  el: Element | null,
  rotDeg = 0,
  tx = 0,
  ty = 0,
  sx = 1,
  sy = 1,
  fallbackCx = 540,
  fallbackCy = 960,
  viewW = 1080,
  viewH = 1920
) {
  if (!el) return;
  const base = getBaseTransform(el);
  const pivotAttr = el.getAttribute('data-pivot');
  let px = fallbackCx;
  let py = fallbackCy;
  let validPivot = false;
  if (pivotAttr) {
    const parts = pivotAttr.split(/[\s,]+/).map(Number);
    if (
      parts.length >= 2 &&
      Number.isFinite(parts[0]) &&
      Number.isFinite(parts[1]) &&
      parts[0] >= -viewW * 0.5 &&
      parts[0] <= viewW * 1.5 &&
      parts[1] >= -viewH * 0.5 &&
      parts[1] <= viewH * 1.5
    ) {
      px = parts[0];
      py = parts[1];
      validPivot = true;
    }
  }
  if (!validPivot && typeof (el as SVGGraphicsElement).getBBox === 'function') {
    try {
      const bb = (el as SVGGraphicsElement).getBBox();
      if (Number.isFinite(bb.width) && bb.width > 0 && Number.isFinite(bb.height) && bb.height > 0) {
        px = bb.x + bb.width / 2;
        py = bb.y + bb.height;
      }
    } catch {}
  }

  // If element's base transform mirrors horizontally (scale(-1, 1)), invert rotation & tx so motion matches visual facing
  const isMirrored = /scale\(\s*-\s*[\d.]+/i.test(base);
  const safeRot = isMirrored ? -rotDeg : rotDeg;
  const safeTx = isMirrored ? -tx : tx;
  const safeSx = Math.max(0.1, Math.min(3.5, sx));
  const safeSy = Math.max(0.1, Math.min(3.5, sy));

  const animTransform = `translate(${(px + safeTx).toFixed(2)}, ${(py + ty).toFixed(2)}) rotate(${safeRot.toFixed(2)}) scale(${safeSx.toFixed(3)}, ${safeSy.toFixed(3)}) translate(${(-px).toFixed(2)}, ${(-py).toFixed(2)})`;
  el.setAttribute('transform', base ? `${animTransform} ${base}` : animTransform);
}

function findTarget(svg: SVGSVGElement, rawId: string): Element | null {
  const id = rawId.replace(/^#/, '').trim();
  if (!id) return null;
  try {
    return svg.querySelector(`[id="${CSS.escape(id)}"]`);
  } catch {
    return svg.getElementById?.(id) || null;
  }
}

export interface EvalResult {
  shakeX: number;
  shakeY: number;
}

/**
 * Evaluate the 4-Tier Motion Comic Contract directly on an SVG DOM element:
 * - Tier 1: Cohesive depth parallax on #bg / #mid / #subject / #light / #fg
 * - Tier 1.5: Procedural subjectAction (idle/walk/run/tense) & #light breathing/flicker/heartbeat
 * - Tier 2 & 3: Pivot-rigged keyframe tracks (oscillate, tween, flicker, vibrate)
 * - Tier 4: Impact shake from sfxCues or scene animationFx
 */
export function evaluateRiggedSvg(
  svg: SVGSVGElement,
  scene: SceneItem,
  localSec: number,
  progress: number,
  options?: EvalOptions
): EvalResult {
  const t = clamp01(progress);
  const eased = 0.5 - 0.5 * Math.cos(Math.PI * t);
  const fx = scene.animationFx || 'parallax';
  const { cx, cy, w, h } = getViewBoxCenter(svg);

  // Tier 1: Cohesive depth parallax
  let panX = 0;
  let zoom = 0;
  if (scene.cameraMotion === 'zoom-in') zoom = eased * 0.085;
  else if (scene.cameraMotion === 'zoom-out') zoom = (1 - eased) * 0.085;
  else if (scene.cameraMotion === 'pan-left') {
    zoom = 0.06;
    panX = w * 0.032 * (0.5 - eased);
  } else if (scene.cameraMotion === 'pan-right') {
    zoom = 0.06;
    panX = -w * 0.032 * (0.5 - eased);
  } else {
    zoom = eased * 0.025;
  }

  // Heartbeat subtle zoom pulse
  const hbWave = fx === 'heartbeat' ? Math.pow(Math.max(0, Math.sin(localSec * 4.2)), 6) * 0.032 : 0;

  // Procedural subject action offsets layered smoothly on #subject
  const action = scene.subjectAction || 'idle';
  let subjTx = 0;
  let subjTy = 0;
  let subjRot = 0;
  let subjSy = 1;
  if (fx !== 'none') {
    if (action === 'idle') {
      subjSy = 1 + Math.sin(localSec * 1.9) * 0.012;
      subjTy = -Math.sin(localSec * 1.9) * (h * 0.0025);
    } else if (action === 'walk') {
      subjTy = -Math.abs(Math.sin(localSec * 3.4)) * (h * 0.008);
      subjRot = Math.sin(localSec * 3.4) * 1.15;
    } else if (action === 'run') {
      subjTy = -Math.abs(Math.sin(localSec * 7.2)) * (h * 0.013);
      subjRot = Math.sin(localSec * 7.2) * 2.2;
      subjTx = Math.sin(localSec * 3.6) * (w * 0.005);
    } else if (action === 'tense') {
      subjTx = Math.sin(localSec * 29) * 1.8;
      subjTy = Math.cos(localSec * 23) * 1.2;
      subjSy = 1 + Math.sin(localSec * 3.5) * 0.008;
    }
  }

  const depthLayers: Array<{ id: string; depth: number; scaleInc: number }> = [
    { id: 'bg', depth: 0.3, scaleInc: 0.035 },
    { id: 'mid', depth: 0.65, scaleInc: 0.075 },
    { id: 'subject', depth: 1.0, scaleInc: 0.115 },
    { id: 'light', depth: 1.0, scaleInc: 0.115 },
    { id: 'fg', depth: 1.45, scaleInc: 0.165 },
  ];

  const layerIdSet = new Set(depthLayers.map((l) => l.id));

  if (fx !== 'none') {
    for (const { id, depth, scaleInc } of depthLayers) {
      const el = findTarget(svg, id);
      if (!el) continue;
      const base = getBaseTransform(el);
      const s = 1.01 + (zoom * (scaleInc / 0.085) + hbWave) * Math.max(0.35, depth * 0.85);
      const tx = panX * depth + (id === 'subject' ? subjTx : 0);
      const ty = id === 'subject' ? subjTy : 0;
      const rot = id === 'subject' ? subjRot : 0;
      const sy = id === 'subject' ? s * subjSy : s;
      const layerTransform = `translate(${(cx + tx).toFixed(2)}, ${(cy + ty).toFixed(2)}) rotate(${rot.toFixed(2)}) scale(${s.toFixed(3)}, ${sy.toFixed(3)}) translate(${(-cx).toFixed(2)}, ${(-cy).toFixed(2)})`;
      el.setAttribute('transform', base ? `${layerTransform} ${base}` : layerTransform);

      if (id === 'light') {
        const lightOp =
          fx === 'flicker'
            ? lerp(0.35, 1.0, flickerNoise(localSec * 1.4))
            : 0.86 + 0.14 * (0.5 + 0.5 * Math.sin(localSec * 1.85));
        el.setAttribute('opacity', lightOp.toFixed(3));
      }
    }
  }

  // Tier 2 & 3: Evaluate JSON KeyframeAnimTrack[] (with safe Cut-Out gating & angle clamping)
  const tracks: KeyframeAnimTrack[] = Array.isArray(scene.animTracks) ? scene.animTracks : [];
  for (const track of tracks) {
    const cleanId = track.target?.replace(/^#/, '').trim() || '';
    if (!cleanId) continue;
    const el = findTarget(svg, cleanId);
    if (!el) continue;

    // Avoid overwriting top-level depth parallax transform if a track targets a whole depth layer
    const isTopLayer = layerIdSet.has(cleanId);
    const charMode = resolveCharMode(cleanId, options);
    const isBone = isCharBoneId(cleanId);
    const isCharRoot = CHAR_ROOT_RE.test(cleanId);

    // Cut-Out safety: skip LLM-generated limb/head bone rotations completely so characters never tear or flip!
    if (isBone && charMode === 'cutout') {
      continue;
    }

    const rotLimit = getSafeRotLimit(cleanId, charMode);
    const scaleMin = isCharRoot ? 0.94 : 0.1;
    const scaleMax = isCharRoot ? 1.06 : 3.0;
    const clampScale = (s: number) => Math.max(scaleMin, Math.min(scaleMax, s));

    const fromT = typeof track.fromT === 'number' ? track.fromT : 0;
    const toT = typeof track.toT === 'number' ? track.toT : 1;
    const inWindow = t >= fromT && t <= toT;
    const p = smoothstep(fromT, toT, t);
    const speed = typeof track.speed === 'number' && Number.isFinite(track.speed) ? track.speed : 2.0;
    const phase = typeof track.phase === 'number' && Number.isFinite(track.phase) ? track.phase : 0;

    if (track.mode === 'tween') {
      const rot = track.rot ? clampVal(lerp(track.rot[0], track.rot[1], p), rotLimit) : 0;
      const tx = track.tx ? lerp(track.tx[0], track.tx[1], p) : 0;
      const ty = track.ty ? lerp(track.ty[0], track.ty[1], p) : 0;
      const sc = track.scale ? clampScale(lerp(track.scale[0], track.scale[1], p)) : 1;
      if (!isTopLayer && (track.rot || track.tx || track.ty || track.scale)) {
        applyPivot(el, rot, isCharRoot && charMode === 'cutout' ? clampVal(tx, 14) : tx, isCharRoot && charMode === 'cutout' ? clampVal(ty, 10) : ty, sc, sc, cx, cy, w, h);
      }
      if (track.opacity) {
        el.setAttribute('opacity', clamp01(lerp(track.opacity[0], track.opacity[1], p)).toFixed(3));
      }
    } else if (track.mode === 'oscillate') {
      const activeMul = fromT === 0 && toT === 1 ? 1 : inWindow ? 1 : 0;
      const wave01 = (Math.sin(localSec * speed + phase) * 0.5 + 0.5) * activeMul;
      const rot = track.rot ? clampVal(lerp(track.rot[0], track.rot[1], wave01), rotLimit) : 0;
      const tx = track.tx ? lerp(track.tx[0], track.tx[1], wave01) : 0;
      const ty = track.ty ? lerp(track.ty[0], track.ty[1], wave01) : 0;
      const sc = track.scale ? clampScale(lerp(track.scale[0], track.scale[1], wave01)) : 1;
      if (!isTopLayer && (track.rot || track.tx || track.ty || track.scale)) {
        applyPivot(el, rot, isCharRoot && charMode === 'cutout' ? clampVal(tx, 14) : tx, isCharRoot && charMode === 'cutout' ? clampVal(ty, 10) : ty, sc, sc, cx, cy, w, h);
      }
      if (track.opacity) {
        el.setAttribute('opacity', clamp01(lerp(track.opacity[0], track.opacity[1], wave01)).toFixed(3));
      }
    } else if (track.mode === 'flicker') {
      const fl = flickerNoise(localSec * Math.max(0.5, speed / 2));
      const minOp = track.opacity ? track.opacity[0] : 0.25;
      const maxOp = track.opacity ? track.opacity[1] : 1.0;
      el.setAttribute('opacity', clamp01(lerp(minOp, maxOp, fl)).toFixed(3));
    } else if (track.mode === 'vibrate') {
      if (inWindow) {
        const ampX = track.tx ? Math.abs(track.tx[1] - track.tx[0]) * 0.5 || track.tx[1] : 6;
        const ampRot = track.rot ? Math.abs(track.rot[1] - track.rot[0]) * 0.5 || track.rot[1] : 1.5;
        const vx = Math.sin(localSec * (speed * 22)) * Math.min(18, ampX);
        const vr = clampVal(Math.sin(localSec * (speed * 18)) * Math.min(6, ampRot), rotLimit || 2);
        if (!isTopLayer) applyPivot(el, vr, vx, 0, 1, 1, cx, cy, w, h);
        if (track.opacity) el.setAttribute('opacity', String(clamp01(track.opacity[1])));
      } else {
        if (!isTopLayer) applyPivot(el, 0, 0, 0, 1, 1, cx, cy, w, h);
        if (track.opacity) el.setAttribute('opacity', String(clamp01(track.opacity[0])));
      }
    }
  }

  // Tier 4: Camera shock shake from SFX cues or scene animationFx
  let shakeX = 0;
  let shakeY = 0;

  if (fx === 'shake') {
    shakeX += Math.sin(localSec * 32) * 7;
    shakeY += Math.cos(localSec * 28) * 5;
  }

  if (Array.isArray(scene.sfxCues)) {
    for (const cue of scene.sfxCues) {
      if (!cue.shake) continue;
      const dt = t - cue.atT;
      if (dt >= 0 && dt <= 0.045) {
        const decay = 1 - dt / 0.045;
        shakeX += Math.sin(dt * 420) * 10 * decay;
        shakeY += Math.cos(dt * 360) * 8 * decay;
      }
    }
  }

  return { shakeX, shakeY };
}

'use client';

import { useEffect, useImperativeHandle, useRef, forwardRef, useState } from 'react';
import {
  ASPECT_DIMENSIONS,
  SUBTITLE_FONT_OPTIONS,
  getVideoColorPalette,
  SCENE_GAP_SEC,
  type SceneItem,
  type StoryProject,
  type WeatherEffect,
} from '@/types/project';
import { evaluateRiggedSvg } from '@/lib/svgAnimator';
import { ensureMangaDefsOnElement } from '@/lib/mangaTextures';
import { SfxEngine } from '@/lib/sfxAudio';

function fastHashSvg(str: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(36);
}

function buildCharMotionModes(project: StoryProject) {
  const chars = project.svgAssets?.characters;
  if (!chars) return undefined;
  const out: Record<string, 'cutout' | 'articulated'> = {};
  for (const [k, v] of Object.entries(chars)) {
    if (v?.motionMode) out[k] = v.motionMode;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

async function inlineSvgExternalImages(svgEl: SVGSVGElement): Promise<void> {
  const imgs = Array.from(svgEl.querySelectorAll('image'));
  for (const imgEl of imgs) {
    const href = imgEl.getAttribute('href') || imgEl.getAttribute('xlink:href') || '';
    if (!href || href.startsWith('data:')) continue;
    try {
      const resp = await fetch(href);
      if (!resp.ok) continue;
      const blob = await resp.blob();
      const dataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('read failed'));
        reader.readAsDataURL(blob);
      });
      if (dataUrl.startsWith('data:')) {
        imgEl.setAttribute('href', dataUrl);
        imgEl.removeAttribute('xlink:href');
      }
    } catch {}
  }
}

let cachedGrainTile: HTMLCanvasElement | null = null;
function getGrainTile(): HTMLCanvasElement | null {
  if (typeof document === 'undefined') return null;
  if (cachedGrainTile) return cachedGrainTile;
  const c = document.createElement('canvas');
  c.width = 160;
  c.height = 160;
  const gctx = c.getContext('2d');
  if (!gctx) return null;
  const img = gctx.createImageData(160, 160);
  const d = img.data;
  for (let i = 0; i < d.length; i += 4) {
    const v = Math.floor(Math.random() * 255);
    d[i] = v;
    d[i + 1] = v;
    d[i + 2] = v;
    d[i + 3] = 22;
  }
  gctx.putImageData(img, 0, 0);
  cachedGrainTile = c;
  return c;
}

const grainPatternCache = new WeakMap<CanvasRenderingContext2D, CanvasPattern | null>();
function getGrainPattern(ctx: CanvasRenderingContext2D): CanvasPattern | null {
  if (grainPatternCache.has(ctx)) return grainPatternCache.get(ctx) ?? null;
  const tile = getGrainTile();
  const pat = tile ? ctx.createPattern(tile, 'repeat') : null;
  grainPatternCache.set(ctx, pat);
  return pat;
}

function drawPivotOverlay(
  ctx: CanvasRenderingContext2D,
  svgEl: SVGSVGElement | null,
  width: number,
  height: number
) {
  if (!svgEl) return;
  const vb = (svgEl.getAttribute('viewBox') || `0 0 ${width} ${height}`).trim().split(/[\s,]+/).map(Number);
  const vw = vb.length === 4 && vb[2] > 0 ? vb[2] : width;
  const vh = vb.length === 4 && vb[3] > 0 ? vb[3] : height;
  const scaleX = width / vw;
  const scaleY = height / vh;
  const nodes = svgEl.querySelectorAll('[data-pivot]');
  ctx.save();
  ctx.font = `600 ${Math.round(Math.min(width, height) * 0.018)}px "JetBrains Mono", monospace`;
  nodes.forEach((n) => {
    const raw = n.getAttribute('data-pivot') || '';
    const parts = raw.split(/[\s,]+/).map(Number);
    if (parts.length < 2 || !Number.isFinite(parts[0]) || !Number.isFinite(parts[1])) return;
    const x = (parts[0] - (vb[0] || 0)) * scaleX;
    const y = (parts[1] - (vb[1] || 0)) * scaleY;
    const label = n.getAttribute('id') || 'pivot';

    ctx.strokeStyle = '#ffd45a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(x - 10, y);
    ctx.lineTo(x + 10, y);
    ctx.moveTo(x, y - 10);
    ctx.lineTo(x, y + 10);
    ctx.stroke();
    ctx.fillStyle = '#e11d48';
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(6,7,9,0.78)';
    const tw = ctx.measureText(label).width;
    ctx.fillRect(x + 10, y - 11, tw + 10, 22);
    ctx.fillStyle = '#ffd45a';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(label, x + 15, y);
  });
  ctx.restore();
}

export type ExportVideoFormat = 'mp4' | 'webm';

export interface CanvasPreviewHandle {
  exportVideo: (
    onProgress?: (pct: number, label: string) => void,
    format?: ExportVideoFormat
  ) => Promise<{ formatUsed: ExportVideoFormat; fallbackNote?: string }>;
  cancelExport: () => void;
  seekTo: (timeSec: number) => void;
}

interface CanvasPreviewProps {
  project: StoryProject;
  isPlaying: boolean;
  currentTime: number;
  playbackRate?: number;
  onTimeUpdate: (time: number) => void;
  onEnded: () => void;
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) {
    return `rgba(16, 17, 20, ${alpha})`;
  }
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${Math.max(0, Math.min(1, alpha)).toFixed(2)})`;
}

function getSceneTiming(scenes: SceneItem[]) {
  let cursor = 0;
  return scenes.map((scene) => {
    const duration = Math.max(1, scene.audioDurationSec || scene.durationSec || 5);
    const start = cursor;
    const end = cursor + duration + (scenes.indexOf(scene) < scenes.length - 1 ? SCENE_GAP_SEC : 0);
    cursor = end;
    return { scene, start, end, duration };
  });
}

function getActiveSubtitleChunk(text: string, progress: number): string {
  const clean = text.trim();
  if (!clean) return '';
  const sentences = clean
    .split(/(?<=[.!?;,…—])\s+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  for (const sent of sentences) {
    const words = sent.split(/\s+/).filter(Boolean);
    if (words.length <= 12) {
      chunks.push(sent);
    } else {
      const partCount = Math.ceil(words.length / 10);
      const perPart = Math.ceil(words.length / partCount);
      for (let i = 0; i < words.length; i += perPart) {
        chunks.push(words.slice(i, i + perPart).join(' '));
      }
    }
  }

  if (chunks.length <= 1) return clean;
  const weights = chunks.map((c) => Math.max(4, c.length));
  const totalW = weights.reduce((a, b) => a + b, 0);
  const target = Math.max(0, Math.min(0.9999, progress)) * totalW;
  let acc = 0;
  for (let i = 0; i < chunks.length; i++) {
    acc += weights[i];
    if (target <= acc) return chunks[i];
  }
  return chunks[chunks.length - 1];
}

function wrapText(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const test = line ? `${line} ${word}` : word;
    if (ctx.measureText(test).width > maxWidth && line) {
      lines.push(line);
      line = word;
    } else {
      line = test;
    }
  }
  if (line) lines.push(line);
  return lines;
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function drawWeatherOverlay(
  ctx: CanvasRenderingContext2D,
  effect: WeatherEffect | undefined,
  w: number,
  h: number,
  t: number,
  accent: string
) {
  if (!effect || effect === 'none') return;

  if (effect === 'rain') {
    // 3-layer slanted rain + wet ground splashes
    for (let layer = 0; layer < 3; layer++) {
      const count = layer === 0 ? 50 : layer === 1 ? 40 : 25;
      const speed = 420 + layer * 280;
      const len = 18 + layer * 16;
      ctx.strokeStyle = `rgba(234, 227, 210, ${0.14 + layer * 0.1})`;
      ctx.lineWidth = 1.2 + layer * 0.7;
      for (let i = 0; i < count; i++) {
        const x = (((i * 97 + layer * 31 - t * (65 + layer * 30)) % (w + 120)) + (w + 120)) % (w + 120) - 60;
        const y = ((i * 131 + t * speed) % (h + 90)) - 45;
        ctx.beginPath();
        ctx.moveTo(x, y);
        ctx.lineTo(x - 5 - layer * 3, y + len);
        ctx.stroke();
      }
    }
    ctx.strokeStyle = 'rgba(234, 227, 210, 0.28)';
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 12; i++) {
      const c = (t * 2.1 + i * 0.31) % 1;
      const sx = w * (0.14 + ((i * 0.19) % 0.72));
      const sy = h * (0.68 + ((i * 0.13) % 0.26));
      ctx.beginPath();
      ctx.ellipse(sx, sy, 3 + c * 14, 1.5 + c * 4.5, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (effect === 'snow') {
    ctx.fillStyle = 'rgba(244, 241, 234, 0.72)';
    for (let i = 0; i < 60; i++) {
      const seed = Math.abs(Math.sin(i * 47.3) * 1000);
      const sx = ((seed * 53 + Math.sin(t * 1.4 + i) * 35) % w + w) % w;
      const sy = (seed * 91 + t * (70 + (i % 4) * 20)) % h;
      const r = 2 + (i % 4) * 1.2;
      ctx.beginPath();
      ctx.arc(sx, sy, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (effect === 'embers') {
    for (let i = 0; i < 36; i++) {
      const seed = Math.abs(Math.sin(i * 63.1) * 1000);
      const ex = ((seed * 41 + Math.sin(t * 1.8 + i) * 38) % w + w) % w;
      const ey = h - ((seed * 83 + t * (65 + (i % 5) * 18)) % (h * 0.85));
      const r = 2.5 + (i % 3) * 1.5;
      ctx.fillStyle = i % 2 === 0 ? `${accent}cc` : 'rgba(255, 230, 170, 0.65)';
      ctx.beginPath();
      ctx.arc(ex, ey, r, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (effect === 'fog') {
    for (let i = 0; i < 6; i++) {
      const fx = ((i * w * 0.28 + t * (22 + i * 6)) % (w * 1.5)) - w * 0.25;
      const fy = h * (0.42 + (i % 3) * 0.14);
      const rad = Math.max(w, h) * 0.28;
      const fg = ctx.createRadialGradient(fx, fy, 10, fx, fy, rad);
      fg.addColorStop(0, 'rgba(244, 241, 234, 0.12)');
      fg.addColorStop(1, 'rgba(244, 241, 234, 0)');
      ctx.fillStyle = fg;
      ctx.fillRect(fx - rad, fy - rad, rad * 2, rad * 2);
    }
  } else if (effect === 'stars') {
    for (let i = 0; i < 55; i++) {
      const seed = Math.abs(Math.sin(i * 127.1) * 1000);
      const sx = (seed * 73) % w;
      const sy = (seed * 29) % (h * 0.58);
      const alpha = 0.25 + 0.65 * Math.abs(Math.sin(t * (1.2 + (i % 4) * 0.4) + i));
      ctx.fillStyle = `rgba(244, 241, 234, ${alpha.toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(sx, sy, 1.5 + (i % 3), 0, Math.PI * 2);
      ctx.fill();
    }
  }
}

function drawFallbackBackdrop(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  accent: string,
  progress: number,
  sceneIndex: number,
  bgColor = '#0b0c0e'
) {
  const grad = ctx.createRadialGradient(
    width * (0.35 + 0.3 * Math.sin(progress * Math.PI + sceneIndex)),
    height * 0.38,
    width * 0.08,
    width * 0.5,
    height * 0.5,
    Math.max(width, height) * 0.78
  );
  grad.addColorStop(0, `${accent}36`);
  grad.addColorStop(0.45, hexToRgba(bgColor, 0.92));
  grad.addColorStop(1, bgColor);
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);
}

function drawOverlayHud(
  ctx: CanvasRenderingContext2D,
  project: StoryProject,
  scene: SceneItem,
  sceneIndex: number,
  totalScenes: number,
  localT: number,
  duration: number,
  timeSec: number,
  width: number,
  height: number
) {
  const progress = duration > 0 ? localT / duration : 0;
  const palette = getVideoColorPalette(project.colorPaletteId);
  const sceneAccent = scene.accentColor || palette.sceneAccents[0] || '#ffd45a';
  const highlightColor = project.subtitleHighlightColor || sceneAccent || palette.subtitleHighlightColor;

  // Weather FX
  drawWeatherOverlay(ctx, scene.weatherEffect, width, height, timeSec, sceneAccent);

  // Manga speedlines when subject is running
  if (scene.subjectAction === 'run') {
    ctx.save();
    ctx.translate(width / 2, height * 0.48);
    ctx.strokeStyle = hexToRgba(palette.frameColor, 0.16);
    ctx.lineWidth = Math.max(2, width * 0.0028);
    for (let i = 0; i < 32; i++) {
      const angle = (i / 32) * Math.PI * 2 + Math.sin(timeSec * 14 + i) * 0.02;
      const inner = Math.min(width, height) * (0.36 + (i % 3) * 0.04);
      const outer = Math.max(width, height) * 0.95;
      ctx.beginPath();
      ctx.moveTo(Math.cos(angle) * inner, Math.sin(angle) * inner);
      ctx.lineTo(Math.cos(angle) * outer, Math.sin(angle) * outer);
      ctx.stroke();
    }
    ctx.restore();
  }

  // Vignette for readable subtitles (lighter wash for bright palettes so comic art stays crisp)
  const hexClean = (palette.bgColor || '#0b0c0e').replace('#', '');
  const bgLum =
    hexClean.length === 6
      ? (0.299 * parseInt(hexClean.slice(0, 2), 16) +
          0.587 * parseInt(hexClean.slice(2, 4), 16) +
          0.114 * parseInt(hexClean.slice(4, 6), 16)) /
        255
      : 0.05;
  const isLightPalette = bgLum > 0.55;
  const vig = ctx.createLinearGradient(0, 0, 0, height);
  vig.addColorStop(0, hexToRgba(palette.bgColor, isLightPalette ? 0.14 : 0.42));
  vig.addColorStop(0.28, hexToRgba(palette.bgColor, isLightPalette ? 0.0 : 0.03));
  vig.addColorStop(0.65, hexToRgba(palette.bgColor, isLightPalette ? 0.06 : 0.25));
  vig.addColorStop(1, hexToRgba(palette.bgColor, isLightPalette ? 0.42 : 0.9));
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, width, height);

  // Subtle animated film grain overlay (single CanvasPattern fillRect — ultra fast!)
  if (project.filmGrain !== false) {
    const pat = getGrainPattern(ctx);
    if (pat) {
      const gx = -((Math.floor(timeSec * 12) * 37) % 160);
      const gy = -((Math.floor(timeSec * 12) * 53) % 160);
      ctx.save();
      ctx.translate(gx, gy);
      ctx.fillStyle = pat;
      ctx.fillRect(-gx, -gy, width, height);
      ctx.restore();
    }
  }

  // Crisp double-ink frame (uses palette ink on bright comic styles, classic ink black on dark styles)
  const outer = Math.round(Math.min(width, height) * 0.011);
  const pad = outer + 4;
  ctx.strokeStyle = isLightPalette ? hexToRgba(palette.frameColor, 0.92) : '#060709';
  ctx.lineWidth = outer * 2;
  ctx.strokeRect(0, 0, width, height);
  ctx.strokeStyle = isLightPalette ? hexToRgba(palette.bgColor, 0.9) : hexToRgba(palette.frameColor, 0.72);
  ctx.lineWidth = 2.5;
  ctx.strokeRect(outer, outer, width - outer * 2, height - outer * 2);

  // Optional Scene Badge
  if (project.showSceneBadge) {
    const badgeFont = Math.round(Math.min(width, height) * 0.032);
    ctx.font = `400 ${badgeFont}px "Anton", Impact, sans-serif`;
    const badgeText = `CẢNH ${String(sceneIndex + 1).padStart(2, '0')} · ${scene.title.toUpperCase()}`;
    const textW = ctx.measureText(badgeText).width;
    const bx = pad + 24;
    const by = pad + 24;
    const bw = textW + 44;
    const bh = badgeFont + 28;

    ctx.fillStyle = '#060708';
    ctx.fillRect(bx + 6, by + 6, bw, bh);
    ctx.fillStyle = sceneAccent;
    ctx.fillRect(bx, by, bw, bh);
    ctx.strokeStyle = palette.bgColor;
    ctx.lineWidth = 4;
    ctx.strokeRect(bx, by, bw, bh);

    ctx.fillStyle = palette.bgColor;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(badgeText, bx + 22, by + bh / 2 + 2);
  }

  // Optional 2D Waveform Bars
  if (project.showWaveform) {
    const bars = 24;
    const barAreaW = Math.min(width * 0.58, 520);
    const barGap = barAreaW / bars;
    const barW = Math.max(4, barGap * 0.54);
    const baseY = project.aspectRatio === '16:9' ? height * 0.7 : height * 0.67;
    const maxH = Math.min(width, height) * 0.068;
    const startX = (width - barAreaW) / 2;

    for (let i = 0; i < bars; i++) {
      const wave =
        Math.abs(Math.sin(timeSec * 5.2 + i * 0.55)) * 0.65 +
        Math.abs(Math.cos(timeSec * 2.8 - i * 0.3)) * 0.35;
      const h = 10 + wave * maxH;
      ctx.fillStyle = i % 3 === 0 ? sceneAccent : project.subtitleColor || palette.subtitleColor;
      drawRoundedRect(ctx, startX + i * barGap, baseY - h / 2, barW, h, barW / 2);
      ctx.fill();
    }
  }

  // Auto-chunked Subtitles (with full user typography & color customization)
  const subtitleSource = (scene.narration || scene.caption || '').trim();
  const rawActiveChunk = getActiveSubtitleChunk(subtitleSource, progress);
  const activeChunk = project.subtitleUppercase ? rawActiveChunk.toUpperCase() : rawActiveChunk;
  if (activeChunk) {
    const fontScale = Math.max(0.65, Math.min(1.6, project.subtitleFontScale || 1));
    const baseSize = project.aspectRatio === '16:9' ? height * 0.048 : width * 0.048;
    const subFontSize = Math.round(baseSize * fontScale);
    const fontMeta =
      SUBTITLE_FONT_OPTIONS.find((f) => f.id === project.subtitleFont) || SUBTITLE_FONT_OPTIONS[0];
    const fontWeight = fontMeta.id === 'anton' ? '400' : '700';

    const maxTextW = width * 0.84;
    ctx.font = `${fontWeight} ${subFontSize}px ${fontMeta.cssFamily}`;
    const lines = wrapText(ctx, activeChunk, maxTextW).slice(0, 3);
    const lineH = subFontSize * 1.35;
    const blockH = lines.length * lineH;

    const defaultPosPct = project.aspectRatio === '16:9' ? 84 : 82;
    const posPct = Math.max(12, Math.min(92, project.subtitlePositionY ?? defaultPosPct));
    const centerY = height * (posPct / 100);
    const topY = Math.max(pad + 16, Math.min(height - blockH - pad - 16, centerY - blockH / 2));

    const subColor = project.subtitleColor || palette.subtitleColor || '#f4f1ea';
    const strokeColor = project.subtitleStrokeColor || palette.subtitleStrokeColor || '#0b0c0e';
    const bgHex = project.subtitleBgColor || palette.subtitleBgColor || '#101114';
    const bgOpacity = Math.max(0.15, Math.min(1, project.subtitleBgOpacity ?? (project.subtitleStyle === 'comic' ? 0.92 : 0.78)));

    if (project.subtitleStyle === 'comic' || project.subtitleStyle === 'boxed') {
      const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width), 160);
      const boxPadX = Math.round(subFontSize * 0.7);
      const boxPadY = Math.round(subFontSize * 0.44);
      const bx = (width - maxLineW) / 2 - boxPadX;
      const by = topY - boxPadY;
      const bw = maxLineW + boxPadX * 2;
      const bh = blockH + boxPadY * 2;

      if (project.subtitleStyle === 'comic') {
        ctx.fillStyle = '#060708';
        ctx.fillRect(bx + 8, by + 8, bw, bh);
        ctx.fillStyle = hexToRgba(bgHex, bgOpacity);
        ctx.fillRect(bx, by, bw, bh);
        ctx.strokeStyle = highlightColor;
        ctx.lineWidth = 4;
        ctx.strokeRect(bx, by, bw, bh);
      } else {
        drawRoundedRect(ctx, bx, by, bw, bh, 20);
        ctx.fillStyle = hexToRgba(bgHex, bgOpacity);
        ctx.fill();
      }
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    lines.forEach((line, idx) => {
      const ly = topY + idx * lineH;
      if (project.subtitleStyle === 'highlight') {
        ctx.strokeStyle = strokeColor;
        ctx.lineWidth = Math.max(8, subFontSize * 0.22);
        ctx.lineJoin = 'round';
        ctx.strokeText(line, width / 2, ly);
        ctx.fillStyle = idx === 0 ? highlightColor : subColor;
        ctx.fillText(line, width / 2, ly);
      } else if (project.subtitleStyle === 'minimal') {
        ctx.strokeStyle = hexToRgba(strokeColor, 0.94);
        ctx.lineWidth = Math.max(7, subFontSize * 0.2);
        ctx.lineJoin = 'round';
        ctx.strokeText(line, width / 2, ly);
        ctx.fillStyle = subColor;
        ctx.fillText(line, width / 2, ly);
      } else {
        ctx.strokeStyle = hexToRgba(strokeColor, 0.75);
        ctx.lineWidth = Math.max(3, subFontSize * 0.08);
        ctx.lineJoin = 'round';
        ctx.strokeText(line, width / 2, ly);
        ctx.fillStyle = subColor;
        ctx.fillText(line, width / 2, ly);
      }
    });
  }

  // Scene Transition
  const trans = scene.transition || 'fade';
  if (trans !== 'cut') {
    const fadeDur = trans === 'flash' ? 0.22 : 0.28;
    let alpha = 0;
    if (localT < fadeDur && sceneIndex > 0) alpha = 1 - localT / fadeDur;
    else if (duration - localT < fadeDur && sceneIndex < totalScenes - 1) alpha = 1 - (duration - localT) / fadeDur;
    if (alpha > 0) {
      ctx.fillStyle =
        trans === 'flash'
          ? hexToRgba(palette.frameColor, Math.min(0.85, alpha))
          : hexToRgba(palette.bgColor, Math.min(1, alpha));
      ctx.fillRect(0, 0, width, height);
    }
  }
}

async function decodeSvgToImage(
  svgEl: SVGSVGElement,
  width: number,
  height: number,
  serializer: XMLSerializer
): Promise<HTMLImageElement> {
  const clone = svgEl.cloneNode(true) as SVGSVGElement;
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  const serialized = serializer.serializeToString(clone);
  const blob = new Blob([serialized], { type: 'image/svg+xml;charset=utf-8' });
  const blobUrl = URL.createObjectURL(blob);
  const img = new Image();
  img.src = blobUrl;
  try {
    if (typeof img.decode === 'function') {
      await img.decode();
    } else {
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Không rasterize được frame SVG.'));
      });
    }
    return img;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

const CanvasPreview = forwardRef<CanvasPreviewHandle, CanvasPreviewProps>(
  function CanvasPreview({ project, isPlaying, currentTime, playbackRate = 1, onTimeUpdate, onEnded }, ref) {
    const svgHostRef = useRef<HTMLDivElement | null>(null);
    const overlayCanvasRef = useRef<HTMLCanvasElement | null>(null);
    const imagesRef = useRef<Map<string, HTMLImageElement>>(new Map());
    const mountedSvgKeyRef = useRef<string>('');
    const voiceAudioRef = useRef<HTMLAudioElement | null>(null);
    const bgmAudioRef = useRef<HTMLAudioElement | null>(null);
    const sfxRef = useRef<SfxEngine | null>(null);
    const firedCuesRef = useRef<Set<string>>(new Set());
    const activeSceneIdRef = useRef<string | null>(null);
    const cancelExportRef = useRef(false);
    const playAnchorWallRef = useRef<number>(0);
    const playAnchorTimeRef = useRef<number>(0);
    const lastTimeEmitRef = useRef<number>(0);
    const onTimeUpdateRef = useRef(onTimeUpdate);
    const onEndedRef = useRef(onEnded);
    const playbackRateRef = useRef<number>(playbackRate);
    const [isExporting, setIsExporting] = useState(false);

    useEffect(() => {
      onTimeUpdateRef.current = onTimeUpdate;
    }, [onTimeUpdate]);
    useEffect(() => {
      onEndedRef.current = onEnded;
    }, [onEnded]);

    const dims = ASPECT_DIMENSIONS[project.aspectRatio];
    const activePalette = getVideoColorPalette(project.colorPaletteId);

    // Keep playback rate smoothly updated without restarting playback
    useEffect(() => {
      if (isPlaying) {
        const now = performance.now();
        const elapsed = ((now - playAnchorWallRef.current) / 1000) * playbackRateRef.current;
        playAnchorTimeRef.current = playAnchorTimeRef.current + elapsed;
        playAnchorWallRef.current = now;
      }
      playbackRateRef.current = playbackRate;
      if (voiceAudioRef.current) voiceAudioRef.current.playbackRate = playbackRate;
      if (bgmAudioRef.current) bgmAudioRef.current.playbackRate = playbackRate;
    }, [playbackRate, isPlaying]);

    useEffect(() => {
      sfxRef.current = new SfxEngine();
      return () => {
        sfxRef.current?.dispose();
        sfxRef.current = null;
      };
    }, []);

    const renderLiveAt = (timeSec: number) => {
      const canvas = overlayCanvasRef.current;
      const host = svgHostRef.current;
      if (!canvas || !host) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const timings = getSceneTiming(project.scenes);
      const { width, height } = dims;
      ctx.clearRect(0, 0, width, height);

      if (timings.length === 0) {
        host.innerHTML = '';
        mountedSvgKeyRef.current = '';
        ctx.fillStyle = '#0b0c0e';
        ctx.fillRect(0, 0, width, height);
        ctx.fillStyle = '#98a1b3';
        ctx.font = `700 ${Math.round(width * 0.04)}px "Be Vietnam Pro", sans-serif`;
        ctx.textAlign = 'center';
        ctx.fillText('Chưa có cảnh nào', width / 2, height / 2);
        return;
      }

      const activeEntry =
        timings.find((t) => timeSec >= t.start && timeSec < t.end) || timings[timings.length - 1];
      const sceneIndex = timings.indexOf(activeEntry);
      const { scene, duration } = activeEntry;
      const localT = Math.max(0, Math.min(duration, timeSec - activeEntry.start));
      const progress = duration > 0 ? localT / duration : 0;

      // Mount / animate live SVG DOM if scene has svgCode
      if (scene.svgCode && scene.svgCode.trim()) {
        const key = `${scene.id}:${scene.svgCode.length}:${fastHashSvg(scene.svgCode)}`;
        if (mountedSvgKeyRef.current !== key) {
          host.innerHTML = scene.svgCode;
          const svgEl = host.querySelector('svg');
          if (svgEl) {
            svgEl.setAttribute('width', '100%');
            svgEl.setAttribute('height', '100%');
            svgEl.setAttribute('preserveAspectRatio', 'xMidYMid slice');
            svgEl.style.display = 'block';
          }
          mountedSvgKeyRef.current = key;
        }
        const svgEl = host.querySelector('svg');
        if (svgEl) {
          ensureMangaDefsOnElement(svgEl);
          const { shakeX, shakeY } = evaluateRiggedSvg(svgEl, scene, localT, progress, {
            rigMotionMode: project.rigMotionMode || 'cutout',
            characterMotionModes: buildCharMotionModes(project),
          });
          host.style.transform =
            shakeX !== 0 || shakeY !== 0
              ? `translate(${shakeX.toFixed(1)}px, ${shakeY.toFixed(1)}px)`
              : '';
        }
      } else {
        if (mountedSvgKeyRef.current !== '') {
          host.innerHTML = '';
          host.style.transform = '';
          mountedSvgKeyRef.current = '';
        }
        const img = scene.imageUrl ? imagesRef.current.get(scene.imageUrl) : undefined;
        if (img && img.complete && img.naturalWidth > 0) {
          const imgRatio = img.naturalWidth / img.naturalHeight;
          const canvasRatio = width / height;
          const drawW = imgRatio > canvasRatio ? height * imgRatio : width;
          const drawH = imgRatio > canvasRatio ? height : width / imgRatio;
          const scale = scene.cameraMotion === 'zoom-out' ? 1.1 - progress * 0.1 : 1.0 + progress * 0.1;
          const sw = drawW * scale;
          const sh = drawH * scale;
          ctx.drawImage(img, (width - sw) / 2, (height - sh) / 2, sw, sh);
        } else {
          drawFallbackBackdrop(
            ctx,
            width,
            height,
            scene.accentColor || activePalette.sceneAccents[0] || '#ffd45a',
            progress,
            sceneIndex,
            activePalette.bgColor
          );
        }
      }

      drawOverlayHud(ctx, project, scene, sceneIndex, timings.length, localT, duration, timeSec, width, height);
      if (project.showPivots) {
        drawPivotOverlay(ctx, host.querySelector('svg'), width, height);
      }
    };

    // Preload uploaded images
    useEffect(() => {
      project.scenes.forEach((sc) => {
        if (sc.imageUrl && !imagesRef.current.has(sc.imageUrl)) {
          const img = new Image();
          img.crossOrigin = 'anonymous';
          img.src = sc.imageUrl;
          img.onload = () => renderLiveAt(currentTime);
          imagesRef.current.set(sc.imageUrl, img);
        }
      });
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [project.scenes]);

    useEffect(() => {
      if (isExporting) return;
      renderLiveAt(currentTime);
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [project, currentTime, isExporting]);

    useEffect(() => {
      if (!project.bgmUrl) {
        if (bgmAudioRef.current) {
          bgmAudioRef.current.pause();
          bgmAudioRef.current = null;
        }
        return;
      }
      const audio = new Audio(project.bgmUrl);
      audio.loop = true;
      audio.volume = Math.max(0, Math.min(1, project.bgmVolume));
      bgmAudioRef.current = audio;
      return () => audio.pause();
    }, [project.bgmUrl]);

    useEffect(() => {
      if (bgmAudioRef.current) bgmAudioRef.current.volume = Math.max(0, Math.min(1, project.bgmVolume));
      if (voiceAudioRef.current) voiceAudioRef.current.volume = Math.max(0, Math.min(1, project.voiceVolume));
    }, [project.bgmVolume, project.voiceVolume]);

    // Live playback loop (60 FPS rigged SVG + Canvas FX + Voice + WebAudio SFX)
    useEffect(() => {
      if (!isPlaying || isExporting) {
        voiceAudioRef.current?.pause();
        bgmAudioRef.current?.pause();
        sfxRef.current?.stopAmbience();
        return;
      }

      const timings = getSceneTiming(project.scenes);
      const totalDur = timings.length ? timings[timings.length - 1].end : 0;
      if (totalDur <= 0) return;

      playAnchorWallRef.current = performance.now();
      playAnchorTimeRef.current = currentTime >= totalDur ? 0 : currentTime;
      firedCuesRef.current.clear();
      let rafId = 0;

      if (bgmAudioRef.current) {
        bgmAudioRef.current.playbackRate = playbackRateRef.current;
        bgmAudioRef.current.currentTime =
          playAnchorTimeRef.current % Math.max(1, bgmAudioRef.current.duration || 100);
        bgmAudioRef.current.play().catch(() => {});
      }

      const tick = (now: number) => {
        const nextTime =
          playAnchorTimeRef.current + ((now - playAnchorWallRef.current) / 1000) * playbackRateRef.current;
        if (nextTime >= totalDur) {
          onTimeUpdateRef.current(totalDur);
          voiceAudioRef.current?.pause();
          bgmAudioRef.current?.pause();
          sfxRef.current?.stopAmbience();
          activeSceneIdRef.current = null;
          onEndedRef.current();
          return;
        }

        const entry = timings.find((t) => nextTime >= t.start && nextTime < t.end) || timings[timings.length - 1];
        const localT = Math.max(0, nextTime - entry.start);
        const progress = entry.duration > 0 ? Math.max(0, Math.min(1, localT / entry.duration)) : 0;

        if (entry.scene.id === activeSceneIdRef.current && localT >= entry.duration) {
          voiceAudioRef.current?.pause();
        }

        if (entry.scene.id !== activeSceneIdRef.current) {
          activeSceneIdRef.current = entry.scene.id;
          voiceAudioRef.current?.pause();
          if (entry.scene.audioUrl) {
            const voice = new Audio(entry.scene.audioUrl);
            voice.volume = Math.max(0, Math.min(1, project.voiceVolume));
            voice.playbackRate = playbackRateRef.current;
            voice.currentTime = localT;
            voice.play().catch(() => {});
            voiceAudioRef.current = voice;
          } else {
            voiceAudioRef.current = null;
          }

          if (project.sfxEnabled !== false) {
            const amb = entry.scene.ambience || (entry.scene.weatherEffect === 'rain' ? 'rain' : 'none');
            sfxRef.current?.startAmbience(amb, 0.22);
          }
        }

        // Fire one-shot SFX cues at exact normalized progress
        if (project.sfxEnabled !== false && Array.isArray(entry.scene.sfxCues)) {
          entry.scene.sfxCues.forEach((cue, idx) => {
            const cueKey = `${entry.scene.id}:${idx}`;
            if (progress >= cue.atT && !firedCuesRef.current.has(cueKey)) {
              firedCuesRef.current.add(cueKey);
              sfxRef.current?.playCue(cue.type, 0.55);
            }
          });
        }

        renderLiveAt(nextTime);
        if (now - lastTimeEmitRef.current >= 60) {
          lastTimeEmitRef.current = now;
          onTimeUpdateRef.current(nextTime);
        }
        rafId = requestAnimationFrame(tick);
      };

      rafId = requestAnimationFrame(tick);
      return () => {
        cancelAnimationFrame(rafId);
        voiceAudioRef.current?.pause();
        bgmAudioRef.current?.pause();
        sfxRef.current?.stopAmbience();
        activeSceneIdRef.current = null;
      };
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [isPlaying, isExporting, project.scenes, project.voiceVolume, project.sfxEnabled]);

    // WYSIWYG .webm Export + Live Seeking (works smoothly both paused & playing)
    useImperativeHandle(ref, () => ({
      seekTo: (timeSec: number) => {
        const timings = getSceneTiming(project.scenes);
        const totalDur = timings.length ? timings[timings.length - 1].end : 0;
        const clamped = Math.max(0, Math.min(totalDur, timeSec));

        playAnchorTimeRef.current = clamped;
        playAnchorWallRef.current = performance.now();
        firedCuesRef.current.clear();

        if (isPlaying && !isExporting && timings.length > 0) {
          const entry =
            timings.find((t) => clamped >= t.start && clamped < t.end) || timings[timings.length - 1];
          const localT = Math.max(0, clamped - entry.start);

          if (bgmAudioRef.current) {
            try {
              bgmAudioRef.current.currentTime = clamped % Math.max(1, bgmAudioRef.current.duration || 100);
            } catch {}
          }

          if (entry.scene.id === activeSceneIdRef.current && voiceAudioRef.current && entry.scene.audioUrl) {
            try {
              voiceAudioRef.current.currentTime = Math.min(
                localT,
                Number.isFinite(voiceAudioRef.current.duration) ? voiceAudioRef.current.duration : localT
              );
            } catch {}
          } else {
            // Force next tick (and immediate switch) to start the target scene's voice at exact localT
            activeSceneIdRef.current = entry.scene.id;
            voiceAudioRef.current?.pause();
            if (entry.scene.audioUrl) {
              const voice = new Audio(entry.scene.audioUrl);
              voice.volume = Math.max(0, Math.min(1, project.voiceVolume));
              voice.playbackRate = playbackRateRef.current;
              voice.currentTime = localT;
              voice.play().catch(() => {});
              voiceAudioRef.current = voice;
            } else {
              voiceAudioRef.current = null;
            }
            if (project.sfxEnabled !== false) {
              const amb = entry.scene.ambience || (entry.scene.weatherEffect === 'rain' ? 'rain' : 'none');
              sfxRef.current?.startAmbience(amb, 0.22);
            }
          }
        }

        renderLiveAt(clamped);
      },
      cancelExport: () => {
        cancelExportRef.current = true;
      },
      exportVideo: async (onProgress, format = 'mp4') => {
        if (typeof MediaRecorder === 'undefined') {
          throw new Error('Trình duyệt này không hỗ trợ MediaRecorder để xuất video.');
        }

        const timings = getSceneTiming(project.scenes);
        const totalDur = timings.length ? timings[timings.length - 1].end : 0;
        if (totalDur <= 0) throw new Error('Chưa có cảnh nào để xuất.');

        cancelExportRef.current = false;
        setIsExporting(true);
        onProgress?.(2, 'Đang chuẩn bị luồng ghi & âm thanh...');

        const { width, height } = dims;
        const exportCanvas = document.createElement('canvas');
        exportCanvas.width = width;
        exportCanvas.height = height;
        const ctx = exportCanvas.getContext('2d');
        if (!ctx) throw new Error('Không khởi tạo được Canvas xuất video.');

        // Pre-parse SVG DOM elements for export & inline external /api/upload-asset sprites so canvas never renders blank!
        const parser = new DOMParser();
        const parsedSvgs = new Map<string, SVGSVGElement>();
        for (const t of timings) {
          if (t.scene.svgCode && t.scene.svgCode.trim()) {
            const doc = parser.parseFromString(t.scene.svgCode, 'image/svg+xml');
            const svgEl = doc.querySelector('svg');
            if (svgEl) {
              ensureMangaDefsOnElement(svgEl);
              await inlineSvgExternalImages(svgEl);
              parsedSvgs.set(t.scene.id, svgEl);
            }
          }
        }

        // Pre-decode ALL audio buffers BEFORE starting MediaRecorder so audio & video start at exact t=0 with zero drift
        const audioCtx = new AudioContext();
        if (audioCtx.state === 'suspended') await audioCtx.resume().catch(() => {});
        const dest = audioCtx.createMediaStreamDestination();

        const decodeUrl = async (url: string): Promise<AudioBuffer | null> => {
          try {
            const resp = await fetch(url);
            const arr = await resp.arrayBuffer();
            return await audioCtx.decodeAudioData(arr);
          } catch {
            return null;
          }
        };

        onProgress?.(5, 'Đang giải mã âm thanh đồng bộ...');
        const decodedBgm =
          project.bgmUrl && project.bgmVolume > 0 ? await decodeUrl(project.bgmUrl) : null;
        const decodedVoices = new Map<string, AudioBuffer>();
        for (const t of timings) {
          if (t.scene.audioUrl && project.voiceVolume > 0) {
            const buf = await decodeUrl(t.scene.audioUrl);
            if (buf) decodedVoices.set(t.scene.id, buf);
          }
        }

        // Recompute export timings using actual decoded voice duration when longer, so no narration is ever clipped
        let exportCursor = 0;
        const exportTimings = timings.map((t, index) => {
          const buf = decodedVoices.get(t.scene.id);
          const dur = Math.max(t.duration, buf ? buf.duration : t.duration);
          const gap = index < timings.length - 1 ? SCENE_GAP_SEC : 0;
          const entry = { ...t, start: exportCursor, end: exportCursor + dur + gap, duration: dur };
          exportCursor += dur + gap;
          return entry;
        });
        const exportTotalDur = exportCursor;
        const tailPadSec = 0.45;

        const targetFps = 24;
        const frameIntervalMs = 1000 / targetFps;
        const videoStream = exportCanvas.captureStream(0);
        const videoTrack = videoStream.getVideoTracks()[0] as
          | (MediaStreamTrack & { requestFrame?: () => void })
          | undefined;
        const canRequestFrame = typeof videoTrack?.requestFrame === 'function';
        // Fallback to continuous capture if browser doesn't implement requestFrame()
        const finalVideoStream = canRequestFrame ? videoStream : exportCanvas.captureStream(targetFps);
        const finalVideoTrack = finalVideoStream.getVideoTracks()[0] as
          | (MediaStreamTrack & { requestFrame?: () => void })
          | undefined;

        const hasAudio = Boolean(decodedBgm) || decodedVoices.size > 0;
        const mixedStream = hasAudio
          ? new MediaStream([...finalVideoStream.getVideoTracks(), ...dest.stream.getAudioTracks()])
          : new MediaStream([...finalVideoStream.getVideoTracks()]);

        // Prefer VP8 first for smoother real-time encoding on laptops/mid-range CPUs
        const mimeCandidates = hasAudio
          ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
          : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];
        const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || '';
        const recorder = new MediaRecorder(
          mixedStream,
          mimeType ? { mimeType, videoBitsPerSecond: 3_500_000 } : { videoBitsPerSecond: 3_500_000 }
        );

        const chunks: BlobPart[] = [];
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };

        const stopPromise = new Promise<void>((resolve, reject) => {
          recorder.onerror = () => reject(new Error('Lỗi MediaRecorder khi xuất video.'));
          recorder.onstop = () => resolve();
        });

        // Start recorder FIRST, then schedule every audio track from one synchronized anchor timestamp
        recorder.start(500);
        const startLeadSec = 0.08;
        const audioAnchor = audioCtx.currentTime + startLeadSec;
        const tStart = performance.now() + startLeadSec * 1000;

        const scheduledSources: AudioBufferSourceNode[] = [];
        if (decodedBgm) {
          const src = audioCtx.createBufferSource();
          src.buffer = decodedBgm;
          src.loop = true;
          const gain = audioCtx.createGain();
          gain.gain.value = Math.max(0, Math.min(1, project.bgmVolume));
          src.connect(gain);
          gain.connect(dest);
          src.start(audioAnchor);
          src.stop(audioAnchor + exportTotalDur + tailPadSec);
          scheduledSources.push(src);
        }
        for (const t of exportTimings) {
          const buf = decodedVoices.get(t.scene.id);
          if (!buf) continue;
          const src = audioCtx.createBufferSource();
          src.buffer = buf;
          const gain = audioCtx.createGain();
          gain.gain.value = Math.max(0, Math.min(1, project.voiceVolume));
          src.connect(gain);
          gain.connect(dest);
          src.start(audioAnchor + t.start);
          scheduledSources.push(src);
        }

        const serializer = new XMLSerializer();
        let lastProgressAt = 0;
        let frameIndex = 0;

        while (!cancelExportRef.current) {
          const now = performance.now();
          const tSec = Math.max(0, (now - tStart) / 1000);
          const clamped = Math.min(tSec, exportTotalDur);
          const activeEntry =
            exportTimings.find((t) => clamped >= t.start && clamped < t.end) ||
            exportTimings[exportTimings.length - 1];
          const sceneIndex = exportTimings.indexOf(activeEntry);
          const { scene, duration } = activeEntry;
          const localT = Math.max(0, Math.min(duration, clamped - activeEntry.start));
          const progress = duration > 0 ? localT / duration : 0;

          ctx.clearRect(0, 0, width, height);
          ctx.fillStyle = activePalette.bgColor || '#0b0c0e';
          ctx.fillRect(0, 0, width, height);

          const svgEl = parsedSvgs.get(scene.id);
          if (svgEl) {
            const { shakeX, shakeY } = evaluateRiggedSvg(svgEl, scene, localT, progress, {
              rigMotionMode: project.rigMotionMode || 'cutout',
              characterMotionModes: buildCharMotionModes(project),
            });
            try {
              const svgImg = await decodeSvgToImage(svgEl, width, height, serializer);
              ctx.drawImage(svgImg, shakeX, shakeY, width, height);
            } catch {
              drawFallbackBackdrop(
                ctx,
                width,
                height,
                scene.accentColor || activePalette.sceneAccents[0] || '#ffd45a',
                progress,
                sceneIndex,
                activePalette.bgColor
              );
            }
          } else {
            const img = scene.imageUrl ? imagesRef.current.get(scene.imageUrl) : undefined;
            if (img && img.complete && img.naturalWidth > 0) {
              ctx.drawImage(img, 0, 0, width, height);
            } else {
              drawFallbackBackdrop(
                ctx,
                width,
                height,
                scene.accentColor || activePalette.sceneAccents[0] || '#ffd45a',
                progress,
                sceneIndex,
                activePalette.bgColor
              );
            }
          }

          drawOverlayHud(
            ctx,
            project,
            scene,
            sceneIndex,
            exportTimings.length,
            localT,
            duration,
            clamped,
            width,
            height
          );

          if (canRequestFrame && typeof finalVideoTrack?.requestFrame === 'function') {
            finalVideoTrack.requestFrame();
          }

          // Throttle React UI progress updates to ~4Hz so StudioApp never stalls the encoder
          const postRenderNow = performance.now();
          if (postRenderNow - lastProgressAt >= 250 || tSec >= exportTotalDur + tailPadSec) {
            lastProgressAt = postRenderNow;
            const pct = Math.min(99, Math.round((clamped / Math.max(0.1, exportTotalDur)) * 100));
            onProgress?.(pct, `Đang xuất video... ${clamped.toFixed(1)}s / ${exportTotalDur.toFixed(1)}s`);
          }

          if (tSec >= exportTotalDur + tailPadSec) break;

          // Pace smoothly to target FPS wall-clock instead of adding fixed sleep on top of render time
          frameIndex++;
          const nextFrameDue = tStart + frameIndex * frameIntervalMs;
          const waitMs = nextFrameDue - performance.now();
          if (waitMs > 4) {
            await new Promise((r) => setTimeout(r, waitMs));
          } else {
            await new Promise((r) => setTimeout(r, 0));
          }
        }

        if (recorder.state !== 'inactive') recorder.stop();
        await stopPromise;

        scheduledSources.forEach((s) => {
          try {
            s.stop();
          } catch {}
        });
        await audioCtx.close().catch(() => {});
        setIsExporting(false);

        if (cancelExportRef.current) {
          onProgress?.(0, 'Đã hủy xuất video.');
          return { formatUsed: format };
        }
        if (chunks.length === 0) {
          throw new Error('File xuất bị rỗng (0 byte). Hãy giữ tab mở trong khi xuất.');
        }

        const webmBlob = new Blob(chunks, { type: mimeType || 'video/webm' });
        const safeName =
          project.title.toLowerCase().replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'dorawave-video';

        const triggerDownload = (blob: Blob, ext: 'mp4' | 'webm') => {
          const url = URL.createObjectURL(blob);
          const a = document.createElement('a');
          a.href = url;
          a.download = `${safeName}.${ext}`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          URL.revokeObjectURL(url);
        };

        if (format === 'mp4') {
          onProgress?.(92, 'Đang đóng gói MP4 H.264 / AAC mượt bằng FFmpeg...');
          try {
            const resp = await fetch('/api/export-mp4', {
              method: 'POST',
              headers: {
                'Content-Type': 'video/webm',
                'x-video-name': encodeURIComponent(safeName),
              },
              body: webmBlob,
            });
            if (!resp.ok) {
              const errData = await resp.json().catch(() => ({}));
              throw new Error(errData.error || `HTTP ${resp.status}`);
            }
            const mp4Blob = await resp.blob();
            triggerDownload(mp4Blob, 'mp4');
            onProgress?.(
              100,
              `Hoàn tất! Đã tải ${safeName}.mp4 (${(mp4Blob.size / 1024 / 1024).toFixed(2)} MB)`
            );
            return { formatUsed: 'mp4' };
          } catch (err) {
            const reason = err instanceof Error ? err.message : 'FFmpeg không khả dụng';
            triggerDownload(webmBlob, 'webm');
            onProgress?.(
              100,
              `Chưa chuyển MP4 được (${reason}) — đã tải ${safeName}.webm (${(webmBlob.size / 1024 / 1024).toFixed(2)} MB)`
            );
            return { formatUsed: 'webm', fallbackNote: reason };
          }
        }

        triggerDownload(webmBlob, 'webm');
        onProgress?.(
          100,
          `Hoàn tất! Đã tải ${safeName}.webm (${(webmBlob.size / 1024 / 1024).toFixed(2)} MB)`
        );
        return { formatUsed: 'webm' };
      },
    }));

    return (
      <div className="flex flex-col items-center justify-center w-full h-full min-h-0">
        <div
          className="relative rounded-2xl p-1.5 bg-[#111216] border border-black/15 shadow-[0_22px_54px_rgba(15,23,42,0.22)] flex items-center justify-center max-h-[calc(100vh-19rem)] w-full"
          style={{
            aspectRatio: `${dims.width} / ${dims.height}`,
            maxWidth: project.aspectRatio === '9:16' ? '330px' : project.aspectRatio === '1:1' ? '430px' : '680px',
          }}
        >
          <div className="relative w-full h-full rounded-[10px] bg-[#09090b] overflow-hidden">
            {/* Live Pivot-Rigged SVG Stage (60 FPS DOM transforms) */}
            <div
              ref={svgHostRef}
              className="absolute inset-0 w-full h-full pointer-events-none"
              style={{ willChange: 'transform' }}
            />
            {/* Transparent Canvas FX + Subtitles Layer */}
            <canvas
              ref={overlayCanvasRef}
              width={dims.width}
              height={dims.height}
              className="absolute inset-0 w-full h-full block pointer-events-none"
            />
          </div>
        </div>
        <p className="mt-2.5 text-[11px] text-[#6b7280] font-mono tabular-nums tracking-tight">
          {dims.width}×{dims.height} · {project.aspectRatio} · 30fps · Rigged SVG + WebAudio
        </p>
      </div>
    );
  }
);

export default CanvasPreview;

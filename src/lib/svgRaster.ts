import { ensureMangaSharedDefs } from '@/lib/mangaTextures';
import type { AspectRatio, SceneSvgQaResult } from '@/types/project';

/**
 * Renders an SVG markup string to a compact PNG base64 string (WITHOUT data: prefix)
 * using the browser's native Canvas API. Returns '' on SSR or parse/draw failure.
 */
export async function renderSvgToPngBase64(svgCode: string, maxDim = 512): Promise<string> {
  if (typeof window === 'undefined' || typeof document === 'undefined') return '';
  const trimmed = (svgCode || '').trim();
  if (!trimmed || !trimmed.includes('<svg')) return '';

  try {
    const fullSvg = ensureMangaSharedDefs(trimmed);
    const vbMatch = fullSvg.match(/viewBox\s*=\s*["']\s*[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
    const rawW = vbMatch ? Number.parseFloat(vbMatch[1]) : 1080;
    const rawH = vbMatch ? Number.parseFloat(vbMatch[2]) : 1920;
    const safeW = Number.isFinite(rawW) && rawW > 0 ? rawW : 1080;
    const safeH = Number.isFinite(rawH) && rawH > 0 ? rawH : 1920;
    const scale = Math.min(1, maxDim / Math.max(safeW, safeH));
    const outW = Math.max(64, Math.round(safeW * scale));
    const outH = Math.max(64, Math.round(safeH * scale));

    const blob = new Blob([fullSvg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);

    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Không thể render SVG sang ảnh để chấm QA.'));
        el.src = url;
      });

      const canvas = document.createElement('canvas');
      canvas.width = outW;
      canvas.height = outH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      ctx.drawImage(img, 0, 0, outW, outH);
      const dataUrl = canvas.toDataURL('image/png');
      const comma = dataUrl.indexOf(',');
      return comma !== -1 ? dataUrl.slice(comma + 1) : '';
    } finally {
      URL.revokeObjectURL(url);
    }
  } catch {
    return '';
  }
}

/**
 * Strips duplicate dw-* defs and keeps a clean compact reference SVG string
 * for prompt injection without destroying XML structure.
 */
export function normalizeReferenceSvgForPrompt(svgCode: string, maxChars = 20000): string {
  const trimmed = (svgCode || '').trim();
  if (!trimmed || !trimmed.includes('<svg')) return '';
  const withoutComments = trimmed.replace(/<!--[\s\S]*?-->/g, '');
  // Remove redundant whitespace between tags while keeping attribute spacing intact
  const compact = withoutComments.replace(/>\s+</g, '><').replace(/\s{2,}/g, ' ').trim();
  if (compact.length <= maxChars) return compact;
  return `${compact.slice(0, maxChars)}\n<!-- ...reference truncated to stay within prompt budget... -->`;
}

export interface ReferenceSvgAnalysis {
  valid: boolean;
  charCount: number;
  compactCharCount: number;
  truncatedAtDefault: boolean;
  viewBox?: string;
  suggestedRatio?: AspectRatio;
  ratioMismatch: boolean;
  hasFilter: boolean;
  hasLayerIds: boolean;
  dominantTone: 'dark' | 'light' | 'unknown';
  styleConflict: boolean;
}

function hexLuminance(hex: string): number | null {
  const clean = hex.replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (full.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(full)) return null;
  const r = parseInt(full.slice(0, 2), 16);
  const g = parseInt(full.slice(2, 4), 16);
  const b = parseInt(full.slice(4, 6), 16);
  return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
}

export function analyzeReferenceSvg(
  svgCode: string | undefined,
  projectAspectRatio: AspectRatio,
  artStyleIsDark: boolean,
  artStyleId?: string
): ReferenceSvgAnalysis {
  const trimmed = (svgCode || '').trim();
  if (!trimmed || !trimmed.includes('<svg')) {
    return {
      valid: false,
      charCount: trimmed.length,
      compactCharCount: 0,
      truncatedAtDefault: false,
      ratioMismatch: false,
      hasFilter: false,
      hasLayerIds: false,
      dominantTone: 'unknown',
      styleConflict: false,
    };
  }
  const compact = trimmed
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/>\s+</g, '><')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const vbMatch = trimmed.match(/viewBox\s*=\s*["']\s*[\d.\-]+\s+[\d.\-]+\s+([\d.]+)\s+([\d.]+)\s*["']/i);
  const w = vbMatch ? Number.parseFloat(vbMatch[1]) : 0;
  const h = vbMatch ? Number.parseFloat(vbMatch[2]) : 0;
  let suggestedRatio: AspectRatio | undefined;
  if (w > 0 && h > 0) {
    const r = w / h;
    suggestedRatio = r >= 1.25 ? '16:9' : r <= 0.8 ? '9:16' : '1:1';
  }
  // Estimate background tone from first gradient stops / background rect colors
  const bgSlice = trimmed.slice(0, 1400);
  const stopColors = Array.from(bgSlice.matchAll(/(?:stop-color|fill)\s*=\s*["'](#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}))["']/gi)).map(
    (m) => m[1]
  );
  const lums = stopColors
    .slice(0, 4)
    .map(hexLuminance)
    .filter((v): v is number => v !== null);
  let dominantTone: 'dark' | 'light' | 'unknown' = 'unknown';
  if (lums.length > 0) {
    const avg = lums.reduce((a, b) => a + b, 0) / lums.length;
    dominantTone = avg < 0.38 ? 'dark' : avg > 0.62 ? 'light' : 'unknown';
  }
  const styleConflict =
    artStyleId !== 'custom' &&
    ((dominantTone === 'dark' && !artStyleIsDark) || (dominantTone === 'light' && artStyleIsDark));

  return {
    valid: true,
    charCount: trimmed.length,
    compactCharCount: compact.length,
    truncatedAtDefault: compact.length > 20000,
    viewBox: vbMatch ? `${w}×${h}` : undefined,
    suggestedRatio,
    ratioMismatch: Boolean(suggestedRatio && suggestedRatio !== projectAspectRatio),
    hasFilter: /<filter\b|feGaussianBlur/i.test(trimmed),
    hasLayerIds: /\bid\s*=\s*["'](?:bg|mid|subject)["']/i.test(trimmed),
    dominantTone,
    styleConflict,
  };
}

export interface EvaluateSvgQaParams {
  candidateSvg: string;
  referencePngBase64?: string;
  referenceSvg?: string;
  artStyleId?: string;
  colorPaletteId?: string;
  styleBible?: string;
  title?: string;
  narration?: string;
  visualPrompt?: string;
  threshold?: number;
  abortSignal?: AbortSignal;
}

export interface EvaluateSvgQaResponse extends SceneSvgQaResult {
  feedbackForRetry: string;
}

/**
 * Renders the candidate SVG to PNG and evaluates it against artStyle / palette / reference SVG
 * via /api/svg-qa (Gemini Decisions API, 0 output tokens).
 */
export async function evaluateSvgWithGeminiDecision(
  params: EvaluateSvgQaParams
): Promise<EvaluateSvgQaResponse> {
  const candidatePngBase64 = await renderSvgToPngBase64(params.candidateSvg, 512);
  if (!candidatePngBase64) {
    throw new Error('Không render được SVG sang PNG để chấm điểm QA.');
  }
  const refPng =
    params.referencePngBase64 !== undefined
      ? params.referencePngBase64
      : params.referenceSvg
      ? await renderSvgToPngBase64(params.referenceSvg, 512)
      : '';

  const res = await fetch('/api/svg-qa', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal: params.abortSignal,
    body: JSON.stringify({
      candidatePngBase64,
      referencePngBase64: refPng || undefined,
      artStyleId: params.artStyleId || 'ink-noir',
      colorPaletteId: params.colorPaletteId,
      styleBible: params.styleBible || '',
      title: params.title || '',
      narration: params.narration || '',
      visualPrompt: params.visualPrompt || '',
      threshold: params.threshold ?? 0.7,
    }),
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data.error || 'Lỗi gọi Gemini Decisions QA.');
  }
  return {
    passed: Boolean(data.passed),
    score: typeof data.score === 'number' ? data.score : 0,
    threshold: typeof data.threshold === 'number' ? data.threshold : params.threshold ?? 0.7,
    checks: data.checks && typeof data.checks === 'object' ? data.checks : {},
    reasons: Array.isArray(data.reasons) ? data.reasons : [],
    feedbackForRetry: typeof data.feedbackForRetry === 'string' ? data.feedbackForRetry : '',
    modelUsed: data.modelUsed,
    referenceUsed: Boolean(data.referenceUsed),
    checkedAt: typeof data.checkedAt === 'string' ? data.checkedAt : new Date().toISOString(),
  };
}

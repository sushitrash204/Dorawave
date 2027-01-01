import { NextRequest, NextResponse } from 'next/server';
import { callUnifiedLlm } from '@/lib/llmProvider';
import { scopeSvgDefsIds, stripDuplicateDwDefs } from '@/lib/mangaTextures';
import { resolveLlmProvider } from '@/lib/resolveProvider';
import { normalizeReferenceSvgForPrompt } from '@/lib/svgRaster';
import { slugifyEntityId } from '@/lib/svgContinuity';
import { getArtStylePreset, getVideoColorPalette } from '@/types/project';

function extractSvg(raw: string): string {
  const cleaned = raw
    .replace(/```(?:svg|xml|html)?/gi, '')
    .replace(/```/g, '')
    .trim();
  const start = cleaned.indexOf('<svg');
  const end = cleaned.lastIndexOf('</svg>');
  if (start === -1 || end === -1 || end <= start) return '';
  return cleaned.slice(start, end + 6);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { protocol, baseUrl, apiKey, bearerToken, googleProjectId, authMode, isLocal } =
      await resolveLlmProvider(req, body);

    if (!apiKey && !bearerToken && !isLocal) {
      return NextResponse.json(
        {
          error: `Chưa cấu hình API Key cho provider (${protocol}). Vào tab Cài đặt AI để nhập key hoặc đăng nhập OAuth.`,
        },
        { status: 400 }
      );
    }

    const kind: 'location' | 'prop' = body.kind === 'prop' ? 'prop' : 'location';
    const model =
      String(body.model ?? 'gemini-3.5-flash-lite').replace(/^models\//, '').trim() ||
      'gemini-3.5-flash-lite';
    const rawId = String(body.entityId ?? body.label ?? kind).trim();
    const entityId = slugifyEntityId(rawId) || kind;
    const label = String(body.label ?? entityId).trim();
    const visualDesc = String(body.visualDesc ?? '').trim() || label;
    const artStyle = getArtStylePreset(
      typeof body.artStyleId === 'string' ? body.artStyleId : undefined
    );
    const palette = getVideoColorPalette(
      typeof body.colorPaletteId === 'string' ? body.colorPaletteId : artStyle.defaultPaletteId
    );
    const styleBible = String(body.styleBible ?? '').trim();
    const isLineless =
      artStyle.id === 'lineless-flat' ||
      /(lineless|không viền đen|flat vector storytelling|flat-vector)/i.test(styleBible);
    const artStyleLine = isLineless
      ? `- Style: Lineless Flat Vector (NO outlines around furniture/props; follow Style Bible strictly).`
      : `- Style: ${artStyle.name} (${artStyle.mood}) — ${artStyle.svgArtDirection}\n- Palette: ${palette.name} (bg ${palette.bgColor}, line/rim ${palette.frameColor})`;
    const rawRefSvg = typeof body.referenceSvg === 'string' ? body.referenceSvg.trim() : '';
    const refSvg = rawRefSvg
      ? normalizeReferenceSvgForPrompt(
          stripDuplicateDwDefs(rawRefSvg),
          protocol === 'opencode-cli' ? 4000 : 12000
        )
      : '';

    const aspectRatio =
      body.aspectRatio === '16:9' ? '16:9' : body.aspectRatio === '1:1' ? '1:1' : '9:16';
    const viewBox =
      kind === 'prop'
        ? '0 0 400 400'
        : aspectRatio === '16:9'
        ? '0 0 1920 1080'
        : aspectRatio === '1:1'
        ? '0 0 1080 1080'
        : '0 0 1080 1920';

    const prompt =
      kind === 'location'
        ? `You are a master 2D Environment Concept Artist & SVG Background Designer for motion comics.
Design ONE clean, reusable EMPTY BACKGROUND PLATE SVG (NO characters/people inside!) so multiple scenes can reuse the exact same room/setting seamlessly.

OUTPUT FORMAT (STRICT — output ONLY a single valid <svg>...</svg> block, NO markdown fences, NO prose):
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">
  <defs>...clean linear/radial gradients for walls, floor, windows, lighting...</defs>
  <g id="bg">...sky, distant walls, ceiling, windows, horizon, exterior view...</g>
  <g id="mid">...doors, furniture, bed, desk, wardrobe, lamps, architectural anchors...</g>
</svg>

LOCATION MODEL SHEET:
- Name: ${label}
- ID: ${entityId}
- Architectural anchors & atmosphere: ${visualDesc}

ART STYLE & PALETTE:
${artStyleLine}
${styleBible ? `- Style Bible:\n${styleBible}\n` : ''}${
            refSvg
              ? `\nSTYLE REFERENCE SVG (match stroke style, shading, color glow & visual polish ONLY — do NOT copy unrelated objects/text):\n${refSvg}\n`
              : ''
          }
STRICT RULES:
1. NO characters, NO people, NO silhouettes of humans anywhere in the SVG.
2. Put distant architecture/sky/walls/windows inside <g id="bg">, and foreground-facing furniture/doors/major props inside <g id="mid">.
3. Clear 3D perspective & depth with 3–6 memorable architectural anchors.
4. ${artStyle.svgBottomZoneHint}
5. NO <filter>, NO feGaussianBlur, NO <style> tags (use inline fill/stroke attributes only), NO <text>, NO dw-* redeclarations.`
        : `You are a master 2D Prop Designer & SVG Asset Artist for motion comics.
Design ONE clean, reusable PROP SVG on a transparent background (NO background rectangle, NO room scenery, NO characters, NO text/watermarks).

OUTPUT FORMAT (STRICT — output ONLY a single valid <svg>...</svg> block, NO markdown fences, NO prose):
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">
  <defs>...optional clean gradients/highlights...</defs>
  <g id="prop-${entityId}" data-pivot="200,200">
    ...crisp, recognizable, well-shaded illustration of the prop centered at (200,200)...
  </g>
</svg>

PROP MODEL SHEET:
- Name: ${label}
- ID: prop-${entityId}
- Description: ${visualDesc}

ART STYLE & PALETTE:
${artStyleLine}
${styleBible ? `- Style Bible:\n${styleBible}\n` : ''}${
            refSvg
              ? `\nSTYLE REFERENCE SVG (match stroke style, shading, color glow & polish ONLY):\n${refSvg}\n`
              : ''
          }
STRICT RULES:
1. Center the prop cleanly inside 400×400 (occupying ~55–75% of the frame).
2. Wrap everything inside <g id="prop-${entityId}" data-pivot="200,200">.
3. NO background <rect>, NO <filter>, NO feGaussianBlur, NO <text> (tiny screen glow lines or minimal diegetic icon is fine), NO dw-* redeclarations.`;

    const result = await callUnifiedLlm({
      protocol,
      baseUrl,
      apiKey,
      bearerToken,
      googleProjectId,
      streamResponses: authMode === 'chatgpt-oauth',
      model,
      fallbackModels: ['gemini-3.5-flash-lite', 'gemini-2.5-flash'],
      prompt,
      temperature: 0.65,
      maxOutputTokens: 32768,
      thinkingLevel: 'HIGH',
      thinkingBudget: 24576,
      timeoutMs: protocol === 'opencode-cli' ? 120_000 : 180_000,
      abortSignal: req.signal,
    });

    const rawSvg = extractSvg(result.text);
    if (!rawSvg) {
      return NextResponse.json(
        {
          error: `Model ${result.modelUsed} không trả về thẻ <svg> hoàn chỉnh cho ${
            kind === 'location' ? 'bối cảnh' : 'đạo cụ'
          }.`,
        },
        { status: 502 }
      );
    }

    const svg = scopeSvgDefsIds(stripDuplicateDwDefs(rawSvg), `${kind}-${entityId}`)
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/>\s+</g, '><')
      .replace(/\s{2,}/g, ' ')
      .trim();

    const rigIds = Array.from(svg.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi))
      .map((m) => m[1])
      .filter((id) => !id.startsWith('dw-'))
      .slice(0, 40);
    const pivots: Record<string, string> = {};
    for (const m of svg.matchAll(/\bid\s*=\s*["']([^"']+)["'][^>]*\bdata-pivot\s*=\s*["']([^"']+)["']/gi)) {
      pivots[m[1]] = m[2];
    }

    return NextResponse.json({
      svg,
      rigIds,
      pivots,
      viewBox,
      kind,
      entityId,
      modelUsed: result.modelUsed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi tạo mẫu SVG.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

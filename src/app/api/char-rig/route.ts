import { NextRequest, NextResponse } from 'next/server';
import { callUnifiedLlm } from '@/lib/llmProvider';
import { stripDuplicateDwDefs } from '@/lib/mangaTextures';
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

    const model =
      String(body.model ?? 'gemini-3.5-flash-lite').replace(/^models\//, '').trim() ||
      'gemini-3.5-flash-lite';
    const rawId = String(body.entityId ?? body.label ?? 'character').trim();
    const entityId = slugifyEntityId(rawId) || 'character';
    const label = String(body.label ?? entityId).trim();
    const visualDesc = String(body.visualDesc ?? '').trim() || label;
    const artStyle = getArtStylePreset(
      typeof body.artStyleId === 'string' ? body.artStyleId : undefined
    );
    const palette = getVideoColorPalette(
      typeof body.colorPaletteId === 'string' ? body.colorPaletteId : artStyle.defaultPaletteId
    );
    const styleBible = String(body.styleBible ?? '').trim();
    const rawRefSvg = typeof body.referenceSvg === 'string' ? body.referenceSvg.trim() : '';
    const refSvgMaxChars = protocol === 'opencode-cli' ? 4000 : 12000;
    const refSvg = rawRefSvg
      ? normalizeReferenceSvgForPrompt(stripDuplicateDwDefs(rawRefSvg), refSvgMaxChars)
      : '';
    const baseRigSvg =
      typeof body.baseRigSvg === 'string' && body.baseRigSvg.trim()
        ? normalizeReferenceSvgForPrompt(stripDuplicateDwDefs(body.baseRigSvg), 12000)
        : '';
    const rawView = String(body.view ?? 'front').trim().toLowerCase();
    const view: 'front' | 'side' | 'back' =
      rawView === 'side' ? 'side' : rawView === 'back' ? 'back' : 'front';

    const viewPoseInstruction =
      view === 'side'
        ? 'Clean RIGHT-FACING SIDE PROFILE standing pose (chest, nose, gaze, and toes clearly pointing RIGHT toward x=600). Place the far arm/leg slightly darker behind the torso and the near arm/leg cleanly in front with overlapping joint caps.'
        : view === 'back'
        ? 'Clean REAR VIEW (seen from behind) standing pose: back of head, full back hairstyle, ears, shoulders, back of shirt/jacket, heels of shoes facing away from the viewer. Do NOT draw eyes, nose, or mouth!'
        : 'Clean upright 3/4-front neutral standing pose, feet grounded near y=840, head top near y=95, horizontally centered at x=300, well-proportioned (natural head:body ratio matching the art style).';

    const prefix = `char-${entityId}`;
    const viewBox = '0 0 600 900';

    const prompt = `You are a master 2D Character Rigging Artist & SVG Model-Sheet Designer for motion comics.
Design ONE clean, reusable, articulated full-body CHARACTER RIG SVG on a transparent background (NO background rectangle, NO scenery, NO floor shadow box, NO text/labels).

OUTPUT FORMAT (STRICT — output ONLY a single valid <svg>...</svg> block, NO markdown fences, NO prose):
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">
  <defs>...optional clean gradients for hair/skin/clothes/rim highlights...</defs>
  <g id="${prefix}-root" data-pivot="300,840">
    <g id="${prefix}-leg-l" data-pivot="268,505">...</g>
    <g id="${prefix}-leg-r" data-pivot="332,505">...</g>
    <g id="${prefix}-torso" data-pivot="300,505">
      ...torso/shirt/jacket/belt...
      <g id="${prefix}-arm-l" data-pivot="228,332">
        ...upper arm sleeve/shape...
        <g id="${prefix}-forearm-l" data-pivot="206,440">...forearm & hand...</g>
      </g>
      <g id="${prefix}-arm-r" data-pivot="372,332">
        ...upper arm sleeve/shape...
        <g id="${prefix}-forearm-r" data-pivot="394,440">...forearm & hand...</g>
      </g>
      <g id="${prefix}-head" data-pivot="300,268">
        ...neck, head, ears, hair silhouette, expression/face matching the style...
      </g>
    </g>
  </g>
</svg>

CHARACTER MODEL SHEET:
- Name: ${label}
- Rig ID prefix: ${prefix}-*
- Fixed appearance: ${visualDesc}

ART STYLE & LIGHTING:
- Target Style: ${artStyle.name} (${artStyle.mood}) — ${artStyle.svgArtDirection}
- Palette reference: ${palette.name} (bg mood ${palette.bgColor}, line/rim ${palette.frameColor})
- Face rule: Always obey Style Bible first (if silhouette / "no eyes, nose, mouth", keep crisp rim-lit silhouette). ${artStyle.svgFaceHint}
${styleBible ? `- Style Bible:\n${styleBible}\n` : ''}${
      refSvg
        ? `\nSTYLE REFERENCE SVG (match line weight, shading, color glow & cartoon/illustration polish ONLY — do NOT copy background or unrelated objects):\n${refSvg}\n`
        : ''
    }${
      baseRigSvg
        ? `\nBASE RIG TO DERIVE FROM (keep the EXACT same body proportions, hair silhouette, and clothing construction, renamed to "${prefix}-*", adjusting only the differences stated in Fixed appearance — e.g. eerie smile, colder lighting, or subtle outfit tweak):\n${baseRigSvg}\n`
        : ''
    }
STRICT RIGGING & ANATOMY RULES:
1. Pose (${view.toUpperCase()} VIEW): ${viewPoseInstruction} Always keep feet grounded near y=840, head top near y=95, centered near x=300 so front/side/back match height EXACTLY!
2. FULL COMPLETE LIMBS (NO MISSING HANDS/CALVES/FEET): include shoulders, upper arms, forearms, hands, thighs, calves, and shoes/feet cleanly.
3. CLOSED FILLED LIMB SHAPES ONLY: draw every arm, forearm, hand, leg, calf, and shoe as a filled closed <path>/<rect>/<ellipse> with clean outer stroke. NEVER draw a thick stroke line with a centerline stroke inside it!
4. ANTI-GAP JOINT CAPS: overlap rounded shoulders, elbows, hips, knees, and neck generously inside their parent sockets so rotating any limb ±35° never opens gaps or tears.
5. Keep <g id="${prefix}-root"> directly inside <svg> after <defs>.
6. NO <filter>, NO feGaussianBlur, NO background <rect>, NO <text>, NO watermarks, NO dw-* redeclarations.`;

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
      maxOutputTokens: 8192,
      timeoutMs: protocol === 'opencode-cli' ? 120_000 : 75_000,
      abortSignal: req.signal,
    });

    const rawSvg = extractSvg(result.text);
    if (!rawSvg) {
      return NextResponse.json(
        { error: `Model ${result.modelUsed} không trả về thẻ <svg> hoàn chỉnh cho rig nhân vật.` },
        { status: 502 }
      );
    }

    const svg = stripDuplicateDwDefs(rawSvg)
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
      view,
      viewBox,
      entityId,
      modelUsed: result.modelUsed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi tạo rig nhân vật.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

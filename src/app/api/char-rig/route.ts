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

const FEMALE_LABEL_RE =
  /(?:^|[\s\-_,(])(?:nữ|cô\s+gái|phụ\s+nữ|chị|bà|mẹ|em\s+gái|woman|female|girl|lady|mother|sister)(?=$|[\s\-_,).])/i;
const MALE_LABEL_RE =
  /(?:^|[\s\-_,(])(?:nam|đàn\s+ông|anh|ông|bố|cha|trai|chàng|gã|trưởng\s+phòng|sếp|sep|bảo\s+vệ\s+nam|man|male|boy|guy|father|brother)(?=$|[\s\-_,).])/i;
const FEMALE_DESC_RE =
  /(?:phụ\s+nữ|cô\s+gái|nữ\s+giới|đồng\s+nghiệp\s+nữ|chân\s+váy|váy\s+xòe|váy\s+liền|áo\s+blouse|đầm\b|woman|female|girl|blouse|skirt|dress|ponytail)/i;
const MALE_DESC_RE =
  /(?:nam\s+giới|đàn\s+ông|thanh\s+niên|anh\s+chàng|chàng\s+trai|ông\s+lão|cà\s+vạt|quần\s+tây\s+nam|\bman\b|\bmale\b|\bboy\b|\b1boy\b|\bguy\b|businessman|bearded|mustache)/i;

function classifyGender(label: string, visualDesc: string): 'female' | 'male' {
  const cleanLabel = (label || '').trim();
  if (FEMALE_LABEL_RE.test(cleanLabel)) return 'female';
  if (MALE_LABEL_RE.test(cleanLabel)) return 'male';

  const stripped = (visualDesc || '')
    .replace(/(?:giống|cạnh|với|nhìn|bên|cùng)\s+(?:anh|chị|cô|ông|bà|người|nam)[^.,;]*/gi, ' ')
    .slice(0, 320);
  const fHit = FEMALE_DESC_RE.test(stripped);
  const mHit = MALE_DESC_RE.test(stripped);
  if (fHit && !mHit) return 'female';
  if (mHit && !fHit) return 'male';
  if (fHit && mHit) return stripped.search(FEMALE_DESC_RE) <= stripped.search(MALE_DESC_RE) ? 'female' : 'male';
  return 'male';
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

    const gender = classifyGender(label, visualDesc);
    const isFemale = gender === 'female';
    const isSilhouette = /(silhouette|bóng đen sắc nét|không vẽ chi tiết mắt mũi|no eyes,?\s*nose,?\s*mouth)/i.test(
      styleBible
    );
    const isLineless =
      !isSilhouette &&
      (artStyle.id === 'lineless-flat' ||
        /(lineless|không viền đen|flat vector storytelling|flat-vector)/i.test(styleBible));
    const prefix = `char-${entityId}`;
    const viewBox = '0 0 600 900';

    const viewPoseInstruction =
      view === 'side'
        ? 'Clean RIGHT-FACING SIDE PROFILE standing pose (chest, nose, gaze, and toes clearly pointing RIGHT toward x=600). Place the far arm/leg slightly darker behind the torso and the near arm/leg cleanly in front with overlapping joint caps.'
        : view === 'back'
        ? 'Clean REAR VIEW (seen from behind) standing pose: back of head, full back hairstyle, ears, shoulders, back of shirt/jacket, heels of shoes facing away from the viewer. Do NOT draw eyes, nose, or mouth!'
        : 'Clean upright neutral front standing pose, feet grounded near y=840, head top near y=125, horizontally centered at x=300, natural proportions.';

    const faceNoteFemale =
      view === 'back' || isSilhouette
        ? ''
        : ' Facial expression matching the description and story mood (subtle lashes/blush ONLY if fitting a warm, everyday, or cheerful style — for horror/noir/eerie stories keep muted/tense features).';
    const faceNoteMale =
      view === 'back' || isSilhouette
        ? ''
        : ' Symmetrical eyes, brows, subtle nose, and expression matching the description and story mood well below the bangs.';

    const genderRules =
      view === 'back'
        ? isFemale
          ? `- FEMALE REAR VIEW (seen from behind — ZERO face features!):
  1. Draw the back of the head 100% covered by full hair from crown y=125 down to shoulders (y=330..410), tapering smoothly — ZERO eyes, ZERO eyebrows, ZERO nose, ZERO mouth!
  2. Rounded soft shoulders, clean back of blouse/shirt, A-line skirt/trousers, heels of shoes.`
          : `- MALE REAR VIEW (seen from behind — ZERO face features!):
  1. Draw the back of the head 100% covered by short neat hair from crown y=125 down to nape y=260, with two small ears peeking slightly on the sides — ZERO eyes, ZERO eyebrows, ZERO nose, ZERO mouth!
  2. Natural upright shoulders (x=222..378), clean back of shirt/jacket/hoodie (NO tie, NO buttons on back!), trousers, heels of shoes.`
        : view === 'side'
        ? isFemale
          ? `- FEMALE SIDE PROFILE (facing RIGHT toward x=600 — smooth natural anime/editorial profile, NO bald side skull!):
  1. Profile head (cx=300, cy=208, width ~76px x=262..338, height ~100px y=158..258) facing RIGHT: gentle forehead curving to a small soft nose tip at x=344..348 (cy=212), soft lips at x=336, smooth rounded chin curving back to neck (x=286..314, y=250..312). Draw 1 clean eye near x=322, cy=202 (with tiny upper lash) and 1 brow at y=188..191.
  2. FULL CONTINUOUS SIDE HAIR (CRITICAL — zero bald temple!): cover the ENTIRE top, crown, upper forehead, AND back of the head from y=128 down across the temple (x=250..336) and behind the ear straight down to shoulders (y=355..405), plus a soft side-lock curving down past her cheek (x=295..318, y=165..265) so her face is framed cleanly!
  3. Natural side-view torso (x=266..334, softly rounded shoulder/bust), near arm hanging naturally at her side (x=286..316, y=312..510), overlapping legs/skirt in profile, shoes pointing cleanly RIGHT (x=282..358).`
          : `- MALE SIDE PROFILE (facing RIGHT toward x=600 — smooth natural editorial profile, NO bald side skull or beak nose!):
  1. Profile head (cx=300, cy=208, width ~76px x=262..338, height ~100px y=158..258) facing RIGHT: clean forehead curving down to a small natural nose tip at x=344..350 (cy=212), calm mouth at x=336, smooth jawline curving into the neck (x=286..316, y=250..312). Draw 1 clean eye near x=322, cy=202, 1 brow at y=188..191, and 1 small ear at x=284, cy=210.
  2. FULL CONTINUOUS SIDE HAIR (CRITICAL — zero bald forehead/temple gap!): draw ONE solid hair cap covering the ENTIRE top, crown, back of the skull, and nape down to y=245 on the left (x=254..338, y=126..200), sweeping cleanly forward over the forehead to stop just ABOVE the brow (y=182) and curving neatly behind the ear down the neck!
  3. Natural side-view torso (x=264..336, upright chest & back), near arm hanging cleanly at his side (x=284..316, y=312..510), near leg overlapping slightly darker far leg, shoes pointing cleanly RIGHT (x=282..362).`
        : isFemale
        ? `- FEMALE HAIR & SILHOUETTE RULES (smooth, natural, feminine):
  1. Draw <g id="${prefix}-back-hair"> FIRST (BEFORE torso, neck, and legs!) starting at y=135..145 down to shoulders (y=330..410 ONLY — NOT down to knees!), width tapering gently around x=240..360 so it hugs the head and shoulders naturally — NEVER overlapping in front of her chest/blouse!
  2. NO bare ears poking out when long/bob hair covers the sides of the head!
  3. Rounded soft shoulders, subtly tapered waist, gentle A-line skirt when wearing a skirt/dress.${faceNoteFemale}
  4. Draw front hair/bangs starting ABOVE the face top edge (y=125..145) so the crown is 100% covered with hair, with soft curved bangs stopping above eyebrows and delicate side locks framing the cheeks.`
        : `- MALE HAIR & SILHOUETTE RULES (clean, natural, masculine):
  1. Short/neat sculpted hair dome covering the entire crown (y=125..145) down to the temples with clean overlapping curved bangs stopping ABOVE the eyebrows (NO back-hair behind shoulders, NO long side-curtains, NO blush, NO skirt!).
  2. Small clean ears visible neatly on both sides of the head.
  3. Natural upright male shoulders (x=222..378), straight/clean torso, tailored shirt/jacket/hoodie and trousers matching the description.${faceNoteMale}`;

    const outlineRule = isLineless
      ? 'Style is lineless flat vector: set stroke="none" on ALL body, hair, clothing, and shoe shapes; separate shapes cleanly with harmonious flat color contrast and subtle soft gradients.'
      : 'Use clean consistent strokes, lighting, and palette matching the selected Target Style and Style Bible.';

    const prompt = `You are a master 2D Character Rigging Artist & SVG Model-Sheet Designer for motion comics.
Design ONE clean, reusable, articulated full-body CHARACTER RIG SVG on a transparent background (NO background rectangle, NO scenery, NO floor shadow box, NO text/labels).

OUTPUT FORMAT (STRICT — output ONLY a single valid <svg>...</svg> block, NO markdown fences, NO prose):
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">
  <defs>...optional clean gradients for hair/skin/clothes/rim highlights...</defs>
  <g id="${prefix}-root" data-pivot="300,840">
    ${isFemale ? `<g id="${prefix}-back-hair">...back hair drawn behind torso/shoulders...</g>\n    ` : ''}<g id="${prefix}-leg-l" data-pivot="268,505">...</g>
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
        ...neck, head, hair silhouette, expression/face matching the style...
      </g>
    </g>
  </g>
</svg>

CHARACTER MODEL SHEET:
- Name: ${label} (${gender})
- Rig ID prefix: ${prefix}-*
- Fixed appearance: ${visualDesc}

ART STYLE & LIGHTING:
${
  isLineless
    ? `- Target Style: Lineless Flat Vector (NO outlines around body/clothes/hair; natural warm skin tones). Follow Style Bible strictly.`
    : `- Target Style: ${artStyle.name} (${artStyle.mood}) — ${artStyle.svgArtDirection}\n- Palette reference: ${palette.name} (bg mood ${palette.bgColor}, line/rim ${palette.frameColor})`
}
- Face rule: Always obey Style Bible first (if silhouette / "no eyes, nose, mouth", keep crisp rim-lit silhouette). ${isLineless ? '' : artStyle.svgFaceHint}
${styleBible ? `- Style Bible:\n${styleBible}\n` : ''}${
      refSvg
        ? `\nSTYLE REFERENCE SVG (match line weight, shading, color glow & polish ONLY — do NOT copy background or unrelated objects):\n${refSvg}\n`
        : ''
    }${
      baseRigSvg
        ? view === 'side'
          ? `\nBASE RIG REFERENCE (COLOR, HAIR & OUTFIT PALETTE ONLY — DO NOT COPY THE FRONT-FACING COORDINATES! COMPLETELY REDRAW this character turned 90° into a RIGHT-FACING SIDE PROFILE with nose/toes pointing RIGHT, narrower side torso, and 1 visible eye!):\n${baseRigSvg}\n`
          : view === 'back'
          ? `\nBASE RIG REFERENCE (COLOR, HAIR & OUTFIT PALETTE ONLY — DO NOT COPY THE FRONT-FACING FACE! COMPLETELY REDRAW this character turned 180° seen FROM BEHIND: full hair covering the back of the head, ZERO eyes/nose/mouth, back of shirt/jacket!):\n${baseRigSvg}\n`
          : `\nBASE RIG TO DERIVE FROM (keep the EXACT same body proportions, hair silhouette, and clothing construction, renamed to "${prefix}-*", adjusting only the differences stated in Fixed appearance):\n${baseRigSvg}\n`
        : ''
    }
EXACT VERTICAL STACK FOR FRONT/BACK/SIDE (600x900 — ZERO FLOATING HEADS OR GAPS):
- Crown of head / top of hair: y=125..140 (MUST be ABOVE the face oval top edge y=156 so crown is 100% covered!).
- Face oval: <ellipse cx="300" cy="208" rx="44" ry="52"> (spans y=156..260).
- Neck: y=250..315, width ~34 (x=283..317) — starts 10px INSIDE the chin (y=260) and extends 15px INSIDE the shoulders (y=300)!
- Shoulders & Torso: top at y=296..304 (rounded shoulder line tapering naturally to waist at y=475..490).
- Arms: attached INSIDE shoulder corners (x=234..252 and x=348..366, y=306..320), sloping down naturally along the body to hands around y=500..525.
- Skirt/Pants: starts overlapping waist at y=475..485 down to y=655 (knee-length A-line skirt) or y=820 (pants).
- Shoes: resting flat at y=820..845 (with subtle sole/highlight strip so dark shoes stay visible on dark backgrounds).
${genderRules}

STRICT RIGGING & ANATOMY RULES:
1. Pose (${view.toUpperCase()} VIEW): ${viewPoseInstruction}
2. FULL COMPLETE LIMBS (NO MISSING HANDS/CALVES/FEET): include shoulders, upper arms, forearms, hands, thighs, calves, and shoes/feet cleanly.
3. CLOSED FILLED LIMB SHAPES ONLY: draw every arm, forearm, hand, leg, calf, and shoe as a filled closed <path>/<rect>/<ellipse>. NEVER draw a thick stroke line with a centerline stroke inside it!
4. ANTI-GAP JOINT CAPS: overlap rounded shoulders, elbows, hips, knees, and neck generously inside their parent sockets so rotating any limb ±35° never opens gaps or tears.
5. ${outlineRule}
6. Keep <g id="${prefix}-root"> directly inside <svg> after <defs>.
7. NO <filter>, NO feGaussianBlur, NO <style> tags (use inline fill/stroke attributes only), NO background <rect>, NO <text>, NO watermarks, NO dw-* redeclarations.`;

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
        { error: `Model ${result.modelUsed} không trả về thẻ <svg> hoàn chỉnh cho rig nhân vật.` },
        { status: 502 }
      );
    }

    const svg = scopeSvgDefsIds(stripDuplicateDwDefs(rawSvg), `char-${entityId}`)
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
      gender,
      modelUsed: result.modelUsed,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi tạo rig nhân vật.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

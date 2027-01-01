import { NextRequest, NextResponse } from 'next/server';
import { callUnifiedLlm } from '@/lib/llmProvider';
import { ensureMangaSharedDefs, stripDuplicateDwDefs } from '@/lib/mangaTextures';
import { normalizeReferenceSvgForPrompt } from '@/lib/svgRaster';
import { resolveLlmProvider } from '@/lib/resolveProvider';
import {
  applyLockedCharacterRigs,
  applyLockedLocationLayers,
  buildSmartContinuityContext,
  remapAnimTracksToSvgIds,
  validateSvgContinuity,
  type SmartContinuityContext,
} from '@/lib/svgContinuity';
import { getArtStylePreset, type ArtStylePreset, type ProjectSvgAssets, type SceneItem } from '@/types/project';

interface BatchSceneInput {
  id: string;
  order?: number;
  title: string;
  narration: string;
  visualPrompt: string;
  accentColor: string;
  characterIds?: string[];
  locationKey?: string;
  propIds?: string[];
}

interface ParsedScenePayload {
  svg: string;
  animTracks: unknown[];
  sfxCues: unknown[];
  ambience: string;
}

function extractSvg(raw: string): string {
  const cleaned = raw
    .replace(/```(?:svg|xml|html)?/gi, '')
    .replace(/```/g, '')
    .trim();
  const start = cleaned.indexOf('<svg');
  const end = cleaned.lastIndexOf('</svg>');
  if (start === -1) return '';
  if (end !== -1 && end > start) {
    return cleaned.slice(start, end + 6);
  }
  return '';
}

function parseTimelineBlock(raw: string): { animTracks: unknown[]; sfxCues: unknown[]; ambience: string } {
  let animTracks: unknown[] = [];
  let sfxCues: unknown[] = [];
  let ambience = 'none';

  const tlMatch = raw.match(/<TIMELINE_JSON>([\s\S]*?)<\/TIMELINE_JSON>/i);
  if (tlMatch) {
    try {
      const cleanedJson = tlMatch[1].replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
      const parsed = JSON.parse(cleanedJson);
      animTracks = Array.isArray(parsed.animTracks) ? parsed.animTracks : [];
      sfxCues = Array.isArray(parsed.sfxCues) ? parsed.sfxCues : [];
      if (['none', 'rain', 'darkroom', 'night'].includes(String(parsed.ambience))) {
        ambience = String(parsed.ambience);
      }
    } catch {}
  }

  return { animTracks, sfxCues, ambience };
}

function parseSinglePayload(raw: string): ParsedScenePayload {
  const svg = extractSvg(raw);
  const { animTracks, sfxCues, ambience } = parseTimelineBlock(raw);
  return { svg, animTracks, sfxCues, ambience };
}

function parseBatchPayloads(rawText: string, requestedScenes: BatchSceneInput[]): Map<string, ParsedScenePayload> {
  const out = new Map<string, ParsedScenePayload>();

  // Strategy 1: Explicit <SCENE_RESULT id="...">...</SCENE_RESULT> blocks
  const blockRe = /<SCENE_RESULT\b[^>]*\bid=["']?([^"'\s>]+)["']?[^>]*>([\s\S]*?)<\/SCENE_RESULT>/gi;
  const blocks: Array<{ rawId: string; body: string }> = [];
  let m: RegExpExecArray | null;
  while ((m = blockRe.exec(rawText)) !== null) {
    blocks.push({ rawId: m[1].trim(), body: m[2] });
  }

  if (blocks.length > 0) {
    const requestedById = new Map(requestedScenes.map((s) => [s.id, s]));
    const unmatchedBlocks: Array<{ rawId: string; body: string }> = [];

    for (const blk of blocks) {
      if (requestedById.has(blk.rawId)) {
        const parsed = parseSinglePayload(blk.body);
        if (parsed.svg) out.set(blk.rawId, parsed);
      } else {
        unmatchedBlocks.push(blk);
      }
    }

    // Match any remaining blocks by 1-based index or order if the model wrote id="1" instead of exact id
    const missingScenes = requestedScenes.filter((s) => !out.has(s.id));
    for (let i = 0; i < unmatchedBlocks.length && i < missingScenes.length; i++) {
      const blk = unmatchedBlocks[i];
      const parsed = parseSinglePayload(blk.body);
      if (!parsed.svg) continue;
      const numericIdx = Number.parseInt(blk.rawId.replace(/[^0-9]/g, ''), 10);
      const targetByOrder =
        Number.isFinite(numericIdx) && numericIdx >= 1 && numericIdx <= requestedScenes.length
          ? requestedScenes[numericIdx - 1]
          : null;
      const target = targetByOrder && !out.has(targetByOrder.id) ? targetByOrder : missingScenes[i];
      if (target && !out.has(target.id)) {
        out.set(target.id, parsed);
      }
    }
  }

  // Strategy 2: Fallback sequential <svg>...</svg> (+ optional following <TIMELINE_JSON>) if wrapper tags were omitted
  if (out.size === 0) {
    const svgRe = /<svg\b[\s\S]*?<\/svg>/gi;
    const svgMatches: Array<{ svg: string; endIndex: number }> = [];
    let sm: RegExpExecArray | null;
    while ((sm = svgRe.exec(rawText)) !== null) {
      svgMatches.push({ svg: sm[0], endIndex: sm.index + sm[0].length });
    }

    for (let i = 0; i < svgMatches.length && i < requestedScenes.length; i++) {
      const current = svgMatches[i];
      const nextStart = i + 1 < svgMatches.length ? rawText.indexOf(svgMatches[i + 1].svg, current.endIndex) : rawText.length;
      const trailingSlice = rawText.slice(current.endIndex, nextStart > current.endIndex ? nextStart : rawText.length);
      const tl = parseTimelineBlock(trailingSlice);
      out.set(requestedScenes[i].id, {
        svg: current.svg,
        animTracks: tl.animTracks,
        sfxCues: tl.sfxCues,
        ambience: tl.ambience,
      });
    }
  }

  return out;
}

function buildCoreSvgContract(
  viewBox: string,
  artStyle: ArtStylePreset,
  palette?: { bgColor?: string; frameColor?: string; name?: string },
  rigMotionMode: 'cutout' | 'articulated' = 'cutout'
): string {
  const bg = palette?.bgColor || (artStyle.isDark ? '#0b0c0e' : '#fffdf5');
  const rim = palette?.frameColor || (artStyle.isDark ? '#eae3d2' : '#1f2937');
  const baseLabel = artStyle.isDark ? 'Deep shadow/ink base' : 'Primary bright canvas/background';
  const accentLabel = artStyle.isDark ? 'Highlight / rim-light' : 'Linework / contrast ink';
  return `SVG & 4-TIER MOTION COMIC RIGGING CONTRACT (STRICT VISUAL CONSISTENCY):
- Every <svg> MUST start with <svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}"> and end with </svg>.
- UNIFIED ART DIRECTION: ${artStyle.svgArtDirection}
${artStyle.svgTextureHint}
- LOCKED COLOR PALETTE${palette?.name ? ` (${palette.name})` : ''}:
  * ${baseLabel}: ${bg}
  * ${accentLabel}: ${rim}
  * Spot accent: use the scene's accent color as a cohesive highlight (avoid jarring random neon colors outside the chosen style/palette).
- CHARACTER IDENTITY LOCK: Treat the protagonist description in the Global Story Style Bible as a model sheet. Repeat the same hair silhouette, face/profile, outfit layers, body proportions, signature prop, and accent details in every scene; do not redesign them between shots. If no details were supplied, infer one simple distinctive design from the story and repeat it consistently.
- CHARACTER READABILITY (PRIORITY OVER DECORATION): When a person is the scene's focal subject, make them unmistakably readable: occupy about 35–60% of frame height for medium/full-body compositions (or use a deliberate close-up), keep head/torso/arms separated from background shapes, and show a clear pose plus recognizable outfit/prop. Never use a tiny generic blob as the protagonist.
- STYLE BIBLE OVERRIDES DEFAULT HUMAN FORM: Always obey the Global Story Style Bible first! If the Style Bible requests crisp dark silhouettes / Film-Noir / Limbo / "no eyes, nose, mouth", NEVER draw eyes, eyebrows, nose, mouth, or wireframe face lines — even if a scene prompt mentions "squinting", "looking", or "expression". Convey emotion purely through head tilt, shoulder posture, raised collar, hands, and crisp rim-light edges (${rim}). ${artStyle.svgFaceHint}
- NO REDECLARED DEFS & NO BAKED SUBTITLES:
  * NEVER redefine any id starting with "dw-" inside <defs> (dw-hatch, dw-cross, dw-halftone, dw-brick, dw-wood, dw-red-cone, dw-warm-cone, dw-cold-glow are already pre-loaded!).
  * NEVER draw subtitles, narration text, fake chapter headers, or bordered caption boxes (<text>, "CHAPTER ...", subtitle bars) anywhere inside the SVG — Dorawave renders live subtitles separately! (Only tiny in-world diegetic signage like "BATH" or a clock "21:00" is allowed.)
- ENVIRONMENT IDENTITY LOCK: Treat locations described in the Global Story Style Bible and Full Story Arc as reusable location model sheets. When a scene returns to a place, preserve its architecture, floor/wall materials, window/door placement, major furniture, signage, and distinctive props. Do not randomly redesign a recurring location. For a new location, establish 2–4 memorable visual anchors and carry them consistently into later scenes there.
- ENVIRONMENT READABILITY (EQUAL PRIORITY): Draw a complete, legible setting—not an empty gradient or vague blank wall. Give each scene a clear foreground, midground, and background; show recognizable architectural geometry and a few story-relevant objects with clean silhouettes, controlled linework, and intentional detail. Keep the focal character/prop clearly separated from the environment; background detail must support the story and never bury the subject.
- SCENE-TO-SCENE CONTINUITY: Vary camera angle, framing, weather, and lighting only when the scene calls for it; preserve the underlying location identity. Use establishing views when introducing a location, then closer compositions that retain at least one recognizable spatial anchor.
- NEVER use <filter> or feGaussianBlur (use radialGradient / linearGradient for glows). ${artStyle.svgBottomZoneHint}
- REQUIRED 4-TIER PARALLAX LAYERS right after <defs>:
  <g id="bg"> (0.30x — sky, walls, windows, distant silhouettes)
  <g id="mid"> (0.65x — doorway, tables, props, machinery, cabinets)
  <g id="subject"> (1.00x — hero character / focal subject rigged in parent-child <g> tree)
  <g id="light"> (1.00x — light cones, glows, beams, reflections)
  <g id="fg"> (1.45x — foreground framing edge silhouettes for 3D depth)
- SUBJECT LAYER: Place each visible character under <g id="subject"> using unique prefixed IDs: <g id="char-<id>-root" data-pivot="px,py"> with children char-<id>-head, char-<id>-torso, char-<id>-arm-l, char-<id>-arm-r, char-<id>-prop (or #char-root when only one unnamed protagonist exists). Character must remain the visual focal point; keep important features out of the subtitle-safe bottom 24% whenever possible.
- PARENT-CHILD PIVOT RIGGING (ANTI-GAP RULE):
  * Wrap moving parts in nested <g id="unique-id" data-pivot="px,py"> with exact joint coordinates in viewBox space!
  * Example: #char-<id>-root (feet) -> #char-<id>-torso (hips) -> #char-<id>-head (neck), #char-<id>-arm-r (shoulder) -> #char-<id>-forearm-r (elbow), #char-<id>-coat-tail (waist).
  * Overlap rounded joint caps so rotating parts NEVER tear open or leave gaps; keep background closed behind moving objects.

ANIMTRACKS CONTRACT (inside <TIMELINE_JSON>):
- ambience: "none" | "rain" | "darkroom" | "night"
- EVERY animTracks[].target MUST match an exact id attribute present inside your <svg> output (no invented or stale IDs!).${
  rigMotionMode === 'cutout'
    ? `\n- CUT-OUT SAFETY MODE (ACTIVE): DO NOT generate animTracks rotating or translating character limbs/head/arms/legs (no char-*-head, char-*-arm-*, char-*-leg-* tracks — prevents torn joints & wrong flips!). Animate #light, #fg, doors, clocks, phones, fog, and optionally gentle breathing scale [0.985, 1.015] or tiny rot [-2, 2] on char-<id>-root.`
    : `\n- ARTICULATED LIMITS: keep head rot within [-12, 12], torso/root rot within [-6, 6], arm/leg rot within [-28, 28]. NEVER use negative scale values.`
}
- animTracks[]: { target (exact id without #), mode ("tween"|"oscillate"|"flicker"|"vibrate"), fromT (0..1), toT (0..1), rot [a,b], tx [a,b], ty [a,b], scale [a,b], opacity [a,b], speed, phase }
  NOTE: For "oscillate", [a,b] are exact min and max values (e.g. rot: [-4, 4], scale: [0.98, 1.02], tx: [-8, 8]).
- sfxCues[]: { atT (0..1), type ("bass"|"knock"|"bell"|"buzz"), shake (true/false) } — time dramatic cues to exact narrative beats!`;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { protocol, baseUrl, apiKey, bearerToken, googleProjectId, authMode, isLocal } = await resolveLlmProvider(
      req,
      body
    );

    if (!apiKey && !bearerToken && !isLocal) {
      return NextResponse.json(
        { error: `Chưa cấu hình API Key cho provider (${protocol}). Vào tab Cài đặt API để nhập key hoặc đăng nhập OAuth.` },
        { status: 400 }
      );
    }

    const model = String(body.model ?? 'gemini-3.5-flash-lite').replace(/^models\//, '').trim() || 'gemini-3.5-flash-lite';
    const rigMotionMode: 'cutout' | 'articulated' =
      body.rigMotionMode === 'articulated' ? 'articulated' : 'cutout';
    const artStyle = getArtStylePreset(typeof body.artStyleId === 'string' ? body.artStyleId : undefined);
    const styleBible = String(body.styleBible ?? '').trim();
    const aspectRatio = body.aspectRatio === '16:9' ? '16:9' : body.aspectRatio === '1:1' ? '1:1' : '9:16';
    const viewBox =
      aspectRatio === '16:9' ? '0 0 1920 1080' : aspectRatio === '1:1' ? '0 0 1080 1080' : '0 0 1080 1920';
    const rawRefSvg = typeof body.referenceSvg === 'string' ? body.referenceSvg.trim() : '';
    const refSvgMaxChars = protocol === 'opencode-cli' ? 6000 : 20000;
    const referenceSvg = rawRefSvg ? normalizeReferenceSvgForPrompt(stripDuplicateDwDefs(rawRefSvg), refSvgMaxChars) : '';
    const referenceStyleBlock = referenceSvg
      ? `REFERENCE STYLE SVG FORMAT (HIGHEST-PRIORITY VISUAL STYLE AUTHORITY — if any generic art-style preset or palette note above conflicts with the mood, background darkness/lightness, stroke style, or shading of this sample, FOLLOW THIS SAMPLE SVG! Reproduce its exact linework, color lightness/palette mood, shading, glow/gradient aesthetic, and character proportions, while adapting the composition cleanly to target viewBox="${viewBox}" and drawing NEW content for each scene — do NOT copy literal unrelated text/objects from the sample. If the sample uses <filter>, approximate soft glows/shadows using radialGradient or layered low-opacity shapes):\n${referenceSvg}\n\n`
      : '';
    const qaFeedback = String(body.qaFeedback ?? '').trim();
    const rawPreviousSvg = typeof body.previousSvg === 'string' ? body.previousSvg.trim() : '';
    const prevSvgMaxChars = protocol === 'opencode-cli' ? 8000 : 20000;
    const previousSvg = rawPreviousSvg
      ? normalizeReferenceSvgForPrompt(stripDuplicateDwDefs(rawPreviousSvg), prevSvgMaxChars)
      : '';
    const qaFeedbackBlock = qaFeedback
      ? `QA CORRECTION FEEDBACK (MUST FIX ${previousSvg ? 'WHILE REVISING THE CURRENT SCENE SVG BELOW' : 'IN THIS FRESH REDRAW'} — keep anchored on the ${referenceSvg ? 'REFERENCE STYLE SVG FORMAT' : 'requested Art Style'}, do NOT ignore):\n${qaFeedback}\n\n`
      : '';
    const previousSvgBlock = previousSvg
      ? `CURRENT SCENE SVG TO REVISE (BASELINE REFERENCE — KEEP the existing layout, camera framing, character placement, colors, and details that already look good. ONLY modify/fix the specific defects requested in QA CORRECTION FEEDBACK while maintaining full compatibility with viewBox="${viewBox}", layer IDs, and any locked rigs):\n${previousSvg}\n\n`
      : '';
    const storyOutline = String(body.storyOutline ?? '').trim();
    const prevSceneSummary = String(body.prevSceneSummary ?? '').trim();
    const paletteInfo =
      body.palette && typeof body.palette === 'object'
        ? (body.palette as { bgColor?: string; frameColor?: string; name?: string })
        : undefined;
    const requestedMaxTokens = Number(body.maxOutputTokens) || 0;
    const incomingContinuity =
      body.continuityContext && typeof body.continuityContext === 'object'
        ? (body.continuityContext as Partial<SmartContinuityContext>)
        : null;
    const incomingSvgAssets =
      body.svgAssets && typeof body.svgAssets === 'object' ? (body.svgAssets as ProjectSvgAssets) : undefined;

    // --- MULTI-SCENE BATCH MODE ---
    if (Array.isArray(body.scenes) && body.scenes.length > 0) {
      const scenes: BatchSceneInput[] = body.scenes
        .slice(0, 6)
        .map((s: Record<string, unknown>, idx: number) => ({
          id: String(s.id || `scene_${idx + 1}`).trim(),
          order: typeof s.order === 'number' ? s.order : idx + 1,
          title: String(s.title ?? `Cảnh ${idx + 1}`).trim(),
          narration: String(s.narration ?? '').trim(),
          visualPrompt: String(s.visualPrompt ?? s.narration ?? '').trim(),
          accentColor: typeof s.accentColor === 'string' && s.accentColor.trim() ? s.accentColor.trim() : '#ffd45a',
          characterIds: Array.isArray(s.characterIds)
            ? s.characterIds.map((x) => String(x || '').trim()).filter(Boolean)
            : undefined,
          locationKey: typeof s.locationKey === 'string' && s.locationKey.trim() ? s.locationKey.trim() : undefined,
          propIds: Array.isArray(s.propIds)
            ? s.propIds.map((x) => String(x || '').trim()).filter(Boolean)
            : undefined,
        }))
        .filter((s: BatchSceneInput) => Boolean(s.visualPrompt || s.narration || s.title));

      if (scenes.length === 0) {
        return NextResponse.json({ error: 'Danh sách cảnh gửi lên bị rỗng.' }, { status: 400 });
      }

      const batchContinuity =
        typeof incomingContinuity?.promptBlock === 'string'
          ? {
              promptBlock: incomingContinuity.promptBlock,
              expectedCharacterIds: Array.isArray(incomingContinuity.expectedCharacterIds)
                ? incomingContinuity.expectedCharacterIds
                : [],
              absentCharacterIds: Array.isArray(incomingContinuity.absentCharacterIds)
                ? incomingContinuity.absentCharacterIds
                : [],
            }
          : incomingSvgAssets
          ? buildSmartContinuityContext({
              targetScenes: scenes.map((sc) => ({
                ...sc,
                order: sc.order || 1,
                caption: sc.narration,
                cameraMotion: 'zoom-in',
                durationSec: 5,
                status: 'draft',
              })) as SceneItem[],
              allScenes: scenes.map((sc) => ({
                ...sc,
                order: sc.order || 1,
                caption: sc.narration,
                cameraMotion: 'zoom-in',
                durationSec: 5,
                status: 'draft',
              })) as SceneItem[],
              svgAssets: incomingSvgAssets,
              isOpencode: protocol === 'opencode-cli',
            })
          : null;

      const scenesPromptBlock = scenes
        .map(
          (sc, i) => `### SCENE ${i + 1} (EXACT ID: ${sc.id})
- Order: #${sc.order}
- Title: ${sc.title}
- Spot accent color: ${sc.accentColor}${
            Array.isArray(sc.characterIds)
              ? `\n- Characters present in THIS scene: ${sc.characterIds.length > 0 ? sc.characterIds.join(', ') : 'NONE (do not draw any character)'}`
              : ''
          }${sc.locationKey ? `\n- Location key: ${sc.locationKey}` : ''}${
            Array.isArray(sc.propIds) && sc.propIds.length > 0 ? `\n- Key props: ${sc.propIds.join(', ')}` : ''
          }
- Narration: ${sc.narration}
- Visual prompt: ${sc.visualPrompt}`
        )
        .join('\n\n');

      const prompt = `${artStyle.svgPersona}
Illustrate and rig ALL ${scenes.length} consecutive scenes below in ONE response while keeping character silhouettes, proportions, wardrobe, lighting mood, and visual continuity consistent across the entire batch!

OUTPUT FORMAT (STRICT — NO markdown fences, NO extra prose outside the tags):
Repeat the exact <SCENE_RESULT> wrapper once for EACH scene using its exact id:

<SCENE_RESULT id="${scenes[0].id}">
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">
...full detailed 4-layer rigged SVG for this scene...
</svg>
<TIMELINE_JSON>
{
  "ambience": "${artStyle.isDark ? 'rain' : 'none'}",
  "animTracks": [ ...4 to 7 pivot-rigged animation tracks... ],
  "sfxCues": [ { "atT": 0.45, "type": "bass", "shake": true } ]
}
</TIMELINE_JSON>
</SCENE_RESULT>

IMPORTANT: Output ALL ${scenes.length} <SCENE_RESULT> blocks in full detail — do NOT skip or abbreviate later scenes!

${buildCoreSvgContract(viewBox, artStyle, paletteInfo, rigMotionMode)}

${styleBible ? `Global Story Style Bible:\n${styleBible}\n` : ''}${referenceStyleBlock}${batchContinuity?.promptBlock ? `${batchContinuity.promptBlock}\n\n` : ''}${storyOutline ? `Full Story Arc (keep character design, rooms, props & mood consistent across all scenes):\n${storyOutline}\n` : ''}${prevSceneSummary ? `Continuity Before This Batch:\n${prevSceneSummary}\n` : ''}
SCENES TO DIRECT & ILLUSTRATE (${scenes.length} scenes):

${scenesPromptBlock}`;

      const maxOutputTokens =
        requestedMaxTokens > 0
          ? Math.max(4096, Math.min(65536, requestedMaxTokens))
          : Math.min(32768, Math.max(8192, scenes.length * 7000));
      const timeoutMs = Math.min(180_000, 65_000 + scenes.length * 25_000);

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
        temperature: 0.72,
        maxOutputTokens,
        timeoutMs,
        abortSignal: req.signal,
      });

      const parsedMap = parseBatchPayloads(result.text, scenes);
      const results = scenes.map((sc) => {
        const hit = parsedMap.get(sc.id);
        if (hit && hit.svg) {
          const rawSvg = hit.svg;
          const finalSvg = ensureMangaSharedDefs(rawSvg);
          const remappedRes = remapAnimTracksToSvgIds(finalSvg, hit.animTracks);
          const scExpectedChars = Array.isArray(sc.characterIds) ? sc.characterIds : [];
          const scAbsentChars = Array.isArray(sc.characterIds)
            ? (batchContinuity?.expectedCharacterIds || []).filter((id) => !scExpectedChars.includes(id)).concat(batchContinuity?.absentCharacterIds || [])
            : batchContinuity?.absentCharacterIds || [];
          const continuityWarnings = validateSvgContinuity({
            svg: rawSvg,
            animTracks: remappedRes.tracks,
            expectedCharacterIds: scExpectedChars,
            absentCharacterIds: scAbsentChars,
          });
          return {
            id: sc.id,
            ok: true,
            svg: finalSvg,
            animTracks: remappedRes.tracks,
            sfxCues: hit.sfxCues,
            ambience: hit.ambience,
            continuityWarnings,
          };
        }
        return {
          id: sc.id,
          ok: false,
          error: `Model ${result.modelUsed} bỏ sót hoặc cắt cụt SVG cho "${sc.title}".`,
        };
      });

      const successCount = results.filter((r) => r.ok).length;
      if (successCount === 0) {
        return NextResponse.json(
          { error: `Model ${result.modelUsed} không trả về thẻ <svg> hoàn chỉnh nào cho batch ${scenes.length} cảnh.` },
          { status: 502 }
        );
      }

      return NextResponse.json({
        results,
        requestedCount: scenes.length,
        successCount,
        modelUsed: result.modelUsed,
        protocolUsed: result.protocolUsed,
        attempts: result.attempts,
      });
    }

    // --- SINGLE-SCENE MODE ---
    const title = String(body.title ?? '').trim();
    const narration = String(body.narration ?? '').trim();
    const visualPrompt = String(body.visualPrompt ?? narration).trim();
    const accentColor = typeof body.accentColor === 'string' ? body.accentColor : '#ffd45a';
    const singleCharacterIds = Array.isArray(body.characterIds)
      ? body.characterIds.map((x: unknown) => String(x || '').trim()).filter(Boolean)
      : undefined;
    const singleLocationKey =
      typeof body.locationKey === 'string' && body.locationKey.trim() ? body.locationKey.trim() : undefined;
    const lockedLocationSvg =
      typeof body.lockedLocationSvg === 'string' && body.lockedLocationSvg.trim()
        ? body.lockedLocationSvg.trim()
        : '';
    const lockedCharacterSvgs =
      body.lockedCharacterSvgs && typeof body.lockedCharacterSvgs === 'object'
        ? (body.lockedCharacterSvgs as Record<string, string>)
        : null;
    const lockedCharIds = lockedCharacterSvgs
      ? Object.keys(lockedCharacterSvgs).filter((k) => Boolean(lockedCharacterSvgs[k]?.trim()))
      : [];
    const singlePropIds = Array.isArray(body.propIds)
      ? body.propIds.map((x: unknown) => String(x || '').trim()).filter(Boolean)
      : undefined;

    if (!visualPrompt) {
      return NextResponse.json({ error: 'Thiếu mô tả cảnh để tạo SVG.' }, { status: 400 });
    }

    const singleContinuity =
      typeof incomingContinuity?.promptBlock === 'string'
        ? {
            promptBlock: incomingContinuity.promptBlock,
            expectedCharacterIds: Array.isArray(incomingContinuity.expectedCharacterIds)
              ? incomingContinuity.expectedCharacterIds
              : singleCharacterIds || [],
            absentCharacterIds: Array.isArray(incomingContinuity.absentCharacterIds)
              ? incomingContinuity.absentCharacterIds
              : [],
          }
        : incomingSvgAssets
        ? buildSmartContinuityContext({
            targetScenes: [
              {
                id: 'single',
                order: 1,
                title,
                narration,
                caption: narration,
                visualPrompt,
                cameraMotion: 'zoom-in',
                accentColor,
                durationSec: 5,
                characterIds: singleCharacterIds,
                locationKey: singleLocationKey,
                propIds: singlePropIds,
                status: 'draft',
              },
            ],
            allScenes: [
              {
                id: 'single',
                order: 1,
                title,
                narration,
                caption: narration,
                visualPrompt,
                cameraMotion: 'zoom-in',
                accentColor,
                durationSec: 5,
                characterIds: singleCharacterIds,
                locationKey: singleLocationKey,
                propIds: singlePropIds,
                status: 'draft',
              },
            ],
            svgAssets: incomingSvgAssets,
            isOpencode: protocol === 'opencode-cli',
          })
        : null;

    // --- CLEAN / FREEFORM SVG MODE (Canvas-quality system prompt, flat-vector craft + Character DNA) ---
    if (body.cleanMode === true) {
      const cleanViewBox =
        aspectRatio === '16:9' ? '0 0 800 500' : aspectRatio === '1:1' ? '0 0 600 600' : '0 0 540 960';
      const characterDna = String(body.characterDna ?? '').trim();
      const hasFemaleInScene = /(?:nữ|cô\s+gái|phụ\s+nữ|chị|bà|tóc\s+dài|ngang\s+vai|chân\s+váy|blouse|woman|female|girl|skirt|dress)/i.test(
        `${characterDna} ${visualPrompt}`
      );
      const isCleanLineless =
        artStyle.id === 'lineless-flat' ||
        /(lineless|không viền đen|flat vector storytelling|flat-vector)/i.test(styleBible);

      const styleSpecificBlock = isCleanLineless
        ? `- LINELESS FLAT VECTOR (CRITICAL — NO BLACK OUTLINES):
  * NEVER put black or dark outline strokes (stroke="#000", stroke-width="2", etc.) around characters, clothes, skin, furniture, doors, plants, or pets!
  * Separate every shape cleanly through harmonious color contrast, subtle darker fill shadows, and clean layering.
  * Only use thin strokes sparingly for tiny details like facial features, rug dashed stitches, or subtle floor plank lines.
- MUTED, HARMONIOUS EDITORIAL PALETTE (NO NEON OR LEGO COLORS):
  * Wall & floor: muted deep navy/slate wall (#1b2033 to #252b42) separated cleanly from a warmer dark wood floor (#2e241f to #1f1815) with a crisp horizontal baseboard and subtle plank lines (or adjust naturally when the scene is daytime/outdoor).
  * Skin tones: soft natural warm peach/beige (#f2c6ad, #e5b299) — NEVER bright yellow.
  * Clothes & props: desaturated tasteful tones matching Character DNA.
  * Reserve <linearGradient> and <radialGradient> strictly for sky, moon halo, warm wall/table lamp glow, and soft translucent light spill trapezoids on the floor.`
        : `- ART STYLE & MOOD (${artStyle.name} — ${artStyle.mood}):
  * ${artStyle.svgArtDirection}
  * ${artStyle.svgFaceHint}
  * Palette base: bg ${paletteInfo?.bgColor || (artStyle.isDark ? '#0b0c0e' : '#fffdf5')}, line/rim ${paletteInfo?.frameColor || (artStyle.isDark ? '#eae3d2' : '#1f2937')}.
  * Obey the project's Style Bible strictly (horror stays eerie/moody/dark, comedy stays bright/cheerful, anime stays warm/soft — NEVER force cute pastel or lineless navy room when another genre is selected!).`;

      const cleanSystemPrompt = `${artStyle.svgPersona}

VISUAL CRAFT RULES (ALWAYS FOLLOW):
- Output ONLY raw <svg xmlns="http://www.w3.org/2000/svg" viewBox="${cleanViewBox}">...</svg>. No markdown fences, no commentary, no subtitles or caption boxes. Do NOT use <filter>.
${styleSpecificBlock}
- SMOOTH ORGANIC CURVES & NATURAL HUMAN PROPORTIONS:
  * Build characters and props with smooth cubic/quadratic Bezier curves (<path d="M... Q... C...">) and rounded corners — NEVER stiff boxy rectangles for torsos, arms, or legs.
  * Every human character must have natural rounded shoulders, tapered sleeves and pants, smooth oval hands/shoes, and a clean head + neck + sculpted hair cap.
  * Face & head rules:
    - Back view: show the back of the head covered cleanly by hair with a subtle curved top sheen and small ears on the sides — NO eyes drawn on the back of the head.
    - Front or 3/4 view: place clean, symmetrical eyes, brows, and mouth clearly inside the lower-middle face oval, well below the hairline bangs (NEVER let hair blobs cover the eyes), matching the story genre and Style Bible.${
      hasFemaleInScene
        ? '\n    - For female characters with medium/long hair, place back-hair BEHIND the torso/shoulders so it never overlaps the chest.'
        : ''
    }
  * Open doors should show perspective (an angled wooden door leaf with 2 recessed panels and a small round knob) revealing what lies beyond.
- GROUNDED COMPOSITION & CONTINUITY:
  * Organize each object/character in its own <g transform="translate(x,y)"> group.
  * Ground all standing objects (door frame, furniture, shoes, pet) firmly on the floor plane with subtle soft ground shadows.
  * NEVER copy raw negative offsets like translate(-300,-840) from a 600x900 character rig — re-center cleanly inside ${cleanViewBox}.
  * When a Character DNA or Visual Style Reference SVG is provided, preserve the EXACT room layout, palette, character outfit/hair/skin hex codes, and visual style across scenes while cleanly redrawing the new pose and action.`;

      const cleanParts: string[] = [
        styleBible
          ? `Style & Mood: ${styleBible}`
          : `Style & Mood: ${artStyle.name} — ${artStyle.mood}`,
      ];
      if (characterDna) {
        cleanParts.push(
          `CONSISTENT CHARACTER DESIGN (keep face, hair, colors, and outfit identical across scenes):\n${characterDna}`
        );
      }
      if (referenceSvg) {
        cleanParts.push(
          `Visual style reference SVG (match its exact palette readability, flat-vector simplicity & proportions):\n${referenceSvg}`
        );
      }
      if (lockedCharacterSvgs && Object.keys(lockedCharacterSvgs).length > 0) {
        const refChars = Object.entries(lockedCharacterSvgs)
          .slice(0, 5)
          .map(
            ([cid, csvg]) =>
              `Character "${cid}" FULL visual reference:\n${normalizeReferenceSvgForPrompt(
                stripDuplicateDwDefs(csvg),
                12000
              )}`
          )
          .join('\n\n');
        cleanParts.push(
          `CHARACTER VISUAL REFERENCE (HIGHEST PRIORITY — copy this character's exact head shape, hair silhouette/bangs, facial features, skin tone, outfit cut, and exact hex colors as closely as possible! Only adjust limb/body pose to fit the scene, while keeping zero floating gaps between head, neck, torso, and arms):\n${refChars}`
        );
      }
      if (qaFeedback) {
        cleanParts.push(`MUST FIX IN THIS REVISION:\n${qaFeedback}`);
      }
      if (previousSvg) {
        cleanParts.push(
          `CURRENT SCENE SVG TO REVISE (keep good layout/colors/details and only fix the requested issues):\n${previousSvg}`
        );
      }
      if (prevSceneSummary) {
        cleanParts.push(`Previous scene context (for continuity): ${prevSceneSummary}`);
      }
      cleanParts.push(`Scene to illustrate:\n- Story narration: ${narration}\n- Visual description: ${visualPrompt}`);

      const cleanPrompt = cleanParts.join('\n\n');
      const cleanMaxTokens =
        requestedMaxTokens > 0 ? Math.max(32768, Math.min(65536, requestedMaxTokens)) : 65536;

      const cleanResult = await callUnifiedLlm({
        protocol,
        baseUrl,
        apiKey,
        bearerToken,
        googleProjectId,
        streamResponses: authMode === 'chatgpt-oauth',
        model,
        fallbackModels: ['gemini-3.5-flash-lite', 'gemini-2.5-flash'],
        systemPrompt: cleanSystemPrompt,
        prompt: cleanPrompt,
        temperature: 0.72,
        maxOutputTokens: cleanMaxTokens,
        thinkingLevel: 'HIGH',
        thinkingBudget: 24576,
        timeoutMs: 240_000,
        abortSignal: req.signal,
      });

      const cleanSvgMatch = cleanResult.text.match(/<svg[\s\S]*?<\/svg>/i);
      if (!cleanSvgMatch) {
        return NextResponse.json(
          { error: `Model ${cleanResult.modelUsed} không trả về thẻ <svg> hoàn chỉnh.` },
          { status: 502 }
        );
      }

      // Auto-balance mismatched <g>...</g> tags so malformed XML (e.g. missing closing </g>) never breaks rendering
      let balancedSvg = cleanSvgMatch[0].trim();
      const openGroups = (balancedSvg.match(/<g\b(?![^>]*\/>)/gi) || []).length;
      const closeGroups = (balancedSvg.match(/<\/g>/gi) || []).length;
      if (openGroups > closeGroups) {
        balancedSvg = balancedSvg.replace(
          /<\/svg>\s*$/i,
          `${'</g>'.repeat(openGroups - closeGroups)}</svg>`
        );
      }

      return NextResponse.json({
        svg: balancedSvg,
        animTracks: [],
        sfxCues: [],
        ambience: artStyle.isDark ? 'night' : 'none',
        continuityWarnings: [],
        modelUsed: cleanResult.modelUsed,
        cleanMode: true,
      });
    }

    const prompt = `${artStyle.svgPersona}
Output EXACTLY TWO blocks in this format (NO markdown fences, NO extra text):

<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">
...your full SVG illustration here...
</svg>
<TIMELINE_JSON>
{
  "ambience": "${artStyle.isDark ? 'rain' : 'none'}",
  "animTracks": [ ...4 to 7 pivot-rigged animation tracks... ],
  "sfxCues": [ { "atT": 0.45, "type": "bass", "shake": true } ]
}
</TIMELINE_JSON>

${buildCoreSvgContract(viewBox, artStyle, paletteInfo, rigMotionMode)}
- Use spot accent color ${accentColor}.

${styleBible ? `Global Story Style Bible:\n${styleBible}\n` : ''}${referenceStyleBlock}${qaFeedbackBlock}${previousSvgBlock}${lockedLocationSvg ? `HARD LOCATION LOCK ACTIVE: Output empty placeholder <g id="bg"/> and <g id="mid"/> — Dorawave will merge the exact canonical #bg and #mid layers verbatim! Put ALL illustration detail into #subject, #light, #fg and animTracks (aligned to the reference scene's floor/door/clock coordinates).\n` : ''}${lockedCharIds.length > 0 ? `HARD CHARACTER LOCK ACTIVE for [${lockedCharIds.join(', ')}]: DO NOT redraw these characters' body/head/coat/face! Inside <g id="subject">, output ONLY an empty placeholder <g id="char-<id>-root" transform="translate(tx,ty) scale(s)"/> positioned and scaled for this scene. ONLY use POSITIVE uniform scale(s) — NEVER use negative scaleX or scaleY (Dorawave handles left/right mirroring automatically!). Dorawave will merge the EXACT canonical character rig verbatim.\n` : ''}${singleContinuity?.promptBlock ? `${singleContinuity.promptBlock}\n\n` : ''}${storyOutline ? `Full Story Arc (keep character design, rooms, props & mood consistent across all scenes):\n${storyOutline}\n` : ''}${prevSceneSummary ? `Previous Scene Continuity:\n${prevSceneSummary}\n` : ''}
Scene to direct & illustrate:
- Title: ${title}${
      Array.isArray(singleCharacterIds)
        ? `\n- Characters present in THIS scene: ${singleCharacterIds.length > 0 ? singleCharacterIds.join(', ') : 'NONE (do not draw any character)'}`
        : ''
    }${singleLocationKey ? `\n- Location key: ${singleLocationKey}` : ''}${
      Array.isArray(singlePropIds) && singlePropIds.length > 0 ? `\n- Key props: ${singlePropIds.join(', ')}` : ''
    }
- Narration: ${narration}
- Visual prompt: ${visualPrompt}`;

    const maxOutputTokens =
      requestedMaxTokens > 0 ? Math.max(4096, Math.min(65536, requestedMaxTokens)) : 8192;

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
      temperature: 0.72,
      maxOutputTokens,
      timeoutMs: protocol === 'opencode-cli' ? 140_000 : 85_000,
      abortSignal: req.signal,
    });

    const parsed = parseSinglePayload(result.text);
    if (!parsed.svg) {
      return NextResponse.json(
        { error: `Model ${result.modelUsed} không trả về thẻ <svg> hoàn chỉnh.` },
        { status: 502 }
      );
    }

    let mergedSvg = lockedLocationSvg
      ? applyLockedLocationLayers(parsed.svg, lockedLocationSvg)
      : parsed.svg;
    if (lockedCharacterSvgs && lockedCharIds.length > 0) {
      mergedSvg = applyLockedCharacterRigs(mergedSvg, lockedCharacterSvgs);
    }
    const finalSvg = ensureMangaSharedDefs(mergedSvg);
    const remappedRes = remapAnimTracksToSvgIds(finalSvg, parsed.animTracks);
    const continuityWarnings = validateSvgContinuity({
      svg: mergedSvg,
      animTracks: remappedRes.tracks,
      expectedCharacterIds: singleContinuity?.expectedCharacterIds || singleCharacterIds,
      absentCharacterIds: singleContinuity?.absentCharacterIds,
    });

    return NextResponse.json({
      svg: finalSvg,
      animTracks: remappedRes.tracks,
      sfxCues: parsed.sfxCues,
      ambience: parsed.ambience,
      continuityWarnings,
      modelUsed: result.modelUsed,
      protocolUsed: result.protocolUsed,
      attempts: result.attempts,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi tạo SVG.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

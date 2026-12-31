import {
  ACCENT_SWATCHES,
  CAMERA_MOTION_OPTIONS,
  createSceneId,
  getArtStylePreset,
  type EntityDefinition,
  type ProjectSvgAssets,
  type SceneItem,
} from '@/types/project';
import { slugifyEntityId } from '@/lib/svgContinuity';

/**
 * Estimate Vietnamese speech duration (~3.8 words/sec, minimum 4s).
 */
export function estimateDurationSec(text: string): number {
  const words = text.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(4, Math.min(45, Math.round((words / 3.8) * 10) / 10));
}

function countWords(text: string): number {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/**
 * Automatically pack units (paragraphs / lines / sentences) into balanced scenes
 * targeting ~65 words (~17s voiceover) per scene so the user never has to type a count.
 */
function autoGroupByWords(units: string[], targetWords = 65): string[] {
  const result: string[] = [];
  let bucket: string[] = [];
  let bucketWords = 0;

  for (const unit of units) {
    const w = countWords(unit);
    if (bucket.length > 0 && bucketWords + w > targetWords * 1.25) {
      result.push(bucket.join(' ').trim());
      bucket = [];
      bucketWords = 0;
    }
    bucket.push(unit);
    bucketWords += w;
    if (bucketWords >= targetWords) {
      result.push(bucket.join(' ').trim());
      bucket = [];
      bucketWords = 0;
    }
  }

  if (bucket.length > 0) {
    // Avoid leaving a tiny trailing fragment by merging into the previous scene
    if (result.length > 0 && bucketWords < targetWords * 0.4) {
      result[result.length - 1] = `${result[result.length - 1]} ${bucket.join(' ').trim()}`;
    } else {
      result.push(bucket.join(' ').trim());
    }
  }

  return result;
}

/**
 * Parse externally pasted plain text into scenes automatically by word chunks (~65 words/scene).
 * 1. Prefers blank-line-separated paragraphs (\n\n).
 * 2. Falls back to single-line breaks (\n).
 * 3. Falls back to sentence splitting.
 */
export function parsePlainTextToScenes(raw: string, artStyleId?: string): SceneItem[] {
  const artStyle = getArtStylePreset(artStyleId);
  const trimmed = raw.trim();
  if (!trimmed) return [];

  let units = trimmed
    .split(/\n\s*\n+/)
    .map((b) => b.trim())
    .filter(Boolean);

  if (units.length <= 1) {
    const lineBlocks = trimmed
      .split(/\n+/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (lineBlocks.length > 1) {
      units = lineBlocks;
    }
  }

  if (units.length <= 1) {
    const sentences = trimmed
      .split(/(?<=[.!?…])\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (sentences.length > 1) {
      units = sentences;
    }
  }

  const blocks = autoGroupByWords(units, 65);

  return blocks.map((block, index) => {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    const hasHeading = lines.length > 1 && lines[0].length <= 60;
    const title = hasHeading ? lines[0].replace(/^#+\s*/, '') : `Cảnh ${index + 1}`;
    const narration = hasHeading ? lines.slice(1).join(' ') : lines.join(' ');
    return {
      id: createSceneId(),
      order: index + 1,
      title,
      narration,
      caption: narration,
      visualPrompt: `${artStyle.fallbackVisualPromptPrefix}: ${narration.slice(0, 140)}`,
      cameraMotion: CAMERA_MOTION_OPTIONS[index % 4].id,
      weatherEffect: 'none',
      accentColor: ACCENT_SWATCHES[index % ACCENT_SWATCHES.length],
      durationSec: estimateDurationSec(narration),
      status: 'draft',
    };
  });
}

function parseEntityDefs(raw: unknown): EntityDefinition[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  const out: EntityDefinition[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Record<string, unknown>;
    const label = String(obj.label ?? obj.name ?? obj.id ?? '').trim();
    const id = slugifyEntityId(String(obj.id ?? label));
    if (!id || seen.has(id)) continue;
    seen.add(id);
    out.push({
      id,
      label: label || id,
      aliases: Array.isArray(obj.aliases)
        ? obj.aliases.map((a) => String(a || '').trim()).filter(Boolean)
        : [label.toLowerCase()].filter(Boolean),
      visualDesc: [
        String(obj.visualDesc ?? obj.description ?? '').trim(),
        typeof obj.lighting === 'string' && obj.lighting.trim() ? `Lighting: ${obj.lighting.trim()}` : '',
        typeof obj.atmosphere === 'string' && obj.atmosphere.trim() ? `Atmosphere: ${obj.atmosphere.trim()}` : '',
      ]
        .filter(Boolean)
        .join('. '),
    });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Parse externally imported JSON array or object { scenes: [...] } into SceneItem[].
 * Preserves optional `cast`, `locationCatalog`, `propCatalog`, and per-scene entity tags.
 */
export function parseJsonToScenes(
  raw: string,
  artStyleId?: string
): {
  title?: string;
  styleBible?: string;
  aspectRatio?: '9:16' | '16:9' | '1:1';
  scenes: SceneItem[];
  svgAssetsMeta?: Pick<ProjectSvgAssets, 'cast' | 'locationCatalog' | 'propCatalog'>;
} {
  const artStyle = getArtStylePreset(artStyleId);
  const parsed = JSON.parse(raw);
  const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.scenes) ? parsed.scenes : null;
  if (!items || items.length === 0) {
    throw new Error('JSON phải là mảng các cảnh hoặc object chứa mảng "scenes".');
  }

  const scenes: SceneItem[] = items.map((item: Record<string, unknown>, index: number) => {
    const narration = String(item.narration ?? item.text ?? item.content ?? '').trim();
    const sceneNo = typeof item.scene_id === 'number' || typeof item.scene_id === 'string' ? item.scene_id : index + 1;
    const title = String(item.title ?? `Cảnh ${sceneNo}`).trim();
    const caption = String(item.caption ?? narration).trim();
    const baseVisual = String(item.visualPrompt ?? item.visual_prompt ?? item.prompt ?? '').trim();
    const extraAction = typeof item.action === 'string' && item.action.trim() ? `Action: ${item.action.trim()}` : '';
    const extraLighting =
      typeof item.lighting === 'string' && item.lighting.trim() ? `Lighting: ${item.lighting.trim()}` : '';
    const visualPrompt =
      [baseVisual, extraAction, extraLighting].filter(Boolean).join(' ') ||
      `${artStyle.fallbackVisualPromptPrefix}: ${narration.slice(0, 120)}`;
    const motionRaw = String(item.cameraMotion ?? '');
    const validMotions = CAMERA_MOTION_OPTIONS.map((m) => m.id);
    const cameraMotion = validMotions.includes(motionRaw as SceneItem['cameraMotion'])
      ? (motionRaw as SceneItem['cameraMotion'])
      : CAMERA_MOTION_OPTIONS[index % 4].id;
    const weatherRaw = String(item.weatherEffect ?? 'none');
    const validWeathers = ['none', 'rain', 'fog', 'embers', 'snow', 'stars'];
    const weatherEffect = (validWeathers.includes(weatherRaw) ? weatherRaw : 'none') as SceneItem['weatherEffect'];
    const actionRaw = String(item.subjectAction ?? 'idle');
    const validActions = ['idle', 'walk', 'run', 'tense', 'static'];
    const subjectAction = (validActions.includes(actionRaw) ? actionRaw : 'idle') as SceneItem['subjectAction'];
    const durationNum = Number(item.durationSec ?? item.duration);
    const durationSec = Number.isFinite(durationNum) && durationNum > 0 ? durationNum : estimateDurationSec(narration);
    const rawChars = Array.isArray(item.characterIds)
      ? item.characterIds
      : Array.isArray(item.characters)
      ? item.characters
      : undefined;
    const characterIds = rawChars
      ? Array.from(new Set(rawChars.map((x) => slugifyEntityId(String(x || ''))).filter(Boolean)))
      : undefined;
    const rawLoc =
      typeof item.locationKey === 'string' && item.locationKey.trim()
        ? item.locationKey
        : typeof item.location === 'string' && item.location.trim()
        ? item.location
        : undefined;
    const locationKey = rawLoc ? slugifyEntityId(rawLoc) : undefined;
    const rawProps = Array.isArray(item.propIds)
      ? item.propIds
      : Array.isArray(item.props)
      ? item.props
      : undefined;
    const propIds = rawProps
      ? Array.from(new Set(rawProps.map((x) => slugifyEntityId(String(x || ''))).filter(Boolean)))
      : undefined;

    return {
      id: createSceneId(),
      order: index + 1,
      title,
      narration,
      caption,
      visualPrompt,
      cameraMotion,
      weatherEffect,
      subjectAction,
      characterIds,
      locationKey,
      propIds,
      accentColor: typeof item.accentColor === 'string' ? item.accentColor : ACCENT_SWATCHES[index % ACCENT_SWATCHES.length],
      durationSec,
      svgCode: typeof item.svgCode === 'string' ? item.svgCode : undefined,
      status: 'draft',
    };
  });

  const projectMeta = !Array.isArray(parsed) && parsed?.project && typeof parsed.project === 'object'
    ? (parsed.project as Record<string, unknown>)
    : null;
  const cast = !Array.isArray(parsed) ? parseEntityDefs(parsed?.cast ?? parsed?.characters) : undefined;
  const locationCatalog = !Array.isArray(parsed)
    ? parseEntityDefs(parsed?.locationCatalog ?? parsed?.locations)
    : undefined;
  const propCatalog = !Array.isArray(parsed) ? parseEntityDefs(parsed?.propCatalog ?? parsed?.props) : undefined;
  const svgAssetsMeta =
    cast || locationCatalog || propCatalog ? { cast, locationCatalog, propCatalog } : undefined;
  const rawRatio = String(projectMeta?.aspect_ratio ?? projectMeta?.aspectRatio ?? parsed?.aspectRatio ?? '');
  const aspectRatio =
    rawRatio === '9:16' || rawRatio === '16:9' || rawRatio === '1:1' ? rawRatio : undefined;
  const styleBible =
    typeof projectMeta?.visual_style === 'string' && projectMeta.visual_style.trim()
      ? projectMeta.visual_style.trim()
      : typeof parsed?.styleBible === 'string' && parsed.styleBible.trim()
      ? parsed.styleBible.trim()
      : undefined;

  return {
    title:
      !Array.isArray(parsed) && typeof (parsed?.title ?? projectMeta?.title) === 'string'
        ? String(parsed?.title ?? projectMeta?.title)
        : undefined,
    styleBible,
    aspectRatio,
    scenes,
    svgAssetsMeta,
  };
}

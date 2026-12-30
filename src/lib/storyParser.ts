import {
  ACCENT_SWATCHES,
  CAMERA_MOTION_OPTIONS,
  createSceneId,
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
export function parsePlainTextToScenes(raw: string): SceneItem[] {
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
      visualPrompt: `Minh họa tượng trưng SVG phong cách dark anime manga cho cảnh: ${narration.slice(0, 140)}`,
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
        : undefined,
      visualDesc: String(obj.visualDesc ?? obj.description ?? '').trim(),
    });
  }
  return out.length > 0 ? out : undefined;
}

/**
 * Parse externally imported JSON array or object { scenes: [...] } into SceneItem[].
 * Preserves optional `cast`, `locationCatalog`, `propCatalog`, and per-scene entity tags.
 */
export function parseJsonToScenes(raw: string): {
  title?: string;
  scenes: SceneItem[];
  svgAssetsMeta?: Pick<ProjectSvgAssets, 'cast' | 'locationCatalog' | 'propCatalog'>;
} {
  const parsed = JSON.parse(raw);
  const items = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.scenes) ? parsed.scenes : null;
  if (!items || items.length === 0) {
    throw new Error('JSON phải là mảng các cảnh hoặc object chứa mảng "scenes".');
  }

  const scenes: SceneItem[] = items.map((item: Record<string, unknown>, index: number) => {
    const narration = String(item.narration ?? item.text ?? item.content ?? '').trim();
    const title = String(item.title ?? `Cảnh ${index + 1}`).trim();
    const caption = String(item.caption ?? narration).trim();
    const visualPrompt = String(
      item.visualPrompt ?? item.prompt ?? `Dark cinematic manga illustration: ${narration.slice(0, 120)}`
    ).trim();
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
    const durationNum = Number(item.durationSec);
    const durationSec = Number.isFinite(durationNum) && durationNum > 0 ? durationNum : estimateDurationSec(narration);
    const characterIds = Array.isArray(item.characterIds)
      ? Array.from(new Set(item.characterIds.map((x) => slugifyEntityId(String(x || ''))).filter(Boolean)))
      : undefined;
    const locationKey =
      typeof item.locationKey === 'string' && item.locationKey.trim()
        ? slugifyEntityId(item.locationKey)
        : undefined;
    const propIds = Array.isArray(item.propIds)
      ? Array.from(new Set(item.propIds.map((x) => slugifyEntityId(String(x || ''))).filter(Boolean)))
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

  const cast = !Array.isArray(parsed) ? parseEntityDefs(parsed?.cast) : undefined;
  const locationCatalog = !Array.isArray(parsed) ? parseEntityDefs(parsed?.locationCatalog) : undefined;
  const propCatalog = !Array.isArray(parsed) ? parseEntityDefs(parsed?.propCatalog) : undefined;
  const svgAssetsMeta =
    cast || locationCatalog || propCatalog ? { cast, locationCatalog, propCatalog } : undefined;

  return {
    title: !Array.isArray(parsed) && typeof parsed?.title === 'string' ? parsed.title : undefined,
    scenes,
    svgAssetsMeta,
  };
}

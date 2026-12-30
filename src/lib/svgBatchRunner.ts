import {
  getVideoColorPalette,
  resolveBatchConfig,
  type AspectRatio,
  type LlmProviderConfig,
  type ProjectSvgAssets,
  type SceneItem,
} from '@/types/project';
import {
  buildSmartContinuityContext,
  cloneSvgAssets,
  harvestSceneAssets,
  resolveSceneEntitiesSafe,
} from '@/lib/svgContinuity';

export interface SvgBatchRunResult {
  okCount: number;
  totalCount: number;
  stopped: boolean;
}

export interface RunSvgBatchOptions {
  allScenes: SceneItem[];
  targetScenes: SceneItem[];
  model: string;
  providerConfig: LlmProviderConfig;
  styleBible: string;
  svgAssets?: ProjectSvgAssets;
  colorPaletteId?: string;
  aspectRatio: AspectRatio;
  stopRef: { current: boolean };
  abortSignal?: AbortSignal;
  statusPrefix?: string;
  onStatus: (text: string) => void;
  onSceneStart?: (sceneIds: string[]) => void;
  onAssetsUpdated?: (nextAssets: ProjectSvgAssets) => void;
  onSceneSuccess: (
    sceneId: string,
    payload: {
      svg: string;
      animTracks?: SceneItem['animTracks'];
      sfxCues?: SceneItem['sfxCues'];
      ambience?: SceneItem['ambience'];
      continuityWarnings?: string[];
      modelUsed?: string;
    }
  ) => void;
  onSceneError: (sceneId: string, errorMessage: string) => void;
}

export function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0 || signal?.aborted) return Promise.resolve();
  return new Promise((resolve) => {
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
  });
}

function isStopped(opts: RunSvgBatchOptions): boolean {
  return Boolean(opts.stopRef.current || opts.abortSignal?.aborted);
}

function buildPrevSummary(allScenes: SceneItem[], firstSceneId: string): string {
  const idx = allScenes.findIndex((s) => s.id === firstSceneId);
  if (idx <= 0) return '';
  const prev = allScenes[idx - 1];
  return `Scene ${idx}: ${prev.title} — ${prev.visualPrompt || prev.narration}`;
}

export function buildStoryOutline(allScenes: SceneItem[]): string {
  return allScenes
    .slice(0, 20)
    .map((s, i) => `#${i + 1} ${s.title}: ${(s.visualPrompt || s.narration).slice(0, 110)}`)
    .join('\n');
}

async function generateSingleSceneRequest(
  sc: SceneItem,
  opts: RunSvgBatchOptions,
  workingAssets: ProjectSvgAssets,
  maxOutputTokens: number
): Promise<{
  ok: boolean;
  aborted?: boolean;
  svg?: string;
  animTracks?: SceneItem['animTracks'];
  sfxCues?: SceneItem['sfxCues'];
  ambience?: SceneItem['ambience'];
  continuityWarnings?: string[];
  modelUsed?: string;
  error?: string;
}> {
  const pal = getVideoColorPalette(opts.colorPaletteId);
  const resolved = resolveSceneEntitiesSafe(sc, workingAssets);
  const continuityContext = buildSmartContinuityContext({
    targetScenes: [sc],
    allScenes: opts.allScenes,
    svgAssets: workingAssets,
    isOpencode: opts.providerConfig.protocol === 'opencode-cli',
  });
  try {
    const res = await fetch('/api/svg-scene', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: opts.abortSignal,
      body: JSON.stringify({
        model: opts.model,
        provider: opts.providerConfig,
        title: sc.title,
        narration: sc.narration,
        visualPrompt: sc.visualPrompt || sc.narration,
        styleBible: opts.styleBible,
        storyOutline: buildStoryOutline(opts.allScenes),
        palette: { name: pal.name, bgColor: pal.bgColor, frameColor: pal.frameColor },
        prevSceneSummary: buildPrevSummary(opts.allScenes, sc.id),
        characterIds: Array.isArray(sc.characterIds) ? resolved.characterIds : undefined,
        locationKey: resolved.locationKey,
        lockedLocationSvg:
          sc.lockLocationBg !== false && resolved.locationKey
            ? workingAssets.locations?.[resolved.locationKey]?.svg || undefined
            : undefined,
        lockedCharacterSvgs:
          sc.lockCharacters !== false
            ? (() => {
                const entries = resolved.characterIds
                  .filter((cid) => Boolean(workingAssets.characters?.[cid]?.svg))
                  .map((cid) => [cid, workingAssets.characters![cid].svg]);
                return entries.length > 0 ? Object.fromEntries(entries) : undefined;
              })()
            : undefined,
        propIds: resolved.propIds.length > 0 ? resolved.propIds : undefined,
        continuityContext,
        accentColor: sc.accentColor,
        aspectRatio: opts.aspectRatio,
        maxOutputTokens,
      }),
    });
    const data = await res.json();
    if (!res.ok) {
      return { ok: false, error: data.error || 'Lỗi tạo SVG.' };
    }
    return {
      ok: true,
      svg: data.svg,
      animTracks: Array.isArray(data.animTracks) ? data.animTracks : undefined,
      sfxCues: Array.isArray(data.sfxCues) ? data.sfxCues : undefined,
      ambience: data.ambience,
      continuityWarnings: Array.isArray(data.continuityWarnings) ? data.continuityWarnings : undefined,
      modelUsed: data.modelUsed,
    };
  } catch (err) {
    if ((err instanceof Error && err.name === 'AbortError') || isStopped(opts)) {
      return { ok: false, aborted: true };
    }
    return { ok: false, error: err instanceof Error ? err.message : 'Lỗi kết nối khi tạo SVG.' };
  }
}

export async function runChunkedSvgGeneration(opts: RunSvgBatchOptions): Promise<SvgBatchRunResult> {
  const cfg = resolveBatchConfig(opts.providerConfig.batchConfig);
  const chunkSize = cfg.svgScenesPerChunk;
  const delayMs = cfg.delayBetweenChunksSec * 1000;
  const prefix = opts.statusPrefix ? `${opts.statusPrefix} ` : '';

  let okCount = 0;
  const totalCount = opts.targetScenes.length;
  let workingAssets = cloneSvgAssets(opts.svgAssets);

  // Pre-warm workingAssets from any previously drawn scenes (never overwrites pinned/existing assets)
  for (const existingSc of opts.allScenes) {
    if (!existingSc.svgCode) continue;
    const { next, harvested } = harvestSceneAssets(existingSc, workingAssets);
    if (harvested.length > 0) {
      workingAssets = next;
    }
  }

  // Group chunks: any scene with an existing locked location/character SVG runs alone so the server can merge verbatim
  const chunks: SceneItem[][] = [];
  let buf: SceneItem[] = [];
  for (const sc of opts.targetScenes) {
    const resolved = resolveSceneEntitiesSafe(sc, workingAssets);
    const hasLockedLoc =
      sc.lockLocationBg !== false && Boolean(resolved.locationKey && workingAssets.locations?.[resolved.locationKey]?.svg);
    const hasLockedChar =
      sc.lockCharacters !== false && resolved.characterIds.some((cid) => Boolean(workingAssets.characters?.[cid]?.svg));
    if (hasLockedLoc || hasLockedChar) {
      if (buf.length > 0) {
        chunks.push(buf);
        buf = [];
      }
      chunks.push([sc]);
      continue;
    }
    buf.push(sc);
    if (buf.length >= chunkSize) {
      chunks.push(buf);
      buf = [];
    }
  }
  if (buf.length > 0) chunks.push(buf);

  const commitHarvest = (
    sc: SceneItem,
    payload: {
      svg: string;
      animTracks?: SceneItem['animTracks'];
      ambience?: SceneItem['ambience'];
    }
  ) => {
    const resolved = resolveSceneEntitiesSafe(sc, workingAssets);
    const enrichedScene: SceneItem = {
      ...sc,
      svgCode: payload.svg,
      animTracks: payload.animTracks ?? sc.animTracks,
      ambience: payload.ambience || sc.ambience,
      characterIds: Array.isArray(sc.characterIds)
        ? resolved.characterIds
        : resolved.characterIds.length > 0
        ? resolved.characterIds
        : undefined,
      locationKey: sc.locationKey || resolved.locationKey,
      propIds: Array.isArray(sc.propIds)
        ? resolved.propIds
        : resolved.propIds.length > 0
        ? resolved.propIds
        : undefined,
    };
    const { next, harvested } = harvestSceneAssets(enrichedScene, workingAssets);
    if (harvested.length > 0) {
      workingAssets = next;
      opts.onAssetsUpdated?.(cloneSvgAssets(workingAssets));
    }
  };

  for (let ci = 0; ci < chunks.length; ci++) {
    if (isStopped(opts)) break;
    const chunk = chunks[ci];
    const chunkLabel = `Chunk ${ci + 1}/${chunks.length} (${chunk.length} cảnh)`;

    opts.onSceneStart?.(chunk.map((s) => s.id));

    // --- Single scene chunk ---
    if (chunk.length === 1) {
      const sc = chunk[0];
      let succeeded = false;
      let lastErr = 'Lỗi tạo SVG.';

      for (let attempt = 1; attempt <= 3; attempt++) {
        if (isStopped(opts)) break;
        opts.onStatus(
          `${prefix}"${sc.title}" (${okCount + 1}/${totalCount})${
            attempt > 1 ? ` · thử lại ${attempt} (${lastErr.replace(/\s+/g, ' ').slice(0, 70)})` : ''
          }...`
        );
        const res = await generateSingleSceneRequest(sc, opts, workingAssets, cfg.maxOutputTokens);
        if (res.aborted || isStopped(opts)) break;
        if (res.ok && res.svg) {
          commitHarvest(sc, { svg: res.svg, animTracks: res.animTracks, ambience: res.ambience });
          opts.onSceneSuccess(sc.id, {
            svg: res.svg,
            animTracks: res.animTracks,
            sfxCues: res.sfxCues,
            ambience: res.ambience,
            continuityWarnings: res.continuityWarnings,
            modelUsed: res.modelUsed,
          });
          okCount++;
          succeeded = true;
          break;
        }
        lastErr = res.error || lastErr;
        const shortErr = lastErr.replace(/\s+/g, ' ').slice(0, 110);
        const nonRetryable = /(Hết quota|HTTP 401|HTTP 402|HTTP 403|HTTP 404|quá thời gian chờ|timeout)/i.test(lastErr);
        if (nonRetryable) {
          opts.onStatus(`${prefix}Dừng ở "${sc.title}": ${shortErr}`);
          break;
        }
        if (attempt < 3 && !isStopped(opts)) {
          const waitSec = attempt * 6;
          opts.onStatus(`${prefix}Lỗi ở "${sc.title}" (${shortErr}), thử lại sau ${waitSec}s...`);
          await abortableSleep(waitSec * 1000, opts.abortSignal);
        }
      }

      if (!succeeded && !isStopped(opts)) {
        opts.onSceneError(sc.id, lastErr);
      }
    } else {
      // --- Multi-scene batch chunk ---
      let missingInChunk: SceneItem[] = [...chunk];
      let batchError = '';

      for (let attempt = 1; attempt <= 2; attempt++) {
        if (isStopped(opts)) break;
        opts.onStatus(
          `${prefix}${chunkLabel}${attempt > 1 ? ` · thử lại ${attempt}` : ''}...`
        );
        try {
          const pal = getVideoColorPalette(opts.colorPaletteId);
          const continuityContext = buildSmartContinuityContext({
            targetScenes: chunk,
            allScenes: opts.allScenes,
            svgAssets: workingAssets,
            isOpencode: opts.providerConfig.protocol === 'opencode-cli',
          });
          const res = await fetch('/api/svg-scene', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            signal: opts.abortSignal,
            body: JSON.stringify({
              model: opts.model,
              provider: opts.providerConfig,
              styleBible: opts.styleBible,
              storyOutline: buildStoryOutline(opts.allScenes),
              palette: { name: pal.name, bgColor: pal.bgColor, frameColor: pal.frameColor },
              prevSceneSummary: buildPrevSummary(opts.allScenes, chunk[0].id),
              continuityContext,
              aspectRatio: opts.aspectRatio,
              maxOutputTokens: cfg.maxOutputTokens,
              scenes: chunk.map((sc) => {
                const resolved = resolveSceneEntitiesSafe(sc, workingAssets);
                return {
                  id: sc.id,
                  order: sc.order,
                  title: sc.title,
                  narration: sc.narration,
                  visualPrompt: sc.visualPrompt || sc.narration,
                  accentColor: sc.accentColor,
                  characterIds: Array.isArray(sc.characterIds) ? resolved.characterIds : undefined,
                  locationKey: resolved.locationKey,
                  propIds: resolved.propIds.length > 0 ? resolved.propIds : undefined,
                };
              }),
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Lỗi tạo batch SVG.');

          const results = Array.isArray(data.results) ? data.results : [];
          const doneIds = new Set<string>();

          for (const item of results as Array<{
            id: string;
            ok: boolean;
            svg?: string;
            animTracks?: SceneItem['animTracks'];
            sfxCues?: SceneItem['sfxCues'];
            ambience?: SceneItem['ambience'];
            continuityWarnings?: string[];
          }>) {
            if (item.ok && item.svg) {
              const targetSc = chunk.find((c) => c.id === item.id);
              if (targetSc) {
                commitHarvest(targetSc, {
                  svg: item.svg,
                  animTracks: Array.isArray(item.animTracks) ? item.animTracks : undefined,
                  ambience: item.ambience,
                });
              }
              opts.onSceneSuccess(item.id, {
                svg: item.svg,
                animTracks: Array.isArray(item.animTracks) ? item.animTracks : undefined,
                sfxCues: Array.isArray(item.sfxCues) ? item.sfxCues : undefined,
                ambience: item.ambience,
                continuityWarnings: Array.isArray(item.continuityWarnings) ? item.continuityWarnings : undefined,
                modelUsed: data.modelUsed,
              });
              doneIds.add(item.id);
              okCount++;
            }
          }

          missingInChunk = chunk.filter((s) => !doneIds.has(s.id));
          batchError = '';
          break;
        } catch (err) {
          if ((err instanceof Error && err.name === 'AbortError') || isStopped(opts)) {
            break;
          }
          batchError = err instanceof Error ? err.message : 'Lỗi tạo batch SVG.';
          if (attempt < 2 && !isStopped(opts)) {
            opts.onStatus(`${prefix}${chunkLabel} gặp lỗi, chờ 6s thử lại...`);
            await abortableSleep(6000, opts.abortSignal);
          }
        }
      }

      // Auto-fallback: retry ONLY missing scenes individually (1 per request)
      if (missingInChunk.length > 0 && !isStopped(opts)) {
        if (cfg.autoFallbackSingle) {
          for (const sc of missingInChunk) {
            if (isStopped(opts)) break;
            opts.onStatus(`${prefix}Tách lẻ vẽ lại "${sc.title}"...`);
            const single = await generateSingleSceneRequest(sc, opts, workingAssets, cfg.maxOutputTokens);
            if (single.aborted || isStopped(opts)) break;
            if (single.ok && single.svg) {
              commitHarvest(sc, { svg: single.svg, animTracks: single.animTracks, ambience: single.ambience });
              opts.onSceneSuccess(sc.id, {
                svg: single.svg,
                animTracks: single.animTracks,
                sfxCues: single.sfxCues,
                ambience: single.ambience,
                continuityWarnings: single.continuityWarnings,
                modelUsed: single.modelUsed,
              });
              okCount++;
            } else {
              opts.onSceneError(sc.id, single.error || batchError || 'Không tạo được SVG.');
            }
            if (delayMs > 0 && !isStopped(opts)) {
              await abortableSleep(Math.min(delayMs, 2500), opts.abortSignal);
            }
          }
        } else {
          for (const sc of missingInChunk) {
            opts.onSceneError(sc.id, batchError || 'Model bỏ sót cảnh này trong batch.');
          }
        }
      }
    }

    if (ci < chunks.length - 1 && delayMs > 0 && !isStopped(opts)) {
      opts.onStatus(`${prefix}Xong ${okCount}/${totalCount} · nghỉ ${cfg.delayBetweenChunksSec}s...`);
      await abortableSleep(delayMs, opts.abortSignal);
    }
  }

  return {
    okCount,
    totalCount,
    stopped: isStopped(opts),
  };
}

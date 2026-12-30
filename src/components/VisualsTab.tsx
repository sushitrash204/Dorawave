'use client';

import { useState, useRef } from 'react';
import {
  Code2,
  Loader2,
  Upload,
  Sparkles,
  ChevronDown,
  ChevronUp,
  Trash2,
  RefreshCw,
  Sliders,
  Palette,
  Type,
  Check,
  Pin,
  AlertTriangle,
  Users,
  MapPin,
  Wand2,
} from 'lucide-react';
import {
  ANIMATION_FX_OPTIONS,
  SUBJECT_ACTION_OPTIONS,
  SUBTITLE_FONT_OPTIONS,
  TRANSITION_OPTIONS,
  VIDEO_COLOR_PALETTES,
  WEATHER_OPTIONS,
  getVideoColorPalette,
  resolveBatchConfig,
  type LlmProviderConfig,
  type SceneAnimationFx,
  type SceneItem,
  type SceneTransition,
  type StoryModel,
  type StoryProject,
  type SubjectAction,
  type SubtitleFontId,
  type SubtitleStyle,
  type VideoColorPalette,
  type WeatherEffect,
} from '@/types/project';
import {
  formatModelDisplayName,
  getProviderDisplayLabel,
  type AccountModelItem,
} from '@/lib/modelCatalog';
import { buildStoryOutline, runChunkedSvgGeneration } from '@/lib/svgBatchRunner';
import {
  buildSmartContinuityContext,
  cloneSvgAssets,
  extractCharacterAssetFromScene,
  extractLocationAssetFromScene,
  extractMotionSignatureFromScene,
  extractPropAssetFromScene,
  harvestSceneAssets,
  resolveSceneEntitiesSafe,
  slugifyEntityId,
} from '@/lib/svgContinuity';
import { CastRegistryPanel, SceneEntityChips } from '@/components/CastManager';

interface VisualsTabProps {
  project: StoryProject;
  selectedScene: SceneItem | null;
  selectedSceneIndex: number;
  providerConfig: LlmProviderConfig;
  modelItems: AccountModelItem[];
  modelsLoading: boolean;
  onRefreshModels: () => void;
  onChangeProvider: (next: LlmProviderConfig) => void;
  onOpenSettings: () => void;
  onUpdateProject: (updater: (prev: StoryProject) => StoryProject) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const SUBTITLE_STYLES: { id: SubtitleStyle; label: string }[] = [
  { id: 'comic', label: 'Comic' },
  { id: 'boxed', label: 'Hộp mờ' },
  { id: 'highlight', label: 'Nhấn dòng' },
  { id: 'minimal', label: 'Tối giản' },
];

export default function VisualsTab({
  project,
  selectedScene,
  selectedSceneIndex,
  providerConfig,
  modelItems,
  modelsLoading,
  onRefreshModels,
  onChangeProvider,
  onOpenSettings,
  onUpdateProject,
  onNotify,
}: VisualsTabProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchProgress, setBatchProgress] = useState('');
  const [showSvgCode, setShowSvgCode] = useState(false);
  const [showGlobalStyle, setShowGlobalStyle] = useState(true);
  const [applyPaletteToScenes, setApplyPaletteToScenes] = useState(true);
  const stopBatchRef = useRef(false);
  const batchAbortRef = useRef<AbortController | null>(null);
  const uploadRef = useRef<HTMLInputElement | null>(null);

  const providerLabel = getProviderDisplayLabel(providerConfig);
  const validIds = new Set(modelItems.map((m) => m.id));
  const batchCfg = resolveBatchConfig(providerConfig.batchConfig);
  const activePalette = getVideoColorPalette(project.colorPaletteId);

  const applyColorPalette = (palette: VideoColorPalette, alsoSyncScenes = applyPaletteToScenes) => {
    onUpdateProject((p) => ({
      ...p,
      colorPaletteId: palette.id,
      subtitleColor: palette.subtitleColor,
      subtitleHighlightColor: palette.subtitleHighlightColor,
      subtitleStrokeColor: palette.subtitleStrokeColor,
      subtitleBgColor: palette.subtitleBgColor,
      scenes: alsoSyncScenes
        ? p.scenes.map((sc, idx) => ({
            ...sc,
            accentColor: palette.sceneAccents[idx % palette.sceneAccents.length],
          }))
        : p.scenes,
    }));
    onNotify(
      alsoSyncScenes
        ? `Đã áp bộ màu "${palette.name}" cho toàn bộ video & ${project.scenes.length} cảnh.`
        : `Đã đổi bộ màu phụ đề & khung sang "${palette.name}".`
    );
  };

  const updateSvgChunkSize = (size: number) => {
    onChangeProvider({
      ...providerConfig,
      batchConfig: {
        ...batchCfg,
        svgScenesPerChunk: size,
      },
    });
  };

  const updateSelectedScene = (patch: Partial<SceneItem>) => {
    if (!selectedScene) return;
    onUpdateProject((p) => ({
      ...p,
      scenes: p.scenes.map((s) => (s.id === selectedScene.id ? { ...s, ...patch } : s)),
    }));
  };

  const generateSvg = async (scene: SceneItem): Promise<boolean> => {
    setBusyId(scene.id);
    onUpdateProject((p) => ({
      ...p,
      scenes: p.scenes.map((s) =>
        s.id === scene.id ? { ...s, status: 'generating', errorMessage: undefined } : s
      ),
    }));
    try {
      const sceneIdx = project.scenes.findIndex((s) => s.id === scene.id);
      const prevScene = sceneIdx > 0 ? project.scenes[sceneIdx - 1] : null;
      const prevSceneSummary = prevScene
        ? `Scene ${sceneIdx}: ${prevScene.title} — ${prevScene.visualPrompt || prevScene.narration}`
        : '';

      const resolved = resolveSceneEntitiesSafe(scene, project.svgAssets);
      const continuityContext = buildSmartContinuityContext({
        targetScenes: [scene],
        allScenes: project.scenes,
        svgAssets: project.svgAssets,
        isOpencode: providerConfig.protocol === 'opencode-cli',
      });

      const res = await fetch('/api/svg-scene', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: project.canvasModel || modelItems[0]?.id,
          provider: providerConfig,
          title: scene.title,
          narration: scene.narration,
          visualPrompt: scene.visualPrompt || scene.narration,
          styleBible: project.styleBible || '',
          storyOutline: buildStoryOutline(project.scenes),
          palette: {
            name: activePalette.name,
            bgColor: activePalette.bgColor,
            frameColor: activePalette.frameColor,
          },
          prevSceneSummary,
          characterIds: Array.isArray(scene.characterIds) ? resolved.characterIds : undefined,
          locationKey: resolved.locationKey,
          lockedLocationSvg:
            scene.lockLocationBg !== false && resolved.locationKey
              ? project.svgAssets?.locations?.[resolved.locationKey]?.svg || undefined
              : undefined,
          lockedCharacterSvgs:
            scene.lockCharacters !== false
              ? (() => {
                  const entries = resolved.characterIds
                    .filter((cid) => Boolean(project.svgAssets?.characters?.[cid]?.svg))
                    .map((cid) => [cid, project.svgAssets!.characters![cid].svg]);
                  return entries.length > 0 ? Object.fromEntries(entries) : undefined;
                })()
              : undefined,
          propIds: resolved.propIds.length > 0 ? resolved.propIds : undefined,
          continuityContext,
          accentColor: scene.accentColor,
          aspectRatio: project.aspectRatio,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Lỗi tạo SVG.');

      const continuityWarnings: string[] = Array.isArray(data.continuityWarnings)
        ? data.continuityWarnings
        : [];
      const updatedScene: SceneItem = {
        ...scene,
        svgCode: data.svg,
        animTracks: Array.isArray(data.animTracks) ? data.animTracks : scene.animTracks,
        sfxCues: Array.isArray(data.sfxCues) ? data.sfxCues : scene.sfxCues,
        ambience: data.ambience || scene.ambience,
        characterIds: Array.isArray(scene.characterIds)
          ? resolved.characterIds
          : resolved.characterIds.length > 0
          ? resolved.characterIds
          : undefined,
        locationKey: scene.locationKey || resolved.locationKey,
        propIds: Array.isArray(scene.propIds)
          ? resolved.propIds
          : resolved.propIds.length > 0
          ? resolved.propIds
          : undefined,
        continuityWarnings,
        status: 'ready',
        errorMessage: undefined,
      };
      const { next: nextAssets, harvested } = harvestSceneAssets(updatedScene, project.svgAssets);

      onUpdateProject((p) => ({
        ...p,
        svgAssets: harvested.length > 0 ? nextAssets : p.svgAssets,
        scenes: p.scenes.map((s) => (s.id === scene.id ? updatedScene : s)),
      }));
      const harvestNote = harvested.length > 0 ? ` · Đã lưu ${harvested.length} mẫu` : '';
      const warnNote = continuityWarnings.length > 0 ? ` · ${continuityWarnings.length} cảnh báo` : '';
      onNotify(
        `Đã vẽ SVG (${data.modelUsed}) · ${Array.isArray(data.animTracks) ? data.animTracks.length : 0} track${harvestNote}${warnNote}.`
      );
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi tạo SVG.';
      onUpdateProject((p) => ({
        ...p,
        scenes: p.scenes.map((s) =>
          s.id === scene.id ? { ...s, status: 'error', errorMessage: msg } : s
        ),
      }));
      onNotify(msg, 'err');
      return false;
    } finally {
      setBusyId(null);
    }
  };

  const stopBatchSvg = () => {
    stopBatchRef.current = true;
    batchAbortRef.current?.abort();
    batchAbortRef.current = null;
    setBatchLoading(false);
    setBatchProgress('Đã dừng ngay lập tức.');
    onUpdateProject((p) => ({
      ...p,
      scenes: p.scenes.map((s) => (s.status === 'generating' ? { ...s, status: 'draft' } : s)),
    }));
    onNotify('Đã dừng vẽ hàng loạt ngay lập tức.');
  };

  const generateAllMissingSvg = async () => {
    const missing = project.scenes.filter((scene) => !scene.svgCode && !scene.imageUrl);

    if (missing.length === 0) {
      onNotify('Tất cả cảnh đều đã có hình rồi!');
      return;
    }

    stopBatchRef.current = false;
    batchAbortRef.current?.abort();
    const controller = new AbortController();
    batchAbortRef.current = controller;
    setBatchLoading(true);
    setBatchProgress(`Chuẩn bị ${missing.length} cảnh (${batchCfg.svgScenesPerChunk} cảnh/chunk)...`);

    const run = await runChunkedSvgGeneration({
      allScenes: project.scenes,
      targetScenes: missing,
      model: project.canvasModel || modelItems[0]?.id || 'gemini-3.8-flash',
      providerConfig,
      styleBible: project.styleBible || '',
      svgAssets: project.svgAssets,
      colorPaletteId: project.colorPaletteId,
      aspectRatio: project.aspectRatio,
      stopRef: stopBatchRef,
      abortSignal: controller.signal,
      onStatus: setBatchProgress,
      onAssetsUpdated: (nextAssets) => {
        onUpdateProject((p) => ({ ...p, svgAssets: nextAssets }));
      },
      onSceneStart: (sceneIds) => {
        const idSet = new Set(sceneIds);
        onUpdateProject((p) => ({
          ...p,
          scenes: p.scenes.map((s) =>
            idSet.has(s.id) ? { ...s, status: 'generating', errorMessage: undefined } : s
          ),
        }));
      },
      onSceneSuccess: (sceneId, payload) => {
        onUpdateProject((p) => ({
          ...p,
          scenes: p.scenes.map((s) =>
            s.id === sceneId
              ? {
                  ...s,
                  svgCode: payload.svg,
                  animTracks: payload.animTracks ?? s.animTracks,
                  sfxCues: payload.sfxCues ?? s.sfxCues,
                  ambience: payload.ambience || s.ambience,
                  continuityWarnings: payload.continuityWarnings,
                  status: 'ready',
                  errorMessage: undefined,
                }
              : s
          ),
        }));
      },
      onSceneError: (sceneId, msg) => {
        onUpdateProject((p) => ({
          ...p,
          scenes: p.scenes.map((s) =>
            s.id === sceneId ? { ...s, status: 'error', errorMessage: msg } : s
          ),
        }));
      },
    });

    if (batchAbortRef.current === controller) {
      batchAbortRef.current = null;
    }
    setBatchLoading(false);
    if (!run.stopped) {
      const summary = `Xong ${run.okCount}/${run.totalCount} cảnh.`;
      setBatchProgress(summary);
      onNotify(summary, run.okCount === run.totalCount ? 'ok' : 'err');
    }
  };

  const handleUploadImage = (file?: File) => {
    if (!file || !selectedScene) return;
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        updateSelectedScene({ imageUrl: reader.result, svgCode: undefined });
        onNotify('Đã gắn ảnh nền cho cảnh này.');
      }
    };
    reader.readAsDataURL(file);
  };

  const hasSvg = Boolean(selectedScene?.svgCode?.trim());

  return (
    <div className="space-y-4">
      {/* 1. Compact Active Model Bar */}
      <div className="flex items-center gap-1.5">
        <button
          type="button"
          onClick={onOpenSettings}
          className="px-2.5 py-1.5 rounded-lg bg-[#eff6ff] border border-[#bfdbfe] text-[11px] font-semibold text-[#1d4ed8] hover:bg-[#dbeafe] cursor-pointer shrink-0"
        >
          {providerLabel}
        </button>
        <select
          value={validIds.has(project.canvasModel) ? project.canvasModel : '__custom__'}
          onChange={(e) => {
            if (e.target.value !== '__custom__') {
              onUpdateProject((p) => ({ ...p, canvasModel: e.target.value as StoryModel }));
            }
          }}
          className="studio-input flex-1 min-w-0 px-2.5 py-1.5 text-xs"
        >
          {!validIds.has(project.canvasModel) && project.canvasModel && (
            <option value="__custom__">{project.canvasModel}</option>
          )}
          {modelItems.map((m) => (
            <option key={m.id} value={m.id}>
              {formatModelDisplayName(m)}
            </option>
          ))}
        </select>
        <button
          type="button"
          disabled={modelsLoading}
          onClick={onRefreshModels}
          className="p-1.5 rounded-lg border border-[#e5e7eb] bg-[#f8f9fb] text-[#4b5563] hover:text-[#111827] cursor-pointer shrink-0"
          title="Đồng bộ model mới nhất"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${modelsLoading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* 2. FOCUSED SELECTED SCENE VISUAL CONTROLS */}
      {selectedScene ? (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#4b5563]">
              Mô tả hình ảnh · Cảnh #{String(selectedSceneIndex + 1).padStart(2, '0')}
            </label>
            <textarea
              rows={4}
              value={selectedScene.visualPrompt}
              onChange={(e) => updateSelectedScene({ visualPrompt: e.target.value })}
              placeholder="Mô tả bối cảnh, nhân vật, ánh sáng..."
              className="studio-input w-full p-2.5 text-[13px] leading-relaxed resize-y"
            />
          </div>

          {selectedScene.status === 'error' && selectedScene.errorMessage && (
            <p className="rounded-lg bg-[#fff1f2] border border-[#fecdd3] px-3 py-2 text-xs text-[#be123c]">
              {selectedScene.errorMessage}
            </p>
          )}

          {/* Smart Entity Selection & Live Continuity Context Preview */}
          {(() => {
            const assets = project.svgAssets || {};
            const castList = assets.cast || [];
            const locList = assets.locationCatalog || [];
            const storedChars = assets.characters || {};
            const storedLocs = assets.locations || {};
            const allKnownCharIds = Array.from(
              new Set([...castList.map((c) => slugifyEntityId(c.id)), ...Object.keys(storedChars)])
            );
            const allKnownLocIds = Array.from(
              new Set([
                ...locList.map((l) => slugifyEntityId(l.id)),
                ...Object.keys(storedLocs),
                ...project.scenes.map((s) => s.locationKey).filter((x): x is string => Boolean(x)),
              ])
            );
            const selectedChars = Array.isArray(selectedScene.characterIds)
              ? selectedScene.characterIds
              : [];
            const previewCtx = buildSmartContinuityContext({
              targetScenes: [selectedScene],
              allScenes: project.scenes,
              svgAssets: project.svgAssets,
              isOpencode: providerConfig.protocol === 'opencode-cli',
            });
            const sum = previewCtx.summary;
            const toggleChar = (cid: string) => {
              const cur = Array.isArray(selectedScene.characterIds) ? selectedScene.characterIds : [];
              const next = cur.includes(cid) ? cur.filter((x) => x !== cid) : [...cur, cid];
              updateSelectedScene({ characterIds: next });
            };
            const pinSceneAsset = (kind: 'character' | 'location' | 'prop' | 'motion') => {
              if (!selectedScene.svgCode) return;
              const next = cloneSvgAssets(project.svgAssets);
              if (kind === 'character') {
                const targetIds = selectedChars.length > 0 ? selectedChars : ['protagonist'];
                if (!next.characters) next.characters = {};
                let count = 0;
                for (const cid of targetIds) {
                  const sn = extractCharacterAssetFromScene(selectedScene, cid, {
                    pinned: true,
                    allowSingleFallback: targetIds.length === 1,
                  });
                  if (sn) {
                    next.characters[sn.entityId] = sn;
                    count++;
                  }
                }
                if (count > 0) {
                  onUpdateProject((p) => ({ ...p, svgAssets: next }));
                  onNotify(`Đã ghim ${count} mẫu nhân vật từ cảnh #${selectedSceneIndex + 1}.`);
                } else {
                  onNotify('Không tìm thấy nhóm #char-*-root / #subject trong SVG cảnh này.', 'err');
                }
              } else if (kind === 'location') {
                const key = slugifyEntityId(selectedScene.locationKey || 'main-location');
                const sn = extractLocationAssetFromScene(selectedScene, key, { pinned: true });
                if (sn) {
                  if (!next.locations) next.locations = {};
                  next.locations[sn.entityId] = sn;
                  onUpdateProject((p) => ({
                    ...p,
                    svgAssets: next,
                    scenes: p.scenes.map((s) =>
                      s.id === selectedScene.id ? { ...s, locationKey: sn.entityId } : s
                    ),
                  }));
                  onNotify(`Đã ghim bối cảnh "${sn.entityId}" từ cảnh #${selectedSceneIndex + 1}.`);
                } else {
                  onNotify('Không tìm thấy lớp #bg / #mid trong SVG cảnh này.', 'err');
                }
              } else if (kind === 'prop') {
                const props = selectedScene.propIds || [];
                if (props.length === 0) {
                  onNotify('Gắn propIds cho cảnh trước khi ghim đạo cụ.', 'err');
                  return;
                }
                if (!next.props) next.props = {};
                let count = 0;
                for (const pid of props) {
                  const sn = extractPropAssetFromScene(selectedScene, pid, { pinned: true });
                  if (sn) {
                    next.props[sn.entityId] = sn;
                    count++;
                  }
                }
                if (count > 0) {
                  onUpdateProject((p) => ({ ...p, svgAssets: next }));
                  onNotify(`Đã ghim ${count} đạo cụ từ cảnh #${selectedSceneIndex + 1}.`);
                } else {
                  onNotify('Không tìm thấy nhóm #prop-* trong SVG cảnh này.', 'err');
                }
              } else {
                const sig = extractMotionSignatureFromScene(selectedScene, true);
                if (sig) {
                  next.motionSignature = sig;
                  onUpdateProject((p) => ({ ...p, svgAssets: next }));
                  onNotify(`Đã ghim nhịp animation & nét mực từ cảnh #${selectedSceneIndex + 1}.`);
                }
              }
            };

            return (
              <div className="rounded-lg bg-white border border-[#e5e7eb] p-2.5 space-y-2 text-[11px]">
                <SceneEntityChips
                  project={project}
                  scene={selectedScene}
                  onUpdateScene={updateSelectedScene}
                />

                {selectedScene.locationKey &&
                  Boolean(project.svgAssets?.locations?.[slugifyEntityId(selectedScene.locationKey)]?.svg) && (
                    <label className="flex items-center gap-1.5 text-[10px] text-[#15803d] bg-[#f0fdf4] border border-[#bbf7d0] rounded px-2 py-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedScene.lockLocationBg !== false}
                        onChange={(e) => updateSelectedScene({ lockLocationBg: e.target.checked })}
                        className="accent-[#16a34a]"
                      />
                      <span>
                        <strong>Khóa cứng nền #bg/#mid</strong> từ mẫu (ghép nguyên văn, không vẽ lại)
                      </span>
                    </label>
                  )}

                {Array.isArray(selectedScene.characterIds) &&
                  selectedScene.characterIds.some((cid) =>
                    Boolean(project.svgAssets?.characters?.[slugifyEntityId(cid)]?.svg)
                  ) && (
                    <label className="flex items-center gap-1.5 text-[10px] text-[#1d4ed8] bg-[#eff6ff] border border-[#bfdbfe] rounded px-2 py-1 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={selectedScene.lockCharacters !== false}
                        onChange={(e) => updateSelectedScene({ lockCharacters: e.target.checked })}
                        className="accent-[#2563eb]"
                      />
                      <span>
                        <strong>Khóa cứng nhân vật</strong>{' '}từ mẫu (giữ y hệt dáng/áo/rig, chỉ đổi vị trí &amp; scale)
                      </span>
                    </label>
                  )}

                {/* Live transparency line: exact context sent to model */}
                <div className="rounded bg-[#f8f9fb] border border-[#eef0f4] px-2 py-1.5 text-[10px] text-[#4b5563] leading-relaxed">
                  {sum.reusedCharacters.length === 0 &&
                  sum.newCharacters.length === 0 &&
                  sum.reusedLocations.length === 0 &&
                  sum.newLocations.length === 0 &&
                  !sum.hasMotionSignature ? (
                    <span>Ngữ cảnh liên kết: chưa có mẫu SVG (sẽ tự lưu sau cảnh vẽ đầu tiên).</span>
                  ) : (
                    <span>
                      {sum.reusedCharacters.length + sum.reusedLocations.length + sum.reusedProps.length > 0 && (
                        <>
                          <strong className="text-[#15803d]">Gửi mẫu:</strong>{' '}
                          {[
                            ...sum.reusedCharacters.map((id) => id),
                            ...sum.reusedLocations.map((k) => k),
                            ...sum.reusedProps.map((p) => `prop:${p}`),
                          ].join(', ')}
                          {' · '}
                        </>
                      )}
                      {sum.newCharacters.length + sum.newLocations.length > 0 && (
                        <>
                          <strong className="text-[#1d4ed8]">Tạo mới:</strong>{' '}
                          {[...sum.newCharacters, ...sum.newLocations].join(', ')}
                          {' · '}
                        </>
                      )}
                      {sum.absentCharacters.length > 0 && (
                        <>
                          <strong className="text-[#be123c]">Cấm lẫn:</strong>{' '}
                          {sum.absentCharacters.join(', ')}
                          {' · '}
                        </>
                      )}
                      {sum.hasMotionSignature && <span>Rig mẫu · </span>}
                      <span className="font-mono text-[#6b7280]">~{sum.approxTokens} tok</span>
                    </span>
                  )}
                </div>

                {/* Pin actions on drawn scene */}
                {hasSvg && (
                  <div className="flex flex-wrap items-center gap-1 pt-0.5">
                    <button
                      type="button"
                      onClick={() => pinSceneAsset('character')}
                      className="px-2 py-0.5 rounded bg-[#f8f9fb] border border-[#d1d5db] hover:border-[#2563eb] text-[10px] font-medium text-[#374151] flex items-center gap-1 cursor-pointer"
                    >
                      <Pin className="w-2.5 h-2.5 text-[#2563eb]" /> Ghim nhân vật
                    </button>
                    <button
                      type="button"
                      onClick={() => pinSceneAsset('location')}
                      className="px-2 py-0.5 rounded bg-[#f8f9fb] border border-[#d1d5db] hover:border-[#2563eb] text-[10px] font-medium text-[#374151] flex items-center gap-1 cursor-pointer"
                    >
                      <Pin className="w-2.5 h-2.5 text-[#2563eb]" /> Ghim bối cảnh
                    </button>
                    <button
                      type="button"
                      onClick={() => pinSceneAsset('motion')}
                      className="px-2 py-0.5 rounded bg-[#f8f9fb] border border-[#d1d5db] hover:border-[#2563eb] text-[10px] font-medium text-[#374151] flex items-center gap-1 cursor-pointer"
                    >
                      <Pin className="w-2.5 h-2.5 text-[#2563eb]" /> Ghim animation
                    </button>
                  </div>
                )}

                {/* Non-blocking continuity warnings */}
                {selectedScene.continuityWarnings && selectedScene.continuityWarnings.length > 0 && (
                  <div className="rounded bg-[#fffbeb] border border-[#fde68a] px-2 py-1.5 text-[10px] text-[#92400e] space-y-0.5">
                    {selectedScene.continuityWarnings.map((w, i) => (
                      <div key={i} className="flex items-start gap-1">
                        <AlertTriangle className="w-3 h-3 shrink-0 mt-0.5" />
                        <span>{w}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Primary Actions */}
          <div className="grid grid-cols-2 gap-2">
            <button
              disabled={busyId === selectedScene.id || batchLoading}
              onClick={() => generateSvg(selectedScene)}
              className="studio-btn-primary py-2 px-3 text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {busyId === selectedScene.id ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Sparkles className="w-3.5 h-3.5" />
              )}
              {hasSvg ? 'Vẽ lại SVG cảnh này' : 'Vẽ SVG cảnh này'}
            </button>

            {batchLoading ? (
              <button
                onClick={stopBatchSvg}
                className="py-2 px-3 rounded-lg bg-[#e11d48] hover:bg-[#be123c] text-white text-xs font-semibold cursor-pointer"
              >
                Dừng ({batchProgress})
              </button>
            ) : (
              <button
                disabled={busyId !== null}
                onClick={generateAllMissingSvg}
                className="studio-btn-secondary py-2 px-3 text-xs cursor-pointer"
              >
                Vẽ hết ({batchCfg.svgScenesPerChunk} cảnh/chunk)
              </button>
            )}
          </div>

          {/* Quick inline chunk setup strip */}
          <div className="rounded-lg bg-[#f8f9fb] border border-[#e5e7eb] px-2.5 py-2 flex items-center justify-between gap-2 text-[11px]">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className="text-[#4b5563] font-medium shrink-0">Chunk SVG:</span>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((n) => (
                  <button
                    key={n}
                    type="button"
                    disabled={batchLoading}
                    onClick={() => updateSvgChunkSize(n)}
                    className={`w-6 h-5 rounded text-[11px] font-mono font-semibold border transition cursor-pointer ${
                      batchCfg.svgScenesPerChunk === n
                        ? 'bg-[#18181b] text-white border-[#18181b]'
                        : 'bg-white text-[#4b5563] border-[#e5e7eb] hover:border-[#cbd5e1]'
                    }`}
                    title={`Gửi ${n} cảnh SVG mỗi request`}
                  >
                    {n}
                  </button>
                ))}
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenSettings}
              className="text-[#2563eb] font-medium hover:underline cursor-pointer shrink-0 flex items-center gap-1"
              title="Mở cấu hình Chunk & Token chi tiết"
            >
              <Sliders className="w-3 h-3" /> Setup
            </button>
          </div>
          {batchProgress && !batchLoading && (
            <p className="text-[11px] text-[#4b5563] font-mono">{batchProgress}</p>
          )}

          <div className="flex items-center justify-between gap-2">
            <input
              ref={uploadRef}
              type="file"
              accept="image/*"
              onChange={(e) => {
                handleUploadImage(e.target.files?.[0]);
                e.target.value = '';
              }}
              className="hidden"
            />
            <button
              onClick={() => uploadRef.current?.click()}
              className="text-xs font-medium text-[#4b5563] hover:text-[#111827] flex items-center gap-1.5 cursor-pointer"
            >
              <Upload className="w-3.5 h-3.5" /> Hoặc tải ảnh nền
            </button>
            {hasSvg && (
              <button
                onClick={() => updateSelectedScene({ svgCode: undefined })}
                className="text-xs font-medium text-[#e11d48] hover:underline flex items-center gap-1 cursor-pointer"
              >
                <Trash2 className="w-3 h-3" /> Xóa SVG
              </button>
            )}
          </div>

          {/* Clean 2x2 Motion & FX Grid */}
          <div className="studio-panel p-3.5 grid grid-cols-2 gap-3 text-xs">
            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[#4b5563]">Hành động nhân vật</label>
              <select
                value={selectedScene.subjectAction || 'idle'}
                onChange={(e) => updateSelectedScene({ subjectAction: e.target.value as SubjectAction })}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              >
                {SUBJECT_ACTION_OPTIONS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[#4b5563]">Hiệu ứng khung hình</label>
              <select
                value={selectedScene.animationFx || 'parallax'}
                onChange={(e) => updateSelectedScene({ animationFx: e.target.value as SceneAnimationFx })}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              >
                {ANIMATION_FX_OPTIONS.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[#4b5563]">Chuyển cảnh</label>
              <select
                value={selectedScene.transition || 'fade'}
                onChange={(e) => updateSelectedScene({ transition: e.target.value as SceneTransition })}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              >
                {TRANSITION_OPTIONS.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[#4b5563]">Thời tiết lớp phủ</label>
              <select
                value={selectedScene.weatherEffect || 'none'}
                onChange={(e) => updateSelectedScene({ weatherEffect: e.target.value as WeatherEffect })}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              >
                {WEATHER_OPTIONS.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Collapsible SVG Source Code */}
          <div className="studio-panel overflow-hidden">
            <button
              type="button"
              onClick={() => setShowSvgCode((v) => !v)}
              className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-medium text-[#4b5563] hover:text-[#111827] cursor-pointer"
            >
              <span className="flex items-center gap-2">
                <Code2 className="w-3.5 h-3.5" />
                Mã nguồn SVG ({selectedScene.animTracks?.length || 0} track)
              </span>
              {showSvgCode ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
            </button>
            {showSvgCode && (
              <div className="px-3.5 pb-3.5 border-t border-[#e5e7eb] pt-2.5 bg-white">
                <textarea
                  rows={8}
                  spellCheck={false}
                  value={selectedScene.svgCode || ''}
                  onChange={(e) => updateSelectedScene({ svgCode: e.target.value })}
                  placeholder="<svg viewBox='0 0 1080 1920'>...</svg>"
                  className="studio-input w-full p-2.5 font-mono text-[11px] text-[#1f2937] resize-y"
                />
              </div>
            )}
          </div>
        </div>
      ) : (
        <p className="text-xs text-[#6b7280] text-center py-8">Chọn 1 cảnh trên Timeline để chỉnh hình.</p>
      )}

      {/* 3. CURATED COLOR PALETTES & SUBTITLE TYPOGRAPHY SETUP */}
      <div className="studio-panel overflow-hidden">
        <button
          type="button"
          onClick={() => setShowGlobalStyle((v) => !v)}
          className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-[#111827] hover:bg-[#f1f3f6] cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Palette className="w-3.5 h-3.5 text-[#2563eb]" />
            Bộ màu video, Màu chữ & Phụ đề
          </span>
          {showGlobalStyle ? <ChevronUp className="w-4 h-4 text-[#6b7280]" /> : <ChevronDown className="w-4 h-4 text-[#6b7280]" />}
        </button>

        {showGlobalStyle && (
          <div className="px-3.5 pb-3.5 pt-2.5 border-t border-[#e5e7eb] space-y-4 text-xs bg-white">
            {/* A. Curated Video Color Palettes */}
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-[#111827]">Bộ màu chủ đạo (8 bảng màu)</label>
                <label className="flex items-center gap-1.5 text-[10px] text-[#4b5563] cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={applyPaletteToScenes}
                    onChange={(e) => setApplyPaletteToScenes(e.target.checked)}
                    className="accent-[#2563eb]"
                  />
                  Đồng bộ màu các cảnh
                </label>
              </div>

              <div className="grid grid-cols-2 gap-1.5">
                {VIDEO_COLOR_PALETTES.map((pal) => {
                  const isActive = activePalette.id === pal.id;
                  return (
                    <button
                      key={pal.id}
                      type="button"
                      onClick={() => applyColorPalette(pal)}
                      className={`p-2 rounded-lg border text-left transition cursor-pointer ${
                        isActive
                          ? 'bg-[#eff6ff] border-[#2563eb] shadow-2xs'
                          : 'bg-[#f8f9fb] border-[#e5e7eb] hover:border-[#cbd5e1]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1 mb-1.5">
                        <span className="text-[11px] font-semibold text-[#111827] truncate">{pal.name}</span>
                        {isActive && <Check className="w-3 h-3 text-[#2563eb] shrink-0" />}
                      </div>
                      {/* Mini color palette bar */}
                      <div className="flex items-center gap-1">
                        <span
                          className="w-4 h-3.5 rounded-sm border border-black/15 shrink-0"
                          style={{ backgroundColor: pal.bgColor }}
                          title="Màu nền"
                        />
                        {pal.sceneAccents.slice(0, 3).map((hex, i) => (
                          <span
                            key={i}
                            className="flex-1 h-3.5 rounded-sm border border-black/10"
                            style={{ backgroundColor: hex }}
                            title={hex}
                          />
                        ))}
                        <span
                          className="w-4 h-3.5 rounded-sm border border-black/15 shrink-0"
                          style={{ backgroundColor: pal.subtitleColor }}
                          title="Màu chữ"
                        />
                      </div>
                      <span className="block text-[10px] text-[#6b7280] mt-1 truncate">{pal.mood}</span>
                    </button>
                  );
                })}
              </div>

              {/* Quick accent pick for selected scene from active palette */}
              {selectedScene && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-[11px] text-[#4b5563]">Màu nhấn cảnh #{selectedSceneIndex + 1}:</span>
                  <div className="flex items-center gap-1.5">
                    {activePalette.sceneAccents.map((hex) => (
                      <button
                        key={hex}
                        type="button"
                        onClick={() => updateSelectedScene({ accentColor: hex })}
                        className={`w-5 h-5 rounded-full border-2 cursor-pointer transition ${
                          selectedScene.accentColor?.toLowerCase() === hex.toLowerCase()
                            ? 'border-[#111827] scale-110'
                            : 'border-black/15'
                        }`}
                        style={{ backgroundColor: hex }}
                        title={hex}
                      />
                    ))}
                    <input
                      type="color"
                      value={selectedScene.accentColor || activePalette.sceneAccents[0]}
                      onChange={(e) => updateSelectedScene({ accentColor: e.target.value })}
                      className="w-5 h-5 rounded bg-transparent border border-[#d1d5db] cursor-pointer"
                      title="Tự chọn màu nhấn cảnh"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* B. Subtitle Style, Font & Color Controls */}
            <div className="space-y-2.5 pt-3 border-t border-[#f1f3f6]">
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-[#111827]">
                <Type className="w-3.5 h-3.5 text-[#2563eb]" />
                Thiết lập Phụ đề & Màu chữ
              </div>

              <div className="grid grid-cols-4 gap-1">
                {SUBTITLE_STYLES.map((st) => (
                  <button
                    key={st.id}
                    type="button"
                    onClick={() => onUpdateProject((p) => ({ ...p, subtitleStyle: st.id }))}
                    className={`py-1.5 rounded-md text-[11px] border transition cursor-pointer ${
                      project.subtitleStyle === st.id
                        ? 'bg-[#eff6ff] text-[#1d4ed8] border-[#93c5fd] font-semibold'
                        : 'bg-[#f8f9fb] text-[#4b5563] border-[#e5e7eb]'
                    }`}
                  >
                    {st.label}
                  </button>
                ))}
              </div>

              {/* Font family selector */}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#4b5563]">Font chữ</label>
                  <select
                    value={project.subtitleFont || 'be-vietnam'}
                    onChange={(e) =>
                      onUpdateProject((p) => ({ ...p, subtitleFont: e.target.value as SubtitleFontId }))
                    }
                    className="studio-input w-full px-2 py-1.5 text-xs"
                  >
                    {SUBTITLE_FONT_OPTIONS.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.label}
                      </option>
                    ))}
                  </select>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#4b5563]">
                    Cỡ chữ ({Math.round((project.subtitleFontScale || 1) * 100)}%)
                  </label>
                  <input
                    type="range"
                    min={0.7}
                    max={1.45}
                    step={0.05}
                    value={project.subtitleFontScale || 1}
                    onChange={(e) =>
                      onUpdateProject((p) => ({ ...p, subtitleFontScale: Number(e.target.value) }))
                    }
                    className="custom-slider w-full mt-2 bg-[#e5e7eb]"
                  />
                </div>
              </div>

              {/* 4 Direct Color Pickers */}
              <div className="grid grid-cols-2 gap-2">
                {[
                  {
                    label: 'Màu chữ chính',
                    value: project.subtitleColor || activePalette.subtitleColor,
                    onChange: (val: string) => onUpdateProject((p) => ({ ...p, subtitleColor: val })),
                  },
                  {
                    label: 'Màu nhấn / Viền hộp',
                    value: project.subtitleHighlightColor || activePalette.subtitleHighlightColor,
                    onChange: (val: string) => onUpdateProject((p) => ({ ...p, subtitleHighlightColor: val })),
                  },
                  {
                    label: 'Màu viền chữ',
                    value: project.subtitleStrokeColor || activePalette.subtitleStrokeColor,
                    onChange: (val: string) => onUpdateProject((p) => ({ ...p, subtitleStrokeColor: val })),
                  },
                  {
                    label: 'Màu nền hộp',
                    value: project.subtitleBgColor || activePalette.subtitleBgColor,
                    onChange: (val: string) => onUpdateProject((p) => ({ ...p, subtitleBgColor: val })),
                  },
                ].map((c) => (
                  <label
                    key={c.label}
                    className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#f8f9fb] border border-[#e5e7eb] cursor-pointer hover:border-[#cbd5e1]"
                  >
                    <div className="min-w-0">
                      <span className="block text-[10px] text-[#4b5563] leading-tight">{c.label}</span>
                      <span className="font-mono text-[10px] text-[#111827] uppercase">{c.value}</span>
                    </div>
                    <input
                      type="color"
                      value={c.value}
                      onChange={(e) => c.onChange(e.target.value)}
                      className="w-6 h-6 rounded border border-black/15 bg-transparent cursor-pointer shrink-0"
                    />
                  </label>
                ))}
              </div>

              {/* Position Y & Box Opacity */}
              <div className="grid grid-cols-2 gap-2">
                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#4b5563]">
                    Vị trí dọc ({project.subtitlePositionY ?? (project.aspectRatio === '16:9' ? 84 : 82)}%)
                  </label>
                  <input
                    type="range"
                    min={15}
                    max={90}
                    step={1}
                    value={project.subtitlePositionY ?? (project.aspectRatio === '16:9' ? 84 : 82)}
                    onChange={(e) =>
                      onUpdateProject((p) => ({ ...p, subtitlePositionY: Number(e.target.value) }))
                    }
                    className="custom-slider w-full bg-[#e5e7eb]"
                  />
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-medium text-[#4b5563]">
                    Độ đậm nền ({Math.round((project.subtitleBgOpacity ?? 0.86) * 100)}%)
                  </label>
                  <input
                    type="range"
                    min={0.2}
                    max={1}
                    step={0.05}
                    value={project.subtitleBgOpacity ?? 0.86}
                    onChange={(e) =>
                      onUpdateProject((p) => ({ ...p, subtitleBgOpacity: Number(e.target.value) }))
                    }
                    className="custom-slider w-full bg-[#e5e7eb]"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-[#4b5563] cursor-pointer">
                <input
                  type="checkbox"
                  checked={Boolean(project.subtitleUppercase)}
                  onChange={(e) => onUpdateProject((p) => ({ ...p, subtitleUppercase: e.target.checked }))}
                  className="accent-[#2563eb]"
                />
                VIẾT HOA toàn bộ phụ đề
              </label>
            </div>

            {/* C. Style Bible & HUD Toggles */}
            <div className="space-y-2.5 pt-3 border-t border-[#f1f3f6]">
              <div className="space-y-1">
                <label className="text-[11px] font-medium text-[#4b5563]">Khóa thiết kế nhân vật, ngoại cảnh & phong cách</label>
                <textarea
                  value={project.styleBible || ''}
                  onChange={(e) => onUpdateProject((p) => ({ ...p, styleBible: e.target.value }))}
                  placeholder="Nhân vật: tóc…, trang phục…, vật đặc trưng…; Ngoại cảnh: kiến trúc…, cửa/sổ…, vật mốc…, ánh sáng…; giữ nhất quán ở cảnh cùng địa điểm."
                  rows={3}
                  className="studio-input w-full px-2.5 py-1.5 text-xs resize-y"
                />
                <p className="text-[10px] leading-relaxed text-[#6b7280]">Ghi dấu hiệu nhận diện nhân vật và 2–4 vật mốc của từng địa điểm (kiến trúc, cửa/sổ, biển hiệu, đồ vật). AI sẽ giữ chúng nhất quán khi quay lại nơi đó, đồng thời đổi góc máy/ánh sáng theo diễn biến.</p>
              </div>

              {/* Collapsible Smart Cast, Locations & Props Registry */}
              <CastRegistryPanel
                project={project}
                onUpdateProject={onUpdateProject}
                onNotify={onNotify}
              />

              <div className="space-y-1.5 text-xs text-[#4b5563]">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={project.sfxEnabled !== false}
                    onChange={(e) => onUpdateProject((p) => ({ ...p, sfxEnabled: e.target.checked }))}
                    className="accent-[#2563eb]"
                  />
                  Âm thanh hiệu ứng (Mưa / Bass / Phòng tối)
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={project.showWaveform}
                    onChange={(e) => onUpdateProject((p) => ({ ...p, showWaveform: e.target.checked }))}
                    className="accent-[#2563eb]"
                  />
                  Sóng âm 2D
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={project.filmGrain !== false}
                    onChange={(e) => onUpdateProject((p) => ({ ...p, filmGrain: e.target.checked }))}
                    className="accent-[#2563eb]"
                  />
                  Nhiễu phim điện ảnh (Film Grain)
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(project.showPivots)}
                    onChange={(e) => onUpdateProject((p) => ({ ...p, showPivots: e.target.checked }))}
                    className="accent-[#2563eb]"
                  />
                  Hiện tâm xoay khớp (Debug Pivots)
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={project.showSceneBadge}
                    onChange={(e) => onUpdateProject((p) => ({ ...p, showSceneBadge: e.target.checked }))}
                    className="accent-[#2563eb]"
                  />
                  Nhãn tiêu đề cảnh
                </label>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

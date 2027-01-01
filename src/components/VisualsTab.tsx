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
  ShieldCheck,
} from 'lucide-react';
import {
  ANIMATION_FX_OPTIONS,
  ART_STYLE_PRESETS,
  SUBJECT_ACTION_OPTIONS,
  SUBTITLE_FONT_OPTIONS,
  TRANSITION_OPTIONS,
  VIDEO_COLOR_PALETTES,
  WEATHER_OPTIONS,
  getArtStylePreset,
  getVideoColorPalette,
  resolveBatchConfig,
  type ArtStyleId,
  type ContinuityLockMode,
  type LlmProviderConfig,
  type RigMotionMode,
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
  resolveCharacterRigSvgForScene,
  resolveSceneEntitiesSafe,
  shouldHardLockCharacter,
  shouldHardLockLocation,
  slugifyEntityId,
} from '@/lib/svgContinuity';
import { CastRegistryPanel, SceneEntityChips } from '@/components/CastManager';
import ReferenceSvgBox from '@/components/ReferenceSvgBox';
import { evaluateSvgWithGeminiDecision } from '@/lib/svgRaster';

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
  const [qaBusyId, setQaBusyId] = useState<string | null>(null);
  const [fixPrompts, setFixPrompts] = useState<Record<string, string>>({});
  const [sendCurrentSvgOnFix, setSendCurrentSvgOnFix] = useState(true);
  const [cleanSvgMode, setCleanSvgMode] = useState(false);
  const [prevSvgBackup, setPrevSvgBackup] = useState<
    Record<string, { svgCode: string; animTracks?: SceneItem['animTracks']; svgQa?: SceneItem['svgQa'] }>
  >({});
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

  const generateSvg = async (scene: SceneItem, manualFeedback?: string): Promise<boolean> => {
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

      const userFeedback = (manualFeedback ?? fixPrompts[scene.id] ?? '').trim();
      const requestOnce = async (qaFeedback?: string, previousSvg?: string) => {
        const res = await fetch('/api/svg-scene', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: project.canvasModel || modelItems[0]?.id,
            provider: providerConfig,
            title: scene.title,
            narration: scene.narration,
            visualPrompt: scene.visualPrompt || scene.narration,
            artStyleId: project.artStyleId || 'ink-noir',
            rigMotionMode: project.rigMotionMode || 'cutout',
            styleBible: project.styleBible || '',
            referenceSvg:
              project.referenceSvg ||
              (cleanSvgMode
                ? project.scenes.find((s) => s.id !== scene.id && s.svgCode?.trim())?.svgCode
                : undefined) ||
              undefined,
            previousSvg: previousSvg || undefined,
            qaFeedback: qaFeedback || undefined,
            cleanMode: cleanSvgMode || undefined,
            characterDna: (() => {
              const cast = project.svgAssets?.cast || [];
              if (cast.length === 0) return undefined;
              const activeIds = new Set(resolved.characterIds);
              const matched = activeIds.size > 0
                ? cast.filter((c) => activeIds.has(slugifyEntityId(c.id)))
                : cast.slice(0, 3);
              return matched.length > 0
                ? matched.map((c) => `- ${c.label}: ${c.visualDesc}`).join('\n')
                : undefined;
            })(),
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
              resolved.locationKey &&
              shouldHardLockLocation(
                scene,
                project.svgAssets?.locations?.[resolved.locationKey],
                project.continuityMode || 'auto'
              )
                ? project.svgAssets!.locations![resolved.locationKey].svg
                : undefined,
            lockedCharacterSvgs: (() => {
              const entries = resolved.characterIds
                .filter((cid) =>
                  cleanSvgMode
                    ? Boolean(project.svgAssets?.characters?.[cid]?.svg)
                    : shouldHardLockCharacter(
                        scene,
                        project.svgAssets?.characters?.[cid],
                        project.continuityMode || 'auto'
                      )
                )
                .map((cid) => [
                  cid,
                  resolveCharacterRigSvgForScene(
                    scene,
                    project.svgAssets!.characters![cid],
                    project.svgAssets?.cast?.find((c) => slugifyEntityId(c.id) === cid)
                  ).svg,
                ]);
              return entries.length > 0 ? Object.fromEntries(entries) : undefined;
            })(),
            propIds: resolved.propIds.length > 0 ? resolved.propIds : undefined,
            continuityContext,
            accentColor: scene.accentColor,
            aspectRatio: project.aspectRatio,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Lỗi tạo SVG.');
        return data;
      };

      const qaEnabled = Boolean(project.svgQaEnabled);
      const qaThreshold = project.svgQaThreshold ?? 0.7;
      const qaMaxRetries = Math.max(0, Math.min(3, project.svgQaMaxRetries ?? 0));
      const qaAutoFeedback =
        scene.svgQa && !scene.svgQa.passed
          ? scene.svgQa.feedbackForRetry ||
            (scene.svgQa.reasons.length > 0
              ? `Previous draft FAILED visual QA (${scene.svgQa.reasons.join(', ')}). Fix these issues carefully to match the requested art style, scene description, and reference SVG.`
              : undefined)
          : undefined;
      const initialQaFeedback = [
        userFeedback ? `USER CORRECTION (HIGHEST PRIORITY — FIX EXACTLY THIS):\n${userFeedback}` : '',
        qaAutoFeedback || '',
      ]
        .filter(Boolean)
        .join('\n\n') || undefined;

      if (scene.svgCode?.trim()) {
        setPrevSvgBackup((prev) => ({
          ...prev,
          [scene.id]: {
            svgCode: scene.svgCode!,
            animTracks: scene.animTracks,
            svgQa: scene.svgQa,
          },
        }));
      }

      const baselineSvgForFix =
        sendCurrentSvgOnFix && userFeedback && scene.svgCode?.trim() ? scene.svgCode : undefined;
      let bestData = await requestOnce(initialQaFeedback, baselineSvgForFix);
      let bestQa: SceneItem['svgQa'] | undefined;
      let bestScore = -1;

      if (qaEnabled) {
        let currentData = bestData;
        for (let qaAttempt = 0; qaAttempt <= qaMaxRetries; qaAttempt++) {
          try {
            const qa = await evaluateSvgWithGeminiDecision({
              candidateSvg: currentData.svg,
              referenceSvg: project.referenceSvg,
              artStyleId: project.artStyleId || 'ink-noir',
              colorPaletteId: project.colorPaletteId,
              styleBible: project.styleBible || '',
              title: scene.title,
              narration: scene.narration,
              visualPrompt: scene.visualPrompt || scene.narration,
              threshold: qaThreshold,
            });
            if (qa.score > bestScore) {
              bestData = currentData;
              bestScore = qa.score;
              bestQa = {
                passed: qa.passed,
                score: qa.score,
                threshold: qa.threshold,
                checks: qa.checks,
                reasons: qa.reasons,
                feedbackForRetry: qa.feedbackForRetry,
                modelUsed: qa.modelUsed,
                referenceUsed: qa.referenceUsed,
                checkedAt: qa.checkedAt,
              };
            }
            if (qa.passed || qaAttempt >= qaMaxRetries) break;
            onNotify(
              `QA ${Math.round(qa.score * 100)}% (${qa.reasons.slice(0, 2).join(', ') || 'lệch style'}) → đang vẽ lại lần ${qaAttempt + 2}...`
            );
            currentData = await requestOnce(
              [
                userFeedback ? `USER CORRECTION (HIGHEST PRIORITY — FIX EXACTLY THIS):\n${userFeedback}` : '',
                qa.feedbackForRetry || '',
              ]
                .filter(Boolean)
                .join('\n\n'),
              baselineSvgForFix
            );
          } catch (qaErr) {
            onNotify(
              `Bỏ qua QA tự động: ${qaErr instanceof Error ? qaErr.message : 'lỗi'}`
            );
            break;
          }
        }
      }

      const data = bestData;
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
        svgQa: bestQa ?? scene.svgQa,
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
      const qaNote = bestQa ? ` · QA ${bestQa.passed ? 'Đạt' : 'Cảnh báo'} ${Math.round(bestQa.score * 100)}%` : '';
      const warnNote = continuityWarnings.length > 0 ? ` · ${continuityWarnings.length} cảnh báo` : '';
      const fixNote = userFeedback ? ' · đã gửi yêu cầu sửa' : '';
      onNotify(
        `Đã vẽ SVG (${data.modelUsed}) · ${Array.isArray(data.animTracks) ? data.animTracks.length : 0} track${qaNote}${harvestNote}${warnNote}${fixNote}.`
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
      artStyleId: project.artStyleId || 'ink-noir',
      styleBible: project.styleBible || '',
      referenceSvg: project.referenceSvg,
      cleanMode: cleanSvgMode,
      svgQaEnabled: project.svgQaEnabled,
      svgQaThreshold: project.svgQaThreshold,
      svgQaMaxRetries: project.svgQaMaxRetries,
      continuityMode: project.continuityMode || 'auto',
      rigMotionMode: project.rigMotionMode || 'cutout',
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
                  svgQa: payload.svgQa ?? s.svgQa,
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

  const runManualQa = async (scene: SceneItem) => {
    if (!scene.svgCode?.trim()) {
      onNotify('Cảnh này chưa có SVG để chấm QA.', 'err');
      return;
    }
    setQaBusyId(scene.id);
    try {
      const qa = await evaluateSvgWithGeminiDecision({
        candidateSvg: scene.svgCode,
        referenceSvg: project.referenceSvg,
        artStyleId: project.artStyleId || 'ink-noir',
        colorPaletteId: project.colorPaletteId,
        styleBible: project.styleBible || '',
        title: scene.title,
        narration: scene.narration,
        visualPrompt: scene.visualPrompt || scene.narration,
        threshold: project.svgQaThreshold ?? 0.7,
      });
      onUpdateProject((p) => ({
        ...p,
        scenes: p.scenes.map((s) =>
          s.id === scene.id
            ? {
                ...s,
                svgQa: {
                  passed: qa.passed,
                  score: qa.score,
                  threshold: qa.threshold,
                  checks: qa.checks,
                  reasons: qa.reasons,
                  feedbackForRetry: qa.feedbackForRetry,
                  modelUsed: qa.modelUsed,
                  referenceUsed: qa.referenceUsed,
                  checkedAt: qa.checkedAt,
                },
              }
            : s
        ),
      }));
      onNotify(
        qa.passed
          ? `QA Đạt ${Math.round(qa.score * 100)}% (${qa.modelUsed})`
          : `QA Chưa đạt ${Math.round(qa.score * 100)}%: ${qa.reasons.slice(0, 2).join(', ')}`,
        qa.passed ? 'ok' : 'err'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi chấm QA SVG.', 'err');
    } finally {
      setQaBusyId(null);
    }
  };

  const restorePrevSvg = (scene: SceneItem) => {
    const backup = prevSvgBackup[scene.id];
    if (!backup) return;
    onUpdateProject((p) => ({
      ...p,
      scenes: p.scenes.map((s) =>
        s.id === scene.id
          ? {
              ...s,
              svgCode: backup.svgCode,
              animTracks: backup.animTracks,
              svgQa: backup.svgQa,
              status: 'ready',
            }
          : s
      ),
    }));
    setPrevSvgBackup((prev) => {
      const next = { ...prev };
      delete next[scene.id];
      return next;
    });
    onNotify(`Đã hoàn tác về bản SVG trước của "${scene.title}".`);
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

                <div className="grid grid-cols-2 gap-1.5">
                  <div className="flex items-center justify-between gap-1 rounded bg-[#f8f9fb] border border-[#eef0f4] px-2 py-1.5 text-[10px]">
                    <span className="font-semibold text-[#374151] shrink-0">Khóa</span>
                    <select
                      value={project.continuityMode || 'auto'}
                      onChange={(e) => {
                        const nextMode = e.target.value as ContinuityLockMode;
                        onUpdateProject((p) => ({ ...p, continuityMode: nextMode }));
                        onNotify(
                          nextMode === 'auto'
                            ? 'Đã bật Tự động thông minh: tự mở khóa khi đổi đồ/tư thế/đạo cụ.'
                            : nextMode === 'soft'
                            ? 'Đã bật Tham chiếu mềm: giữ mặt/style, tự do đổi dáng & trang phục.'
                            : 'Đã bật Khóa cứng: luôn ghép nguyên văn nền & nhân vật.'
                        );
                      }}
                      className="studio-input px-1 py-0.5 text-[10px] min-w-0"
                    >
                      <option value="auto">Tự động</option>
                      <option value="soft">Mềm</option>
                      <option value="hard">Khóa cứng</option>
                    </select>
                  </div>
                  <div className="flex items-center justify-between gap-1 rounded bg-[#f8f9fb] border border-[#eef0f4] px-2 py-1.5 text-[10px]">
                    <span className="font-semibold text-[#374151] shrink-0">Rig</span>
                    <select
                      value={project.rigMotionMode || 'cutout'}
                      onChange={(e) => {
                        const nextRig = e.target.value as RigMotionMode;
                        onUpdateProject((p) => ({ ...p, rigMotionMode: nextRig }));
                        onNotify(
                          nextRig === 'cutout'
                            ? 'Đã bật Cut-Out an toàn: chỉ thở/parallax/camera, chặn xoay khớp bậy.'
                            : 'Đã bật Xoay khớp an toàn: đã kẹp góc đầu ±12°, thân ±6°, tay/chân ±28°.'
                        );
                      }}
                      className="studio-input px-1 py-0.5 text-[10px] min-w-0"
                      title="Cut-Out chặn xoay khớp bậy; Xoay khớp kẹp biên an toàn"
                    >
                      <option value="cutout">🛡 Cut-Out</option>
                      <option value="articulated">⚙ Xoay khớp</option>
                    </select>
                  </div>
                </div>

                {selectedScene.locationKey &&
                  Boolean(project.svgAssets?.locations?.[slugifyEntityId(selectedScene.locationKey)]?.svg) && (() => {
                    const locAsset = project.svgAssets?.locations?.[slugifyEntityId(selectedScene.locationKey)];
                    const effectiveLock = shouldHardLockLocation(selectedScene, locAsset, project.continuityMode || 'auto');
                    return (
                      <label className="flex items-center gap-1.5 text-[10px] text-[#15803d] bg-[#f0fdf4] border border-[#bbf7d0] rounded px-2 py-1 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={effectiveLock}
                          onChange={(e) => updateSelectedScene({ lockLocationBg: e.target.checked })}
                          className="accent-[#16a34a]"
                        />
                        <span>
                          <strong>{effectiveLock ? 'Đang khóa cứng nền #bg/#mid' : 'Đang dùng nền tham chiếu mềm'}</strong>{' '}
                          {selectedScene.lockLocationBg === undefined ? '(tự động)' : '(thủ công)'}
                        </span>
                      </label>
                    );
                  })()}

                {Array.isArray(selectedScene.characterIds) &&
                  selectedScene.characterIds.some((cid) =>
                    Boolean(project.svgAssets?.characters?.[slugifyEntityId(cid)]?.svg)
                  ) && (() => {
                    const mode = project.continuityMode || 'auto';

                    const effectiveLock = selectedScene.characterIds.some((cid) =>
                      shouldHardLockCharacter(
                        selectedScene,
                        project.svgAssets?.characters?.[slugifyEntityId(cid)],
                        mode
                      )
                    );
                    return (
                      <div className="space-y-1.5">
                        <label className="flex items-center gap-1.5 text-[10px] text-[#1d4ed8] bg-[#eff6ff] border border-[#bfdbfe] rounded px-2 py-1 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={effectiveLock}
                            onChange={(e) => updateSelectedScene({ lockCharacters: e.target.checked })}
                            className="accent-[#2563eb]"
                          />
                          <span><strong>{effectiveLock ? 'Đang khóa cứng nhân vật' : 'Đang tham chiếu mềm nhân vật'}</strong></span>
                        </label>


                      </div>
                    );
                  })()}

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

                {selectedScene.svgQa && (
                  <div
                    className={`rounded-md px-2 py-1.5 text-[10px] border ${
                      selectedScene.svgQa.passed
                        ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                        : 'bg-[#fffbeb] border-[#fde68a] text-[#b45309]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 font-semibold">
                      <span className="flex items-center gap-1">
                        <ShieldCheck className="w-3 h-3 shrink-0" />
                        QA {selectedScene.svgQa.passed ? 'ĐẠT' : 'LỆCH STYLE'} ·{' '}
                        {Math.round(selectedScene.svgQa.score * 100)}%
                        {selectedScene.svgQa.referenceUsed ? ' (có mẫu)' : ''}
                      </span>
                      <span className="font-normal opacity-80">
                        ngưỡng {Math.round(selectedScene.svgQa.threshold * 100)}%
                      </span>
                    </div>
                    {selectedScene.svgQa.reasons.length > 0 && (
                      <p className="mt-1 opacity-90">{selectedScene.svgQa.reasons.join(' · ')}</p>
                    )}
                  </div>
                )}
              </div>
            );
          })()}

          {/* Clean / Freeform SVG mode toggle (Gemini-Web Lineless Canvas quality) */}
          <label className="flex items-center gap-1.5 rounded-lg bg-[#f8f9fb] border border-[#e5e7eb] px-2.5 py-1.5 text-[11px] text-[#374151] cursor-pointer">
            <input
              type="checkbox"
              checked={cleanSvgMode}
              onChange={(e) => setCleanSvgMode(e.target.checked)}
              className="accent-[#2563eb]"
            />
            <span>
              <strong>Canvas tự vẽ (tắt ghép cứng Rig)</strong>{' '}
              <span className="text-[#6b7280] text-[10px]">
                — chỉ bật khi chưa có nhân vật mẫu; đã có Rig AI nên <b>TẮT</b> để không lệch/lìa cổ
              </span>
            </span>
          </label>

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
                Vẽ hết ({cleanSvgMode ? 'Canvas 1 cảnh/lượt' : `${batchCfg.svgScenesPerChunk} cảnh/chunk`})
              </button>
            )}
          </div>

          {/* Single-scene fix/feedback prompt when redrawing an existing scene */}
          {hasSvg && (
            <div className="rounded-lg bg-[#fffbeb]/70 border border-[#fde68a] p-2.5 space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-[#92400e]">
                  Ghi chú lỗi cần sửa khi vẽ lại cảnh này
                </label>
                {(fixPrompts[selectedScene.id] || '').trim() && (
                  <button
                    type="button"
                    onClick={() =>
                      setFixPrompts((prev) => {
                        const next = { ...prev };
                        delete next[selectedScene.id];
                        return next;
                      })
                    }
                    className="text-[10px] text-[#b45309] hover:underline cursor-pointer"
                  >
                    Xóa ghi chú
                  </button>
                )}
              </div>
              <textarea
                rows={2}
                value={fixPrompts[selectedScene.id] || ''}
                onChange={(e) =>
                  setFixPrompts((prev) => ({ ...prev, [selectedScene.id]: e.target.value }))
                }
                onKeyDown={(e) => {
                  if ((e.ctrlKey || e.metaKey) && e.key === 'Enter' && busyId === null && !batchLoading) {
                    e.preventDefault();
                    void generateSvg(selectedScene, fixPrompts[selectedScene.id] || '');
                  }
                }}
                placeholder="Vd: Mặt nhân vật bị tối quá, cho cửa sổ sáng hơn, tay phải cầm điện thoại rõ hơn, bỏ bóng đen bên trái..."
                className="studio-input w-full p-2 text-[11px] leading-relaxed resize-y"
              />
              <label className="flex items-center gap-1.5 text-[10px] text-[#92400e] cursor-pointer">
                <input
                  type="checkbox"
                  checked={sendCurrentSvgOnFix}
                  onChange={(e) => setSendCurrentSvgOnFix(e.target.checked)}
                  className="accent-[#d97706]"
                />
                <span>Gửi kèm SVG hiện tại làm bản gốc để sửa (giữ bố cục cũ)</span>
              </label>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-[#92400e]/80">
                  Mẹo: <kbd className="font-mono">Ctrl+Enter</kbd> để sửa &amp; vẽ lại ngay
                </span>
                <button
                  type="button"
                  disabled={busyId !== null || batchLoading || !(fixPrompts[selectedScene.id] || '').trim()}
                  onClick={() => void generateSvg(selectedScene, fixPrompts[selectedScene.id] || '')}
                  className="px-2.5 py-1 rounded-md bg-[#d97706] hover:bg-[#b45309] disabled:opacity-50 text-white text-[10px] font-semibold flex items-center gap-1 cursor-pointer shrink-0"
                >
                  {busyId === selectedScene.id ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  Sửa &amp; vẽ lại
                </button>
              </div>
            </div>
          )}

          {/* Safeguard warnings: missing character rigs or artStyleId <-> styleBible mismatch */}
          {(() => {
            const activeArtStyle = getArtStylePreset(project.artStyleId);
            const charRigCount = Object.values(project.svgAssets?.characters || {}).filter((c) =>
              Boolean(c?.svg?.trim())
            ).length;
            const castCount = (project.svgAssets?.cast || []).length;
            const hasSceneCharRefs = project.scenes.some(
              (sc) => Array.isArray(sc.characterIds) && sc.characterIds.length > 0
            );
            const missingRigs = charRigCount === 0 && (castCount > 0 || hasSceneCharRefs);
            const sbLower = (project.styleBible || '').toLowerCase();
            const styleMismatch =
              project.artStyleId !== 'custom' &&
              ((/(lineless|không viền đen|flat vector storytelling|flat-vector)/i.test(sbLower) &&
                project.artStyleId !== 'lineless-flat') ||
                (/(dark manga|ink-noir|film-noir)/i.test(sbLower) &&
                  project.artStyleId !== 'ink-noir') ||
                (/(paper cut-out|giấy đen tối giản)/i.test(sbLower) &&
                  project.artStyleId !== 'minimal-dark-paper'));
            if (!missingRigs && !styleMismatch) return null;
            return (
              <div className="rounded-lg border border-amber-500/35 bg-amber-500/10 p-2 space-y-1.5 text-[10px] leading-relaxed text-[#92400e]">
                {styleMismatch && (
                  <div className="flex items-start justify-between gap-2">
                    <span>
                      ⚠️ <strong>Phong cách &amp; Style Bible đang lệch nhau</strong> (đang chọn{' '}
                      <code>{activeArtStyle.name}</code>). AI có thể vẽ nửa nạc nửa mỡ.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateProject((p) => ({
                          ...p,
                          styleBible: activeArtStyle.defaultStyleBible,
                        }));
                        onNotify(`Đã đồng bộ Style Bible theo "${activeArtStyle.name}".`);
                      }}
                      className="shrink-0 px-2 py-0.5 rounded bg-[#d97706] hover:bg-[#b45309] text-white font-semibold cursor-pointer"
                    >
                      Đồng bộ
                    </button>
                  </div>
                )}
                {missingRigs && (
                  <div>
                    ⚠️ <strong>Chưa có nhân vật mẫu (Rig AI):</strong> vào mục{' '}
                    <strong>Dàn nhân vật</strong> bấm <em>Tạo Rig AI</em> trước khi vẽ hàng loạt
                    (và tắt <em>Canvas Lineless</em> nếu muốn ghép cứng đồng bộ 100%).
                  </div>
                )}
              </div>
            );
          })()}

          {/* Single-scene QA + Undo redraw row (batch "Chấm QA hết" lives on Timeline header) */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={!hasSvg || qaBusyId !== null || batchLoading}
              onClick={() => runManualQa(selectedScene)}
              className="studio-btn-secondary flex-1 py-1.5 px-2.5 text-[11px] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
              title="Chấm lại style + mô tả cảnh đang chọn bằng Gemini Decision (0 output token)"
            >
              {qaBusyId === selectedScene.id ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin text-[#2563eb]" />
              ) : (
                <ShieldCheck className="w-3.5 h-3.5 text-[#2563eb]" />
              )}
              Chấm QA cảnh này
            </button>
            {prevSvgBackup[selectedScene.id] && (
              <button
                type="button"
                onClick={() => restorePrevSvg(selectedScene)}
                className="studio-btn-secondary py-1.5 px-2.5 text-[11px] shrink-0 cursor-pointer"
                title="Bản vẽ lại không ưng? Bấm để quay về bản SVG trước đó"
              >
                ↩ Bản trước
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
                type="button"
                disabled={busyId !== null || batchLoading}
                onClick={() =>
                  updateSelectedScene({
                    svgCode: undefined,
                    svgQa: undefined,
                    continuityWarnings: undefined,
                    status: 'draft',
                  })
                }
                className="text-xs font-medium text-[#e11d48] hover:underline flex items-center gap-1 cursor-pointer disabled:opacity-45"
              >
                <Trash2 className="w-3 h-3" /> Xóa SVG cảnh này
              </button>
            )}
          </div>

          {(() => {
            const svgCount = project.scenes.filter((s) => Boolean(s.svgCode?.trim())).length;
            if (svgCount === 0) return null;
            return (
              <button
                type="button"
                disabled={busyId !== null || batchLoading}
                onClick={() => {
                  if (
                    typeof window !== 'undefined' &&
                    !window.confirm(
                      `Xóa toàn bộ SVG của ${svgCount} cảnh để vẽ lại từ đầu?\n(Giữ nguyên kịch bản, giọng đọc, SVG mẫu tham chiếu và các mẫu dán tay.)`
                    )
                  ) {
                    return;
                  }
                  onUpdateProject((p) => {
                    const keepManualOnly = (
                      rec?: Record<string, { sourceSceneId?: string } & Record<string, unknown>>
                    ) => {
                      if (!rec) return undefined;
                      const entries = Object.entries(rec).filter(
                        ([, v]) => v.sourceSceneId === 'manual'
                      );
                      return entries.length > 0 ? Object.fromEntries(entries) : undefined;
                    };
                    return {
                      ...p,
                      svgAssets: p.svgAssets
                        ? {
                            ...p.svgAssets,
                            characters: keepManualOnly(
                              p.svgAssets.characters as never
                            ) as typeof p.svgAssets.characters,
                            locations: keepManualOnly(
                              p.svgAssets.locations as never
                            ) as typeof p.svgAssets.locations,
                            props: keepManualOnly(
                              p.svgAssets.props as never
                            ) as typeof p.svgAssets.props,
                            motionSignature: undefined,
                          }
                        : undefined,
                      scenes: p.scenes.map((s) => ({
                        ...s,
                        svgCode: undefined,
                        animTracks: undefined,
                        sfxCues: undefined,
                        svgQa: undefined,
                        continuityWarnings: undefined,
                        status: s.imageUrl ? s.status : 'draft',
                        errorMessage: undefined,
                      })),
                    };
                  });
                  setPrevSvgBackup({});
                  onNotify(`Đã xóa toàn bộ SVG của ${svgCount} cảnh (giữ nguyên mẫu dán tay).`);
                }}
                className="w-full py-1.5 text-xs rounded-lg border border-[#fecdd3] bg-[#fff1f2] text-[#be123c] hover:bg-[#ffe4e6] flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-45"
                title="Xóa toàn bộ SVG của tất cả cảnh (giữ nguyên SVG mẫu tham chiếu & mẫu nhân vật dán tay)"
              >
                <Trash2 className="w-3.5 h-3.5" />
                Xóa toàn bộ SVG ({svgCount} cảnh)
              </button>
            );
          })()}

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
              <div className="space-y-1.5 pb-2 border-b border-[#f1f3f6]">
                <label className="text-[11px] font-semibold text-[#111827]">Phong cách vẽ (Art Style)</label>
                <select
                  value={project.artStyleId || 'ink-noir'}
                  onChange={(e) => {
                    const nextId = e.target.value as ArtStyleId;
                    const preset = getArtStylePreset(nextId);
                    const pal = getVideoColorPalette(preset.defaultPaletteId);
                    onUpdateProject((p) => ({
                      ...p,
                      artStyleId: preset.id,
                      styleBible: nextId === 'custom' ? p.styleBible : preset.defaultStyleBible,
                      filmGrain: preset.defaultFilmGrain,
                      colorPaletteId: nextId === 'custom' ? p.colorPaletteId : pal.id,
                      subtitleColor: nextId === 'custom' ? p.subtitleColor : pal.subtitleColor,
                      subtitleHighlightColor:
                        nextId === 'custom' ? p.subtitleHighlightColor : pal.subtitleHighlightColor,
                      subtitleStrokeColor:
                        nextId === 'custom' ? p.subtitleStrokeColor : pal.subtitleStrokeColor,
                      subtitleBgColor: nextId === 'custom' ? p.subtitleBgColor : pal.subtitleBgColor,
                      scenes:
                        nextId !== 'custom' && applyPaletteToScenes
                          ? p.scenes.map((sc, idx) => ({
                              ...sc,
                              accentColor: pal.sceneAccents[idx % pal.sceneAccents.length],
                            }))
                          : p.scenes,
                    }));
                    onNotify(`Đã đổi phong cách sang "${preset.name}"${nextId === 'custom' ? '' : ` & bảng màu "${pal.name}"`}.`);
                  }}
                  className="studio-input w-full px-2.5 py-1.5 text-xs"
                >
                  {ART_STYLE_PRESETS.map((st) => (
                    <option key={st.id} value={st.id}>
                      {st.name} — {st.mood}
                    </option>
                  ))}
                </select>
                <p className="text-[10px] text-[#6b7280]">
                  Áp dụng cho cả tạo kịch bản mới và vẽ SVG. Chọn &quot;Tự nhập&quot; để dùng mô tả riêng ở ô Khóa thiết kế bên dưới.
                </p>
              </div>

              {/* Reference Style SVG Format (shared with Kịch tab) */}
              <ReferenceSvgBox
                project={project}
                selectedScene={selectedScene}
                defaultOpen={true}
                onUpdateProject={onUpdateProject}
                onNotify={onNotify}
              />

              {/* Gemini Decision Automated Style QA settings (buttons moved to top & Timeline bar) */}
              <div className="rounded-lg border border-[#e5e7eb] bg-[#f8f9fb] p-2.5 space-y-2">
                <label className="flex items-center gap-1.5 text-[11px] font-semibold text-[#111827] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={Boolean(project.svgQaEnabled)}
                    onChange={(e) =>
                      onUpdateProject((p) => ({ ...p, svgQaEnabled: e.target.checked }))
                    }
                    className="accent-[#2563eb]"
                  />
                  <ShieldCheck className="w-3.5 h-3.5 text-[#2563eb]" />
                  Tự chấm khi vẽ xong (Gemini Decision)
                </label>

                <div className="grid grid-cols-2 gap-2 text-[10px]">
                  <label className="space-y-1 text-[#4b5563]">
                    <span className="flex items-center justify-between">
                      <span>Ngưỡng giữ</span>
                      <span className="font-mono font-semibold text-[#111827]">
                        {Math.round((project.svgQaThreshold ?? 0.7) * 100)}%
                      </span>
                    </span>
                    <input
                      type="range"
                      min={0.5}
                      max={0.9}
                      step={0.05}
                      value={project.svgQaThreshold ?? 0.7}
                      onChange={(e) =>
                        onUpdateProject((p) => ({ ...p, svgQaThreshold: Number(e.target.value) }))
                      }
                      className="custom-slider w-full bg-[#e5e7eb]"
                    />
                  </label>
                  <label className="space-y-1 text-[#4b5563]">
                    <span>Tự retry khi lệch</span>
                    <select
                      value={project.svgQaMaxRetries ?? 0}
                      onChange={(e) =>
                        onUpdateProject((p) => ({ ...p, svgQaMaxRetries: Number(e.target.value) }))
                      }
                      className="studio-input w-full px-2 py-1 text-[10px]"
                    >
                      <option value={0}>0 · Chỉ tick duyệt (khuyên dùng)</option>
                      <option value={1}>1 lần tự vẽ lại</option>
                      <option value={2}>2 lần tự vẽ lại</option>
                      <option value={3}>3 lần tự vẽ lại</option>
                    </select>
                  </label>
                </div>
                <p className="text-[10px] text-[#6b7280] leading-relaxed">
                  Dùng <code>gemini-decision-2</code> (0 output token, ~256 input token/ảnh). Mặc định <strong>chỉ gắn tick ✓ / ! dưới từng cảnh</strong> để bạn bấm Play duyệt trước rồi tự vẽ lại cảnh nào cần sửa (khi bấm vẽ lại, lý do lỗi QA sẽ tự được gửi kèm).
                </p>
              </div>

              <div className="flex items-center justify-between gap-2">
                <label className="text-[11px] font-semibold text-[#111827]">
                  Bộ màu chủ đạo ({VIDEO_COLOR_PALETTES.length} bảng màu)
                </label>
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
                providerConfig={providerConfig}
                modelId={project.canvasModel || modelItems[0]?.id}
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

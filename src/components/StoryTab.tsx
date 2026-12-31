'use client';

import { useState, useRef } from 'react';
import {
  Sparkles,
  FileText,
  Upload,
  Loader2,
  Wand2,
  Copy,
  Braces,
  RefreshCw,
  ChevronDown,
  ChevronUp,
  Plus,
} from 'lucide-react';
import {
  ACCENT_SWATCHES,
  ART_STYLE_PRESETS,
  CAMERA_MOTION_OPTIONS,
  createSceneId,
  getArtStylePreset,
  getVideoColorPalette,
  resolveBatchConfig,
  type ArtStyleId,
  type LlmProviderConfig,
  type SceneItem,
  type StoryModel,
  type StoryProject,
} from '@/types/project';
import { estimateDurationSec, parseJsonToScenes, parsePlainTextToScenes } from '@/lib/storyParser';
import { slugifyEntityId } from '@/lib/svgContinuity';
import type { EntityDefinition } from '@/types/project';
import { CastRegistryPanel, SceneEntityChips } from '@/components/CastManager';
import ReferenceSvgBox from '@/components/ReferenceSvgBox';
import {
  formatModelDisplayName,
  getProviderDisplayLabel,
  type AccountModelItem,
} from '@/lib/modelCatalog';

interface StoryTabProps {
  project: StoryProject;
  selectedScene: SceneItem | null;
  selectedSceneIndex: number;
  providerConfig: LlmProviderConfig;
  modelItems: AccountModelItem[];
  modelsLoading: boolean;
  onRefreshModels: () => void;
  onOpenSettings: () => void;
  onUpdateProject: (updater: (prev: StoryProject) => StoryProject) => void;
  onAddScene: () => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

const SAMPLE_JSON_FORMAT = `{
  "title": "Tiêu đề video",
  "cast": [
    {
      "id": "nam-con",
      "label": "Nam (nhân vật chính)",
      "aliases": ["nam", "tôi"],
      "visualDesc": "Nam 24 tuổi, tóc đen ngắn hơi rối, áo thun trắng"
    }
  ],
  "locationCatalog": [
    {
      "id": "apartment-living",
      "label": "Phòng khách căn hộ",
      "visualDesc": "Cửa chính gỗ bên trái, cửa phòng ngủ hẹp bên phải, đồng hồ treo tường"
    }
  ],
  "propCatalog": [
    {
      "id": "smartphone",
      "label": "Điện thoại",
      "visualDesc": "Điện thoại phát sáng xanh chiếu lên mặt"
    }
  ],
  "scenes": [
    {
      "title": "Mở đầu",
      "narration": "Lời đọc tiếng Việt cho cảnh 1.",
      "caption": "Phụ đề ngắn gọn cảnh 1.",
      "visualPrompt": "Dark manga Ink-Noir establishing shot...",
      "characterIds": ["nam-con"],
      "locationKey": "apartment-living",
      "propIds": ["smartphone"],
      "cameraMotion": "zoom-in",
      "weatherEffect": "rain",
      "subjectAction": "idle",
      "accentColor": "#ffd45a",
      "durationSec": 5.5
    },
    {
      "title": "Cảnh không người",
      "narration": "Hành lang vắng không có ai.",
      "caption": "Hành lang trống trơn.",
      "visualPrompt": "Empty dark corridor POV...",
      "characterIds": [],
      "locationKey": "corridor-peephole",
      "propIds": [],
      "cameraMotion": "static",
      "weatherEffect": "fog",
      "subjectAction": "static",
      "accentColor": "#38bdf8",
      "durationSec": 5
    }
  ]
}`;

export default function StoryTab({
  project,
  selectedScene,
  selectedSceneIndex,
  providerConfig,
  modelItems,
  modelsLoading,
  onRefreshModels,
  onOpenSettings,
  onUpdateProject,
  onAddScene,
  onNotify,
}: StoryTabProps) {
  const [showGenerator, setShowGenerator] = useState(false);
  const [rawInput, setRawInput] = useState('');
  const [sceneCount, setSceneCount] = useState(5);
  const [loading, setLoading] = useState(false);
  const [chunkProgress, setChunkProgress] = useState('');
  const [showJsonGuide, setShowJsonGuide] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const providerLabel = getProviderDisplayLabel(providerConfig);
  const validIds = new Set(modelItems.map((m) => m.id));
  const batchCfg = resolveBatchConfig(providerConfig.batchConfig);

  const updateSelectedScene = (patch: Partial<SceneItem>) => {
    if (!selectedScene) return;
    onUpdateProject((p) => ({
      ...p,
      scenes: p.scenes.map((sc) => (sc.id === selectedScene.id ? { ...sc, ...patch } : sc)),
    }));
  };

  const handleParsePlain = () => {
    const trimmed = rawInput.trim();
    if (!trimmed) {
      onNotify('Hãy dán nội dung cốt truyện trước.', 'err');
      return;
    }

    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        const result = parseJsonToScenes(trimmed, project.artStyleId);
        onUpdateProject((p) => ({
          ...p,
          title: result.title || p.title,
          styleBible: result.styleBible || p.styleBible,
          aspectRatio: result.aspectRatio || p.aspectRatio,
          svgAssets: result.svgAssetsMeta
            ? {
                ...p.svgAssets,
                ...result.svgAssetsMeta,
                promptCharBudget: p.svgAssets?.promptCharBudget,
              }
            : p.svgAssets,
          scenes: result.scenes,
        }));
        setShowGenerator(false);
        const metaNote = result.svgAssetsMeta
          ? ` · ${result.svgAssetsMeta.cast?.length || 0} NV · ${result.svgAssetsMeta.locationCatalog?.length || 0} nơi · ${result.svgAssetsMeta.propCatalog?.length || 0} đạo cụ`
          : '';
        onNotify(`Đã nạp ${result.scenes.length} cảnh${metaNote} từ JSON.`);
        return;
      } catch (err) {
        onNotify(err instanceof Error ? `JSON lỗi: ${err.message}` : 'JSON chưa hợp lệ.', 'err');
        return;
      }
    }

    const scenes = parsePlainTextToScenes(trimmed, project.artStyleId);
    if (!scenes.length) {
      onNotify('Không tìm thấy đoạn văn hợp lệ.', 'err');
      return;
    }
    onUpdateProject((p) => ({ ...p, scenes }));
    setShowGenerator(false);
    onNotify(`Đã tách ${scenes.length} cảnh (0 token).`);
  };

  const handleAiStory = async (apiMode: 'generate' | 'split') => {
    if (!rawInput.trim()) {
      onNotify('Hãy nhập ý tưởng hoặc dán cốt truyện.', 'err');
      return;
    }
    setLoading(true);
    setChunkProgress('');
    try {
      const targetTotal = Math.max(2, Math.min(24, sceneCount));
      const chunkSize =
        batchCfg.storyScenesPerChunk > 0 && targetTotal > batchCfg.storyScenesPerChunk
          ? batchCfg.storyScenesPerChunk
          : targetTotal;
      const totalChunks = Math.ceil(targetTotal / chunkSize);

      const collectedRaw: Array<Record<string, unknown>> = [];
      const mergeCatalog = (target: EntityDefinition[], incoming: unknown) => {
        if (!Array.isArray(incoming)) return;
        const seen = new Set(target.map((e) => e.id));
        for (const raw of incoming) {
          if (!raw || typeof raw !== 'object') continue;
          const obj = raw as Record<string, unknown>;
          const label = String(obj.label ?? obj.name ?? obj.id ?? '').trim();
          const id = slugifyEntityId(String(obj.id ?? label));
          if (!id || seen.has(id)) continue;
          seen.add(id);
          target.push({
            id,
            label: label || id,
            aliases: Array.isArray(obj.aliases)
              ? obj.aliases.map((a) => String(a || '').trim()).filter(Boolean)
              : undefined,
            visualDesc: String(obj.visualDesc ?? obj.description ?? '').trim(),
          });
        }
      };
      const mergedCast: EntityDefinition[] = (project.svgAssets?.cast || []).map((c) => ({ ...c }));
      const mergedLocations: EntityDefinition[] = (project.svgAssets?.locationCatalog || []).map((l) => ({ ...l }));
      const mergedProps: EntityDefinition[] = (project.svgAssets?.propCatalog || []).map((p) => ({ ...p }));
      let resolvedTitle = '';
      let modelUsed = '';

      for (let ci = 0; ci < totalChunks; ci++) {
        const startIdx = ci * chunkSize + 1;
        const thisCount = Math.min(chunkSize, targetTotal - ci * chunkSize);
        if (totalChunks > 1) {
          setChunkProgress(
            `Đang chạy chunk ${ci + 1}/${totalChunks} (cảnh #${startIdx}–#${startIdx + thisCount - 1})...`
          );
        }

        const previousContext =
          collectedRaw.length > 0
            ? collectedRaw
                .slice(-2)
                .map((s, i) => {
                  const sceneNo = collectedRaw.length - Math.min(2, collectedRaw.length) + i + 1;
                  return `- Cảnh #${sceneNo} (${String(s.title || '')})\n  Lời đọc đã chốt: ${String(s.narration || '').trim()}\n  Hình/địa điểm: ${String(s.visualPrompt || '').trim().slice(0, 360)}`;
                })
                .join('\n')
            : '';

        const res = await fetch('/api/story', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            mode: apiMode,
            model: project.storyModel || modelItems[0]?.id,
            provider: providerConfig,
            input: rawInput,
            sceneCount: thisCount,
            startSceneIndex: startIdx,
            totalScenes: targetTotal,
            previousContext,
            entityCatalog:
              mergedCast.length > 0 || mergedLocations.length > 0
                ? { cast: mergedCast, locationCatalog: mergedLocations, propCatalog: mergedProps }
                : undefined,
            aspectRatio: project.aspectRatio,
            artStyleId: project.artStyleId || 'ink-noir',
            colorPaletteId: project.colorPaletteId,
            styleBible: project.styleBible || '',
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Lỗi tạo kịch bản.');

        if (!resolvedTitle && data.title) resolvedTitle = String(data.title);
        if (data.model) modelUsed = String(data.model);
        mergeCatalog(mergedCast, data.cast);
        mergeCatalog(mergedLocations, data.locationCatalog);
        mergeCatalog(mergedProps, data.propCatalog);
        if (Array.isArray(data.scenes)) {
          // Never accept more scenes than this chunk requested; extra items often mean the model restarted the story.
          collectedRaw.push(...(data.scenes as Array<Record<string, unknown>>).slice(0, thisCount));
        }

        if (ci < totalChunks - 1 && batchCfg.delayBetweenChunksSec > 0) {
          await new Promise((r) => setTimeout(r, Math.min(batchCfg.delayBetweenChunksSec, 5) * 1000));
        }
      }

      // Remove obvious repeated narration before it can be sent to TTS.
      const seenNarration = new Set<string>();
      const uniqueRaw = collectedRaw.filter((s) => {
        const key = String(s.narration || '')
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLocaleLowerCase('vi-VN')
          .replace(/[^a-z0-9]+/g, ' ')
          .trim();
        if (key.length >= 24 && seenNarration.has(key)) return false;
        if (key.length >= 24) seenNarration.add(key);
        return true;
      });
      if (uniqueRaw.length !== targetTotal) {
        throw new Error(
          `Kịch bản trả về ${uniqueRaw.length}/${targetTotal} cảnh sau khi loại cảnh lặp. Chưa lưu để tránh lời đọc bị lặp/lệch; hãy tạo lại kịch bản hoặc giảm số cảnh mỗi chunk.`
        );
      }

      const scenes: SceneItem[] = uniqueRaw.map((s, idx) => ({
        id: createSceneId(),
        order: idx + 1,
        title: String(s.title || `Cảnh ${idx + 1}`),
        narration: String(s.narration || ''),
        caption: String(s.caption || s.narration || ''),
        visualPrompt: String(s.visualPrompt || ''),
        characterIds: Array.isArray(s.characterIds)
          ? Array.from(new Set((s.characterIds as unknown[]).map((x) => slugifyEntityId(String(x || ''))).filter(Boolean)))
          : undefined,
        locationKey:
          typeof s.locationKey === 'string' && s.locationKey.trim()
            ? slugifyEntityId(s.locationKey)
            : undefined,
        propIds: Array.isArray(s.propIds)
          ? Array.from(new Set((s.propIds as unknown[]).map((x) => slugifyEntityId(String(x || ''))).filter(Boolean)))
          : undefined,
        cameraMotion: (['zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'static'].includes(String(s.cameraMotion))
          ? String(s.cameraMotion)
          : 'zoom-in') as SceneItem['cameraMotion'],
        weatherEffect: (['none', 'rain', 'fog', 'embers', 'snow', 'stars'].includes(String(s.weatherEffect))
          ? String(s.weatherEffect)
          : 'none') as SceneItem['weatherEffect'],
        accentColor:
          typeof s.accentColor === 'string' && s.accentColor.startsWith('#')
            ? s.accentColor
            : ACCENT_SWATCHES[idx % ACCENT_SWATCHES.length],
        durationSec:
          Number(s.durationSec) > 0 ? Number(s.durationSec) : estimateDurationSec(String(s.narration || '')),
        status: 'draft',
      }));

      onUpdateProject((p) => ({
        ...p,
        title: resolvedTitle || p.title,
        svgAssets:
          mergedCast.length > 0 || mergedLocations.length > 0 || mergedProps.length > 0
            ? {
                cast: mergedCast.length > 0 ? mergedCast : undefined,
                locationCatalog: mergedLocations.length > 0 ? mergedLocations : undefined,
                propCatalog: mergedProps.length > 0 ? mergedProps : undefined,
                promptCharBudget: p.svgAssets?.promptCharBudget,
              }
            : p.svgAssets,
        scenes,
      }));
      setShowGenerator(false);
      onNotify(
        `${providerLabel} (${modelUsed || project.storyModel}) đã tạo ${scenes.length} cảnh${
          totalChunks > 1 ? ` qua ${totalChunks} chunk` : ''
        }.`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi gọi Story API.', 'err');
    } finally {
      setLoading(false);
      setChunkProgress('');
    }
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (file.name.endsWith('.json')) {
        const result = parseJsonToScenes(text, project.artStyleId);
        onUpdateProject((p) => ({
          ...p,
          title: result.title || p.title,
          styleBible: result.styleBible || p.styleBible,
          aspectRatio: result.aspectRatio || p.aspectRatio,
          svgAssets: result.svgAssetsMeta
            ? {
                ...p.svgAssets,
                ...result.svgAssetsMeta,
                promptCharBudget: p.svgAssets?.promptCharBudget,
              }
            : p.svgAssets,
          scenes: result.scenes,
        }));
        setShowGenerator(false);
        const metaNote = result.svgAssetsMeta
          ? ` · ${result.svgAssetsMeta.cast?.length || 0} NV · ${result.svgAssetsMeta.locationCatalog?.length || 0} nơi · ${result.svgAssetsMeta.propCatalog?.length || 0} đạo cụ`
          : '';
        onNotify(`Đã import ${result.scenes.length} cảnh${metaNote} từ JSON.`);
      } else {
        setRawInput(text);
        const scenes = parsePlainTextToScenes(text, project.artStyleId);
        if (scenes.length) {
          onUpdateProject((p) => ({ ...p, scenes }));
          setShowGenerator(false);
          onNotify(`Đã import ${scenes.length} cảnh từ file.`);
        }
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Không đọc được file.', 'err');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="space-y-4">
      {/* 1. Collapsible AI Script Generator / Importer */}
      <div className="studio-panel overflow-hidden">
        <button
          type="button"
          onClick={() => setShowGenerator((v) => !v)}
          className="w-full px-3.5 py-2.5 flex items-center justify-between text-xs font-semibold text-[#111827] hover:bg-[#f1f3f6] cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Sparkles className="w-3.5 h-3.5 text-[#2563eb]" />
            Tạo / Nhập kịch bản mới ({providerLabel})
          </span>
          {showGenerator ? (
            <ChevronUp className="w-4 h-4 text-[#6b7280]" />
          ) : (
            <ChevronDown className="w-4 h-4 text-[#6b7280]" />
          )}
        </button>

        {showGenerator && (
          <div className="px-3.5 pb-3.5 pt-2.5 border-t border-[#e5e7eb] space-y-3 bg-white">
            {/* Model picker strip */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={onOpenSettings}
                className="px-2 py-1.5 rounded-md bg-[#eff6ff] border border-[#bfdbfe] text-[11px] font-semibold text-[#1d4ed8] hover:bg-[#dbeafe] cursor-pointer shrink-0"
              >
                {providerLabel}
              </button>
              <select
                value={validIds.has(project.storyModel) ? project.storyModel : '__custom__'}
                onChange={(e) => {
                  if (e.target.value !== '__custom__') {
                    onUpdateProject((p) => ({ ...p, storyModel: e.target.value as StoryModel }));
                  }
                }}
                className="studio-input flex-1 min-w-0 px-2.5 py-1.5 text-xs"
              >
                {!validIds.has(project.storyModel) && (
                  <option value="__custom__">{project.storyModel}</option>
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
                className="p-1.5 rounded-md border border-[#e5e7eb] bg-[#f8f9fb] text-[#4b5563] hover:text-[#111827] cursor-pointer"
                title="Đồng bộ model mới nhất"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${modelsLoading ? 'animate-spin' : ''}`} />
              </button>
            </div>

            <div className="space-y-1">
              <label className="text-[11px] font-medium text-[#4b5563]">Phong cách vẽ</label>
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
                  }));
                  onNotify(`Đã chuyển phong cách sang "${preset.name}".`);
                }}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              >
                {ART_STYLE_PRESETS.map((st) => (
                  <option key={st.id} value={st.id}>
                    {st.name} — {st.mood}
                  </option>
                ))}
              </select>
            </div>

            <textarea
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              rows={4}
              placeholder="Nhập ý tưởng câu chuyện, dán kịch bản nhiều đoạn, hoặc dán thẳng JSON..."
              className="studio-input w-full p-2.5 text-xs placeholder:text-[#9ca3af] resize-y"
            />

            <div className="flex items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <label className="flex items-center gap-1.5 text-[#4b5563] font-medium">
                  Số cảnh
                  <input
                    type="number"
                    min={2}
                    max={24}
                    value={sceneCount}
                    onChange={(e) => setSceneCount(Number(e.target.value) || 5)}
                    className="studio-input w-14 px-2 py-1 text-xs font-mono text-center"
                  />
                </label>
                {batchCfg.storyScenesPerChunk > 0 && sceneCount > batchCfg.storyScenesPerChunk && (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="px-2 py-0.5 rounded-full bg-[#eff6ff] border border-[#bfdbfe] text-[10px] font-medium text-[#1d4ed8] cursor-pointer"
                    title="Đổi kích thước chunk trong Cài đặt"
                  >
                    {Math.ceil(sceneCount / batchCfg.storyScenesPerChunk)} chunk ({batchCfg.storyScenesPerChunk}/lần)
                  </button>
                )}
              </div>

              <div className="flex items-center gap-1.5">
                <input
                  ref={fileRef}
                  type="file"
                  accept=".txt,.md,.json"
                  onChange={handleImportFile}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileRef.current?.click()}
                  className="studio-btn-secondary px-2.5 py-1 text-[11px] flex items-center gap-1 cursor-pointer"
                >
                  <Upload className="w-3 h-3" /> File
                </button>
                <button
                  type="button"
                  onClick={() => setShowJsonGuide((v) => !v)}
                  className="studio-btn-secondary px-2 py-1 text-[11px] flex items-center gap-1 cursor-pointer"
                  title="Xem mẫu JSON"
                >
                  <Braces className="w-3 h-3" /> JSON
                </button>
              </div>
            </div>

            {showJsonGuide && (
              <div className="rounded-lg bg-[#f8f9fb] border border-[#e5e7eb] p-2.5 space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-medium text-[#4b5563]">Mẫu JSON import</span>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(SAMPLE_JSON_FORMAT);
                      onNotify('Đã copy mẫu JSON.');
                    }}
                    className="text-[11px] font-medium text-[#2563eb] flex items-center gap-1 cursor-pointer"
                  >
                    <Copy className="w-3 h-3" /> Copy
                  </button>
                </div>
                <pre className="text-[11px] font-mono text-[#374151] overflow-x-auto leading-relaxed">
                  {SAMPLE_JSON_FORMAT}
                </pre>
              </div>
            )}

            {chunkProgress && (
              <div className="rounded-lg bg-[#eff6ff] border border-[#bfdbfe] px-2.5 py-1.5 text-[11px] text-[#1d4ed8] flex items-center gap-1.5">
                <Loader2 className="w-3 h-3 animate-spin shrink-0" />
                <span>{chunkProgress}</span>
              </div>
            )}

            <div className="grid grid-cols-3 gap-1.5">
              <button
                type="button"
                onClick={handleParsePlain}
                className="studio-btn-secondary py-1.5 text-[11px] flex items-center justify-center gap-1 cursor-pointer"
              >
                <FileText className="w-3 h-3" /> Tách nhanh
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleAiStory('split')}
                className="studio-btn-secondary py-1.5 text-[11px] flex items-center justify-center gap-1 cursor-pointer"
              >
                {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Wand2 className="w-3 h-3" />}
                AI chia cảnh
              </button>
              <button
                type="button"
                disabled={loading}
                onClick={() => handleAiStory('generate')}
                className="studio-btn-primary py-1.5 text-[11px] flex items-center justify-center gap-1 cursor-pointer"
              >
                {loading ? <Loader2 className="w-3 h-3 animate-spin" /> : <Sparkles className="w-3 h-3" />}
                AI viết mới
              </button>
            </div>
          </div>
        )}
      </div>

      {/* 1.4 Reference Style SVG Format (always visible in Kịch tab) */}
      <ReferenceSvgBox
        project={project}
        selectedScene={selectedScene}
        defaultOpen={true}
        onUpdateProject={onUpdateProject}
        onNotify={onNotify}
      />

      {/* 1.5 Cast, Locations & Props Setup (usable from start or midway) */}
      <CastRegistryPanel
        project={project}
        providerConfig={providerConfig}
        modelId={project.canvasModel || modelItems[0]?.id}
        onUpdateProject={onUpdateProject}
        onNotify={onNotify}
      />

      {/* 2. FOCUSED SELECTED SCENE EDITOR */}
      {selectedScene ? (
        <div className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-medium text-[#4b5563]">
              Tiêu đề cảnh #{String(selectedSceneIndex + 1).padStart(2, '0')}
            </label>
            <input
              value={selectedScene.title}
              onChange={(e) => updateSelectedScene({ title: e.target.value })}
              className="studio-input w-full px-3 py-2 text-[13px] font-medium"
            />
          </div>

          <div className="rounded-lg bg-white border border-[#e5e7eb] p-2.5">
            <SceneEntityChips
              project={project}
              scene={selectedScene}
              onUpdateScene={updateSelectedScene}
            />
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-[#4b5563]">Lời đọc (Voiceover)</label>
              <span className="text-[11px] font-mono tabular-nums text-[#6b7280]">
                {selectedScene.narration.trim().split(/\s+/).filter(Boolean).length} từ
              </span>
            </div>
            <textarea
              rows={5}
              value={selectedScene.narration}
              onChange={(e) => {
                const val = e.target.value;
                updateSelectedScene({
                  narration: val,
                  caption: selectedScene.caption === selectedScene.narration ? val : selectedScene.caption,
                  durationSec: selectedScene.audioDurationSec || estimateDurationSec(val),
                });
              }}
              className="studio-input w-full p-3 text-[13px] leading-relaxed resize-y"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#4b5563]">Chuyển động camera</label>
              <select
                value={selectedScene.cameraMotion}
                onChange={(e) =>
                  updateSelectedScene({ cameraMotion: e.target.value as SceneItem['cameraMotion'] })
                }
                className="studio-input w-full px-2.5 py-2 text-xs"
              >
                {CAMERA_MOTION_OPTIONS.map((m) => (
                  <option key={m.id} value={m.id}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="block text-xs font-medium text-[#4b5563]">
                Thời lượng (s){selectedScene.audioDurationSec ? ' · audio' : ''}
              </label>
              <input
                type="number"
                step="0.5"
                min="2"
                max="120"
                value={Number((selectedScene.audioDurationSec || selectedScene.durationSec).toFixed(1))}
                onChange={(e) =>
                  updateSelectedScene({ durationSec: Math.max(2, Number(e.target.value) || 5) })
                }
                className="studio-input w-full px-2.5 py-2 text-xs font-mono tabular-nums"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <div className="flex items-center justify-between">
              <label className="block text-xs font-medium text-[#4b5563]">
                Màu nhấn cảnh · {getVideoColorPalette(project.colorPaletteId).name}
              </label>
              <span className="font-mono text-[10px] text-[#6b7280] uppercase">{selectedScene.accentColor}</span>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {Array.from(
                new Set([
                  ...getVideoColorPalette(project.colorPaletteId).sceneAccents,
                  ...ACCENT_SWATCHES,
                ])
              ).map((hex) => (
                <button
                  key={hex}
                  type="button"
                  onClick={() => updateSelectedScene({ accentColor: hex })}
                  className={`w-6 h-6 rounded-full border-2 transition cursor-pointer ${
                    selectedScene.accentColor?.toLowerCase() === hex.toLowerCase()
                      ? 'border-[#111827] scale-110 shadow-xs'
                      : 'border-black/10 opacity-85 hover:opacity-100'
                  }`}
                  style={{ backgroundColor: hex }}
                  title={hex}
                />
              ))}
              <input
                type="color"
                value={selectedScene.accentColor || '#ffd45a'}
                onChange={(e) => updateSelectedScene({ accentColor: e.target.value })}
                className="w-6 h-6 rounded-full bg-transparent border border-[#d1d5db] cursor-pointer"
                title="Chọn màu tùy ý"
              />
            </div>
          </div>
        </div>
      ) : (
        <div className="studio-panel p-6 text-center space-y-3">
          <p className="text-xs text-[#6b7280]">Chưa có cảnh nào trong dự án.</p>
          <button
            onClick={onAddScene}
            className="studio-btn-primary px-4 py-2 text-xs inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Plus className="w-3.5 h-3.5" /> Thêm cảnh đầu tiên
          </button>
        </div>
      )}
    </div>
  );
}

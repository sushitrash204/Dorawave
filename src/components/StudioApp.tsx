'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FolderKanban,
  BookOpenText,
  Mic,
  Code2,
  Download,
  Settings,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  Rewind,
  FastForward,
  Plus,
  Trash2,
  Volume2,
  Music2,
  Sparkles,
  Loader2,
  Square,
  ChevronLeft,
  ChevronRight,
  X,
  CheckCircle2,
  SlidersHorizontal,
  Upload,
  Sun,
  Moon,
  ShieldCheck,
} from 'lucide-react';
import {
  ACCENT_SWATCHES,
  ASPECT_DIMENSIONS,
  DEFAULT_PROVIDER_CONFIG,
  createSceneId,
  getArtStylePreset,
  getTotalDuration,
  getVideoColorPalette,
  SCENE_GAP_SEC,
  type AspectRatio,
  type LlmProviderConfig,
  type SceneItem,
  type StoryProject,
} from '@/types/project';
import { createDefaultProject } from '@/lib/defaultProject';
import { abortableSleep, runChunkedSvgGeneration } from '@/lib/svgBatchRunner';
import { evaluateSvgWithGeminiDecision, renderSvgToPngBase64 } from '@/lib/svgRaster';
import {
  getFallbackModelsForProvider,
  getProviderCacheKey,
  getProviderDisplayLabel,
  type AccountModelItem,
} from '@/lib/modelCatalog';
import CanvasPreview, { type CanvasPreviewHandle, type ExportVideoFormat } from '@/components/CanvasPreview';
import StoryTab from '@/components/StoryTab';
import VoiceTab from '@/components/VoiceTab';
import VisualsTab from '@/components/VisualsTab';
import ExportTab from '@/components/ExportTab';
import SettingsTab from '@/components/SettingsTab';
import HomeHub, { type StarterTemplateId } from '@/components/HomeHub';

const STORAGE_KEY = 'dorawave_video_projects_v2';
const API_KEY_STORAGE = 'dorawave_custom_gemini_key';
const PROVIDER_STORAGE = 'dorawave_llm_provider_v1';
const ACCOUNT_MODELS_STORAGE = 'dorawave_account_models_v2';
const TTS_PREFS_STORAGE = 'dorawave_tts_prefs_v1';
const THEME_STORAGE = 'dorawave_theme_v1';

type InspectorMode = 'story' | 'visuals' | 'voice' | 'export';

interface CachedModelEntry {
  items: AccountModelItem[];
  source: 'account' | 'live-catalog' | 'fallback';
  accountLabel?: string;
  syncedAt?: string;
}

function formatTime(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const rem = s % 60;
  return `${m}:${String(rem).padStart(2, '0')}`;
}

const RAIL_ITEMS: { id: InspectorMode; label: string; icon: typeof BookOpenText }[] = [
  { id: 'story', label: 'Kịch bản', icon: BookOpenText },
  { id: 'visuals', label: 'Hình & SVG', icon: Code2 },
  { id: 'voice', label: 'Giọng & Nhạc', icon: Mic },
  { id: 'export', label: 'Xuất video', icon: Download },
];

export default function StudioApp() {
  const [projects, setProjects] = useState<StoryProject[]>(() => [createDefaultProject()]);
  const [activeId, setActiveId] = useState<string>('proj_demo_haidang');
  const [activeView, setActiveView] = useState<'home' | 'studio'>('home');
  const [theme, setTheme] = useState<'dark' | 'light'>('dark');
  const [inspectorMode, setInspectorMode] = useState<InspectorMode>('story');
  const [selectedSceneId, setSelectedSceneId] = useState<string>('');
  const [showSettingsDrawer, setShowSettingsDrawer] = useState(false);
  const [showProjectsModal, setShowProjectsModal] = useState(false);

  const [isPlaying, setIsPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackRate, setPlaybackRate] = useState<number>(1);
  const [customApiKey, setCustomApiKey] = useState('');
  const [providerConfig, setProviderConfig] = useState<LlmProviderConfig>(DEFAULT_PROVIDER_CONFIG);
  const [modelCache, setModelCache] = useState<Record<string, CachedModelEntry>>({});
  const [modelsLoading, setModelsLoading] = useState(false);

  const [toast, setToast] = useState<{ msg: string; tone: 'ok' | 'err' } | null>(null);
  const [isExporting, setIsExporting] = useState(false);
  const [exportPct, setExportPct] = useState(0);
  const [exportStatus, setExportStatus] = useState('');
  const [autoRunning, setAutoRunning] = useState(false);
  const [autoStatus, setAutoStatus] = useState('');
  const [qaAllRunning, setQaAllRunning] = useState(false);
  const [qaAllProgress, setQaAllProgress] = useState('');

  const stopAutoRef = useRef(false);
  const autoAbortRef = useRef<AbortController | null>(null);
  const canvasRef = useRef<CanvasPreviewHandle | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const hydratedRef = useRef(false);
  const modelsReqSeqRef = useRef(0);
  const importBackupRef = useRef<HTMLInputElement | null>(null);
  const diskSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const diskReadyRef = useRef(false);

  const notify = useCallback((msg: string, tone: 'ok' | 'err' = 'ok') => {
    setToast({ msg, tone });
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 3500);
  }, []);

  // Hydrate theme preference and keep <html data-theme="..."> synced
  useEffect(() => {
    try {
      const savedTheme = localStorage.getItem(THEME_STORAGE);
      if (savedTheme === 'light' || savedTheme === 'dark') {
        setTheme(savedTheme);
      }
    } catch {}
  }, []);

  useEffect(() => {
    if (typeof document !== 'undefined') {
      document.documentElement.setAttribute('data-theme', theme);
    }
    try {
      localStorage.setItem(THEME_STORAGE, theme);
    } catch {}
  }, [theme]);

  const toggleTheme = useCallback(() => {
    setTheme((prev) => (prev === 'dark' ? 'light' : 'dark'));
  }, []);

  // Hydrate projects from unlimited disk storage (/api/projects), auto-migrating legacy localStorage once
  useEffect(() => {
    let cancelled = false;
    const hydrate = async () => {
      let savedTtsPrefs: { ttsModel?: string; voiceName?: string; voiceStyle?: string } | null = null;
      try {
        const rawTts = localStorage.getItem(TTS_PREFS_STORAGE);
        if (rawTts) savedTtsPrefs = JSON.parse(rawTts);
      } catch {}
      try {
        const savedKey = localStorage.getItem(API_KEY_STORAGE);
        if (savedKey) setCustomApiKey(savedKey);
        const savedProvider = localStorage.getItem(PROVIDER_STORAGE);
        if (savedProvider) {
          const p = JSON.parse(savedProvider) as LlmProviderConfig;
          if (p && p.protocol) setProviderConfig(p);
        }
        const savedModels = localStorage.getItem(ACCOUNT_MODELS_STORAGE);
        if (savedModels) {
          const parsedModels = JSON.parse(savedModels) as Record<string, CachedModelEntry>;
          if (parsedModels && typeof parsedModels === 'object') {
            setModelCache(parsedModels);
          }
        }
      } catch {}

      const applyTtsPrefs = (list: StoryProject[]) =>
        savedTtsPrefs?.ttsModel
          ? list.map((p, idx) =>
              idx === 0
                ? {
                    ...p,
                    ttsModel: savedTtsPrefs!.ttsModel || p.ttsModel,
                    voiceName: (savedTtsPrefs!.voiceName as StoryProject['voiceName']) || p.voiceName,
                    voiceStyle:
                      typeof savedTtsPrefs!.voiceStyle === 'string'
                        ? savedTtsPrefs!.voiceStyle
                        : p.voiceStyle,
                  }
                : p
            )
          : list;

      const urlParams =
        typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : null;
      const requestedView = urlParams?.get('view') === 'studio' ? 'studio' : 'home';
      const requestedProjectId = urlParams?.get('project') || '';

      const selectInitialProject = (list: StoryProject[]) => {
        const hit = requestedProjectId ? list.find((p) => p.id === requestedProjectId) : null;
        setActiveId(hit ? hit.id : list[0].id);
        setActiveView(requestedView);
      };

      try {
        const res = await fetch('/api/projects');
        const data = await res.json();
        const diskProjects = Array.isArray(data?.projects) ? (data.projects as StoryProject[]) : [];

        if (!cancelled && diskProjects.length > 0) {
          const restored = applyTtsPrefs(diskProjects);
          setProjects(restored);
          selectInitialProject(restored);
          diskReadyRef.current = true;
          hydratedRef.current = true;
          return;
        }

        // Disk empty -> auto-migrate legacy localStorage projects once
        const savedLocal = localStorage.getItem(STORAGE_KEY);
        if (savedLocal) {
          const parsed = JSON.parse(savedLocal) as StoryProject[];
          if (Array.isArray(parsed) && parsed.length > 0) {
            const restored = applyTtsPrefs(parsed);
            await fetch('/api/projects', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ projects: restored }),
            }).catch(() => {});
            if (!cancelled) {
              setProjects(restored);
              selectInitialProject(restored);
              notify(`Đã tự động chuyển ${restored.length} dự án sang lưu ổ cứng (data/projects)!`);
            }
          }
        }
      } catch {
        // Fallback to localStorage if API temporarily unreachable
        try {
          const savedLocal = localStorage.getItem(STORAGE_KEY);
          if (savedLocal) {
            const parsed = JSON.parse(savedLocal) as StoryProject[];
            if (Array.isArray(parsed) && parsed.length > 0 && !cancelled) {
              const restored = applyTtsPrefs(parsed);
              setProjects(restored);
              selectInitialProject(restored);
            }
          }
        } catch {}
      } finally {
        if (!cancelled) {
          diskReadyRef.current = true;
          hydratedRef.current = true;
        }
      }
    };
    void hydrate();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Close drawers on Escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setShowSettingsDrawer(false);
        setShowProjectsModal(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Persist active project to unlimited disk storage (/api/projects) + tiny TTS prefs key
  useEffect(() => {
    if (!hydratedRef.current || !diskReadyRef.current) return;
    const activeProj = projects.find((p) => p.id === activeId) || projects[0];
    if (!activeProj) return;

    try {
      localStorage.setItem(
        TTS_PREFS_STORAGE,
        JSON.stringify({
          ttsModel: activeProj.ttsModel,
          voiceName: activeProj.voiceName,
          voiceStyle: activeProj.voiceStyle || '',
        })
      );
    } catch {}

    if (diskSaveTimerRef.current) clearTimeout(diskSaveTimerRef.current);
    diskSaveTimerRef.current = setTimeout(async () => {
      try {
        const res = await fetch('/api/projects', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ project: activeProj }),
        });
        const data = await res.json();
        const rewrites = data?.audioRewrites as Record<string, string> | undefined;
        if (rewrites && Object.keys(rewrites).length > 0) {
          // Replace heavy base64 data URLs with lightweight disk audio URLs in state
          setProjects((prev) =>
            prev.map((p) =>
              p.id === activeProj.id
                ? {
                    ...p,
                    scenes: p.scenes.map((s) =>
                      rewrites[s.id] ? { ...s, audioUrl: rewrites[s.id] } : s
                    ),
                  }
                : p
            )
          );
        }
      } catch {
        // silently ignore transient save error; next edit will retry
      }
    }, 600);

    return () => {
      if (diskSaveTimerRef.current) clearTimeout(diskSaveTimerRef.current);
    };
  }, [projects, activeId]);

  const project = projects.find((p) => p.id === activeId) || projects[0];
  const totalDuration = getTotalDuration(project.scenes);

  const updateActiveProject = useCallback(
    (updater: (prev: StoryProject) => StoryProject) => {
      setProjects((prev) =>
        prev.map((p) =>
          p.id === project.id ? { ...updater(p), updatedAt: new Date().toISOString() } : p
        )
      );
    },
    [project.id]
  );

  // Scene timings for filmstrip timeline & playhead sync
  const sceneTimings = useMemo(() => {
    let cursor = 0;
    return project.scenes.map((scene, index) => {
      const duration = Math.max(1, scene.audioDurationSec || scene.durationSec || 5);
      const start = cursor;
      const end = cursor + duration + (index < project.scenes.length - 1 ? SCENE_GAP_SEC : 0);
      cursor = end;
      return { scene, index, start, end, duration };
    });
  }, [project.scenes]);

  // Keep selectedSceneId valid
  const selectedSceneIndex = useMemo(() => {
    if (project.scenes.length === 0) return -1;
    const idx = project.scenes.findIndex((s) => s.id === selectedSceneId);
    return idx >= 0 ? idx : 0;
  }, [project.scenes, selectedSceneId]);

  const selectedScene: SceneItem | null =
    selectedSceneIndex >= 0 ? project.scenes[selectedSceneIndex] : null;

  // Sync playhead -> selected scene when playing
  const playingSceneIndex = useMemo(() => {
    if (sceneTimings.length === 0) return -1;
    const found = sceneTimings.find((t) => currentTime >= t.start && currentTime < t.end);
    return found ? found.index : sceneTimings.length - 1;
  }, [currentTime, sceneTimings]);

  useEffect(() => {
    if (isPlaying && playingSceneIndex >= 0 && project.scenes[playingSceneIndex]) {
      setSelectedSceneId(project.scenes[playingSceneIndex].id);
    }
  }, [isPlaying, playingSceneIndex, project.scenes]);

  const seekToTime = useCallback(
    (targetSec: number) => {
      const clamped = Math.max(0, Math.min(totalDuration, targetSec));
      setCurrentTime(clamped);
      const hit =
        sceneTimings.find((t) => clamped >= t.start && clamped < t.end) ||
        sceneTimings[sceneTimings.length - 1];
      if (hit) setSelectedSceneId(hit.scene.id);
      canvasRef.current?.seekTo(clamped);
    },
    [sceneTimings, totalDuration]
  );

  const selectAndJumpToScene = useCallback(
    (sceneIndex: number) => {
      const entry = sceneTimings[sceneIndex];
      if (!entry) return;
      setSelectedSceneId(entry.scene.id);
      seekToTime(entry.start + 0.05);
    },
    [sceneTimings, seekToTime]
  );

  // Keyboard shortcuts for preview playback & seeking (Space, Left/Right arrows)
  useEffect(() => {
    const onShortcut = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (showSettingsDrawer || showProjectsModal || isExporting) return;

      if (e.code === 'Space') {
        e.preventDefault();
        if (currentTime >= totalDuration) seekToTime(0);
        setIsPlaying((p) => !p);
      } else if (e.code === 'ArrowLeft') {
        e.preventDefault();
        seekToTime(currentTime - (e.shiftKey ? 1 : 5));
      } else if (e.code === 'ArrowRight') {
        e.preventDefault();
        seekToTime(currentTime + (e.shiftKey ? 1 : 5));
      }
    };
    window.addEventListener('keydown', onShortcut);
    return () => window.removeEventListener('keydown', onShortcut);
  }, [currentTime, totalDuration, seekToTime, showSettingsDrawer, showProjectsModal, isExporting]);

  const PLAYBACK_RATES = [0.5, 1, 1.25, 1.5, 2];
  const cyclePlaybackRate = () => {
    const idx = PLAYBACK_RATES.indexOf(playbackRate);
    setPlaybackRate(PLAYBACK_RATES[(idx + 1) % PLAYBACK_RATES.length]);
  };

  const handleApiKeyChange = (key: string) => {
    setCustomApiKey(key);
    try {
      if (key) localStorage.setItem(API_KEY_STORAGE, key);
      else localStorage.removeItem(API_KEY_STORAGE);
    } catch {}
  };

  const handleProviderChange = (next: LlmProviderConfig) => {
    setProviderConfig(next);
    try {
      localStorage.setItem(PROVIDER_STORAGE, JSON.stringify(next));
    } catch {}
  };

  /**
   * Always tries live provider API first (exact models for user's account),
   * and falls back to live public catalog when user hasn't signed in / added a key yet.
   */
  const refreshAccountModels = useCallback(
    async (
      targetConfig: LlmProviderConfig = providerConfig,
      opts?: { silent?: boolean; autoSelectIfMissing?: boolean; allowPublicFallback?: boolean }
    ): Promise<{
      ok: boolean;
      items: AccountModelItem[];
      source?: 'account' | 'live-catalog';
      endpoint?: string;
      accountLabel?: string;
      syncedAt?: string;
      error?: string;
    }> => {
      const reqSeq = ++modelsReqSeqRef.current;
      setModelsLoading(true);
      try {
        const res = await fetch('/api/provider/models', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            presetId: targetConfig.presetId,
            authMode: targetConfig.authMode || 'api-key',
            protocol: targetConfig.protocol,
            baseUrl: targetConfig.baseUrl,
            apiKey: targetConfig.apiKey,
            allowPublicFallback: opts?.allowPublicFallback ?? true,
          }),
        });
        const data = await res.json();
        if (!res.ok) {
          const errMsg = data.error || 'Không lấy được danh sách model.';
          if (!opts?.silent) notify(errMsg, 'err');
          return { ok: false, items: [], error: errMsg };
        }

        const items: AccountModelItem[] = Array.isArray(data.modelItems)
          ? data.modelItems
          : Array.isArray(data.models)
          ? data.models.map((id: string) => ({ id }))
          : [];
        const source: 'account' | 'live-catalog' =
          data.source === 'live-catalog' ? 'live-catalog' : 'account';
        const cacheKey = getProviderCacheKey(targetConfig);

        const entry: CachedModelEntry = {
          items,
          source,
          accountLabel: typeof data.accountLabel === 'string' ? data.accountLabel : undefined,
          syncedAt: typeof data.syncedAt === 'string' ? data.syncedAt : new Date().toISOString(),
        };

        setModelCache((prev) => {
          const next = { ...prev, [cacheKey]: entry };
          try {
            localStorage.setItem(ACCOUNT_MODELS_STORAGE, JSON.stringify(next));
          } catch {}
          return next;
        });

        if (opts?.autoSelectIfMissing && items.length > 0) {
          const validIds = new Set(items.map((m) => m.id));
          updateActiveProject((p) => ({
            ...p,
            storyModel: validIds.has(p.storyModel) ? p.storyModel : items[0].id,
            canvasModel: validIds.has(p.canvasModel) ? p.canvasModel : items[0].id,
          }));
        }

        if (!opts?.silent) {
          notify(
            source === 'account'
              ? `Đã đồng bộ ${items.length} model từ tài khoản${data.accountLabel ? ` (${data.accountLabel})` : ''}.`
              : `Đã cập nhật ${items.length} model mới nhất từ danh mục công khai.`
          );
        }

        return {
          ok: true,
          items,
          source,
          endpoint: data.endpoint,
          accountLabel: data.accountLabel,
          syncedAt: entry.syncedAt,
        };
      } catch (err) {
        const errMsg = err instanceof Error ? err.message : 'Lỗi kết nối provider.';
        if (!opts?.silent) notify(errMsg, 'err');
        return { ok: false, items: [], error: errMsg };
      } finally {
        if (reqSeq === modelsReqSeqRef.current) {
          setModelsLoading(false);
        }
      }
    },
    [notify, providerConfig, updateActiveProject]
  );

  // Auto-sync live models in background when preset changes (skip custom endpoints so typing URL never spams requests)
  const activeCacheKey = getProviderCacheKey(providerConfig);
  useEffect(() => {
    if (!hydratedRef.current) return;
    if (providerConfig.presetId === 'custom') return;
    const cached = modelCache[activeCacheKey];
    const staleMs = 15 * 60 * 1000;
    const isStale = !cached?.syncedAt || Date.now() - new Date(cached.syncedAt).getTime() > staleMs;
    if (!cached || isStale) {
      const timer = setTimeout(() => {
        void refreshAccountModels(providerConfig, {
          silent: true,
          allowPublicFallback: true,
          autoSelectIfMissing: false,
        });
      }, 450);
      return () => clearTimeout(timer);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeCacheKey, providerConfig.presetId]);

  const activeModelEntry = modelCache[activeCacheKey];
  const baseModelItems: AccountModelItem[] =
    activeModelEntry && activeModelEntry.items.length > 0
      ? activeModelEntry.items
      : getFallbackModelsForProvider(providerConfig);
  const customModelList = useMemo(
    () =>
      (providerConfig.customModels || [])
        .map((m) => m.trim())
        .filter(Boolean),
    [providerConfig.customModels]
  );
  const activeModelItems: AccountModelItem[] = useMemo(() => {
    if (customModelList.length === 0) return baseModelItems;
    const seen = new Set<string>();
    const merged: AccountModelItem[] = [];
    for (const id of customModelList) {
      if (seen.has(id)) continue;
      seen.add(id);
      merged.push({ id, displayName: id, badge: 'Tùy chỉnh' });
    }
    for (const item of baseModelItems) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      merged.push(item);
    }
    return merged;
  }, [baseModelItems, customModelList]);
  const activeModelSource: 'account' | 'live-catalog' | 'fallback' =
    activeModelEntry && activeModelEntry.items.length > 0 ? activeModelEntry.source : 'fallback';
  const activeAccountLabel = activeModelEntry?.accountLabel || '';
  const activeSyncedAt = activeModelEntry?.syncedAt;
  const activeProviderLabel = getProviderDisplayLabel(providerConfig);

  const activeCanvasModelObj = activeModelItems.find((m) => m.id === project.canvasModel);
  const activeModelDisplay = activeCanvasModelObj?.displayName || project.canvasModel || project.storyModel;

  // Scene mutations from timeline
  const addScene = () => {
    const idx = project.scenes.length;
    const artStyle = getArtStylePreset(project.artStyleId);
    const pal = getVideoColorPalette(project.colorPaletteId || artStyle.defaultPaletteId);
    const newScene: SceneItem = {
      id: createSceneId(),
      order: idx + 1,
      title: `Cảnh ${idx + 1}`,
      narration: 'Nhập lời đọc cho cảnh mới tại đây...',
      caption: 'Nhập phụ đề ngắn gọn tại đây...',
      visualPrompt: `${artStyle.fallbackVisualPromptPrefix}, no text`,
      cameraMotion: 'zoom-in',
      accentColor: pal.sceneAccents[idx % pal.sceneAccents.length] || ACCENT_SWATCHES[idx % ACCENT_SWATCHES.length],
      durationSec: 6,
      status: 'draft',
    };
    updateActiveProject((p) => ({ ...p, scenes: [...p.scenes, newScene] }));
    setSelectedSceneId(newScene.id);
    setCurrentTime(totalDuration + 0.05);
  };

  const moveScene = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= project.scenes.length) return;
    updateActiveProject((p) => {
      const next = [...p.scenes];
      [next[index], next[target]] = [next[target], next[index]];
      return { ...p, scenes: next.map((sc, i) => ({ ...sc, order: i + 1 })) };
    });
  };

  const deleteScene = (id: string) => {
    updateActiveProject((p) => ({
      ...p,
      scenes: p.scenes.filter((sc) => sc.id !== id).map((sc, i) => ({ ...sc, order: i + 1 })),
    }));
  };

  const syncUrlView = useCallback((view: 'home' | 'studio', projId?: string) => {
    if (typeof window === 'undefined') return;
    const url = new URL(window.location.href);
    if (view === 'studio' && projId) {
      url.searchParams.set('view', 'studio');
      url.searchParams.set('project', projId);
    } else {
      url.searchParams.delete('view');
      url.searchParams.delete('project');
    }
    window.history.replaceState({}, '', url.toString());
  }, []);

  const openProjectInStudio = useCallback(
    (id: string) => {
      const target = projects.find((p) => p.id === id);
      setActiveId(id);
      setSelectedSceneId(target?.scenes[0]?.id || '');
      setCurrentTime(0);
      setIsPlaying(false);
      setShowProjectsModal(false);
      setActiveView('studio');
      syncUrlView('studio', id);
    },
    [projects, syncUrlView]
  );

  const goHome = useCallback(() => {
    setIsPlaying(false);
    setActiveView('home');
    syncUrlView('home');
  }, [syncUrlView]);

  const createNewProject = () => {
    const id = `proj_${Date.now().toString(36)}`;
    const next: StoryProject = {
      ...createDefaultProject(),
      id,
      title: `Dự án mới ${projects.length + 1}`,
      updatedAt: new Date().toISOString(),
    };
    setProjects((prev) => [next, ...prev]);
    setActiveId(id);
    setSelectedSceneId(next.scenes[0]?.id || '');
    setCurrentTime(0);
    setIsPlaying(false);
    setShowProjectsModal(false);
    setActiveView('studio');
    syncUrlView('studio', id);
    notify('Đã tạo dự án mới.');
  };

  const createFromTemplate = (templateId: StarterTemplateId) => {
    const id = `proj_${Date.now().toString(36)}`;
    const base = createDefaultProject();
    let next: StoryProject;
    if (templateId === 'comedy-short') {
      const style = getArtStylePreset('comedy-flat');
      const pal = getVideoColorPalette(style.defaultPaletteId);
      next = {
        ...base,
        id,
        title: 'Truyện cười sáng màu',
        artStyleId: style.id,
        colorPaletteId: pal.id,
        filmGrain: style.defaultFilmGrain,
        subtitleColor: pal.subtitleColor,
        subtitleHighlightColor: pal.subtitleHighlightColor,
        subtitleStrokeColor: pal.subtitleStrokeColor,
        subtitleBgColor: pal.subtitleBgColor,
        ttsModel: 'edge-tts',
        voiceStyle: 'Giọng tự nhiên, vui tươi, nhịp đọc nhanh vừa, rõ chữ.',
        styleBible: style.defaultStyleBible,
        scenes: [
          {
            id: createSceneId(),
            order: 1,
            title: 'Cảnh 1 · Mở màn vui',
            narration: 'Nhập câu chuyện cười hoặc tình huống hài hước mở đầu tại đây...',
            caption: 'Mở đầu hài hước...',
            visualPrompt: `${style.fallbackVisualPromptPrefix}: sunny daytime street, cheerful expressive character, no text`,
            cameraMotion: 'zoom-in',
            weatherEffect: 'none',
            accentColor: pal.sceneAccents[0],
            durationSec: 6,
            lockLocationBg: true,
            lockCharacters: true,
            status: 'draft',
          },
        ],
        updatedAt: new Date().toISOString(),
      };
    } else if (templateId === 'noir-short') {
      next = {
        ...base,
        id,
        title: 'Truyện ngắn Ink-Noir',
        artStyleId: 'ink-noir',
        ttsModel: 'edge-tts',
        styleBible:
          'Phong cách Film-Noir / Dark Manga Ink-Noir: nét mực 2-3px sắc, dùng hatch/halftone, nhân vật rõ dáng có viền sáng mỏng tách nền, chừa 24% đáy tối cho phụ đề.',
        svgAssets: {
          cast: [
            {
              id: 'protagonist',
              label: 'Nhân vật chính',
              aliases: ['tôi', 'nhân vật chính'],
              visualDesc: 'Áo khoác dài tối màu, cổ dựng, dáng rõ nét với viền sáng mỏng.',
            },
          ],
          locationCatalog: [
            {
              id: 'main-room',
              label: 'Căn phòng chính',
              visualDesc: 'Cửa gỗ bên trái, cửa sổ mưa bên phải, đồng hồ tròn treo tường.',
            },
          ],
        },
        updatedAt: new Date().toISOString(),
      };
    } else if (templateId === 'long-series') {
      next = {
        ...base,
        id,
        title: `Series dài ${projects.length + 1}`,
        ttsModel: 'edge-tts',
        voiceStyle: 'Nam trầm ấm, điềm tĩnh, tốc độ chậm vừa, đều đặn như kể chuyện đêm khuya.',
        scenes: [
          {
            id: createSceneId(),
            order: 1,
            title: 'Cảnh 1 · Mở màn',
            narration: 'Nhập lời đọc mở đầu cho chương 1 tại đây...',
            caption: 'Mở đầu chương 1...',
            visualPrompt: 'Wide establishing shot in True Dark Manga Ink-Noir style...',
            cameraMotion: 'zoom-in',
            weatherEffect: 'rain',
            accentColor: '#ffd45a',
            durationSec: 6,
            lockLocationBg: true,
            lockCharacters: true,
            status: 'draft',
          },
        ],
        updatedAt: new Date().toISOString(),
      };
    } else {
      next = {
        ...base,
        id,
        title: `Dự án trống ${projects.length + 1}`,
        ttsModel: 'edge-tts',
        scenes: [
          {
            id: createSceneId(),
            order: 1,
            title: 'Cảnh 1',
            narration: '',
            caption: '',
            visualPrompt: '',
            cameraMotion: 'zoom-in',
            accentColor: '#ffd45a',
            durationSec: 5,
            status: 'draft',
          },
        ],
        updatedAt: new Date().toISOString(),
      };
    }
    setProjects((prev) => [next, ...prev]);
    setActiveId(id);
    setSelectedSceneId(next.scenes[0]?.id || '');
    setCurrentTime(0);
    setIsPlaying(false);
    setActiveView('studio');
    syncUrlView('studio', id);
    notify(`Đã khởi tạo "${next.title}".`);
  };

  const duplicateProject = (source: StoryProject) => {
    const id = `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 5)}`;
    const clone: StoryProject = {
      ...JSON.parse(JSON.stringify(source)),
      id,
      title: `${source.title} (Bản sao)`,
      updatedAt: new Date().toISOString(),
    };
    setProjects((prev) => [clone, ...prev]);
    notify(`Đã nhân bản "${source.title}".`);
  };

  const exportProjectBackup = (target: StoryProject) => {
    try {
      const slug = (target.title || 'dorawave-project')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/đ/g, 'd')
        .replace(/Đ/g, 'D')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 40) || 'dorawave-project';
      const stamp = new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-');
      const blob = new Blob([JSON.stringify(target, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${slug}-backup-${stamp}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      notify(`Đã tải backup "${target.title}" (${target.scenes.length} cảnh).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Lỗi tải backup dự án.', 'err');
    }
  };

  const handleImportProjectBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const parsed = JSON.parse(await file.text()) as StoryProject;
      if (!parsed || !Array.isArray(parsed.scenes)) {
        throw new Error('File không phải bản backup dự án Dorawave hợp lệ.');
      }
      const nextId = `proj_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
      const restored: StoryProject = {
        ...parsed,
        id: nextId,
        title: parsed.title || file.name.replace(/\.json$/i, ''),
        updatedAt: new Date().toISOString(),
      };
      setProjects((prev) => [restored, ...prev]);
      setActiveId(restored.id);
      setSelectedSceneId(restored.scenes[0]?.id || '');
      setCurrentTime(0);
      setIsPlaying(false);
      setShowProjectsModal(false);
      setActiveView('studio');
      syncUrlView('studio', restored.id);
      notify(`Đã khôi phục "${restored.title}" (${restored.scenes.length} cảnh).`);
    } catch (err) {
      notify(err instanceof Error ? err.message : 'Không đọc được file backup.', 'err');
    } finally {
      e.target.value = '';
    }
  };

  const deleteProject = (id: string) => {
    if (projects.length <= 1) {
      notify('Cần giữ lại ít nhất 1 dự án.', 'err');
      return;
    }
    const next = projects.filter((p) => p.id !== id);
    setProjects(next);
    void fetch(`/api/projects?id=${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(() => {});
    if (activeId === id) {
      setActiveId(next[0].id);
      setSelectedSceneId(next[0].scenes[0]?.id || '');
      setCurrentTime(0);
      setIsPlaying(false);
    }
  };

  const handleStartExport = async (format: ExportVideoFormat = 'mp4') => {
    if (!canvasRef.current) return;
    setIsPlaying(false);
    setIsExporting(true);
    setExportPct(0);
    setExportStatus('Đang khởi tạo...');
    try {
      const result = await canvasRef.current.exportVideo((pct, label) => {
        setExportPct(pct);
        setExportStatus(label);
      }, format);
      if (result.fallbackNote) {
        notify(`Đã xuất .webm dự phòng (${result.fallbackNote}).`, 'err');
      } else {
        notify(`Đã xuất video .${result.formatUsed} thành công!`);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi khi xuất video.';
      setExportStatus(msg);
      notify(msg, 'err');
    } finally {
      setIsExporting(false);
    }
  };

  const handleCancelExport = () => {
    canvasRef.current?.cancelExport();
  };

  const runBatchQaAll = async () => {
    const targets = project.scenes.filter((s) => Boolean(s.svgCode?.trim()));
    if (targets.length === 0) {
      notify('Chưa có cảnh SVG nào để chấm QA.', 'err');
      return;
    }
    setQaAllRunning(true);
    let passCount = 0;
    let failCount = 0;
    try {
      const refPng = project.referenceSvg?.includes('<svg')
        ? await renderSvgToPngBase64(project.referenceSvg, 512)
        : '';
      for (let i = 0; i < targets.length; i++) {
        const sc = targets[i];
        setQaAllProgress(`${i + 1}/${targets.length}`);
        try {
          const qa = await evaluateSvgWithGeminiDecision({
            candidateSvg: sc.svgCode!,
            referencePngBase64: refPng,
            artStyleId: project.artStyleId || 'ink-noir',
            colorPaletteId: project.colorPaletteId,
            styleBible: project.styleBible || '',
            title: sc.title,
            narration: sc.narration,
            visualPrompt: sc.visualPrompt || sc.narration,
            threshold: project.svgQaThreshold ?? 0.7,
          });
          if (qa.passed) passCount++;
          else failCount++;
          updateActiveProject((p) => ({
            ...p,
            scenes: p.scenes.map((s) =>
              s.id === sc.id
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
        } catch {
          failCount++;
        }
      }
      notify(
        `Chấm QA xong: ${passCount} đạt ✓ · ${failCount} cần xem lại (!).`,
        failCount > 0 ? 'err' : 'ok'
      );
    } finally {
      setQaAllRunning(false);
      setQaAllProgress('');
    }
  };

  const stopAutoGenerateAll = () => {
    stopAutoRef.current = true;
    autoAbortRef.current?.abort();
    autoAbortRef.current = null;
    setAutoRunning(false);
    setAutoStatus('');
    updateActiveProject((p) => ({
      ...p,
      scenes: p.scenes.map((s) => (s.status === 'generating' ? { ...s, status: 'draft' } : s)),
    }));
    notify('Đã dừng tạo tự động ngay lập tức.');
  };

  const runAutoGenerateAll = async () => {
    if (project.scenes.length === 0) {
      notify('Chưa có cảnh nào để tạo tự động.', 'err');
      return;
    }
    stopAutoRef.current = false;
    autoAbortRef.current?.abort();
    const controller = new AbortController();
    autoAbortRef.current = controller;
    setAutoRunning(true);
    setIsPlaying(false);

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (customApiKey) headers['x-gemini-api-key'] = customApiKey;

    const scenesSnapshot = [...project.scenes];
    const missingSvg = scenesSnapshot.filter((s) => !s.svgCode && !s.imageUrl);
    const missingVoice = scenesSnapshot.filter((s) => !s.audioUrl && s.narration.trim());

    let svgOk = 0;
    let voiceOk = 0;

    if (missingSvg.length > 0 && !stopAutoRef.current) {
      const svgRun = await runChunkedSvgGeneration({
        allScenes: scenesSnapshot,
        targetScenes: missingSvg,
        model: project.canvasModel || activeModelItems[0]?.id || 'gemini-3.8-flash',
        providerConfig,
        artStyleId: project.artStyleId || 'ink-noir',
        styleBible: project.styleBible || '',
        referenceSvg: project.referenceSvg,
        cleanMode:
          project.artStyleId === 'lineless-flat' &&
          Object.values(project.svgAssets?.characters || {}).every((c) => !c?.svg?.trim()),
        svgQaEnabled: project.svgQaEnabled,
        svgQaThreshold: project.svgQaThreshold,
        svgQaMaxRetries: project.svgQaMaxRetries,
        continuityMode: project.continuityMode || 'auto',
        rigMotionMode: project.rigMotionMode || 'cutout',
        svgAssets: project.svgAssets,
        colorPaletteId: project.colorPaletteId,
        aspectRatio: project.aspectRatio,
        stopRef: stopAutoRef,
        abortSignal: controller.signal,
        statusPrefix: '[1/2 · SVG]',
        onStatus: setAutoStatus,
        onAssetsUpdated: (nextAssets) => {
          updateActiveProject((p) => ({ ...p, svgAssets: nextAssets }));
        },
        onSceneStart: (sceneIds) => {
          const idSet = new Set(sceneIds);
          updateActiveProject((p) => ({
            ...p,
            scenes: p.scenes.map((s) =>
              idSet.has(s.id) ? { ...s, status: 'generating', errorMessage: undefined } : s
            ),
          }));
        },
        onSceneSuccess: (sceneId, payload) => {
          updateActiveProject((p) => ({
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
          updateActiveProject((p) => ({
            ...p,
            scenes: p.scenes.map((s) =>
              s.id === sceneId ? { ...s, status: 'error', errorMessage: msg } : s
            ),
          }));
        },
      });
      svgOk = svgRun.okCount;
    }

    const ttsEndpoint =
      project.ttsModel === 'edge-tts'
        ? '/api/edge-tts'
        : project.ttsModel.toLowerCase().includes('live')
        ? '/api/live-tts'
        : '/api/tts';
    for (let i = 0; i < missingVoice.length; i++) {
      if (stopAutoRef.current || controller.signal.aborted) break;
      const sc = missingVoice[i];
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (stopAutoRef.current || controller.signal.aborted) break;
        setAutoStatus(
          `[2/2 · Giọng] "${sc.title}" (${i + 1}/${missingVoice.length})${attempt > 1 ? ` · thử lại ${attempt}` : ''}...`
        );
        try {
          const res = await fetch(ttsEndpoint, {
            method: 'POST',
            headers,
            signal: controller.signal,
            body: JSON.stringify({
              text: sc.narration,
              voiceName: project.voiceName,
              model: project.ttsModel,
              rate: `${(typeof project.voiceRate === 'number' ? Math.round(project.voiceRate) : -6) >= 0 ? '+' : ''}${
                typeof project.voiceRate === 'number' ? Math.round(project.voiceRate) : -6
              }%`,
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error || 'Lỗi giọng đọc');
          updateActiveProject((p) => ({
            ...p,
            scenes: p.scenes.map((s) =>
              s.id === sc.id
                ? {
                    ...s,
                    audioUrl: data.audioDataUrl,
                    audioDurationSec: data.durationSec,
                    durationSec: data.durationSec,
                    status: 'ready',
                    errorMessage: undefined,
                  }
                : s
            ),
          }));
          voiceOk++;
          if (project.ttsModel === 'edge-tts' && i < missingVoice.length - 1) {
            await new Promise((r) => setTimeout(r, 1000));
          }
          break;
        } catch (err) {
          if ((err instanceof Error && err.name === 'AbortError') || stopAutoRef.current || controller.signal.aborted) {
            break;
          }
          if (attempt < 2 && !stopAutoRef.current) {
            setAutoStatus(`[2/2 · Giọng] Thử lại "${sc.title}" sau 5s...`);
            await abortableSleep(5000, controller.signal);
          } else {
            const msg = err instanceof Error ? err.message : 'Lỗi giọng đọc';
            updateActiveProject((p) => ({
              ...p,
              scenes: p.scenes.map((s) =>
                s.id === sc.id ? { ...s, status: 'error', errorMessage: msg } : s
              ),
            }));
          }
        }
      }
      if (i < missingVoice.length - 1 && !stopAutoRef.current && !controller.signal.aborted) {
        await abortableSleep(1200, controller.signal);
      }
    }

    if (autoAbortRef.current === controller) {
      autoAbortRef.current = null;
    }
    setAutoRunning(false);
    setAutoStatus('');
    if (!stopAutoRef.current && !controller.signal.aborted) {
      setInspectorMode('export');
      notify(`Hoàn tất! SVG: ${svgOk}/${missingSvg.length} · Giọng: ${voiceOk}/${missingVoice.length}.`);
    }
  };

  const readyVoiceCount = project.scenes.filter((s) => Boolean(s.audioUrl)).length;
  const readyVisualCount = project.scenes.filter((s) => Boolean(s.svgCode || s.imageUrl)).length;

  return (
    <>
      {/* Shared hidden Backup file input (accessible from HomeHub & Projects modal) */}
      <input
        ref={importBackupRef}
        type="file"
        accept=".json"
        onChange={handleImportProjectBackup}
        className="hidden"
      />

      {activeView === 'home' ? (
        <HomeHub
          projects={projects}
          activeProjectId={project.id}
          theme={theme}
          onToggleTheme={toggleTheme}
          onOpenProject={openProjectInStudio}
          onCreateNew={createNewProject}
          onCreateFromTemplate={createFromTemplate}
          onDuplicateProject={duplicateProject}
          onExportBackup={exportProjectBackup}
          onTriggerImportBackup={() => importBackupRef.current?.click()}
          onDeleteProject={deleteProject}
          onOpenSettings={() => setShowSettingsDrawer(true)}
        />
      ) : (
        <div className="studio-themed h-screen w-screen flex flex-col overflow-hidden bg-[#f3f4f6] text-[#111827]">
      {/* 1. TOP STUDIO HEADER (52px, crisp Daylight Studio bar) */}
      <header className="h-[54px] shrink-0 bg-white border-b border-[#e5e7eb] px-4 flex items-center justify-between gap-3 z-20">
        {/* Left: Brand Home Button + Project Switcher + Editable Title */}
        <div className="flex items-center gap-2.5 min-w-0 flex-1">
          <button
            type="button"
            onClick={goHome}
            title="Về Trang chủ Dorawave"
            className="w-7 h-7 rounded-full bg-[#18181b] hover:bg-[#e11d48] text-[#f4f1ea] font-dora-display text-sm flex items-center justify-center shrink-0 shadow-xs transition-colors cursor-pointer"
          >
            D
          </button>
          <button
            onClick={() => setShowProjectsModal(true)}
            className="px-2 py-1 rounded-md text-xs font-medium text-[#4b5563] hover:text-[#111827] hover:bg-[#f3f4f6] flex items-center gap-1.5 transition cursor-pointer shrink-0"
            title="Quản lý danh sách dự án"
          >
            <FolderKanban className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">Dự án</span>
          </button>
          <span className="text-[#d1d5db] select-none">/</span>
          <input
            value={project.title}
            onChange={(e) => updateActiveProject((p) => ({ ...p, title: e.target.value }))}
            className="bg-transparent border border-transparent hover:border-[#e5e7eb] focus:border-[#2563eb] focus:bg-white rounded-md px-2 py-1 outline-none font-semibold text-[13px] text-[#111827] truncate min-w-0 max-w-[200px] md:max-w-xs transition"
          />
        </div>

        {/* Center: Aspect Ratio Segmented Control */}
        <div className="hidden md:flex items-center bg-[#f3f4f6] p-0.5 rounded-lg border border-[#e5e7eb] shrink-0">
          {(['9:16', '16:9', '1:1'] as AspectRatio[]).map((ratio) => (
            <button
              key={ratio}
              onClick={() => updateActiveProject((p) => ({ ...p, aspectRatio: ratio }))}
              title={ASPECT_DIMENSIONS[ratio].label}
              className={`px-2.5 py-1 rounded-md text-xs font-medium transition cursor-pointer ${
                project.aspectRatio === ratio
                  ? 'bg-white text-[#111827] shadow-xs'
                  : 'text-[#4b5563] hover:text-[#111827]'
              }`}
            >
              {ratio}
            </button>
          ))}
        </div>

        {/* Right: Active AI Pill + Auto-Pilot + Export */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={toggleTheme}
            title={theme === 'dark' ? 'Chuyển sang Light Mode' : 'Chuyển sang Dark Mode'}
            className="p-1.5 rounded-lg bg-[#f8f9fb] hover:bg-[#f1f3f6] border border-[#e5e7eb] text-[#374151] cursor-pointer transition"
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-[#ffd45a]" /> : <Moon className="w-3.5 h-3.5" />}
          </button>
          <button
            onClick={() => setShowSettingsDrawer(true)}
            className="px-3 py-1.5 rounded-lg bg-[#f8f9fb] hover:bg-[#f1f3f6] border border-[#e5e7eb] text-xs flex items-center gap-2 transition cursor-pointer max-w-[240px]"
            title="Cài đặt tài khoản AI & chọn model"
          >
            <span
              className={`w-2 h-2 rounded-full shrink-0 ${
                activeModelSource === 'account' ? 'bg-[#16a34a]' : 'bg-[#2563eb]'
              }`}
            />
            <span className="text-[#4b5563] font-medium hidden sm:inline shrink-0">{activeProviderLabel}</span>
            <span className="text-[#d1d5db] hidden sm:inline">·</span>
            <span className="font-mono text-[11px] font-medium text-[#111827] truncate">{activeModelDisplay}</span>
            <SlidersHorizontal className="w-3 h-3 text-[#6b7280] shrink-0" />
          </button>

          {autoRunning ? (
            <button
              onClick={stopAutoGenerateAll}
              className="px-3 py-1.5 rounded-lg bg-[#e11d48] hover:bg-[#be123c] text-white text-xs font-semibold flex items-center gap-1.5 cursor-pointer"
            >
              <Square className="w-3 h-3" /> Dừng
            </button>
          ) : (
            <button
              onClick={runAutoGenerateAll}
              disabled={isExporting || project.scenes.length === 0}
              className="studio-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer"
              title="Tự tạo toàn bộ SVG & Giọng còn thiếu"
            >
              <Sparkles className="w-3.5 h-3.5 text-[#2563eb]" />
              <span className="hidden lg:inline">Tạo tự động</span>
            </button>
          )}

          <button
            onClick={() => setInspectorMode('export')}
            className="studio-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Xuất video</span>
          </button>
        </div>
      </header>

      {/* Auto-pilot progress banner */}
      {autoRunning && autoStatus && (
        <div className="bg-[#eff6ff] border-b border-[#bfdbfe] px-4 py-1.5 flex items-center gap-2 text-xs font-medium text-[#1d4ed8] shrink-0">
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
          <span className="truncate">{autoStatus}</span>
        </div>
      )}

      {/* 2. MIDDLE NLE WORKSPACE: Left Slim Rail | Center Video Monitor | Right Focused Inspector */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        {/* Left Slim Tool Rail */}
        <aside className="w-[70px] shrink-0 bg-white border-r border-[#e5e7eb] flex flex-col items-center justify-between py-3 px-1.5">
          <nav className="flex flex-col items-center gap-1.5 w-full">
            {RAIL_ITEMS.map((item) => {
              const Icon = item.icon;
              const active = inspectorMode === item.id;
              const badge =
                item.id === 'story'
                  ? `${project.scenes.length}`
                  : item.id === 'visuals'
                  ? `${readyVisualCount}/${project.scenes.length}`
                  : item.id === 'voice'
                  ? `${readyVoiceCount}/${project.scenes.length}`
                  : '';

              return (
                <button
                  key={item.id}
                  onClick={() => setInspectorMode(item.id)}
                  title={item.label}
                  className={`w-full py-2 rounded-lg flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
                    active
                      ? 'bg-[#eff6ff] text-[#2563eb] border border-[#bfdbfe]'
                      : 'text-[#6b7280] hover:text-[#111827] hover:bg-[#f3f4f6] border border-transparent'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  <span className="text-[11px] font-medium leading-none">{item.label.split(' ')[0]}</span>
                  {badge && (
                    <span className="text-[11px] font-mono tabular-nums text-[#4b5563] leading-none">
                      {badge}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>

          <button
            onClick={() => setShowSettingsDrawer(true)}
            title="Cài đặt AI & Model"
            className={`w-full py-2 rounded-lg flex flex-col items-center justify-center gap-1 transition cursor-pointer ${
              showSettingsDrawer
                ? 'bg-[#eff6ff] text-[#2563eb]'
                : 'text-[#6b7280] hover:text-[#111827] hover:bg-[#f3f4f6]'
            }`}
          >
            <Settings className="w-4 h-4" />
            <span className="text-[11px] font-medium leading-none">AI</span>
          </button>
        </aside>

        {/* Center Stage: Bright Gallery Backdrop + Dark Cinema Video Monitor + Clean Transport */}
        <section className="flex-1 min-w-0 studio-viewport-bg flex flex-col justify-between p-4 overflow-hidden">
          {/* Subtle top monitor status strip */}
          <div className="flex items-center justify-between gap-2 text-xs text-[#4b5563] shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              {selectedScene ? (
                <>
                  <span className="px-2 py-0.5 rounded-md bg-white border border-[#e5e7eb] text-[11px] font-mono font-semibold text-[#111827] shadow-2xs shrink-0">
                    #{String(selectedSceneIndex + 1).padStart(2, '0')}
                  </span>
                  <span className="text-[#111827] font-semibold truncate">{selectedScene.title}</span>
                </>
              ) : (
                <span>Chưa có cảnh</span>
              )}
            </div>

            {selectedScene && (
              <div className="flex items-center gap-1.5 shrink-0 text-[11px] font-medium">
                <span
                  className={`px-2.5 py-0.5 rounded-full border ${
                    selectedScene.svgCode || selectedScene.imageUrl
                      ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                      : 'bg-white border-[#e5e7eb] text-[#6b7280]'
                  }`}
                >
                  {selectedScene.svgCode ? 'SVG Ready' : selectedScene.imageUrl ? 'Ảnh Ready' : 'Chưa có hình'}
                </span>
                <span
                  className={`px-2.5 py-0.5 rounded-full border ${
                    selectedScene.audioUrl
                      ? 'bg-[#eff6ff] border-[#bfdbfe] text-[#1d4ed8]'
                      : 'bg-white border-[#e5e7eb] text-[#6b7280]'
                  }`}
                >
                  {selectedScene.audioUrl ? 'Giọng Ready' : 'Chưa có giọng'}
                </span>
              </div>
            )}
          </div>

          {/* Center Monitor */}
          <div className="flex-1 min-h-0 flex items-center justify-center py-2">
            <CanvasPreview
              ref={canvasRef}
              project={project}
              isPlaying={isPlaying}
              currentTime={currentTime}
              playbackRate={playbackRate}
              onTimeUpdate={setCurrentTime}
              onEnded={() => setIsPlaying(false)}
            />
          </div>

          {/* Clean Floating Daylight Transport Bar with Interactive Video Scrubber */}
          <div className="shrink-0 bg-white/95 border border-[#e5e7eb] rounded-xl px-4 py-2 shadow-sm backdrop-blur-sm space-y-1.5">
            {/* Scrubber Row */}
            <div className="flex items-center gap-2.5">
              <span className="text-[11px] font-mono tabular-nums font-semibold text-[#111827] w-9 text-right shrink-0">
                {formatTime(currentTime)}
              </span>
              <input
                type="range"
                min={0}
                max={Math.max(0.1, totalDuration)}
                step={0.05}
                value={Math.min(currentTime, totalDuration)}
                onChange={(e) => seekToTime(Number(e.target.value))}
                aria-label="Tua video"
                className="custom-slider flex-1"
                style={{
                  background: `linear-gradient(to right, #3b82f6 ${
                    totalDuration > 0 ? (currentTime / totalDuration) * 100 : 0
                  }%, var(--studio-slider-track) ${totalDuration > 0 ? (currentTime / totalDuration) * 100 : 0}%)`,
                }}
              />
              <span className="text-[11px] font-mono tabular-nums text-[#6b7280] w-9 shrink-0">
                {formatTime(totalDuration)}
              </span>
            </div>

            {/* Controls Row */}
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-1">
                <button
                  onClick={() => selectAndJumpToScene(Math.max(0, selectedSceneIndex - 1))}
                  disabled={selectedSceneIndex <= 0}
                  className="p-1.5 rounded-md text-[#4b5563] hover:text-[#111827] hover:bg-[#f3f4f6] disabled:opacity-30 cursor-pointer"
                  title="Cảnh trước"
                >
                  <SkipBack className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() => seekToTime(currentTime - 5)}
                  disabled={totalDuration <= 0}
                  className="px-1.5 py-1 rounded-md text-[#4b5563] hover:text-[#111827] hover:bg-[#f3f4f6] disabled:opacity-30 cursor-pointer flex items-center gap-0.5 text-[11px] font-mono"
                  title="Tua lùi 5 giây (phím ←)"
                >
                  <Rewind className="w-3.5 h-3.5" />
                  <span>-5s</span>
                </button>
                <button
                  onClick={() => {
                    if (currentTime >= totalDuration) seekToTime(0);
                    setIsPlaying((p) => !p);
                  }}
                  className="w-8 h-8 rounded-full bg-[#18181b] hover:bg-[#2563eb] text-white flex items-center justify-center transition shadow-xs cursor-pointer mx-0.5"
                  title={isPlaying ? 'Tạm dừng (Space)' : 'Phát preview (Space)'}
                >
                  {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5 ml-0.5" />}
                </button>
                <button
                  onClick={() => seekToTime(currentTime + 5)}
                  disabled={totalDuration <= 0}
                  className="px-1.5 py-1 rounded-md text-[#4b5563] hover:text-[#111827] hover:bg-[#f3f4f6] disabled:opacity-30 cursor-pointer flex items-center gap-0.5 text-[11px] font-mono"
                  title="Tua nhanh 5 giây (phím →)"
                >
                  <span>+5s</span>
                  <FastForward className="w-3.5 h-3.5" />
                </button>
                <button
                  onClick={() =>
                    selectAndJumpToScene(Math.min(project.scenes.length - 1, selectedSceneIndex + 1))
                  }
                  disabled={selectedSceneIndex >= project.scenes.length - 1}
                  className="p-1.5 rounded-md text-[#4b5563] hover:text-[#111827] hover:bg-[#f3f4f6] disabled:opacity-30 cursor-pointer"
                  title="Cảnh tiếp"
                >
                  <SkipForward className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="flex items-center gap-2.5 text-[#6b7280]">
                <button
                  type="button"
                  onClick={cyclePlaybackRate}
                  className="px-2 py-0.5 rounded-md bg-[#f3f4f6] hover:bg-[#e5e7eb] border border-[#e5e7eb] text-[11px] font-mono font-semibold text-[#111827] cursor-pointer"
                  title="Đổi tốc độ phát preview (0.5x – 2x)"
                >
                  {playbackRate}×
                </button>

                <div className="hidden sm:flex items-center gap-1.5" title="Âm lượng giọng đọc">
                  <Volume2 className="w-3.5 h-3.5" />
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={project.voiceVolume}
                    onChange={(e) => updateActiveProject((p) => ({ ...p, voiceVolume: Number(e.target.value) }))}
                    className="custom-slider w-14 bg-[#e5e7eb]"
                  />
                </div>
                <div className="hidden sm:flex items-center gap-1.5" title="Âm lượng nhạc nền">
                  <Music2 className="w-3.5 h-3.5" />
                  <input
                    type="range"
                    min={0}
                    max={1}
                    step={0.05}
                    value={project.bgmVolume}
                    onChange={(e) => updateActiveProject((p) => ({ ...p, bgmVolume: Number(e.target.value) }))}
                    className="custom-slider w-14 bg-[#e5e7eb]"
                  />
                </div>
              </div>
            </div>
          </div>
        </section>

        {/* Right Focused Inspector Panel (pure white, generous breathing room) */}
        <aside className="w-[380px] xl:w-[430px] shrink-0 bg-white border-l border-[#e5e7eb] flex flex-col overflow-hidden">
          {/* Inspector Header */}
          <div className="h-12 shrink-0 px-4 border-b border-[#e5e7eb] flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-[13px] font-semibold text-[#111827]">
                {RAIL_ITEMS.find((r) => r.id === inspectorMode)?.label}
              </span>
              {selectedScene && inspectorMode !== 'export' && (
                <span className="text-xs font-mono text-[#6b7280] truncate">
                  · Cảnh #{String(selectedSceneIndex + 1).padStart(2, '0')}
                </span>
              )}
            </div>

            {project.scenes.length > 1 && inspectorMode !== 'export' && (
              <div className="flex items-center gap-1 shrink-0">
                <button
                  onClick={() => selectAndJumpToScene(Math.max(0, selectedSceneIndex - 1))}
                  disabled={selectedSceneIndex <= 0}
                  className="p-1 rounded-md hover:bg-[#f3f4f6] text-[#4b5563] disabled:opacity-30 cursor-pointer"
                  title="Cảnh trước"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  onClick={() =>
                    selectAndJumpToScene(Math.min(project.scenes.length - 1, selectedSceneIndex + 1))
                  }
                  disabled={selectedSceneIndex >= project.scenes.length - 1}
                  className="p-1 rounded-md hover:bg-[#f3f4f6] text-[#4b5563] disabled:opacity-30 cursor-pointer"
                  title="Cảnh sau"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {/* Inspector Body */}
          <div className="flex-1 overflow-y-auto p-4">
            {inspectorMode === 'story' && (
              <StoryTab
                project={project}
                selectedScene={selectedScene}
                selectedSceneIndex={selectedSceneIndex}
                providerConfig={providerConfig}
                modelItems={activeModelItems}
                modelsLoading={modelsLoading}
                onRefreshModels={() => refreshAccountModels(providerConfig)}
                onOpenSettings={() => setShowSettingsDrawer(true)}
                onUpdateProject={updateActiveProject}
                onAddScene={addScene}
                onNotify={notify}
              />
            )}

            {inspectorMode === 'visuals' && (
              <VisualsTab
                project={project}
                selectedScene={selectedScene}
                selectedSceneIndex={selectedSceneIndex}
                providerConfig={providerConfig}
                modelItems={activeModelItems}
                modelsLoading={modelsLoading}
                onRefreshModels={() => refreshAccountModels(providerConfig)}
                onChangeProvider={handleProviderChange}
                onOpenSettings={() => setShowSettingsDrawer(true)}
                onUpdateProject={updateActiveProject}
                onNotify={notify}
              />
            )}

            {inspectorMode === 'voice' && (
              <VoiceTab
                project={project}
                selectedScene={selectedScene}
                selectedSceneIndex={selectedSceneIndex}
                customApiKey={customApiKey}
                onUpdateProject={updateActiveProject}
                onNotify={notify}
              />
            )}

            {inspectorMode === 'export' && (
              <ExportTab
                project={project}
                exportPct={exportPct}
                exportStatus={exportStatus}
                isExporting={isExporting}
                onStartExport={handleStartExport}
                onCancelExport={handleCancelExport}
              />
            )}
          </div>
        </aside>
      </div>

      {/* 3. BOTTOM NLE FILMSTRIP TIMELINE (132px, clean light surface) */}
      <footer className="h-[132px] shrink-0 bg-white border-t border-[#e5e7eb] flex flex-col z-20">
        {/* Top Scrubber Ruler */}
        <div className="h-7 shrink-0 px-4 border-b border-[#f1f3f6] bg-[#fafbfc] flex items-center gap-3">
          <span className="text-[11px] font-medium text-[#6b7280] shrink-0">
            Timeline · {project.scenes.length} cảnh
          </span>
          <button
            type="button"
            disabled={
              qaAllRunning ||
              autoRunning ||
              !project.scenes.some((s) => Boolean(s.svgCode?.trim()))
            }
            onClick={runBatchQaAll}
            className="shrink-0 inline-flex items-center gap-1 px-2 py-0.5 rounded-md border border-[#cbd5e1] bg-white hover:bg-[#eff6ff] hover:border-[#3b82f6] text-[11px] font-semibold text-[#111827] hover:text-[#1d4ed8] transition cursor-pointer disabled:opacity-45"
            title="Chấm QA toàn bộ cảnh có SVG bằng Gemini Decision và gắn tick ✓ / ! trên từng cảnh"
          >
            {qaAllRunning ? (
              <Loader2 className="w-3 h-3 animate-spin text-[#2563eb]" />
            ) : (
              <ShieldCheck className="w-3 h-3 text-[#2563eb]" />
            )}
            {qaAllRunning ? `Đang chấm ${qaAllProgress}` : 'Chấm QA hết'}
          </button>
          <div className="flex-1 relative flex items-center">
            <input
              type="range"
              min={0}
              max={Math.max(1, totalDuration)}
              step={0.05}
              value={Math.min(currentTime, totalDuration)}
              onChange={(e) => seekToTime(Number(e.target.value))}
              className="custom-slider w-full"
              style={{
                background: `linear-gradient(to right, #3b82f6 ${
                  (currentTime / Math.max(1, totalDuration)) * 100
                }%, var(--studio-slider-track) ${(currentTime / Math.max(1, totalDuration)) * 100}%)`,
              }}
            />
          </div>
          <span className="text-[11px] font-mono tabular-nums text-[#4b5563] shrink-0">
            {totalDuration.toFixed(1)}s
          </span>
        </div>

        {/* Horizontal Scene Clips Track */}
        <div className="flex-1 min-h-0 px-3 py-2 flex items-center gap-2 overflow-x-auto bg-[#f8f9fb]">
          {sceneTimings.map(({ scene, index, duration }) => {
            const isSelected = scene.id === selectedScene?.id;
            const isPlayingThis = isPlaying && index === playingSceneIndex;
            const widthPx = Math.max(154, Math.min(276, Math.round(duration * 18)));
            const hasVisual = Boolean(scene.svgCode || scene.imageUrl);
            const hasVoice = Boolean(scene.audioUrl);

            return (
              <div
                key={scene.id}
                onClick={() => selectAndJumpToScene(index)}
                style={{ width: `${widthPx}px` }}
                className={`group relative h-full shrink-0 rounded-xl border overflow-hidden flex flex-col justify-between p-2.5 cursor-pointer transition ${
                  isSelected
                    ? 'bg-[#eff6ff] border-[#2563eb] shadow-[0_2px_8px_rgba(37,99,235,0.12)]'
                    : isPlayingThis
                    ? 'bg-white border-[#93c5fd]'
                    : 'bg-white border-[#e5e7eb] hover:border-[#cbd5e1] hover:shadow-xs'
                }`}
              >
                {/* Top row: index + title + hover actions */}
                <div className="flex items-start justify-between gap-1">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <span
                      className="w-2 h-2 rounded-full shrink-0"
                      style={{ backgroundColor: scene.accentColor || '#2563eb' }}
                    />
                    <span className="text-[11px] font-mono font-semibold text-[#4b5563] shrink-0">
                      {String(index + 1).padStart(2, '0')}
                    </span>
                    <span className="text-xs font-semibold text-[#111827] truncate">{scene.title}</span>
                  </div>

                  <div className="hidden group-hover:flex items-center gap-0.5 shrink-0 bg-white/95 border border-[#e5e7eb] rounded-md px-0.5 shadow-2xs">
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        moveScene(index, -1);
                      }}
                      disabled={index === 0}
                      className="p-0.5 text-[#4b5563] hover:text-[#111827] disabled:opacity-25 cursor-pointer"
                      title="Dịch trái"
                    >
                      <ChevronLeft className="w-3 h-3" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        moveScene(index, 1);
                      }}
                      disabled={index === project.scenes.length - 1}
                      className="p-0.5 text-[#4b5563] hover:text-[#111827] disabled:opacity-25 cursor-pointer"
                      title="Dịch phải"
                    >
                      <ChevronRight className="w-3 h-3" />
                    </button>
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        deleteScene(scene.id);
                      }}
                      className="p-0.5 text-[#6b7280] hover:text-[#e11d48] cursor-pointer"
                      title="Xóa cảnh"
                    >
                      <Trash2 className="w-3 h-3" />
                    </button>
                  </div>
                </div>

                {/* Middle narration snippet */}
                <p className="text-[11px] text-[#4b5563] line-clamp-1 leading-snug">
                  {scene.narration || scene.visualPrompt}
                </p>

                {/* Bottom row: duration + readiness icons */}
                <div className="flex items-center justify-between text-[11px]">
                  <span className="font-mono tabular-nums text-[#4b5563]">{duration.toFixed(1)}s</span>
                  <div className="flex items-center gap-1.5">
                    <span
                      title={hasVisual ? 'Đã có hình / SVG' : 'Chưa có hình'}
                      className={hasVisual ? 'text-[#16a34a]' : 'text-[#d1d5db]'}
                    >
                      <Code2 className="w-3.5 h-3.5" />
                    </span>
                    <span
                      title={hasVoice ? 'Đã có giọng đọc' : 'Chưa có giọng đọc'}
                      className={hasVoice ? 'text-[#2563eb]' : 'text-[#d1d5db]'}
                    >
                      <Mic className="w-3.5 h-3.5" />
                    </span>
                    {scene.svgQa && (
                      <span
                        title={
                          scene.svgQa.passed
                            ? `QA Đạt ${Math.round(scene.svgQa.score * 100)}%`
                            : `QA Cần xem lại (${Math.round(scene.svgQa.score * 100)}%): ${scene.svgQa.reasons.join(' · ')}`
                        }
                        className={`inline-flex items-center gap-0.5 px-1 py-0.2 rounded text-[9px] font-mono font-semibold border ${
                          scene.svgQa.passed
                            ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                            : 'bg-[#fffbeb] border-[#fde68a] text-[#b45309]'
                        }`}
                      >
                        {scene.svgQa.passed ? '✓' : '!'}
                        {Math.round(scene.svgQa.score * 100)}
                      </span>
                    )}
                    {scene.status === 'error' && (
                      <span className="w-2 h-2 rounded-full bg-[#e11d48]" title={scene.errorMessage || 'Lỗi'} />
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          <button
            onClick={addScene}
            className="h-full min-w-[98px] shrink-0 rounded-xl border border-dashed border-[#cbd5e1] bg-white/60 hover:bg-white hover:border-[#2563eb] text-[#6b7280] hover:text-[#2563eb] flex flex-col items-center justify-center gap-1 text-xs transition cursor-pointer"
          >
            <Plus className="w-4 h-4" />
            <span className="text-[11px] font-medium">Thêm cảnh</span>
          </button>
        </div>
      </footer>
        </div>
      )}

      {/* 4. AI SETTINGS SLIDE-OVER DRAWER */}
      {showSettingsDrawer && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/35 backdrop-blur-xs flex justify-end"
          onClick={() => setShowSettingsDrawer(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="studio-themed w-full max-w-xl h-full bg-white border-l border-[#e5e7eb] shadow-2xl flex flex-col overflow-hidden"
          >
            <div className="h-14 shrink-0 px-5 border-b border-[#e5e7eb] flex items-center justify-between">
              <div>
                <h2 className="text-sm font-semibold text-[#111827]">Cài đặt AI & Đồng bộ Model</h2>
                <p className="text-xs text-[#6b7280]">
                  Tự động lấy model mới nhất từ tài khoản hoặc danh mục công khai
                </p>
              </div>
              <button
                onClick={() => setShowSettingsDrawer(false)}
                className="p-1.5 rounded-lg text-[#6b7280] hover:text-[#111827] hover:bg-[#f3f4f6] cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 overflow-y-auto p-5 bg-[#fafbfc]">
              <SettingsTab
                project={project}
                providerConfig={providerConfig}
                modelItems={activeModelItems}
                modelSource={activeModelSource}
                accountLabel={activeAccountLabel}
                syncedAt={activeSyncedAt}
                modelsLoading={modelsLoading}
                onRefreshModels={refreshAccountModels}
                customGeminiVoiceKey={customApiKey}
                onChangeProvider={handleProviderChange}
                onChangeVoiceKey={handleApiKeyChange}
                onUpdateProject={updateActiveProject}
                onNotify={notify}
              />
            </div>
          </div>
        </div>
      )}

      {/* 5. PROJECTS MODAL */}
      {showProjectsModal && (
        <div
          className="fixed inset-0 z-40 bg-slate-900/35 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setShowProjectsModal(false)}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="studio-themed w-full max-w-lg bg-white border border-[#e5e7eb] rounded-2xl shadow-2xl overflow-hidden"
          >
            <div className="px-5 py-4 border-b border-[#e5e7eb] flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#111827]">Dự án của bạn ({projects.length})</h2>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => importBackupRef.current?.click()}
                  className="studio-btn-secondary px-2.5 py-1.5 text-xs flex items-center gap-1 cursor-pointer"
                  title="Khôi phục dự án từ file backup .json"
                >
                  <Upload className="w-3.5 h-3.5" /> Nhập backup
                </button>
                <button
                  onClick={createNewProject}
                  className="studio-btn-primary px-3 py-1.5 text-xs flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" /> Dự án mới
                </button>
                <button
                  onClick={() => setShowProjectsModal(false)}
                  className="p-1.5 rounded-lg text-[#6b7280] hover:text-[#111827] hover:bg-[#f3f4f6] cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div className="p-4 max-h-[60vh] overflow-y-auto space-y-2 bg-[#fafbfc]">
              {projects.map((p) => {
                const isCur = p.id === project.id;
                return (
                  <div
                    key={p.id}
                    onClick={() => {
                      setActiveId(p.id);
                      setSelectedSceneId(p.scenes[0]?.id || '');
                      setCurrentTime(0);
                      setIsPlaying(false);
                      setShowProjectsModal(false);
                    }}
                    className={`rounded-xl p-3.5 border flex items-center justify-between gap-3 cursor-pointer transition ${
                      isCur
                        ? 'bg-[#eff6ff] border-[#2563eb]'
                        : 'bg-white border-[#e5e7eb] hover:border-[#cbd5e1]'
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-[#111827] truncate">{p.title}</span>
                        {isCur && <CheckCircle2 className="w-4 h-4 text-[#2563eb] shrink-0" />}
                      </div>
                      <p className="text-xs text-[#6b7280] mt-0.5 font-mono tabular-nums">
                        {p.scenes.length} cảnh · {getTotalDuration(p.scenes).toFixed(1)}s · {p.aspectRatio}
                      </p>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          exportProjectBackup(p);
                        }}
                        className="p-1.5 rounded-md text-[#6b7280] hover:text-[#2563eb] hover:bg-[#eff6ff] cursor-pointer"
                        title="Tải backup đầy đủ (.json) gồm SVG, Cast, Animation & Giọng đọc"
                      >
                        <Download className="w-3.5 h-3.5" />
                      </button>
                      <button
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteProject(p.id);
                        }}
                        className="p-1.5 rounded-md text-[#6b7280] hover:text-[#e11d48] hover:bg-[#fff1f2] cursor-pointer"
                        title="Xóa dự án"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      )}

      {/* Toast Notification */}
      {toast && (
        <div
          className={`fixed bottom-[144px] left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl border text-xs font-medium shadow-lg backdrop-blur-md ${
            toast.tone === 'err'
              ? 'bg-[#e11d48] border-[#be123c] text-white'
              : 'bg-[#18181b] border-[#27272a] text-white'
          }`}
        >
          {toast.msg}
        </div>
      )}
    </>
  );
}

export type LlmProtocol = 'gemini' | 'openai-chat' | 'openai-responses' | 'anthropic' | 'opencode-cli';

export type LlmAuthMode = 'api-key' | 'chatgpt-oauth' | 'google-oauth' | 'opencode-cli';

export interface BatchChunkConfig {
  /** Number of SVG scenes sent together in 1 request (1..6) */
  svgScenesPerChunk: number;
  /** Number of story scenes generated per chunk (0 = all at once, >0 = split into chunks) */
  storyScenesPerChunk: number;
  /** Wait seconds between consecutive chunks (0..15) */
  delayBetweenChunksSec: number;
  /** Max output tokens for SVG calls (0 = auto scale by chunk size) */
  maxOutputTokens: number;
  /** Auto-retry missing/broken scenes individually (1 per request) when a multi-scene chunk partially fails */
  autoFallbackSingle: boolean;
}

export const DEFAULT_BATCH_CONFIG: BatchChunkConfig = {
  svgScenesPerChunk: 1,
  storyScenesPerChunk: 0,
  delayBetweenChunksSec: 3,
  maxOutputTokens: 0,
  autoFallbackSingle: true,
};

export interface BatchProfilePreset {
  id: 'weak' | 'balanced' | 'strong';
  label: string;
  desc: string;
  config: BatchChunkConfig;
}

export const BATCH_PROFILE_PRESETS: BatchProfilePreset[] = [
  {
    id: 'weak',
    label: 'Model yếu / Local',
    desc: '1 cảnh SVG/lần · Kịch bản 4 cảnh/chunk · An toàn nhất',
    config: {
      svgScenesPerChunk: 1,
      storyScenesPerChunk: 4,
      delayBetweenChunksSec: 3,
      maxOutputTokens: 8192,
      autoFallbackSingle: true,
    },
  },
  {
    id: 'balanced',
    label: 'Tầm trung / Flash',
    desc: '2 cảnh SVG/lần · Kịch bản 6 cảnh/chunk · Tiết kiệm ~50%',
    config: {
      svgScenesPerChunk: 2,
      storyScenesPerChunk: 6,
      delayBetweenChunksSec: 2,
      maxOutputTokens: 0,
      autoFallbackSingle: true,
    },
  },
  {
    id: 'strong',
    label: 'Model mạnh / Flagship',
    desc: '4 cảnh SVG/lần · Kịch bản 1 phát · Tiết kiệm 3–4× token',
    config: {
      svgScenesPerChunk: 4,
      storyScenesPerChunk: 0,
      delayBetweenChunksSec: 1,
      maxOutputTokens: 32768,
      autoFallbackSingle: true,
    },
  },
];

export function resolveBatchConfig(raw?: Partial<BatchChunkConfig>): BatchChunkConfig {
  const clampInt = (val: unknown, min: number, max: number, fallback: number) => {
    const n = typeof val === 'number' ? Math.round(val) : Number.parseInt(String(val ?? ''), 10);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(min, Math.min(max, n));
  };
  return {
    svgScenesPerChunk: clampInt(raw?.svgScenesPerChunk, 1, 6, DEFAULT_BATCH_CONFIG.svgScenesPerChunk),
    storyScenesPerChunk: clampInt(raw?.storyScenesPerChunk, 0, 20, DEFAULT_BATCH_CONFIG.storyScenesPerChunk),
    delayBetweenChunksSec: clampInt(raw?.delayBetweenChunksSec, 0, 15, DEFAULT_BATCH_CONFIG.delayBetweenChunksSec),
    maxOutputTokens:
      raw?.maxOutputTokens === 0
        ? 0
        : clampInt(raw?.maxOutputTokens, 0, 65536, DEFAULT_BATCH_CONFIG.maxOutputTokens),
    autoFallbackSingle:
      typeof raw?.autoFallbackSingle === 'boolean'
        ? raw.autoFallbackSingle
        : DEFAULT_BATCH_CONFIG.autoFallbackSingle,
  };
}

export interface LlmProviderConfig {
  presetId: string;
  protocol: LlmProtocol;
  baseUrl: string;
  apiKey: string;
  authMode?: LlmAuthMode;
  customModels?: string[];
  batchConfig?: BatchChunkConfig;
}

export interface ProviderPreset {
  id: string;
  name: string;
  protocol: LlmProtocol;
  baseUrl: string;
  defaultModel: string;
  note: string;
  authMode?: LlmAuthMode;
}

export const PROVIDER_PRESETS: ProviderPreset[] = [
  {
    id: 'gemini',
    name: 'Google Gemini (AI Studio)',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-3.8-flash',
    note: 'Mặc định · dùng GEMINI_API_KEY trong .env.local',
    authMode: 'api-key',
  },
  {
    id: 'gemini-oauth',
    name: 'Google Gemini (OAuth 2.0)',
    protocol: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com',
    defaultModel: 'gemini-3.8-flash',
    note: 'Đăng nhập Google OAuth 2.0 (Google Cloud Desktop Client · không cần dán API key)',
    authMode: 'google-oauth',
  },
  {
    id: 'chatgpt-web',
    name: 'ChatGPT Web (Plus / Pro OAuth)',
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6-luna',
    note: 'Đăng nhập trực tiếp gói web ChatGPT (Sign in with ChatGPT · tự lấy model thật của acc)',
    authMode: 'chatgpt-oauth',
  },
  {
    id: 'moonagy',
    name: 'MoonAGY Local Gateway',
    protocol: 'gemini',
    baseUrl: 'http://127.0.0.1:24180',
    defaultModel: 'gpt-6-luna',
    note: 'Loopback gateway 127.0.0.1:24180 (Gemini wire)',
    authMode: 'api-key',
  },
  {
    id: 'openai',
    name: 'OpenAI (Chat Completions)',
    protocol: 'openai-chat',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6.2-sol',
    note: 'Chuẩn /v1/chat/completions',
  },
  {
    id: 'openai-responses',
    name: 'OpenAI (Responses API)',
    protocol: 'openai-responses',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-6.2-sol',
    note: 'Chuẩn /v1/responses',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    protocol: 'anthropic',
    baseUrl: 'https://api.anthropic.com',
    defaultModel: 'claude-sonnet-4-5',
    note: 'Chuẩn /v1/messages',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    protocol: 'openai-chat',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-6.2-sol',
    note: 'Tổng hợp nhiều model qua 1 API key',
  },
  {
    id: 'opencode',
    name: 'OpenCode (Free Models CLI)',
    protocol: 'opencode-cli',
    baseUrl: 'opencode://local',
    defaultModel: 'opencode/deepseek-v4.1-flash-free',
    note: 'Tận dụng các model miễn phí trên OpenCode CLI · tự đồng bộ model & có nút cài/update',
    authMode: 'opencode-cli',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    protocol: 'openai-chat',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-flash',
    note: 'DeepSeek V4.1 Flash / V4 Pro · chi phí thấp',
  },
  {
    id: 'groq',
    name: 'Groq',
    protocol: 'openai-chat',
    baseUrl: 'https://api.groq.com/openai/v1',
    defaultModel: 'llama-3.3-70b-versatile',
    note: 'Tốc độ cực nhanh',
  },
  {
    id: 'ollama',
    name: 'Ollama (Local)',
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen2.5-coder:14b',
    note: 'Chạy miễn phí trên GPU máy bạn',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio (Local)',
    protocol: 'openai-chat',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: 'local-model',
    note: 'Local server LM Studio',
  },
  {
    id: 'custom',
    name: 'Custom Endpoint',
    protocol: 'openai-chat',
    baseUrl: '',
    defaultModel: '',
    note: 'Tự nhập Base URL + chuẩn giao thức',
  },
];

export const DEFAULT_PROVIDER_CONFIG: LlmProviderConfig = {
  presetId: 'gemini',
  protocol: 'gemini',
  baseUrl: 'https://generativelanguage.googleapis.com',
  apiKey: '',
};

export type AspectRatio = '9:16' | '16:9' | '1:1';

export type CameraMotion = 'zoom-in' | 'zoom-out' | 'pan-left' | 'pan-right' | 'static';

export type SubtitleStyle = 'comic' | 'boxed' | 'minimal' | 'highlight';

export type SubtitleFontId = 'be-vietnam' | 'anton' | 'serif' | 'mono';

export interface VideoColorPalette {
  id: string;
  name: string;
  mood: string;
  bgColor: string;
  frameColor: string;
  sceneAccents: string[];
  subtitleColor: string;
  subtitleHighlightColor: string;
  subtitleStrokeColor: string;
  subtitleBgColor: string;
}

export const SUBTITLE_FONT_OPTIONS: { id: SubtitleFontId; label: string; cssFamily: string }[] = [
  { id: 'be-vietnam', label: 'Hiện đại (Sans)', cssFamily: '"Be Vietnam Pro", Arial, sans-serif' },
  { id: 'anton', label: 'Mạnh mẽ (Anton)', cssFamily: '"Anton", Impact, sans-serif' },
  { id: 'serif', label: 'Cổ điển (Serif)', cssFamily: 'Georgia, "Times New Roman", serif' },
  { id: 'mono', label: 'Kỹ thuật (Mono)', cssFamily: '"JetBrains Mono", Consolas, monospace' },
];

export const VIDEO_COLOR_PALETTES: VideoColorPalette[] = [
  {
    id: 'dark-manga-gold',
    name: 'Mực Vàng Noir',
    mood: 'Manga kinh điển',
    bgColor: '#0b0c0e',
    frameColor: '#eae3d2',
    sceneAccents: ['#ffd45a', '#f59e0b', '#fbbf24', '#f4f1ea'],
    subtitleColor: '#f4f1ea',
    subtitleHighlightColor: '#ffd45a',
    subtitleStrokeColor: '#0b0c0e',
    subtitleBgColor: '#101114',
  },
  {
    id: 'crimson-thriller',
    name: 'Đỏ Huyết Kịch Tính',
    mood: 'Kinh dị · Trinh thám',
    bgColor: '#0d0709',
    frameColor: '#fecdd3',
    sceneAccents: ['#e11d48', '#fb7185', '#f97316', '#fda4af'],
    subtitleColor: '#fff1f2',
    subtitleHighlightColor: '#fb7185',
    subtitleStrokeColor: '#120508',
    subtitleBgColor: '#1b0a10',
  },
  {
    id: 'midnight-rain',
    name: 'Xanh Đêm Mưa',
    mood: 'Sâu lắng · Tâm trạng',
    bgColor: '#070d17',
    frameColor: '#bae6fd',
    sceneAccents: ['#38bdf8', '#60a5fa', '#22d3ee', '#e0f2fe'],
    subtitleColor: '#f0f9ff',
    subtitleHighlightColor: '#38bdf8',
    subtitleStrokeColor: '#060c16',
    subtitleBgColor: '#0b1628',
  },
  {
    id: 'emerald-mystic',
    name: 'Rừng Ma Thuật',
    mood: 'Bí ẩn · Huyền ảo',
    bgColor: '#06110d',
    frameColor: '#a7f3d0',
    sceneAccents: ['#34d399', '#82b875', '#2dd4bf', '#d1fae5'],
    subtitleColor: '#ecfdf5',
    subtitleHighlightColor: '#34d399',
    subtitleStrokeColor: '#040d0a',
    subtitleBgColor: '#0a1d17',
  },
  {
    id: 'neon-violet',
    name: 'Tím Cyberpunk',
    mood: 'Tương lai · Neon',
    bgColor: '#0d0817',
    frameColor: '#e9d5ff',
    sceneAccents: ['#c084fc', '#e879f9', '#38bdf8', '#f5d0fe'],
    subtitleColor: '#faf5ff',
    subtitleHighlightColor: '#e879f9',
    subtitleStrokeColor: '#0c0518',
    subtitleBgColor: '#1a0e2e',
  },
  {
    id: 'warm-sepia',
    name: 'Hổ Phách Cổ Điển',
    mood: 'Hoài niệm · Điện ảnh',
    bgColor: '#140f0a',
    frameColor: '#fde68a',
    sceneAccents: ['#fb923c', '#f59e0b', '#eab308', '#fef3c7'],
    subtitleColor: '#fef3c7',
    subtitleHighlightColor: '#fb923c',
    subtitleStrokeColor: '#140d07',
    subtitleBgColor: '#21170e',
  },
  {
    id: 'pure-noir',
    name: 'Trắng Đen Điện Ảnh',
    mood: 'Tối giản · Tương phản cao',
    bgColor: '#080808',
    frameColor: '#e5e7eb',
    sceneAccents: ['#f4f4f5', '#d4d4d8', '#a1a1aa', '#ffffff'],
    subtitleColor: '#ffffff',
    subtitleHighlightColor: '#f4f4f5',
    subtitleStrokeColor: '#000000',
    subtitleBgColor: '#121212',
  },
  {
    id: 'sunset-rose',
    name: 'Hồng Hoàng Hôn',
    mood: 'Lãng mạn · Anime',
    bgColor: '#140a12',
    frameColor: '#fbcfe8',
    sceneAccents: ['#fb7185', '#f472b6', '#fbbf24', '#fda4af'],
    subtitleColor: '#fff5f7',
    subtitleHighlightColor: '#f472b6',
    subtitleStrokeColor: '#180814',
    subtitleBgColor: '#24101f',
  },
];

export function getVideoColorPalette(id?: string): VideoColorPalette {
  return VIDEO_COLOR_PALETTES.find((p) => p.id === id) || VIDEO_COLOR_PALETTES[0];
}

export type VoiceName = 'Charon' | 'Orus' | 'Puck' | 'Fenrir' | 'Aoede' | 'Kore';

export type StoryModel = string;

export type WeatherEffect = 'none' | 'rain' | 'fog' | 'embers' | 'snow' | 'stars';

export type SceneAnimationFx = 'parallax' | 'shake' | 'flicker' | 'heartbeat' | 'none';

export type SubjectAction = 'idle' | 'walk' | 'run' | 'tense' | 'static';

export type SceneTransition = 'fade' | 'flash' | 'cut';

export type SceneAmbience = 'none' | 'rain' | 'darkroom' | 'night';

export interface KeyframeAnimTrack {
  target: string;
  mode: 'tween' | 'oscillate' | 'flicker' | 'vibrate';
  fromT?: number;
  toT?: number;
  rot?: [number, number];
  tx?: [number, number];
  ty?: [number, number];
  scale?: [number, number];
  opacity?: [number, number];
  speed?: number;
  phase?: number;
}

export interface SceneSfxCue {
  atT: number;
  type: 'bass' | 'knock' | 'bell' | 'buzz';
  shake?: boolean;
}

export type TtsModel = string;

export type ImageModel = string;

export type StudioTab = 'projects' | 'story' | 'voice' | 'visuals' | 'export' | 'settings';

export interface EntityDefinition {
  /** Stable ASCII slug used in SVG IDs, e.g. "guard", "manager", "lobby" */
  id: string;
  /** Display name, e.g. "Nữ bảo vệ", "Ông quản lý" */
  label: string;
  /** Alternate names/phrases for safe alias matching in existing text */
  aliases?: string[];
  /** Concise visual model-sheet description (3–5 visible identifiers) */
  visualDesc: string;
}

export interface SvgAssetSnippet {
  kind: 'character' | 'location' | 'prop';
  entityId: string;
  /** Compacted SVG <g> markup (shared dw-* defs removed, decimals rounded) */
  svg: string;
  sourceSceneId: string;
  pinned?: boolean;
  rigIds: string[];
  pivots: Record<string, string>;
  viewBox: string;
  updatedAt: string;
}

export interface MotionStyleSignature {
  sourceSceneId: string;
  pinned?: boolean;
  strokeWidths: string[];
  paletteColors: string[];
  ambience?: SceneAmbience;
  sampleTracks: KeyframeAnimTrack[];
}

export interface ProjectSvgAssets {
  cast?: EntityDefinition[];
  locationCatalog?: EntityDefinition[];
  propCatalog?: EntityDefinition[];
  characters?: Record<string, SvgAssetSnippet>;
  locations?: Record<string, SvgAssetSnippet>;
  props?: Record<string, SvgAssetSnippet>;
  motionSignature?: MotionStyleSignature;
  /** Soft character budget for injected reference SVG markup (default 6000) */
  promptCharBudget?: number;
}

export interface SceneItem {
  id: string;
  order: number;
  title: string;
  narration: string;
  caption: string;
  visualPrompt: string;
  cameraMotion: CameraMotion;
  animationFx?: SceneAnimationFx;
  subjectAction?: SubjectAction;
  transition?: SceneTransition;
  weatherEffect?: WeatherEffect;
  accentColor: string;
  durationSec: number;
  /** Entity IDs present in this scene ([] explicitly means no characters) */
  characterIds?: string[];
  /** Location ID for this scene */
  locationKey?: string;
  /** Default true (opt-out with false): when a canonical SVG exists for locationKey, merge #bg and #mid verbatim instead of redrawing */
  lockLocationBg?: boolean;
  /** Default true (opt-out with false): when canonical SVGs exist for characterIds, merge #char-<id>-root verbatim (preserving model transform/placement) */
  lockCharacters?: boolean;
  /** Important recurring prop IDs present in this scene */
  propIds?: string[];
  /** Non-blocking continuity warnings emitted after SVG generation */
  continuityWarnings?: string[];
  svgCode?: string;
  animTracks?: KeyframeAnimTrack[];
  sfxCues?: SceneSfxCue[];
  ambience?: SceneAmbience;
  canvasCode?: string;
  imageUrl?: string;
  audioUrl?: string;
  audioDurationSec?: number;
  status: 'draft' | 'generating' | 'ready' | 'error';
  errorMessage?: string;
}

export interface StoryProject {
  id: string;
  title: string;
  styleBible?: string;
  svgAssets?: ProjectSvgAssets;
  updatedAt: string;
  aspectRatio: AspectRatio;
  voiceName: VoiceName;
  voiceStyle?: string;
  storyModel: StoryModel;
  canvasModel: StoryModel;
  ttsModel: TtsModel;
  imageModel: ImageModel;
  subtitleStyle: SubtitleStyle;
  colorPaletteId?: string;
  subtitleColor?: string;
  subtitleHighlightColor?: string;
  subtitleStrokeColor?: string;
  subtitleBgColor?: string;
  subtitleBgOpacity?: number;
  subtitleFont?: SubtitleFontId;
  subtitleFontScale?: number;
  subtitlePositionY?: number;
  subtitleUppercase?: boolean;
  showWaveform: boolean;
  showSceneBadge: boolean;
  filmGrain?: boolean;
  showPivots?: boolean;
  voiceVolume: number;
  bgmVolume: number;
  sfxEnabled?: boolean;
  bgmUrl?: string;
  bgmName?: string;
  scenes: SceneItem[];
}

export const ASPECT_DIMENSIONS: Record<AspectRatio, { width: number; height: number; label: string }> = {
  '9:16': { width: 1080, height: 1920, label: 'Dọc · TikTok / Reels / Shorts' },
  '16:9': { width: 1920, height: 1080, label: 'Ngang · YouTube' },
  '1:1': { width: 1080, height: 1080, label: 'Vuông · Feed' },
};

export const VOICE_OPTIONS: { id: VoiceName; label: string; gender: string; note: string }[] = [
  { id: 'Charon', label: 'Charon', gender: 'Nam', note: 'Trầm ấm, kể chuyện dài' },
  { id: 'Orus', label: 'Orus', gender: 'Nam', note: 'Vững vàng, thuyết minh' },
  { id: 'Puck', label: 'Puck', gender: 'Nam', note: 'Tươi sáng, năng động' },
  { id: 'Fenrir', label: 'Fenrir', gender: 'Nam', note: 'Mạnh mẽ, kịch tính' },
  { id: 'Aoede', label: 'Aoede', gender: 'Nữ', note: 'Truyền cảm, nhẹ nhàng' },
  { id: 'Kore', label: 'Kore', gender: 'Nữ', note: 'Rõ ràng, hiện đại' },
];

export const CAMERA_MOTION_OPTIONS: { id: CameraMotion; label: string }[] = [
  { id: 'zoom-in', label: 'Zoom in' },
  { id: 'zoom-out', label: 'Zoom out' },
  { id: 'pan-left', label: 'Lia trái' },
  { id: 'pan-right', label: 'Lia phải' },
  { id: 'static', label: 'Tĩnh' },
];

export const WEATHER_OPTIONS: { id: WeatherEffect; label: string }[] = [
  { id: 'none', label: 'Không' },
  { id: 'rain', label: 'Mưa rơi' },
  { id: 'fog', label: 'Sương mù' },
  { id: 'embers', label: 'Hạt sáng / Lửa' },
  { id: 'snow', label: 'Tuyết rơi' },
  { id: 'stars', label: 'Sao đêm' },
];

export const ANIMATION_FX_OPTIONS: { id: SceneAnimationFx; label: string }[] = [
  { id: 'parallax', label: 'Parallax 2.5D' },
  { id: 'shake', label: 'Rung chấn' },
  { id: 'flicker', label: 'Đèn chập chờn' },
  { id: 'heartbeat', label: 'Nhịp tim' },
  { id: 'none', label: 'Tĩnh' },
];

export const SUBJECT_ACTION_OPTIONS: { id: SubjectAction; label: string }[] = [
  { id: 'idle', label: 'Đứng yên (thở nhẹ)' },
  { id: 'walk', label: 'Đi bộ' },
  { id: 'run', label: 'Chạy gấp' },
  { id: 'tense', label: 'Run / Hồi hộp' },
  { id: 'static', label: 'Tĩnh hoàn toàn' },
];

export const TRANSITION_OPTIONS: { id: SceneTransition; label: string }[] = [
  { id: 'fade', label: 'Mờ dần (Fade)' },
  { id: 'flash', label: 'Chớp sáng' },
  { id: 'cut', label: 'Cắt nhanh' },
];

export const ACCENT_SWATCHES = ['#ffd45a', '#e11d48', '#38bdf8', '#82b875', '#ef5d4c', '#f4f1ea'];

export function createSceneId(): string {
  return `sc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

export const SCENE_GAP_SEC = 0.24;

export function getTotalDuration(scenes: SceneItem[], sceneGapSec = SCENE_GAP_SEC): number {
  if (scenes.length === 0) return 0;
  const gap = Math.max(0, Math.min(1.5, sceneGapSec));
  return scenes.reduce((sum, s) => sum + Math.max(1, s.audioDurationSec || s.durationSec || 5), 0) +
    gap * Math.max(0, scenes.length - 1);
}

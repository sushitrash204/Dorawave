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
  {
    id: 'sunny-comedy',
    name: 'Nắng Vàng Vui Tươi',
    mood: 'Truyện cười · Hoạt hình',
    bgColor: '#fffdf5',
    frameColor: '#1f2937',
    sceneAccents: ['#f59e0b', '#ef4444', '#0ea5e9', '#10b981'],
    subtitleColor: '#ffffff',
    subtitleHighlightColor: '#fde047',
    subtitleStrokeColor: '#1f2937',
    subtitleBgColor: '#1f2937',
  },
  {
    id: 'dora-sky',
    name: 'Xanh Doraemon',
    mood: 'Học đường · Gia đình',
    bgColor: '#eef6ff',
    frameColor: '#1e3a8a',
    sceneAccents: ['#2563eb', '#f59e0b', '#ef4444', '#38bdf8'],
    subtitleColor: '#ffffff',
    subtitleHighlightColor: '#fde047',
    subtitleStrokeColor: '#1e293b',
    subtitleBgColor: '#1e293b',
  },
  {
    id: 'pastel-sunset',
    name: 'Hoàng Hôn Pastel',
    mood: 'Anime ấm · Đời thường',
    bgColor: '#fff5f7',
    frameColor: '#4a2545',
    sceneAccents: ['#fb7185', '#fb923c', '#c084fc', '#facc15'],
    subtitleColor: '#fff7ed',
    subtitleHighlightColor: '#fda4af',
    subtitleStrokeColor: '#4a2545',
    subtitleBgColor: '#3b1d36',
  },
  {
    id: 'warm-parchment',
    name: 'Giấy Màu Nước',
    mood: 'Nhẹ nhàng · Cổ tích',
    bgColor: '#f7f2e7',
    frameColor: '#4a3b2c',
    sceneAccents: ['#c27849', '#6d9b78', '#5b8fb9', '#d9a441'],
    subtitleColor: '#fffdf8',
    subtitleHighlightColor: '#f5d08a',
    subtitleStrokeColor: '#3e3124',
    subtitleBgColor: '#3e3124',
  },
];

export type ArtStyleId =
  | 'ink-noir'
  | 'minimal-dark-paper'
  | 'lineless-flat'
  | 'comedy-flat'
  | 'doraemon-comic'
  | 'anime-warm'
  | 'watercolor'
  | 'custom';

export interface ArtStylePreset {
  id: ArtStyleId;
  name: string;
  mood: string;
  isDark: boolean;
  defaultPaletteId: string;
  defaultFilmGrain: boolean;
  defaultStyleBible: string;
  storyPromptHint: string;
  svgPersona: string;
  svgArtDirection: string;
  svgTextureHint: string;
  svgFaceHint: string;
  svgBottomZoneHint: string;
  fallbackVisualPromptPrefix: string;
}

export const ART_STYLE_PRESETS: ArtStylePreset[] = [
  {
    id: 'ink-noir',
    name: 'Dark Manga Ink-Noir',
    mood: 'Kinh dị · Trinh thám · Bí ẩn',
    isDark: true,
    defaultPaletteId: 'dark-manga-gold',
    defaultFilmGrain: true,
    defaultStyleBible:
      'Phong cách Film-Noir / Dark Manga Ink-Noir đơn sắc: CHỈ dùng bảng màu mực đen than (#0b0c0e), xám đậm/nhạt (#1a1c22, #4a4d55, #8a8882) và trắng ngà (#eae3d2) làm viền sáng/highlight, nét mực 2-3px sắc, dùng hatch/halftone. Có thể điểm rất ít đỏ sẫm (#c41e3a) hoặc vàng mờ khi cảnh nhấn mạnh đèn/nguy hiểm. Chừa 24% đáy tối cho phụ đề.',
    storyPromptHint: 'phong cách Dark Manga Ink-Noir đơn sắc đen-xám-trắng ngà tương phản cao, ánh sáng kịch tính',
    svgPersona: 'You are a master Dark-Manga Motion Comic Director & Technical SVG Rigging Artist.',
    svgArtDirection:
      'STRICT MONOCHROME DARK MANGA / FILM-NOIR INK PALETTE: use ONLY deep ink black (#0b0c0e), charcoal (#181a20), neutral slate greys (#3a3d45, #6c6e73, #a8a49c), and warm ivory-cream (#eae3d2) for skin highlights, eyes, and rim-light edges — NO navy blue walls, NO peach/pink skin, NO colorful pastel shirts (only a tiny moody crimson/amber light accent if the scene calls for it). Crisp ink outlines (2-3px), strong chiaroscuro shadows, and clean manga hatch/halftone shading.',
    svgTextureHint: `- SHARED PRE-LOADED MANGA TEXTURES (ALREADY INJECTED — USE THEM DIRECTLY without redefining!):
  * url(#dw-hatch) — diagonal ink hatching for shadows & coats
  * url(#dw-cross) — dense cross-hatching for deep noir walls & corners
  * url(#dw-halftone) — manga screentone dots for midtones & skies
  * url(#dw-brick) — dark brick wall texture
  * url(#dw-wood) — dark wood grain for tables, doors & floors
  * url(#dw-red-cone), url(#dw-warm-cone), url(#dw-cold-glow) — volumetric radial light cones/glows`,
    svgFaceHint:
      'Otherwise, use clean manga anatomy with crisp 2-3px ink edges and subtle rim-light.',
    svgBottomZoneHint: 'Keep bottom 24% dark for subtitles.',
    fallbackVisualPromptPrefix: 'Dark cinematic manga illustration',
  },
  {
    id: 'minimal-dark-paper',
    name: 'Giấy Đen Tối Giản (Viền mảnh)',
    mood: 'Kinh dị · Tối giản · Mắt quầng thâm',
    isDark: true,
    defaultPaletteId: 'dark-manga-gold',
    defaultFilmGrain: true,
    defaultStyleBible:
      'Phong cách Minimalist Dark Paper Cut-Out: nền đen xám mờ (#121316) phủ film grain, mọi vật thể & nội thất là hình học tối giản phẳng có viền mảnh màu kem/trắng xám (#c8c2b4, 3-4px), mảng màu xám/taupe dịu (#1b1d21, #6f6e68, #9a9388, #b4aea4), 1 nón sáng vàng mờ chiếu từ trần xuống. Nhân vật đầu tròn tối giản, tóc đen viền mảnh, mắt to tròn có quầng thâm đậm, mũi nét nhỏ. Không vẽ hatch/cross rườm rà.',
    storyPromptHint:
      'phong cách hoạt hình kinh dị tối giản nền đen nhám, viền mảnh màu kem, mảng xám phẳng, nón đèn vàng mờ',
    svgPersona:
      'You are a Minimalist Dark-Paper Cut-Out Horror Director & Technical SVG Artist (clean geometric vector aesthetic).',
    svgArtDirection:
      'EXTREMELY CLEAN minimalist flat geometric shapes on matte charcoal (#121316-#1b1d21). Outline EVERY major object, wall panel, door, bed, wardrobe, and character with a crisp uniform thin cream/off-white stroke (#c8c2b4, stroke-width 3-4). Fill shapes with muted flat grey/taupe/beige tones (#1a1b1f, #2c2e33, #6f6e68, #9a9388, #b4aea4). Keep compositions uncluttered, symmetrical, and eerie — NO complex anatomy, NO photorealism, NO messy jagged paths.',
    svgTextureHint: `- MINIMALIST LIGHTING & TEXTURE RULES:
  * DO NOT use heavy dw-hatch, dw-cross, or dense comic screentones — keep fills CLEAN and FLAT! (Dorawave automatically adds authentic live film grain over the canvas.)
  * Use 1 simple flat semi-transparent triangular/trapezoidal ceiling light cone (linearGradient warm charcoal #4e4635 -> #2a2721 at low opacity, or subtle url(#dw-warm-cone) / url(#dw-cold-glow)) to spotlight the subject.
  * Represent furniture as clean crisp rectangles/rounded-rects with tiny round knobs/peephole dots (#e6e1d4).`,
    svgFaceHint:
      'Draw the character with a simple rounded oval head (#9a9388 fill, #dcd6c9 3.5px stroke), short dark hair silhouette (#151619 fill, #e2ddd0 thin outline), big simple circular/oval staring eyes with dark under-eye circles (#32312e), tiny minimal nose line, and expressive simple mouth stroke (uneasy smile, straight tense line, or small O shock).',
    svgBottomZoneHint: 'Keep bottom 22% calm, dark, and uncluttered for readable subtitles.',
    fallbackVisualPromptPrefix: 'Minimalist dark paper cut-out horror illustration, thin cream outlines',
  },
  {
    id: 'lineless-flat',
    name: 'Lineless Flat Vector (Mịn, không viền)',
    mood: 'Kể chuyện · Bí ẩn · Hiện đại',
    isDark: true,
    defaultPaletteId: 'dark-manga-gold',
    defaultFilmGrain: false,
    defaultStyleBible:
      'Phong cách Lineless Flat Vector Storytelling / Mystery: màu phẳng mịn dịu mắt, mọi hình khối đều dùng stroke="none" (chỉ tách hình bằng tương phản màu và đổ bóng nhẹ). Nhân vật có khuôn mặt rõ ràng, da tự nhiên cân đối, biểu cảm đúng cảm xúc cảnh. Chỉ dùng gradient mềm cho ánh sáng đèn, trăng, cửa sổ và bầu trời.',
    storyPromptHint:
      'phong cách minh họa vector phẳng không viền (lineless flat vector), màu dịu hài hòa, ánh sáng có chiều sâu',
    svgPersona:
      'You are a master editorial 2D vector illustrator creating polished, lineless flat-vector SVG scenes.',
    svgArtDirection:
      'LINELESS flat-vector storytelling: set stroke="none" on ALL body, clothing, hair, furniture, and prop shapes. Separate shapes strictly through harmonious color contrast, subtle shading, and clean layering. Use smooth Bezier curves and natural proportions.',
    svgTextureHint: `- CLEAN LINELESS GRADIENTS:
  * Reserve <linearGradient> and <radialGradient> for sky, moon halo, warm lamp glows, and soft translucent light spill on floors.`,
    svgFaceHint:
      'Clean, symmetrical facial features (eyes, brows, subtle nose, mouth matching the scene mood) clearly below the hairline bangs.',
    svgBottomZoneHint: 'Keep bottom 24% clean and uncluttered for readable subtitles.',
    fallbackVisualPromptPrefix: 'Polished lineless editorial flat-vector storytelling illustration',
  },
  {
    id: 'comedy-flat',
    name: 'Hoạt hình / Truyện cười sáng màu',
    mood: 'Hài hước · Vui tươi · Nhẹ nhàng',
    isDark: false,
    defaultPaletteId: 'sunny-comedy',
    defaultFilmGrain: false,
    defaultStyleBible:
      'Phong cách hoạt hình truyện cười sáng màu (Flat Vector Comic): nền ban ngày tươi sáng, nét viền tròn sạch (#1f2937, 3-4px), màu sắc rực rỡ vui nhộn, nhân vật biểu cảm mắt/mày/miệng sinh động, không dùng bóng đen noir hay gạch chéo tối.',
    storyPromptHint: 'phong cách hoạt hình truyện cười sáng màu (bright flat comic), biểu cảm hài hước, ánh sáng ban ngày vui tươi',
    svgPersona: 'You are a master Comedy Cartoon & Bright Flat-Comic Motion Director & Technical SVG Rigging Artist.',
    svgArtDirection:
      'Same master Comedy Cartoon / Bright Flat-Vector Comic artist across EVERY scene: lively rounded dark-slate outlines (#1f2937, 3-4px), bright cheerful daylight colors, expressive squash-and-stretch poses, NO dark Film-Noir mood, NO black ink shadows.',
    svgTextureHint: `- CLEAN BRIGHT FILLS & GRADIENTS (DO NOT use dark noir textures dw-hatch, dw-cross, dw-brick, dw-wood, dw-red-cone, dw-warm-cone, dw-cold-glow unless a scene explicitly happens in a dark room):
  * Use crisp flat fills, cheerful sky/wall linearGradients, playful rounded shapes, soft pastel highlights, and clean cast shadows (soft blue-gray/warm-brown at 18–25% opacity).`,
    svgFaceHint:
      'Draw expressive cartoon faces (big readable eyes, animated eyebrows, funny/cheerful mouths, blush cheeks when fitting) unless the Style Bible explicitly forbids facial details.',
    svgBottomZoneHint:
      'Keep bottom 24% visually uncluttered (simple floor/grass/table edge in the bright palette) so subtitles stay easy to read.',
    fallbackVisualPromptPrefix: 'Bright cheerful flat-vector comedy comic illustration',
  },
  {
    id: 'doraemon-comic',
    name: 'Comic Doraemon / Học đường',
    mood: 'Đời thường · Gia đình · Học đường',
    isDark: false,
    defaultPaletteId: 'dora-sky',
    defaultFilmGrain: false,
    defaultStyleBible:
      'Phong cách truyện tranh Nhật Bản tươi sáng (kiểu Doraemon / đời thường học đường): nét viền gọn tròn (#1e293b, 2.5-3.5px), tông xanh trời – trắng kem – vàng ấm, bối cảnh lớp học/nhà gỗ/công viên sáng sủa, nhân vật thân thiện dễ thương, biểu cảm rõ ràng.',
    storyPromptHint: 'phong cách truyện tranh Nhật Bản tươi sáng kiểu học đường/gia đình, bối cảnh sạch sẽ thân thiện, màu xanh trời và vàng ấm',
    svgPersona: 'You are a master Classic Japanese Family Comic / Slice-of-Life Anime Director & Technical SVG Rigging Artist.',
    svgArtDirection:
      'Same classic Japanese family-comic artist across EVERY scene: clean rounded outlines (#1e293b, 2.5-3.5px), crisp daylight cel-shading, cheerful sky-blue/cream/warm-wood palette, tidy everyday architecture (tatami room, classroom, neighborhood park, sliding doors). NO dark Film-Noir shadows.',
    svgTextureHint: `- CLEAN CEL-SHADING & LIGHT GRADIENTS (AVOID heavy dark noir hatching dw-hatch, dw-cross, dw-brick, dw-wood, dw-red-cone):
  * Use clean 2-tone cel shading, gentle sky/room gradients, soft warm window sunlight, and very light url(#dw-halftone) only as a delicate accent if desired.`,
    svgFaceHint:
      'Draw charming classic-manga expressive faces (clear eyes, lively eyebrows, warm smiles/surprised mouths) unless the Style Bible explicitly says otherwise.',
    svgBottomZoneHint:
      'Keep bottom 24% visually calm and uncluttered (simple floor, lawn, or clean foreground margin) for readable subtitles.',
    fallbackVisualPromptPrefix: 'Bright classic Japanese family comic illustration',
  },
  {
    id: 'anime-warm',
    name: 'Anime màu ấm / Lãng mạn',
    mood: 'Tình cảm · Chữa lành · Hoài niệm',
    isDark: false,
    defaultPaletteId: 'pastel-sunset',
    defaultFilmGrain: false,
    defaultStyleBible:
      'Phong cách anime màu ấm / chữa lành: ánh nắng chiều hoặc pastel mềm mại, nét viền nâu tím/xám ấm mảnh (1.5-2.5px), độ sâu khí quyển dịu, nhân vật thanh thoát giàu cảm xúc, tránh tông đen đặc.',
    storyPromptHint: 'phong cách anime màu ấm lãng mạn, ánh nắng pastel mềm mại, giàu cảm xúc',
    svgPersona: 'You are a master Warm Slice-of-Life Anime Art Director & Technical SVG Rigging Artist.',
    svgArtDirection:
      'Same warm slice-of-life anime artist across EVERY scene: delicate warm-tinted linework (1.5-2.5px, dark plum/slate instead of pure black), luminous golden-hour or pastel sky gradients, soft atmospheric depth, gentle rim sunlight. NO harsh Film-Noir darkness.',
    svgTextureHint: `- SOFT ANIME LIGHTING & GRADIENTS (DO NOT use harsh dark noir textures dw-hatch, dw-cross, dw-brick, dw-wood):
  * Use smooth linear/radial gradients for glowing skies, sunlit window beams, soft shadows, bokeh light dots, and delicate layered foliage/clouds.`,
    svgFaceHint:
      'Draw delicate expressive anime faces with warm eyes and subtle emotion unless the Style Bible explicitly forbids facial details.',
    svgBottomZoneHint:
      'Keep bottom 24% soft and uncluttered so live subtitles remain crisp and readable.',
    fallbackVisualPromptPrefix: 'Warm pastel slice-of-life anime illustration',
  },
  {
    id: 'watercolor',
    name: 'Màu nước / Kể chuyện nhẹ nhàng',
    mood: 'Cổ tích · Thơ mộng · Tâm sự',
    isDark: false,
    defaultPaletteId: 'warm-parchment',
    defaultFilmGrain: true,
    defaultStyleBible:
      'Phong cách tranh màu nước cổ tích / kể chuyện nhẹ nhàng: giấy kem ấm, các lớp màu loang dịu (radialGradient), nét mực nâu mềm (1.5-2px), không khí ấm áp thơ mộng, không dùng bóng đen đặc.',
    storyPromptHint: 'phong cách tranh minh họa màu nước nhẹ nhàng ấm áp, chất giấy cổ tích',
    svgPersona: 'You are a master Storybook Watercolor Illustrator & Technical SVG Rigging Artist.',
    svgArtDirection:
      'Same cozy storybook watercolor artist across EVERY scene: soft dark-sepia ink contours (1.5-2px), layered translucent-feeling warm gradients (cream, sage, terracotta, muted sky blue), gentle organic shapes. NO heavy black Film-Noir ink fills.',
    svgTextureHint: `- SOFT WATERCOLOR GRADIENTS (DO NOT use harsh dark noir textures dw-hatch, dw-cross, dw-brick, dw-wood, dw-red-cone):
  * Use overlapping soft radialGradients/linearGradients with reduced opacity (0.25–0.85) to mimic translucent watercolor washes over warm cream paper.`,
    svgFaceHint:
      'Draw gentle storybook faces with soft warm expressions unless the Style Bible explicitly forbids facial details.',
    svgBottomZoneHint:
      'Keep bottom 24% calm, softly washed, and uncluttered for readable subtitles.',
    fallbackVisualPromptPrefix: 'Soft cozy storybook watercolor illustration',
  },
  {
    id: 'custom',
    name: 'Tự nhập (Custom)',
    mood: 'Theo đúng mô tả của bạn',
    isDark: false,
    defaultPaletteId: 'dark-manga-gold',
    defaultFilmGrain: false,
    defaultStyleBible: '',
    storyPromptHint: 'bám sát phong cách nghệ thuật do người dùng mô tả trong Style Bible',
    svgPersona: 'You are a master Motion Comic Art Director & Technical SVG Rigging Artist.',
    svgArtDirection:
      'Follow the Global Story Style Bible as the SINGLE source of truth for linework, mood, lighting, color lightness, and character design across EVERY scene. Do NOT force Film-Noir/Dark-Manga unless the Style Bible asks for it.',
    svgTextureHint: `- OPTIONAL SHARED TEXTURES (ONLY use dark dw-* textures if the Global Story Style Bible calls for dark ink/manga shading):
  * url(#dw-hatch), url(#dw-cross), url(#dw-halftone), url(#dw-brick), url(#dw-wood), url(#dw-red-cone), url(#dw-warm-cone), url(#dw-cold-glow).
  * For bright/colorful/cartoon/watercolor styles, prefer clean gradients, flat fills, and soft shadows.`,
    svgFaceHint:
      'Draw character anatomy and facial expressions that match the Global Story Style Bible naturally.',
    svgBottomZoneHint:
      'Keep bottom 24% visually uncluttered (matching the scene palette) so subtitles stay legible.',
    fallbackVisualPromptPrefix: 'Cohesive illustrated motion-comic scene',
  },
];

export function getArtStylePreset(id?: string): ArtStylePreset {
  return ART_STYLE_PRESETS.find((s) => s.id === id) || ART_STYLE_PRESETS[0];
}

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

export type CharacterRigView = 'front' | 'side' | 'back';

export type PuppetHairStyle = 'messy-short' | 'neat-short' | 'bob' | 'long' | 'balding-gray';

export type PuppetOutfitStyle =
  | 'tshirt'
  | 'shirt'
  | 'jacket'
  | 'coat'
  | 'hoodie'
  | 'pajamas'
  | 'suit'
  | 'dress';

export type PuppetPose =
  | 'stand'
  | 'walk'
  | 'sit'
  | 'lie'
  | 'hold-phone'
  | 'peek'
  | 'scared'
  | 'wave'
  | 'point';

export type PuppetExpression =
  | 'neutral'
  | 'tired'
  | 'worried'
  | 'shocked'
  | 'creepy-smile'
  | 'angry'
  | 'happy'
  | 'silhouette'
  | 'nervous-sweat'
  | 'crying'
  | 'suspicious'
  | 'blank-stare';

export type PuppetShotType = 'normal' | 'phone-closeup' | 'eyes-closeup' | 'peephole-pov';

export type PuppetPropId =
  | 'none'
  | 'phone'
  | 'key'
  | 'flashlight'
  | 'cup'
  | 'mic'
  | 'binoculars';

export interface PuppetAppearance {
  skinColor: string;
  hairColor: string;
  hairStyle: PuppetHairStyle;
  outfitStyle?: PuppetOutfitStyle;
  shirtColor: string;
  accentColor?: string;
  pantsColor: string;
  shoeColor: string;
  outlineColor: string;
  rimColor: string;
  darkCircles?: boolean;
  silhouette?: boolean;
  build?: 'slim' | 'average' | 'broad';
  defaultExpression?: PuppetExpression;
  defaultProp?: PuppetPropId;
}

export interface ScenePuppetOverride {
  view?: CharacterRigView;
  mirror?: boolean;
  pose?: PuppetPose;
  expression?: PuppetExpression;
  outfitStyle?: PuppetOutfitStyle;
  heldProp?: PuppetPropId;
  shot?: PuppetShotType;
}

export type RigMotionMode = 'cutout' | 'articulated';
export type CharacterFacingOverride = 'auto' | 'front' | 'right' | 'left' | 'back';

export interface SvgAssetSnippet {
  kind: 'character' | 'location' | 'prop';
  entityId: string;
  /** Compacted SVG <g> markup (shared dw-* defs removed, decimals rounded). For characters, this is the canonical 'front' rig. */
  svg: string;
  /** Optional transparent PNG/WebP sprite URL saved under /api/upload-asset (0 token, crisp cutout art) */
  spriteUrl?: string;
  /** Per-character motion mode override ('cutout' safe breathing vs 'articulated' bone rotation) */
  motionMode?: RigMotionMode;
  /** Optional extra camera-angle SVG rigs for characters (side = facing right; left is auto-mirrored from side). */
  views?: Partial<Record<CharacterRigView, string>>;
  /** Optional parametric puppet config: when set, Dorawave renders exact articulated poses/views/props at 0 token! */
  puppetConfig?: PuppetAppearance;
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

export interface SceneSvgQaResult {
  passed: boolean;
  score: number;
  threshold: number;
  checks: Record<string, number>;
  reasons: string[];
  /** Actionable correction directive saved so the next manual redraw fixes the exact failure */
  feedbackForRetry?: string;
  modelUsed?: string;
  referenceUsed?: boolean;
  checkedAt: string;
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
  /** Optional per-scene puppet pose/expression/view/outfit/shot overrides (instant 0 token) */
  puppetOverride?: ScenePuppetOverride;
  /** Single authoritative facing override for ANY character asset in this scene (prevents double-mirroring) */
  facingOverride?: CharacterFacingOverride;
  /** Latest Gemini Decisions visual QA evaluation for this scene */
  svgQa?: SceneSvgQaResult;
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

export type ContinuityLockMode = 'auto' | 'soft' | 'hard';

export interface StoryProject {
  id: string;
  title: string;
  artStyleId?: ArtStyleId;
  styleBible?: string;
  /** Automatic continuity locking strategy: 'auto' (smart), 'soft' (reference only), or 'hard' (always merge verbatim) */
  continuityMode?: ContinuityLockMode;
  /** Default character rig motion mode: 'cutout' (safe breathing/parallax, no joint flipping) or 'articulated' */
  rigMotionMode?: RigMotionMode;
  /** Optional user-pasted sample SVG used as visual/code style reference */
  referenceSvg?: string;
  /** Enable automatic Gemini Decisions QA gate (keep if pass, retry if fail) */
  svgQaEnabled?: boolean;
  /** Pass threshold for Gemini Decisions QA (0.50..0.90, default 0.70) */
  svgQaThreshold?: number;
  /** Max automatic retries when a scene fails Gemini Decisions QA (0..3, default 0: review ticks first) */
  svgQaMaxRetries?: number;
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
  /** Per-project Edge TTS speaking rate offset in percent (e.g. -12 slow horror, -6 storytelling, 0 normal, +8 brisk) */
  voiceRate?: number;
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

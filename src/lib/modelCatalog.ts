import type { LlmProviderConfig } from '@/types/project';

export interface AccountModelItem {
  id: string;
  displayName?: string;
  badge?: string;
  created?: number;
}

const NON_TEXT_MODEL_RE =
  /(whisper|tts|dall-e|embedding|moderation|realtime|transcribe|audio|sora|babbage|davinci|gpt-image|imagen|veo|aqa|lyria|chirp|medlm|text-bison|chat-bison|code-bison|live-preview|native-audio|search-preview|omni-moderation|computer-use|decision-|gpt-live)/i;

export function isUsableTextModel(id: string): boolean {
  if (!id || !id.trim()) return false;
  if (NON_TEXT_MODEL_RE.test(id)) return false;
  return true;
}

/**
 * Dynamic version & tier scoring so future releases (GPT-7, Gemini 5, DeepSeek V5, etc.)
 * automatically float to the top without hardcoding specific version strings.
 */
function extractDynamicScore(item: AccountModelItem): number {
  const s = item.id.toLowerCase();
  let score = 0;

  // Extract major.minor version dynamically for major families
  const gptVer = s.match(/(?:^|\/)gpt-(\d+(?:\.\d+)?)/);
  if (gptVer) score += 200 + parseFloat(gptVer[1]) * 20;

  const gemVer = s.match(/(?:^|\/)gemini-(\d+(?:\.\d+)?)/);
  if (gemVer) score += 200 + parseFloat(gemVer[1]) * 20;
  if (s.includes('gemini-helium')) score += 276;

  const dsVer = s.match(/deepseek-v(\d+(?:\.\d+)?)/);
  if (dsVer) score += 200 + parseFloat(dsVer[1]) * 20;
  if (s === 'deepseek-flash' || s.endsWith('/deepseek-flash')) score += 285;

  const claudeVer = s.match(/claude-(?:opus|sonnet|haiku)-(\d+(?:[.-]\d+)?)/);
  if (claudeVer) score += 200 + parseFloat(claudeVer[1].replace('-', '.')) * 20;

  // Tier weighting within same generation
  if (s.includes('astra') || s.includes('neon') || s.includes('opus')) score += 12;
  else if (s.includes('sol') || s.includes('carbon') || s.includes('sonnet') || s.includes('pro')) score += 10;
  else if (s.includes('terra') || s.includes('hydrogen') || s.includes('codex')) score += 9;
  else if (s.includes('luna') || s.includes('helium') || s.includes('flash')) score += 8;
  else if (s.includes('mini') || s.includes('lite') || s.includes('haiku')) score += 5;

  // Prefer canonical aliases over dated snapshots
  if (/-\d{4}-\d{2}-\d{2}$/.test(s) || /-\d{3,4}$/.test(s)) score -= 35;
  if (s.includes(':free') || s.endsWith('-free')) score += 4;
  if (s.startsWith('opencode/deepseek')) score += 15;
  if (s.includes('preview') || s.includes('exp')) score -= 3;

  // Use recency timestamp when available (especially from live catalogs)
  if (item.created && item.created > 1_600_000_000) {
    score += Math.min(40, Math.max(0, (item.created - 1_700_000_000) / 3_000_000));
  }

  return score;
}

export function getModelBadge(modelId: string): string | undefined {
  const s = modelId.toLowerCase();
  if (s.includes('codex')) return 'Code / SVG mạnh';
  if (s.includes('astra') || s.includes('neon') || s.includes('carbon') || s.includes('opus') || s.includes('v4-pro')) {
    return 'Flagship · chất lượng cao';
  }
  if (s.includes('luna') || s.includes('flash-lite') || s.includes('mini') || s.includes('nano') || s.includes('haiku')) {
    return 'Nhanh · tiết kiệm';
  }
  if (s.includes('reasoner') || /(?:^|\/)o[134]/.test(s)) return 'Suy luận sâu';
  if (
    s.includes('sol') ||
    s.includes('terra') ||
    s.includes('hydrogen') ||
    s.includes('helium') ||
    s.includes('flash') ||
    s.includes('sonnet')
  ) {
    return 'Cân bằng · khuyên dùng';
  }
  if (s.includes('pro')) return 'Chất lượng cao';
  return undefined;
}

export function formatModelDisplayName(item: AccountModelItem): string {
  if (item.displayName && item.displayName.trim() && item.displayName.trim().toLowerCase() !== item.id.toLowerCase()) {
    return item.displayName.trim();
  }
  return item.id;
}

export function normalizeAndSortModelItems(rawItems: AccountModelItem[]): AccountModelItem[] {
  const map = new Map<string, AccountModelItem>();
  for (const item of rawItems) {
    const id = item.id?.trim();
    if (!id) continue;
    const prev = map.get(id);
    if (!prev || (!prev.displayName && item.displayName)) {
      map.set(id, {
        id,
        displayName: item.displayName?.trim() || prev?.displayName,
        badge: item.badge || getModelBadge(id),
        created: item.created || prev?.created,
      });
    }
  }

  const all = Array.from(map.values());
  const filtered = all.filter((m) => isUsableTextModel(m.id));
  const list = filtered.length > 0 ? filtered : all;

  return list.sort((a, b) => {
    const diff = extractDynamicScore(b) - extractDynamicScore(a);
    if (Math.abs(diff) > 0.01) return diff;
    return a.id.localeCompare(b.id);
  });
}

/**
 * Last-resort offline fallback only when BOTH live account API and live public catalog are unreachable.
 */
export function getFallbackModelsForProvider(provider: LlmProviderConfig): AccountModelItem[] {
  if (
    provider.authMode === 'chatgpt-oauth' ||
    provider.presetId === 'chatgpt-web' ||
    provider.presetId === 'openai' ||
    provider.presetId === 'openai-responses'
  ) {
    return normalizeAndSortModelItems([
      { id: 'gpt-6-luna', displayName: 'GPT-6 Luna' },
      { id: 'gpt-6.2-sol', displayName: 'GPT-6.2 Sol' },
      { id: 'gpt-6.1-terra', displayName: 'GPT-6.1 Terra' },
      { id: 'gpt-6.3-astra', displayName: 'GPT-6.3 Astra' },
    ]);
  }
  if (
    provider.authMode === 'google-oauth' ||
    provider.presetId === 'gemini' ||
    provider.presetId === 'gemini-oauth'
  ) {
    return normalizeAndSortModelItems([
      { id: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash' },
      { id: 'gemini-3.5-flash-lite', displayName: 'Gemini 3.5 Flash-Lite' },
      { id: 'gemini-4-hydrogen', displayName: 'Gemini 4 Hydrogen' },
      { id: 'gemini-helium', displayName: 'Gemini Helium' },
      { id: 'gemini-4-neon', displayName: 'Gemini 4 Neon' },
      { id: 'gemini-4-carbon', displayName: 'Gemini 4 Carbon' },
    ]);
  }
  if (provider.presetId === 'opencode' || provider.authMode === 'opencode-cli' || provider.protocol === 'opencode-cli') {
    return normalizeAndSortModelItems([
      { id: 'opencode/deepseek-v4.1-flash-free', displayName: 'DeepSeek V4.1 Flash Free', badge: 'Miễn phí · OpenCode' },
      { id: 'opencode/big-pickle', displayName: 'Big Pickle', badge: 'Miễn phí · OpenCode' },
      { id: 'opencode/mimo-v2.6-flash-free', displayName: 'MiMo-V2.6-Flash Free', badge: 'Miễn phí · OpenCode' },
      { id: 'opencode/nemotron-3.5-super-vl-free', displayName: 'Nemotron 3.5 Super VL Free', badge: 'Miễn phí · OpenCode' },
      { id: 'opencode/nemotron-3.5-lightning-free', displayName: 'Nemotron 3.5 Lightning Free', badge: 'Miễn phí · OpenCode' },
    ]);
  }
  if (provider.presetId === 'deepseek') {
    return normalizeAndSortModelItems([
      { id: 'deepseek-flash', displayName: 'DeepSeek V4.1 Flash' },
      { id: 'deepseek-v4-pro', displayName: 'DeepSeek V4 Pro' },
    ]);
  }
  if (provider.presetId === 'anthropic') {
    return normalizeAndSortModelItems([
      { id: 'claude-sonnet-4-5', displayName: 'Claude Sonnet 4.5' },
      { id: 'claude-opus-4-5', displayName: 'Claude Opus 4.5' },
      { id: 'claude-haiku-4-5', displayName: 'Claude Haiku 4.5' },
    ]);
  }
  if (provider.presetId === 'moonagy') {
    return normalizeAndSortModelItems([
      { id: 'gpt-6.2-sol', displayName: 'GPT-6.2 Sol' },
      { id: 'gpt-6-luna', displayName: 'GPT-6 Luna' },
      { id: 'gemini-4-neon', displayName: 'Gemini 4 Neon' },
    ]);
  }
  if (provider.presetId === 'ollama') {
    return normalizeAndSortModelItems([
      { id: 'qwen2.5-coder:14b', displayName: 'Qwen 2.5 Coder 14B' },
      { id: 'qwen2.5:7b', displayName: 'Qwen 2.5 7B' },
    ]);
  }
  return normalizeAndSortModelItems([
    { id: 'gpt-6-luna', displayName: 'GPT-6 Luna' },
    { id: 'gemini-3.8-flash', displayName: 'Gemini 3.8 Flash' },
    { id: 'deepseek-flash', displayName: 'DeepSeek V4.1 Flash' },
  ]);
}

export function getProviderDisplayLabel(provider: LlmProviderConfig): string {
  if (provider.authMode === 'chatgpt-oauth' || provider.presetId === 'chatgpt-web') return 'ChatGPT Web';
  if (provider.authMode === 'google-oauth' || provider.presetId === 'gemini-oauth') return 'Gemini OAuth';
  if (provider.authMode === 'opencode-cli' || provider.presetId === 'opencode' || provider.protocol === 'opencode-cli') {
    return 'OpenCode Free';
  }
  switch (provider.presetId) {
    case 'gemini':
      return 'Gemini AI Studio';
    case 'deepseek':
      return 'DeepSeek';
    case 'openai':
    case 'openai-responses':
      return 'OpenAI API';
    case 'anthropic':
      return 'Anthropic';
    case 'moonagy':
      return 'MoonAGY';
    case 'openrouter':
      return 'OpenRouter';
    case 'groq':
      return 'Groq';
    case 'ollama':
      return 'Ollama';
    case 'lmstudio':
      return 'LM Studio';
    default:
      return provider.protocol;
  }
}

export function getProviderCacheKey(provider: LlmProviderConfig): string {
  const mode = provider.authMode || 'api-key';
  return `${provider.presetId}:${mode}:${provider.baseUrl}`;
}

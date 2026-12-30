import { normalizeAndSortModelItems, type AccountModelItem } from '@/lib/modelCatalog';
import { getOpencodePublicFreeModels } from '@/lib/opencodeCli';

interface OpenRouterRawModel {
  id?: string;
  name?: string;
  created?: number;
}

interface CatalogCache {
  fetchedAt: number;
  raw: OpenRouterRawModel[];
}

const CACHE_TTL_MS = 6 * 60 * 60 * 1000; // 6 hours
let cache: CatalogCache | null = null;

async function fetchOpenRouterPublicModels(): Promise<OpenRouterRawModel[]> {
  if (cache && Date.now() - cache.fetchedAt < CACHE_TTL_MS && cache.raw.length > 0) {
    return cache.raw;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch('https://openrouter.ai/api/v1/models', {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return cache?.raw || [];
    const data = (await res.json()) as { data?: OpenRouterRawModel[] };
    const list = Array.isArray(data?.data) ? data.data : [];
    if (list.length > 0) {
      cache = { fetchedAt: Date.now(), raw: list };
    }
    return list;
  } catch {
    clearTimeout(timer);
    return cache?.raw || [];
  }
}

/**
 * Live auto-updating public model catalog (no API key required).
 * Ensures the UI always reflects latest OpenAI / Google / DeepSeek / Anthropic releases
 * even before the user signs in or adds an API key.
 */
export async function getLivePublicModelsForPreset(presetId: string): Promise<{
  items: AccountModelItem[];
  fetchedAt: number;
}> {
  if (presetId === 'opencode') {
    return getOpencodePublicFreeModels();
  }

  const raw = await fetchOpenRouterPublicModels();
  if (raw.length === 0) {
    return { items: [], fetchedAt: 0 };
  }

  if (presetId === 'openrouter') {
    const items = normalizeAndSortModelItems(
      raw
        .filter((m) => Boolean(m.id))
        .slice(0, 120)
        .map((m) => ({
          id: String(m.id),
          displayName: m.name ? String(m.name) : undefined,
          created: typeof m.created === 'number' ? m.created : undefined,
        }))
    ).slice(0, 40);
    return { items, fetchedAt: cache?.fetchedAt || Date.now() };
  }

  const vendorPrefix =
    presetId === 'chatgpt-web' || presetId === 'openai' || presetId === 'openai-responses'
      ? 'openai/'
      : presetId === 'gemini' || presetId === 'gemini-oauth'
      ? 'google/'
      : presetId === 'deepseek'
      ? 'deepseek/'
      : presetId === 'anthropic'
      ? 'anthropic/'
      : '';

  if (!vendorPrefix) {
    return { items: [], fetchedAt: cache?.fetchedAt || 0 };
  }

  const vendorItems: AccountModelItem[] = [];
  for (const m of raw) {
    const fullId = String(m.id || '');
    if (!fullId.startsWith(vendorPrefix)) continue;
    const stripped = fullId.slice(vendorPrefix.length);
    // Skip OpenRouter-only suffixed variants like :free / :extended when targeting direct provider API
    if (stripped.includes(':')) continue;
    // Clean display name (strip "OpenAI: ", "Google: ", "DeepSeek: " prefix)
    const cleanName = m.name ? String(m.name).replace(/^[A-Za-z0-9\s]+:\s*/, '').trim() : undefined;
    vendorItems.push({
      id: stripped,
      displayName: cleanName,
      created: typeof m.created === 'number' ? m.created : undefined,
    });
  }

  const sorted = normalizeAndSortModelItems(vendorItems).slice(0, 24);
  return { items: sorted, fetchedAt: cache?.fetchedAt || Date.now() };
}

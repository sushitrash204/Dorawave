import { NextRequest, NextResponse } from 'next/server';
import { resolveLlmProvider } from '@/lib/resolveProvider';
import { normalizeAndSortModelItems, type AccountModelItem } from '@/lib/modelCatalog';
import { getLivePublicModelsForPreset } from '@/lib/livePublicCatalog';
import { getChatGptPublicStatus } from '@/lib/chatgptOAuth';
import { getGooglePublicStatus } from '@/lib/googleOAuth';
import { getOpencodeLiveModels } from '@/lib/opencodeCli';

export async function GET(req: NextRequest) {
  const preset = req.nextUrl.searchParams.get('preset') || 'gemini';
  const live = await getLivePublicModelsForPreset(preset);
  return NextResponse.json({
    models: live.items.map((m) => m.id),
    modelItems: live.items,
    count: live.items.length,
    source: 'live-catalog',
    syncedAt: live.fetchedAt ? new Date(live.fetchedAt).toISOString() : new Date().toISOString(),
  });
}

export async function POST(req: NextRequest) {
  let presetId = '';
  let allowPublicFallback = false;

  try {
    const body = await req.json();
    presetId = String(body.presetId ?? '').trim();
    allowPublicFallback = Boolean(body.allowPublicFallback);

    const { protocol, baseUrl, apiKey, bearerToken, googleProjectId, authMode, isLocal } = await resolveLlmProvider(
      req,
      body
    );

    if (protocol === 'opencode-cli' || authMode === 'opencode-cli' || presetId === 'opencode') {
      const oc = await getOpencodeLiveModels(true);
      return NextResponse.json({
        models: oc.items.map((m) => m.id),
        modelItems: oc.items,
        count: oc.items.length,
        endpoint: oc.installed ? 'opencode models (CLI)' : 'https://opencode.ai/zen/v1/models',
        authMode: 'opencode-cli',
        accountLabel: oc.accountLabel || (oc.installed ? 'OpenCode CLI' : 'OpenCode Zen Catalog'),
        source: oc.source,
        syncedAt: oc.syncedAt,
      });
    }

    // If user hasn't configured credentials yet and caller allows public catalog fallback
    if (!apiKey && !bearerToken && !isLocal) {
      if (allowPublicFallback && presetId) {
        const live = await getLivePublicModelsForPreset(presetId);
        if (live.items.length > 0) {
          return NextResponse.json({
            models: live.items.map((m) => m.id),
            modelItems: live.items,
            count: live.items.length,
            source: 'live-catalog',
            endpoint: 'live-public-catalog',
            syncedAt: new Date(live.fetchedAt || Date.now()).toISOString(),
          });
        }
      }
      return NextResponse.json(
        { error: 'Chưa đăng nhập hoặc chưa có API key cho provider này.' },
        { status: 400 }
      );
    }

    let accountLabel = '';
    if (authMode === 'chatgpt-oauth') {
      const st = await getChatGptPublicStatus();
      accountLabel = st.email || st.name || 'ChatGPT Web';
    } else if (authMode === 'google-oauth') {
      const st = await getGooglePublicStatus();
      accountLabel = st.email || st.name || 'Google OAuth';
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15_000);

    try {
      if (protocol === 'gemini') {
        const useBearer = Boolean(bearerToken);
        const query = !useBearer && apiKey ? `?key=${encodeURIComponent(apiKey)}&pageSize=200` : '?pageSize=200';
        const url = `${baseUrl}/v1beta/models${query}`;
        const headers: Record<string, string> = {};
        if (useBearer && bearerToken) {
          headers['Authorization'] = `Bearer ${bearerToken}`;
          if (googleProjectId) headers['x-goog-user-project'] = googleProjectId;
        } else if (apiKey) {
          headers['x-goog-api-key'] = apiKey;
        }

        const res = await fetch(url, { headers, signal: controller.signal });
        clearTimeout(timer);
        const data = await res.json();
        if (!res.ok) {
          return NextResponse.json(
            { error: data?.error?.message || `Không lấy được danh sách model (HTTP ${res.status})` },
            { status: res.status }
          );
        }
        const rawModels = Array.isArray(data?.models) ? data.models : [];
        const rawItems: AccountModelItem[] = rawModels
          .filter((m: { supportedGenerationMethods?: string[] }) => {
            if (!Array.isArray(m.supportedGenerationMethods) || m.supportedGenerationMethods.length === 0) {
              return true;
            }
            return m.supportedGenerationMethods.includes('generateContent');
          })
          .map((m: { name?: string; id?: string; displayName?: string }) => ({
            id: String(m.name || m.id || '').replace(/^models\//, ''),
            displayName: m.displayName ? String(m.displayName) : undefined,
          }))
          .filter((m: AccountModelItem) => Boolean(m.id));

        const modelItems = normalizeAndSortModelItems(rawItems);
        if (modelItems.length === 0 && (presetId === 'moonagy' || baseUrl.includes(':24180'))) {
          return NextResponse.json(
            {
              error:
                'MoonAGY Gateway đang chạy nhưng hiện có 0 model được bật (no enabled providers or models). Hãy mở sidebar MoonAGY → gạt công tắc ON ở góc trên bên phải và vào tab Models bật ít nhất 1 model (như gpt-6-luna) rồi bấm Đồng bộ lại!',
            },
            { status: 400 }
          );
        }
        return NextResponse.json({
          models: modelItems.map((m) => m.id),
          modelItems,
          count: modelItems.length,
          rawCount: rawModels.length,
          endpoint: url.split('?')[0],
          authMode,
          accountLabel,
          source: 'account',
          syncedAt: new Date().toISOString(),
        });
      }

      if (protocol === 'anthropic') {
        const url = `${baseUrl}/v1/models`;
        const headers: Record<string, string> = { 'anthropic-version': '2023-06-01' };
        if (apiKey) headers['x-api-key'] = apiKey;
        const res = await fetch(url, { headers, signal: controller.signal });
        clearTimeout(timer);
        const data = await res.json();
        if (!res.ok) {
          return NextResponse.json(
            { error: data?.error?.message || `Không lấy được danh sách model Anthropic (HTTP ${res.status})` },
            { status: res.status }
          );
        }
        const rawArr = Array.isArray(data?.data) ? data.data : [];
        const rawItems: AccountModelItem[] = rawArr
          .map((m: { id?: string; display_name?: string }) => ({
            id: String(m.id || ''),
            displayName: m.display_name ? String(m.display_name) : undefined,
          }))
          .filter((m: AccountModelItem) => Boolean(m.id));
        const modelItems = normalizeAndSortModelItems(rawItems);
        if (modelItems.length === 0 && (presetId === 'moonagy' || baseUrl.includes(':24180'))) {
          return NextResponse.json(
            {
              error:
                'MoonAGY Gateway đang chạy nhưng hiện có 0 model được bật (no enabled providers or models). Hãy mở sidebar MoonAGY → gạt công tắc ON ở góc trên bên phải và vào tab Models bật ít nhất 1 model (như gpt-6-luna) rồi bấm Đồng bộ lại!',
            },
            { status: 400 }
          );
        }
        return NextResponse.json({
          models: modelItems.map((m) => m.id),
          modelItems,
          count: modelItems.length,
          rawCount: rawArr.length,
          endpoint: url,
          authMode,
          accountLabel,
          source: 'account',
          syncedAt: new Date().toISOString(),
        });
      }

      // OpenAI Sign in with ChatGPT (models[] with slug/display_name/visibility)
      // + OpenAI API / DeepSeek / OpenRouter / Ollama / LM Studio (data[] with id/name)
      const url = baseUrl.endsWith('/models') ? baseUrl : `${baseUrl}/models`;
      const headers: Record<string, string> = {};
      if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

      const res = await fetch(url, { headers, signal: controller.signal });
      clearTimeout(timer);
      const data = await res.json();
      if (!res.ok) {
        return NextResponse.json(
          { error: data?.error?.message || `Không lấy được danh sách model (HTTP ${res.status})` },
          { status: res.status }
        );
      }

      const rawItems: AccountModelItem[] = [];
      let rawCount = 0;

      if (Array.isArray(data?.models)) {
        rawCount = data.models.length;
        const hasVisibilityField = data.models.some((m: { visibility?: string }) => typeof m?.visibility === 'string');
        for (const m of data.models as Array<{
          slug?: string;
          id?: string;
          name?: string;
          display_name?: string;
          displayName?: string;
          visibility?: string;
          created?: number;
        }>) {
          if (hasVisibilityField && m.visibility && m.visibility !== 'list') continue;
          const id = String(m.slug || m.id || m.name || '').trim();
          if (!id) continue;
          rawItems.push({
            id,
            displayName: m.display_name || m.displayName || undefined,
            created: typeof m.created === 'number' ? m.created : undefined,
          });
        }
      } else if (Array.isArray(data?.data)) {
        rawCount = data.data.length;
        for (const m of data.data as Array<{
          id?: string;
          slug?: string;
          name?: string;
          display_name?: string;
          created?: number;
        }>) {
          const id = String(m.id || m.slug || m.name || '').trim();
          if (!id) continue;
          rawItems.push({
            id,
            displayName: m.display_name || (m.name && m.name !== id ? m.name : undefined),
            created: typeof m.created === 'number' ? m.created : undefined,
          });
        }
      }

      const modelItems = normalizeAndSortModelItems(rawItems);
      return NextResponse.json({
        models: modelItems.map((m) => m.id),
        modelItems,
        count: modelItems.length,
        rawCount,
        endpoint: url,
        authMode,
        accountLabel,
        source: 'account',
        syncedAt: new Date().toISOString(),
      });
    } catch (err) {
      clearTimeout(timer);
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? `Quá thời gian kết nối tới ${baseUrl}`
          : err instanceof Error
          ? `Không kết nối được ${baseUrl}: ${err.message}`
          : 'Lỗi kết nối provider.';
      return NextResponse.json({ error: msg }, { status: 502 });
    }
  } catch (err) {
    if (allowPublicFallback && presetId) {
      const live = await getLivePublicModelsForPreset(presetId);
      if (live.items.length > 0) {
        return NextResponse.json({
          models: live.items.map((m) => m.id),
          modelItems: live.items,
          count: live.items.length,
          source: 'live-catalog',
          endpoint: 'live-public-catalog',
          syncedAt: new Date(live.fetchedAt || Date.now()).toISOString(),
        });
      }
    }
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi đọc request.' },
      { status: 400 }
    );
  }
}

import type { LlmProtocol } from '@/types/project';
import { getGeminiApiKeyPool } from '@/lib/envKeys';
import { runOpencodePrompt } from '@/lib/opencodeCli';

export interface UnifiedLlmRequest {
  protocol: LlmProtocol;
  baseUrl: string;
  apiKey: string;
  bearerToken?: string;
  googleProjectId?: string;
  streamResponses?: boolean;
  model: string;
  fallbackModels?: string[];
  prompt: string;
  systemPrompt?: string;
  temperature?: number;
  maxOutputTokens?: number;
  jsonMode?: boolean;
  geminiSchema?: Record<string, unknown>;
  /** Optional Gemini 2.5 thinkingBudget override (-1 = dynamic, >0 = token budget, 0 = off) */
  thinkingBudget?: number;
  /** Optional Gemini 3.x native thinkingLevel ('LOW' | 'MEDIUM' | 'HIGH') */
  thinkingLevel?: 'LOW' | 'MEDIUM' | 'HIGH';
  timeoutMs?: number;
  abortSignal?: AbortSignal;
}

export interface UnifiedLlmResponse {
  text: string;
  modelUsed: string;
  protocolUsed: LlmProtocol;
  attempts: number;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

function normalizeBaseUrl(raw: string, protocol: LlmProtocol): string {
  if (protocol === 'opencode-cli') return 'opencode://local';
  const trimmed = raw.trim().replace(/\/+$/, '');
  if (trimmed) return trimmed;
  if (protocol === 'anthropic') return 'https://api.anthropic.com';
  if (protocol === 'openai-chat' || protocol === 'openai-responses') return 'https://api.openai.com/v1';
  return 'https://generativelanguage.googleapis.com';
}

function sanitizeModelId(raw: string, fallback: string): string {
  const s = raw.replace(/^models\//, '').trim();
  return /^[a-zA-Z0-9._:@/-]+$/.test(s) ? s : fallback;
}

function encodeModelPath(modelId: string): string {
  return modelId
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
}

async function callSingleProtocol(
  protocol: LlmProtocol,
  baseUrl: string,
  apiKey: string,
  model: string,
  req: UnifiedLlmRequest,
  signal: AbortSignal
): Promise<{ ok: boolean; status: number; text: string; errorMsg: string; retryAfterSec: number }> {
  const temperature = typeof req.temperature === 'number' ? req.temperature : 0.72;
  const maxTokens = req.maxOutputTokens || 8192;

  if (protocol === 'opencode-cli') {
    const res = await runOpencodePrompt({
      model,
      prompt: req.prompt,
      systemPrompt: req.systemPrompt,
      jsonMode: req.jsonMode,
      timeoutMs: req.timeoutMs || 90_000,
      signal,
    });
    return { ...res, retryAfterSec: 0 };
  }

  if (protocol === 'gemini') {
    const cleanModel = sanitizeModelId(model, 'gemini-3.5-flash-lite');
    const useBearer = Boolean(req.bearerToken);
    const queryKey = !useBearer && apiKey ? `?key=${encodeURIComponent(apiKey)}` : '';
    const url = `${baseUrl}/v1beta/models/${encodeModelPath(cleanModel)}:generateContent${queryKey}`;

    const generationConfig: Record<string, unknown> = {
      temperature,
      maxOutputTokens: maxTokens,
    };
    if (req.jsonMode) {
      generationConfig.responseMimeType = 'application/json';
      if (req.geminiSchema) generationConfig.responseSchema = req.geminiSchema;
    }
    // Respect explicit thinkingLevel (native for Gemini 3.x) or thinkingBudget (Gemini 2.5);
    // otherwise keep thinkingBudget: 0 on official Gemini 2.5/3.5 flash (non-lite, non-pro) for speed.
    const isGoogleOfficial = baseUrl.includes('generativelanguage.googleapis.com');
    const isGemini3 = cleanModel.includes('gemini-3');
    if (isGoogleOfficial) {
      if (req.thinkingLevel && isGemini3) {
        generationConfig.thinkingConfig = { thinkingLevel: req.thinkingLevel };
      } else if (typeof req.thinkingBudget === 'number') {
        generationConfig.thinkingConfig = { thinkingBudget: req.thinkingBudget };
      } else if (
        !cleanModel.includes('flash-lite') &&
        !cleanModel.includes('pro') &&
        (cleanModel.includes('2.5-flash') || cleanModel.includes('3.5-flash'))
      ) {
        generationConfig.thinkingConfig = { thinkingBudget: 0 };
      }
    }

    const body: Record<string, unknown> = {
      contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
      generationConfig,
    };
    if (req.systemPrompt) {
      body.systemInstruction = { parts: [{ text: req.systemPrompt }] };
    }

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (useBearer && req.bearerToken) {
      headers['Authorization'] = `Bearer ${req.bearerToken}`;
      if (req.googleProjectId) headers['x-goog-user-project'] = req.googleProjectId;
    } else if (apiKey) {
      headers['x-goog-api-key'] = apiKey;
    }

    const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
    const raw = await res.text();
    const retryAfterSec = Number(res.headers.get('retry-after')) || 0;
    let data: Record<string, unknown> = {};
    try {
      data = raw ? JSON.parse(raw) : {};
    } catch {}

    if (!res.ok) {
      const errObj = data?.error as { message?: string } | undefined;
      return {
        ok: false,
        status: res.status,
        text: '',
        errorMsg: errObj?.message || raw.slice(0, 220) || `HTTP ${res.status}`,
        retryAfterSec,
      };
    }

    const candidates = data?.candidates as
      | Array<{ content?: { parts?: Array<{ text?: string; thought?: boolean }> } }>
      | undefined;
    const rawParts = candidates?.[0]?.content?.parts || [];
    const nonThoughtParts = rawParts.filter((p) => !p.thought && typeof p.text === 'string');
    const partsToJoin = nonThoughtParts.length > 0 ? nonThoughtParts : rawParts;
    const text = partsToJoin.map((p) => p.text || '').join('');
    return { ok: true, status: res.status, text, errorMsg: '', retryAfterSec: 0 };
  }

  if (protocol === 'openai-chat') {
    const url = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
    const messages: Array<{ role: string; content: string }> = [];
    if (req.systemPrompt) messages.push({ role: 'system', content: req.systemPrompt });
    messages.push({ role: 'user', content: req.prompt });

    const isReasoningModel = /^(o[134]|gpt-[56]|deepseek-v4-pro|deepseek-reasoner)/i.test(model);
    const buildBody = (useMaxCompletionTokens: boolean, omitTemperature: boolean) => {
      const body: Record<string, unknown> = {
        model,
        messages,
      };
      if (!omitTemperature) body.temperature = temperature;
      if (useMaxCompletionTokens) body.max_completion_tokens = maxTokens;
      else body.max_tokens = maxTokens;
      if (req.jsonMode) {
        body.response_format = { type: 'json_object' };
      }
      return body;
    };

    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const sendChat = async (useMaxCompletionTokens: boolean, omitTemperature: boolean) => {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildBody(useMaxCompletionTokens, omitTemperature)),
        signal,
      });
      const raw = await res.text();
      const retryAfterSec = Number(res.headers.get('retry-after')) || 0;
      let data: Record<string, unknown> = {};
      try {
        data = raw ? JSON.parse(raw) : {};
      } catch {}
      return { res, raw, data, retryAfterSec };
    };

    let attempt = await sendChat(isReasoningModel, isReasoningModel);
    if (!attempt.res.ok && attempt.res.status === 400) {
      const errMsg = String((attempt.data?.error as { message?: string } | undefined)?.message || attempt.raw);
      if (/max_completion_tokens|max_tokens|temperature/i.test(errMsg)) {
        attempt = await sendChat(true, true);
      }
    }

    if (!attempt.res.ok) {
      const errObj = attempt.data?.error as { message?: string } | undefined;
      return {
        ok: false,
        status: attempt.res.status,
        text: '',
        errorMsg: errObj?.message || attempt.raw.slice(0, 220) || `HTTP ${attempt.res.status}`,
        retryAfterSec: attempt.retryAfterSec,
      };
    }

    const choices = attempt.data?.choices as Array<{ message?: { content?: string } }> | undefined;
    const text = choices?.[0]?.message?.content || '';
    return { ok: true, status: attempt.res.status, text, errorMsg: '', retryAfterSec: 0 };
  }

  if (protocol === 'openai-responses') {
    const url = baseUrl.endsWith('/responses') ? baseUrl : `${baseUrl}/responses`;
    const isReasoningModel = /^(o[134]|gpt-[56])/i.test(model);
    const useStream = Boolean(req.streamResponses);

    const buildBody = (omitTemperature: boolean) => {
      const body: Record<string, unknown> = {
        model,
        input: req.prompt,
        max_output_tokens: maxTokens,
      };
      if (useStream) {
        body.stream = true;
        body.store = false;
      }
      if (req.systemPrompt) body.instructions = req.systemPrompt;
      if (!omitTemperature) body.temperature = temperature;
      if (req.jsonMode) {
        body.text = { format: { type: 'json_object' } };
      }
      return body;
    };

    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      ...(useStream ? { Accept: 'text/event-stream' } : {}),
    };
    if (apiKey) headers['Authorization'] = `Bearer ${apiKey}`;

    const extractResponsesText = (payload: Record<string, unknown>): string => {
      let text = typeof payload.output_text === 'string' ? payload.output_text : '';
      if (!text && Array.isArray(payload.output)) {
        const parts: string[] = [];
        for (const item of payload.output as Array<{ content?: Array<{ text?: string }> }>) {
          if (Array.isArray(item.content)) {
            for (const c of item.content) {
              if (typeof c.text === 'string') parts.push(c.text);
            }
          }
        }
        text = parts.join('');
      }
      return text;
    };

    const parseSseResponses = (rawSse: string): { text: string; streamError?: string } => {
      let deltas = '';
      let completedText = '';
      let streamError: string | undefined;
      const lines = rawSse.split(/\r?\n/);
      for (const line of lines) {
        if (!line.startsWith('data:')) continue;
        const payloadStr = line.slice(5).trim();
        if (!payloadStr || payloadStr === '[DONE]') continue;
        try {
          const ev = JSON.parse(payloadStr) as Record<string, unknown>;
          const evType = String(ev.type || '');
          if (evType === 'response.output_text.delta' && typeof ev.delta === 'string') {
            deltas += ev.delta;
          } else if (evType === 'response.output_text.done' && typeof ev.text === 'string' && !deltas) {
            deltas = ev.text;
          } else if (evType === 'response.completed' && ev.response && typeof ev.response === 'object') {
            completedText = extractResponsesText(ev.response as Record<string, unknown>);
          } else if (evType === 'error' || evType === 'response.failed') {
            const errObj = (ev.error || (ev.response as { error?: { message?: string } } | undefined)?.error) as
              | { message?: string }
              | undefined;
            streamError = errObj?.message || 'OpenAI Responses stream báo lỗi.';
          }
        } catch {
          // ignore malformed event chunk
        }
      }
      return { text: deltas || completedText, streamError };
    };

    const sendResponses = async (omitTemperature: boolean) => {
      const res = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify(buildBody(omitTemperature)),
        signal,
      });
      const raw = await res.text();
      const contentType = res.headers.get('content-type') || '';
      const retryAfterSec = Number(res.headers.get('retry-after')) || 0;
      let data: Record<string, unknown> = {};
      if (!contentType.includes('text/event-stream')) {
        try {
          data = raw ? JSON.parse(raw) : {};
        } catch {}
      }
      return { res, raw, contentType, data, retryAfterSec };
    };

    let attempt = await sendResponses(isReasoningModel);
    if (!attempt.res.ok && attempt.res.status === 400) {
      const errMsg = String((attempt.data?.error as { message?: string } | undefined)?.message || attempt.raw);
      if (/temperature/i.test(errMsg)) {
        attempt = await sendResponses(true);
      }
    }

    if (!attempt.res.ok) {
      const errObj = attempt.data?.error as { message?: string } | undefined;
      return {
        ok: false,
        status: attempt.res.status,
        text: '',
        errorMsg: errObj?.message || attempt.raw.slice(0, 220) || `HTTP ${attempt.res.status}`,
        retryAfterSec: attempt.retryAfterSec,
      };
    }

    if (attempt.contentType.includes('text/event-stream') || attempt.raw.trimStart().startsWith('event:') || attempt.raw.trimStart().startsWith('data:')) {
      const parsed = parseSseResponses(attempt.raw);
      if (parsed.streamError && !parsed.text) {
        return { ok: false, status: 502, text: '', errorMsg: parsed.streamError, retryAfterSec: 0 };
      }
      return { ok: true, status: attempt.res.status, text: parsed.text, errorMsg: '', retryAfterSec: 0 };
    }

    const text = extractResponsesText(attempt.data);
    return { ok: true, status: attempt.res.status, text, errorMsg: '', retryAfterSec: 0 };
  }

  // Anthropic Messages API (/v1/messages)
  const url = baseUrl.endsWith('/v1/messages') ? baseUrl : `${baseUrl}/v1/messages`;
  const body: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    temperature,
    messages: [{ role: 'user', content: req.prompt }],
  };
  if (req.systemPrompt) body.system = req.systemPrompt;

  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    'anthropic-version': '2023-06-01',
  };
  if (apiKey) headers['x-api-key'] = apiKey;

  const res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal });
  const raw = await res.text();
  const retryAfterSec = Number(res.headers.get('retry-after')) || 0;
  let data: Record<string, unknown> = {};
  try {
    data = raw ? JSON.parse(raw) : {};
  } catch {}

  if (!res.ok) {
    const errObj = data?.error as { message?: string } | undefined;
    return {
      ok: false,
      status: res.status,
      text: '',
      errorMsg: errObj?.message || raw.slice(0, 220) || `HTTP ${res.status}`,
      retryAfterSec,
    };
  }

  const content = data?.content as Array<{ type?: string; text?: string }> | undefined;
  const text = (content || []).filter((c) => c.type === 'text').map((c) => c.text || '').join('');
  return { ok: true, status: res.status, text, errorMsg: '', retryAfterSec: 0 };
}

/**
 * Unified LLM caller supporting Gemini, OpenAI Chat, OpenAI Responses, and Anthropic
 * with exponential backoff retry and optional model fallback chain.
 */
function isQuotaExhaustedMessage(msg: string): boolean {
  return /(quota|insufficient[_ ]?(?:quota|balance|credit|fund)|billing|exceeded your current|daily limit|requests? per day|limit reached|hết hạn mức|hết quota)/i.test(
    msg
  );
}

function formatProviderError(status: number, model: string, rawMsg: string): string {
  const detail = rawMsg.trim().slice(0, 220);
  if (status === 401 || (status === 400 && /api[_ ]?key not valid|invalid api[_ ]?key/i.test(rawMsg))) {
    return `🔒 Key sai hoặc hết hạn (${model}, HTTP ${status}): ${detail}`;
  }
  if (status === 402 || (status === 429 && isQuotaExhaustedMessage(rawMsg))) {
    return `⚠️ Hết quota / hết credit hoặc chạm hạn mức ngày (${model}, HTTP ${status}): ${detail}`;
  }
  if (status === 429) {
    return `⏳ Chạm giới hạn tốc độ / rate limit (${model}, HTTP 429). Chờ vài giây rồi thử lại: ${detail}`;
  }
  if (status === 403) {
    return `⛔ Không có quyền gọi model "${model}" (HTTP 403 — kiểm tra gói tài khoản hoặc check-in free token): ${detail}`;
  }
  if (status === 404) {
    return `❓ Model "${model}" không tồn tại trên endpoint này (HTTP 404): ${detail}`;
  }
  if (status >= 500) {
    return `💥 Máy chủ API đang lỗi/quá tải (${model}, HTTP ${status}): ${detail}`;
  }
  return `${model} (HTTP ${status}): ${detail}`;
}

export async function callUnifiedLlm(req: UnifiedLlmRequest): Promise<UnifiedLlmResponse> {
  const baseUrl = normalizeBaseUrl(req.baseUrl, req.protocol);
  const timeoutMs = req.timeoutMs || 65_000;
  const isOfficialGemini = req.protocol === 'gemini' && baseUrl.includes('generativelanguage.googleapis.com');
  const keysToTry =
    isOfficialGemini && !req.bearerToken
      ? Array.from(new Set([req.apiKey, ...getGeminiApiKeyPool()].filter(Boolean)))
      : [req.apiKey];

  const modelsToTry = isOfficialGemini && req.fallbackModels?.length
    ? Array.from(new Set([req.model, ...req.fallbackModels].filter(Boolean)))
    : [req.model].filter(Boolean);

  if (modelsToTry.length === 0) {
    throw new Error('Chưa nhập mã model.');
  }

  const errors: string[] = [];
  let attempts = 0;

  for (const model of modelsToTry) {
    for (let keyIdx = 0; keyIdx < keysToTry.length; keyIdx++) {
      const currentKey = keysToTry[keyIdx];
      const hasNextKey = keyIdx < keysToTry.length - 1;
      let moveToNextKey = false;
      for (let retry = 0; retry <= 2; retry++) {
        if (req.abortSignal?.aborted) {
          const abortErr = new Error('Đã dừng bởi người dùng.');
          abortErr.name = 'AbortError';
          throw abortErr;
        }
        attempts++;
        const controller = new AbortController();
        const onExternalAbort = () => controller.abort();
        if (req.abortSignal) {
          req.abortSignal.addEventListener('abort', onExternalAbort, { once: true });
        }
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        try {
          const res = await callSingleProtocol(req.protocol, baseUrl, currentKey, model, req, controller.signal);
          clearTimeout(timer);
          if (req.abortSignal) req.abortSignal.removeEventListener('abort', onExternalAbort);

          if (res.ok) {
            return { text: res.text, modelUsed: model, protocolUsed: req.protocol, attempts };
          }

          const friendlyErr = formatProviderError(res.status, model, res.errorMsg);
          errors.push(friendlyErr);
          const quotaExhausted = res.status === 402 || isQuotaExhaustedMessage(res.errorMsg);
          const keyRotatable =
            hasNextKey &&
            (quotaExhausted ||
              res.status === 429 ||
              res.status === 401 ||
              res.status === 403 ||
              (res.status === 400 && /api[_ ]?key not valid|invalid api[_ ]?key/i.test(res.errorMsg)));
          if (keyRotatable) {
            moveToNextKey = true;
            break;
          }
          if (quotaExhausted) {
            // Do not burn extra retries when all keys' quota/daily limit are exhausted
            throw new Error(friendlyErr);
          }
          if (isRetryableStatus(res.status) && retry < 2) {
            if (req.abortSignal?.aborted) {
              const abortErr = new Error('Đã dừng bởi người dùng.');
              abortErr.name = 'AbortError';
              throw abortErr;
            }
            const delay = res.retryAfterSec > 0
              ? Math.min(res.retryAfterSec * 1000, 10_000)
              : 1400 * Math.pow(2, retry) + Math.floor(Math.random() * 350);
            await sleep(delay);
            continue;
          }
          if (isRetryableStatus(res.status) || res.status === 404) {
            break; // try next fallback model
          }
          throw new Error(friendlyErr);
        } catch (err) {
          clearTimeout(timer);
          if (req.abortSignal) req.abortSignal.removeEventListener('abort', onExternalAbort);
          if (req.abortSignal?.aborted) {
            const abortErr = new Error('Đã dừng bởi người dùng.');
            abortErr.name = 'AbortError';
            throw abortErr;
          }
          if (err instanceof Error && err.name === 'AbortError') {
            // Do NOT retry slow timeouts multiple times; surface immediately so UI never hangs for 4+ minutes
            const timeoutMsg = `⏱️ Model "${model}" quá thời gian chờ (${Math.round(timeoutMs / 1000)}s). Hãy giảm số cảnh/chunk, đổi model nhanh hơn, hoặc kiểm tra tốc độ API.`;
            errors.push(timeoutMsg);
            break;
          }
          if (
            err instanceof Error &&
            (err.message.startsWith(`${model}:`) ||
              err.message.startsWith(`${model} (HTTP `) ||
              /^[🔒⚠️⏳⛔❓💥⏱️]/.test(err.message))
          ) {
            throw err;
          }
          const msg = err instanceof Error ? err.message : 'Lỗi kết nối tới endpoint';
          errors.push(`🌐 Lỗi kết nối tới ${model}: ${msg}`);
          if (retry < 1) {
            await sleep(1200);
            continue;
          }
        }
      }
      if (!moveToNextKey) break;
    }
  }

  throw new Error(`Không gọi được provider (${req.protocol} @ ${baseUrl}):\n${errors.slice(-2).join(' | ')}`);
}

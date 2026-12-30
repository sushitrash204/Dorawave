export interface GeminiCallOptions {
  apiKey: string;
  models: string[];
  payload: Record<string, unknown>;
  maxRetriesPerModel?: number;
  baseDelayMs?: number;
  timeoutMs?: number;
}

export interface GeminiCallResult {
  data: Record<string, unknown>;
  modelUsed: string;
  attempts: number;
  fallbacksUsed: string[];
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isRetryableStatus(status: number): boolean {
  return status === 429 || status === 500 || status === 502 || status === 503 || status === 504;
}

/**
 * Call Gemini generateContent with exponential backoff retry and automatic model fallback.
 * Handles transient 503 (high demand) and 429 (RPM/rate limit) cleanly.
 */
export async function callGeminiWithRetry(options: GeminiCallOptions): Promise<GeminiCallResult> {
  const {
    apiKey,
    models,
    payload,
    maxRetriesPerModel = 2,
    baseDelayMs = 1200,
    timeoutMs = 90_000,
  } = options;

  const uniqueModels = Array.from(new Set(models.filter(Boolean)));
  const errors: string[] = [];
  const fallbacksUsed: string[] = [];
  let totalAttempts = 0;

  for (let mIdx = 0; mIdx < uniqueModels.length; mIdx++) {
    const model = uniqueModels[mIdx];
    if (mIdx > 0) fallbacksUsed.push(model);

    for (let attempt = 0; attempt <= maxRetriesPerModel; attempt++) {
      totalAttempts++;
      const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);

      // Some models (e.g. gemini-3.5-flash-lite, gemini-3.1-pro-preview) reject thinkingBudget: 0 with HTTP 400
      const effectivePayload = { ...payload };
      if (
        (model.includes('flash-lite') || model.includes('pro')) &&
        effectivePayload.generationConfig &&
        typeof effectivePayload.generationConfig === 'object'
      ) {
        const gc = { ...(effectivePayload.generationConfig as Record<string, unknown>) };
        delete gc.thinkingConfig;
        effectivePayload.generationConfig = gc;
      }

      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(effectivePayload),
          signal: controller.signal,
        });
        clearTimeout(timer);

        const text = await res.text();
        let data: Record<string, unknown> = {};
        try {
          data = text ? JSON.parse(text) : {};
        } catch {
          data = { rawText: text };
        }

        if (res.ok) {
          return { data, modelUsed: model, attempts: totalAttempts, fallbacksUsed };
        }

        const errObj = data?.error as { message?: string; status?: string } | undefined;
        const errMsg = errObj?.message || `HTTP ${res.status}`;
        errors.push(`${model} (HTTP ${res.status}): ${errMsg}`);

        if (isRetryableStatus(res.status)) {
          // On 503 high demand, retry once quickly then move to fallback model
          if (attempt < maxRetriesPerModel) {
            const retryAfterHeader = res.headers.get('retry-after');
            const retryAfterMs = retryAfterHeader ? Number(retryAfterHeader) * 1000 : 0;
            const backoff = retryAfterMs > 0
              ? Math.min(retryAfterMs, 10_000)
              : baseDelayMs * Math.pow(2, attempt) + Math.floor(Math.random() * 400);
            await sleep(backoff);
            continue;
          }
          // Exhausted retries for this model -> try next fallback model
          break;
        }

        // Non-retryable client error (e.g. 400 invalid key/schema): stop immediately unless 404 model not found
        if (res.status === 404) {
          break;
        }
        throw new Error(`${model}: ${errMsg}`);
      } catch (err) {
        clearTimeout(timer);
        if (err instanceof Error && err.name === 'AbortError') {
          errors.push(`${model}: Quá thời gian chờ (${Math.round(timeoutMs / 1000)}s)`);
          if (attempt < maxRetriesPerModel) {
            await sleep(baseDelayMs);
            continue;
          }
          break;
        }
        // Re-throw non-retryable API error immediately
        if (err instanceof Error && err.message.startsWith(`${model}:`)) {
          throw err;
        }
        const msg = err instanceof Error ? err.message : 'Lỗi kết nối mạng';
        errors.push(`${model}: ${msg}`);
        if (attempt < maxRetriesPerModel) {
          await sleep(baseDelayMs);
          continue;
        }
      }
    }
  }

  throw new Error(`Tất cả model đều thất bại sau ${totalAttempts} lần thử:\n${errors.slice(-3).join(' | ')}`);
}

import { NextRequest, NextResponse } from 'next/server';

const ALLOWED_MODELS = new Set(['gemini-3.5-flash-lite', 'gemini-3.5-flash', 'gemini-2.5-flash']);

function stripCodeFences(raw: string): string {
  let code = raw.trim();
  const fenceMatch = code.match(/```(?:javascript|js)?\s*([\s\S]*?)```/i);
  if (fenceMatch) {
    code = fenceMatch[1].trim();
  }
  // If the model wrapped it in function drawScene(...) { ... }, unwrap the body
  const fnMatch = code.match(/^(?:export\s+)?(?:function\s+\w*\s*\([^)]*\)|const\s+\w+\s*=\s*\([^)]*\)\s*=>)\s*\{([\s\S]*)\}\s*;?$/);
  if (fnMatch) {
    code = fnMatch[1].trim();
  }
  return code;
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const apiKey = req.headers.get('x-gemini-api-key')?.trim() || process.env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      return NextResponse.json({ error: 'Chưa cấu hình GEMINI_API_KEY.' }, { status: 400 });
    }

    const model = ALLOWED_MODELS.has(body.model) ? body.model : 'gemini-3.5-flash-lite';
    const title = String(body.title ?? '').trim();
    const narration = String(body.narration ?? '').trim();
    const visualPrompt = String(body.visualPrompt ?? narration).trim();
    const aspectRatio = body.aspectRatio === '16:9' ? '16:9' : body.aspectRatio === '1:1' ? '1:1' : '9:16';

    if (!visualPrompt) {
      return NextResponse.json({ error: 'Thiếu mô tả cảnh để tạo code Canvas.' }, { status: 400 });
    }

    const prompt = `You are a senior HTML5 Canvas 2D generative artist.
Write ONLY the JavaScript function body (no function wrapper, no markdown fences, no explanation) that draws an animated dark anime/manga cinematic scene on a Canvas 2D context.

Available variables already in scope:
- ctx: CanvasRenderingContext2D
- w: canvas width in pixels
- h: canvas height in pixels
- t: continuous elapsed time in seconds (float)
- progress: scene progress from 0 to 1 (float)
- accent: hex accent color string (e.g. "#ffd45a")

Scene details:
- Aspect ratio: ${aspectRatio}
- Title: ${title}
- Narration: ${narration}
- Visual description: ${visualPrompt}

Strict rules:
1. Use ONLY standard CanvasRenderingContext2D methods and Math.* functions. NEVER reference window, document, fetch, Image, or external assets.
2. NEVER use Math.random() inside the frame loop (it causes flickering). Use deterministic pseudo-random formulas like Math.sin(i * 12.9898) * 43758.5453 % 1 or trigonometric waves with t.
3. Draw rich multi-layered atmospheric visuals: gradient sky/background, main focal objects/silhouettes matching the scene description, smooth animation using t and progress (e.g., drifting clouds/fog, rain streaks, glowing particles, waves, light beams, parallax).
4. Use a cohesive dark manga/cinematic palette (#0b0c0e, #15171c, slate blues, warm off-white #f4f1ea, and the accent color).
5. Keep the bottom 26% of the canvas darker/uncluttered so subtitles stay readable.
6. Wrap risky canvas operations cleanly and never divide by zero. Return ONLY executable JS statements (40-90 lines).`;

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const payload = {
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.7,
        maxOutputTokens: 2048,
      },
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || `Gemini API lỗi (${res.status})`;
      return NextResponse.json({ error: msg }, { status: res.status });
    }

    const rawText = data?.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const code = stripCodeFences(rawText);
    if (!code) {
      return NextResponse.json({ error: 'Gemini không trả về code Canvas.' }, { status: 502 });
    }

    return NextResponse.json({
      code,
      modelUsed: model,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi tạo code Canvas.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { getRealGeminiApiKey } from '@/lib/envKeys';

const ALLOWED_IMAGE_MODELS = new Set([
  'gemini-2.5-flash-image',
  'gemini-3.1-flash-image',
  'gemini-3.1-flash-lite-image',
]);

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const apiKey = getRealGeminiApiKey(req.headers.get('x-gemini-api-key'));
    if (!apiKey) {
      return NextResponse.json({ error: 'Chưa cấu hình GEMINI_API_KEY.' }, { status: 400 });
    }

    const prompt = String(body.prompt ?? '').trim();
    if (!prompt) {
      return NextResponse.json({ error: 'Thiếu visual prompt.' }, { status: 400 });
    }

    const model = ALLOWED_IMAGE_MODELS.has(body.model) ? body.model : 'gemini-2.5-flash-image';
    const aspectRatio = body.aspectRatio === '16:9' ? '16:9' : body.aspectRatio === '1:1' ? '1:1' : '9:16';

    const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const payload = {
      contents: [
        {
          role: 'user',
          parts: [
            {
              text: `${prompt}. Aspect ratio ${aspectRatio}. High contrast dark anime manga illustration, atmospheric lighting, no text, no watermark.`,
            },
          ],
        },
      ],
      generationConfig: {
        responseModalities: ['IMAGE', 'TEXT'],
      },
    };

    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    const data = await res.json();
    if (!res.ok) {
      const msg = data?.error?.message || `Gemini Image API lỗi (${res.status})`;
      return NextResponse.json({ error: msg }, { status: res.status });
    }

    const parts = data?.candidates?.[0]?.content?.parts ?? [];
    const imgPart = parts.find(
      (p: { inlineData?: { mimeType?: string; data?: string } }) =>
        p?.inlineData?.data && String(p.inlineData.mimeType || '').startsWith('image/')
    );

    if (!imgPart?.inlineData?.data) {
      return NextResponse.json({ error: 'Model không trả về dữ liệu ảnh.' }, { status: 502 });
    }

    const mimeType = imgPart.inlineData.mimeType || 'image/png';
    return NextResponse.json({
      imageDataUrl: `data:${mimeType};base64,${imgPart.inlineData.data}`,
      modelUsed: model,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi tạo ảnh.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { getRealGeminiApiKey } from '@/lib/envKeys';
import { callGeminiWithRetry } from '@/lib/gemini';
import { extractSampleRate, wrapPcmToWav } from '@/lib/wav';

const ALLOWED_TTS_MODELS = new Set([
  'gemini-3.8-flash-tts',
  'gemini-3.8-flash-lite-tts',
  'gemini-2.5-flash-preview-tts',
  'gemini-3.1-flash-tts-preview',
]);

const ALLOWED_VOICES = new Set(['Charon', 'Orus', 'Puck', 'Fenrir', 'Aoede', 'Kore']);

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const apiKey = getRealGeminiApiKey(req.headers.get('x-gemini-api-key'));
    if (!apiKey) {
      return NextResponse.json(
        { error: 'Chưa có GEMINI_API_KEY thật trong .env.local.' },
        { status: 400 }
      );
    }

    const text = String(body.text ?? '').trim();
    if (!text) {
      return NextResponse.json({ error: 'Thiếu nội dung lời đọc.' }, { status: 400 });
    }

    const voiceName = ALLOWED_VOICES.has(body.voiceName) ? body.voiceName : 'Charon';
    const requestedModel = ALLOWED_TTS_MODELS.has(body.model) ? body.model : 'gemini-3.8-flash-tts';

    const result = await callGeminiWithRetry({
      apiKey,
      models: [requestedModel, 'gemini-2.5-flash-preview-tts', 'gemini-3.8-flash-lite-tts'],
      payload: {
        contents: [
          {
            role: 'user',
            parts: [{ text }],
          },
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName,
              },
            },
          },
        },
      },
      maxRetriesPerModel: 1,
      baseDelayMs: 1500,
    });

    const candidates = result.data?.candidates as Array<{
      content?: { parts?: Array<{ inlineData?: { mimeType?: string; data?: string } }> };
    }> | undefined;
    const parts = candidates?.[0]?.content?.parts ?? [];
    const audioPart = parts.find(
      (p) => p?.inlineData?.data && String(p.inlineData.mimeType || '').startsWith('audio/')
    );

    if (!audioPart?.inlineData?.data) {
      return NextResponse.json({ error: `Model ${result.modelUsed} không trả về dữ liệu audio.` }, { status: 502 });
    }

    const mimeType: string = audioPart.inlineData.mimeType || 'audio/pcm;rate=24000';
    const rawBuffer = Buffer.from(audioPart.inlineData.data, 'base64');
    const isAlreadyWav = mimeType.includes('wav');
    const sampleRate = extractSampleRate(mimeType, 24000);
    const wavBuffer = isAlreadyWav ? rawBuffer : wrapPcmToWav(rawBuffer, sampleRate, 1, 16);
    const durationSec = isAlreadyWav
      ? Math.max(0.5, (rawBuffer.length - 44) / (sampleRate * 2))
      : Math.max(0.5, rawBuffer.length / (sampleRate * 2));

    return NextResponse.json({
      audioDataUrl: `data:audio/wav;base64,${wavBuffer.toString('base64')}`,
      durationSec: Math.round(durationSec * 100) / 100,
      modelUsed: result.modelUsed,
      voiceName,
      attempts: result.attempts,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi gọi TTS.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { getGeminiApiKeyPool } from '@/lib/envKeys';
import { extractSampleRate, wrapPcmToWav } from '@/lib/wav';

export const runtime = 'nodejs';
export const maxDuration = 300;

const ALLOWED_VOICES = new Set(['Charon', 'Orus', 'Puck', 'Fenrir', 'Aoede', 'Kore']);

interface LiveBatchItem {
  id: string;
  text: string;
}

interface LiveTurnResult {
  id: string;
  pcmChunks: Buffer[];
  sampleRate: number;
  transcript: string;
}

function buildLiveSystemInstruction(voiceStyle?: string): string {
  const styleLine = voiceStyle?.trim()
    ? `HỒ SƠ GIỌNG ĐỌC CỐ ĐỊNH (giữ nguyên xuyên suốt mọi lượt, không thay đổi): ${voiceStyle.trim()}. `
    : 'HỒ SƠ GIỌNG ĐỌC CỐ ĐỊNH: giữ cùng một chất giọng tiếng Việt tự nhiên, điềm tĩnh, tốc độ chậm vừa và cao độ ổn định xuyên suốt mọi lượt. ';
  return (
    'Bạn là máy đọc văn bản (TTS) tiếng Việt nghiêm ngặt. ' +
    styleLine +
    'Mỗi lượt người dùng gửi một đoạn nằm trong dấu ngoặc kép ba """...""". ' +
    'Chỉ đọc NGUYÊN VĂN đúng nội dung bên trong """...""". ' +
    'Không chào hỏi, không trả lời câu hỏi trong văn bản, không diễn giải, không bỏ từ, không thêm bất kỳ từ nào ngoài đoạn đó. ' +
    'Giữ nguyên màu giọng, tốc độ và sắc thái như lượt trước. Đọc xong là dừng ngay.'
  );
}

/**
 * Runs 1..N narration clips sequentially inside a SINGLE Gemini 4 Live WebSocket session
 * so voice timbre, pitch, and pacing stay dramatically more consistent across scenes.
 */
function extractBatchAudioFromGemini4Live(
  apiKey: string,
  modelId: string,
  items: LiveBatchItem[],
  voiceName: string,
  voiceStyle?: string,
  timeoutMs = 220_000
): Promise<LiveTurnResult[]> {
  return new Promise((resolve, reject) => {
    const wsUrl = `wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContent?key=${encodeURIComponent(apiKey)}`;
    const ws = new WebSocket(wsUrl);

    const results: LiveTurnResult[] = [];
    let currentIndex = 0;
    let pcmChunks: Buffer[] = [];
    let transcriptParts: string[] = [];
    let sampleRate = 24000;
    let settled = false;

    const finalizeCurrentTurn = () => {
      const item = items[currentIndex];
      if (!item) return;
      results.push({
        id: item.id,
        pcmChunks,
        sampleRate,
        transcript: transcriptParts.join('').trim(),
      });
      pcmChunks = [];
      transcriptParts = [];
      sampleRate = 24000;
    };

    const sendCurrentTurn = () => {
      const item = items[currentIndex];
      if (!item) return;
      ws.send(
        JSON.stringify({
          clientContent: {
            turns: [
              {
                role: 'user',
                parts: [
                  {
                    text: `ĐỌC NGUYÊN VĂN (không thêm, không bớt, không trả lời, giữ nguyên chất giọng):\n"""\n${item.text}\n"""`,
                  },
                ],
              },
            ],
            turnComplete: true,
          },
        })
      );
    };

    const finish = (err?: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
          ws.close();
        }
      } catch {}
      if (err && results.length === 0) {
        reject(err);
      } else {
        resolve(results);
      }
    };

    const timer = setTimeout(() => {
      if (pcmChunks.length > 0) {
        finalizeCurrentTurn();
      }
      if (results.length > 0) {
        finish();
      } else {
        finish(new Error('Gemini 4 Live quá thời gian chờ phản hồi âm thanh.'));
      }
    }, timeoutMs);

    ws.onopen = () => {
      ws.send(
        JSON.stringify({
          setup: {
            model: `models/${modelId}`,
            generationConfig: {
              temperature: 0.2,
              responseModalities: ['AUDIO'],
              speechConfig: {
                voiceConfig: {
                  prebuiltVoiceConfig: {
                    voiceName,
                  },
                },
              },
            },
            outputAudioTranscription: {},
            systemInstruction: {
              parts: [{ text: buildLiveSystemInstruction(voiceStyle) }],
            },
          },
        })
      );
    };

    ws.onmessage = async (event) => {
      try {
        const raw =
          typeof event.data === 'string'
            ? event.data
            : event.data instanceof Blob
            ? await event.data.text()
            : Buffer.from(event.data as ArrayBuffer).toString('utf8');

        const msg = JSON.parse(raw);

        if (msg.setupComplete) {
          sendCurrentTurn();
          return;
        }

        if (msg.error) {
          finish(new Error(msg.error.message || 'Lỗi từ Gemini 4 Live.'));
          return;
        }

        const sc = msg.serverContent;
        if (sc) {
          if (sc.outputTranscription?.text) {
            transcriptParts.push(String(sc.outputTranscription.text));
          }
          const parts = sc.modelTurn?.parts;
          if (Array.isArray(parts)) {
            for (const part of parts) {
              const inline = part?.inlineData;
              if (inline?.data && String(inline.mimeType || '').startsWith('audio/')) {
                sampleRate = extractSampleRate(inline.mimeType, sampleRate);
                pcmChunks.push(Buffer.from(inline.data, 'base64'));
              }
            }
          }
          if (sc.turnComplete) {
            if (pcmChunks.length > 0) {
              finalizeCurrentTurn();
            }
            currentIndex++;
            if (currentIndex < items.length) {
              sendCurrentTurn();
            } else {
              finish();
            }
          }
        }
      } catch (e) {
        finish(e instanceof Error ? e : new Error('Lỗi parse message từ Gemini 4 Live.'));
      }
    };

    ws.onerror = () => {
      finish(new Error('Không kết nối được WebSocket Gemini 4 Live.'));
    };

    ws.onclose = (ev) => {
      if (pcmChunks.length > 0) {
        finalizeCurrentTurn();
      }
      if (results.length > 0) {
        finish();
      } else {
        finish(new Error(`Gemini 4 Live đóng kết nối sớm (code ${ev.code}${ev.reason ? `: ${ev.reason}` : ''}).`));
      }
    };
  });
}

function encodeTurnResult(turn: LiveTurnResult) {
  const pcmBuffer = Buffer.concat(turn.pcmChunks);
  const wavBuffer = wrapPcmToWav(pcmBuffer, turn.sampleRate, 1, 16);
  const durationSec = Math.max(0.5, pcmBuffer.length / (turn.sampleRate * 2));
  return {
    id: turn.id,
    audioDataUrl: `data:audio/wav;base64,${wavBuffer.toString('base64')}`,
    durationSec: Math.round(durationSec * 100) / 100,
    transcript: turn.transcript,
  };
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const apiKeys = getGeminiApiKeyPool(req.headers.get('x-gemini-api-key'));
    if (apiKeys.length === 0) {
      return NextResponse.json(
        {
          error:
            'Chưa có GEMINI_API_KEY thật trong .env.local (lưu ý: key "moonagy-local" chỉ dùng cho MoonAGY Gateway, không dùng được cho Google Live TTS).',
        },
        { status: 400 }
      );
    }

    const voiceName = ALLOWED_VOICES.has(body.voiceName) ? body.voiceName : 'Charon';
    const voiceStyle = typeof body.voiceStyle === 'string' ? body.voiceStyle.trim().slice(0, 300) : '';
    const rawModel = String(body.model ?? 'gemini-4-live').replace(/^models\//, '').trim();
    const modelId = /^[a-zA-Z0-9._-]+$/.test(rawModel) ? rawModel : 'gemini-4-live';

    // --- MULTI-TURN BATCH MODE (1 WebSocket session for multiple scenes = consistent voice!) ---
    if (Array.isArray(body.items) && body.items.length > 0) {
      const items: LiveBatchItem[] = body.items
        .slice(0, 8)
        .map((x: Record<string, unknown>, i: number) => ({
          id: String(x?.id ?? `item_${i}`),
          text: String(x?.text ?? '').trim(),
        }))
        .filter((x: LiveBatchItem) => Boolean(x.text));

      if (items.length === 0) {
        return NextResponse.json({ error: 'Danh sách lời đọc gửi lên bị rỗng.' }, { status: 400 });
      }

      const collected = new Map<string, ReturnType<typeof encodeTurnResult>>();
      let lastErr: Error | null = null;
      let pendingItems = [...items];

      for (let ki = 0; ki < apiKeys.length && pendingItems.length > 0; ki++) {
        try {
          const turns = await extractBatchAudioFromGemini4Live(
            apiKeys[ki],
            modelId,
            pendingItems,
            voiceName,
            voiceStyle
          );
          for (const t of turns) {
            if (t.pcmChunks.length > 0) {
              collected.set(t.id, encodeTurnResult(t));
            }
          }
          pendingItems = items.filter((it) => !collected.has(it.id));
        } catch (err) {
          lastErr = err instanceof Error ? err : new Error(`Lỗi gọi ${modelId}.`);
        }
      }

      if (collected.size === 0) {
        return NextResponse.json(
          { error: lastErr?.message || `${modelId} không trả về dữ liệu âm thanh.` },
          { status: 502 }
        );
      }

      return NextResponse.json({
        results: items.map((it) => {
          const hit = collected.get(it.id);
          return hit ? { ok: true, ...hit } : { ok: false, id: it.id, error: 'Chưa nhận được âm thanh cho cảnh này.' };
        }),
        modelUsed: modelId,
        voiceName,
        sessionTurns: collected.size,
      });
    }

    // --- SINGLE-SCENE MODE ---
    const text = String(body.text ?? '').trim();
    if (!text) {
      return NextResponse.json({ error: 'Thiếu nội dung lời đọc.' }, { status: 400 });
    }

    let result: LiveTurnResult | null = null;
    let lastErr: Error | null = null;
    for (let ki = 0; ki < apiKeys.length; ki++) {
      try {
        const turns = await extractBatchAudioFromGemini4Live(
          apiKeys[ki],
          modelId,
          [{ id: 'single', text }],
          voiceName,
          voiceStyle,
          180_000
        );
        if (turns[0]?.pcmChunks.length > 0) {
          result = turns[0];
          break;
        }
      } catch (err) {
        lastErr = err instanceof Error ? err : new Error(`Lỗi gọi ${modelId}.`);
      }
    }

    if (!result || result.pcmChunks.length === 0) {
      return NextResponse.json(
        { error: lastErr?.message || `${modelId} không trả về dữ liệu âm thanh.` },
        { status: 502 }
      );
    }

    const encoded = encodeTurnResult(result);
    return NextResponse.json({
      audioDataUrl: encoded.audioDataUrl,
      durationSec: encoded.durationSec,
      transcript: encoded.transcript,
      modelUsed: modelId,
      voiceName,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi trích âm thanh Gemini 4 Live.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

import { NextRequest, NextResponse } from 'next/server';
import { callUnifiedLlm } from '@/lib/llmProvider';
import { resolveLlmProvider } from '@/lib/resolveProvider';
import { getArtStylePreset, getVideoColorPalette } from '@/types/project';

function extractJsonObject(raw: string): Record<string, unknown> {
  const cleaned = raw.replace(/```(?:json)?/gi, '').replace(/```/g, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  const slice = start !== -1 && end > start ? cleaned.slice(start, end + 1) : cleaned;
  return JSON.parse(slice);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const { protocol, baseUrl, apiKey, bearerToken, googleProjectId, authMode, isLocal } = await resolveLlmProvider(
      req,
      body
    );

    if (!apiKey && !bearerToken && !isLocal) {
      return NextResponse.json(
        { error: `Chưa cấu hình API Key cho provider (${protocol}). Vào tab Cài đặt API để nhập key hoặc đăng nhập OAuth.` },
        { status: 400 }
      );
    }

    const mode: 'generate' | 'split' = body.mode === 'split' ? 'split' : 'generate';
    const artStyle = getArtStylePreset(typeof body.artStyleId === 'string' ? body.artStyleId : undefined);
    const palette = getVideoColorPalette(
      typeof body.colorPaletteId === 'string' ? body.colorPaletteId : artStyle.defaultPaletteId
    );
    const styleBible = String(body.styleBible ?? '').trim();
    const accentChoices = palette.sceneAccents.length > 0 ? palette.sceneAccents.join(' | ') : '#ffd45a | #e11d48 | #38bdf8 | #82b875 | #ef5d4c';
    const styleNote = styleBible ? `\nPHONG CÁCH / STYLE BIBLE ĐÃ CHỌN: ${styleBible}` : '';
    const model = String(body.model ?? 'gemini-3.5-flash-lite').replace(/^models\//, '').trim() || 'gemini-3.5-flash-lite';
    const inputText = String(body.input ?? '').trim();
    const sceneCount = Math.max(1, Math.min(20, Number(body.sceneCount) || 5));
    const aspectRatio = body.aspectRatio === '16:9' ? '16:9' : body.aspectRatio === '1:1' ? '1:1' : '9:16';
    const startSceneIndex = Math.max(1, Number(body.startSceneIndex) || 1);
    const totalScenes = Math.max(sceneCount, Number(body.totalScenes) || sceneCount);
    const previousContext = String(body.previousContext ?? '').trim();
    const existingCatalog =
      body.entityCatalog && typeof body.entityCatalog === 'object'
        ? (body.entityCatalog as {
            cast?: Array<{ id: string; label: string; visualDesc?: string }>;
            locationCatalog?: Array<{ id: string; label: string; visualDesc?: string }>;
            propCatalog?: Array<{ id: string; label: string; visualDesc?: string }>;
          })
        : null;
    const isChunked = totalScenes > sceneCount || startSceneIndex > 1;
    const endSceneIndex = Math.min(totalScenes, startSceneIndex + sceneCount - 1);

    const catalogLockNote =
      existingCatalog &&
      ((existingCatalog.cast?.length || 0) > 0 || (existingCatalog.locationCatalog?.length || 0) > 0)
        ? `\nDANH MỤC ID ĐÃ KHÓA (BẮT BUỘC DÙNG ĐÚNG ID CŨ nếu xuất hiện lại; chỉ thêm ID mới khi là nhân vật/địa điểm hoàn toàn mới):\n- cast: ${JSON.stringify(
            (existingCatalog.cast || []).map((c) => ({ id: c.id, label: c.label }))
          )}\n- locationCatalog: ${JSON.stringify(
            (existingCatalog.locationCatalog || []).map((l) => ({ id: l.id, label: l.label }))
          )}`
        : '';

    if (!inputText) {
      return NextResponse.json({ error: 'Vui lòng nhập ý tưởng hoặc nội dung cốt truyện.' }, { status: 400 });
    }

    const chunkNote = isChunked
      ? `\nQUAN TRỌNG (CHIA CHUNK CÓ KHÓA LIÊN TỤC): Toàn video có ${totalScenes} cảnh. Lượt này chỉ được viết đúng ${sceneCount} cảnh: #${startSceneIndex}–#${endSceneIndex}. Mỗi cảnh là một đơn vị thoại độc lập khớp đúng một hình/audio: narration chỉ kể sự việc đang diễn ra trong cảnh đó, không nhắc lại lời cảnh trước, không recap, không lặp câu mở/kết giữa chunk. KHÓA GIỌNG KỂ TOÀN VIDEO: dùng cùng một người kể, cùng ngôi kể và thì kể như các cảnh trước; giữ cùng độ lạnh, mức cảm xúc, vốn từ và nhịp câu. Không đổi đột ngột từ văn nói sang văn hoa, không thêm lời cảm thán/hài hước nếu trước đó không có. Giữ nguyên nhân vật, địa điểm và trạng thái sự việc. Mỗi narration 1–2 câu ngắn (khoảng 18–32 từ tiếng Việt), đọc tự nhiên khoảng 4–7 giây; caption rút gọn đúng cùng ý, không thêm sự kiện. Chunk mới nối từ hành động/hệ quả kế tiếp, không tua lại.\n${
          previousContext
            ? `NGỮ CẢNH KHÓA (chỉ để nối tiếp, tuyệt đối không sao chép vào narration mới):\n${previousContext}`
            : startSceneIndex === 1
            ? 'Đây là phần mở đầu; thiết lập tình huống và kết chunk bằng một móc nối tự nhiên cho các cảnh sau.'
            : ''
        }${endSceneIndex === totalScenes ? '\nĐây là chunk cuối: khép trọn mạch truyện, không mở thêm tình tiết mới.' : '\nKết chunk bằng một chuyển tiếp/móc nối tự nhiên; không kết luận câu chuyện.'}`
      : '';

    const entitySchemaExample = `  "cast": [ { "id": "ascii-slug", "label": "Tên hiển thị", "aliases": ["tên gọi khác"], "visualDesc": "3-5 đặc điểm ngoại hình cố định" } ],
  "locationCatalog": [ { "id": "ascii-slug", "label": "Tên địa điểm", "visualDesc": "2-4 vật mốc kiến trúc cố định" } ],
  "propCatalog": [ { "id": "ascii-slug", "label": "Đạo cụ quan trọng", "visualDesc": "Mô tả ngắn" } ],`;

    const instruction =
      mode === 'split'
        ? `Bạn là biên kịch video ngắn. Hãy chia câu chuyện tiếng Việt sau thành đúng ${sceneCount} cảnh mạch lạc cho video tỷ lệ ${aspectRatio}. Giữ sát nội dung gốc.${styleNote}${chunkNote}${catalogLockNote} Trả về DUY NHẤT 1 JSON object có dạng:
{
  "title": "Tiêu đề tiếng Việt",
${entitySchemaExample}
  "scenes": [
    {
      "title": "Tên cảnh 2-5 chữ",
      "narration": "Lời đọc tiếng Việt đầy đủ",
      "caption": "Phụ đề ngắn gọn",
      "visualPrompt": "Mô tả cảnh chi tiết ${artStyle.storyPromptHint}",
      "characterIds": ["ascii-slug-co-mat-trong-canh"],
      "locationKey": "ascii-slug-dia-diem",
      "propIds": ["ascii-slug-dao-cu-neu-co"],
      "cameraMotion": "zoom-in | zoom-out | pan-left | pan-right | static",
      "weatherEffect": "none | rain | fog | embers | snow | stars",
      "accentColor": "${accentChoices}",
      "durationSec": 10
    }
  ]
}
Lưu ý: nếu cảnh không có nhân vật (vd: POV hành lang trống, vật thể), đặt "characterIds": [].`
        : `Bạn là biên kịch video kể chuyện tiếng Việt. Dựa trên ý tưởng sau, viết đúng ${sceneCount} cảnh hấp dẫn cho video tỷ lệ ${aspectRatio}.${styleNote}${chunkNote}${catalogLockNote} Trả về DUY NHẤT 1 JSON object có dạng:
{
  "title": "Tiêu đề tiếng Việt",
${entitySchemaExample}
  "scenes": [
    {
      "title": "Tên cảnh 2-5 chữ",
      "narration": "Lời đọc tiếng Việt truyền cảm 2-3 câu",
      "caption": "Phụ đề ngắn gọn 10-20 chữ",
      "visualPrompt": "Mô tả cảnh chi tiết ${artStyle.storyPromptHint}",
      "characterIds": ["ascii-slug-co-mat-trong-canh"],
      "locationKey": "ascii-slug-dia-diem",
      "propIds": ["ascii-slug-dao-cu-neu-co"],
      "cameraMotion": "zoom-in | zoom-out | pan-left | pan-right | static",
      "weatherEffect": "none | rain | fog | embers | snow | stars",
      "accentColor": "${accentChoices}",
      "durationSec": 10
    }
  ]
}
Lưu ý: nếu cảnh không có nhân vật (vd: POV hành lang trống, vật thể), đặt "characterIds": [].`;

    const result = await callUnifiedLlm({
      protocol,
      baseUrl,
      apiKey,
      bearerToken,
      googleProjectId,
      streamResponses: authMode === 'chatgpt-oauth',
      model,
      fallbackModels: ['gemini-2.5-flash', 'gemini-3.5-flash'],
      prompt: `${instruction}\n\nNội dung đầu vào:\n${inputText}`,
      temperature: mode === 'split' ? 0.3 : 0.85,
      maxOutputTokens: 8192,
      jsonMode: protocol !== 'anthropic',
      geminiSchema: {
        type: 'OBJECT',
        properties: {
          title: { type: 'STRING' },
          cast: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                id: { type: 'STRING' },
                label: { type: 'STRING' },
                aliases: { type: 'ARRAY', items: { type: 'STRING' } },
                visualDesc: { type: 'STRING' },
              },
              required: ['id', 'label', 'visualDesc'],
            },
          },
          locationCatalog: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                id: { type: 'STRING' },
                label: { type: 'STRING' },
                visualDesc: { type: 'STRING' },
              },
              required: ['id', 'label', 'visualDesc'],
            },
          },
          propCatalog: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                id: { type: 'STRING' },
                label: { type: 'STRING' },
                visualDesc: { type: 'STRING' },
              },
              required: ['id', 'label', 'visualDesc'],
            },
          },
          scenes: {
            type: 'ARRAY',
            items: {
              type: 'OBJECT',
              properties: {
                title: { type: 'STRING' },
                narration: { type: 'STRING' },
                caption: { type: 'STRING' },
                visualPrompt: { type: 'STRING' },
                characterIds: { type: 'ARRAY', items: { type: 'STRING' } },
                locationKey: { type: 'STRING' },
                propIds: { type: 'ARRAY', items: { type: 'STRING' } },
                cameraMotion: {
                  type: 'STRING',
                  enum: ['zoom-in', 'zoom-out', 'pan-left', 'pan-right', 'static'],
                },
                weatherEffect: {
                  type: 'STRING',
                  enum: ['none', 'rain', 'fog', 'embers', 'snow', 'stars'],
                },
                accentColor: { type: 'STRING' },
                durationSec: { type: 'NUMBER' },
              },
              required: ['title', 'narration', 'caption', 'visualPrompt', 'cameraMotion', 'weatherEffect', 'durationSec'],
            },
          },
        },
        required: ['title', 'scenes'],
      },
    });

    if (!result.text) {
      return NextResponse.json({ error: 'Model không trả về nội dung JSON.' }, { status: 502 });
    }

    const parsed = extractJsonObject(result.text);
    return NextResponse.json({
      title: String(parsed.title || 'Dự án mới'),
      cast: Array.isArray(parsed.cast) ? parsed.cast : undefined,
      locationCatalog: Array.isArray(parsed.locationCatalog) ? parsed.locationCatalog : undefined,
      propCatalog: Array.isArray(parsed.propCatalog) ? parsed.propCatalog : undefined,
      scenes: Array.isArray(parsed.scenes) ? parsed.scenes : [],
      model: result.modelUsed,
      protocol: result.protocolUsed,
      attempts: result.attempts,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi gọi Story API.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

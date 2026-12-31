import { NextRequest, NextResponse } from 'next/server';
import { getGeminiApiKeyPool } from '@/lib/envKeys';
import { getArtStylePreset, getVideoColorPalette } from '@/types/project';

const DECISION_MODELS = ['gemini-decision-2', 'gemini-decision-1'] as const;

interface DecisionAnswer {
  type?: string;
  noul?: number;
  confidence?: number;
}

interface DecisionApiResponse {
  answers?: Record<string, DecisionAnswer>;
  usage?: {
    total_input_tokens?: number;
    total_output_tokens?: number;
  };
  error?: { message?: string };
}

const CHECK_LABELS: Record<string, string> = {
  style_match: 'Đúng style nét vẽ & màu sắc',
  palette_harmony: 'Hợp tông sáng/tối & bảng màu',
  prompt_match: 'Đúng mô tả / hành động cảnh',
  subject_clarity: 'Rõ chủ thể & bố cục',
  no_baked_text: 'Không dính chữ phụ đề/chapter',
};

const CHECK_RETRY_HINTS: Record<string, string> = {
  style_match: 'match the exact artistic rendering style (line weight, gradient/flat shading, character proportions, lighting mood) of the reference',
  palette_harmony: 'match the requested palette brightness/lightness and colors',
  prompt_match: 'faithfully depict the exact scene action, character pose/expression, setting, and key props described in Scene Intent (visualPrompt + narration)',
  subject_clarity: 'make the focal subject and setting unmistakably clear, balanced, and separated from the background',
  no_baked_text: 'remove all baked subtitle bars, narration text, or chapter headers from inside the SVG',
};

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const candidatePngBase64 = String(body.candidatePngBase64 ?? '').replace(/^data:image\/\w+;base64,/, '').trim();
    const referencePngBase64 = String(body.referencePngBase64 ?? '').replace(/^data:image\/\w+;base64,/, '').trim();
    const artStyle = getArtStylePreset(typeof body.artStyleId === 'string' ? body.artStyleId : undefined);
    const palette = getVideoColorPalette(
      typeof body.colorPaletteId === 'string' ? body.colorPaletteId : artStyle.defaultPaletteId
    );
    const styleBible = String(body.styleBible ?? '').trim();
    const title = String(body.title ?? '').trim();
    const visualPrompt = String(body.visualPrompt ?? body.narration ?? '').trim();
    const narrationText = String(body.narration ?? '').trim();
    const thresholdRaw = Number(body.threshold);
    const threshold = Number.isFinite(thresholdRaw)
      ? Math.max(0.5, Math.min(0.95, thresholdRaw))
      : 0.7;

    if (!candidatePngBase64) {
      return NextResponse.json(
        { error: 'Thiếu ảnh PNG render từ SVG cần kiểm tra.' },
        { status: 400 }
      );
    }

    const headerKey = req.headers.get('x-gemini-api-key')?.trim() || '';
    const keys = Array.from(
      new Set([headerKey, ...getGeminiApiKeyPool()].map((k) => k.trim()).filter(Boolean))
    );
    if (keys.length === 0) {
      return NextResponse.json(
        { error: 'Chưa cấu hình GEMINI_API_KEY để chạy Gemini Decisions QA.' },
        { status: 400 }
      );
    }

    const hasRef = Boolean(referencePngBase64);
    const inputBlocks: Array<Record<string, unknown>> = [
      {
        type: 'text',
        text: [
          'Evaluate the CANDIDATE motion-comic illustration rendered from SVG.',
          hasRef
            ? `PRIMARY STYLE AUTHORITY: IMAGE 1 (REFERENCE STYLE SAMPLE). When IMAGE 1 is provided, judge artistic style, color mood, and background brightness/darkness primarily against IMAGE 1 rather than any conflicting generic preset label.`
            : `Target Art Style: ${artStyle.name} (${artStyle.mood}).`,
          hasRef
            ? `Secondary preset note (only if compatible with IMAGE 1): ${artStyle.name} · ${palette.name}.`
            : `Brightness expectation: ${artStyle.isDark ? 'DARK / moody / Film-Noir style' : 'BRIGHT / colorful / daylight / light-toned style (NOT dark noir!)'}.`,
          !hasRef ? `Target Color Palette: ${palette.name} (bg ${palette.bgColor}, frame/ink ${palette.frameColor}).` : '',
          styleBible ? `Style Bible: ${styleBible.slice(0, 700)}` : '',
          title || visualPrompt || narrationText
            ? `Scene Intent: ${[title, visualPrompt ? `Visual: ${visualPrompt.slice(0, 380)}` : '', narrationText && narrationText !== visualPrompt ? `Narration: ${narrationText.slice(0, 260)}` : ''].filter(Boolean).join(' | ')}`
            : '',
          hasRef
            ? 'Image 1 is the REFERENCE style sample provided by the user. Image 2 is the CANDIDATE scene illustration to evaluate.'
            : 'The image below is the CANDIDATE scene illustration to evaluate.',
        ]
          .filter(Boolean)
          .join('\n'),
      },
    ];

    if (hasRef) {
      inputBlocks.push({ type: 'text', text: 'IMAGE 1 — REFERENCE STYLE SAMPLE:' });
      inputBlocks.push({
        type: 'image',
        data: referencePngBase64,
        mime_type: 'image/png',
        resolution: 'medium',
      });
      inputBlocks.push({ type: 'text', text: 'IMAGE 2 — CANDIDATE SCENE ILLUSTRATION:' });
    }

    inputBlocks.push({
      type: 'image',
      data: candidatePngBase64,
      mime_type: 'image/png',
      resolution: 'medium',
    });

    const questions: Record<string, Record<string, unknown>> = {
      style_match: {
        type: 'noul',
        instructions: hasRef
          ? 'Ignoring differences in location, camera angle, character pose, props, or title text (since IMAGE 2 depicts a different scene in the same story), does IMAGE 2 look like it was drawn in the SAME artistic style as IMAGE 1 (similar vector/cartoon linework, shading, color glow aesthetic, and character rendering)?'
          : `Does the CANDIDATE illustration match the requested art style "${artStyle.name}" (${artStyle.isDark ? 'dark ink/noir manga mood' : 'bright/non-noir illustrated style as described'}) in linework, shading, and visual feel?`,
        criteria: {
          true_description: hasRef
            ? 'Same visual artist/production feel: compatible stroke style, shading approach, lighting polish, and cartoon/illustration aesthetic — even if the scene content and layout differ.'
            : 'The visual rendering, linework, and mood match the target art style well.',
          false_description: hasRef
            ? 'Clearly different art medium or clashing visual aesthetic (e.g., minimalist wireframe, realistic photo, or totally opposite style).'
            : 'The illustration looks like a mismatched art style (e.g., dark horror/noir when bright comedy was requested, or flat bright cartoon when dark noir was requested).',
        },
      },
      palette_harmony: {
        type: 'noul',
        instructions: hasRef
          ? 'Does IMAGE 2 use a compatible overall color temperature, contrast level, and dark/bright mood as IMAGE 1 (allowing accent shifts appropriate to the new location)?'
          : `Does the CANDIDATE illustration's overall brightness and color tone match the target palette "${palette.name}" (${artStyle.isDark ? 'dark moody tone' : 'bright/warm/cheerful tone'})?`,
      },
      subject_clarity: {
        type: 'noul',
        instructions: 'Is the CANDIDATE illustration clearly legible, visually coherent, and showing a recognizable scene with a clear focal subject rather than a blank, broken, or messy abstract image?',
      },
      no_baked_text: {
        type: 'noul',
        instructions: 'Is the CANDIDATE illustration free of unwanted baked-in subtitle bars, narration text blocks, or fake chapter headers?',
        criteria: {
          true_description: 'No subtitle bars, long caption text, or "CHAPTER" headers are drawn inside the image (small diegetic signs like a clock or shop sign are fine).',
          false_description: 'Contains baked subtitle text, narration sentences, or fake chapter title overlays inside the illustration.',
        },
      },
    };

    if (visualPrompt || narrationText) {
      questions.prompt_match = {
        type: 'noul',
        instructions: 'Does the CANDIDATE illustration accurately depict the key subject, action, setting, and mood described in Scene Intent (visualPrompt + narration)?',
        criteria: {
          true_description: 'The main character/object, setting, and action clearly match what the Scene Intent describes.',
          false_description: 'The drawing shows the wrong setting, wrong action, missing key subject/prop, or unrelated content compared to Scene Intent.',
        },
      };
    }

    let lastError = 'Không gọi được Gemini Decisions API.';
    let apiData: DecisionApiResponse | null = null;
    let modelUsed = '';

    outer: for (const model of DECISION_MODELS) {
      for (const apiKey of keys) {
        try {
          const r = await fetch('https://generativelanguage.googleapis.com/v1beta/decisions', {
            method: 'POST',
            headers: {
              'x-goog-api-key': apiKey,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model,
              input: inputBlocks,
              questions,
            }),
            signal: req.signal,
          });
          const text = await r.text();
          if (r.ok) {
            apiData = JSON.parse(text) as DecisionApiResponse;
            modelUsed = model;
            break outer;
          }
          lastError = `${model} (HTTP ${r.status}): ${text.slice(0, 220)}`;
          // If the model isn't found, skip to next model rather than hammering all keys
          if (r.status === 404) break;
        } catch (err) {
          lastError = err instanceof Error ? err.message : String(err);
        }
      }
    }

    if (!apiData?.answers) {
      return NextResponse.json({ error: lastError }, { status: 502 });
    }

    const checks: Record<string, number> = {};
    const failedKeys: string[] = [];
    const reasons: string[] = [];
    let sum = 0;
    let count = 0;

    for (const [qKey, ans] of Object.entries(apiData.answers)) {
      const prob = typeof ans?.noul === 'number' && Number.isFinite(ans.noul) ? ans.noul : 0;
      const rounded = Math.round(prob * 1000) / 1000;
      checks[qKey] = rounded;
      sum += rounded;
      count++;
      if (rounded < threshold) {
        failedKeys.push(qKey);
        reasons.push(`${CHECK_LABELS[qKey] || qKey}: ${Math.round(rounded * 100)}%`);
      }
    }

    const score = count > 0 ? Math.round((sum / count) * 1000) / 1000 : 0;
    const minCheck = count > 0 ? Math.min(...Object.values(checks)) : 0;
    const floor = Math.max(0.35, threshold - 0.25);
    const passed = count > 0 && score >= threshold && minCheck >= floor;
    const feedbackForRetry =
      failedKeys.length > 0
        ? `Previous draft FAILED automated visual QA (${failedKeys
            .map((k) => `${k}=${Math.round((checks[k] ?? 0) * 100)}%`)
            .join(', ')}). You MUST fix: ${failedKeys
            .map((k) => CHECK_RETRY_HINTS[k] || k)
            .join('; ')}.`
        : '';

    return NextResponse.json({
      passed,
      score,
      threshold,
      checks,
      reasons,
      feedbackForRetry,
      modelUsed,
      referenceUsed: hasRef,
      checkedAt: new Date().toISOString(),
      usage: apiData.usage,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi chấm QA SVG.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

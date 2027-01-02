import { NextRequest, NextResponse } from 'next/server';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const runtime = 'nodejs';
export const maxDuration = 90;

const MAX_ATTEMPTS = 4;
const RETRY_DELAYS_MS = [1500, 3000, 5000];

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function resolveEdgeVoice(rawVoice?: string): { voice: string; label: string } {
  const v = String(rawVoice || '').trim();
  if (v === 'vi-VN-HoaiMyNeural' || v === 'Aoede' || v === 'Kore') {
    return { voice: 'vi-VN-HoaiMyNeural', label: 'Hoài My (Nữ)' };
  }
  return { voice: 'vi-VN-NamMinhNeural', label: 'Nam Minh (Nam)' };
}

/**
 * Lightly cleans markdown/newlines while preserving natural punctuation pauses.
 */
function normalizeNarrationForEdgeTts(raw: string): string {
  return raw
    .replace(/[`*_#]+/g, '')
    .replace(/\r?\n+/g, ' ')
    .replace(/\s{2,}/g, ' ')
    .trim();
}

function isRetryableEdgeError(detail: string): boolean {
  return /(ConnectionClosedBeforeAudio|NoAudioReceived|close code 1006|1006|WSServerHandshakeError|ClientConnectorError|ServerDisconnectedError|Timeout|Quá thời gian chờ|429|503)/i.test(
    detail
  );
}

function runProcess(
  cmd: string,
  args: string[],
  timeoutMs = 30_000
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      try {
        child.kill('SIGTERM');
      } catch {}
      reject(new Error(`Quá thời gian chờ (${Math.round(timeoutMs / 1000)}s).`));
    }, timeoutMs);

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (d) => (stdout += d));
    child.stderr?.on('data', (d) => (stderr += d));
    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(err);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

async function measureAudioDuration(filePath: string, fallbackText: string): Promise<number> {
  try {
    const res = await runProcess(
      'ffprobe',
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', filePath],
      10_000
    );
    const val = Number.parseFloat(res.stdout.trim());
    if (Number.isFinite(val) && val > 0.2) {
      return Math.round(val * 100) / 100;
    }
  } catch {
    // Fallback below if ffprobe is not in PATH
  }
  const words = fallbackText.trim().split(/\s+/).filter(Boolean).length;
  return Math.max(1.2, Math.round((words / 3.4) * 100) / 100);
}

export async function POST(req: NextRequest) {
  let tmpPath = '';
  try {
    const body = await req.json();
    const rawText = String(body.text ?? '').trim();
    if (!rawText) {
      return NextResponse.json({ error: 'Thiếu nội dung lời đọc.' }, { status: 400 });
    }
    const text = normalizeNarrationForEdgeTts(rawText);
    const wordCount = text.split(/\s+/).filter(Boolean).length;
    // Detect obvious mid-sentence WebSocket truncation (normal Vietnamese rate is ~2.8-4.2 words/sec).
    const minExpectedSec = wordCount >= 8 ? wordCount * 0.14 : 0.4;

    const { voice, label } = resolveEdgeVoice(body.voiceName);
    const rawRate = typeof body.rate === 'string' ? body.rate.trim() : '';
    const rate = /^[+-]\d+%$/.test(rawRate)
      ? rawRate
      : /^\d+%$/.test(rawRate)
      ? `+${rawRate}`
      : '-6%';
    const rawPitch = typeof body.pitch === 'string' ? body.pitch.trim() : '';
    const pitch = /^[+-]\d+Hz$/i.test(rawPitch)
      ? rawPitch
      : /^\d+Hz$/i.test(rawPitch)
      ? `+${rawPitch}`
      : '-2Hz';
    const pyCmd = process.platform === 'win32' ? 'python' : 'python3';

    let lastError = '';
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
      if (tmpPath) {
        await fs.unlink(tmpPath).catch(() => {});
        tmpPath = '';
      }
      tmpPath = path.join(
        os.tmpdir(),
        `dorawave-edge-${Date.now()}-${attempt}-${Math.random().toString(36).slice(2, 7)}.mp3`
      );

      try {
        const res = await runProcess(
          pyCmd,
          [
            '-m',
            'edge_tts',
            '--voice',
            voice,
            `--rate=${rate}`,
            `--pitch=${pitch}`,
            '--text',
            text,
            '--write-media',
            tmpPath,
          ],
          30_000
        );

        if (res.code !== 0) {
          const fullDetail = (res.stderr || res.stdout || '').trim();
          // Keep the tail of Python tracebacks where the actual exception message appears.
          lastError = fullDetail.length > 360 ? fullDetail.slice(-360) : fullDetail || `exit code ${res.code}`;
          if (attempt < MAX_ATTEMPTS && isRetryableEdgeError(fullDetail)) {
            await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 5000);
            continue;
          }
          break;
        }

        const mp3 = await fs.readFile(tmpPath);
        if (!mp3.length) {
          lastError = 'Edge TTS trả về file rỗng.';
          if (attempt < MAX_ATTEMPTS) {
            await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 5000);
            continue;
          }
          break;
        }

        const durationSec = await measureAudioDuration(tmpPath, text);
        if (durationSec < minExpectedSec && attempt < MAX_ATTEMPTS) {
          lastError = `Audio nghi bị cụt (${durationSec}s cho ${wordCount} từ).`;
          await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 5000);
          continue;
        }

        return NextResponse.json({
          audioDataUrl: `data:audio/mpeg;base64,${mp3.toString('base64')}`,
          durationSec,
          modelUsed: 'edge-tts',
          voiceName: label,
          edgeVoiceId: voice,
          attempts: attempt,
        });
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Lỗi không xác định khi chạy Edge TTS.';
        if (attempt < MAX_ATTEMPTS && isRetryableEdgeError(lastError)) {
          await sleep(RETRY_DELAYS_MS[attempt - 1] ?? 5000);
          continue;
        }
        break;
      }
    }

    return NextResponse.json(
      {
        error: `Lỗi Edge TTS (${voice}) sau ${MAX_ATTEMPTS} lần thử: ${lastError || 'Microsoft ngắt kết nối.'}`,
      },
      { status: 502 }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi chạy Edge TTS.';
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    if (tmpPath) {
      await fs.unlink(tmpPath).catch(() => {});
    }
  }
}

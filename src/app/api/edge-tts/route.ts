import { NextRequest, NextResponse } from 'next/server';
import { spawn } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

export const runtime = 'nodejs';
export const maxDuration = 60;

function resolveEdgeVoice(rawVoice?: string): { voice: string; label: string } {
  const v = String(rawVoice || '').trim();
  if (v === 'vi-VN-HoaiMyNeural' || v === 'Aoede' || v === 'Kore') {
    return { voice: 'vi-VN-HoaiMyNeural', label: 'Hoài My (Nữ)' };
  }
  return { voice: 'vi-VN-NamMinhNeural', label: 'Nam Minh (Nam)' };
}

function runProcess(cmd: string, args: string[], timeoutMs = 40_000): Promise<{ code: number | null; stdout: string; stderr: string }> {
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
    const text = String(body.text ?? '').trim();
    if (!text) {
      return NextResponse.json({ error: 'Thiếu nội dung lời đọc.' }, { status: 400 });
    }

    const { voice, label } = resolveEdgeVoice(body.voiceName);
    const rate = typeof body.rate === 'string' && /^[+-]?\d+%$/.test(body.rate.trim()) ? body.rate.trim() : '-6%';
    const pitch = typeof body.pitch === 'string' && /^[+-]?\d+Hz$/i.test(body.pitch.trim()) ? body.pitch.trim() : '-2Hz';

    tmpPath = path.join(os.tmpdir(), `dorawave-edge-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.mp3`);

    const pyCmd = process.platform === 'win32' ? 'python' : 'python3';
    const res = await runProcess(pyCmd, [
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
    ]);

    if (res.code !== 0) {
      const detail = (res.stderr || res.stdout || '').trim().slice(0, 260);
      return NextResponse.json(
        { error: `Lỗi Edge TTS (${voice}): ${detail || `exit code ${res.code}`}` },
        { status: 502 }
      );
    }

    const mp3 = await fs.readFile(tmpPath);
    if (!mp3.length) {
      return NextResponse.json({ error: 'Edge TTS trả về file rỗng.' }, { status: 502 });
    }
    const durationSec = await measureAudioDuration(tmpPath, text);

    return NextResponse.json({
      audioDataUrl: `data:audio/mpeg;base64,${mp3.toString('base64')}`,
      durationSec,
      modelUsed: 'edge-tts',
      voiceName: label,
      edgeVoiceId: voice,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi không xác định khi chạy Edge TTS.';
    return NextResponse.json({ error: message }, { status: 500 });
  } finally {
    if (tmpPath) {
      await fs.unlink(tmpPath).catch(() => {});
    }
  }
}

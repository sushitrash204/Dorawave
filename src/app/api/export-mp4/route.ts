import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { NextRequest, NextResponse } from 'next/server';

export const runtime = 'nodejs';
export const maxDuration = 300;

function checkFfmpeg(): { available: boolean; version: string } {
  const res = spawnSync('ffmpeg', ['-version'], {
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
    timeout: 4000,
    windowsHide: true,
  });
  if (res.status !== 0 || !res.stdout) {
    return { available: false, version: '' };
  }
  const firstLine = res.stdout.split(/\r?\n/)[0] || '';
  const m = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
  return { available: true, version: m ? m[1] : 'installed' };
}

function runFfmpeg(args: string[], timeoutMs = 180_000): Promise<{ ok: boolean; stderr: string }> {
  return new Promise((resolve) => {
    const child = spawn('ffmpeg', args, {
      stdio: ['ignore', 'ignore', 'pipe'],
      windowsHide: true,
    });
    let stderr = '';
    const timer = setTimeout(() => {
      try {
        child.kill('SIGTERM');
      } catch {}
      resolve({ ok: false, stderr: 'FFmpeg quá thời gian xử lý.' });
    }, timeoutMs);

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', (err) => {
      clearTimeout(timer);
      resolve({ ok: false, stderr: err.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ ok: code === 0, stderr: stderr.slice(-1500) });
    });
  });
}

export async function GET() {
  return NextResponse.json(checkFfmpeg());
}

export async function POST(req: NextRequest) {
  const ff = checkFfmpeg();
  if (!ff.available) {
    return NextResponse.json(
      { error: 'Chưa tìm thấy ffmpeg trên máy để chuyển sang MP4.' },
      { status: 503 }
    );
  }

  const tmpDir = await fs.mkdtemp(path.join(/*turbopackIgnore: true*/ os.tmpdir(), 'dorawave-mp4-'));
  const inputPath = path.join(tmpDir, 'input.webm');
  const outputPath = path.join(tmpDir, 'output.mp4');

  try {
    const contentType = req.headers.get('content-type') || '';
    let inputBuffer: Buffer;
    let rawName = 'dorawave-video';

    if (contentType.includes('multipart/form-data')) {
      const form = await req.formData();
      const file = form.get('file');
      const nameField = form.get('name');
      if (typeof nameField === 'string' && nameField.trim()) rawName = nameField.trim();
      if (!(file instanceof Blob)) {
        return NextResponse.json({ error: 'Thiếu dữ liệu video nguồn.' }, { status: 400 });
      }
      inputBuffer = Buffer.from(await file.arrayBuffer());
    } else {
      const headerName = req.headers.get('x-video-name');
      if (headerName) rawName = decodeURIComponent(headerName);
      inputBuffer = Buffer.from(await req.arrayBuffer());
    }

    if (!inputBuffer || inputBuffer.length === 0) {
      return NextResponse.json({ error: 'File video gửi lên bị rỗng (0 byte).' }, { status: 400 });
    }

    await fs.writeFile(inputPath, inputBuffer);

    const safeName =
      rawName
        .toLowerCase()
        .replace(/[^a-z0-9]+/gi, '-')
        .replace(/^-|-$/g, '') || 'dorawave-video';

    // Re-encode cleanly to universal H.264 + AAC CFR 24fps MP4 with faststart
    const args = [
      '-y',
      '-fflags', '+genpts',
      '-i', inputPath,
      '-c:v', 'libx264',
      '-preset', 'veryfast',
      '-crf', '20',
      '-pix_fmt', 'yuv420p',
      '-r', '24',
      '-fps_mode', 'cfr',
      '-c:a', 'aac',
      '-b:a', '192k',
      '-ar', '48000',
      '-movflags', '+faststart',
      outputPath,
    ];

    const res = await runFfmpeg(args);
    if (!res.ok) {
      return NextResponse.json(
        { error: `FFmpeg lỗi chuyển MP4: ${res.stderr.slice(-300)}` },
        { status: 500 }
      );
    }

    const mp4Bytes = await fs.readFile(outputPath);
    return new NextResponse(mp4Bytes, {
      status: 200,
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Disposition': `attachment; filename="${safeName}.mp4"`,
        'Cache-Control': 'no-store',
      },
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi không xác định khi xuất MP4.' },
      { status: 500 }
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}

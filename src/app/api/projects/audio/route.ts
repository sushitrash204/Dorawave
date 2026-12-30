import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';

export const runtime = 'nodejs';

const AUDIO_DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), 'data', 'audio');
const SAFE_PROJECT_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const SAFE_FILE_RE = /^[a-zA-Z0-9_.-]{1,120}$/;

function mimeFromExt(fileName: string): string {
  const ext = path.extname(fileName).toLowerCase();
  if (ext === '.mp3') return 'audio/mpeg';
  if (ext === '.wav') return 'audio/wav';
  if (ext === '.ogg' || ext === '.opus') return 'audio/ogg';
  if (ext === '.m4a' || ext === '.mp4') return 'audio/mp4';
  if (ext === '.webm') return 'audio/webm';
  return 'application/octet-stream';
}

export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get('p') || '';
    const fileName = req.nextUrl.searchParams.get('f') || '';
    if (!SAFE_PROJECT_RE.test(projectId) || !SAFE_FILE_RE.test(fileName) || fileName.includes('..')) {
      return NextResponse.json({ error: 'Invalid path' }, { status: 400 });
    }

    const filePath = path.join(/*turbopackIgnore: true*/ AUDIO_DIR, projectId, fileName);
    const data = await fs.readFile(filePath);
    return new NextResponse(data, {
      status: 200,
      headers: {
        'Content-Type': mimeFromExt(fileName),
        'Content-Length': String(data.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Audio file not found' }, { status: 404 });
  }
}

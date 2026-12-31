import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';

export const runtime = 'nodejs';

const ASSETS_DIR = path.join(/*turbopackIgnore: true*/ process.cwd(), 'data', 'assets');
const SAFE_PROJECT_RE = /^[a-zA-Z0-9_-]{1,80}$/;
const SAFE_FILE_RE = /^[a-zA-Z0-9_.-]{1,140}$/;
const MAX_UPLOAD_BYTES = 8 * 1024 * 1024; // 8 MB

const MIME_MAP: Record<string, string> = {
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
};

function sanitizeSlug(raw: string): string {
  return (
    raw
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/đ/g, 'd')
      .replace(/Đ/g, 'd')
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48) || 'asset'
  );
}

function extFromFile(file: File): string | null {
  const byMime =
    file.type === 'image/png'
      ? '.png'
      : file.type === 'image/webp'
      ? '.webp'
      : file.type === 'image/svg+xml'
      ? '.svg'
      : file.type === 'image/jpeg'
      ? '.jpg'
      : null;
  if (byMime) return byMime;
  const rawExt = path.extname(file.name || '').toLowerCase();
  return MIME_MAP[rawExt] ? rawExt : null;
}

export async function GET(req: NextRequest) {
  try {
    const projectId = req.nextUrl.searchParams.get('p') || '';
    const fileName = req.nextUrl.searchParams.get('f') || '';
    if (
      !SAFE_PROJECT_RE.test(projectId) ||
      !SAFE_FILE_RE.test(fileName) ||
      fileName.includes('..')
    ) {
      return NextResponse.json({ error: 'Invalid asset path' }, { status: 400 });
    }
    const ext = path.extname(fileName).toLowerCase();
    const contentType = MIME_MAP[ext] || 'application/octet-stream';
    const filePath = path.join(/*turbopackIgnore: true*/ ASSETS_DIR, projectId, fileName);
    const data = await fs.readFile(filePath);
    return new NextResponse(data, {
      status: 200,
      headers: {
        'Content-Type': contentType,
        'Content-Length': String(data.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: 'Asset not found' }, { status: 404 });
  }
}

export async function POST(req: NextRequest) {
  try {
    const form = await req.formData();
    const projectIdRaw = String(form.get('projectId') || 'shared');
    const projectId = SAFE_PROJECT_RE.test(projectIdRaw) ? projectIdRaw : sanitizeSlug(projectIdRaw);
    const kind = sanitizeSlug(String(form.get('kind') || 'character'));
    const entityId = sanitizeSlug(String(form.get('entityId') || 'asset'));
    const file = form.get('file');

    if (!(file instanceof File)) {
      return NextResponse.json({ error: 'Thiếu file ảnh tải lên.' }, { status: 400 });
    }
    if (file.size <= 0 || file.size > MAX_UPLOAD_BYTES) {
      return NextResponse.json(
        { error: `File ảnh phải nhỏ hơn ${MAX_UPLOAD_BYTES / 1024 / 1024}MB.` },
        { status: 400 }
      );
    }
    const ext = extFromFile(file);
    if (!ext) {
      return NextResponse.json(
        { error: 'Chỉ hỗ trợ ảnh PNG, WebP, JPG hoặc SVG tách nền.' },
        { status: 400 }
      );
    }

    const buf = Buffer.from(await file.arrayBuffer());
    const fileName = `${kind}_${entityId}_${Date.now()}${ext}`;
    const dir = path.join(/*turbopackIgnore: true*/ ASSETS_DIR, projectId);
    await fs.mkdir(dir, { recursive: true });
    await fs.writeFile(path.join(dir, fileName), buf);

    const url = `/api/upload-asset?p=${encodeURIComponent(projectId)}&f=${encodeURIComponent(fileName)}`;
    return NextResponse.json({
      url,
      fileName,
      mimeType: MIME_MAP[ext],
      bytes: buf.length,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Lỗi tải ảnh asset.';
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

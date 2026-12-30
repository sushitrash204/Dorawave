import { NextRequest, NextResponse } from 'next/server';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { StoryProject } from '@/types/project';

export const runtime = 'nodejs';
export const maxDuration = 60;

const DATA_ROOT = path.join(/*turbopackIgnore: true*/ process.cwd(), 'data');
const PROJECTS_DIR = path.join(/*turbopackIgnore: true*/ DATA_ROOT, 'projects');
const AUDIO_DIR = path.join(/*turbopackIgnore: true*/ DATA_ROOT, 'audio');

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,80}$/;

function sanitizeId(raw: string): string {
  const clean = String(raw || '').trim().replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  return clean || `proj_${Date.now().toString(36)}`;
}

function extFromMime(mime: string): string {
  const m = mime.toLowerCase();
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  if (m.includes('wav')) return 'wav';
  if (m.includes('ogg') || m.includes('opus')) return 'ogg';
  if (m.includes('mp4') || m.includes('m4a') || m.includes('aac')) return 'm4a';
  if (m.includes('webm')) return 'webm';
  return 'bin';
}

async function ensureDirs() {
  await fs.mkdir(PROJECTS_DIR, { recursive: true });
  await fs.mkdir(AUDIO_DIR, { recursive: true });
}

async function writeProjectToDisk(rawProject: StoryProject): Promise<{
  id: string;
  audioRewrites: Record<string, string>;
}> {
  const id = sanitizeId(rawProject.id);
  const projectAudioDir = path.join(/*turbopackIgnore: true*/ AUDIO_DIR, id);
  const audioRewrites: Record<string, string> = {};

  const nextScenes = [];
  for (const sc of rawProject.scenes || []) {
    let audioUrl = sc.audioUrl;
    if (typeof audioUrl === 'string' && audioUrl.startsWith('data:audio/')) {
      const m = audioUrl.match(/^data:(audio\/[a-zA-Z0-9.+-]+);base64,([\s\S]+)$/);
      if (m) {
        const mime = m[1];
        const b64 = m[2];
        const ext = extFromMime(mime);
        const sceneSafeId = sanitizeId(sc.id);
        const fileName = `${sceneSafeId}.${ext}`;
        await fs.mkdir(projectAudioDir, { recursive: true });
        const filePath = path.join(/*turbopackIgnore: true*/ projectAudioDir, fileName);
        await fs.writeFile(filePath, Buffer.from(b64, 'base64'));
        audioUrl = `/api/projects/audio?p=${encodeURIComponent(id)}&f=${encodeURIComponent(fileName)}&v=${Date.now()}`;
        audioRewrites[sc.id] = audioUrl;
      }
    }
    nextScenes.push({ ...sc, audioUrl });
  }

  const projectToSave: StoryProject = {
    ...rawProject,
    id,
    scenes: nextScenes,
    updatedAt: rawProject.updatedAt || new Date().toISOString(),
  };

  const targetPath = path.join(/*turbopackIgnore: true*/ PROJECTS_DIR, `${id}.json`);
  const tmpPath = `${targetPath}.tmp`;
  await fs.writeFile(tmpPath, JSON.stringify(projectToSave), 'utf8');
  await fs.rename(tmpPath, targetPath);

  return { id, audioRewrites };
}

export async function GET() {
  try {
    await ensureDirs();
    const files = (await fs.readdir(PROJECTS_DIR)).filter((f) => f.endsWith('.json') && !f.endsWith('.tmp'));
    const projects: StoryProject[] = [];
    for (const file of files) {
      try {
        const raw = await fs.readFile(path.join(/*turbopackIgnore: true*/ PROJECTS_DIR, file), 'utf8');
        const parsed = JSON.parse(raw) as StoryProject;
        if (parsed && Array.isArray(parsed.scenes)) {
          projects.push(parsed);
        }
      } catch {
        // skip corrupted single file
      }
    }
    projects.sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')));
    return NextResponse.json({ projects, storage: 'disk', dir: 'data/projects' });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi đọc dự án từ ổ cứng.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    await ensureDirs();
    const body = await req.json();

    if (Array.isArray(body.projects)) {
      const rewritesByProject: Record<string, Record<string, string>> = {};
      let savedCount = 0;
      for (const proj of body.projects as StoryProject[]) {
        if (!proj || !Array.isArray(proj.scenes)) continue;
        const res = await writeProjectToDisk(proj);
        if (Object.keys(res.audioRewrites).length > 0) {
          rewritesByProject[res.id] = res.audioRewrites;
        }
        savedCount++;
      }
      return NextResponse.json({ ok: true, count: savedCount, rewritesByProject });
    }

    if (body.project && Array.isArray(body.project.scenes)) {
      const res = await writeProjectToDisk(body.project as StoryProject);
      return NextResponse.json({ ok: true, id: res.id, audioRewrites: res.audioRewrites });
    }

    return NextResponse.json({ error: 'Thiếu dữ liệu project hợp lệ.' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi lưu dự án xuống ổ cứng.' },
      { status: 500 }
    );
  }
}

export async function DELETE(req: NextRequest) {
  try {
    const id = req.nextUrl.searchParams.get('id') || '';
    if (!SAFE_ID_RE.test(id)) {
      return NextResponse.json({ error: 'ID dự án không hợp lệ.' }, { status: 400 });
    }
    const targetJson = path.join(/*turbopackIgnore: true*/ PROJECTS_DIR, `${id}.json`);
    const targetAudioDir = path.join(/*turbopackIgnore: true*/ AUDIO_DIR, id);
    await fs.unlink(targetJson).catch(() => {});
    await fs.rm(targetAudioDir, { recursive: true, force: true }).catch(() => {});
    return NextResponse.json({ ok: true, deleted: id });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi xóa dự án trên ổ cứng.' },
      { status: 500 }
    );
  }
}

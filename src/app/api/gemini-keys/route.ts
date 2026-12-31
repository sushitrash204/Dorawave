import { NextRequest, NextResponse } from 'next/server';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

export const runtime = 'nodejs';

const ENV_LOCAL_PATH = path.join(/*turbopackIgnore: true*/ process.cwd(), '.env.local');
const INVALID_PLACEHOLDERS = new Set(['your_gemini_api_key_here', 'moonagy-local', 'placeholder', 'none']);

interface MaskedKeyInfo {
  id: string;
  masked: string;
  isPrimary: boolean;
  kind: 'AIza' | 'AQ' | 'other';
}

function keyFingerprint(key: string): string {
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 12);
}

function maskKey(key: string): string {
  if (key.length <= 10) return '••••••';
  return `${key.slice(0, 6)}••••${key.slice(-4)}`;
}

function detectKind(key: string): 'AIza' | 'AQ' | 'other' {
  if (key.startsWith('AIza')) return 'AIza';
  if (key.startsWith('AQ.')) return 'AQ';
  return 'other';
}

function isUsableKey(raw: string): boolean {
  const clean = raw.trim().replace(/^["']|["']$/g, '');
  if (clean.length < 16) return false;
  if (INVALID_PLACEHOLDERS.has(clean.toLowerCase())) return false;
  if (clean.startsWith('sk-')) return false;
  return true;
}

async function readEnvLocalText(): Promise<string> {
  try {
    return await fs.readFile(ENV_LOCAL_PATH, 'utf8');
  } catch {
    return '';
  }
}

function parseKeysFromEnv(text: string): { primary: string; backups: string[] } {
  const pMatch = text.match(/^\s*GEMINI_API_KEY\s*=\s*(.*)$/m);
  const rawPrimary = pMatch ? pMatch[1].trim().replace(/^["']|["']$/g, '') : '';
  const primary = isUsableKey(rawPrimary) ? rawPrimary : '';

  const bMatch = text.match(/^\s*GEMINI_BACKUP_API_KEYS\s*=\s*(.*)$/m);
  const rawBackups = bMatch ? bMatch[1].trim().replace(/^["']|["']$/g, '') : '';
  const backups: string[] = [];
  for (const part of rawBackups.split(/[\s,;]+/)) {
    const clean = part.trim();
    if (!isUsableKey(clean)) continue;
    if (clean === primary) continue;
    if (!backups.includes(clean)) backups.push(clean);
  }
  return { primary, backups };
}

function upsertEnvLine(text: string, keyName: string, value: string): string {
  const re = new RegExp(`^\\s*${keyName}\\s*=.*$`, 'm');
  const line = `${keyName}=${value}`;
  if (re.test(text)) {
    return text.replace(re, line);
  }
  const sep = text.length > 0 && !text.endsWith('\n') ? '\n' : '';
  return `${text}${sep}${line}\n`;
}

async function writeKeysToEnv(baseText: string, primary: string, backups: string[]): Promise<void> {
  const cleanBackups = Array.from(new Set(backups.filter((k) => isUsableKey(k) && k !== primary)));
  let nextText = baseText;
  nextText = upsertEnvLine(nextText, 'GEMINI_API_KEY', primary);
  nextText = upsertEnvLine(nextText, 'GEMINI_BACKUP_API_KEYS', cleanBackups.join(','));

  const tmpPath = `${ENV_LOCAL_PATH}.tmp`;
  await fs.writeFile(tmpPath, nextText, 'utf8');
  await fs.rename(tmpPath, ENV_LOCAL_PATH);

  // Sync in-memory env for current server process
  if (primary) {
    process.env.GEMINI_API_KEY = primary;
  } else if (process.env.GEMINI_API_KEY !== 'moonagy-local') {
    delete process.env.GEMINI_API_KEY;
  }
  process.env.GEMINI_BACKUP_API_KEYS = cleanBackups.join(',');
}

function buildMaskedList(primary: string, backups: string[]): MaskedKeyInfo[] {
  const out: MaskedKeyInfo[] = [];
  if (primary) {
    out.push({
      id: keyFingerprint(primary),
      masked: maskKey(primary),
      isPrimary: true,
      kind: detectKind(primary),
    });
  }
  for (const b of backups) {
    out.push({
      id: keyFingerprint(b),
      masked: maskKey(b),
      isPrimary: false,
      kind: detectKind(b),
    });
  }
  return out;
}

export async function GET() {
  try {
    const text = await readEnvLocalText();
    const { primary, backups } = parseKeysFromEnv(text);
    const keys = buildMaskedList(primary, backups);
    return NextResponse.json({ keys, count: keys.length });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Không đọc được .env.local.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const action = String(body.action || '').trim();
    const text = await readEnvLocalText();
    let { primary, backups } = parseKeysFromEnv(text);

    if (action === 'add') {
      const incoming = String(body.apiKey || '')
        .split(/[\s,;]+/)
        .map((s) => s.trim())
        .filter(Boolean);
      const valid = incoming.filter(isUsableKey);
      if (valid.length === 0) {
        return NextResponse.json(
          { error: 'Key không hợp lệ (cần key Gemini AIza... hoặc AQ.A..., bỏ qua moonagy-local / sk-).' },
          { status: 400 }
        );
      }

      let added = 0;
      for (const k of valid) {
        if (!primary) {
          primary = k;
          added++;
        } else if (k !== primary && !backups.includes(k)) {
          backups.push(k);
          added++;
        }
      }
      await writeKeysToEnv(text, primary, backups);
      const keys = buildMaskedList(primary, backups);
      return NextResponse.json({ ok: true, added, keys, count: keys.length });
    }

    if (action === 'remove') {
      const targetId = String(body.id || '').trim();
      if (!targetId) {
        return NextResponse.json({ error: 'Thiếu id key cần xóa.' }, { status: 400 });
      }
      if (primary && keyFingerprint(primary) === targetId) {
        primary = backups.shift() || '';
      } else {
        backups = backups.filter((b) => keyFingerprint(b) !== targetId);
      }
      await writeKeysToEnv(text, primary, backups);
      const keys = buildMaskedList(primary, backups);
      return NextResponse.json({ ok: true, keys, count: keys.length });
    }

    if (action === 'set-primary') {
      const targetId = String(body.id || '').trim();
      const idx = backups.findIndex((b) => keyFingerprint(b) === targetId);
      if (idx === -1) {
        return NextResponse.json({ error: 'Không tìm thấy backup key.' }, { status: 404 });
      }
      const nextPrimary = backups[idx];
      const remaining = backups.filter((_, i) => i !== idx);
      if (primary) remaining.unshift(primary);
      primary = nextPrimary;
      backups = remaining;
      await writeKeysToEnv(text, primary, backups);
      const keys = buildMaskedList(primary, backups);
      return NextResponse.json({ ok: true, keys, count: keys.length });
    }

    return NextResponse.json({ error: 'Action không hợp lệ.' }, { status: 400 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi cập nhật .env.local.' },
      { status: 500 }
    );
  }
}

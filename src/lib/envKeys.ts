import fs from 'node:fs';
import path from 'node:path';

const INVALID_GEMINI_PLACEHOLDERS = new Set([
  'your_gemini_api_key_here',
  'moonagy-local',
  'placeholder',
  'none',
]);

function isUsableGeminiKey(val?: string | null): boolean {
  const clean = (val || '').trim().replace(/^["']|["']$/g, '');
  if (!clean) return false;
  if (INVALID_GEMINI_PLACEHOLDERS.has(clean.toLowerCase())) return false;
  return true;
}

function readEnvLocalKey(keyName: string): string {
  try {
    const envPath = path.join(process.cwd(), '.env.local');
    if (!fs.existsSync(envPath)) return '';
    const text = fs.readFileSync(envPath, 'utf8');
    const re = new RegExp(`^\\s*${keyName}\\s*=\\s*(.+)$`, 'm');
    const m = text.match(re);
    if (!m) return '';
    return m[1].trim().replace(/^["']|["']$/g, '');
  } catch {
    return '';
  }
}

/**
 * Resolves the real Google AI Studio GEMINI_API_KEY.
 * MoonAGY's Windows installer sets OS User Env GEMINI_API_KEY="moonagy-local",
 * which takes precedence over .env.local in Next.js. This helper ignores
 * "moonagy-local" / placeholder values and reads the real key directly from .env.local.
 */
export function getRealGeminiApiKey(headerOverride?: string | null): string {
  return getGeminiApiKeyPool(headerOverride)[0] || '';
}

/**
 * Returns the deduplicated pool of valid Google AI Studio Gemini API keys:
 * 1) optional valid headerOverride (ignores placeholders and sk-* keys)
 * 2) GEMINI_API_KEY (env or .env.local)
 * 3) GEMINI_BACKUP_API_KEYS (comma/whitespace-separated in env or .env.local)
 */
export function getGeminiApiKeyPool(headerOverride?: string | null): string[] {
  const keys: string[] = [];
  const push = (raw?: string | null) => {
    const clean = (raw || '').trim().replace(/^["']|["']$/g, '');
    if (!isUsableGeminiKey(clean)) return;
    if (clean.startsWith('sk-')) return;
    if (!keys.includes(clean)) keys.push(clean);
  };

  push(headerOverride);
  push(process.env.GEMINI_API_KEY);
  push(readEnvLocalKey('GEMINI_API_KEY'));

  const backupRaw = [process.env.GEMINI_BACKUP_API_KEYS || '', readEnvLocalKey('GEMINI_BACKUP_API_KEYS')].join(',');
  for (const part of backupRaw.split(/[\s,;]+/)) {
    push(part);
  }
  return keys;
}

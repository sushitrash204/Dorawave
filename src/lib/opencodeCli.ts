import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeAndSortModelItems, type AccountModelItem } from '@/lib/modelCatalog';

export const OPENCODE_NPM_PACKAGE = '@opencode/cli';
export const OPENCODE_ZEN_MODELS_URL = 'https://opencode.ai/zen/v1/models';
export const OPENCODE_NPM_LATEST_URL = 'https://registry.npmjs.org/@opencode/cli/latest';

export interface OpencodeCommands {
  install: string;
  upgrade: string;
  upgradeNpm: string;
  login: string;
  listModels: string;
}

export interface OpencodeStatus {
  installed: boolean;
  executablePath: string;
  installedVersion: string | null;
  latestVersion: string | null;
  hasUpdate: boolean;
  authenticated: boolean;
  accountLabel: string;
  checkedAt: string;
  commands: OpencodeCommands;
}

interface ZenModelMeta {
  id: string;
  name?: string;
  created?: number;
  isFree: boolean;
  recommendedApi?: string;
}

let cachedLatestVersion: { version: string | null; fetchedAt: number } | null = null;
let cachedZenCatalog: { items: ZenModelMeta[]; fetchedAt: number } | null = null;

const VERSION_CACHE_TTL_MS = 15 * 60 * 1000;
const ZEN_CACHE_TTL_MS = 30 * 60 * 1000;

export function getOpencodeCommands(): OpencodeCommands {
  return {
    install: `npm install -g ${OPENCODE_NPM_PACKAGE}`,
    upgrade: 'opencode upgrade --method npm',
    upgradeNpm: `npm install -g ${OPENCODE_NPM_PACKAGE}@latest`,
    login: 'opencode auth login',
    listModels: 'opencode models',
  };
}

export function compareSemver(current: string | null, latest: string | null): number {
  if (!current || !latest) return 0;
  const parse = (v: string) =>
    v
      .replace(/^v/i, '')
      .split('-')[0]
      .split('.')
      .map((n) => parseInt(n, 10) || 0);
  const a = parse(current);
  const b = parse(latest);
  const len = Math.max(a.length, b.length, 3);
  for (let i = 0; i < len; i++) {
    const diff = (a[i] || 0) - (b[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function getWindowsDirectCandidates(): string[] {
  const candidates: string[] = [];
  const appData = process.env.APPDATA;
  const localAppData = process.env.LOCALAPPDATA;
  const userProfile = process.env.USERPROFILE || os.homedir();

  if (appData) {
    candidates.push(path.join(appData, 'npm', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'));
  }
  if (localAppData) {
    candidates.push(path.join(localAppData, 'pnpm', 'global', '5', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'));
    candidates.push(path.join(localAppData, 'Programs', 'opencode', 'opencode.exe'));
  }
  if (userProfile) {
    candidates.push(path.join(userProfile, '.opencode', 'bin', 'opencode.exe'));
    candidates.push(path.join(userProfile, '.bun', 'install', 'global', 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe'));
  }
  return candidates;
}

export function resolveOpencodeExecutable(): { command: string; useShell: boolean } | null {
  if (process.platform === 'win32') {
    for (const candidate of getWindowsDirectCandidates()) {
      if (fs.existsSync(candidate)) {
        return { command: candidate, useShell: false };
      }
    }

    const where = spawnSync('where.exe', ['opencode'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
      timeout: 4000,
      windowsHide: true,
    });
    if (where.status === 0 && where.stdout) {
      const lines = where.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      const exeLine = lines.find((l) => l.toLowerCase().endsWith('.exe'));
      if (exeLine && fs.existsSync(exeLine)) {
        return { command: exeLine, useShell: false };
      }
      const shimLine = lines.find((l) => /\.(cmd|ps1)$/i.test(l)) || lines[0];
      if (shimLine && fs.existsSync(shimLine)) {
        // Try resolving the real binary relative to the npm shim directory
        const dir = path.dirname(shimLine);
        const siblingExe = path.join(dir, 'node_modules', '@opencode', 'cli', 'bin', 'opencode.exe');
        if (fs.existsSync(siblingExe)) {
          return { command: siblingExe, useShell: false };
        }
        return { command: shimLine, useShell: true };
      }
    }
    return null;
  }

  const which = spawnSync('which', ['opencode'], {
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
    timeout: 4000,
  });
  if (which.status === 0 && which.stdout.trim()) {
    return { command: which.stdout.trim().split(/\r?\n/)[0], useShell: false };
  }
  return null;
}

function runCommandAsync(
  command: string,
  args: string[],
  opts?: {
    stdin?: string;
    cwd?: string;
    timeoutMs?: number;
    useShell?: boolean;
    signal?: AbortSignal;
  }
): Promise<{ status: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: opts?.cwd,
      shell: Boolean(opts?.useShell),
      windowsHide: true,
      stdio: [opts?.stdin !== undefined ? 'pipe' : 'ignore', 'pipe', 'pipe'],
      env: { ...process.env, NO_COLOR: '1' },
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const cleanup = () => {
      if (timer) clearTimeout(timer);
      if (opts?.signal) opts.signal.removeEventListener('abort', onAbort);
    };

    const killChild = () => {
      try {
        child.kill('SIGTERM');
      } catch {}
    };

    const onAbort = () => {
      if (settled) return;
      settled = true;
      cleanup();
      killChild();
      const err = new Error('AbortError');
      err.name = 'AbortError';
      reject(err);
    };

    if (opts?.signal) {
      if (opts.signal.aborted) {
        onAbort();
        return;
      }
      opts.signal.addEventListener('abort', onAbort, { once: true });
    }

    const timer =
      opts?.timeoutMs && opts.timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            killChild();
          }, opts.timeoutMs)
        : null;

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk: string) => {
      stderr += chunk;
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({ status: code, stdout, stderr, timedOut });
    });

    if (opts?.stdin !== undefined && child.stdin) {
      child.stdin.write(opts.stdin, 'utf8');
      child.stdin.end();
    }
  });
}

function getScratchCwd(): string {
  const dir = path.join(os.tmpdir(), 'dorawave-opencode-scratch');
  try {
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  } catch {
    return os.tmpdir();
  }
}

export async function fetchLatestOpencodeVersion(forceRefresh = false): Promise<string | null> {
  if (
    !forceRefresh &&
    cachedLatestVersion &&
    Date.now() - cachedLatestVersion.fetchedAt < VERSION_CACHE_TTL_MS
  ) {
    return cachedLatestVersion.version;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 7000);
  try {
    const res = await fetch(OPENCODE_NPM_LATEST_URL, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) return cachedLatestVersion?.version || null;
    const data = (await res.json()) as { version?: string };
    const version = typeof data?.version === 'string' ? data.version.trim() : null;
    cachedLatestVersion = { version, fetchedAt: Date.now() };
    return version;
  } catch {
    clearTimeout(timer);
    return cachedLatestVersion?.version || null;
  }
}

export async function fetchOpencodeZenFreeCatalog(forceRefresh = false): Promise<{
  items: ZenModelMeta[];
  fetchedAt: number;
}> {
  if (
    !forceRefresh &&
    cachedZenCatalog &&
    Date.now() - cachedZenCatalog.fetchedAt < ZEN_CACHE_TTL_MS &&
    cachedZenCatalog.items.length > 0
  ) {
    return cachedZenCatalog;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetch(OPENCODE_ZEN_MODELS_URL, {
      headers: { Accept: 'application/json' },
      signal: controller.signal,
    });
    clearTimeout(timer);
    if (!res.ok) {
      return cachedZenCatalog || { items: [], fetchedAt: 0 };
    }
    const payload = (await res.json()) as {
      data?: Array<{
        id?: string;
        name?: string;
        created?: number;
        recommended_api?: string;
        cost?: { text?: { input?: { price?: number }; output?: { price?: number } } };
      }>;
    };
    const raw = Array.isArray(payload?.data) ? payload.data : [];
    const items: ZenModelMeta[] = [];
    for (const m of raw) {
      const id = String(m.id || '').trim();
      if (!id) continue;
      const inPrice = m.cost?.text?.input?.price;
      const outPrice = m.cost?.text?.output?.price;
      const isFree =
        (typeof inPrice === 'number' && inPrice === 0 && typeof outPrice === 'number' && outPrice === 0) ||
        id.endsWith('-free');
      items.push({
        id,
        name: m.name ? String(m.name).trim() : undefined,
        created: typeof m.created === 'number' ? m.created : undefined,
        isFree,
        recommendedApi: m.recommended_api ? String(m.recommended_api) : undefined,
      });
    }
    cachedZenCatalog = { items, fetchedAt: Date.now() };
    return cachedZenCatalog;
  } catch {
    clearTimeout(timer);
    return cachedZenCatalog || { items: [], fetchedAt: 0 };
  }
}

export async function getOpencodeStatus(forceRefresh = false): Promise<OpencodeStatus> {
  const commands = getOpencodeCommands();
  const resolved = resolveOpencodeExecutable();
  const latestPromise = fetchLatestOpencodeVersion(forceRefresh);

  if (!resolved) {
    const latestVersion = await latestPromise;
    return {
      installed: false,
      executablePath: '',
      installedVersion: null,
      latestVersion,
      hasUpdate: false,
      authenticated: false,
      accountLabel: '',
      checkedAt: new Date().toISOString(),
      commands,
    };
  }

  const [verRes, authRes, latestVersion] = await Promise.all([
    runCommandAsync(resolved.command, ['--version'], {
      cwd: getScratchCwd(),
      timeoutMs: 8000,
      useShell: resolved.useShell,
    }).catch(() => ({ status: 1, stdout: '', stderr: '', timedOut: false })),
    runCommandAsync(resolved.command, ['auth', 'list'], {
      cwd: getScratchCwd(),
      timeoutMs: 8000,
      useShell: resolved.useShell,
    }).catch(() => ({ status: 1, stdout: '', stderr: '', timedOut: false })),
    latestPromise,
  ]);

  const verMatch = `${verRes.stdout} ${verRes.stderr}`.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
  const installedVersion = verMatch ? verMatch[1] : null;

  const authLines = authRes.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const opencodeAuthLine = authLines.find((l) => /opencode/i.test(l) && /stored|connected|active|personal/i.test(l));
  const anyAuthLine = opencodeAuthLine || authLines.find((l) => /stored|connected/i.test(l));
  const authenticated = Boolean(anyAuthLine);
  const accountLabel = opencodeAuthLine
    ? opencodeAuthLine.replace(/\s+stored$/i, '').replace(/\s+/g, ' ').trim()
    : anyAuthLine
    ? anyAuthLine.replace(/\s+stored$/i, '').replace(/\s+/g, ' ').trim()
    : '';

  const hasUpdate = Boolean(installedVersion && latestVersion && compareSemver(installedVersion, latestVersion) < 0);

  return {
    installed: Boolean(installedVersion || verRes.status === 0),
    executablePath: resolved.command,
    installedVersion,
    latestVersion,
    hasUpdate,
    authenticated,
    accountLabel,
    checkedAt: new Date().toISOString(),
    commands,
  };
}

export async function getOpencodePublicFreeModels(forceRefresh = false): Promise<{
  items: AccountModelItem[];
  fetchedAt: number;
}> {
  const zen = await fetchOpencodeZenFreeCatalog(forceRefresh);
  const freeOnly = zen.items.filter((m) => m.isFree);
  const mapped: AccountModelItem[] = freeOnly.map((m) => ({
    id: m.id.includes('/') ? m.id : `opencode/${m.id}`,
    displayName: m.name || m.id,
    badge: 'Miễn phí · OpenCode',
    created: m.created,
  }));
  return {
    items: normalizeAndSortModelItems(mapped),
    fetchedAt: zen.fetchedAt,
  };
}

export async function getOpencodeLiveModels(forceRefresh = false): Promise<{
  items: AccountModelItem[];
  source: 'account' | 'live-catalog';
  accountLabel: string;
  installed: boolean;
  syncedAt: string;
}> {
  const resolved = resolveOpencodeExecutable();
  const zenPromise = fetchOpencodeZenFreeCatalog(forceRefresh);

  if (!resolved) {
    const pub = await getOpencodePublicFreeModels(forceRefresh);
    return {
      items: pub.items,
      source: 'live-catalog',
      accountLabel: '',
      installed: false,
      syncedAt: new Date(pub.fetchedAt || Date.now()).toISOString(),
    };
  }

  const [modelsRes, authRes, zen] = await Promise.all([
    runCommandAsync(resolved.command, ['models'], {
      cwd: getScratchCwd(),
      timeoutMs: 12_000,
      useShell: resolved.useShell,
    }).catch(() => ({ status: 1, stdout: '', stderr: '', timedOut: false })),
    runCommandAsync(resolved.command, ['auth', 'list'], {
      cwd: getScratchCwd(),
      timeoutMs: 8000,
      useShell: resolved.useShell,
    }).catch(() => ({ status: 1, stdout: '', stderr: '', timedOut: false })),
    zenPromise,
  ]);

  const zenMap = new Map<string, ZenModelMeta>();
  for (const m of zen.items) {
    zenMap.set(m.id.toLowerCase(), m);
    zenMap.set(`opencode/${m.id.toLowerCase()}`, m);
  }

  const cliLines = modelsRes.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => /^[a-zA-Z0-9._-]+\/[a-zA-Z0-9._:-]+$/.test(l));

  // Prefer opencode/* models (free/OpenCode Zen models) first; if user only has others, include them
  const opencodeLines = cliLines.filter((l) => l.toLowerCase().startsWith('opencode/'));
  const selectedIds = opencodeLines.length > 0 ? opencodeLines : cliLines;

  if (selectedIds.length === 0) {
    const pub = await getOpencodePublicFreeModels(forceRefresh);
    return {
      items: pub.items,
      source: 'live-catalog',
      accountLabel: '',
      installed: true,
      syncedAt: new Date().toISOString(),
    };
  }

  const rawItems: AccountModelItem[] = selectedIds.map((id) => {
    const bare = id.replace(/^opencode\//i, '').toLowerCase();
    const meta = zenMap.get(id.toLowerCase()) || zenMap.get(bare);
    return {
      id,
      displayName: meta?.name || id.replace(/^opencode\//i, ''),
      badge: meta?.isFree || id.includes('-free') || bare === 'big-pickle' ? 'Miễn phí · OpenCode' : 'OpenCode',
      created: meta?.created,
    };
  });

  const authLine = authRes.stdout
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => /opencode/i.test(l));
  const accountLabel = authLine
    ? authLine.replace(/\s+stored$/i, '').replace(/\s+/g, ' ').trim()
    : 'OpenCode CLI';

  return {
    items: normalizeAndSortModelItems(rawItems),
    source: 'account',
    accountLabel,
    installed: true,
    syncedAt: new Date().toISOString(),
  };
}

export async function installOrUpgradeOpencode(action: 'install' | 'upgrade'): Promise<{
  ok: boolean;
  commandUsed: string;
  output: string;
  status: OpencodeStatus;
}> {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const useShellNpm = process.platform === 'win32';

  let commandUsed = '';
  let combinedOutput = '';
  let ok = false;

  if (action === 'upgrade') {
    const resolved = resolveOpencodeExecutable();
    if (resolved) {
      commandUsed = 'opencode upgrade --method npm';
      const upg = await runCommandAsync(resolved.command, ['upgrade', '--method', 'npm'], {
        cwd: getScratchCwd(),
        timeoutMs: 120_000,
        useShell: resolved.useShell,
      }).catch((e) => ({
        status: 1,
        stdout: '',
        stderr: e instanceof Error ? e.message : String(e),
        timedOut: false,
      }));
      combinedOutput = [upg.stdout, upg.stderr].filter(Boolean).join('\n').trim();
      ok = upg.status === 0 && !upg.timedOut;
    }

    // Fallback to direct npm global update if opencode upgrade failed or CLI wasn't installed
    if (!ok) {
      commandUsed = `npm install -g ${OPENCODE_NPM_PACKAGE}@latest`;
      const npmRes = await runCommandAsync(npmCmd, ['install', '-g', `${OPENCODE_NPM_PACKAGE}@latest`], {
        cwd: getScratchCwd(),
        timeoutMs: 150_000,
        useShell: useShellNpm,
      }).catch((e) => ({
        status: 1,
        stdout: '',
        stderr: e instanceof Error ? e.message : String(e),
        timedOut: false,
      }));
      const npmOut = [npmRes.stdout, npmRes.stderr].filter(Boolean).join('\n').trim();
      combinedOutput = combinedOutput ? `${combinedOutput}\n--- Fallback npm ---\n${npmOut}` : npmOut;
      ok = npmRes.status === 0 && !npmRes.timedOut;
    }
  } else {
    commandUsed = `npm install -g ${OPENCODE_NPM_PACKAGE}`;
    const npmRes = await runCommandAsync(npmCmd, ['install', '-g', OPENCODE_NPM_PACKAGE], {
      cwd: getScratchCwd(),
      timeoutMs: 150_000,
      useShell: useShellNpm,
    }).catch((e) => ({
      status: 1,
      stdout: '',
      stderr: e instanceof Error ? e.message : String(e),
      timedOut: false,
    }));
    combinedOutput = [npmRes.stdout, npmRes.stderr].filter(Boolean).join('\n').trim();
    ok = npmRes.status === 0 && !npmRes.timedOut;
  }

  // Bust version cache and re-check live status
  cachedLatestVersion = null;
  cachedZenCatalog = null;
  const status = await getOpencodeStatus(true);

  return {
    ok: ok && status.installed,
    commandUsed,
    output: combinedOutput.slice(-2500),
    status,
  };
}

export async function runOpencodePrompt(req: {
  model: string;
  prompt: string;
  systemPrompt?: string;
  jsonMode?: boolean;
  timeoutMs?: number;
  signal?: AbortSignal;
}): Promise<{ ok: boolean; status: number; text: string; errorMsg: string }> {
  const resolved = resolveOpencodeExecutable();
  if (!resolved) {
    return {
      ok: false,
      status: 400,
      text: '',
      errorMsg: `Chưa cài đặt OpenCode CLI. Vào tab Cài đặt → OpenCode để cài 1 chạm hoặc chạy: npm install -g ${OPENCODE_NPM_PACKAGE}`,
    };
  }

  const rawModel = req.model.trim();
  const baseFullModel = rawModel.includes('/') ? rawModel : `opencode/${rawModel || 'deepseek-v4.1-flash-free'}`;
  // DeepSeek V4.1 Flash Free spends excessive reasoning tokens at default effort; #low is 3x faster with richer SVGs
  const fullModel =
    baseFullModel === 'opencode/deepseek-v4.1-flash-free' ? 'opencode/deepseek-v4.1-flash-free#low' : baseFullModel;

  const sections: string[] = [
    'IMPORTANT EXECUTION RULE: Reply directly with the final answer text ONLY. Do NOT call any tools, shell commands, or file operations.',
  ];
  if (req.systemPrompt?.trim()) {
    sections.push(`SYSTEM INSTRUCTIONS:\n${req.systemPrompt.trim()}`);
  }
  if (req.jsonMode) {
    sections.push('OUTPUT FORMAT: Return ONLY a single valid JSON object with no markdown fences or commentary.');
  }
  sections.push(req.prompt);
  const finalPrompt = sections.join('\n\n');

  const res = await runCommandAsync(
    resolved.command,
    ['run', '--standalone', '--model', fullModel, '--archived', '--format', 'json'],
    {
      stdin: finalPrompt,
      cwd: getScratchCwd(),
      timeoutMs: req.timeoutMs || 90_000,
      useShell: resolved.useShell,
      signal: req.signal,
    }
  );

  if (res.timedOut) {
    return {
      ok: false,
      status: 504,
      text: '',
      errorMsg: `OpenCode CLI quá thời gian chờ (${Math.round((req.timeoutMs || 90_000) / 1000)}s).`,
    };
  }

  const textParts: string[] = [];
  let streamError = '';

  for (const line of res.stdout.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const ev = JSON.parse(trimmed) as {
        type?: string;
        part?: { text?: string; error?: string };
        error?: { message?: string } | string;
        message?: string;
      };
      if (ev.type === 'text' && typeof ev.part?.text === 'string') {
        textParts.push(ev.part.text);
      } else if (ev.type === 'error') {
        if (typeof ev.error === 'string') streamError = ev.error;
        else if (ev.error && typeof ev.error.message === 'string') streamError = ev.error.message;
        else if (typeof ev.message === 'string') streamError = ev.message;
      }
    } catch {
      // Ignore non-JSON log lines
    }
  }

  const finalText = textParts.join('').trim();
  if (finalText) {
    return { ok: true, status: 200, text: finalText, errorMsg: '' };
  }

  const fallbackErr =
    streamError ||
    res.stderr.trim().slice(0, 300) ||
    res.stdout.trim().slice(0, 300) ||
    `OpenCode thoát với mã ${res.status ?? 'unknown'}. Hãy kiểm tra model hoặc chạy: opencode auth login`;

  return {
    ok: false,
    status: res.status === 0 ? 502 : 500,
    text: '',
    errorMsg: fallbackErr,
  };
}

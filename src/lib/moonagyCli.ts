import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MOONAGY_REPO_URL = 'https://github.com/tatv-dev/MoonAGY';
export const MOONAGY_GIT_URL = 'https://github.com/tatv-dev/MoonAGY.git';
export const MOONAGY_MAIN_GO_URL =
  'https://raw.githubusercontent.com/tatv-dev/MoonAGY/main/gateway/cmd/moonagy/main.go';
export const MOONAGY_COMMITS_URL = 'https://api.github.com/repos/tatv-dev/MoonAGY/commits/main';
export const MOONAGY_RELEASES_URL = 'https://api.github.com/repos/tatv-dev/MoonAGY/releases/latest';
export const MOONAGY_GATEWAY_URL = 'http://127.0.0.1:24180';

export interface MoonagyCommands {
  install: string;
  upgrade: string;
  serve: string;
  chatgptLogin: string;
  status: string;
}

export interface MoonagyChatGptAccount {
  id: string;
  email: string;
  name?: string;
  authMode?: string;
  planType?: string;
  status?: string;
  sharingEnabled?: boolean;
  disabled?: boolean;
  active?: boolean;
  priority?: number;
  expiresAt?: number;
}

export interface MoonagyChatGptPool {
  strategy: string;
  stickyLimit: number;
  accounts: MoonagyChatGptAccount[];
}

export interface MoonagyStatus {
  installed: boolean;
  executablePath: string;
  installedVersion: string | null;
  latestVersion: string | null;
  latestCommitSha: string | null;
  latestCommitDate: string | null;
  latestReleaseTag: string | null;
  hasUpdate: boolean;
  gatewayRunning: boolean;
  gatewayUrl: string;
  gatewayUptimeSec?: number;
  enabledModelCount?: number;
  enabledModels?: string[];
  activeProviders?: string[];
  chatgptPool?: MoonagyChatGptPool;
  hasGit: boolean;
  hasGo: boolean;
  repoDir: string;
  repoUrl: string;
  checkedAt: string;
  commands: MoonagyCommands;
}

interface UpstreamCache {
  latestVersion: string | null;
  latestCommitSha: string | null;
  latestCommitDate: string | null;
  latestReleaseTag: string | null;
  fetchedAt: number;
}

let cachedUpstream: UpstreamCache | null = null;
const UPSTREAM_CACHE_TTL_MS = 15 * 60 * 1000;

export function getMoonagyRepoDir(): string {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(/*turbopackIgnore: true*/ os.homedir(), 'AppData', 'Local');
    return path.join(/*turbopackIgnore: true*/ localAppData, 'moonagy', 'repo');
  }
  return path.join(/*turbopackIgnore: true*/ os.homedir(), '.local', 'share', 'moonagy', 'repo');
}

export function getMoonagyCommands(): MoonagyCommands {
  const repoDir = getMoonagyRepoDir();
  if (process.platform === 'win32') {
    return {
      install: `git clone --depth 1 ${MOONAGY_GIT_URL} "${repoDir}" ; powershell -ExecutionPolicy Bypass -File "${path.join(repoDir, 'scripts', 'build-and-install.ps1')}"`,
      upgrade: `git -C "${repoDir}" pull --ff-only ; powershell -ExecutionPolicy Bypass -File "${path.join(repoDir, 'scripts', 'build-and-install.ps1')}"`,
      serve: 'moonagy serve --port 24180',
      chatgptLogin: 'moonagy chatgpt login && moonagy chatgpt models --add --sync',
      status: 'moonagy status',
    };
  }
  return {
    install: `git clone --depth 1 ${MOONAGY_GIT_URL} "${repoDir}" && cd "${path.join(repoDir, 'gateway')}" && ./install.sh`,
    upgrade: `git -C "${repoDir}" pull --ff-only && cd "${path.join(repoDir, 'gateway')}" && ./install.sh`,
    serve: 'moonagy serve --port 24180',
    chatgptLogin: 'moonagy chatgpt login && moonagy chatgpt models --add --sync',
    status: 'moonagy status',
  };
}

function compareSemver(current: string | null, latest: string | null): number {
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

function hasToolOnPath(tool: string): boolean {
  const cmd = process.platform === 'win32' ? 'where.exe' : 'which';
  const res = spawnSync(cmd, [tool], {
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
    timeout: 4000,
    windowsHide: true,
  });
  return res.status === 0 && Boolean(res.stdout?.trim());
}

export function resolveMoonagyExecutable(): string | null {
  if (process.platform === 'win32') {
    const localAppData = process.env.LOCALAPPDATA || path.join(/*turbopackIgnore: true*/ os.homedir(), 'AppData', 'Local');
    const direct = path.join(/*turbopackIgnore: true*/ localAppData, 'moonagy', 'bin', 'moonagy.exe');
    if (fs.existsSync(direct)) return direct;

    const where = spawnSync('where.exe', ['moonagy'], {
      stdio: ['ignore', 'pipe', 'ignore'],
      encoding: 'utf8',
      timeout: 4000,
      windowsHide: true,
    });
    if (where.status === 0 && where.stdout) {
      const first = where.stdout
        .split(/\r?\n/)
        .map((l) => l.trim())
        .find((l) => Boolean(l) && fs.existsSync(l));
      if (first) return first;
    }
    return null;
  }

  const which = spawnSync('which', ['moonagy'], {
    stdio: ['ignore', 'pipe', 'ignore'],
    encoding: 'utf8',
    timeout: 4000,
  });
  if (which.status === 0 && which.stdout.trim()) {
    return which.stdout.trim().split(/\r?\n/)[0];
  }
  return null;
}

function runCommandAsync(
  command: string,
  args: string[],
  opts?: { cwd?: string; timeoutMs?: number; useShell?: boolean }
): Promise<{ status: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: opts?.cwd,
      shell: Boolean(opts?.useShell),
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, NO_COLOR: '1' },
    });

    let stdout = '';
    let stderr = '';
    let settled = false;
    let timedOut = false;

    const timer =
      opts?.timeoutMs && opts.timeoutMs > 0
        ? setTimeout(() => {
            timedOut = true;
            try {
              child.kill('SIGTERM');
            } catch {}
          }, opts.timeoutMs)
        : null;

    child.stdout?.setEncoding('utf8');
    child.stderr?.setEncoding('utf8');
    child.stdout?.on('data', (c: string) => {
      stdout += c;
    });
    child.stderr?.on('data', (c: string) => {
      stderr += c;
    });

    child.on('error', (err) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      reject(err);
    });

    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ status: code, stdout, stderr, timedOut });
    });
  });
}

async function fetchUpstreamMoonagyInfo(forceRefresh = false): Promise<UpstreamCache> {
  if (
    !forceRefresh &&
    cachedUpstream &&
    Date.now() - cachedUpstream.fetchedAt < UPSTREAM_CACHE_TTL_MS
  ) {
    return cachedUpstream;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  const headers = { Accept: 'application/vnd.github+json', 'User-Agent': 'Dorawave-Video-Studio' };

  try {
    const [mainGoRes, commitRes, relRes] = await Promise.all([
      fetch(MOONAGY_MAIN_GO_URL, { signal: controller.signal }).catch(() => null),
      fetch(MOONAGY_COMMITS_URL, { headers, signal: controller.signal }).catch(() => null),
      fetch(MOONAGY_RELEASES_URL, { headers, signal: controller.signal }).catch(() => null),
    ]);
    clearTimeout(timer);

    let latestVersion: string | null = cachedUpstream?.latestVersion || null;
    if (mainGoRes && mainGoRes.ok) {
      const goText = await mainGoRes.text();
      const verMatch = goText.match(/const\s+version\s*=\s*"([^"]+)"/);
      if (verMatch) latestVersion = verMatch[1].trim();
    }

    let latestCommitSha: string | null = cachedUpstream?.latestCommitSha || null;
    let latestCommitDate: string | null = cachedUpstream?.latestCommitDate || null;
    if (commitRes && commitRes.ok) {
      const cData = (await commitRes.json()) as {
        sha?: string;
        commit?: { committer?: { date?: string } };
      };
      if (typeof cData?.sha === 'string') latestCommitSha = cData.sha.slice(0, 7);
      if (typeof cData?.commit?.committer?.date === 'string') {
        latestCommitDate = cData.commit.committer.date;
      }
    }

    let latestReleaseTag: string | null = cachedUpstream?.latestReleaseTag || null;
    if (relRes && relRes.ok) {
      const rData = (await relRes.json()) as { tag_name?: string };
      if (typeof rData?.tag_name === 'string') latestReleaseTag = rData.tag_name.trim();
    }

    cachedUpstream = {
      latestVersion,
      latestCommitSha,
      latestCommitDate,
      latestReleaseTag,
      fetchedAt: Date.now(),
    };
    return cachedUpstream;
  } catch {
    clearTimeout(timer);
    return (
      cachedUpstream || {
        latestVersion: null,
        latestCommitSha: null,
        latestCommitDate: null,
        latestReleaseTag: null,
        fetchedAt: Date.now(),
      }
    );
  }
}

export async function getMoonagyStatus(forceRefresh = false): Promise<MoonagyStatus> {
  const commands = getMoonagyCommands();
  const repoDir = getMoonagyRepoDir();
  const exe = resolveMoonagyExecutable();
  const hasGit = hasToolOnPath('git');
  const hasGo = hasToolOnPath('go');
  const upstreamPromise = fetchUpstreamMoonagyInfo(forceRefresh);

  if (!exe) {
    const up = await upstreamPromise;
    return {
      installed: false,
      executablePath: '',
      installedVersion: null,
      latestVersion: up.latestVersion,
      latestCommitSha: up.latestCommitSha,
      latestCommitDate: up.latestCommitDate,
      latestReleaseTag: up.latestReleaseTag,
      hasUpdate: false,
      gatewayRunning: false,
      gatewayUrl: MOONAGY_GATEWAY_URL,
      hasGit,
      hasGo,
      repoDir,
      repoUrl: MOONAGY_REPO_URL,
      checkedAt: new Date().toISOString(),
      commands,
    };
  }

  const [verRes, statusRes, cgRes, up] = await Promise.all([
    runCommandAsync(exe, ['--version'], { timeoutMs: 6000 }).catch(() => ({
      status: 1,
      stdout: '',
      stderr: '',
      timedOut: false,
    })),
    runCommandAsync(exe, ['status'], { timeoutMs: 6000 }).catch(() => ({
      status: 1,
      stdout: '',
      stderr: '',
      timedOut: false,
    })),
    runCommandAsync(exe, ['chatgpt', 'status', '--json'], { timeoutMs: 6000 }).catch(() => ({
      status: 1,
      stdout: '',
      stderr: '',
      timedOut: false,
    })),
    upstreamPromise,
  ]);

  const verMatch = `${verRes.stdout} ${verRes.stderr}`.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
  const installedVersion = verMatch ? verMatch[1] : null;

  let gatewayRunning = false;
  let gatewayUptimeSec: number | undefined;
  let activeProviders: string[] = [];
  if (statusRes.status === 0 && statusRes.stdout.trim()) {
    try {
      const parsed = JSON.parse(statusRes.stdout.trim()) as {
        running?: boolean;
        status?: string;
        uptime_sec?: number;
        uptimeSec?: number;
        endpoint?: string;
        health?: Array<{ providerId?: string; state?: string }>;
      };
      const upSec = typeof parsed.uptimeSec === 'number' ? parsed.uptimeSec : parsed.uptime_sec;
      if (typeof upSec === 'number' && upSec >= 0) {
        gatewayUptimeSec = upSec;
      }
      if (Array.isArray(parsed.health)) {
        activeProviders = parsed.health
          .map((h) => String(h?.providerId || '').trim())
          .filter(Boolean);
      }
      gatewayRunning = Boolean(
        parsed.running === true ||
          parsed.status === 'running' ||
          parsed.status === 'ok' ||
          typeof upSec === 'number' ||
          (typeof parsed.endpoint === 'string' && parsed.endpoint.startsWith('http'))
      );
    } catch {
      gatewayRunning = /running|ok|24180|uptimeSec/i.test(statusRes.stdout);
    }
  }

  let chatgptPool: MoonagyChatGptPool | undefined;
  if (cgRes.status === 0 && cgRes.stdout.trim()) {
    try {
      const parsedCg = JSON.parse(cgRes.stdout.trim()) as {
        accounts?: Array<Record<string, unknown>>;
        pool?: { strategy?: string; stickyLimit?: number };
      };
      if (Array.isArray(parsedCg.accounts)) {
        chatgptPool = {
          strategy: String(parsedCg.pool?.strategy || 'fill-first'),
          stickyLimit: Number(parsedCg.pool?.stickyLimit) || 3,
          accounts: parsedCg.accounts.map((a) => ({
            id: String(a.id || ''),
            email: String(a.email || a.id || ''),
            name: typeof a.name === 'string' ? a.name : undefined,
            authMode: typeof a.authMode === 'string' ? a.authMode : undefined,
            planType: typeof a.planType === 'string' ? a.planType : undefined,
            status: typeof a.status === 'string' ? a.status : undefined,
            sharingEnabled: typeof a.sharingEnabled === 'boolean' ? a.sharingEnabled : undefined,
            disabled: Boolean(a.disabled || a.status === 'disabled'),
            active: Boolean(a.active),
            priority: typeof a.priority === 'number' ? a.priority : undefined,
            expiresAt: typeof a.expiresAt === 'number' ? a.expiresAt : undefined,
          })),
        };
      }
    } catch {}
  }

  let enabledModels: string[] = [];
  if (gatewayRunning) {
    try {
      const mCtrl = new AbortController();
      const mTimer = setTimeout(() => mCtrl.abort(), 3000);
      const mRes = await fetch(`${MOONAGY_GATEWAY_URL}/v1beta/models`, { signal: mCtrl.signal });
      clearTimeout(mTimer);
      if (mRes.ok) {
        const mJson = (await mRes.json()) as { models?: Array<{ name?: string }> };
        if (Array.isArray(mJson.models)) {
          enabledModels = mJson.models
            .map((m) => String(m.name || '').replace(/^models\//, '').trim())
            .filter(Boolean);
        }
      }
    } catch {}
  }

  const hasUpdate = Boolean(
    installedVersion && up.latestVersion && compareSemver(installedVersion, up.latestVersion) < 0
  );

  return {
    installed: Boolean(installedVersion || verRes.status === 0),
    executablePath: exe,
    installedVersion,
    latestVersion: up.latestVersion,
    latestCommitSha: up.latestCommitSha,
    latestCommitDate: up.latestCommitDate,
    latestReleaseTag: up.latestReleaseTag,
    hasUpdate,
    gatewayRunning,
    gatewayUrl: MOONAGY_GATEWAY_URL,
    gatewayUptimeSec,
    enabledModelCount: enabledModels.length,
    enabledModels,
    activeProviders,
    chatgptPool,
    hasGit,
    hasGo,
    repoDir,
    repoUrl: MOONAGY_REPO_URL,
    checkedAt: new Date().toISOString(),
    commands,
  };
}

export async function installOrUpgradeMoonagy(action: 'install' | 'upgrade'): Promise<{
  ok: boolean;
  commandUsed: string;
  output: string;
  status: MoonagyStatus;
}> {
  const repoDir = getMoonagyRepoDir();
  const hasGit = hasToolOnPath('git');
  const hasGo = hasToolOnPath('go');

  if (!hasGit || !hasGo) {
    const missing = [!hasGit ? 'Git' : '', !hasGo ? 'Go 1.26+' : ''].filter(Boolean).join(' và ');
    const status = await getMoonagyStatus(true);
    return {
      ok: false,
      commandUsed: 'precheck',
      output: `Thiếu ${missing} trên máy để build MoonAGY từ GitHub (${MOONAGY_REPO_URL}). Hãy cài ${missing} rồi thử lại.`,
      status,
    };
  }

  const logs: string[] = [];
  let commandUsed = '';
  const gitDirExists = fs.existsSync(path.join(repoDir, '.git'));

  if (gitDirExists && action === 'upgrade') {
    commandUsed = `git -C "${repoDir}" pull --ff-only`;
    const pullRes = await runCommandAsync('git', ['-C', repoDir, 'pull', '--ff-only'], {
      timeoutMs: 60_000,
    });
    logs.push(`$ ${commandUsed}\n${[pullRes.stdout, pullRes.stderr].filter(Boolean).join('\n').trim()}`);
    if (pullRes.status !== 0) {
      // Fallback: hard reset to origin/main if fast-forward failed
      const fetchRes = await runCommandAsync('git', ['-C', repoDir, 'fetch', 'origin', 'main', '--depth', '1'], {
        timeoutMs: 60_000,
      });
      const resetRes = await runCommandAsync('git', ['-C', repoDir, 'reset', '--hard', 'FETCH_HEAD'], {
        timeoutMs: 30_000,
      });
      logs.push([fetchRes.stdout, fetchRes.stderr, resetRes.stdout, resetRes.stderr].filter(Boolean).join('\n').trim());
    }
  } else {
    if (fs.existsSync(repoDir)) {
      fs.rmSync(repoDir, { recursive: true, force: true });
    }
    fs.mkdirSync(path.dirname(repoDir), { recursive: true });
    commandUsed = `git clone --depth 1 ${MOONAGY_GIT_URL} "${repoDir}"`;
    const cloneRes = await runCommandAsync('git', ['clone', '--depth', '1', MOONAGY_GIT_URL, repoDir], {
      timeoutMs: 90_000,
    });
    logs.push(`$ ${commandUsed}\n${[cloneRes.stdout, cloneRes.stderr].filter(Boolean).join('\n').trim()}`);
    if (cloneRes.status !== 0) {
      const status = await getMoonagyStatus(true);
      return {
        ok: false,
        commandUsed,
        output: logs.join('\n\n').slice(-2500),
        status,
      };
    }
  }

  let buildOk = false;
  if (process.platform === 'win32') {
    const scriptPath = path.join(repoDir, 'scripts', 'build-and-install.ps1');
    commandUsed = `powershell -ExecutionPolicy Bypass -File "${scriptPath}"`;
    const psRes = await runCommandAsync(
      'powershell.exe',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath],
      { cwd: repoDir, timeoutMs: 240_000 }
    );
    logs.push(`$ ${commandUsed}\n${[psRes.stdout, psRes.stderr].filter(Boolean).join('\n').trim()}`);
    buildOk = psRes.status === 0 && !psRes.timedOut;
  } else {
    const gwDir = path.join(repoDir, 'gateway');
    commandUsed = 'bash ./install.sh';
    const shRes = await runCommandAsync('bash', ['./install.sh'], {
      cwd: gwDir,
      timeoutMs: 240_000,
    });
    logs.push(`$ ${commandUsed}\n${[shRes.stdout, shRes.stderr].filter(Boolean).join('\n').trim()}`);
    buildOk = shRes.status === 0 && !shRes.timedOut;
  }

  cachedUpstream = null;
  const status = await getMoonagyStatus(true);

  return {
    ok: buildOk && status.installed,
    commandUsed,
    output: logs.join('\n\n').slice(-2500),
    status,
  };
}

const ALLOWED_MOONAGY_PRESETS = new Set([
  'anthropic',
  'openai',
  'openai-responses',
  'openrouter',
  'flyrouter',
  'deepseek',
  'deepseek-v4',
  'groq',
  'together',
  'fireworks',
  'gemini',
  'qwen',
  'zai',
  'kimi',
  'ollama',
  'lmstudio',
  'custom',
]);

export async function startMoonagyGateway(port = 24180, restart = false): Promise<{
  ok: boolean;
  commandUsed: string;
  output: string;
  status: MoonagyStatus;
}> {
  const exe = resolveMoonagyExecutable();
  const cleanPort = Number.isInteger(port) && port >= 1024 && port <= 65535 ? port : 24180;
  const commandUsed = restart ? `restart moonagy serve --port ${cleanPort}` : `moonagy serve --port ${cleanPort}`;
  if (!exe) {
    const status = await getMoonagyStatus(false);
    return { ok: false, commandUsed, output: 'Chưa cài MoonAGY trên máy.', status };
  }

  if (restart) {
    try {
      if (process.platform === 'win32') {
        spawnSync('taskkill.exe', ['/F', '/IM', 'moonagy.exe'], { stdio: 'ignore', windowsHide: true, timeout: 4000 });
      } else {
        spawnSync('pkill', ['-f', 'moonagy serve'], { stdio: 'ignore', timeout: 4000 });
      }
      await new Promise((r) => setTimeout(r, 600));
    } catch {}
  }

  try {
    const child = spawn(exe, ['serve', '--port', String(cleanPort)], {
      detached: true,
      windowsHide: true,
      stdio: 'ignore',
    });
    child.unref();
  } catch (err) {
    const status = await getMoonagyStatus(false);
    return {
      ok: false,
      commandUsed,
      output: err instanceof Error ? err.message : 'Không khởi động được MoonAGY Gateway.',
      status,
    };
  }

  await new Promise((r) => setTimeout(r, 1500));
  const status = await getMoonagyStatus(false);
  return {
    ok: status.gatewayRunning,
    commandUsed,
    output: status.gatewayRunning
      ? `MoonAGY Gateway đã ${restart ? 'khởi động lại' : 'chạy'} tại http://127.0.0.1:${cleanPort} (${status.enabledModelCount ?? 0} model đang bật).`
      : `Đã gửi lệnh khởi động MoonAGY trên cổng ${cleanPort}. Bấm "Kiểm tra" sau vài giây nếu chưa thấy Online.`,
    status,
  };
}

export async function detectLocalMoonagyProviders(): Promise<{
  ok: boolean;
  commandUsed: string;
  output: string;
  status: MoonagyStatus;
}> {
  const exe = resolveMoonagyExecutable();
  const commandUsed = 'moonagy detect-local --add --sync';
  if (!exe) {
    const status = await getMoonagyStatus(false);
    return { ok: false, commandUsed, output: 'Chưa cài MoonAGY trên máy.', status };
  }
  const res = await runCommandAsync(exe, ['detect-local', '--add', '--sync'], { timeoutMs: 30_000 });
  const output = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
  const status = await getMoonagyStatus(false);
  return {
    ok: res.status === 0 && !res.timedOut,
    commandUsed,
    output: output.slice(-2000) || (res.status === 0 ? 'Đã quét & đồng bộ các runtime local vào MoonAGY.' : 'Quét local thất bại.'),
    status,
  };
}

export async function addMoonagyProvider(input: {
  preset: string;
  apiKey?: string;
  model?: string;
  baseUrl?: string;
  name?: string;
}): Promise<{
  ok: boolean;
  commandUsed: string;
  output: string;
  status: MoonagyStatus;
}> {
  const exe = resolveMoonagyExecutable();
  const preset = input.preset.trim().toLowerCase();
  if (!exe) {
    const status = await getMoonagyStatus(false);
    return { ok: false, commandUsed: 'moonagy add-provider', output: 'Chưa cài MoonAGY trên máy.', status };
  }
  if (!ALLOWED_MOONAGY_PRESETS.has(preset)) {
    const status = await getMoonagyStatus(false);
    return { ok: false, commandUsed: 'moonagy add-provider', output: `Preset không hợp lệ: ${preset}`, status };
  }

  const args: string[] = ['add-provider'];
  const displayArgs: string[] = ['moonagy', 'add-provider'];

  if (preset !== 'custom') {
    args.push('--preset', preset);
    displayArgs.push('--preset', preset);
  } else {
    const customName = input.name?.trim() || 'Custom Provider';
    args.push('--name', customName, '--api', 'openai-compatible');
    displayArgs.push('--name', `"${customName}"`, '--api', 'openai-compatible');
  }

  if (input.baseUrl?.trim()) {
    args.push('--base-url', input.baseUrl.trim());
    displayArgs.push('--base-url', input.baseUrl.trim());
  }
  if (input.apiKey?.trim()) {
    args.push('--api-key', input.apiKey.trim());
    displayArgs.push('--api-key', '***');
  } else if (preset === 'ollama' || preset === 'lmstudio') {
    args.push('--auth', 'none');
    displayArgs.push('--auth', 'none');
  }
  if (input.model?.trim()) {
    args.push('--model', input.model.trim());
    displayArgs.push('--model', input.model.trim());
  }
  args.push('--sync');
  displayArgs.push('--sync');

  const commandUsed = displayArgs.join(' ');
  const res = await runCommandAsync(exe, args, { timeoutMs: 30_000 });
  const output = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
  const status = await getMoonagyStatus(false);

  return {
    ok: res.status === 0 && !res.timedOut,
    commandUsed,
    output: output.slice(-2000) || (res.status === 0 ? `Đã thêm provider "${preset}" vào MoonAGY & sync thành công.` : 'Thêm provider thất bại.'),
    status,
  };
}

export async function runMoonagyChatGptAction(input: {
  subAction: 'login' | 'sync-models' | 'use' | 'enable' | 'disable' | 'logout' | 'pool-strategy';
  accountId?: string;
  strategy?: 'fill-first' | 'round-robin';
}): Promise<{
  ok: boolean;
  commandUsed: string;
  output: string;
  status: MoonagyStatus;
}> {
  const exe = resolveMoonagyExecutable();
  if (!exe) {
    const status = await getMoonagyStatus(false);
    return { ok: false, commandUsed: 'moonagy chatgpt', output: 'Chưa cài MoonAGY trên máy.', status };
  }

  const accId = (input.accountId || '').trim();
  const safeAcc = /^[a-zA-Z0-9._@-]+$/.test(accId) ? accId : '';

  if (input.subAction === 'login') {
    // Launch interactive browser OAuth via MoonAGY Codex flow (works with Free, Plus & Pro accounts!)
    const commandUsed = 'moonagy chatgpt login --mode codex';
    try {
      const child = spawn(exe, ['chatgpt', 'login', '--mode', 'codex'], {
        detached: true,
        windowsHide: true,
        stdio: 'ignore',
      });
      child.unref();
    } catch (err) {
      const status = await getMoonagyStatus(false);
      return {
        ok: false,
        commandUsed,
        output: err instanceof Error ? err.message : 'Không mở được trình duyệt đăng nhập MoonAGY.',
        status,
      };
    }
    const status = await getMoonagyStatus(false);
    return {
      ok: true,
      commandUsed,
      output:
        'Đã mở trình duyệt đăng nhập ChatGPT (Codex mode · hỗ trợ cả tài khoản Free/Plus/Pro). Sau khi đăng nhập xong, bấm "Kiểm tra" và "Đồng bộ model ChatGPT".',
      status,
    };
  }

  let args: string[] = [];
  if (input.subAction === 'sync-models') {
    args = ['chatgpt', 'models', '--add', '--sync'];
  } else if (input.subAction === 'pool-strategy') {
    const strat = input.strategy === 'round-robin' ? 'round-robin' : 'fill-first';
    args = ['chatgpt', 'pool', '--strategy', strat];
  } else {
    if (!safeAcc) {
      const status = await getMoonagyStatus(false);
      return { ok: false, commandUsed: 'moonagy chatgpt', output: 'Thiếu mã tài khoản ChatGPT hợp lệ.', status };
    }
    args = ['chatgpt', input.subAction, '--account', safeAcc];
  }

  const commandUsed = `moonagy ${args.join(' ')}`;
  const res = await runCommandAsync(exe, args, { timeoutMs: 30_000 });
  const output = [res.stdout, res.stderr].filter(Boolean).join('\n').trim();
  const status = await getMoonagyStatus(false);
  return {
    ok: res.status === 0 && !res.timedOut,
    commandUsed,
    output: output.slice(-2000) || (res.status === 0 ? 'Đã cập nhật tài khoản ChatGPT trên MoonAGY.' : 'Thao tác thất bại.'),
    status,
  };
}

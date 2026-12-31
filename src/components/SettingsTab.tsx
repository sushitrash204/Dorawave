'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  AlertCircle,
  RefreshCw,
  Loader2,
  Mic,
  LogIn,
  LogOut,
  ExternalLink,
  RotateCcw,
  Upload,
  Globe,
  KeyRound,
  ChevronDown,
  ChevronUp,
  Download,
  Copy,
  Check,
  Terminal,
  ArrowUpCircle,
  Layers,
  Plus,
  Star,
  Trash2,
} from 'lucide-react';
import {
  BATCH_PROFILE_PRESETS,
  PROVIDER_PRESETS,
  resolveBatchConfig,
  type BatchChunkConfig,
  type LlmProtocol,
  type LlmProviderConfig,
  type StoryProject,
} from '@/types/project';
import {
  formatModelDisplayName,
  getProviderDisplayLabel,
  type AccountModelItem,
} from '@/lib/modelCatalog';
import GeminiKeyPoolPanel from '@/components/GeminiKeyPoolPanel';

interface ChatGptAuthStatus {
  connected: boolean;
  hasPlanScope: boolean;
  hasClientId: boolean;
  clientIdPreview?: string;
  email?: string;
  name?: string;
  expiresAt?: number;
}

interface GoogleAuthStatus {
  connected: boolean;
  configured: boolean;
  configSource: 'file' | 'env' | 'none';
  clientIdPreview?: string;
  projectId?: string;
  email?: string;
  name?: string;
  expiresAt?: number;
}

interface OpencodeStatusInfo {
  installed: boolean;
  executablePath: string;
  installedVersion: string | null;
  latestVersion: string | null;
  hasUpdate: boolean;
  authenticated: boolean;
  accountLabel: string;
  checkedAt: string;
  commands: {
    install: string;
    upgrade: string;
    upgradeNpm: string;
    login: string;
    listModels: string;
  };
}

interface MoonagyChatGptAccountInfo {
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

interface MoonagyStatusInfo {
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
  chatgptPool?: {
    strategy: string;
    stickyLimit: number;
    accounts: MoonagyChatGptAccountInfo[];
  };
  hasGit: boolean;
  hasGo: boolean;
  repoDir: string;
  repoUrl: string;
  checkedAt: string;
  commands: {
    install: string;
    upgrade: string;
    serve: string;
    chatgptLogin: string;
    status: string;
  };
}

interface ServerKeysMap {
  gemini: boolean;
  deepseek: boolean;
  openai: boolean;
  anthropic: boolean;
  openrouter: boolean;
  groq: boolean;
}

interface RefreshModelsResult {
  ok: boolean;
  items: AccountModelItem[];
  source?: 'account' | 'live-catalog';
  endpoint?: string;
  accountLabel?: string;
  syncedAt?: string;
  error?: string;
}

interface SettingsTabProps {
  project: StoryProject;
  providerConfig: LlmProviderConfig;
  modelItems: AccountModelItem[];
  modelSource: 'account' | 'live-catalog' | 'fallback';
  accountLabel: string;
  syncedAt?: string;
  modelsLoading: boolean;
  onRefreshModels: (
    targetConfig?: LlmProviderConfig,
    opts?: { silent?: boolean; autoSelectIfMissing?: boolean; allowPublicFallback?: boolean }
  ) => Promise<RefreshModelsResult>;
  customGeminiVoiceKey: string;
  onChangeProvider: (next: LlmProviderConfig) => void;
  onChangeVoiceKey: (key: string) => void;
  onUpdateProject: (updater: (prev: StoryProject) => StoryProject) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

type VendorTab = 'moonagy' | 'opencode' | 'chatgpt' | 'gemini' | 'deepseek' | 'other';

function detectVendorTab(cfg: LlmProviderConfig): VendorTab {
  if (cfg.presetId === 'moonagy') return 'moonagy';
  if (cfg.authMode === 'opencode-cli' || cfg.presetId === 'opencode' || cfg.protocol === 'opencode-cli') {
    return 'opencode';
  }
  if (cfg.authMode === 'chatgpt-oauth' || cfg.presetId === 'chatgpt-web') return 'chatgpt';
  if (cfg.authMode === 'google-oauth' || cfg.presetId === 'gemini' || cfg.presetId === 'gemini-oauth') {
    return 'gemini';
  }
  if (cfg.presetId === 'deepseek') return 'deepseek';
  return 'other';
}

export default function SettingsTab({
  project,
  providerConfig,
  modelItems,
  modelSource,
  accountLabel,
  syncedAt,
  modelsLoading,
  onRefreshModels,
  customGeminiVoiceKey,
  onChangeProvider,
  onChangeVoiceKey,
  onUpdateProject,
  onNotify,
}: SettingsTabProps) {
  const [vendorTab, setVendorTab] = useState<VendorTab>(() => detectVendorTab(providerConfig));
  const [customModelDraft, setCustomModelDraft] = useState('');
  const [showVoiceSection, setShowVoiceSection] = useState(false);

  const [serverKeys, setServerKeys] = useState<ServerKeysMap>({
    gemini: false,
    deepseek: false,
    openai: false,
    anthropic: false,
    openrouter: false,
    groq: false,
  });
  const [probeMsg, setProbeMsg] = useState<{ text: string; ok: boolean } | null>(null);

  // ChatGPT OAuth
  const [chatGptStatus, setChatGptStatus] = useState<ChatGptAuthStatus | null>(null);
  const [chatGptLoading, setChatGptLoading] = useState(false);
  const [chatGptFallbackUrl, setChatGptFallbackUrl] = useState<string | null>(null);

  // Google OAuth
  const [googleStatus, setGoogleStatus] = useState<GoogleAuthStatus | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const [googleFallbackUrl, setGoogleFallbackUrl] = useState<string | null>(null);
  const [showGoogleManual, setShowGoogleManual] = useState(false);
  const [googleClientId, setGoogleClientId] = useState('');
  const [googleClientSecret, setGoogleClientSecret] = useState('');
  const [googleProjectId, setGoogleProjectId] = useState('');
  const googleFileRef = useRef<HTMLInputElement | null>(null);

  // OpenCode CLI
  const [opencodeStatus, setOpencodeStatus] = useState<OpencodeStatusInfo | null>(null);
  const [opencodeChecking, setOpencodeChecking] = useState(false);
  const [opencodeBusyAction, setOpencodeBusyAction] = useState<'install' | 'upgrade' | null>(null);
  const [opencodeLog, setOpencodeLog] = useState<{ ok: boolean; cmd: string; output: string } | null>(null);
  const [copiedCmdKey, setCopiedCmdKey] = useState<string | null>(null);
  const [showOpencodeCommands, setShowOpencodeCommands] = useState(false);

  // MoonAGY Local Gateway
  const [moonagyStatus, setMoonagyStatus] = useState<MoonagyStatusInfo | null>(null);
  const [moonagyChecking, setMoonagyChecking] = useState(false);
  const [moonagyBusyAction, setMoonagyBusyAction] = useState<string | null>(null);
  const [moonagyLog, setMoonagyLog] = useState<{ ok: boolean; cmd: string; output: string } | null>(null);
  const [showMoonagyCommands, setShowMoonagyCommands] = useState(false);
  const [showMoonagyAddProvider, setShowMoonagyAddProvider] = useState(false);
  const [moonagyAddPreset, setMoonagyAddPreset] = useState('deepseek');
  const [moonagyAddKey, setMoonagyAddKey] = useState('');
  const [moonagyAddModel, setMoonagyAddModel] = useState('');
  const [moonagyAddBaseUrl, setMoonagyAddBaseUrl] = useState('');

  const isMoonagy = providerConfig.presetId === 'moonagy';
  const isChatGptOAuth =
    providerConfig.authMode === 'chatgpt-oauth' || providerConfig.presetId === 'chatgpt-web';
  const isGoogleOAuth =
    providerConfig.authMode === 'google-oauth' || providerConfig.presetId === 'gemini-oauth';
  const isOpenCodeCli =
    providerConfig.authMode === 'opencode-cli' ||
    providerConfig.presetId === 'opencode' ||
    providerConfig.protocol === 'opencode-cli';

  const loadChatGptStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/chatgpt-auth/status', { cache: 'no-store' });
      const data = (await res.json()) as ChatGptAuthStatus;
      setChatGptStatus(data);
      return data;
    } catch {
      setChatGptStatus({ connected: false, hasPlanScope: false, hasClientId: false });
      return null;
    }
  }, []);

  const loadGoogleStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/google-auth/status', { cache: 'no-store' });
      const data = (await res.json()) as GoogleAuthStatus;
      setGoogleStatus(data);
      return data;
    } catch {
      setGoogleStatus({ connected: false, configured: false, configSource: 'none' });
      return null;
    }
  }, []);

  const loadOpencodeStatus = useCallback(async (forceRefresh = false) => {
    setOpencodeChecking(true);
    try {
      const res = await fetch(`/api/opencode${forceRefresh ? '?refresh=1' : ''}`, { cache: 'no-store' });
      const data = (await res.json()) as OpencodeStatusInfo;
      if (res.ok && data && typeof data.installed === 'boolean') {
        setOpencodeStatus(data);
        if (data.hasUpdate) setShowOpencodeCommands(true);
        return data;
      }
      return null;
    } catch {
      return null;
    } finally {
      setOpencodeChecking(false);
    }
  }, []);

  const loadMoonagyStatus = useCallback(async (forceRefresh = false) => {
    setMoonagyChecking(true);
    try {
      const res = await fetch(`/api/moonagy${forceRefresh ? '?refresh=1' : ''}`, { cache: 'no-store' });
      const data = (await res.json()) as MoonagyStatusInfo;
      if (res.ok && data && typeof data.installed === 'boolean') {
        setMoonagyStatus(data);
        if (data.hasUpdate) setShowMoonagyCommands(true);
        return data;
      }
      return null;
    } catch {
      return null;
    } finally {
      setMoonagyChecking(false);
    }
  }, []);

  useEffect(() => {
    fetch('/api/status')
      .then((r) => r.json())
      .then((d) => {
        if (d.serverKeys) setServerKeys(d.serverKeys);
      })
      .catch(() => {});
    loadChatGptStatus();
    loadGoogleStatus();
    loadOpencodeStatus(false);
    loadMoonagyStatus(false);
  }, [loadChatGptStatus, loadGoogleStatus, loadOpencodeStatus, loadMoonagyStatus]);

  const applyPreset = useCallback(
    (presetId: string, silent = false) => {
      const preset = PROVIDER_PRESETS.find((p) => p.id === presetId);
      if (!preset) return;
      const nextCfg: LlmProviderConfig = {
        ...providerConfig,
        presetId: preset.id,
        protocol: preset.protocol,
        baseUrl: preset.baseUrl,
        authMode: preset.authMode || 'api-key',
      };
      onChangeProvider(nextCfg);
      if (preset.defaultModel) {
        onUpdateProject((p) => ({
          ...p,
          storyModel: preset.defaultModel,
          canvasModel: preset.defaultModel,
        }));
      }
      setProbeMsg(null);
      if (!silent) onNotify(`Đã chuyển sang ${preset.name}.`);
      void onRefreshModels(nextCfg, {
        silent: true,
        autoSelectIfMissing: true,
        allowPublicFallback: true,
      });
    },
    [onChangeProvider, onNotify, onRefreshModels, onUpdateProject, providerConfig]
  );

  // Popup completion listener
  useEffect(() => {
    const onMessage = async (event: MessageEvent) => {
      if (!event.data || typeof event.data !== 'object') return;

      if (event.data.type === 'dorawave-chatgpt-auth') {
        setChatGptLoading(false);
        setChatGptFallbackUrl(null);
        const latest = await loadChatGptStatus();
        if (event.data.ok) {
          applyPreset('chatgpt-web', true);
          onNotify(
            latest?.hasPlanScope || event.data.hasPlanScope
              ? `Đã kết nối ChatGPT Web (${event.data.email || latest?.email || 'tài khoản'}) & đang tải model thật của acc!`
              : 'Đã đăng nhập ChatGPT nhưng chưa bật quyền dùng gói web (chatgpt.tokens.use.direct).',
            latest?.hasPlanScope || event.data.hasPlanScope ? 'ok' : 'err'
          );
        } else {
          onNotify(event.data.error || 'Đăng nhập ChatGPT không thành công.', 'err');
        }
      }

      if (event.data.type === 'dorawave-google-auth') {
        setGoogleLoading(false);
        setGoogleFallbackUrl(null);
        const latest = await loadGoogleStatus();
        if (event.data.ok) {
          applyPreset('gemini-oauth', true);
          onNotify(
            `Đã kết nối Google Gemini OAuth (${event.data.email || latest?.email || 'Google'}) & đang tải model!`
          );
        } else {
          onNotify(event.data.error || 'Đăng nhập Google OAuth không thành công.', 'err');
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [applyPreset, loadChatGptStatus, loadGoogleStatus, onNotify]);

  const openOAuthPopup = (url: string, name: string, onClosed: () => void, onBlocked: () => void) => {
    const w = 540;
    const h = 720;
    const left = Math.max(0, Math.round(window.screenX + (window.outerWidth - w) / 2));
    const top = Math.max(0, Math.round(window.screenY + (window.outerHeight - h) / 2));
    const popup = window.open(
      url,
      name,
      `width=${w},height=${h},left=${left},top=${top},resizable=yes,scrollbars=yes`
    );
    if (!popup) {
      onBlocked();
      return;
    }
    const timer = setInterval(() => {
      if (popup.closed) {
        clearInterval(timer);
        onClosed();
      }
    }, 800);
  };

  const handleChatGptLogin = async () => {
    setChatGptLoading(true);
    setChatGptFallbackUrl(null);
    try {
      const res = await fetch('/api/chatgpt-auth/start', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.authorizeUrl) throw new Error(data.error || 'Không tạo được link đăng nhập.');
      openOAuthPopup(
        data.authorizeUrl,
        'dorawave_chatgpt_oauth',
        async () => {
          setChatGptLoading(false);
          const latest = await loadChatGptStatus();
          if (latest?.connected) applyPreset('chatgpt-web', true);
        },
        () => {
          setChatGptFallbackUrl(data.authorizeUrl);
          setChatGptLoading(false);
          onNotify('Trình duyệt chặn popup — bấm link mở tay bên dưới.', 'err');
        }
      );
    } catch (err) {
      setChatGptLoading(false);
      onNotify(err instanceof Error ? err.message : 'Lỗi đăng nhập ChatGPT.', 'err');
    }
  };

  const handleChatGptLogout = async (resetClient = false) => {
    setChatGptLoading(true);
    try {
      await fetch('/api/chatgpt-auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ resetClient }),
      });
      await loadChatGptStatus();
      onNotify(resetClient ? 'Đã đăng xuất & xóa OAuth Client.' : 'Đã đăng xuất ChatGPT Web.');
    } finally {
      setChatGptLoading(false);
    }
  };

  const handleUploadGoogleJson = async (file?: File) => {
    if (!file) return;
    setGoogleLoading(true);
    try {
      const text = await file.text();
      const res = await fetch('/api/google-auth/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientSecretJson: text }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'File JSON không hợp lệ.');
      setGoogleStatus(data);
      setShowGoogleManual(false);
      onNotify('Đã nạp client_secret.json — bấm Đăng nhập Google ngay!');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi đọc file JSON.', 'err');
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleSaveGoogleManual = async () => {
    if (!googleClientId.trim()) return;
    setGoogleLoading(true);
    try {
      const res = await fetch('/api/google-auth/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientId: googleClientId.trim(),
          clientSecret: googleClientSecret.trim(),
          projectId: googleProjectId.trim(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không lưu được cấu hình.');
      setGoogleStatus(data);
      setShowGoogleManual(false);
      setGoogleClientSecret('');
      onNotify('Đã lưu Google OAuth Client.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi lưu cấu hình.', 'err');
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleGoogleLogin = async () => {
    setGoogleLoading(true);
    setGoogleFallbackUrl(null);
    try {
      const res = await fetch('/api/google-auth/start', { method: 'POST' });
      const data = await res.json();
      if (!res.ok || !data.authorizeUrl) throw new Error(data.error || 'Không tạo được link Google.');
      openOAuthPopup(
        data.authorizeUrl,
        'dorawave_google_oauth',
        async () => {
          setGoogleLoading(false);
          const latest = await loadGoogleStatus();
          if (latest?.connected) applyPreset('gemini-oauth', true);
        },
        () => {
          setGoogleFallbackUrl(data.authorizeUrl);
          setGoogleLoading(false);
          onNotify('Trình duyệt chặn popup — bấm link mở tay bên dưới.', 'err');
        }
      );
    } catch (err) {
      setGoogleLoading(false);
      onNotify(err instanceof Error ? err.message : 'Lỗi đăng nhập Google.', 'err');
    }
  };

  const handleGoogleLogout = async (clearConfig = false) => {
    setGoogleLoading(true);
    try {
      await fetch('/api/google-auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clearConfig }),
      });
      await loadGoogleStatus();
      onNotify(clearConfig ? 'Đã xóa Google OAuth Client.' : 'Đã đăng xuất Google.');
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleOpencodeAction = async (action: 'install' | 'upgrade') => {
    setOpencodeBusyAction(action);
    setOpencodeLog(null);
    try {
      const res = await fetch('/api/opencode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action }),
      });
      const data = await res.json();
      if (data.status) setOpencodeStatus(data.status as OpencodeStatusInfo);
      setOpencodeLog({
        ok: Boolean(data.ok),
        cmd: data.commandUsed || (action === 'install' ? 'npm install -g @opencode/cli' : 'opencode upgrade --method npm'),
        output: data.output || data.error || '',
      });
      if (res.ok && data.ok) {
        const ver = data.status?.installedVersion ? ` v${data.status.installedVersion}` : '';
        onNotify(
          action === 'install'
            ? `Đã cài xong OpenCode${ver} & đang đồng bộ model miễn phí!`
            : `Đã cập nhật OpenCode${ver} & đang đồng bộ model mới nhất!`
        );
        const ocPreset = PROVIDER_PRESETS.find((p) => p.id === 'opencode');
        if (ocPreset) {
          void onRefreshModels(
            {
              presetId: ocPreset.id,
              protocol: ocPreset.protocol,
              baseUrl: ocPreset.baseUrl,
              apiKey: '',
              authMode: 'opencode-cli',
            },
            { silent: true, autoSelectIfMissing: true, allowPublicFallback: true }
          );
        }
      } else {
        onNotify(data.error || 'Chạy lệnh OpenCode thất bại — hãy copy lệnh bên dưới chạy tay.', 'err');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi gọi API cài đặt/cập nhật OpenCode.', 'err');
    } finally {
      setOpencodeBusyAction(null);
    }
  };

  const handleMoonagyAction = async (
    action: 'install' | 'upgrade' | 'serve' | 'restart' | 'detect-local' | 'add-provider'
  ) => {
    setMoonagyBusyAction(action);
    setMoonagyLog(null);
    try {
      const portMatch = (providerConfig.baseUrl || '').match(/:(\d{4,5})/);
      const activePort = portMatch ? Number(portMatch[1]) : 24180;
      const payload: Record<string, unknown> = { action };
      if (action === 'serve' || action === 'restart') payload.port = activePort;
      if (action === 'add-provider') {
        payload.preset = moonagyAddPreset;
        payload.apiKey = moonagyAddKey.trim();
        payload.model = moonagyAddModel.trim();
        payload.baseUrl = moonagyAddBaseUrl.trim();
      }

      const res = await fetch('/api/moonagy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.status) setMoonagyStatus(data.status as MoonagyStatusInfo);
      setMoonagyLog({
        ok: Boolean(data.ok),
        cmd: data.commandUsed || `moonagy ${action}`,
        output: data.output || data.error || '',
      });
      if (res.ok && data.ok) {
        const ver = data.status?.installedVersion ? ` v${data.status.installedVersion}` : '';
        if (action === 'add-provider') {
          setMoonagyAddKey('');
          setMoonagyAddModel('');
          onNotify(`Đã add key "${moonagyAddPreset}" vào MoonAGY & đang đồng bộ model!`);
        } else if (action === 'serve' || action === 'restart') {
          onNotify(
            action === 'restart'
              ? `Đã Restart MoonAGY Gateway trên cổng ${activePort}!`
              : `MoonAGY Gateway đã bật trên cổng ${activePort}!`
          );
        } else if (action === 'detect-local') {
          onNotify('Đã quét & đồng bộ Ollama/LM Studio vào MoonAGY!');
        } else {
          onNotify(
            action === 'install'
              ? `Đã cài xong MoonAGY${ver} từ GitHub & đang đồng bộ model!`
              : `Đã cập nhật MoonAGY${ver} từ GitHub & đang đồng bộ model!`
          );
        }
        const targetBaseUrl = providerConfig.presetId === 'moonagy' && providerConfig.baseUrl
          ? providerConfig.baseUrl
          : 'http://127.0.0.1:24180';
        void onRefreshModels(
          {
            ...providerConfig,
            presetId: 'moonagy',
            protocol: providerConfig.protocol === 'openai-chat' ? 'openai-chat' : 'gemini',
            baseUrl: targetBaseUrl,
            authMode: 'api-key',
          },
          { silent: true, autoSelectIfMissing: true, allowPublicFallback: true }
        );
      } else {
        onNotify(data.error || 'Thao tác MoonAGY thất bại — xem log bên dưới.', 'err');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi gọi API MoonAGY.', 'err');
    } finally {
      setMoonagyBusyAction(null);
    }
  };

  const handleMoonagyChatGpt = async (
    subAction: 'login' | 'sync-models' | 'use' | 'enable' | 'disable' | 'logout' | 'pool-strategy',
    opts?: { accountId?: string; strategy?: 'fill-first' | 'round-robin' }
  ) => {
    setMoonagyBusyAction(`chatgpt:${subAction}`);
    setMoonagyLog(null);
    try {
      const res = await fetch('/api/moonagy', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'chatgpt', subAction, ...opts }),
      });
      const data = await res.json();
      if (data.status) setMoonagyStatus(data.status as MoonagyStatusInfo);
      setMoonagyLog({
        ok: Boolean(data.ok),
        cmd: data.commandUsed || `moonagy chatgpt ${subAction}`,
        output: data.output || data.error || '',
      });
      if (res.ok && data.ok) {
        if (subAction === 'login') {
          onNotify('Đã mở trình duyệt đăng nhập ChatGPT (Codex · hỗ trợ Free/Plus/Pro)!');
        } else if (subAction === 'sync-models') {
          onNotify('Đã đồng bộ model ChatGPT từ MoonAGY!');
          void onRefreshModels(
            {
              ...providerConfig,
              presetId: 'moonagy',
              protocol: 'gemini',
              baseUrl: providerConfig.baseUrl || 'http://127.0.0.1:24180',
              authMode: 'api-key',
            },
            { silent: true, autoSelectIfMissing: true, allowPublicFallback: true }
          );
        } else {
          onNotify('Đã cập nhật ChatGPT Subscription Pool trên MoonAGY.');
        }
      } else {
        onNotify(data.error || 'Thao tác ChatGPT trên MoonAGY thất bại.', 'err');
      }
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi gọi API MoonAGY ChatGPT.', 'err');
    } finally {
      setMoonagyBusyAction(null);
    }
  };

  const handleCopyCommand = async (key: string, cmd: string) => {
    try {
      await navigator.clipboard.writeText(cmd);
      setCopiedCmdKey(key);
      onNotify(`Đã copy lệnh: ${cmd}`);
      setTimeout(() => setCopiedCmdKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {
      onNotify('Không copy được vào clipboard.', 'err');
    }
  };

  const handleRefreshLiveModels = async () => {
    setProbeMsg(null);
    const res = await onRefreshModels(providerConfig, {
      silent: false,
      autoSelectIfMissing: false,
      allowPublicFallback: true,
    });
    if (res.ok) {
      setProbeMsg({
        text:
          res.source === 'account'
            ? `Đã đồng bộ ${res.items.length} model trực tiếp từ tài khoản${res.accountLabel ? ` (${res.accountLabel})` : ''}.`
            : `Chưa đăng nhập/key — đang hiển thị ${res.items.length} model mới nhất từ danh mục live.`,
        ok: true,
      });
    } else {
      setProbeMsg({ text: res.error || 'Không tải được danh sách model.', ok: false });
    }
  };

  const activeProviderLabel = getProviderDisplayLabel(providerConfig);
  const batchCfg = resolveBatchConfig(providerConfig.batchConfig);

  const updateBatchConfig = (patch: Partial<BatchChunkConfig>) => {
    onChangeProvider({
      ...providerConfig,
      batchConfig: resolveBatchConfig({ ...batchCfg, ...patch }),
    });
  };
  const validIds = new Set(modelItems.map((m) => m.id));
  const modelMismatch =
    modelSource === 'account' &&
    modelItems.length > 0 &&
    (!validIds.has(project.storyModel) || !validIds.has(project.canvasModel));

  const otherPresets = PROVIDER_PRESETS.filter(
    (p) => !['moonagy', 'opencode', 'chatgpt-web', 'gemini', 'gemini-oauth', 'deepseek'].includes(p.id)
  );

  return (
    <div className="space-y-4">
      {/* 1. CLEAN VENDOR SEGMENTED TABS */}
      <div className="grid grid-cols-3 gap-1 bg-[#eef0f4] p-1 rounded-xl border border-[#e5e7eb]">
        {[
          {
            id: 'moonagy' as VendorTab,
            label: 'MoonAGY',
            dot: moonagyStatus?.hasUpdate
              ? 'bg-[#f59e0b]'
              : moonagyStatus?.gatewayRunning
              ? 'bg-[#16a34a]'
              : moonagyStatus?.installed || isMoonagy
              ? 'bg-[#2563eb]'
              : '',
          },
          {
            id: 'opencode' as VendorTab,
            label: 'OpenCode',
            dot: opencodeStatus?.hasUpdate
              ? 'bg-[#f59e0b]'
              : opencodeStatus?.installed
              ? 'bg-[#16a34a]'
              : isOpenCodeCli
              ? 'bg-[#2563eb]'
              : '',
          },
          {
            id: 'chatgpt' as VendorTab,
            label: 'ChatGPT',
            dot: chatGptStatus?.connected ? 'bg-[#16a34a]' : isChatGptOAuth ? 'bg-[#2563eb]' : '',
          },
          {
            id: 'gemini' as VendorTab,
            label: 'Gemini',
            dot:
              googleStatus?.connected || serverKeys.gemini
                ? 'bg-[#16a34a]'
                : isGoogleOAuth || providerConfig.presetId === 'gemini'
                ? 'bg-[#2563eb]'
                : '',
          },
          {
            id: 'deepseek' as VendorTab,
            label: 'DeepSeek',
            dot: serverKeys.deepseek ? 'bg-[#16a34a]' : providerConfig.presetId === 'deepseek' ? 'bg-[#2563eb]' : '',
          },
          {
            id: 'other' as VendorTab,
            label: 'Khác',
            dot: detectVendorTab(providerConfig) === 'other' ? 'bg-[#2563eb]' : '',
          },
        ].map((tab) => (
          <button
            key={tab.id}
            onClick={() => {
              setVendorTab(tab.id);
              if (tab.id === 'moonagy' && !isMoonagy) applyPreset('moonagy', true);
              if (tab.id === 'opencode' && !isOpenCodeCli) applyPreset('opencode', true);
              if (tab.id === 'chatgpt' && !isChatGptOAuth) applyPreset('chatgpt-web', true);
              if (tab.id === 'gemini' && providerConfig.presetId !== 'gemini' && !isGoogleOAuth) {
                applyPreset(googleStatus?.connected ? 'gemini-oauth' : 'gemini', true);
              }
              if (tab.id === 'deepseek' && providerConfig.presetId !== 'deepseek') applyPreset('deepseek', true);
            }}
            className={`py-2 px-1.5 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition cursor-pointer ${
              vendorTab === tab.id
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#6b7280] hover:text-[#111827]'
            }`}
          >
            {tab.dot && <span className={`w-1.5 h-1.5 rounded-full shrink-0 ${tab.dot}`} />}
            <span className="truncate">{tab.label}</span>
          </button>
        ))}
      </div>

      {/* 2. VENDOR AUTHENTICATION CARD */}
      <div className="bg-white border border-[#e5e7eb] rounded-xl p-4 space-y-3.5 shadow-2xs">
        {vendorTab === 'moonagy' && (
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[13px] font-semibold text-[#111827] flex items-center gap-1.5">
                  MoonAGY Local Gateway
                  <a
                    href={moonagyStatus?.repoUrl || 'https://github.com/tatv-dev/MoonAGY'}
                    target="_blank"
                    rel="noreferrer"
                    className="text-[11px] font-normal text-[#2563eb] hover:underline inline-flex items-center gap-0.5"
                  >
                    GitHub <ExternalLink className="w-3 h-3" />
                  </a>
                </h3>
                <p className="text-xs text-[#6b7280] mt-0.5 leading-relaxed">
                  Gọi model trực tiếp qua MoonAGY Gateway (<code className="font-mono text-[#111827]">127.0.0.1:24180</code>) · hỗ trợ cài & cập nhật thẳng từ repo <code className="font-mono text-[#111827]">tatv-dev/MoonAGY</code>.
                </p>
              </div>
              <button
                disabled={moonagyChecking || moonagyBusyAction !== null}
                onClick={() => loadMoonagyStatus(true)}
                className="studio-btn-secondary px-2.5 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                title="Kiểm tra trạng thái & phiên bản mới nhất trên GitHub"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${moonagyChecking ? 'animate-spin' : ''}`} />
                Kiểm tra
              </button>
            </div>

            {!moonagyStatus ? (
              <div className="rounded-lg bg-[#f8f9fb] border border-[#e5e7eb] px-3 py-2.5 text-xs text-[#6b7280] flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>Đang kiểm tra MoonAGY & phiên bản trên GitHub...</span>
              </div>
            ) : !moonagyStatus.installed ? (
              <div className="rounded-lg bg-[#fffbeb] border border-[#fde68a] p-3 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-[#d97706] shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-[#92400e]">Chưa cài đặt MoonAGY trên máy</p>
                      <p className="text-[11px] text-[#92400e]/90 mt-0.5">
                        Bấm cài tự động từ GitHub ({moonagyStatus.latestVersion ? `v${moonagyStatus.latestVersion}` : 'main'}
                        {moonagyStatus.latestCommitSha ? ` · #${moonagyStatus.latestCommitSha}` : ''}) — yêu cầu có Git & Go 1.26+.
                      </p>
                      {(!moonagyStatus.hasGit || !moonagyStatus.hasGo) && (
                        <p className="text-[11px] text-[#be123c] font-medium mt-1">
                          Thiếu: {[!moonagyStatus.hasGit ? 'Git' : '', !moonagyStatus.hasGo ? 'Go 1.26+' : ''].filter(Boolean).join(', ')}.
                        </p>
                      )}
                    </div>
                  </div>
                  <button
                    disabled={moonagyBusyAction !== null}
                    onClick={() => handleMoonagyAction('install')}
                    className="studio-btn-primary px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    {moonagyBusyAction === 'install' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    {moonagyBusyAction === 'install' ? 'Đang build & cài...' : 'Cài MoonAGY'}
                  </button>
                </div>

                <div className="flex items-center justify-between gap-2 bg-white/90 border border-[#fde68a] rounded-md px-2.5 py-1.5">
                  <div className="min-w-0">
                    <span className="text-[10px] uppercase tracking-wide text-[#92400e] block">Lệnh cài đặt (PowerShell)</span>
                    <code className="font-mono text-[11px] text-[#111827] break-all">{moonagyStatus.commands.install}</code>
                  </div>
                  <button
                    type="button"
                    onClick={() => handleCopyCommand('moonagy-install', moonagyStatus.commands.install)}
                    className="p-1.5 rounded hover:bg-[#fef3c7] text-[#92400e] cursor-pointer shrink-0"
                    title="Copy lệnh"
                  >
                    {copiedCmdKey === 'moonagy-install' ? <Check className="w-3.5 h-3.5 text-[#16a34a]" /> : <Copy className="w-3.5 h-3.5" />}
                  </button>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="rounded-lg bg-[#f8f9fb] border border-[#e5e7eb] p-3 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 className="w-4 h-4 text-[#16a34a] shrink-0" />
                      <div className="min-w-0">
                        <span className="font-semibold text-[#111827]">
                          MoonAGY {moonagyStatus.installedVersion ? `v${moonagyStatus.installedVersion}` : 'đã cài'}
                        </span>
                        {moonagyStatus.latestCommitSha ? (
                          <span className="text-[#6b7280] font-mono text-[11px]">
                            {' '}· GitHub {moonagyStatus.latestVersion ? `v${moonagyStatus.latestVersion}` : 'main'} ({moonagyStatus.latestCommitSha})
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                          moonagyStatus.gatewayRunning
                            ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                            : 'bg-[#fff1f2] border-[#fecdd3] text-[#be123c]'
                        }`}
                      >
                        {moonagyStatus.gatewayRunning ? 'Gateway Online (:24180)' : 'Gateway chưa chạy'}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-medium border ${
                          moonagyStatus.hasUpdate
                            ? 'bg-[#fffbeb] border-[#fde68a] text-[#b45309]'
                            : 'bg-[#eff6ff] border-[#bfdbfe] text-[#1d4ed8]'
                        }`}
                      >
                        {moonagyStatus.hasUpdate && moonagyStatus.latestVersion
                          ? `Có bản mới v${moonagyStatus.latestVersion}`
                          : 'Bản mới nhất'}
                      </span>
                    </div>
                  </div>

                  {moonagyStatus.activeProviders && moonagyStatus.activeProviders.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#4b5563]">
                      <span>Providers đang bật:</span>
                      {moonagyStatus.activeProviders.map((pid) => (
                        <span
                          key={pid}
                          className="px-1.5 py-0.5 rounded bg-white border border-[#e5e7eb] font-mono text-[10px] text-[#111827]"
                        >
                          {pid}
                        </span>
                      ))}
                    </div>
                  )}

                  {moonagyStatus.gatewayRunning && (moonagyStatus.enabledModelCount ?? 0) === 0 && (
                    <div className="rounded-md bg-[#fffbeb] border border-[#fde68a] px-2.5 py-2 text-[11px] text-[#92400e] space-y-1">
                      <p className="font-semibold">
                        Gateway đang chạy nhưng có 0 model được bật (/v1beta/models rỗng)
                      </p>
                      <p className="text-[#92400e]/90">
                        Hãy mở sidebar MoonAGY bật công tắc ON + bật model (ví dụ <code className="font-mono">gpt-6-luna</code>) rồi bấm <b>Restart Gateway</b> bên dưới để nạp cấu hình mới vào RAM!
                      </p>
                    </div>
                  )}

                  {moonagyStatus.enabledModels && moonagyStatus.enabledModels.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-[#15803d]">
                      <span>Model sẵn sàng:</span>
                      {moonagyStatus.enabledModels.map((mid) => (
                        <span
                          key={mid}
                          className="px-1.5 py-0.5 rounded bg-[#f0fdf4] border border-[#bbf7d0] font-mono text-[10px] text-[#15803d]"
                        >
                          {mid}
                        </span>
                      ))}
                    </div>
                  )}

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <span className="text-[11px] text-[#4b5563]">
                      {moonagyStatus.hasUpdate && moonagyStatus.latestVersion
                        ? `Có bản cập nhật v${moonagyStatus.installedVersion} → v${moonagyStatus.latestVersion} trên GitHub.`
                        : 'Bạn có thể kéo commit mới nhất từ GitHub và build lại bất cứ lúc nào.'}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        disabled={moonagyBusyAction !== null}
                        onClick={() => handleMoonagyAction(moonagyStatus.gatewayRunning ? 'restart' : 'serve')}
                        className={`${
                          moonagyStatus.gatewayRunning ? 'studio-btn-secondary' : 'studio-btn-primary'
                        } px-2.5 py-1.5 text-xs flex items-center gap-1 cursor-pointer`}
                      >
                        {moonagyBusyAction === 'serve' || moonagyBusyAction === 'restart' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <RotateCcw className="w-3.5 h-3.5" />
                        )}
                        {moonagyStatus.gatewayRunning ? 'Restart Gateway' : 'Bật Gateway'}
                      </button>
                      <button
                        disabled={moonagyBusyAction !== null}
                        onClick={() => handleMoonagyAction('upgrade')}
                        className={`${
                          moonagyStatus.hasUpdate ? 'studio-btn-primary' : 'studio-btn-secondary'
                        } px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer shrink-0`}
                      >
                        {moonagyBusyAction === 'upgrade' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ArrowUpCircle className="w-3.5 h-3.5" />
                        )}
                        {moonagyBusyAction === 'upgrade'
                          ? 'Đang pull & build...'
                          : moonagyStatus.hasUpdate && moonagyStatus.latestVersion
                          ? `Cập nhật v${moonagyStatus.latestVersion}`
                          : 'Update từ GitHub'}
                      </button>
                    </div>
                  </div>
                </div>

                {/* ChatGPT Subscription Pool (Free / Plus / Pro via MoonAGY Codex) */}
                <div className="rounded-lg bg-white border border-[#e5e7eb] p-3 space-y-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <span className="text-[12px] font-semibold text-[#111827] block">
                        ChatGPT Subscription Pool (Free / Plus / Pro)
                      </span>
                      <span className="text-[10px] text-[#6b7280]">
                        Dùng luồng Codex của MoonAGY — hỗ trợ cả tài khoản ChatGPT Free & xoay vòng nhiều acc.
                      </span>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={moonagyBusyAction !== null}
                        onClick={() =>
                          handleMoonagyChatGpt('pool-strategy', {
                            strategy:
                              moonagyStatus.chatgptPool?.strategy === 'round-robin' ? 'fill-first' : 'round-robin',
                          })
                        }
                        className="px-2 py-1 rounded-md bg-[#f3f4f6] hover:bg-[#e5e7eb] border border-[#e5e7eb] text-[10px] font-mono text-[#374151] cursor-pointer"
                        title="Đổi chiến lược xoay vòng acc (fill-first / round-robin)"
                      >
                        {moonagyStatus.chatgptPool?.strategy || 'fill-first'}
                      </button>
                      <button
                        type="button"
                        disabled={moonagyBusyAction !== null}
                        onClick={() => handleMoonagyChatGpt('login')}
                        className="studio-btn-primary px-2 py-1 text-[11px] flex items-center gap-1 cursor-pointer"
                        title="Đăng nhập thêm tài khoản ChatGPT (Free / Plus / Pro)"
                      >
                        {moonagyBusyAction === 'chatgpt:login' ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Plus className="w-3 h-3" />
                        )}
                        Thêm acc
                      </button>
                    </div>
                  </div>

                  {moonagyStatus.chatgptPool && moonagyStatus.chatgptPool.accounts.length > 0 ? (
                    <div className="space-y-1.5">
                      {moonagyStatus.chatgptPool.accounts.map((acc) => (
                        <div
                          key={acc.id}
                          className={`rounded-lg border px-2.5 py-2 flex items-center justify-between gap-2 ${
                            acc.active
                              ? 'bg-[#eff6ff] border-[#93c5fd]'
                              : acc.disabled
                              ? 'bg-[#f8f9fb] border-[#e5e7eb] opacity-60'
                              : 'bg-[#f8f9fb] border-[#e5e7eb]'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-semibold text-[11px] text-[#111827] truncate">{acc.email}</div>
                            <div className="text-[10px] text-[#4b5563] flex items-center gap-1.5 mt-0.5">
                              <span className="uppercase font-mono">{acc.planType || 'free'}</span>
                              <span>·</span>
                              <span>{acc.active ? 'Active' : acc.disabled ? 'Đã tắt' : `Ưu tiên #${acc.priority || '-'}`}</span>
                              {acc.authMode ? (
                                <>
                                  <span>·</span>
                                  <span className="font-mono">{acc.authMode}</span>
                                </>
                              ) : null}
                            </div>
                          </div>
                          <div className="flex items-center gap-1 shrink-0">
                            <button
                              type="button"
                              disabled={moonagyBusyAction !== null}
                              onClick={() =>
                                handleMoonagyChatGpt(acc.disabled ? 'enable' : 'disable', { accountId: acc.id })
                              }
                              className={`px-2 py-0.5 rounded-full text-[10px] font-medium border cursor-pointer ${
                                acc.disabled
                                  ? 'bg-white border-[#d1d5db] text-[#6b7280]'
                                  : 'bg-[#16a34a] border-[#16a34a] text-white'
                              }`}
                              title={acc.disabled ? 'Bật tài khoản này' : 'Tạm tắt tài khoản này'}
                            >
                              {acc.disabled ? 'OFF' : 'ON'}
                            </button>
                            <button
                              type="button"
                              disabled={moonagyBusyAction !== null || acc.active}
                              onClick={() => handleMoonagyChatGpt('use', { accountId: acc.id })}
                              className={`p-1 rounded hover:bg-white cursor-pointer ${
                                acc.active ? 'text-[#f59e0b]' : 'text-[#9ca3af] hover:text-[#111827]'
                              }`}
                              title="Đặt làm tài khoản Active"
                            >
                              <Star className={`w-3.5 h-3.5 ${acc.active ? 'fill-current' : ''}`} />
                            </button>
                            <button
                              type="button"
                              disabled={moonagyBusyAction !== null}
                              onClick={() => handleMoonagyChatGpt('logout', { accountId: acc.id })}
                              className="p-1 rounded text-[#9ca3af] hover:text-[#e11d48] hover:bg-white cursor-pointer"
                              title="Gỡ tài khoản khỏi MoonAGY"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      ))}
                    </div>
                  ) : (
                    <p className="text-[11px] text-[#6b7280]">
                      Chưa có tài khoản ChatGPT nào trong MoonAGY — bấm <b>+ Thêm acc</b> để đăng nhập (hỗ trợ cả tài khoản Free!).
                    </p>
                  )}

                  <div className="flex items-center justify-end pt-0.5">
                    <button
                      type="button"
                      disabled={moonagyBusyAction !== null}
                      onClick={() => handleMoonagyChatGpt('sync-models')}
                      className="studio-btn-secondary px-2.5 py-1 text-[11px] flex items-center gap-1 cursor-pointer"
                    >
                      <RefreshCw
                        className={`w-3 h-3 ${moonagyBusyAction === 'chatgpt:sync-models' ? 'animate-spin' : ''}`}
                      />
                      Đồng bộ model ChatGPT
                    </button>
                  </div>
                </div>

                {/* Gateway Connection Port / URL + Key */}
                <div className="rounded-lg bg-white border border-[#e5e7eb] p-3 space-y-2 text-xs">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-semibold text-[#111827]">
                      Cổng kết nối & Key Gateway
                    </span>
                    <span className="text-[10px] text-[#6b7280] font-mono">Mặc định :24180</span>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div
                      className="studio-input px-2 py-1.5 text-xs bg-[#f3f4f6] text-[#374151] font-medium flex items-center justify-center"
                      title="MoonAGY Gateway sử dụng giao thức Gemini wire (/v1beta/models)"
                    >
                      Gemini wire
                    </div>
                    <input
                      value={providerConfig.baseUrl}
                      onChange={(e) =>
                        onChangeProvider({
                          ...providerConfig,
                          presetId: 'moonagy',
                          authMode: 'api-key',
                          protocol: 'gemini',
                          baseUrl: e.target.value,
                        })
                      }
                      placeholder="http://127.0.0.1:24180"
                      className="studio-input col-span-2 px-2.5 py-1.5 font-mono text-xs"
                    />
                  </div>
                  <input
                    type="password"
                    value={providerConfig.apiKey}
                    onChange={(e) =>
                      onChangeProvider({
                        ...providerConfig,
                        presetId: 'moonagy',
                        authMode: 'api-key',
                        apiKey: e.target.value,
                      })
                    }
                    placeholder="Gateway API Key (để trống hoặc moonagy-local nếu không khóa key)"
                    className="studio-input w-full px-2.5 py-1.5 text-xs"
                  />
                </div>

                {/* Add Provider / Key directly into MoonAGY Vault */}
                <div className="rounded-lg border border-[#e5e7eb] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowMoonagyAddProvider((v) => !v)}
                    className="w-full px-3 py-2 bg-[#fafbfc] hover:bg-[#f3f4f6] text-[11px] font-semibold text-[#111827] flex items-center justify-between cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5">
                      <KeyRound className="w-3.5 h-3.5 text-[#2563eb]" />
                      Add Key / Provider vào MoonAGY (lưu vault & sync)
                    </span>
                    {showMoonagyAddProvider ? (
                      <ChevronUp className="w-3.5 h-3.5 text-[#6b7280]" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-[#6b7280]" />
                    )}
                  </button>

                  {showMoonagyAddProvider && (
                    <div className="p-3 space-y-2.5 bg-white border-t border-[#e5e7eb] text-xs">
                      <div className="grid grid-cols-2 gap-2">
                        <div className="space-y-1">
                          <label className="text-[10px] font-medium text-[#4b5563]">Hãng / Preset</label>
                          <select
                            value={moonagyAddPreset}
                            onChange={(e) => setMoonagyAddPreset(e.target.value)}
                            className="studio-input w-full px-2 py-1.5 text-xs"
                          >
                            <option value="deepseek">DeepSeek</option>
                            <option value="deepseek-v4">DeepSeek V4 Pro</option>
                            <option value="flyrouter">FlyRouter (DeepSeek Free)</option>
                            <option value="openrouter">OpenRouter</option>
                            <option value="gemini">Google Gemini</option>
                            <option value="openai">OpenAI</option>
                            <option value="anthropic">Anthropic (Claude)</option>
                            <option value="groq">Groq</option>
                            <option value="together">Together</option>
                            <option value="fireworks">Fireworks</option>
                            <option value="qwen">Qwen</option>
                            <option value="zai">Z.AI (GLM)</option>
                            <option value="kimi">Kimi</option>
                            <option value="ollama">Ollama (Local)</option>
                            <option value="lmstudio">LM Studio (Local)</option>
                            <option value="custom">Custom OpenAI URL</option>
                          </select>
                        </div>
                        <div className="space-y-1">
                          <label className="text-[10px] font-medium text-[#4b5563]">Model ID (tùy chọn)</label>
                          <input
                            value={moonagyAddModel}
                            onChange={(e) => setMoonagyAddModel(e.target.value)}
                            placeholder="Để trống dùng mặc định"
                            className="studio-input w-full px-2.5 py-1.5 font-mono text-xs"
                          />
                        </div>
                      </div>

                      <input
                        type="password"
                        value={moonagyAddKey}
                        onChange={(e) => setMoonagyAddKey(e.target.value)}
                        placeholder={
                          moonagyAddPreset === 'ollama' || moonagyAddPreset === 'lmstudio'
                            ? 'Local runtime không cần API key'
                            : `Dán API Key của ${moonagyAddPreset}...`
                        }
                        className="studio-input w-full px-2.5 py-1.5 text-xs"
                      />

                      {(moonagyAddPreset === 'custom' || moonagyAddPreset === 'ollama' || moonagyAddPreset === 'lmstudio') && (
                        <input
                          value={moonagyAddBaseUrl}
                          onChange={(e) => setMoonagyAddBaseUrl(e.target.value)}
                          placeholder="Base URL tùy chỉnh (ví dụ https://.../v1)"
                          className="studio-input w-full px-2.5 py-1.5 font-mono text-xs"
                        />
                      )}

                      <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
                        <button
                          type="button"
                          disabled={moonagyBusyAction !== null}
                          onClick={() => handleMoonagyAction('detect-local')}
                          className="studio-btn-secondary px-2.5 py-1.5 text-[11px] cursor-pointer"
                        >
                          {moonagyBusyAction === 'detect-local' ? 'Đang quét...' : 'Quét Ollama / LM Studio'}
                        </button>
                        <button
                          type="button"
                          disabled={moonagyBusyAction !== null}
                          onClick={() => handleMoonagyAction('add-provider')}
                          className="studio-btn-primary px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer"
                        >
                          {moonagyBusyAction === 'add-provider' ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <KeyRound className="w-3.5 h-3.5" />
                          )}
                          Add Key & Sync
                        </button>
                      </div>
                    </div>
                  )}
                </div>

                {/* Copyable MoonAGY CLI Commands */}
                <div className="rounded-lg border border-[#e5e7eb] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowMoonagyCommands((v) => !v)}
                    className="w-full px-3 py-2 bg-[#fafbfc] hover:bg-[#f3f4f6] text-[11px] font-medium text-[#374151] flex items-center justify-between cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5 text-[#2563eb]" />
                      Lệnh cài đặt / cập nhật / chạy MoonAGY (Terminal)
                    </span>
                    {showMoonagyCommands ? (
                      <ChevronUp className="w-3.5 h-3.5 text-[#6b7280]" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-[#6b7280]" />
                    )}
                  </button>

                  {showMoonagyCommands && (
                    <div className="p-2.5 space-y-1.5 bg-white border-t border-[#e5e7eb]">
                      {[
                        { key: 'm-upgrade', label: 'Cập nhật & build lại từ GitHub', cmd: moonagyStatus.commands.upgrade },
                        { key: 'm-install', label: 'Cài mới trên máy chưa có', cmd: moonagyStatus.commands.install },
                        { key: 'm-serve', label: 'Khởi động Gateway (:24180)', cmd: moonagyStatus.commands.serve },
                        { key: 'm-chatgpt', label: 'Đăng nhập ChatGPT vào MoonAGY', cmd: moonagyStatus.commands.chatgptLogin },
                      ].map((item) => (
                        <div
                          key={item.key}
                          className="flex items-center justify-between gap-2 bg-[#f8f9fb] border border-[#e5e7eb] rounded-md px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <span className="text-[10px] text-[#6b7280] block">{item.label}</span>
                            <code className="font-mono text-[11px] text-[#111827] break-all">{item.cmd}</code>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopyCommand(item.key, item.cmd)}
                            className="p-1.5 rounded hover:bg-[#e5e7eb] text-[#4b5563] cursor-pointer shrink-0"
                            title="Copy lệnh"
                          >
                            {copiedCmdKey === item.key ? (
                              <Check className="w-3.5 h-3.5 text-[#16a34a]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {moonagyLog && (
              <div
                className={`rounded-lg border p-2.5 text-[11px] space-y-1 ${
                  moonagyLog.ok
                    ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                    : 'bg-[#fff1f2] border-[#fecdd3] text-[#be123c]'
                }`}
              >
                <div className="font-mono font-semibold">$ {moonagyLog.cmd}</div>
                {moonagyLog.output && (
                  <pre className="whitespace-pre-wrap break-words font-mono text-[10px] max-h-28 overflow-y-auto opacity-90">
                    {moonagyLog.output}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}

        {vendorTab === 'chatgpt' && (
          <>
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[13px] font-semibold text-[#111827]">ChatGPT Web (Sign in with ChatGPT)</h3>
                <p className="text-xs text-[#6b7280] mt-1 leading-relaxed">
                  Đăng nhập tài khoản ChatGPT (Go / Plus / Pro) qua OAuth chính thức. App tự lấy đúng các model gói web của bạn và gọi Responses API dạng stream.
                </p>
              </div>
              {chatGptStatus?.connected ? (
                <button
                  disabled={chatGptLoading}
                  onClick={() => handleChatGptLogout(false)}
                  className="px-2.5 py-1.5 rounded-lg bg-[#fff1f2] border border-[#fecdd3] text-[#e11d48] text-xs font-medium flex items-center gap-1 cursor-pointer shrink-0 hover:bg-[#ffe4e6]"
                >
                  <LogOut className="w-3.5 h-3.5" /> Đăng xuất
                </button>
              ) : (
                <button
                  disabled={chatGptLoading}
                  onClick={handleChatGptLogin}
                  className="studio-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                >
                  {chatGptLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogIn className="w-3.5 h-3.5" />}
                  Đăng nhập
                </button>
              )}
            </div>

            {chatGptStatus?.connected && (
              <div className="rounded-lg bg-[#f8f9fb] border border-[#e5e7eb] p-3 text-xs space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    {chatGptStatus.hasPlanScope ? (
                      <CheckCircle2 className="w-4 h-4 text-[#16a34a] shrink-0" />
                    ) : (
                      <AlertCircle className="w-4 h-4 text-[#d97706] shrink-0" />
                    )}
                    <span className="font-semibold text-[#111827] truncate">
                      {chatGptStatus.email || chatGptStatus.name || 'Đã đăng nhập ChatGPT'}
                    </span>
                  </div>
                  <div className="flex items-center gap-2.5 shrink-0">
                    <button
                      onClick={handleChatGptLogin}
                      className="text-[11px] font-medium text-[#2563eb] hover:underline cursor-pointer"
                    >
                      Đổi acc
                    </button>
                    <button
                      onClick={() => handleChatGptLogout(true)}
                      className="text-[11px] text-[#6b7280] hover:text-[#e11d48] flex items-center gap-0.5 cursor-pointer"
                    >
                      <RotateCcw className="w-3 h-3" /> Reset
                    </button>
                  </div>
                </div>
                <p className="text-[11px] text-[#4b5563]">
                  {chatGptStatus.hasPlanScope
                    ? 'Đã cấp quyền gói web (chatgpt.tokens.use.direct) · Tự động gia hạn token.'
                    : 'Chưa bật quyền dùng gói web — bấm "Đổi acc" để cấp lại quyền.'}
                </p>
              </div>
            )}

            {chatGptFallbackUrl && (
              <a
                href={chatGptFallbackUrl}
                target="_blank"
                rel="noreferrer"
                className="studio-btn-secondary w-full py-2 text-xs flex items-center justify-center gap-1.5"
              >
                Mở trang đăng nhập OpenAI <ExternalLink className="w-3.5 h-3.5" />
              </a>
            )}
          </>
        )}

        {vendorTab === 'gemini' && (
          <>
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[13px] font-semibold text-[#111827]">Google Gemini</h3>
              <div className="flex items-center bg-[#f3f4f6] p-0.5 rounded-lg border border-[#e5e7eb] text-[11px]">
                <button
                  onClick={() => applyPreset('gemini', true)}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    !isGoogleOAuth ? 'bg-white text-[#111827] shadow-2xs' : 'text-[#6b7280]'
                  }`}
                >
                  AI Studio Key
                </button>
                <button
                  onClick={() => applyPreset('gemini-oauth', true)}
                  className={`px-2.5 py-1 rounded-md font-medium cursor-pointer ${
                    isGoogleOAuth ? 'bg-white text-[#111827] shadow-2xs' : 'text-[#6b7280]'
                  }`}
                >
                  Google OAuth 2.0
                </button>
              </div>
            </div>

            {isGoogleOAuth ? (
              <div className="space-y-3">
                <input
                  ref={googleFileRef}
                  type="file"
                  accept=".json"
                  className="hidden"
                  onChange={(e) => {
                    handleUploadGoogleJson(e.target.files?.[0]);
                    e.target.value = '';
                  }}
                />
                {googleStatus?.connected ? (
                  <div className="rounded-lg bg-[#f8f9fb] border border-[#e5e7eb] p-3 flex items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 className="w-4 h-4 text-[#16a34a] shrink-0" />
                      <span className="truncate font-semibold text-[#111827]">
                        {googleStatus.email || googleStatus.name || 'Google OAuth'}
                      </span>
                    </div>
                    <div className="flex items-center gap-2.5 shrink-0">
                      <button
                        onClick={() => handleGoogleLogout(false)}
                        className="text-[#e11d48] font-medium hover:underline cursor-pointer"
                      >
                        Đăng xuất
                      </button>
                      <button
                        onClick={() => handleGoogleLogout(true)}
                        className="text-[#6b7280] hover:text-[#111827] cursor-pointer"
                      >
                        Xóa Client
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-2.5">
                    <p className="text-xs text-[#6b7280]">
                      Nạp file <code className="font-mono text-[#111827]">client_secret.json</code> (Desktop app từ Google Cloud Console) 1 lần để đăng nhập Google không cần dán API key.
                    </p>
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        disabled={googleLoading}
                        onClick={() => googleFileRef.current?.click()}
                        className="studio-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer"
                      >
                        <Upload className="w-3.5 h-3.5" /> Nạp client_secret.json
                      </button>
                      <button
                        disabled={googleLoading || !googleStatus?.configured}
                        onClick={handleGoogleLogin}
                        className="studio-btn-primary px-3.5 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer"
                      >
                        {googleLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <LogIn className="w-3.5 h-3.5" />}
                        Đăng nhập Google
                      </button>
                      <button
                        onClick={() => setShowGoogleManual((v) => !v)}
                        className="text-xs font-medium text-[#2563eb] hover:underline ml-auto cursor-pointer"
                      >
                        {showGoogleManual ? 'Ẩn' : 'Nhập tay ID'}
                      </button>
                    </div>
                    {showGoogleManual && (
                      <div className="space-y-2 pt-2 border-t border-[#e5e7eb]">
                        <input
                          value={googleClientId}
                          onChange={(e) => setGoogleClientId(e.target.value)}
                          placeholder="Client ID (...apps.googleusercontent.com)"
                          className="studio-input w-full px-3 py-1.5 text-xs"
                        />
                        <div className="grid grid-cols-2 gap-2">
                          <input
                            type="password"
                            value={googleClientSecret}
                            onChange={(e) => setGoogleClientSecret(e.target.value)}
                            placeholder="Client Secret"
                            className="studio-input px-3 py-1.5 text-xs"
                          />
                          <input
                            value={googleProjectId}
                            onChange={(e) => setGoogleProjectId(e.target.value)}
                            placeholder="Project ID (tùy chọn)"
                            className="studio-input px-3 py-1.5 text-xs"
                          />
                        </div>
                        <button
                          onClick={handleSaveGoogleManual}
                          className="studio-btn-secondary px-3 py-1.5 text-xs cursor-pointer"
                        >
                          Lưu Client
                        </button>
                      </div>
                    )}
                    {googleFallbackUrl && (
                      <a
                        href={googleFallbackUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="studio-btn-secondary w-full py-2 text-xs flex items-center justify-center gap-1.5"
                      >
                        Mở trang đăng nhập Google <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    )}
                  </div>
                )}
              </div>
            ) : (
              <div className="space-y-2">
                {serverKeys.gemini ? (
                  <div className="rounded-lg bg-[#f0fdf4] border border-[#bbf7d0] px-3 py-2 text-xs text-[#15803d] flex items-center gap-2">
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>Đã nạp sẵn GEMINI_API_KEY từ .env.local (không cần dán key).</span>
                  </div>
                ) : null}
                <input
                  type="password"
                  value={providerConfig.apiKey}
                  onChange={(e) => onChangeProvider({ ...providerConfig, apiKey: e.target.value })}
                  placeholder={serverKeys.gemini ? 'Để trống dùng .env.local hoặc dán key khác...' : 'Dán Gemini API Key (AIzaSy...)'}
                  className="studio-input w-full px-3 py-2 text-xs"
                />
                <GeminiKeyPoolPanel
                  onNotify={onNotify}
                  onCountChange={(count) =>
                    setServerKeys((prev) => ({ ...prev, gemini: count > 0 }))
                  }
                />
              </div>
            )}
          </>
        )}

        {vendorTab === 'opencode' && (
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h3 className="text-[13px] font-semibold text-[#111827]">
                  OpenCode CLI (Model miễn phí tự đồng bộ)
                </h3>
                <p className="text-xs text-[#6b7280] mt-0.5 leading-relaxed">
                  Gọi trực tiếp các model free trên OpenCode (DeepSeek V4.1 Flash Free, Big Pickle, MiMo, Nemotron...) mà không cần API key. Tự kiểm tra phiên bản & đồng bộ danh sách model mới nhất.
                </p>
              </div>
              <button
                disabled={opencodeChecking || opencodeBusyAction !== null}
                onClick={() => loadOpencodeStatus(true)}
                className="studio-btn-secondary px-2.5 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                title="Kiểm tra phiên bản mới nhất trên npm"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${opencodeChecking ? 'animate-spin' : ''}`} />
                Kiểm tra
              </button>
            </div>

            {!opencodeStatus ? (
              <div className="rounded-lg bg-[#f8f9fb] border border-[#e5e7eb] px-3 py-2.5 text-xs text-[#6b7280] flex items-center gap-2">
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
                <span>Đang kiểm tra OpenCode CLI trên máy...</span>
              </div>
            ) : !opencodeStatus.installed ? (
              <div className="rounded-lg bg-[#fffbeb] border border-[#fde68a] p-3 space-y-2.5 text-xs">
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-start gap-2">
                    <AlertCircle className="w-4 h-4 text-[#d97706] shrink-0 mt-0.5" />
                    <div>
                      <p className="font-semibold text-[#92400e]">Chưa cài đặt OpenCode CLI trên máy</p>
                      <p className="text-[11px] text-[#92400e]/90 mt-0.5">
                        Bấm cài tự động bên dưới hoặc chạy lệnh cài trong terminal
                        {opencodeStatus.latestVersion ? ` (bản mới nhất v${opencodeStatus.latestVersion})` : ''}.
                      </p>
                    </div>
                  </div>
                  <button
                    disabled={opencodeBusyAction !== null}
                    onClick={() => handleOpencodeAction('install')}
                    className="studio-btn-primary px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                  >
                    {opencodeBusyAction === 'install' ? (
                      <Loader2 className="w-3.5 h-3.5 animate-spin" />
                    ) : (
                      <Download className="w-3.5 h-3.5" />
                    )}
                    {opencodeBusyAction === 'install' ? 'Đang cài...' : 'Cài ngay'}
                  </button>
                </div>

                <div className="space-y-1.5 pt-1">
                  {[
                    { key: 'install', label: 'Lệnh cài đặt', cmd: opencodeStatus.commands.install },
                    { key: 'login', label: 'Đăng nhập (nếu cần)', cmd: opencodeStatus.commands.login },
                  ].map((item) => (
                    <div
                      key={item.key}
                      className="flex items-center justify-between gap-2 bg-white/90 border border-[#fde68a] rounded-md px-2.5 py-1.5"
                    >
                      <div className="min-w-0">
                        <span className="text-[10px] uppercase tracking-wide text-[#92400e] block">{item.label}</span>
                        <code className="font-mono text-[11px] text-[#111827] break-all">{item.cmd}</code>
                      </div>
                      <button
                        type="button"
                        onClick={() => handleCopyCommand(item.key, item.cmd)}
                        className="p-1.5 rounded hover:bg-[#fef3c7] text-[#92400e] cursor-pointer shrink-0"
                        title="Copy lệnh"
                      >
                        {copiedCmdKey === item.key ? <Check className="w-3.5 h-3.5 text-[#16a34a]" /> : <Copy className="w-3.5 h-3.5" />}
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="rounded-lg bg-[#f8f9fb] border border-[#e5e7eb] p-3 text-xs space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 className="w-4 h-4 text-[#16a34a] shrink-0" />
                      <div className="min-w-0">
                        <span className="font-semibold text-[#111827]">
                          OpenCode {opencodeStatus.installedVersion ? `v${opencodeStatus.installedVersion}` : 'đã cài'}
                        </span>
                        {opencodeStatus.accountLabel ? (
                          <span className="text-[#4b5563]"> · {opencodeStatus.accountLabel}</span>
                        ) : null}
                      </div>
                    </div>
                    <span
                      className={`px-2 py-0.5 rounded-full text-[10px] font-medium border shrink-0 ${
                        opencodeStatus.hasUpdate
                          ? 'bg-[#fffbeb] border-[#fde68a] text-[#b45309]'
                          : 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                      }`}
                    >
                      {opencodeStatus.hasUpdate && opencodeStatus.latestVersion
                        ? `Có bản mới v${opencodeStatus.latestVersion}`
                        : 'Bản mới nhất'}
                    </span>
                  </div>

                  {!opencodeStatus.authenticated && (
                    <div className="rounded-md bg-[#fffbeb] border border-[#fde68a] px-2.5 py-1.5 text-[11px] text-[#92400e] flex items-center justify-between gap-2">
                      <span>Chưa thấy phiên đăng nhập OpenCode — hãy chạy lệnh đăng nhập 1 lần:</span>
                      <button
                        type="button"
                        onClick={() => handleCopyCommand('login-warn', opencodeStatus.commands.login)}
                        className="font-mono font-semibold underline cursor-pointer shrink-0"
                      >
                        {opencodeStatus.commands.login}
                      </button>
                    </div>
                  )}

                  {opencodeStatus.hasUpdate && opencodeStatus.latestVersion && (
                    <div className="rounded-md bg-[#fffbeb] border border-[#fde68a] p-2.5 flex flex-wrap items-center justify-between gap-2">
                      <div className="text-[11px] text-[#92400e]">
                        <span className="font-semibold">
                          Có bản cập nhật: v{opencodeStatus.installedVersion} → v{opencodeStatus.latestVersion}
                        </span>
                        <span className="block text-[#92400e]/85 mt-0.5">
                          Cập nhật để nhận các model free & bản vá mới nhất từ OpenCode.
                        </span>
                      </div>
                      <button
                        disabled={opencodeBusyAction !== null}
                        onClick={() => handleOpencodeAction('upgrade')}
                        className="studio-btn-primary px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
                      >
                        {opencodeBusyAction === 'upgrade' ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <ArrowUpCircle className="w-3.5 h-3.5" />
                        )}
                        {opencodeBusyAction === 'upgrade'
                          ? 'Đang cập nhật...'
                          : `Cập nhật v${opencodeStatus.latestVersion}`}
                      </button>
                    </div>
                  )}
                </div>

                {/* Copyable Install / Update / Login CLI Commands */}
                <div className="rounded-lg border border-[#e5e7eb] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setShowOpencodeCommands((v) => !v)}
                    className="w-full px-3 py-2 bg-[#fafbfc] hover:bg-[#f3f4f6] text-[11px] font-medium text-[#374151] flex items-center justify-between cursor-pointer"
                  >
                    <span className="flex items-center gap-1.5">
                      <Terminal className="w-3.5 h-3.5 text-[#2563eb]" />
                      Lệnh cài đặt / cập nhật / đăng nhập OpenCode (Terminal)
                    </span>
                    {showOpencodeCommands ? (
                      <ChevronUp className="w-3.5 h-3.5 text-[#6b7280]" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-[#6b7280]" />
                    )}
                  </button>

                  {showOpencodeCommands && (
                    <div className="p-2.5 space-y-1.5 bg-white border-t border-[#e5e7eb]">
                      {[
                        { key: 'upgrade', label: 'Cập nhật nhanh (khuyên dùng)', cmd: opencodeStatus.commands.upgrade },
                        { key: 'upgradeNpm', label: 'Cập nhật qua npm', cmd: opencodeStatus.commands.upgradeNpm },
                        { key: 'install', label: 'Cài mới trên máy chưa có', cmd: opencodeStatus.commands.install },
                        { key: 'login', label: 'Đăng nhập tài khoản OpenCode', cmd: opencodeStatus.commands.login },
                      ].map((item) => (
                        <div
                          key={item.key}
                          className="flex items-center justify-between gap-2 bg-[#f8f9fb] border border-[#e5e7eb] rounded-md px-2.5 py-1.5"
                        >
                          <div className="min-w-0">
                            <span className="text-[10px] text-[#6b7280] block">{item.label}</span>
                            <code className="font-mono text-[11px] text-[#111827] break-all">{item.cmd}</code>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleCopyCommand(item.key, item.cmd)}
                            className="p-1.5 rounded hover:bg-[#e5e7eb] text-[#4b5563] cursor-pointer shrink-0"
                            title="Copy lệnh"
                          >
                            {copiedCmdKey === item.key ? (
                              <Check className="w-3.5 h-3.5 text-[#16a34a]" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            {opencodeLog && (
              <div
                className={`rounded-lg border p-2.5 text-[11px] space-y-1 ${
                  opencodeLog.ok
                    ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                    : 'bg-[#fff1f2] border-[#fecdd3] text-[#be123c]'
                }`}
              >
                <div className="font-mono font-semibold">$ {opencodeLog.cmd}</div>
                {opencodeLog.output && (
                  <pre className="whitespace-pre-wrap break-words font-mono text-[10px] max-h-28 overflow-y-auto opacity-90">
                    {opencodeLog.output}
                  </pre>
                )}
              </div>
            )}
          </div>
        )}

        {vendorTab === 'deepseek' && (
          <div className="space-y-2.5">
            <div>
              <h3 className="text-[13px] font-semibold text-[#111827]">DeepSeek API (V4.1 Flash / V4 Pro)</h3>
              <p className="text-xs text-[#6b7280] mt-0.5">
                Đặt <code className="font-mono text-[#111827]">DEEPSEEK_API_KEY</code> vào <code className="font-mono text-[#111827]">.env.local</code> 1 lần để không cần dán lại.
              </p>
            </div>
            {serverKeys.deepseek && (
              <div className="rounded-lg bg-[#f0fdf4] border border-[#bbf7d0] px-3 py-2 text-xs text-[#15803d] flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                <span>Server đã tự nạp DEEPSEEK_API_KEY từ .env.local.</span>
              </div>
            )}
            <input
              type="password"
              value={providerConfig.apiKey}
              onChange={(e) => onChangeProvider({ ...providerConfig, apiKey: e.target.value })}
              placeholder={serverKeys.deepseek ? 'Để trống dùng .env.local...' : 'Dán DeepSeek API Key (sk-...)'}
              className="studio-input w-full px-3 py-2 text-xs"
            />
          </div>
        )}

        {vendorTab === 'other' && (
          <div className="space-y-3">
            <div className="flex flex-wrap gap-1.5">
              {otherPresets.map((p) => (
                <button
                  key={p.id}
                  onClick={() => applyPreset(p.id)}
                  className={`px-2.5 py-1 rounded-md text-xs border transition cursor-pointer ${
                    providerConfig.presetId === p.id
                      ? 'bg-[#eff6ff] text-[#2563eb] border-[#93c5fd] font-semibold'
                      : 'bg-[#f8f9fb] text-[#4b5563] border-[#e5e7eb] hover:text-[#111827]'
                  }`}
                >
                  {p.name}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-3 gap-2 text-xs">
              <select
                value={providerConfig.protocol}
                onChange={(e) =>
                  onChangeProvider({
                    ...providerConfig,
                    presetId: 'custom',
                    authMode: 'api-key',
                    protocol: e.target.value as LlmProtocol,
                  })
                }
                className="studio-input px-2.5 py-2 text-xs"
              >
                <option value="openai-chat">OpenAI Chat</option>
                <option value="openai-responses">OpenAI Responses</option>
                <option value="gemini">Gemini</option>
                <option value="anthropic">Anthropic</option>
              </select>
              <input
                value={providerConfig.baseUrl}
                onChange={(e) =>
                  onChangeProvider({
                    ...providerConfig,
                    presetId: 'custom',
                    authMode: 'api-key',
                    baseUrl: e.target.value,
                  })
                }
                placeholder="Base URL (http://127.0.0.1:24180...)"
                className="studio-input col-span-2 px-3 py-2 font-mono text-xs"
              />
            </div>
            <input
              type="password"
              value={providerConfig.apiKey}
              onChange={(e) => onChangeProvider({ ...providerConfig, apiKey: e.target.value })}
              placeholder="API Key (để trống nếu dùng local gateway / Ollama)"
              className="studio-input w-full px-3 py-2 text-xs"
            />
            <div className="space-y-2 pt-1">
              <label className="text-[11px] font-medium text-[#4b5563] block">
                Danh sách model có thể dùng (tự nhập)
              </label>
              <div className="flex gap-1.5">
                <input
                  value={customModelDraft}
                  onChange={(e) => setCustomModelDraft(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      const incoming = customModelDraft
                        .split(/[\s,;]+/)
                        .map((s) => s.trim())
                        .filter(Boolean);
                      if (incoming.length === 0) return;
                      const merged = Array.from(new Set([...(providerConfig.customModels || []), ...incoming]));
                      onChangeProvider({ ...providerConfig, customModels: merged });
                      setCustomModelDraft('');
                      onNotify(`Đã thêm ${incoming.length} model vào danh sách.`);
                    }
                  }}
                  placeholder="vd: gpt-6-luna, claude-sonnet-4, deepseek-chat (Enter để thêm)"
                  className="studio-input flex-1 px-3 py-1.5 font-mono text-xs"
                />
                <button
                  type="button"
                  onClick={() => {
                    const incoming = customModelDraft
                      .split(/[\s,;]+/)
                      .map((s) => s.trim())
                      .filter(Boolean);
                    if (incoming.length === 0) return;
                    const merged = Array.from(new Set([...(providerConfig.customModels || []), ...incoming]));
                    onChangeProvider({ ...providerConfig, customModels: merged });
                    setCustomModelDraft('');
                    onNotify(`Đã thêm ${incoming.length} model vào danh sách.`);
                  }}
                  className="studio-btn-secondary px-3 py-1.5 text-xs font-medium cursor-pointer shrink-0"
                >
                  Thêm
                </button>
              </div>
              {Array.isArray(providerConfig.customModels) && providerConfig.customModels.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {providerConfig.customModels.map((mid) => (
                    <span
                      key={mid}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-[#eff6ff] border border-[#bfdbfe] text-[#1d4ed8] font-mono text-[11px]"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          onUpdateProject((p) => ({ ...p, storyModel: mid, canvasModel: mid }));
                          onNotify(`Đã chọn model "${mid}" cho cả kịch bản & SVG.`);
                        }}
                        className="hover:underline cursor-pointer"
                        title="Bấm để dùng model này ngay"
                      >
                        {mid}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onChangeProvider({
                            ...providerConfig,
                            customModels: (providerConfig.customModels || []).filter((x) => x !== mid),
                          })
                        }
                        className="text-[#60a5fa] hover:text-[#1e40af] cursor-pointer px-0.5"
                        title="Xóa model khỏi danh sách"
                        aria-label={`Xóa ${mid}`}
                      >
                        ×
                      </button>
                    </span>
                  ))}
                </div>
              )}
              <p className="text-[10px] text-[#6b7280]">
                Nhập nhiều mã cách nhau bằng dấu phẩy hoặc Enter. Các model này sẽ hiện sẵn ở đầu danh sách chọn ở mọi tab (Kịch bản, Hình ảnh, Cài đặt).
              </p>
            </div>
          </div>
        )}
      </div>

      {/* 3. LIVE AUTO-UPDATING MODEL PICKER */}
      <div className="bg-white border border-[#e5e7eb] rounded-xl p-4 space-y-3.5 shadow-2xs">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2">
              <h3 className="text-[13px] font-semibold text-[#111827]">Model đang dùng ({activeProviderLabel})</h3>
              <span
                className={`px-2 py-0.5 rounded-full text-[11px] font-medium flex items-center gap-1 border ${
                  modelSource === 'account'
                    ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                    : 'bg-[#eff6ff] border-[#bfdbfe] text-[#1d4ed8]'
                }`}
              >
                <Globe className="w-3 h-3" />
                {modelSource === 'account'
                  ? `Live từ acc (${modelItems.length})`
                  : modelSource === 'live-catalog'
                  ? `Live Catalog (${modelItems.length})`
                  : 'Mặc định'}
              </span>
            </div>
            <p className="text-[11px] text-[#6b7280] mt-0.5 font-mono tabular-nums">
              {accountLabel ? `${accountLabel} · ` : ''}
              {syncedAt ? `Cập nhật ${new Date(syncedAt).toLocaleTimeString('vi-VN')}` : 'Tự đồng bộ khi đổi hãng'}
            </p>
          </div>
          <button
            disabled={modelsLoading}
            onClick={handleRefreshLiveModels}
            className="studio-btn-secondary px-3 py-1.5 text-xs flex items-center gap-1.5 cursor-pointer shrink-0"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${modelsLoading ? 'animate-spin' : ''}`} />
            Đồng bộ
          </button>
        </div>

        {probeMsg && (
          <div
            className={`rounded-lg px-3 py-2 text-xs flex items-center gap-2 border ${
              probeMsg.ok
                ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                : 'bg-[#fff1f2] border-[#fecdd3] text-[#be123c]'
            }`}
          >
            {probeMsg.ok ? <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> : <AlertCircle className="w-3.5 h-3.5 shrink-0" />}
            <span className="break-words">{probeMsg.text}</span>
          </div>
        )}

        {modelMismatch && modelItems[0] && (
          <div className="rounded-lg bg-[#fffbeb] border border-[#fde68a] px-3 py-2 text-xs text-[#92400e] flex items-center justify-between gap-2">
            <span>Model cũ không có trong acc này.</span>
            <button
              onClick={() =>
                onUpdateProject((p) => ({
                  ...p,
                  storyModel: modelItems[0].id,
                  canvasModel: modelItems[0].id,
                }))
              }
              className="studio-btn-accent px-2.5 py-1 text-[11px] cursor-pointer shrink-0"
            >
              Dùng {formatModelDisplayName(modelItems[0])}
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-[#4b5563]">Model Biên kịch & Chia cảnh</label>
            <select
              value={validIds.has(project.storyModel) ? project.storyModel : '__custom__'}
              onChange={(e) => {
                if (e.target.value !== '__custom__') {
                  onUpdateProject((p) => ({ ...p, storyModel: e.target.value }));
                }
              }}
              className="studio-input w-full px-2.5 py-2 text-xs"
            >
              {!validIds.has(project.storyModel) && (
                <option value="__custom__">{project.storyModel || '(tự nhập)'}</option>
              )}
              {modelItems.map((m) => (
                <option key={m.id} value={m.id}>
                  {formatModelDisplayName(m)}
                  {m.badge ? ` · ${m.badge}` : ''}
                </option>
              ))}
            </select>
            <input
              value={project.storyModel}
              onChange={(e) => onUpdateProject((p) => ({ ...p, storyModel: e.target.value.trim() }))}
              placeholder="Mã slug tùy ý..."
              className="studio-input w-full px-2.5 py-1.5 font-mono text-[11px] text-[#4b5563]"
            />
          </div>

          <div className="space-y-1.5">
            <label className="text-[11px] font-medium text-[#4b5563]">Model Vẽ SVG 4 tầng</label>
            <select
              value={validIds.has(project.canvasModel) ? project.canvasModel : '__custom__'}
              onChange={(e) => {
                if (e.target.value !== '__custom__') {
                  onUpdateProject((p) => ({ ...p, canvasModel: e.target.value }));
                }
              }}
              className="studio-input w-full px-2.5 py-2 text-xs"
            >
              {!validIds.has(project.canvasModel) && (
                <option value="__custom__">{project.canvasModel || '(tự nhập)'}</option>
              )}
              {modelItems.map((m) => (
                <option key={m.id} value={m.id}>
                  {formatModelDisplayName(m)}
                  {m.badge ? ` · ${m.badge}` : ''}
                </option>
              ))}
            </select>
            <input
              value={project.canvasModel}
              onChange={(e) => onUpdateProject((p) => ({ ...p, canvasModel: e.target.value.trim() }))}
              placeholder="Mã slug tùy ý..."
              className="studio-input w-full px-2.5 py-1.5 font-mono text-[11px] text-[#4b5563]"
            />
          </div>
        </div>

        {/* Quick pick chips */}
        <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto pt-1">
          {modelItems.slice(0, 18).map((m) => {
            const active = project.storyModel === m.id && project.canvasModel === m.id;
            return (
              <button
                key={m.id}
                onClick={() => onUpdateProject((p) => ({ ...p, storyModel: m.id, canvasModel: m.id }))}
                title={`${m.id}${m.badge ? ` · ${m.badge}` : ''}`}
                className={`px-2.5 py-1 rounded-md text-[11px] border transition cursor-pointer ${
                  active
                    ? 'bg-[#18181b] text-white border-[#18181b] font-semibold'
                    : 'bg-[#f8f9fb] text-[#4b5563] border-[#e5e7eb] hover:text-[#111827] hover:border-[#cbd5e1]'
                }`}
              >
                {formatModelDisplayName(m)}
              </button>
            );
          })}
        </div>
      </div>

      {/* 4. CHUNK & BATCH SETUP (USER-CONFIGURABLE) */}
      <div className="bg-white border border-[#e5e7eb] rounded-xl p-4 space-y-3.5 shadow-2xs">
        <div className="flex items-start justify-between gap-2">
          <div>
            <h3 className="text-[13px] font-semibold text-[#111827] flex items-center gap-1.5">
              <Layers className="w-3.5 h-3.5 text-[#2563eb]" />
              Cấu hình Chunk & Tiết kiệm Token
            </h3>
            <p className="text-[11px] text-[#6b7280] mt-0.5 leading-relaxed">
              Model mạnh có thể gộp 3–4 cảnh/lần để tiết kiệm input token & request; model yếu nên để 1 cảnh/lần tránh cắt cụt output.
            </p>
          </div>
          <span className="px-2 py-0.5 rounded-full text-[11px] font-mono font-medium bg-[#f3f4f6] border border-[#e5e7eb] text-[#111827] shrink-0">
            {batchCfg.svgScenesPerChunk} SVG/lần
          </span>
        </div>

        {/* Quick Setup Profiles */}
        <div className="grid grid-cols-3 gap-1.5">
          {BATCH_PROFILE_PRESETS.map((profile) => {
            const isMatched =
              batchCfg.svgScenesPerChunk === profile.config.svgScenesPerChunk &&
              batchCfg.storyScenesPerChunk === profile.config.storyScenesPerChunk &&
              batchCfg.delayBetweenChunksSec === profile.config.delayBetweenChunksSec;
            return (
              <button
                key={profile.id}
                type="button"
                onClick={() => {
                  onChangeProvider({
                    ...providerConfig,
                    batchConfig: { ...profile.config },
                  });
                  onNotify(`Đã áp dụng cấu hình "${profile.label}".`);
                }}
                className={`p-2 rounded-lg border text-left transition cursor-pointer ${
                  isMatched
                    ? 'bg-[#eff6ff] border-[#93c5fd] text-[#1d4ed8]'
                    : 'bg-[#f8f9fb] border-[#e5e7eb] text-[#374151] hover:border-[#cbd5e1]'
                }`}
              >
                <div className="text-[11px] font-semibold leading-tight">{profile.label}</div>
                <div className="text-[10px] opacity-80 mt-0.5 leading-snug">{profile.desc}</div>
              </button>
            );
          })}
        </div>

        {/* Manual Fine-Tuning Controls */}
        <div className="space-y-3 pt-1 border-t border-[#f1f3f6] text-xs">
          {/* SVG Scenes per chunk */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <label className="text-[11px] font-medium text-[#374151]">
                Số cảnh SVG mỗi lần gửi (1 – 6)
              </label>
              <span className="text-[11px] text-[#6b7280]">
                {batchCfg.svgScenesPerChunk === 1
                  ? 'An toàn nhất cho model yếu / local'
                  : batchCfg.svgScenesPerChunk === 2
                  ? 'Tiết kiệm ~50% request · hợp model Flash'
                  : batchCfg.svgScenesPerChunk <= 4
                  ? `Tiết kiệm ~${batchCfg.svgScenesPerChunk}× input token · hợp model mạnh`
                  : 'Chunk rất lớn · chỉ dùng cho model output 32K+'}
              </span>
            </div>
            <div className="grid grid-cols-6 gap-1.5">
              {[1, 2, 3, 4, 5, 6].map((n) => (
                <button
                  key={n}
                  type="button"
                  onClick={() => updateBatchConfig({ svgScenesPerChunk: n })}
                  className={`py-1.5 rounded-lg text-xs font-mono font-semibold border transition cursor-pointer ${
                    batchCfg.svgScenesPerChunk === n
                      ? 'bg-[#18181b] text-white border-[#18181b]'
                      : 'bg-[#f8f9fb] text-[#4b5563] border-[#e5e7eb] hover:border-[#cbd5e1] hover:text-[#111827]'
                  }`}
                >
                  {n}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            {/* Story chunking */}
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[#4b5563]">Chunk kịch bản dài</label>
              <select
                value={batchCfg.storyScenesPerChunk}
                onChange={(e) => updateBatchConfig({ storyScenesPerChunk: Number(e.target.value) })}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              >
                <option value={0}>Gửi hết 1 lần</option>
                <option value={3}>3 cảnh / chunk</option>
                <option value={4}>4 cảnh / chunk</option>
                <option value={6}>6 cảnh / chunk</option>
                <option value={8}>8 cảnh / chunk</option>
                <option value={10}>10 cảnh / chunk</option>
              </select>
            </div>

            {/* Delay between chunks */}
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[#4b5563]">
                Nghỉ giữa các chunk ({batchCfg.delayBetweenChunksSec}s)
              </label>
              <input
                type="range"
                min={0}
                max={15}
                step={1}
                value={batchCfg.delayBetweenChunksSec}
                onChange={(e) => updateBatchConfig({ delayBetweenChunksSec: Number(e.target.value) })}
                className="custom-slider w-full mt-2 bg-[#e5e7eb]"
              />
            </div>

            {/* Max output tokens */}
            <div className="space-y-1">
              <label className="block text-[11px] font-medium text-[#4b5563]">Max Output Tokens</label>
              <select
                value={batchCfg.maxOutputTokens}
                onChange={(e) => updateBatchConfig({ maxOutputTokens: Number(e.target.value) })}
                className="studio-input w-full px-2.5 py-1.5 text-xs"
              >
                <option value={0}>Tự động theo chunk</option>
                <option value={8192}>8K (8,192)</option>
                <option value={16384}>16K (16,384)</option>
                <option value={32768}>32K (32,768)</option>
              </select>
            </div>
          </div>

          {/* Fallback toggle */}
          <label className="flex items-center gap-2 pt-0.5 text-xs text-[#374151] cursor-pointer select-none">
            <input
              type="checkbox"
              checked={batchCfg.autoFallbackSingle}
              onChange={(e) => updateBatchConfig({ autoFallbackSingle: e.target.checked })}
              className="rounded border-[#d1d5db] text-[#2563eb] focus:ring-[#2563eb]"
            />
            <span>
              Tự tách lẻ (1 cảnh/lần) để vẽ lại đúng những cảnh bị thiếu/lỗi trong chunk
            </span>
          </label>
        </div>
      </div>

      {/* 5. COLLAPSIBLE GEMINI VOICEOVER SETTINGS */}
      <div className="bg-white border border-[#e5e7eb] rounded-xl overflow-hidden shadow-2xs">
        <button
          type="button"
          onClick={() => setShowVoiceSection((v) => !v)}
          className="w-full px-4 py-3 flex items-center justify-between text-xs font-medium text-[#111827] hover:bg-[#f8f9fb] cursor-pointer"
        >
          <span className="flex items-center gap-2">
            <Mic className="w-3.5 h-3.5 text-[#2563eb]" />
            Giọng đọc riêng (Gemini Live / TTS)
            <span className="font-mono text-[11px] text-[#6b7280]">{project.ttsModel}</span>
          </span>
          {showVoiceSection ? <ChevronUp className="w-4 h-4 text-[#6b7280]" /> : <ChevronDown className="w-4 h-4 text-[#6b7280]" />}
        </button>

        {showVoiceSection && (
          <div className="px-4 pb-4 pt-2 border-t border-[#e5e7eb] space-y-3 text-xs bg-[#fafbfc]">
            <p className="text-xs text-[#6b7280]">
              Chạy độc lập bằng Google TTS kể cả khi Kịch bản & SVG đang dùng ChatGPT Web hoặc DeepSeek.
            </p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-[#4b5563] mb-1">Model TTS</label>
                <input
                  list="tts-model-presets"
                  value={project.ttsModel}
                  onChange={(e) => onUpdateProject((p) => ({ ...p, ttsModel: e.target.value.trim() }))}
                  className="studio-input w-full px-2.5 py-1.5 font-mono text-xs"
                />
                <datalist id="tts-model-presets">
                  <option value="edge-tts" />
                  <option value="gemini-4-live" />
                  <option value="gemini-3.8-flash-tts" />
                  <option value="gemini-2.5-flash-preview-tts" />
                </datalist>
                <div className="flex flex-wrap gap-1 mt-1.5">
                  {(['edge-tts', 'gemini-4-live', 'gemini-2.5-flash-preview-tts'] as const).map((tid) => (
                    <button
                      key={tid}
                      type="button"
                      onClick={() => onUpdateProject((p) => ({ ...p, ttsModel: tid }))}
                      className={`px-1.5 py-0.5 rounded border text-[10px] font-mono cursor-pointer ${
                        project.ttsModel === tid
                          ? 'bg-[#eff6ff] border-[#2563eb] text-[#1d4ed8] font-semibold'
                          : 'bg-[#f8f9fb] border-[#e5e7eb] text-[#6b7280] hover:text-[#111827]'
                      }`}
                    >
                      {tid === 'edge-tts' ? 'edge-tts (free)' : tid}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label className="flex items-center gap-1 text-[11px] font-medium text-[#4b5563] mb-1">
                  <KeyRound className="w-3 h-3" /> Gemini Voice Key
                </label>
                <input
                  type="password"
                  value={customGeminiVoiceKey}
                  onChange={(e) => onChangeVoiceKey(e.target.value)}
                  placeholder={serverKeys.gemini ? 'Đang dùng .env.local' : 'AIzaSy...'}
                  className="studio-input w-full px-2.5 py-1.5 text-xs"
                />
              </div>
            </div>
            <datalist id="tts-model-presets">
              <option value="gemini-4-live" />
              <option value="gemini-3.8-live" />
              <option value="gemini-3.1-flash-live-preview" />
              <option value="gemini-3.8-flash-tts" />
              <option value="gemini-2.5-flash-preview-tts" />
            </datalist>
          </div>
        )}
      </div>
    </div>
  );
}

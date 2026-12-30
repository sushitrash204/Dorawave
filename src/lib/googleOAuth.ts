import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const AUTH_FILE = path.join(process.cwd(), '.dorawave-google-auth.json');

export const GOOGLE_AUTHORIZE_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com';
export const GOOGLE_OAUTH_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/generative-language',
  'https://www.googleapis.com/auth/cloud-platform',
].join(' ');

export interface GoogleAuthUser {
  sub?: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface GooglePendingOAuth {
  state: string;
  codeVerifier: string;
  redirectUri: string;
  createdAt: number;
}

export interface GoogleAuthStore {
  clientId?: string;
  clientSecret?: string;
  projectId?: string;
  accessToken?: string;
  refreshToken?: string;
  idToken?: string;
  expiresAt?: number;
  scope?: string;
  user?: GoogleAuthUser;
  pending?: GooglePendingOAuth;
  updatedAt?: string;
}

export interface GoogleAuthPublicStatus {
  connected: boolean;
  configured: boolean;
  configSource: 'file' | 'env' | 'none';
  clientIdPreview?: string;
  projectId?: string;
  email?: string;
  name?: string;
  scope?: string;
  expiresAt?: number;
  updatedAt?: string;
}

let refreshInFlight: Promise<{ accessToken: string; projectId?: string }> | null = null;

function b64url(buf: Buffer): string {
  return buf.toString('base64url');
}

function decodeJwtPayload(token?: string): Record<string, unknown> | null {
  if (!token) return null;
  const parts = token.split('.');
  if (parts.length < 2) return null;
  try {
    const json = Buffer.from(parts[1], 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

export async function readGoogleAuthStore(): Promise<GoogleAuthStore> {
  try {
    const raw = await fs.readFile(AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<GoogleAuthStore>;
    if (parsed && typeof parsed === 'object') {
      return {
        clientId: typeof parsed.clientId === 'string' ? parsed.clientId.trim() : undefined,
        clientSecret: typeof parsed.clientSecret === 'string' ? parsed.clientSecret.trim() : undefined,
        projectId: typeof parsed.projectId === 'string' ? parsed.projectId.trim() : undefined,
        accessToken: typeof parsed.accessToken === 'string' ? parsed.accessToken : undefined,
        refreshToken: typeof parsed.refreshToken === 'string' ? parsed.refreshToken : undefined,
        idToken: typeof parsed.idToken === 'string' ? parsed.idToken : undefined,
        expiresAt: typeof parsed.expiresAt === 'number' ? parsed.expiresAt : undefined,
        scope: typeof parsed.scope === 'string' ? parsed.scope : undefined,
        user: parsed.user && typeof parsed.user === 'object' ? parsed.user : undefined,
        pending: parsed.pending && typeof parsed.pending === 'object' ? parsed.pending : undefined,
        updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : undefined,
      };
    }
  } catch {
    // file does not exist yet
  }
  return {};
}

export async function writeGoogleAuthStore(store: GoogleAuthStore): Promise<void> {
  const payload: GoogleAuthStore = {
    ...store,
    updatedAt: new Date().toISOString(),
  };
  await fs.writeFile(AUTH_FILE, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function resolveClientConfig(store: GoogleAuthStore): {
  clientId?: string;
  clientSecret?: string;
  projectId?: string;
  source: 'file' | 'env' | 'none';
} {
  if (store.clientId) {
    return {
      clientId: store.clientId,
      clientSecret: store.clientSecret,
      projectId: store.projectId || process.env.GOOGLE_CLOUD_PROJECT?.trim() || undefined,
      source: 'file',
    };
  }
  const envId = process.env.GOOGLE_OAUTH_CLIENT_ID?.trim();
  if (envId) {
    return {
      clientId: envId,
      clientSecret: process.env.GOOGLE_OAUTH_CLIENT_SECRET?.trim() || undefined,
      projectId: process.env.GOOGLE_CLOUD_PROJECT?.trim() || undefined,
      source: 'env',
    };
  }
  return { source: 'none' };
}

export async function saveGoogleClientConfig(input: {
  clientSecretJson?: string;
  clientId?: string;
  clientSecret?: string;
  projectId?: string;
}): Promise<GoogleAuthPublicStatus> {
  const store = await readGoogleAuthStore();

  let clientId = input.clientId?.trim() || '';
  let clientSecret = input.clientSecret?.trim() || '';
  let projectId = input.projectId?.trim() || '';

  if (input.clientSecretJson && input.clientSecretJson.trim()) {
    let parsed: Record<string, unknown>;
    try {
      parsed = JSON.parse(input.clientSecretJson);
    } catch {
      throw new Error('File client_secret.json không đúng định dạng JSON.');
    }
    const block = (parsed.installed || parsed.web || parsed) as Record<string, unknown>;
    if (typeof block.client_id === 'string') clientId = block.client_id.trim();
    if (typeof block.client_secret === 'string') clientSecret = block.client_secret.trim();
    if (typeof block.project_id === 'string' && !projectId) projectId = block.project_id.trim();
  }

  if (!clientId) {
    throw new Error('Thiếu Google OAuth Client ID (dạng ...apps.googleusercontent.com).');
  }

  store.clientId = clientId;
  store.clientSecret = clientSecret || undefined;
  store.projectId = projectId || undefined;
  await writeGoogleAuthStore(store);
  return getGooglePublicStatus();
}

export async function getGooglePublicStatus(): Promise<GoogleAuthPublicStatus> {
  const store = await readGoogleAuthStore();
  const cfg = resolveClientConfig(store);
  const connected = Boolean(store.accessToken || store.refreshToken);
  const clientIdPreview = cfg.clientId
    ? `${cfg.clientId.slice(0, 14)}...${cfg.clientId.slice(-10)}`
    : undefined;

  return {
    connected,
    configured: Boolean(cfg.clientId),
    configSource: cfg.source,
    clientIdPreview,
    projectId: cfg.projectId,
    email: store.user?.email,
    name: store.user?.name,
    scope: store.scope,
    expiresAt: store.expiresAt,
    updatedAt: store.updatedAt,
  };
}

export async function startGoogleOAuth(port: string): Promise<{ authorizeUrl: string; redirectUri: string }> {
  const store = await readGoogleAuthStore();
  const cfg = resolveClientConfig(store);

  if (!cfg.clientId) {
    throw new Error(
      'Chưa cấu hình Google OAuth Client ID. Hãy tải file client_secret.json (Desktop app) từ Google Cloud Console hoặc dán Client ID trước khi đăng nhập.'
    );
  }

  const codeVerifier = b64url(crypto.randomBytes(32));
  const codeChallenge = b64url(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = b64url(crypto.randomBytes(16));

  const cleanPort = /^\d+$/.test(port) ? port : '3000';
  const redirectUri = `http://127.0.0.1:${cleanPort}/api/google-auth/callback`;

  store.pending = {
    state,
    codeVerifier,
    redirectUri,
    createdAt: Date.now(),
  };
  await writeGoogleAuthStore(store);

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: cfg.clientId,
    redirect_uri: redirectUri,
    scope: GOOGLE_OAUTH_SCOPES,
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
    access_type: 'offline',
    prompt: 'consent',
    include_granted_scopes: 'true',
  });

  const authorizeUrl = `${GOOGLE_AUTHORIZE_ENDPOINT}?${params.toString()}`;
  return { authorizeUrl, redirectUri };
}

export async function finishGoogleOAuthCallback(params: {
  code: string;
  state: string;
}): Promise<GoogleAuthPublicStatus> {
  const store = await readGoogleAuthStore();
  const cfg = resolveClientConfig(store);
  const pending = store.pending;

  if (!cfg.clientId) {
    throw new Error('Thiếu Google OAuth Client ID trên server.');
  }
  if (!pending) {
    throw new Error('Không tìm thấy phiên đăng nhập Google đang chờ. Hãy bấm đăng nhập lại từ tab Cài đặt API.');
  }
  if (Date.now() - pending.createdAt > 15 * 60_000) {
    store.pending = undefined;
    await writeGoogleAuthStore(store);
    throw new Error('Phiên đăng nhập Google đã hết hạn (>15 phút). Hãy thử lại.');
  }
  if (pending.state !== params.state) {
    throw new Error('Mã xác thực state không khớp.');
  }

  const formParams = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: cfg.clientId,
    code: params.code,
    code_verifier: pending.codeVerifier,
    redirect_uri: pending.redirectUri,
  });
  if (cfg.clientSecret) {
    formParams.set('client_secret', cfg.clientSecret);
  }

  const tokenRes = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formParams.toString(),
  });

  const rawText = await tokenRes.text();
  let tokenData: Record<string, unknown> = {};
  try {
    tokenData = rawText ? JSON.parse(rawText) : {};
  } catch {}

  if (!tokenRes.ok) {
    const errDesc = String(
      tokenData.error_description || tokenData.error || rawText.slice(0, 260) || `HTTP ${tokenRes.status}`
    );
    throw new Error(`Google từ chối đổi token: ${errDesc}`);
  }

  const accessToken = typeof tokenData.access_token === 'string' ? tokenData.access_token : '';
  const refreshToken = typeof tokenData.refresh_token === 'string' ? tokenData.refresh_token : undefined;
  const idToken = typeof tokenData.id_token === 'string' ? tokenData.id_token : undefined;
  const expiresInSec = Number(tokenData.expires_in) || 3599;

  if (!accessToken) {
    throw new Error('Google không trả về access_token.');
  }

  const idClaims = decodeJwtPayload(idToken);
  store.accessToken = accessToken;
  if (refreshToken) store.refreshToken = refreshToken;
  store.idToken = idToken;
  store.expiresAt = Date.now() + expiresInSec * 1000;
  store.scope = typeof tokenData.scope === 'string' ? tokenData.scope : store.scope;
  store.user = {
    sub: typeof idClaims?.sub === 'string' ? idClaims.sub : store.user?.sub,
    email: typeof idClaims?.email === 'string' ? idClaims.email : store.user?.email,
    name: typeof idClaims?.name === 'string' ? idClaims.name : store.user?.name,
    picture: typeof idClaims?.picture === 'string' ? idClaims.picture : store.user?.picture,
  };
  store.pending = undefined;

  await writeGoogleAuthStore(store);
  return getGooglePublicStatus();
}

async function performRefresh(): Promise<{ accessToken: string; projectId?: string }> {
  const store = await readGoogleAuthStore();
  const cfg = resolveClientConfig(store);

  if (!store.refreshToken || !cfg.clientId) {
    throw new Error('Phiên Google OAuth đã hết hạn. Hãy đăng nhập lại trong tab Cài đặt API.');
  }

  const formParams = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: cfg.clientId,
    refresh_token: store.refreshToken,
  });
  if (cfg.clientSecret) {
    formParams.set('client_secret', cfg.clientSecret);
  }

  const res = await fetch(GOOGLE_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formParams.toString(),
  });

  const rawText = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = rawText ? JSON.parse(rawText) : {};
  } catch {}

  if (!res.ok) {
    const errDesc = String(data.error_description || data.error || rawText.slice(0, 220) || `HTTP ${res.status}`);
    throw new Error(`Không gia hạn được phiên Google OAuth (${errDesc}). Hãy đăng nhập lại trong tab Cài đặt API.`);
  }

  const nextAccess = typeof data.access_token === 'string' ? data.access_token : '';
  if (!nextAccess) {
    throw new Error('Google không trả về access_token mới khi gia hạn.');
  }

  const expiresInSec = Number(data.expires_in) || 3599;
  store.accessToken = nextAccess;
  if (typeof data.refresh_token === 'string' && data.refresh_token) {
    store.refreshToken = data.refresh_token;
  }
  store.expiresAt = Date.now() + expiresInSec * 1000;
  await writeGoogleAuthStore(store);
  return { accessToken: nextAccess, projectId: cfg.projectId };
}

export async function getValidGoogleAccessToken(): Promise<{ accessToken: string; projectId?: string }> {
  const store = await readGoogleAuthStore();
  const cfg = resolveClientConfig(store);

  if (!store.accessToken && !store.refreshToken) {
    throw new Error('Chưa đăng nhập Google OAuth cho Gemini. Vào tab Cài đặt API để đăng nhập.');
  }

  const marginMs = 90_000;
  if (store.accessToken && store.expiresAt && store.expiresAt > Date.now() + marginMs) {
    return { accessToken: store.accessToken, projectId: cfg.projectId };
  }

  if (store.refreshToken) {
    if (!refreshInFlight) {
      refreshInFlight = performRefresh().finally(() => {
        refreshInFlight = null;
      });
    }
    return refreshInFlight;
  }

  if (store.accessToken) {
    return { accessToken: store.accessToken, projectId: cfg.projectId };
  }

  throw new Error('Phiên Google OAuth đã hết hạn. Hãy đăng nhập lại trong tab Cài đặt API.');
}

export async function logoutGoogleAuth(clearConfig = false): Promise<void> {
  const store = await readGoogleAuthStore();
  store.accessToken = undefined;
  store.refreshToken = undefined;
  store.idToken = undefined;
  store.expiresAt = undefined;
  store.scope = undefined;
  store.user = undefined;
  store.pending = undefined;
  if (clearConfig) {
    store.clientId = undefined;
    store.clientSecret = undefined;
    store.projectId = undefined;
  }
  await writeGoogleAuthStore(store);
}

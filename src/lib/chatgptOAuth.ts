import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';

const AUTH_FILE = path.join(process.cwd(), '.dorawave-chatgpt-auth.json');

export const OPENAI_AUTHORIZE_ENDPOINT = 'https://auth.openai.com/api/accounts/authorize';
export const OPENAI_TOKEN_ENDPOINT = 'https://auth.openai.com/api/accounts/oauth/token';
export const OPENAI_API_RESOURCE = 'https://api.openai.com/v1';
export const DYNAMIC_CLIENT_ENTRYPOINT = 'dynamic_agent_client';
export const CHATGPT_PLAN_SCOPE = 'chatgpt.tokens.use.direct';
export const CHATGPT_OAUTH_SCOPES = [
  'openid',
  'profile',
  'email',
  'offline_access',
  'resource.invoke',
  CHATGPT_PLAN_SCOPE,
].join(' ');

export interface ChatGptAuthUser {
  sub?: string;
  email?: string;
  name?: string;
  picture?: string;
}

export interface PendingOAuthState {
  state: string;
  nonce: string;
  codeVerifier: string;
  redirectUri: string;
  requestedClientId: string;
  createdAt: number;
}

export interface ChatGptAuthStore {
  hostId: string;
  clientId?: string;
  accessToken?: string;
  refreshToken?: string;
  idToken?: string;
  expiresAt?: number;
  scope?: string;
  user?: ChatGptAuthUser;
  pending?: PendingOAuthState;
  updatedAt?: string;
}

export interface ChatGptAuthPublicStatus {
  connected: boolean;
  hasPlanScope: boolean;
  hasClientId: boolean;
  clientIdPreview?: string;
  email?: string;
  name?: string;
  scope?: string;
  expiresAt?: number;
  updatedAt?: string;
}

let refreshInFlight: Promise<string> | null = null;
const callbackInFlight = new Map<string, Promise<ChatGptAuthPublicStatus>>();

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

export async function readChatGptAuthStore(): Promise<ChatGptAuthStore> {
  try {
    const raw = await fs.readFile(AUTH_FILE, 'utf8');
    const parsed = JSON.parse(raw) as Partial<ChatGptAuthStore>;
    if (parsed && typeof parsed === 'object') {
      return {
        hostId: typeof parsed.hostId === 'string' && parsed.hostId ? parsed.hostId : `urn:uuid:${crypto.randomUUID()}`,
        clientId: typeof parsed.clientId === 'string' && parsed.clientId !== DYNAMIC_CLIENT_ENTRYPOINT ? parsed.clientId : undefined,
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
    // file does not exist yet or cannot be parsed
  }

  const fresh: ChatGptAuthStore = { hostId: `urn:uuid:${crypto.randomUUID()}` };
  await writeChatGptAuthStore(fresh);
  return fresh;
}

export async function writeChatGptAuthStore(store: ChatGptAuthStore): Promise<void> {
  const payload: ChatGptAuthStore = {
    ...store,
    updatedAt: new Date().toISOString(),
  };
  await fs.writeFile(AUTH_FILE, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
}

function hasDirectPlanScope(scope?: string, accessToken?: string): boolean {
  if (scope && scope.split(/\s+/).includes(CHATGPT_PLAN_SCOPE)) {
    return true;
  }
  const claims = decodeJwtPayload(accessToken);
  if (claims) {
    if (typeof claims.scope === 'string' && claims.scope.split(/\s+/).includes(CHATGPT_PLAN_SCOPE)) {
      return true;
    }
    if (Array.isArray(claims.scp) && claims.scp.includes(CHATGPT_PLAN_SCOPE)) {
      return true;
    }
  }
  return false;
}

export async function getChatGptPublicStatus(): Promise<ChatGptAuthPublicStatus> {
  const store = await readChatGptAuthStore();
  const connected = Boolean(store.accessToken || store.refreshToken);
  const clientIdPreview = store.clientId
    ? `${store.clientId.slice(0, 12)}${store.clientId.length > 12 ? '...' : ''}`
    : undefined;

  return {
    connected,
    hasPlanScope: connected ? hasDirectPlanScope(store.scope, store.accessToken) : false,
    hasClientId: Boolean(store.clientId),
    clientIdPreview,
    email: store.user?.email,
    name: store.user?.name,
    scope: store.scope,
    expiresAt: store.expiresAt,
    updatedAt: store.updatedAt,
  };
}

export async function startChatGptOAuth(port: string): Promise<{ authorizeUrl: string; redirectUri: string }> {
  const store = await readChatGptAuthStore();
  const codeVerifier = b64url(crypto.randomBytes(32));
  const codeChallenge = b64url(crypto.createHash('sha256').update(codeVerifier).digest());
  const state = b64url(crypto.randomBytes(16));
  const nonce = b64url(crypto.randomBytes(16));

  // OpenAI Sign in with ChatGPT loopback flow expects 127.0.0.1 (not localhost)
  const cleanPort = /^\d+$/.test(port) ? port : '3000';
  const redirectUri = `http://127.0.0.1:${cleanPort}/api/chatgpt-auth/callback`;

  const isFirstRegistration = !store.clientId;
  const requestedClientId = store.clientId || DYNAMIC_CLIENT_ENTRYPOINT;

  store.pending = {
    state,
    nonce,
    codeVerifier,
    redirectUri,
    requestedClientId,
    createdAt: Date.now(),
  };
  await writeChatGptAuthStore(store);

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: requestedClientId,
    redirect_uri: redirectUri,
    scope: CHATGPT_OAUTH_SCOPES,
    resource: OPENAI_API_RESOURCE,
    state,
    nonce,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256',
  });

  if (isFirstRegistration) {
    params.set('agent_name_hint', 'Dorawave Video Studio');
  }

  const authorizeUrl = `${OPENAI_AUTHORIZE_ENDPOINT}?${params.toString()}`;
  return { authorizeUrl, redirectUri };
}

export async function finishChatGptOAuthCallback(params: {
  code: string;
  state: string;
  callbackClientId?: string | null;
  callbackScope?: string | null;
  callbackParamKeys?: string[];
}): Promise<ChatGptAuthPublicStatus> {
  const existing = callbackInFlight.get(params.code);
  if (existing) return existing;

  const job = finishChatGptOAuthCallbackInner(params).finally(() => {
    setTimeout(() => callbackInFlight.delete(params.code), 5000);
  });
  callbackInFlight.set(params.code, job);
  return job;
}

async function finishChatGptOAuthCallbackInner(params: {
  code: string;
  state: string;
  callbackClientId?: string | null;
  callbackScope?: string | null;
  callbackParamKeys?: string[];
}): Promise<ChatGptAuthPublicStatus> {
  const store = await readChatGptAuthStore();
  const pending = store.pending;

  if (!pending) {
    throw new Error('Không tìm thấy phiên đăng nhập đang chờ. Hãy bấm đăng nhập lại từ tab Cài đặt API.');
  }
  if (Date.now() - pending.createdAt > 15 * 60_000) {
    store.pending = undefined;
    await writeChatGptAuthStore(store);
    throw new Error('Phiên đăng nhập ChatGPT đã hết hạn (>15 phút). Hãy thử lại.');
  }
  if (pending.state !== params.state) {
    throw new Error('Mã xác thực state không khớp (CSRF check failed).');
  }

  const issuedFromCallback =
    params.callbackClientId && params.callbackClientId !== DYNAMIC_CLIENT_ENTRYPOINT
      ? params.callbackClientId.trim()
      : undefined;

  const clientIdForExchange = issuedFromCallback || store.clientId || pending.requestedClientId;

  // Match OpenAI official SIWC DevKit: persist issued oaiapp_ client_id BEFORE one-time code exchange
  // so even if the first code fails/expires, the next sign-in reuses the registered client_id directly.
  if (issuedFromCallback && store.clientId !== issuedFromCallback) {
    store.clientId = issuedFromCallback;
    await writeChatGptAuthStore(store);
  }

  const formBody = new URLSearchParams({
    grant_type: 'authorization_code',
    client_id: clientIdForExchange,
    code: params.code,
    code_verifier: pending.codeVerifier,
    redirect_uri: pending.redirectUri,
    resource: OPENAI_API_RESOURCE,
  });

  const tokenRes = await fetch(OPENAI_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: formBody.toString(),
  });

  const rawText = await tokenRes.text();
  let tokenData: Record<string, unknown> = {};
  try {
    tokenData = rawText ? JSON.parse(rawText) : {};
  } catch {}

  if (!tokenRes.ok) {
    const errCode = String(tokenData.error || '');
    const errDesc =
      String(tokenData.error_description || tokenData.error || rawText.slice(0, 260) || `HTTP ${tokenRes.status}`);
    // Clear stale pending state so the next login attempt starts fresh (while keeping saved store.clientId!)
    store.pending = undefined;
    await writeChatGptAuthStore(store).catch(() => {});

    const diag = [
      `HTTP ${tokenRes.status}`,
      `reqId=${tokenRes.headers.get('x-request-id') || 'none'}`,
      `client=${clientIdForExchange.slice(0, 14)}${clientIdForExchange.length > 14 ? '...' : ''}`,
      `cbScope=${params.callbackScope || 'none'}`,
      `cbKeys=[${(params.callbackParamKeys || []).join(',')}]`,
      `redirect=${pending.redirectUri}`,
      rawText ? `raw=${rawText.slice(0, 220)}` : '',
    ]
      .filter(Boolean)
      .join(' | ');

    let hint = '';
    if (errCode === 'invalid_grant' || /invalid_grant/i.test(errDesc)) {
      if (clientIdForExchange === DYNAMIC_CLIENT_ENTRYPOINT) {
        hint = ' — OpenAI không trả client_id mới trong callback.';
      } else {
        hint = ' — Đã lưu client_id mới vừa cấp; hãy bấm Đăng nhập lại 1 lần nữa để dùng trực tiếp client_id này.';
      }
    }
    throw new Error(`OpenAI từ chối đổi token: ${errDesc}${hint}\n[Debug: ${diag}]`);
  }

  const accessToken = typeof tokenData.access_token === 'string' ? tokenData.access_token : '';
  const refreshToken = typeof tokenData.refresh_token === 'string' ? tokenData.refresh_token : undefined;
  const idToken = typeof tokenData.id_token === 'string' ? tokenData.id_token : undefined;
  const expiresInSec = Number(tokenData.expires_in) || 3600;
  const returnedTokenClientId =
    typeof tokenData.client_id === 'string' && tokenData.client_id !== DYNAMIC_CLIENT_ENTRYPOINT
      ? tokenData.client_id
      : undefined;

  if (!accessToken) {
    throw new Error('OpenAI không trả về access_token.');
  }

  const idClaims = decodeJwtPayload(idToken);
  if (idClaims && pending.nonce && typeof idClaims.nonce === 'string' && idClaims.nonce !== pending.nonce) {
    throw new Error('ID token nonce không khớp.');
  }

  const accessClaims = decodeJwtPayload(accessToken);
  const grantedScope =
    (typeof tokenData.scope === 'string' && tokenData.scope) ||
    (typeof accessClaims?.scope === 'string' && accessClaims.scope) ||
    params.callbackScope ||
    undefined;

  const resolvedClientId =
    returnedTokenClientId ||
    issuedFromCallback ||
    (typeof idClaims?.aud === 'string' && idClaims.aud !== DYNAMIC_CLIENT_ENTRYPOINT ? idClaims.aud : undefined) ||
    store.clientId;

  store.clientId = resolvedClientId;
  store.accessToken = accessToken;
  if (refreshToken) store.refreshToken = refreshToken;
  store.idToken = idToken;
  store.expiresAt = Date.now() + expiresInSec * 1000;
  store.scope = grantedScope;
  store.user = {
    sub: typeof idClaims?.sub === 'string' ? idClaims.sub : store.user?.sub,
    email: typeof idClaims?.email === 'string' ? idClaims.email : store.user?.email,
    name: typeof idClaims?.name === 'string' ? idClaims.name : store.user?.name,
    picture: typeof idClaims?.picture === 'string' ? idClaims.picture : store.user?.picture,
  };
  store.pending = undefined;

  await writeChatGptAuthStore(store);
  return getChatGptPublicStatus();
}

async function performRefresh(): Promise<string> {
  const store = await readChatGptAuthStore();
  if (!store.refreshToken) {
    throw new Error('Phiên ChatGPT Web đã hết hạn và không có refresh_token. Hãy đăng nhập lại trong tab Cài đặt API.');
  }

  const clientId = store.clientId || DYNAMIC_CLIENT_ENTRYPOINT;
  const formBody = new URLSearchParams({
    grant_type: 'refresh_token',
    client_id: clientId,
    refresh_token: store.refreshToken,
    resource: OPENAI_API_RESOURCE,
  });

  const res = await fetch(OPENAI_TOKEN_ENDPOINT, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: formBody.toString(),
  });

  const rawText = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = rawText ? JSON.parse(rawText) : {};
  } catch {}

  if (!res.ok) {
    const errDesc = String(data.error_description || data.error || rawText.slice(0, 220) || `HTTP ${res.status}`);
    throw new Error(`Không gia hạn được phiên ChatGPT Web (${errDesc}). Hãy đăng nhập lại trong tab Cài đặt API.`);
  }

  const nextAccess = typeof data.access_token === 'string' ? data.access_token : '';
  if (!nextAccess) {
    throw new Error('OpenAI không trả về access_token mới khi gia hạn.');
  }

  const expiresInSec = Number(data.expires_in) || 3600;
  store.accessToken = nextAccess;
  if (typeof data.refresh_token === 'string' && data.refresh_token) {
    store.refreshToken = data.refresh_token;
  }
  if (typeof data.scope === 'string' && data.scope) {
    store.scope = data.scope;
  }
  store.expiresAt = Date.now() + expiresInSec * 1000;
  await writeChatGptAuthStore(store);
  return nextAccess;
}

export async function getValidChatGptAccessToken(): Promise<string> {
  const store = await readChatGptAuthStore();
  if (!store.accessToken && !store.refreshToken) {
    throw new Error('Chưa đăng nhập gói web ChatGPT. Vào tab Cài đặt API bấm "Đăng nhập ChatGPT (Plus / Pro)".');
  }

  const marginMs = 90_000;
  if (store.accessToken && store.expiresAt && store.expiresAt > Date.now() + marginMs) {
    return store.accessToken;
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
    return store.accessToken;
  }

  throw new Error('Phiên ChatGPT Web đã hết hạn. Hãy đăng nhập lại trong tab Cài đặt API.');
}

export async function logoutChatGptAuth(resetClient = false): Promise<void> {
  const store = await readChatGptAuthStore();
  store.accessToken = undefined;
  store.refreshToken = undefined;
  store.idToken = undefined;
  store.expiresAt = undefined;
  store.scope = undefined;
  store.user = undefined;
  store.pending = undefined;
  if (resetClient) {
    store.clientId = undefined;
    // Rotate hostId on full reset so OpenAI issues a fresh dynamic oaiapp_ client_id
    store.hostId = `urn:uuid:${crypto.randomUUID()}`;
  }
  await writeChatGptAuthStore(store);
}

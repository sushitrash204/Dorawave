import type { NextRequest } from 'next/server';
import type { LlmAuthMode, LlmProtocol } from '@/types/project';
import { getValidChatGptAccessToken, OPENAI_API_RESOURCE } from '@/lib/chatgptOAuth';
import { GEMINI_API_BASE, getValidGoogleAccessToken } from '@/lib/googleOAuth';
import { getRealGeminiApiKey } from '@/lib/envKeys';

export interface ResolvedProvider {
  protocol: LlmProtocol;
  baseUrl: string;
  apiKey: string;
  bearerToken?: string;
  googleProjectId?: string;
  authMode: LlmAuthMode;
  isLocal: boolean;
}

function getServerEnvKey(protocol: LlmProtocol, baseUrl: string, presetId: string): string {
  const host = baseUrl.toLowerCase();
  if (presetId === 'gemini' || (protocol === 'gemini' && host.includes('generativelanguage.googleapis.com'))) {
    return getRealGeminiApiKey();
  }
  if (presetId === 'deepseek' || host.includes('api.deepseek.com')) {
    return process.env.DEEPSEEK_API_KEY?.trim() || '';
  }
  if (presetId === 'openrouter' || host.includes('openrouter.ai')) {
    return process.env.OPENROUTER_API_KEY?.trim() || '';
  }
  if (presetId === 'groq' || host.includes('api.groq.com')) {
    return process.env.GROQ_API_KEY?.trim() || '';
  }
  if (presetId === 'anthropic' || protocol === 'anthropic' || host.includes('api.anthropic.com')) {
    return process.env.ANTHROPIC_API_KEY?.trim() || '';
  }
  if (presetId === 'openai' || presetId === 'openai-responses' || host.includes('api.openai.com')) {
    return process.env.OPENAI_API_KEY?.trim() || '';
  }
  return '';
}

export async function resolveLlmProvider(
  req: NextRequest,
  body: Record<string, unknown>
): Promise<ResolvedProvider> {
  const p = (body.provider && typeof body.provider === 'object' ? body.provider : body) as Record<string, unknown>;
  const presetId = String(p.presetId ?? '').trim();
  const authMode: LlmAuthMode =
    p.authMode === 'chatgpt-oauth' || presetId === 'chatgpt-web'
      ? 'chatgpt-oauth'
      : p.authMode === 'google-oauth' || presetId === 'gemini-oauth'
      ? 'google-oauth'
      : p.authMode === 'opencode-cli' || presetId === 'opencode' || String(p.protocol ?? '') === 'opencode-cli'
      ? 'opencode-cli'
      : 'api-key';

  const rawProtocol = String(p.protocol ?? '');
  const protocol: LlmProtocol =
    presetId === 'moonagy'
      ? 'gemini'
      : ['gemini', 'openai-chat', 'openai-responses', 'anthropic', 'opencode-cli'].includes(rawProtocol)
      ? (rawProtocol as LlmProtocol)
      : authMode === 'chatgpt-oauth'
      ? 'openai-responses'
      : authMode === 'opencode-cli'
      ? 'opencode-cli'
      : 'gemini';

  if (authMode === 'opencode-cli' || protocol === 'opencode-cli') {
    return {
      protocol: 'opencode-cli',
      baseUrl: 'opencode://local',
      apiKey: '',
      authMode: 'opencode-cli',
      isLocal: true,
    };
  }

  if (authMode === 'chatgpt-oauth') {
    const token = await getValidChatGptAccessToken();
    const effectiveProtocol: LlmProtocol =
      protocol === 'openai-chat' || protocol === 'openai-responses' ? protocol : 'openai-responses';
    return {
      protocol: effectiveProtocol,
      baseUrl: OPENAI_API_RESOURCE,
      apiKey: token,
      authMode: 'chatgpt-oauth',
      isLocal: false,
    };
  }

  if (authMode === 'google-oauth') {
    const { accessToken, projectId } = await getValidGoogleAccessToken();
    return {
      protocol: 'gemini',
      baseUrl: GEMINI_API_BASE,
      apiKey: '',
      bearerToken: accessToken,
      googleProjectId: projectId,
      authMode: 'google-oauth',
      isLocal: false,
    };
  }

  const rawBaseUrl = String(p.baseUrl ?? '').trim().replace(/\/+$/, '');
  const baseUrl =
    rawBaseUrl ||
    (protocol === 'anthropic'
      ? 'https://api.anthropic.com'
      : protocol === 'gemini'
      ? 'https://generativelanguage.googleapis.com'
      : 'https://api.openai.com/v1');

  const rawCustomKey = String(p.apiKey ?? '').trim() || req.headers.get('x-gemini-api-key')?.trim() || '';
  const isOfficialGeminiTarget =
    protocol === 'gemini' && baseUrl.toLowerCase().includes('generativelanguage.googleapis.com');
  const ignorePlaceholderKey =
    isOfficialGeminiTarget &&
    (rawCustomKey.toLowerCase() === 'moonagy-local' ||
      rawCustomKey.toLowerCase() === 'placeholder' ||
      rawCustomKey.startsWith('sk-'));
  const customKey = ignorePlaceholderKey ? '' : rawCustomKey;
  const apiKey = customKey || getServerEnvKey(protocol, baseUrl, presetId);

  const isLocal = baseUrl.includes('127.0.0.1') || baseUrl.includes('localhost');
  return { protocol, baseUrl, apiKey, authMode: 'api-key', isLocal };
}

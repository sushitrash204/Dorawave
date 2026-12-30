import { NextResponse } from 'next/server';
import { getRealGeminiApiKey } from '@/lib/envKeys';

function hasEnv(name: string, placeholder?: string): boolean {
  const val = process.env[name]?.trim() || '';
  if (!val) return false;
  if (placeholder && val === placeholder) return false;
  return true;
}

export async function GET() {
  const gemini = Boolean(getRealGeminiApiKey());
  return NextResponse.json({
    hasServerKey: gemini,
    serverKeys: {
      gemini,
      deepseek: hasEnv('DEEPSEEK_API_KEY'),
      openai: hasEnv('OPENAI_API_KEY'),
      anthropic: hasEnv('ANTHROPIC_API_KEY'),
      openrouter: hasEnv('OPENROUTER_API_KEY'),
      groq: hasEnv('GROQ_API_KEY'),
    },
  });
}

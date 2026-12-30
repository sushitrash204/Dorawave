import { NextRequest, NextResponse } from 'next/server';
import { logoutChatGptAuth } from '@/lib/chatgptOAuth';

export async function POST(req: NextRequest) {
  try {
    let resetClient = false;
    try {
      const body = await req.json();
      resetClient = Boolean(body?.resetClient);
    } catch {
      // empty body is fine
    }
    await logoutChatGptAuth(resetClient);
    return NextResponse.json({ ok: true, resetClient });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Không đăng xuất được phiên ChatGPT.' },
      { status: 500 }
    );
  }
}

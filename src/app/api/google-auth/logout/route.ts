import { NextRequest, NextResponse } from 'next/server';
import { logoutGoogleAuth } from '@/lib/googleOAuth';

export async function POST(req: NextRequest) {
  try {
    let clearConfig = false;
    try {
      const body = await req.json();
      clearConfig = Boolean(body?.clearConfig);
    } catch {}
    await logoutGoogleAuth(clearConfig);
    return NextResponse.json({ ok: true, clearConfig });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Không đăng xuất được phiên Google.' },
      { status: 500 }
    );
  }
}

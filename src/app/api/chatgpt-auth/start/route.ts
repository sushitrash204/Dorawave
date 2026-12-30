import { NextRequest, NextResponse } from 'next/server';
import { startChatGptOAuth } from '@/lib/chatgptOAuth';

export async function POST(req: NextRequest) {
  try {
    const hostHeader = req.headers.get('host') || '';
    const portFromHost = hostHeader.includes(':') ? hostHeader.split(':').pop() || '3000' : req.nextUrl.port || '3000';
    const result = await startChatGptOAuth(portFromHost);
    return NextResponse.json(result);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Không khởi tạo được phiên đăng nhập ChatGPT.' },
      { status: 500 }
    );
  }
}

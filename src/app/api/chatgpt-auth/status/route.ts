import { NextResponse } from 'next/server';
import { getChatGptPublicStatus } from '@/lib/chatgptOAuth';

export async function GET() {
  try {
    const status = await getChatGptPublicStatus();
    return NextResponse.json(status);
  } catch (err) {
    return NextResponse.json(
      {
        connected: false,
        hasPlanScope: false,
        hasClientId: false,
        error: err instanceof Error ? err.message : 'Không đọc được trạng thái ChatGPT OAuth.',
      },
      { status: 500 }
    );
  }
}

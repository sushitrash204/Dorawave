import { NextResponse } from 'next/server';
import { getGooglePublicStatus } from '@/lib/googleOAuth';

export async function GET() {
  try {
    const status = await getGooglePublicStatus();
    return NextResponse.json(status);
  } catch (err) {
    return NextResponse.json(
      {
        connected: false,
        configured: false,
        configSource: 'none',
        error: err instanceof Error ? err.message : 'Không đọc được trạng thái Google OAuth.',
      },
      { status: 500 }
    );
  }
}

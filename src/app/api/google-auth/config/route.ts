import { NextRequest, NextResponse } from 'next/server';
import { saveGoogleClientConfig } from '@/lib/googleOAuth';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const status = await saveGoogleClientConfig({
      clientSecretJson: typeof body.clientSecretJson === 'string' ? body.clientSecretJson : undefined,
      clientId: typeof body.clientId === 'string' ? body.clientId : undefined,
      clientSecret: typeof body.clientSecret === 'string' ? body.clientSecret : undefined,
      projectId: typeof body.projectId === 'string' ? body.projectId : undefined,
    });
    return NextResponse.json(status);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Không lưu được cấu hình Google OAuth Client.' },
      { status: 400 }
    );
  }
}

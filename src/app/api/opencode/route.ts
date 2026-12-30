import { NextRequest, NextResponse } from 'next/server';
import {
  getOpencodeLiveModels,
  getOpencodeStatus,
  installOrUpgradeOpencode,
} from '@/lib/opencodeCli';

export async function GET(req: NextRequest) {
  try {
    const refresh = req.nextUrl.searchParams.get('refresh') === '1';
    const status = await getOpencodeStatus(refresh);
    return NextResponse.json(status);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Không kiểm tra được trạng thái OpenCode.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as { action?: string };
    const action = body.action === 'install' ? 'install' : body.action === 'upgrade' ? 'upgrade' : '';

    if (!action) {
      return NextResponse.json(
        { error: 'Hành động không hợp lệ (chỉ hỗ trợ install hoặc upgrade).' },
        { status: 400 }
      );
    }

    const result = await installOrUpgradeOpencode(action);
    const liveModels = await getOpencodeLiveModels(true).catch(() => null);

    return NextResponse.json(
      {
        ok: result.ok,
        action,
        commandUsed: result.commandUsed,
        output: result.output,
        status: result.status,
        models: liveModels?.items || [],
        error: result.ok
          ? undefined
          : `Lệnh "${result.commandUsed}" không thành công. Bạn có thể copy lệnh và chạy trực tiếp trong terminal.`,
      },
      { status: result.ok ? 200 : 500 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi khi cài đặt/cập nhật OpenCode.' },
      { status: 500 }
    );
  }
}

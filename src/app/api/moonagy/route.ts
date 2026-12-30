import { NextRequest, NextResponse } from 'next/server';
import {
  addMoonagyProvider,
  detectLocalMoonagyProviders,
  getMoonagyStatus,
  installOrUpgradeMoonagy,
  runMoonagyChatGptAction,
  startMoonagyGateway,
} from '@/lib/moonagyCli';

export async function GET(req: NextRequest) {
  try {
    const refresh = req.nextUrl.searchParams.get('refresh') === '1';
    const status = await getMoonagyStatus(refresh);
    return NextResponse.json(status);
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Không kiểm tra được trạng thái MoonAGY.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = (await req.json().catch(() => ({}))) as {
      action?: string;
      port?: number;
      preset?: string;
      apiKey?: string;
      model?: string;
      baseUrl?: string;
      name?: string;
      subAction?: string;
      accountId?: string;
      strategy?: string;
    };
    const action = String(body.action || '').trim();

    if (action === 'install' || action === 'upgrade') {
      const result = await installOrUpgradeMoonagy(action);
      return NextResponse.json(
        {
          ok: result.ok,
          action,
          commandUsed: result.commandUsed,
          output: result.output,
          status: result.status,
          error: result.ok
            ? undefined
            : `Cài đặt/cập nhật MoonAGY chưa thành công (${result.commandUsed}). Xem log hoặc copy lệnh chạy trong PowerShell.`,
        },
        { status: result.ok ? 200 : 500 }
      );
    }

    if (action === 'serve' || action === 'restart') {
      const result = await startMoonagyGateway(Number(body.port) || 24180, action === 'restart');
      return NextResponse.json(
        {
          ok: result.ok,
          action,
          commandUsed: result.commandUsed,
          output: result.output,
          status: result.status,
          error: result.ok ? undefined : result.output,
        },
        { status: result.ok ? 200 : 500 }
      );
    }

    if (action === 'detect-local') {
      const result = await detectLocalMoonagyProviders();
      return NextResponse.json(
        {
          ok: result.ok,
          action,
          commandUsed: result.commandUsed,
          output: result.output,
          status: result.status,
          error: result.ok ? undefined : result.output,
        },
        { status: result.ok ? 200 : 500 }
      );
    }

    if (action === 'add-provider') {
      const result = await addMoonagyProvider({
        preset: String(body.preset || 'openrouter'),
        apiKey: typeof body.apiKey === 'string' ? body.apiKey : '',
        model: typeof body.model === 'string' ? body.model : '',
        baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : '',
        name: typeof body.name === 'string' ? body.name : '',
      });
      return NextResponse.json(
        {
          ok: result.ok,
          action,
          commandUsed: result.commandUsed,
          output: result.output,
          status: result.status,
          error: result.ok ? undefined : result.output,
        },
        { status: result.ok ? 200 : 500 }
      );
    }

    if (action === 'chatgpt') {
      const allowed = ['login', 'sync-models', 'use', 'enable', 'disable', 'logout', 'pool-strategy'] as const;
      const subAction = allowed.find((a) => a === body.subAction);
      if (!subAction) {
        return NextResponse.json({ error: 'subAction ChatGPT không hợp lệ.' }, { status: 400 });
      }
      const result = await runMoonagyChatGptAction({
        subAction,
        accountId: typeof body.accountId === 'string' ? body.accountId : undefined,
        strategy: body.strategy === 'round-robin' ? 'round-robin' : 'fill-first',
      });
      return NextResponse.json(
        {
          ok: result.ok,
          action: `chatgpt:${subAction}`,
          commandUsed: result.commandUsed,
          output: result.output,
          status: result.status,
          error: result.ok ? undefined : result.output,
        },
        { status: result.ok ? 200 : 500 }
      );
    }

    return NextResponse.json(
      { error: 'Hành động không hợp lệ (hỗ trợ: install, upgrade, serve, detect-local, add-provider, chatgpt).' },
      { status: 400 }
    );
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : 'Lỗi khi thao tác với MoonAGY.' },
      { status: 500 }
    );
  }
}

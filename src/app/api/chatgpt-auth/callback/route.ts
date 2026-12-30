import { NextRequest, NextResponse } from 'next/server';
import { finishChatGptOAuthCallback } from '@/lib/chatgptOAuth';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function renderResultPage(opts: { ok: boolean; title: string; detail: string; email?: string; hasPlanScope?: boolean }) {
  const payload = JSON.stringify({
    type: 'dorawave-chatgpt-auth',
    ok: opts.ok,
    email: opts.email || '',
    hasPlanScope: Boolean(opts.hasPlanScope),
    error: opts.ok ? '' : opts.detail,
  });

  const html = `<!doctype html>
<html lang="vi">
<head>
  <meta charset="utf-8" />
  <title>${escapeHtml(opts.title)} - Dorawave</title>
  <style>
    body {
      margin: 0; min-height: 100vh; display: flex; align-items: center; justify-content: center;
      background: #0b0c0e; color: #f4f1ea; font-family: system-ui, -apple-system, sans-serif;
    }
    .card {
      max-width: 440px; padding: 28px; border-radius: 12px;
      background: #14161b; border: 2px solid ${opts.ok ? '#82b875' : '#ef5d4c'};
      box-shadow: 4px 4px 0 #060708; text-align: center;
    }
    h1 { margin: 0 0 10px; font-size: 20px; color: ${opts.ok ? '#82b875' : '#ef5d4c'}; }
    p { margin: 0 0 16px; font-size: 13px; line-height: 1.5; color: #c7cedb; word-break: break-word; }
    button {
      background: #ffd45a; color: #0b0c0e; border: 2px solid #0b0c0e; border-radius: 6px;
      padding: 8px 18px; font-weight: 700; font-size: 13px; cursor: pointer;
    }
  </style>
</head>
<body>
  <div class="card">
    <h1>${escapeHtml(opts.title)}</h1>
    <p>${escapeHtml(opts.detail)}</p>
    <button onclick="window.close()">Đóng cửa sổ này</button>
  </div>
  <script>
    try {
      history.replaceState(null, '', '/api/chatgpt-auth/callback');
    } catch (e) {}
    try {
      if (window.opener) {
        window.opener.postMessage(${payload}, '*');
      }
    } catch (e) {}
    ${opts.ok ? 'setTimeout(function(){ window.close(); }, 1400);' : ''}
  </script>
</body>
</html>`;

  return new NextResponse(html, {
    status: opts.ok ? 200 : 400,
    headers: { 'Content-Type': 'text/html; charset=utf-8' },
  });
}

export async function GET(req: NextRequest) {
  const url = req.nextUrl;
  const oauthError = url.searchParams.get('error');
  const oauthErrorDesc = url.searchParams.get('error_description');

  if (oauthError) {
    return renderResultPage({
      ok: false,
      title: 'Đăng nhập ChatGPT bị hủy hoặc lỗi',
      detail: oauthErrorDesc || oauthError,
    });
  }

  const code = url.searchParams.get('code') || '';
  const state = url.searchParams.get('state') || '';
  const callbackClientId = url.searchParams.get('client_id');
  const callbackScope = url.searchParams.get('scope');
  const callbackParamKeys = Array.from(new Set(Array.from(url.searchParams.keys())));

  if (!code || !state) {
    return renderResultPage({
      ok: false,
      title: 'Thiếu mã xác thực từ OpenAI',
      detail: 'Callback không nhận được tham số code hoặc state.',
    });
  }

  try {
    const status = await finishChatGptOAuthCallback({
      code,
      state,
      callbackClientId,
      callbackScope,
      callbackParamKeys,
    });

    const detail = status.hasPlanScope
      ? `Đã kết nối tài khoản ${status.email || status.name || 'ChatGPT'} với quyền dùng gói ChatGPT Web (chatgpt.tokens.use.direct). Bạn có thể quay lại Dorawave ngay!`
      : `Đã đăng nhập ${status.email || status.name || 'ChatGPT'}, nhưng chưa thấy quyền dùng gói ChatGPT Web (chatgpt.tokens.use.direct). Hãy kiểm tra lại quyền cho phép trong màn hình đồng ý của ChatGPT.`;

    return renderResultPage({
      ok: true,
      title: 'Kết nối ChatGPT Web thành công!',
      detail,
      email: status.email,
      hasPlanScope: status.hasPlanScope,
    });
  } catch (err) {
    return renderResultPage({
      ok: false,
      title: 'Không hoàn tất được kết nối ChatGPT',
      detail: err instanceof Error ? err.message : 'Lỗi không xác định khi đổi token.',
    });
  }
}

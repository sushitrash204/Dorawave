# Dorawave Studio

Studio tạo video kể chuyện dạng **Motion Comic / Dark Manga Ink-Noir** chạy local bằng **Next.js 16**, **React 19** và **SVG 4 tầng parallax**. Hỗ trợ từ video ngắn `9:16` / `1:1` / `16:9` đến truyện dài hàng chục/trăm cảnh.

## Tính năng chính

- **Kịch bản & chia cảnh thông minh (`Kịch bản`):**
  - Nhập ý tưởng cho AI viết mới, dán cốt truyện để AI chia cảnh, hoặc import trực tiếp `.json` / `.txt` / `.md`.
  - Hỗ trợ chia chunk có khóa mạch liên tục, chống lặp cảnh và giữ ổn định giọng kể xuyên suốt.
- **Smart Multi-Entity Cast & Continuity Registry (`Kịch bản` & `Hình`):**
  - Quản lý **nhân vật (`cast`)**, **bối cảnh (`locationCatalog`)** và **đạo cụ (`propCatalog`)** theo ID cố định — thêm từ đầu hoặc thêm giữa chừng ngay trên UI, không cần viết JSON.
  - Tự động thu hoạch (`harvest`) mẫu SVG `<g>` ở lần xuất hiện đầu tiên; nhân vật/bối cảnh mới được đánh dấu **tạo mới riêng**, nhân vật vắng mặt bị chặn rò rỉ (`DO NOT INCLUDE`).
  - **Khóa cứng mặc định (Hard Reuse):** ghép nguyên văn `#bg/#mid` và `#char-<id>-root` từ mẫu chuẩn (vẫn giữ `transform` vị trí/tỉ lệ), kèm tự ánh xạ lại `animTracks` khi model lệch tên ID.
  - Pre-loaded manga textures (`dw-hatch`, `dw-cross`, `dw-halftone`, `dw-brick`, `dw-wood`, `dw-*-cone`) và tự lọc bỏ bản `dw-*` bị model khai báo đè.
- **Giọng đọc linh hoạt (`Giọng`):**
  - **Edge TTS (`edge-tts`)**: miễn phí, không cần API key, đọc nguyên văn và đồng nhất 100% giọng qua mọi cảnh (`vi-VN-NamMinhNeural` / `vi-VN-HoaiMyNeural`).
  - **Gemini 4 Live (`gemini-4-live`)**: hỗ trợ **multi-turn WebSocket** (gộp 6 cảnh/phiên để giữ đều tông giọng) + ô chỉ dẫn chất giọng cố định (`voiceStyle`).
  - **Gemini Flash TTS**: `gemini-3.8-flash-tts`, `gemini-2.5-flash-preview-tts`.
  - Hỗ trợ xoay vòng pool key (`GEMINI_API_KEY` + `GEMINI_BACKUP_API_KEYS`), sửa lời & tạo lại lẻ từng cảnh, chèn/thay file audio ngoài, và xóa hàng loạt giọng đọc.
- **Đa nhà cung cấp AI (`Cài đặt AI`):**
  - Hỗ trợ Google Gemini (API Key / OAuth), ChatGPT Web OAuth, OpenCode CLI, MoonAGY Gateway, DeepSeek, OpenRouter, Groq, Ollama/LM Studio và Custom Endpoint (có ô tự nhập danh sách model).
  - Cảnh báo rõ lỗi quota, rate limit (429), auth (401/403), model không tồn tại (404) và timeout.
- **Lưu trữ ổ cứng không giới hạn & Backup (`Dự án`):**
  - Tự động lưu dự án xuống `data/projects/<id>.json` (atomic write) và tách file audio sang `data/audio/<id>/<sceneId>.<ext>` — không bị giới hạn 5MB của `localStorage`.
  - Tự migrate dự án cũ từ `localStorage` ở lần mở đầu tiên.
  - Hỗ trợ tải/nhập **Backup `.json`** đầy đủ cho từng dự án.
- **Preview & Xuất video (`Xuất`):**
  - Timeline điều chỉnh theo độ dài audio thực tế của từng cảnh + khoảng nghỉ nhẹ `0.24s` giữa hai cảnh.
  - Xuất **MP4 (H.264/AAC CFR 24fps qua FFmpeg local)** hoặc **WebM (VP8/Opus)**.

## Cài đặt & chạy local

### 1. Cài dependencies

```bash
npm install
```

### 2. Tạo file `.env.local`

Sao chép từ `.env.example` và điền key cần dùng:

```bash
cp .env.example .env.local
```

Các biến môi trường chính:

```env
GEMINI_API_KEY=your_primary_gemini_key
# Tùy chọn: nhiều key backup cách nhau bằng dấu phẩy để xoay vòng khi chạm 429/quota
GEMINI_BACKUP_API_KEYS=key2,key3
```

### 3. Yêu cầu phụ (tùy tính năng)

- **Xuất MP4:** cài `ffmpeg` (và `ffprobe`) trong `PATH`.
- **Edge TTS (miễn phí):** cài Python 3 + `edge-tts`:

```bash
pip install --upgrade edge-tts
```

### 4. Chạy dev server

```bash
npm run dev
```

Mở [http://localhost:3000](http://localhost:3000).

## Cấu trúc thư mục chính

```text
src/
  app/api/          # API routes: story, svg-scene, edge-tts, live-tts, tts, projects, export-mp4...
  components/       # StudioApp, StoryTab, VisualsTab, VoiceTab, ExportTab, SettingsTab, CastManager, CanvasPreview
  lib/              # svgContinuity, svgBatchRunner, svgAnimator, mangaTextures, llmProvider, envKeys...
  types/            # Kiểu dữ liệu dự án, cảnh, thực thể SVG
data/               # Dữ liệu dự án & audio local (đã gitignore)
```

## Cấu trúc JSON import gợi ý

Các trường `cast`, `locationCatalog`, `propCatalog`, `characterIds`, `locationKey`, `propIds` đều tùy chọn (tương thích ngược với JSON chỉ có `title` và `scenes`). Xem và copy mẫu trực tiếp bằng nút **`JSON`** trong tab **Kịch bản**.

## Lưu ý bảo mật

Không commit `.env.local`, các file `.dorawave-*-auth.json`, hoặc thư mục `data/`. Tất cả đã được cấu hình sẵn trong `.gitignore`.

## Scripts

```bash
npm run dev     # Chạy local dev
npm run build   # Build production
npm run start   # Chạy bản production
npm run lint    # Kiểm tra ESLint
```

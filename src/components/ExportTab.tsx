'use client';

import { useEffect, useState } from 'react';
import { Download, CheckCircle2, AlertCircle, X } from 'lucide-react';
import { ASPECT_DIMENSIONS, getTotalDuration, type StoryProject } from '@/types/project';
import type { ExportVideoFormat } from '@/components/CanvasPreview';

interface ExportTabProps {
  project: StoryProject;
  exportPct: number;
  exportStatus: string;
  isExporting: boolean;
  onStartExport: (format: ExportVideoFormat) => void;
  onCancelExport: () => void;
}

export default function ExportTab({
  project,
  exportPct,
  exportStatus,
  isExporting,
  onStartExport,
  onCancelExport,
}: ExportTabProps) {
  const [format, setFormat] = useState<ExportVideoFormat>('mp4');
  const [ffmpegInfo, setFfmpegInfo] = useState<{ available: boolean; version: string } | null>(null);

  useEffect(() => {
    fetch('/api/export-mp4')
      .then((r) => r.json())
      .then((d) => setFfmpegInfo({ available: Boolean(d.available), version: String(d.version || '') }))
      .catch(() => setFfmpegInfo({ available: false, version: '' }));
  }, []);

  const dims = ASPECT_DIMENSIONS[project.aspectRatio];
  const totalSec = getTotalDuration(project.scenes);
  const voiceCount = project.scenes.filter((s) => Boolean(s.audioUrl)).length;
  const visualCount = project.scenes.filter((s) => Boolean(s.svgCode || s.imageUrl)).length;

  return (
    <div className="space-y-4">
      <div className="studio-panel p-4 space-y-4">
        <div>
          <h3 className="text-sm font-semibold text-[#111827]">
            Xuất Video ({format === 'mp4' ? '.mp4 · H.264 / AAC' : '.webm · VP8 / Opus'})
          </h3>
          <p className="text-xs text-[#6b7280] mt-0.5">
            {format === 'mp4'
              ? 'Đóng gói bằng FFmpeg CFR 24fps H.264/AAC — mượt, không giật, tương thích TikTok / Reels / YouTube / điện thoại.'
              : 'Render trực tiếp trên trình duyệt sang VP8/Opus không cần FFmpeg.'}
          </p>
        </div>

        {/* Format Selector */}
        <div className="grid grid-cols-2 gap-1 bg-[#eef0f4] p-1 rounded-xl border border-[#e5e7eb]">
          <button
            type="button"
            disabled={isExporting}
            onClick={() => setFormat('mp4')}
            className={`py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              format === 'mp4'
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#6b7280] hover:text-[#111827]'
            }`}
          >
            MP4 (Khuyên dùng)
          </button>
          <button
            type="button"
            disabled={isExporting}
            onClick={() => setFormat('webm')}
            className={`py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer ${
              format === 'webm'
                ? 'bg-white text-[#111827] shadow-xs'
                : 'text-[#6b7280] hover:text-[#111827]'
            }`}
          >
            WebM (Trực tiếp)
          </button>
        </div>

        {format === 'mp4' && ffmpegInfo && (
          <div
            className={`rounded-lg px-3 py-2 text-[11px] flex items-center gap-2 border ${
              ffmpegInfo.available
                ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                : 'bg-[#fffbeb] border-[#fde68a] text-[#92400e]'
            }`}
          >
            {ffmpegInfo.available ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
            )}
            <span>
              {ffmpegInfo.available
                ? `FFmpeg sẵn sàng (${ffmpegInfo.version.split('-')[0]}) — xuất MP4 H.264 24fps ổn định.`
                : 'Máy chưa cài FFmpeg — app sẽ tự xuất .webm thay thế.'}
            </span>
          </div>
        )}

        <div className="grid grid-cols-2 gap-2">
          <div className="studio-card p-3">
            <p className="text-[11px] text-[#6b7280]">Độ phân giải</p>
            <p className="text-sm font-mono tabular-nums font-semibold text-[#111827] mt-0.5">
              {dims.width}×{dims.height}
            </p>
          </div>
          <div className="studio-card p-3">
            <p className="text-[11px] text-[#6b7280]">Khung hình</p>
            <p className="text-sm font-mono tabular-nums font-semibold text-[#2563eb] mt-0.5">
              {project.aspectRatio} · 24fps
            </p>
          </div>
          <div className="studio-card p-3">
            <p className="text-[11px] text-[#6b7280]">Tổng thời lượng</p>
            <p className="text-sm font-mono tabular-nums font-semibold text-[#111827] mt-0.5">
              {totalSec.toFixed(1)}s
            </p>
          </div>
          <div className="studio-card p-3">
            <p className="text-[11px] text-[#6b7280]">Số cảnh</p>
            <p className="text-sm font-mono tabular-nums font-semibold text-[#111827] mt-0.5">
              {project.scenes.length} cảnh
            </p>
          </div>
        </div>

        {/* Checklist */}
        <div className="rounded-lg bg-white border border-[#e5e7eb] p-3 space-y-2 text-xs">
          <div className="flex items-center gap-2">
            {project.scenes.length > 0 ? (
              <CheckCircle2 className="w-4 h-4 text-[#16a34a] shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#e11d48] shrink-0" />
            )}
            <span className="text-[#111827] font-medium">Kịch bản: {project.scenes.length} cảnh</span>
          </div>
          <div className="flex items-center gap-2">
            {visualCount === project.scenes.length && visualCount > 0 ? (
              <CheckCircle2 className="w-4 h-4 text-[#16a34a] shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#d97706] shrink-0" />
            )}
            <span className="text-[#4b5563]">
              Hình / SVG: {visualCount}/{project.scenes.length} cảnh
            </span>
          </div>
          <div className="flex items-center gap-2">
            {voiceCount === project.scenes.length && voiceCount > 0 ? (
              <CheckCircle2 className="w-4 h-4 text-[#16a34a] shrink-0" />
            ) : (
              <AlertCircle className="w-4 h-4 text-[#d97706] shrink-0" />
            )}
            <span className="text-[#4b5563]">
              Giọng đọc: {voiceCount}/{project.scenes.length} cảnh
            </span>
          </div>
        </div>

        {(isExporting || exportStatus) && (
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs">
              <span className="text-[#4b5563] truncate">{exportStatus}</span>
              <span className="font-mono tabular-nums font-semibold text-[#2563eb]">{exportPct}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-[#e5e7eb] overflow-hidden">
              <div
                className="h-full bg-[#2563eb] transition-all duration-150"
                style={{ width: `${exportPct}%` }}
              />
            </div>
          </div>
        )}

        {!isExporting ? (
          <button
            disabled={project.scenes.length === 0}
            onClick={() => onStartExport(format)}
            className="studio-btn-primary w-full py-2.5 text-xs flex items-center justify-center gap-2 cursor-pointer"
          >
            <Download className="w-4 h-4" /> Xuất Video ({format === 'mp4' ? '.mp4' : '.webm'})
          </button>
        ) : (
          <button
            onClick={onCancelExport}
            className="w-full py-2.5 rounded-lg bg-[#e11d48] text-white text-xs font-semibold flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <X className="w-4 h-4" /> Hủy xuất video
          </button>
        )}
      </div>
    </div>
  );
}

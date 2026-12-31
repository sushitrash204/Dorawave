'use client';

import { useMemo, useRef, useState } from 'react';
import { AlertTriangle, ChevronDown, ChevronUp, Code2, Upload } from 'lucide-react';
import { ensureMangaSharedDefs } from '@/lib/mangaTextures';
import { analyzeReferenceSvg } from '@/lib/svgRaster';
import {
  ART_STYLE_PRESETS,
  getArtStylePreset,
  getVideoColorPalette,
  type SceneItem,
  type StoryProject,
} from '@/types/project';

interface ReferenceSvgBoxProps {
  project: StoryProject;
  selectedScene?: SceneItem | null;
  defaultOpen?: boolean;
  onUpdateProject: (updater: (prev: StoryProject) => StoryProject) => void;
  onNotify: (msg: string, type?: 'ok' | 'err') => void;
}

export default function ReferenceSvgBox({
  project,
  selectedScene,
  defaultOpen = true,
  onUpdateProject,
  onNotify,
}: ReferenceSvgBoxProps) {
  const [open, setOpen] = useState(defaultOpen);
  const uploadRef = useRef<HTMLInputElement | null>(null);
  const hasValidSvg = Boolean(project.referenceSvg?.includes('<svg'));
  const artStyle = getArtStylePreset(project.artStyleId);
  const activePalette = getVideoColorPalette(project.colorPaletteId);
  const analysis = useMemo(
    () => analyzeReferenceSvg(project.referenceSvg, project.aspectRatio, artStyle.isDark, project.artStyleId),
    [project.referenceSvg, project.aspectRatio, artStyle.isDark, project.artStyleId]
  );
  const paletteConflict = useMemo(() => {
    if (!analysis.valid || analysis.dominantTone === 'unknown') return false;
    const hex = (activePalette.bgColor || '#0b0c0e').replace('#', '');
    if (hex.length !== 6) return false;
    const lum =
      (0.299 * parseInt(hex.slice(0, 2), 16) +
        0.587 * parseInt(hex.slice(2, 4), 16) +
        0.114 * parseInt(hex.slice(4, 6), 16)) /
      255;
    const palTone = lum < 0.38 ? 'dark' : lum > 0.62 ? 'light' : 'mixed';
    return palTone !== 'mixed' && palTone !== analysis.dominantTone;
  }, [analysis.valid, analysis.dominantTone, activePalette.bgColor]);
  const stalePresetBible = useMemo(() => {
    const trimmed = (project.styleBible || '').trim();
    if (!trimmed || project.artStyleId !== 'custom') return false;
    return ART_STYLE_PRESETS.some(
      (st) => st.id !== 'custom' && st.defaultStyleBible.trim() === trimmed
    );
  }, [project.styleBible, project.artStyleId]);
  const autoHarvestedCount =
    Object.values(project.svgAssets?.characters || {}).filter((a) => !a.pinned).length +
    Object.values(project.svgAssets?.locations || {}).filter((a) => !a.pinned).length +
    Object.values(project.svgAssets?.props || {}).filter((a) => !a.pinned).length;

  const handleUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (!text.includes('<svg')) {
        onNotify('File không chứa thẻ <svg>.', 'err');
        return;
      }
      onUpdateProject((p) => ({ ...p, referenceSvg: text.trim() }));
      setOpen(true);
      onNotify(`Đã nạp SVG mẫu tham chiếu (${Math.round(text.length / 100) / 10}k ký tự).`);
    } catch {
      onNotify('Không đọc được file SVG.', 'err');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div className="rounded-lg border border-[#e5e7eb] bg-[#f8f9fb] overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-semibold text-[#111827] hover:bg-[#f1f3f6] cursor-pointer"
      >
        <span className="flex items-center gap-1.5 min-w-0 truncate">
          <Code2 className="w-3.5 h-3.5 text-[#2563eb] shrink-0" />
          SVG mẫu tham chiếu (Style Format)
          {hasValidSvg && (
            <span className="px-1.5 py-0.5 rounded bg-[#dcfce7] text-[#15803d] text-[9px] font-semibold">
              Đã có · {(analysis.compactCharCount / 1000).toFixed(1)}k
            </span>
          )}
        </span>
        {open ? (
          <ChevronUp className="w-3.5 h-3.5 text-[#6b7280] shrink-0" />
        ) : (
          <ChevronDown className="w-3.5 h-3.5 text-[#6b7280] shrink-0" />
        )}
      </button>

      {open && (
        <div className="p-2.5 border-t border-[#e5e7eb] bg-white space-y-2">
          <div className="flex items-start gap-2">
            {hasValidSvg ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(
                  ensureMangaSharedDefs(project.referenceSvg || '')
                )}`}
                alt="Reference SVG"
                className="w-14 h-20 rounded border border-[#e5e7eb] object-cover bg-[#111318] shrink-0"
              />
            ) : null}
            <textarea
              value={project.referenceSvg || ''}
              onChange={(e) =>
                onUpdateProject((p) => ({ ...p, referenceSvg: e.target.value }))
              }
              rows={4}
              placeholder="Dán mã <svg>...</svg> mẫu tại đây để AI bám theo đúng style nét vẽ, màu sắc, shading & cấu trúc layer..."
              className="studio-input flex-1 min-w-0 px-2 py-1.5 text-[10px] font-mono resize-y"
            />
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <input
              ref={uploadRef}
              type="file"
              accept=".svg,image/svg+xml"
              onChange={handleUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => uploadRef.current?.click()}
              className="studio-btn-secondary px-2 py-1 text-[10px] flex items-center gap-1 cursor-pointer"
            >
              <Upload className="w-3 h-3" /> Tải .svg
            </button>
            {selectedScene?.svgCode && (
              <button
                type="button"
                onClick={() => {
                  onUpdateProject((p) => ({
                    ...p,
                    referenceSvg: selectedScene.svgCode,
                  }));
                  onNotify(`Đã lấy SVG của "${selectedScene.title}" làm mẫu tham chiếu.`);
                }}
                className="studio-btn-secondary px-2 py-1 text-[10px] cursor-pointer"
              >
                Lấy từ cảnh này
              </button>
            )}
            {project.referenceSvg && (
              <button
                type="button"
                onClick={() => onUpdateProject((p) => ({ ...p, referenceSvg: '' }))}
                className="px-2 py-1 rounded border border-[#fecdd3] text-[#e11d48] text-[10px] hover:bg-[#fff1f2] cursor-pointer ml-auto"
              >
                Xóa mẫu
              </button>
            )}
          </div>

          {analysis.valid &&
            (analysis.ratioMismatch ||
              analysis.styleConflict ||
              paletteConflict ||
              stalePresetBible ||
              analysis.hasFilter ||
              analysis.truncatedAtDefault ||
              autoHarvestedCount > 0) && (
              <div className="rounded-md bg-[#fffbeb] border border-[#fde68a] px-2 py-1.5 text-[10px] text-[#b45309] space-y-1">
                {analysis.ratioMismatch && analysis.suggestedRatio && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1 min-w-0">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      Mẫu {analysis.viewBox || analysis.suggestedRatio} ({analysis.suggestedRatio}) ≠ dự án {project.aspectRatio}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const target = analysis.suggestedRatio!;
                        onUpdateProject((p) => ({ ...p, aspectRatio: target }));
                        onNotify(`Đã đổi tỷ lệ dự án sang ${target} cho khớp mẫu.`);
                      }}
                      className="px-1.5 py-0.5 rounded bg-white border border-[#fcd34d] text-[#92400e] font-semibold shrink-0 cursor-pointer"
                    >
                      Đổi {analysis.suggestedRatio}
                    </button>
                  </div>
                )}
                {(analysis.styleConflict || stalePresetBible || paletteConflict) && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="flex items-center gap-1 min-w-0">
                      <AlertTriangle className="w-3 h-3 shrink-0" />
                      {analysis.styleConflict
                        ? `Mẫu tông ${analysis.dominantTone === 'dark' ? 'tối' : 'sáng'} ≠ style "${artStyle.name}"`
                        : stalePresetBible
                        ? 'Ô Khóa thiết kế còn dính mô tả preset cũ trái với mẫu'
                        : `Bảng màu "${activePalette.name}" lệch tông với mẫu (${analysis.dominantTone === 'dark' ? 'tối' : 'sáng'})`}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        const targetPal = getVideoColorPalette(
                          analysis.dominantTone === 'dark' ? 'neon-violet' : 'sunny-comedy'
                        );
                        onUpdateProject((p) => ({
                          ...p,
                          artStyleId: 'custom',
                          styleBible: ART_STYLE_PRESETS.some(
                            (st) => st.id !== 'custom' && st.defaultStyleBible.trim() === (p.styleBible || '').trim()
                          )
                            ? ''
                            : p.styleBible,
                          colorPaletteId: targetPal.id,
                          subtitleColor: targetPal.subtitleColor,
                          subtitleHighlightColor: targetPal.subtitleHighlightColor,
                          subtitleStrokeColor: targetPal.subtitleStrokeColor,
                          subtitleBgColor: targetPal.subtitleBgColor,
                        }));
                        onNotify(`Đã đồng bộ sang "Custom" + bảng màu "${targetPal.name}" & dọn Style Bible cũ.`);
                      }}
                      className="px-1.5 py-0.5 rounded bg-white border border-[#fcd34d] text-[#92400e] font-semibold shrink-0 cursor-pointer"
                    >
                      Đồng bộ theo mẫu
                    </button>
                  </div>
                )}
                {autoHarvestedCount > 0 && (
                  <div className="flex items-center justify-between gap-2">
                    <span className="opacity-95 min-w-0">
                      Đang lưu {autoHarvestedCount} mẫu tự khóa từ cảnh cũ (có thể làm cảnh sau lệch khỏi SVG mẫu)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        onUpdateProject((p) => {
                          if (!p.svgAssets) return p;
                          const keepPinned = (rec?: Record<string, { pinned?: boolean } & Record<string, unknown>>) => {
                            if (!rec) return undefined;
                            const entries = Object.entries(rec).filter(([, v]) => Boolean(v.pinned));
                            return entries.length > 0 ? Object.fromEntries(entries) : undefined;
                          };
                          return {
                            ...p,
                            svgAssets: {
                              ...p.svgAssets,
                              characters: keepPinned(p.svgAssets.characters as never) as typeof p.svgAssets.characters,
                              locations: keepPinned(p.svgAssets.locations as never) as typeof p.svgAssets.locations,
                              props: keepPinned(p.svgAssets.props as never) as typeof p.svgAssets.props,
                            },
                          };
                        });
                        onNotify('Đã gỡ các mẫu SVG tự khóa cũ (giữ nguyên tên nhân vật/bối cảnh & mẫu đã Ghim).');
                      }}
                      className="px-1.5 py-0.5 rounded bg-white border border-[#fcd34d] text-[#92400e] font-semibold shrink-0 cursor-pointer"
                    >
                      Gỡ khóa cũ
                    </button>
                  </div>
                )}
                {analysis.hasFilter && (
                  <p className="opacity-90">
                    Lưu ý: mẫu có &lt;filter&gt; — bản vẽ mới sẽ giả lập glow/bóng bằng gradient &amp; opacity.
                  </p>
                )}
                {analysis.truncatedAtDefault && (
                  <p className="opacity-90">
                    Mẫu hơi dài ({(analysis.compactCharCount / 1000).toFixed(1)}k / 20k ký tự) — nên rút gọn phần thừa.
                  </p>
                )}
              </div>
            )}

          <p className="text-[10px] text-[#6b7280] leading-relaxed">
            Dùng chung giữa tab Kịch &amp; Hình/SVG: AI sẽ ưu tiên format &amp; tông màu của mẫu này khi vẽ SVG (tối đa 20k ký tự) và Gemini Decision chấm đối chiếu trực tiếp theo ảnh mẫu.
          </p>
        </div>
      )}
    </div>
  );
}

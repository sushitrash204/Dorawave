'use client';

import { useMemo, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Copy,
  Download,
  HardDrive,
  Layers,
  Mic,
  Moon,
  Plus,
  Search,
  Settings,
  Sparkles,
  Sun,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  getTotalDuration,
  type AspectRatio,
  type StoryProject,
} from '@/types/project';
import { ensureMangaSharedDefs } from '@/lib/mangaTextures';
import { DoraChay, DoraDungNghieng, DoraMatCang } from '@/components/DoraIllustrations';
import { AnywhereDoor } from '@/components/ComicAccents';

export type StarterTemplateId = 'comedy-short' | 'noir-short' | 'long-series' | 'blank';

interface HomeHubProps {
  projects: StoryProject[];
  activeProjectId: string;
  theme: 'dark' | 'light';
  onToggleTheme: () => void;
  onOpenProject: (id: string) => void;
  onCreateNew: () => void;
  onCreateFromTemplate: (templateId: StarterTemplateId) => void;
  onDuplicateProject: (project: StoryProject) => void;
  onExportBackup: (project: StoryProject) => void;
  onTriggerImportBackup: () => void;
  onDeleteProject: (id: string) => void;
  onOpenSettings: () => void;
}

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour >= 5 && hour < 12) return 'Chào buổi sáng';
  if (hour >= 12 && hour < 18) return 'Chào buổi chiều';
  return 'Chào buổi tối';
}

function formatDuration(sec: number): string {
  const s = Math.max(0, Math.floor(sec));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function formatRelativeDate(iso?: string): string {
  if (!iso) return 'Vừa cập nhật';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Vừa cập nhật';
  const diffMin = Math.floor((Date.now() - d.getTime()) / 60000);
  if (diffMin < 1) return 'Vừa xong';
  if (diffMin < 60) return `${diffMin} phút trước`;
  const diffHr = Math.floor(diffMin / 60);
  if (diffHr < 24) return `${diffHr} giờ trước`;
  return d.toLocaleDateString('vi-VN');
}

function ProjectThumb({
  project,
  isDark,
  fallbackIndex = 0,
}: {
  project: StoryProject;
  isDark: boolean;
  fallbackIndex?: number;
}) {
  const previewScene = useMemo(
    () => project.scenes.find((s) => Boolean(s.svgCode?.trim() || s.imageUrl)),
    [project.scenes]
  );

  const svgDataUrl = useMemo(() => {
    if (!previewScene?.svgCode) return '';
    try {
      const fullSvg = ensureMangaSharedDefs(previewScene.svgCode);
      return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(fullSvg)}`;
    } catch {
      return '';
    }
  }, [previewScene?.svgCode]);

  if (svgDataUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={svgDataUrl}
        alt={project.title}
        className="w-full h-full object-cover object-center group-hover:scale-[1.03] transition-transform duration-300"
      />
    );
  }

  if (previewScene?.imageUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={previewScene.imageUrl}
        alt={project.title}
        className="w-full h-full object-cover object-center group-hover:scale-[1.03] transition-transform duration-300"
      />
    );
  }

  return (
    <div
      className={`w-full h-full flex items-center justify-center ${
        isDark
          ? 'bg-gradient-to-br from-[#181d27] to-[#12151c]'
          : 'bg-gradient-to-br from-[#eef2f8] to-[#e4eaf3]'
      }`}
    >
      {fallbackIndex % 2 === 0 ? (
        <DoraDungNghieng className="h-28 w-auto opacity-85" />
      ) : (
        <DoraMatCang className="h-28 w-auto opacity-85" />
      )}
    </div>
  );
}

export default function HomeHub({
  projects,
  activeProjectId,
  theme,
  onToggleTheme,
  onOpenProject,
  onCreateNew,
  onCreateFromTemplate,
  onDuplicateProject,
  onExportBackup,
  onTriggerImportBackup,
  onDeleteProject,
  onOpenSettings,
}: HomeHubProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [ratioFilter, setRatioFilter] = useState<'all' | AspectRatio>('all');
  const [sortBy, setSortBy] = useState<'updated' | 'scenes'>('updated');
  const isDark = theme === 'dark';

  const featuredProject = useMemo(() => {
    const active = projects.find((p) => p.id === activeProjectId);
    return active || projects[0] || null;
  }, [projects, activeProjectId]);

  const totalScenes = useMemo(
    () => projects.reduce((sum, p) => sum + p.scenes.length, 0),
    [projects]
  );

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = projects.filter((p) => {
      if (ratioFilter !== 'all' && p.aspectRatio !== ratioFilter) return false;
      if (!q) return true;
      return (
        p.title.toLowerCase().includes(q) ||
        (p.styleBible || '').toLowerCase().includes(q)
      );
    });
    return [...list].sort((a, b) => {
      if (sortBy === 'scenes') return b.scenes.length - a.scenes.length;
      return String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
    });
  }, [projects, searchQuery, ratioFilter, sortBy]);

  return (
    <div
      className={`h-screen w-screen flex flex-col overflow-hidden manga-dark-bg ${
        isDark ? 'text-[#e2e6ee]' : 'text-[#111827]'
      }`}
    >
      {/* 1. CLEAN TOP NAVBAR (single unified bar, no duplicate sidebar) */}
      <header
        className={`h-14 shrink-0 border-b backdrop-blur-md z-30 ${
          isDark
            ? 'bg-[#161920]/90 border-[#262c38]'
            : 'bg-white/90 border-[#e5e7eb]'
        }`}
      >
        <div className="max-w-6xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-3">
          {/* Brand */}
          <div className="flex items-center gap-2.5 shrink-0">
            <span
              className={`w-8 h-8 rounded-full inline-flex items-center justify-center font-dora-display text-base ${
                isDark ? 'bg-[#3b82f6] text-white' : 'bg-[#18181b] text-white'
              }`}
            >
              D
            </span>
            <div className="leading-tight">
              <div className="flex items-center gap-1.5">
                <span className="text-sm font-bold tracking-wide">Dorawave</span>
                <span
                  className={`px-1.5 py-0.5 rounded text-[9px] font-mono font-semibold uppercase ${
                    isDark
                      ? 'bg-[#232936] text-[#93c5fd]'
                      : 'bg-[#eff6ff] text-[#1d4ed8]'
                  }`}
                >
                  Studio
                </span>
              </div>
            </div>
          </div>

          {/* Right Controls */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onToggleTheme}
              title={isDark ? 'Chuyển sang giao diện Sáng' : 'Chuyển sang giao diện Tối'}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                isDark
                  ? 'bg-[#1d212b] hover:bg-[#252b38] border-[#2d3444] text-[#c8d0de]'
                  : 'bg-[#f8f9fb] hover:bg-[#f1f3f6] border-[#e5e7eb] text-[#374151]'
              }`}
            >
              {isDark ? <Sun className="w-3.5 h-3.5 text-[#fbbf24]" /> : <Moon className="w-3.5 h-3.5" />}
              <span className="hidden sm:inline">{isDark ? 'Sáng' : 'Tối'}</span>
            </button>

            <button
              type="button"
              onClick={onOpenSettings}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                isDark
                  ? 'bg-[#1d212b] hover:bg-[#252b38] border-[#2d3444] text-[#c8d0de]'
                  : 'bg-[#f8f9fb] hover:bg-[#f1f3f6] border-[#e5e7eb] text-[#374151]'
              }`}
            >
              <Settings className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Cài đặt AI</span>
            </button>

            <button
              type="button"
              onClick={onTriggerImportBackup}
              className={`px-2.5 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition cursor-pointer ${
                isDark
                  ? 'bg-[#1d212b] hover:bg-[#252b38] border-[#2d3444] text-[#c8d0de]'
                  : 'bg-[#f8f9fb] hover:bg-[#f1f3f6] border-[#e5e7eb] text-[#374151]'
              }`}
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Nhập backup</span>
            </button>

            <button
              type="button"
              onClick={onCreateNew}
              className="px-3.5 py-1.5 rounded-lg bg-[#3b82f6] hover:bg-[#2563eb] text-white text-xs font-semibold flex items-center gap-1.5 transition cursor-pointer shadow-xs"
            >
              <Plus className="w-3.5 h-3.5 stroke-[2.4]" />
              <span>Dự án mới</span>
            </button>
          </div>
        </div>
      </header>

      {/* 2. MAIN CONTENT (clean centered max-w-6xl, spacious breathing room) */}
      <div className="flex-1 overflow-y-auto">
        <main className="max-w-6xl mx-auto px-4 sm:px-6 py-7 space-y-8 pb-16">
          {/* HERO CARD: Balanced, refined Dorawave identity with Anywhere Door + DoraChay */}
          <section
            className={`rounded-2xl border overflow-hidden grid grid-cols-1 md:grid-cols-12 ${
              isDark
                ? 'bg-[#161a22] border-[#282f3d]'
                : 'bg-white border-[#e5e7eb] shadow-xs'
            }`}
          >
            {/* Left Copy & CTA */}
            <div className="md:col-span-7 p-6 sm:p-8 flex flex-col justify-between gap-5">
              <div className="space-y-3">
                <div className="inline-flex items-center gap-2">
                  <span
                    className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium border ${
                      isDark
                        ? 'bg-[#e6529a]/15 border-[#e6529a]/35 text-[#f48ec1]'
                        : 'bg-[#fdf2f8] border-[#fbcfe8] text-[#be185d]'
                    }`}
                  >
                    {getGreeting()} · Dorawave Studio
                  </span>
                </div>

                <h1
                  className={`font-dora-display italic text-3xl sm:text-4xl lg:text-[42px] leading-[1.08] tracking-wide ${
                    isDark ? 'text-[#eef1f6]' : 'text-[#111827]'
                  }`}
                >
                  Cánh cửa thần kì nè Nobita!
                </h1>

                <p
                  className={`text-sm leading-relaxed max-w-lg ${
                    isDark ? 'text-[#9ca6b8]' : 'text-[#4b5563]'
                  }`}
                >
                  Dựng phim truyện tranh Motion Comic từ kịch bản tới MP4: khóa cứng nhân vật &amp; bối cảnh, lồng giọng đồng nhất và lưu trực tiếp trên ổ cứng.
                </p>
              </div>

              <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  {featuredProject ? (
                    <button
                      type="button"
                      onClick={() => onOpenProject(featuredProject.id)}
                      className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-[#3b82f6] hover:bg-[#2563eb] text-white text-xs sm:text-sm font-semibold transition cursor-pointer shadow-xs"
                    >
                      <span>
                        Tiếp tục “{featuredProject.title.slice(0, 24)}
                        {featuredProject.title.length > 24 ? '…' : ''}”
                      </span>
                      <ArrowRight className="w-4 h-4" />
                    </button>
                  ) : null}
                  <button
                    type="button"
                    onClick={onCreateNew}
                    className={`inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl border text-xs sm:text-sm font-medium transition cursor-pointer ${
                      isDark
                        ? 'bg-[#1e232e] hover:bg-[#262c3a] border-[#303849] text-[#d7dce6]'
                        : 'bg-[#f8f9fb] hover:bg-[#f1f3f6] border-[#d1d5db] text-[#1f2937]'
                    }`}
                  >
                    <Plus className="w-4 h-4" />
                    <span>Tạo dự án mới</span>
                  </button>
                </div>

                {/* Quiet inline status bar (replaces cluttered stats boxes) */}
                <div
                  className={`flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-mono ${
                    isDark ? 'text-[#768094]' : 'text-[#6b7280]'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <HardDrive className="w-3.5 h-3.5 text-[#3b82f6]" />
                    Lưu ổ cứng ({projects.length} dự án)
                  </span>
                  <span>·</span>
                  <span>{totalScenes} cảnh tổng cộng</span>
                </div>
              </div>
            </div>

            {/* Right Illustration Stage: Anywhere Door + DoraChay */}
            <div
              className={`md:col-span-5 relative min-h-[220px] flex items-center justify-center px-6 py-4 overflow-hidden border-t md:border-t-0 md:border-l ${
                isDark
                  ? 'border-[#262c38] bg-[radial-gradient(circle_at_55%_50%,rgba(59,130,246,0.14),rgba(22,26,34,0.96)_72%)]'
                  : 'border-[#eef0f4] bg-[radial-gradient(circle_at_55%_50%,rgba(230,82,154,0.10),rgba(248,250,252,1)_72%)]'
              }`}
            >
              <div className="relative flex items-end justify-center">
                <AnywhereDoor className="w-36 sm:w-40 h-auto -mr-9 relative z-10 drop-shadow-[0_10px_20px_rgba(0,0,0,0.28)]" />
                <DoraChay className="w-32 sm:w-36 h-auto relative z-20 -mb-2 drop-shadow-[0_10px_18px_rgba(0,0,0,0.28)]" />
              </div>
            </div>
          </section>

          {/* 3. PROJECTS GALLERY (Main focus) */}
          <section className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-base sm:text-lg font-semibold">
                  Dự án của bạn{' '}
                  <span className={isDark ? 'text-[#768094] font-normal' : 'text-[#6b7280] font-normal'}>
                    ({filteredProjects.length})
                  </span>
                </h2>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <div className="relative">
                  <Search className="w-3.5 h-3.5 text-[#768094] absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Tìm dự án..."
                    className={`w-44 sm:w-52 pl-8 pr-3 py-1.5 rounded-lg border text-xs outline-none transition ${
                      isDark
                        ? 'bg-[#161a22] border-[#282f3d] focus:border-[#3b82f6] text-[#e2e6ee] placeholder:text-[#667085]'
                        : 'bg-white border-[#d1d5db] focus:border-[#2563eb] text-[#111827] placeholder:text-[#9ca3af]'
                    }`}
                  />
                </div>

                <div
                  className={`flex items-center rounded-lg border p-0.5 text-[11px] ${
                    isDark ? 'bg-[#161a22] border-[#282f3d]' : 'bg-[#f3f4f6] border-[#e5e7eb]'
                  }`}
                >
                  {(['all', '9:16', '16:9', '1:1'] as const).map((r) => (
                    <button
                      key={r}
                      type="button"
                      onClick={() => setRatioFilter(r)}
                      className={`px-2 py-1 rounded-md font-mono cursor-pointer transition ${
                        ratioFilter === r
                          ? isDark
                            ? 'bg-[#262d3d] text-[#eef1f6] font-semibold'
                            : 'bg-white text-[#111827] font-semibold shadow-2xs'
                          : isDark
                          ? 'text-[#8993a6] hover:text-[#e2e6ee]'
                          : 'text-[#6b7280] hover:text-[#111827]'
                      }`}
                    >
                      {r === 'all' ? 'Tất cả' : r}
                    </button>
                  ))}
                </div>

                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as 'updated' | 'scenes')}
                  className={`rounded-lg border px-2.5 py-1.5 text-[11px] outline-none cursor-pointer ${
                    isDark
                      ? 'bg-[#161a22] border-[#282f3d] text-[#d7dce6]'
                      : 'bg-white border-[#d1d5db] text-[#374151]'
                  }`}
                >
                  <option value="updated">Mới sửa</option>
                  <option value="scenes">Nhiều cảnh</option>
                </select>
              </div>
            </div>

            {filteredProjects.length === 0 ? (
              <div
                className={`rounded-2xl border p-10 text-center space-y-2 ${
                  isDark ? 'bg-[#161a22] border-[#282f3d]' : 'bg-white border-[#e5e7eb]'
                }`}
              >
                <p className={`text-sm ${isDark ? 'text-[#9ca6b8]' : 'text-[#6b7280]'}`}>
                  Không tìm thấy dự án nào khớp từ khóa.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setRatioFilter('all');
                  }}
                  className="text-xs text-[#3b82f6] hover:underline cursor-pointer"
                >
                  Xóa bộ lọc
                </button>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredProjects.map((p, idx) => {
                  const svgCount = p.scenes.filter((s) => Boolean(s.svgCode || s.imageUrl)).length;
                  const voiceCount = p.scenes.filter((s) => Boolean(s.audioUrl)).length;
                  const totalDur = getTotalDuration(p.scenes);
                  const isCurrent = p.id === featuredProject?.id;

                  return (
                    <div
                      key={p.id}
                      onClick={() => onOpenProject(p.id)}
                      className={`rounded-2xl border overflow-hidden flex flex-col cursor-pointer group transition-all ${
                        isDark
                          ? `bg-[#161a22] hover:bg-[#1a1f29] ${
                              isCurrent ? 'border-[#3b82f6]/70' : 'border-[#272d3a] hover:border-[#394256]'
                            }`
                          : `bg-white hover:shadow-md ${
                              isCurrent ? 'border-[#2563eb]' : 'border-[#e5e7eb] hover:border-[#cbd5e1]'
                            }`
                      }`}
                    >
                      {/* Thumbnail */}
                      <div
                        className={`relative h-44 overflow-hidden border-b ${
                          isDark ? 'bg-[#101218] border-[#242a36]' : 'bg-[#f3f4f6] border-[#eef0f4]'
                        }`}
                      >
                        <ProjectThumb project={p} isDark={isDark} fallbackIndex={idx} />
                        <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent pointer-events-none" />

                        <div className="absolute top-3 left-3 flex items-center gap-1.5">
                          <span className="px-2 py-0.5 rounded-md bg-black/65 backdrop-blur-xs text-[10px] font-mono text-white/90">
                            {p.aspectRatio}
                          </span>
                          {isCurrent && (
                            <span className="px-2 py-0.5 rounded-md bg-[#3b82f6] text-[10px] font-semibold text-white">
                              Gần nhất
                            </span>
                          )}
                        </div>

                        <div className="absolute bottom-2.5 left-3 right-3 flex items-center justify-between text-[11px] font-mono text-white/90">
                          <span className="inline-flex items-center gap-1">
                            <Layers className="w-3 h-3 opacity-80" />
                            {p.scenes.length} cảnh
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3 opacity-80" />
                            {formatDuration(totalDur)}
                          </span>
                        </div>
                      </div>

                      {/* Card Details */}
                      <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                        <div className="space-y-1">
                          <h3 className="text-sm font-semibold truncate group-hover:text-[#3b82f6] transition">
                            {p.title}
                          </h3>
                          <p className={`text-[11px] ${isDark ? 'text-[#768094]' : 'text-[#6b7280]'}`}>
                            Cập nhật {formatRelativeDate(p.updatedAt)}
                          </p>
                        </div>

                        <div
                          className={`pt-3 border-t flex items-center justify-between gap-2 ${
                            isDark ? 'border-[#232936]' : 'border-[#f1f3f6]'
                          }`}
                        >
                          <div
                            className={`flex items-center gap-3 text-[11px] font-mono ${
                              isDark ? 'text-[#9ca6b8]' : 'text-[#4b5563]'
                            }`}
                          >
                            <span>
                              SVG <strong className={isDark ? 'text-[#e2e6ee]' : 'text-[#111827]'}>{svgCount}/{p.scenes.length}</strong>
                            </span>
                            <span className="inline-flex items-center gap-1">
                              <Mic className="w-3 h-3 opacity-70" />
                              <strong className={isDark ? 'text-[#e2e6ee]' : 'text-[#111827]'}>{voiceCount}/{p.scenes.length}</strong>
                            </span>
                          </div>

                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onExportBackup(p);
                              }}
                              className={`p-1.5 rounded-md transition cursor-pointer ${
                                isDark
                                  ? 'text-[#8993a6] hover:text-white hover:bg-[#262d3d]'
                                  : 'text-[#6b7280] hover:text-[#111827] hover:bg-[#f3f4f6]'
                              }`}
                              title="Tải backup (.json)"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onDuplicateProject(p);
                              }}
                              className={`p-1.5 rounded-md transition cursor-pointer ${
                                isDark
                                  ? 'text-[#8993a6] hover:text-white hover:bg-[#262d3d]'
                                  : 'text-[#6b7280] hover:text-[#111827] hover:bg-[#f3f4f6]'
                              }`}
                              title="Nhân bản dự án"
                            >
                              <Copy className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                if (
                                  typeof window !== 'undefined' &&
                                  window.confirm(`Xóa dự án "${p.title}" khỏi ổ cứng?`)
                                ) {
                                  onDeleteProject(p.id);
                                }
                              }}
                              className={`p-1.5 rounded-md transition cursor-pointer ${
                                isDark
                                  ? 'text-[#8993a6] hover:text-[#fb7185] hover:bg-[#2b1d24]'
                                  : 'text-[#6b7280] hover:text-[#e11d48] hover:bg-[#fff1f2]'
                              }`}
                              title="Xóa dự án"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* 4. COMPACT QUICK START TEMPLATES */}
          <section className="space-y-3">
            <h2
              className={`text-sm font-semibold flex items-center gap-1.5 ${
                isDark ? 'text-[#a5aebf]' : 'text-[#4b5563]'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5 text-[#3b82f6]" />
              Khởi tạo nhanh
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {[
                {
                  id: 'comedy-short' as StarterTemplateId,
                  title: 'Truyện cười sáng màu',
                  desc: 'Flat comic vui tươi, nền sáng ban ngày & Edge TTS.',
                },
                {
                  id: 'noir-short' as StarterTemplateId,
                  title: 'Truyện ngắn Ink-Noir',
                  desc: 'Sẵn cấu trúc Cast & bối cảnh cố định (9:16).',
                },
                {
                  id: 'long-series' as StarterTemplateId,
                  title: 'Series dài nhiều chương',
                  desc: 'Bật sẵn Edge TTS đều giọng & khóa cứng nhân vật.',
                },
                {
                  id: 'blank' as StarterTemplateId,
                  title: 'Dự án trống',
                  desc: 'Tự nhập kịch bản, dán JSON hoặc tạo từng cảnh.',
                },
              ].map((tpl) => (
                <button
                  key={tpl.id}
                  type="button"
                  onClick={() => onCreateFromTemplate(tpl.id)}
                  className={`rounded-xl border p-4 text-left flex items-center justify-between gap-3 transition cursor-pointer group ${
                    isDark
                      ? 'bg-[#161a22] hover:bg-[#1b202b] border-[#272d3a] hover:border-[#394256]'
                      : 'bg-white hover:bg-[#f8f9fb] border-[#e5e7eb] hover:border-[#cbd5e1]'
                  }`}
                >
                  <div className="min-w-0">
                    <p className="text-xs font-semibold group-hover:text-[#3b82f6] transition">
                      {tpl.title}
                    </p>
                    <p className={`text-[11px] mt-0.5 line-clamp-1 ${isDark ? 'text-[#768094]' : 'text-[#6b7280]'}`}>
                      {tpl.desc}
                    </p>
                  </div>
                  <ArrowRight
                    className={`w-4 h-4 shrink-0 transition ${
                      isDark ? 'text-[#667085] group-hover:text-[#3b82f6]' : 'text-[#9ca3af] group-hover:text-[#2563eb]'
                    }`}
                  />
                </button>
              ))}
            </div>
          </section>
        </main>
      </div>
    </div>
  );
}

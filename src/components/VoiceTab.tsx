'use client';

import { useState, useRef } from 'react';
import { Mic, Loader2, Play, Square, Music, Sparkles, CheckCircle2, Trash2, Upload } from 'lucide-react';
import {
  VOICE_OPTIONS,
  type SceneItem,
  type StoryProject,
  type TtsModel,
  type VoiceName,
} from '@/types/project';

interface VoiceTabProps {
  project: StoryProject;
  selectedScene: SceneItem | null;
  selectedSceneIndex: number;
  customApiKey: string;
  onUpdateProject: (updater: (prev: StoryProject) => StoryProject) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
}

export default function VoiceTab({
  project,
  selectedScene,
  selectedSceneIndex,
  customApiKey,
  onUpdateProject,
  onNotify,
}: VoiceTabProps) {
  const [busyId, setBusyId] = useState<string | null>(null);
  const [batchLoading, setBatchLoading] = useState(false);
  const [batchProgress, setBatchProgress] = useState('');
  const [playingId, setPlayingId] = useState<string | null>(null);
  const previewRef = useRef<HTMLAudioElement | null>(null);
  const bgmInputRef = useRef<HTMLInputElement | null>(null);
  const voiceFileInputRef = useRef<HTMLInputElement | null>(null);

  const generateForScene = async (scene: SceneItem) => {
    if (!scene.narration.trim()) {
      onNotify(`Cảnh "${scene.title}" chưa có lời đọc.`, 'err');
      return;
    }
    setBusyId(scene.id);
    onUpdateProject((p) => ({
      ...p,
      scenes: p.scenes.map((s) =>
        s.id === scene.id ? { ...s, status: 'generating', errorMessage: undefined } : s
      ),
    }));
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (customApiKey) headers['x-gemini-api-key'] = customApiKey;
      const endpoint =
        project.ttsModel === 'edge-tts'
          ? '/api/edge-tts'
          : project.ttsModel.toLowerCase().includes('live')
          ? '/api/live-tts'
          : '/api/tts';
      const rateVal = typeof project.voiceRate === 'number' ? Math.round(project.voiceRate) : -6;
      const edgeRate = `${rateVal >= 0 ? '+' : ''}${rateVal}%`;
      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          text: scene.narration,
          voiceName: project.voiceName,
          voiceStyle: project.voiceStyle || '',
          model: project.ttsModel,
          rate: edgeRate,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Lỗi tạo giọng đọc.');

      onUpdateProject((p) => ({
        ...p,
        scenes: p.scenes.map((s) =>
          s.id === scene.id
            ? {
                ...s,
                audioUrl: data.audioDataUrl,
                audioDurationSec: data.durationSec,
                durationSec: data.durationSec,
                status: 'ready',
              }
            : s
        ),
      }));
      onNotify(`Đã tạo giọng "${data.voiceName}" cho "${scene.title}" (${data.durationSec}s).`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Lỗi TTS.';
      onUpdateProject((p) => ({
        ...p,
        scenes: p.scenes.map((s) =>
          s.id === scene.id ? { ...s, status: 'error', errorMessage: msg } : s
        ),
      }));
      onNotify(msg, 'err');
    } finally {
      setBusyId(null);
    }
  };

  const generateAll = async () => {
    const targets = project.scenes.filter((s) => s.narration.trim());
    if (targets.length === 0) {
      onNotify('Chưa có cảnh nào có lời đọc.', 'err');
      return;
    }
    setBatchLoading(true);
    setBatchProgress('');

    const isLive = project.ttsModel.toLowerCase().includes('live');
    if (!isLive) {
      for (let i = 0; i < targets.length; i++) {
        setBatchProgress(`Đang tạo giọng ${i + 1}/${targets.length}...`);
        await generateForScene(targets[i]);
        if (project.ttsModel === 'edge-tts' && i < targets.length - 1) {
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
      setBatchLoading(false);
      setBatchProgress('');
      return;
    }

    // Multi-turn single-WebSocket sessions (6 scenes per session) for consistent Gemini 4 Live voice!
    const sessionSize = 6;
    const totalSessions = Math.ceil(targets.length / sessionSize);
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (customApiKey) headers['x-gemini-api-key'] = customApiKey;
    let okCount = 0;

    for (let si = 0; si < totalSessions; si++) {
      const chunk = targets.slice(si * sessionSize, (si + 1) * sessionSize);
      const startNo = si * sessionSize + 1;
      const endNo = startNo + chunk.length - 1;
      setBatchProgress(`Phiên Live ${si + 1}/${totalSessions} (cảnh #${startNo}–#${endNo})...`);

      const idSet = new Set(chunk.map((s) => s.id));
      onUpdateProject((p) => ({
        ...p,
        scenes: p.scenes.map((s) =>
          idSet.has(s.id) ? { ...s, status: 'generating', errorMessage: undefined } : s
        ),
      }));

      try {
        const res = await fetch('/api/live-tts', {
          method: 'POST',
          headers,
          body: JSON.stringify({
            voiceName: project.voiceName,
            voiceStyle: project.voiceStyle || '',
            model: project.ttsModel,
            items: chunk.map((s) => ({ id: s.id, text: s.narration })),
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Lỗi phiên Live TTS.');

        const results = Array.isArray(data.results) ? data.results : [];
        const byId = new Map<
          string,
          { ok: boolean; audioDataUrl?: string; durationSec?: number; error?: string }
        >(
          results.map(
            (r: { id: string; ok: boolean; audioDataUrl?: string; durationSec?: number; error?: string }) => [r.id, r]
          )
        );

        onUpdateProject((p) => ({
          ...p,
          scenes: p.scenes.map((s) => {
            const hit = byId.get(s.id);
            if (!hit) return s;
            if (hit.ok && hit.audioDataUrl) {
              okCount++;
              return {
                ...s,
                audioUrl: hit.audioDataUrl,
                audioDurationSec: hit.durationSec,
                durationSec: hit.durationSec || s.durationSec,
                status: 'ready',
                errorMessage: undefined,
              };
            }
            return { ...s, status: 'error', errorMessage: hit.error || 'Chưa nhận được âm thanh.' };
          }),
        }));

        // Retry any single missed scene individually
        for (const sc of chunk) {
          const hit = byId.get(sc.id);
          if (!hit || !hit.ok || !hit.audioDataUrl) {
            await generateForScene(sc);
          }
        }
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Lỗi phiên Live TTS.';
        onUpdateProject((p) => ({
          ...p,
          scenes: p.scenes.map((s) =>
            idSet.has(s.id) ? { ...s, status: 'error', errorMessage: msg } : s
          ),
        }));
        onNotify(msg, 'err');
      }
    }

    setBatchLoading(false);
    setBatchProgress('');
    onNotify(`Hoàn tất ${okCount}/${targets.length} cảnh (Live multi-turn).`);
  };

  const handleClearAllVoices = () => {
    const voicedCount = project.scenes.filter((s) => Boolean(s.audioUrl)).length;
    if (voicedCount === 0) return;
    if (typeof window !== 'undefined' && !window.confirm(`Xóa toàn bộ giọng đọc của ${voicedCount} cảnh để tạo lại từ đầu?`)) {
      return;
    }
    previewRef.current?.pause();
    setPlayingId(null);
    onUpdateProject((p) => ({
      ...p,
      scenes: p.scenes.map((s) => ({
        ...s,
        audioUrl: undefined,
        audioDurationSec: undefined,
      })),
    }));
    onNotify(`Đã xóa giọng đọc của ${voicedCount} cảnh.`);
  };

  const togglePlay = (scene: SceneItem) => {
    if (playingId === scene.id) {
      previewRef.current?.pause();
      setPlayingId(null);
      return;
    }
    if (!scene.audioUrl) return;
    previewRef.current?.pause();
    const audio = new Audio(scene.audioUrl);
    audio.volume = project.voiceVolume;
    audio.onended = () => setPlayingId(null);
    audio.play().catch(() => setPlayingId(null));
    previewRef.current = audio;
    setPlayingId(scene.id);
  };

  const handleSceneVoiceUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !selectedScene) return;
    const targetId = selectedScene.id;
    const targetTitle = selectedScene.title;

    const applyAudio = (url: string) => {
      const probe = new Audio(url);
      const commit = (dur?: number) => {
        const cleanDur =
          dur && Number.isFinite(dur) && dur > 0.2
            ? Math.round(dur * 100) / 100
            : selectedScene.audioDurationSec || selectedScene.durationSec || 5;
        onUpdateProject((p) => ({
          ...p,
          scenes: p.scenes.map((s) =>
            s.id === targetId
              ? {
                  ...s,
                  audioUrl: url,
                  audioDurationSec: cleanDur,
                  durationSec: cleanDur,
                  status: 'ready',
                  errorMessage: undefined,
                }
              : s
          ),
        }));
        onNotify(`Đã chèn giọng "${file.name}" cho "${targetTitle}" (${cleanDur}s).`);
      };
      probe.addEventListener('loadedmetadata', () => commit(probe.duration), { once: true });
      probe.addEventListener('error', () => commit(), { once: true });
      probe.load();
    };

    // Persist small/medium audio files as data URL; fall back to blob URL for larger clips
    if (file.size <= 4 * 1024 * 1024) {
      const reader = new FileReader();
      reader.onload = () => {
        if (typeof reader.result === 'string') applyAudio(reader.result);
      };
      reader.onerror = () => applyAudio(URL.createObjectURL(file));
      reader.readAsDataURL(file);
    } else {
      applyAudio(URL.createObjectURL(file));
    }
    e.target.value = '';
  };

  const handleClearSceneVoice = (scene: SceneItem) => {
    if (playingId === scene.id) {
      previewRef.current?.pause();
      setPlayingId(null);
    }
    onUpdateProject((p) => ({
      ...p,
      scenes: p.scenes.map((s) =>
        s.id === scene.id ? { ...s, audioUrl: undefined, audioDurationSec: undefined } : s
      ),
    }));
    onNotify(`Đã gỡ giọng đọc khỏi "${scene.title}".`);
  };

  const handleBgmUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    onUpdateProject((p) => ({ ...p, bgmUrl: url, bgmName: file.name }));
    onNotify(`Đã gắn nhạc nền: ${file.name}`);
    e.target.value = '';
  };

  return (
    <div className="space-y-4">
      {/* 1. Selected Scene Voice Action */}
      {selectedScene ? (
        <div className="studio-panel p-3.5 space-y-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-semibold text-[#111827]">
              Giọng đọc · Cảnh #{String(selectedSceneIndex + 1).padStart(2, '0')}
            </span>
            {selectedScene.audioUrl ? (
              <span className="text-[11px] font-mono tabular-nums font-medium text-[#15803d] flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" />
                {(selectedScene.audioDurationSec || selectedScene.durationSec).toFixed(1)}s
              </span>
            ) : (
              <span className="text-[11px] text-[#6b7280]">Chưa tạo</span>
            )}
          </div>

          <div className="space-y-1">
            <label className="text-[11px] font-medium text-[#4b5563]">
              Lời đọc cảnh này (sửa trực tiếp rồi bấm tạo lại)
            </label>
            <textarea
              value={selectedScene.narration}
              onChange={(e) =>
                onUpdateProject((p) => ({
                  ...p,
                  scenes: p.scenes.map((s) =>
                    s.id === selectedScene.id ? { ...s, narration: e.target.value } : s
                  ),
                }))
              }
              rows={3}
              placeholder="Nhập lời đọc nguyên văn cho cảnh này..."
              className="studio-input w-full px-2.5 py-2 text-xs leading-relaxed resize-y"
            />
          </div>

          <input
            ref={voiceFileInputRef}
            type="file"
            accept="audio/*"
            onChange={handleSceneVoiceUpload}
            className="hidden"
          />

          <div className="flex items-center gap-2">
            <button
              disabled={busyId === selectedScene.id || batchLoading}
              onClick={() => generateForScene(selectedScene)}
              className="studio-btn-primary flex-1 py-2 text-xs flex items-center justify-center gap-1.5 cursor-pointer"
            >
              {busyId === selectedScene.id ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Mic className="w-3.5 h-3.5" />
              )}
              {selectedScene.audioUrl ? 'Tạo lại giọng cảnh này' : 'Tạo giọng cảnh này'}
            </button>

            {selectedScene.audioUrl && (
              <>
                <button
                  type="button"
                  onClick={() => togglePlay(selectedScene)}
                  className="studio-btn-secondary px-3 py-2 text-xs flex items-center gap-1 cursor-pointer"
                  title="Nghe thử"
                >
                  {playingId === selectedScene.id ? (
                    <Square className="w-3.5 h-3.5" />
                  ) : (
                    <Play className="w-3.5 h-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => handleClearSceneVoice(selectedScene)}
                  className="studio-btn-secondary px-2.5 py-2 text-xs text-[#be123c] hover:bg-[#fff1f2] flex items-center cursor-pointer"
                  title="Xóa giọng cảnh này"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            onClick={() => voiceFileInputRef.current?.click()}
            className="studio-btn-secondary w-full py-1.5 text-xs flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Upload className="w-3.5 h-3.5 text-[#2563eb]" />
            {selectedScene.audioUrl ? 'Chèn / thay file giọng đọc khác' : 'Chèn file giọng đọc có sẵn'}
          </button>

          <button
            disabled={batchLoading || busyId !== null || project.scenes.length === 0}
            onClick={generateAll}
            className="studio-btn-secondary w-full py-2 text-xs flex items-center justify-center gap-1.5 cursor-pointer"
          >
            {batchLoading ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5 text-[#2563eb]" />}
            {batchLoading && batchProgress
              ? batchProgress
              : `Tạo giọng cho toàn bộ ${project.scenes.length} cảnh${
                  project.ttsModel.toLowerCase().includes('live') ? ' (Live gộp phiên)' : ''
                }`}
          </button>

          {project.scenes.some((s) => Boolean(s.audioUrl)) && (
            <button
              type="button"
              disabled={batchLoading || busyId !== null}
              onClick={handleClearAllVoices}
              className="w-full py-1.5 text-xs rounded-lg border border-[#fecdd3] bg-[#fff1f2] text-[#be123c] hover:bg-[#ffe4e6] flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Xóa toàn bộ giọng đọc ({project.scenes.filter((s) => Boolean(s.audioUrl)).length} cảnh)
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs text-[#6b7280] text-center py-6">Chọn 1 cảnh trên Timeline.</p>
      )}

      {/* 2. Voice Character Grid */}
      <div className="studio-panel p-3.5 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <span className="text-xs font-semibold text-[#111827]">Chọn giọng kể</span>
          <select
            value={project.ttsModel}
            onChange={(e) => onUpdateProject((p) => ({ ...p, ttsModel: e.target.value as TtsModel }))}
            className="studio-input px-2 py-1 font-mono text-[11px]"
          >
            <option value="edge-tts">Edge TTS (Free · Đều giọng 100%)</option>
            <option value="gemini-4-live">gemini-4-live</option>
            <option value="gemini-3.8-live">gemini-3.8-live</option>
            <option value="gemini-3.1-flash-live-preview">gemini-3.1-flash-live</option>
            <option value="gemini-3.8-flash-tts">gemini-3.8-flash-tts</option>
            <option value="gemini-2.5-flash-preview-tts">gemini-2.5-flash-tts</option>
          </select>
        </div>

        <div className="space-y-1 pt-1">
          <label className="text-[11px] font-medium text-[#4b5563]">
            Chỉ dẫn chất giọng cố định (khóa tông cho cả video)
          </label>
          <input
            value={project.voiceStyle || ''}
            onChange={(e) => onUpdateProject((p) => ({ ...p, voiceStyle: e.target.value }))}
            placeholder="vd: Nam miền Bắc trầm ấm, điềm tĩnh, tốc độ chậm vừa, đều đặn như đọc truyện đêm khuya..."
            className="studio-input w-full px-2.5 py-1.5 text-xs"
          />
        </div>

        {/* Per-story speaking rate (applies directly when generating Edge TTS audio & exporting MP4) */}
        {(() => {
          const curRate = typeof project.voiceRate === 'number' ? Math.round(project.voiceRate) : -6;
          const labelRate = `${curRate >= 0 ? '+' : ''}${curRate}%`;
          const presets = [
            { label: 'Chậm (Kinh dị)', value: -12 },
            { label: 'Kể chuyện', value: -6 },
            { label: 'Chuẩn', value: 0 },
            { label: 'Nhanh', value: 8 },
          ];
          return (
            <div className="pt-2.5 border-t border-[#e5e7eb] space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#374151]">Tốc độ đọc (Edge TTS · áp dụng khi xuất MP4)</span>
                <span className="font-mono font-semibold text-[#2563eb]">{labelRate}</span>
              </div>
              <input
                type="range"
                min={-25}
                max={25}
                step={1}
                value={curRate}
                onChange={(e) =>
                  onUpdateProject((p) => ({ ...p, voiceRate: Number(e.target.value) }))
                }
                className="custom-slider w-full bg-[#e5e7eb]"
              />
              <div className="flex flex-wrap gap-1.5">
                {presets.map((pr) => (
                  <button
                    key={pr.value}
                    type="button"
                    onClick={() => onUpdateProject((p) => ({ ...p, voiceRate: pr.value }))}
                    className={`px-2 py-0.5 rounded text-[11px] font-medium border cursor-pointer transition ${
                      curRate === pr.value
                        ? 'bg-[#2563eb] text-white border-[#2563eb]'
                        : 'bg-white text-[#374151] border-[#d1d5db] hover:border-[#2563eb]'
                    }`}
                  >
                    {pr.label} ({pr.value >= 0 ? `+${pr.value}%` : `${pr.value}%`})
                  </button>
                ))}
              </div>
            </div>
          );
        })()}

        <div className="grid grid-cols-2 gap-1.5">
          {VOICE_OPTIONS.map((v) => {
            const active = project.voiceName === v.id;
            return (
              <button
                key={v.id}
                onClick={() => onUpdateProject((p) => ({ ...p, voiceName: v.id as VoiceName }))}
                className={`p-2.5 rounded-lg border text-left transition cursor-pointer ${
                  active
                    ? 'bg-[#eff6ff] border-[#2563eb] text-[#111827]'
                    : 'bg-white border-[#e5e7eb] text-[#4b5563] hover:border-[#cbd5e1]'
                }`}
              >
                <div className="flex items-center justify-between text-xs font-semibold">
                  <span>{v.label}</span>
                  <span className="text-[11px] font-normal text-[#4b5563]">{v.gender}</span>
                </div>
                <p className="text-[11px] text-[#4b5563] truncate mt-0.5">{v.note}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* 3. Background Music */}
      <div className="studio-panel p-3.5 space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold text-[#111827] flex items-center gap-1.5">
            <Music className="w-3.5 h-3.5 text-[#2563eb]" /> Nhạc nền (BGM)
          </span>
          <input
            ref={bgmInputRef}
            type="file"
            accept="audio/*"
            onChange={handleBgmUpload}
            className="hidden"
          />
          <button
            onClick={() => bgmInputRef.current?.click()}
            className="studio-btn-secondary px-2.5 py-1 text-[11px] cursor-pointer"
          >
            {project.bgmUrl ? 'Đổi nhạc' : 'Tải nhạc'}
          </button>
        </div>

        {project.bgmUrl ? (
          <div className="flex items-center justify-between gap-2 rounded-lg bg-white border border-[#e5e7eb] px-3 py-2 text-xs">
            <span className="truncate text-[#374151]">{project.bgmName || 'Nhạc nền đã chọn'}</span>
            <button
              onClick={() => onUpdateProject((p) => ({ ...p, bgmUrl: undefined, bgmName: undefined }))}
              className="text-[#e11d48] hover:opacity-80 cursor-pointer shrink-0"
              title="Gỡ nhạc nền"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        ) : (
          <p className="text-xs text-[#6b7280]">Chưa gắn nhạc nền (.mp3, .wav, .ogg).</p>
        )}
      </div>
    </div>
  );
}

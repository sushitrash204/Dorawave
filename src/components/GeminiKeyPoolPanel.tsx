'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { KeyRound, Plus, Trash2, Star, Loader2 } from 'lucide-react';

interface MaskedKeyInfo {
  id: string;
  masked: string;
  isPrimary: boolean;
  kind: 'AIza' | 'AQ' | 'other';
}

interface GeminiKeyPoolPanelProps {
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  onCountChange?: (count: number) => void;
}

export default function GeminiKeyPoolPanel({ onNotify, onCountChange }: GeminiKeyPoolPanelProps) {
  const [keys, setKeys] = useState<MaskedKeyInfo[]>([]);
  const [loading, setLoading] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [draftKey, setDraftKey] = useState('');
  const onCountChangeRef = useRef(onCountChange);

  useEffect(() => {
    onCountChangeRef.current = onCountChange;
  }, [onCountChange]);

  const loadKeys = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/gemini-keys');
      const data = await res.json();
      if (res.ok && Array.isArray(data.keys)) {
        setKeys(data.keys);
        onCountChangeRef.current?.(data.keys.length);
      }
    } catch {
      // ignore initial error
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadKeys();
  }, [loadKeys]);

  const handleAdd = async () => {
    const raw = draftKey.trim();
    if (!raw) return;
    setBusyId('add');
    try {
      const res = await fetch('/api/gemini-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'add', apiKey: raw }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không thêm được key.');
      setKeys(data.keys || []);
      onCountChange?.((data.keys || []).length);
      setDraftKey('');
      onNotify(
        data.added > 0
          ? `Đã thêm ${data.added} key vào .env.local (tổng ${data.count} key).`
          : 'Key đã tồn tại trong pool.'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi thêm key.', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleRemove = async (id: string, masked: string) => {
    if (typeof window !== 'undefined' && !window.confirm(`Xóa key ${masked} khỏi .env.local?`)) {
      return;
    }
    setBusyId(id);
    try {
      const res = await fetch('/api/gemini-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'remove', id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không xóa được key.');
      setKeys(data.keys || []);
      onCountChange?.((data.keys || []).length);
      onNotify(`Đã xóa key ${masked} khỏi .env.local.`);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi xóa key.', 'err');
    } finally {
      setBusyId(null);
    }
  };

  const handleSetPrimary = async (id: string) => {
    setBusyId(id);
    try {
      const res = await fetch('/api/gemini-keys', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'set-primary', id }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Không đổi được key chính.');
      setKeys(data.keys || []);
      onNotify('Đã đặt làm key chính trong .env.local.');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi cập nhật key.', 'err');
    } finally {
      setBusyId(null);
    }
  };

  return (
    <div className="rounded-lg bg-[#f8f9fb] border border-[#e5e7eb] p-2.5 space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold text-[#111827] flex items-center gap-1.5">
          <KeyRound className="w-3.5 h-3.5 text-[#2563eb]" />
          Gemini Key Pool (.env.local · {keys.length} key)
        </span>
        {loading && <Loader2 className="w-3 h-3 animate-spin text-[#6b7280]" />}
      </div>

      <div className="flex gap-1.5">
        <input
          type="password"
          value={draftKey}
          onChange={(e) => setDraftKey(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              e.preventDefault();
              void handleAdd();
            }
          }}
          placeholder="Dán 1 hoặc nhiều key AIza... / AQ.A... (cách dấu phẩy)"
          className="studio-input flex-1 px-2.5 py-1.5 font-mono text-[11px]"
        />
        <button
          type="button"
          disabled={busyId === 'add' || !draftKey.trim()}
          onClick={handleAdd}
          className="studio-btn-primary px-2.5 py-1.5 text-[11px] flex items-center gap-1 cursor-pointer shrink-0 disabled:opacity-50"
        >
          {busyId === 'add' ? <Loader2 className="w-3 h-3 animate-spin" /> : <Plus className="w-3 h-3" />}
          Thêm
        </button>
      </div>

      {keys.length === 0 ? (
        <p className="text-[10px] text-[#6b7280]">Chưa có key Gemini nào trong .env.local.</p>
      ) : (
        <div className="space-y-1 max-h-40 overflow-y-auto pr-0.5">
          {keys.map((k) => (
            <div
              key={k.id}
              className={`flex items-center justify-between gap-2 px-2 py-1 rounded border text-[11px] ${
                k.isPrimary
                  ? 'bg-[#f0fdf4] border-[#bbf7d0] text-[#15803d]'
                  : 'bg-white border-[#e5e7eb] text-[#374151]'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="font-mono text-[10px] truncate">{k.masked}</span>
                <span
                  className={`px-1 rounded text-[9px] font-medium shrink-0 ${
                    k.isPrimary ? 'bg-[#dcfce7] text-[#166534]' : 'bg-[#f3f4f6] text-[#6b7280]'
                  }`}
                >
                  {k.isPrimary ? 'Chính' : 'Backup'}
                </span>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {!k.isPrimary && (
                  <button
                    type="button"
                    disabled={busyId !== null}
                    onClick={() => handleSetPrimary(k.id)}
                    className="p-0.5 text-[#6b7280] hover:text-[#2563eb] cursor-pointer"
                    title="Đặt làm key chính"
                  >
                    <Star className="w-3 h-3" />
                  </button>
                )}
                <button
                  type="button"
                  disabled={busyId !== null}
                  onClick={() => handleRemove(k.id, k.masked)}
                  className="p-0.5 text-[#6b7280] hover:text-[#be123c] cursor-pointer"
                  title="Xóa khỏi .env.local"
                >
                  <Trash2 className="w-3 h-3" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      <p className="text-[10px] text-[#6b7280]">
        Tự xoay vòng khi gặp 429 / hết quota / lỗi key. Chỉ hiển thị key đã che mờ để bảo mật.
      </p>
    </div>
  );
}

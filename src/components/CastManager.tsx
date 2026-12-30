'use client';

import { useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  MapPin,
  Package,
  Plus,
  Trash2,
  Users,
  Wand2,
} from 'lucide-react';
import type { EntityDefinition, SceneItem, StoryProject } from '@/types/project';
import {
  cloneSvgAssets,
  scanCastAndLocationsHeuristic,
  slugifyEntityId,
} from '@/lib/svgContinuity';

interface CastRegistryPanelProps {
  project: StoryProject;
  onUpdateProject: (updater: (prev: StoryProject) => StoryProject) => void;
  onNotify: (msg: string, tone?: 'ok' | 'err') => void;
  defaultOpen?: boolean;
}

type EntityTab = 'cast' | 'locationCatalog' | 'propCatalog';

const TAB_META: Record<EntityTab, { label: string; placeholder: string; short: string }> = {
  cast: {
    label: 'Nhân vật',
    short: 'NV',
    placeholder: 'Tên nhân vật (vd: Nữ bảo vệ)',
  },
  locationCatalog: {
    label: 'Bối cảnh',
    short: 'Nơi',
    placeholder: 'Tên địa điểm (vd: Phòng khách)',
  },
  propCatalog: {
    label: 'Đạo cụ',
    short: 'Đạo cụ',
    placeholder: 'Tên đạo cụ (vd: Điện thoại)',
  },
};

export function CastRegistryPanel({
  project,
  onUpdateProject,
  onNotify,
  defaultOpen = false,
}: CastRegistryPanelProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [tab, setTab] = useState<EntityTab>('cast');
  const [draftLabel, setDraftLabel] = useState('');
  const [draftDesc, setDraftDesc] = useState('');

  const assets = project.svgAssets || {};
  const list: EntityDefinition[] = assets[tab] || [];
  const storedMap =
    tab === 'cast'
      ? assets.characters || {}
      : tab === 'locationCatalog'
      ? assets.locations || {}
      : assets.props || {};

  const charCount = (assets.cast || []).length;
  const locCount = (assets.locationCatalog || []).length;
  const propCount = (assets.propCatalog || []).length;
  const lockedCharCount = Object.keys(assets.characters || {}).length;
  const lockedLocCount = Object.keys(assets.locations || {}).length;

  const handleAdd = () => {
    const label = draftLabel.trim();
    if (!label) {
      onNotify('Hãy nhập tên trước khi thêm.', 'err');
      return;
    }
    const id = slugifyEntityId(label);
    const visualDesc = draftDesc.trim() || label;
    const next = cloneSvgAssets(project.svgAssets);
    if (!next[tab]) next[tab] = [];
    if (next[tab]!.some((item) => item.id === id)) {
      onNotify(`ID "${id}" đã tồn tại — hãy đặt tên khác hoặc sửa mô tả bên dưới.`, 'err');
      return;
    }
    next[tab]!.push({
      id,
      label,
      aliases: [label.toLowerCase()],
      visualDesc,
    });
    onUpdateProject((p) => ({ ...p, svgAssets: next }));
    setDraftLabel('');
    setDraftDesc('');
    onNotify(`Đã thêm ${TAB_META[tab].label.toLowerCase()} "${label}" (ID: ${id}).`);
  };

  const handleUpdateDesc = (id: string, patch: Partial<EntityDefinition>) => {
    const next = cloneSvgAssets(project.svgAssets);
    if (!next[tab]) return;
    next[tab] = next[tab]!.map((item) => (item.id === id ? { ...item, ...patch } : item));
    onUpdateProject((p) => ({ ...p, svgAssets: next }));
  };

  const handleRemoveEntity = (id: string) => {
    const next = cloneSvgAssets(project.svgAssets);
    if (next[tab]) next[tab] = next[tab]!.filter((item) => item.id !== id);
    if (tab === 'cast' && next.characters) delete next.characters[id];
    if (tab === 'locationCatalog' && next.locations) delete next.locations[id];
    if (tab === 'propCatalog' && next.props) delete next.props[id];

    onUpdateProject((p) => ({
      ...p,
      svgAssets: next,
      scenes: p.scenes.map((sc) => {
        if (tab === 'cast' && Array.isArray(sc.characterIds) && sc.characterIds.includes(id)) {
          return { ...sc, characterIds: sc.characterIds.filter((x) => x !== id) };
        }
        if (tab === 'locationCatalog' && sc.locationKey === id) {
          return { ...sc, locationKey: undefined };
        }
        if (tab === 'propCatalog' && Array.isArray(sc.propIds) && sc.propIds.includes(id)) {
          return { ...sc, propIds: sc.propIds.filter((x) => x !== id) };
        }
        return sc;
      }),
    }));
    onNotify(`Đã xóa "${id}".`);
  };

  const handleRemoveSnippet = (id: string) => {
    const next = cloneSvgAssets(project.svgAssets);
    if (tab === 'cast' && next.characters) delete next.characters[id];
    if (tab === 'locationCatalog' && next.locations) delete next.locations[id];
    if (tab === 'propCatalog' && next.props) delete next.props[id];
    onUpdateProject((p) => ({ ...p, svgAssets: next }));
    onNotify(`Đã gỡ mẫu SVG của "${id}" (sẽ tạo mới lại khi vẽ).`);
  };

  return (
    <div className="rounded-lg border border-[#e5e7eb] bg-white overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="w-full px-3 py-2 flex items-center justify-between text-[11px] font-semibold text-[#111827] hover:bg-[#f8f9fb] cursor-pointer"
      >
        <span className="flex items-center gap-1.5">
          <Users className="w-3.5 h-3.5 text-[#2563eb]" />
          <span>
            Nhân vật, Bối cảnh &amp; Đạo cụ ({charCount} NV · {locCount} nơi
            {propCount > 0 ? ` · ${propCount} đạo cụ` : ''})
          </span>
        </span>
        <span className="flex items-center gap-1.5 text-[10px] font-normal text-[#6b7280]">
          {(lockedCharCount > 0 || lockedLocCount > 0) && (
            <span className="text-[#15803d] font-medium">
              {lockedCharCount + lockedLocCount} mẫu SVG
            </span>
          )}
          {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </span>
      </button>

      {open && (
        <div className="p-2.5 border-t border-[#eef0f4] space-y-2.5 text-[11px]">
          {/* Sub-tabs + quick scan */}
          <div className="flex items-center justify-between gap-1.5">
            <div className="flex items-center gap-1 bg-[#f3f4f6] p-0.5 rounded-md">
              {(['cast', 'locationCatalog', 'propCatalog'] as EntityTab[]).map((key) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setTab(key)}
                  className={`px-2 py-1 rounded text-[10px] font-medium cursor-pointer transition ${
                    tab === key ? 'bg-white text-[#111827] shadow-2xs' : 'text-[#6b7280] hover:text-[#111827]'
                  }`}
                >
                  {TAB_META[key].label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                const { assets: nextAssets, scenesPatch } = scanCastAndLocationsHeuristic(
                  project.scenes,
                  project.styleBible,
                  project.svgAssets
                );
                const patchCount = Object.keys(scenesPatch).length;
                onUpdateProject((p) => ({
                  ...p,
                  svgAssets: nextAssets,
                  scenes: p.scenes.map((s) =>
                    scenesPatch[s.id] ? { ...s, ...scenesPatch[s.id] } : s
                  ),
                }));
                onNotify(
                  `Đã quét ${nextAssets.cast?.length || 0} NV, ${nextAssets.locationCatalog?.length || 0} nơi (gắn ${patchCount} cảnh).`
                );
              }}
              className="px-2 py-1 rounded bg-[#eff6ff] border border-[#bfdbfe] text-[#1d4ed8] font-medium text-[10px] flex items-center gap-1 cursor-pointer shrink-0"
              title="Tự quét từ Style Bible & nội dung kịch bản (0 token)"
            >
              <Wand2 className="w-3 h-3" /> Quét nhanh
            </button>
          </div>

          {/* Add new entity form (usable from start or midway) */}
          <div className="rounded-md bg-[#f8f9fb] border border-[#eef0f4] p-2 space-y-1.5">
            <input
              value={draftLabel}
              onChange={(e) => setDraftLabel(e.target.value)}
              placeholder={TAB_META[tab].placeholder}
              className="studio-input w-full px-2 py-1 text-[11px]"
            />
            <div className="flex gap-1.5">
              <input
                value={draftDesc}
                onChange={(e) => setDraftDesc(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAdd();
                  }
                }}
                placeholder={
                  tab === 'cast'
                    ? 'Mô tả cố định (tóc, áo, vóc dáng, vật đặc trưng...)'
                    : tab === 'locationCatalog'
                    ? 'Vật mốc cố định (cửa, cửa sổ, đồng hồ, ánh sáng...)'
                    : 'Mô tả ngắn hình dáng & màu sắc đạo cụ...'
                }
                className="studio-input flex-1 px-2 py-1 text-[10px]"
              />
              <button
                type="button"
                onClick={handleAdd}
                className="studio-btn-primary px-2.5 py-1 text-[10px] flex items-center gap-1 cursor-pointer shrink-0"
              >
                <Plus className="w-3 h-3" /> Thêm
              </button>
            </div>
          </div>

          {/* Existing definitions list */}
          {list.length === 0 ? (
            <p className="text-[10px] text-[#9ca3af] text-center py-2">
              Chưa có {TAB_META[tab].label.toLowerCase()} nào. Bạn có thể thêm ngay từ đầu hoặc giữa chừng.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-56 overflow-y-auto pr-0.5">
              {list.map((item) => {
                const snippet = storedMap[item.id];
                const srcIdx = snippet
                  ? project.scenes.findIndex((s) => s.id === snippet.sourceSceneId)
                  : -1;
                return (
                  <div
                    key={item.id}
                    className={`rounded-md border p-2 space-y-1 ${
                      snippet?.svg ? 'bg-[#f0fdf4]/60 border-[#bbf7d0]' : 'bg-white border-[#e5e7eb]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="min-w-0 flex items-center gap-1.5">
                        <span className="font-semibold text-[#111827] truncate">{item.label}</span>
                        <span className="font-mono text-[9px] text-[#6b7280] bg-[#f3f4f6] px-1 rounded">
                          {item.id}
                        </span>
                        {snippet?.svg && (
                          <span className="text-[9px] text-[#15803d] font-medium shrink-0">
                            mẫu #{srcIdx >= 0 ? srcIdx + 1 : '?'} · {(snippet.svg.length / 1024).toFixed(1)}KB
                            {snippet.pinned ? ' · ghim' : ''}
                          </span>
                        )}
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {snippet?.svg && (
                          <button
                            type="button"
                            onClick={() => handleRemoveSnippet(item.id)}
                            className="text-[10px] text-[#d97706] hover:underline cursor-pointer"
                            title="Gỡ mẫu SVG để vẽ lại từ đầu"
                          >
                            Gỡ mẫu
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleRemoveEntity(item.id)}
                          className="text-[#9ca3af] hover:text-[#be123c] cursor-pointer p-0.5"
                          title={`Xóa ${item.label}`}
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                    <input
                      value={item.visualDesc}
                      onChange={(e) => handleUpdateDesc(item.id, { visualDesc: e.target.value })}
                      placeholder="Mô tả nhận diện cố định..."
                      className="studio-input w-full px-2 py-0.5 text-[10px] text-[#4b5563]"
                    />
                  </div>
                );
              })}
            </div>
          )}

          {/* Motion Signature row */}
          {assets.motionSignature && (
            <div className="flex items-center justify-between gap-2 px-2 py-1 rounded bg-[#f8f9fb] border border-[#e5e7eb] text-[10px]">
              <span className="text-[#4b5563]">
                <strong>Rig/Animation mẫu</strong>
                {assets.motionSignature.pinned ? ' · đã ghim' : ''}
              </span>
              <button
                type="button"
                onClick={() => {
                  const next = cloneSvgAssets(project.svgAssets);
                  delete next.motionSignature;
                  onUpdateProject((p) => ({ ...p, svgAssets: next }));
                }}
                className="text-[#be123c] hover:underline cursor-pointer shrink-0"
              >
                Xóa
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

interface SceneEntityChipsProps {
  project: StoryProject;
  scene: SceneItem;
  onUpdateScene: (patch: Partial<SceneItem>) => void;
}

export function SceneEntityChips({ project, scene, onUpdateScene }: SceneEntityChipsProps) {
  const assets = project.svgAssets || {};
  const castList = assets.cast || [];
  const locList = assets.locationCatalog || [];
  const propList = assets.propCatalog || [];
  const storedChars = assets.characters || {};
  const storedLocs = assets.locations || {};
  const storedProps = assets.props || {};

  const allKnownCharIds = Array.from(
    new Set([...castList.map((c) => slugifyEntityId(c.id)), ...Object.keys(storedChars)])
  );
  const allKnownPropIds = Array.from(
    new Set([...propList.map((p) => slugifyEntityId(p.id)), ...Object.keys(storedProps)])
  );
  const allKnownLocIds = Array.from(
    new Set([
      ...locList.map((l) => slugifyEntityId(l.id)),
      ...Object.keys(storedLocs),
      ...project.scenes.map((s) => s.locationKey).filter((x): x is string => Boolean(x)),
    ])
  );

  const selectedChars = Array.isArray(scene.characterIds) ? scene.characterIds : [];
  const selectedProps = Array.isArray(scene.propIds) ? scene.propIds : [];

  const toggleChar = (cid: string) => {
    const next = selectedChars.includes(cid)
      ? selectedChars.filter((x) => x !== cid)
      : [...selectedChars, cid];
    onUpdateScene({ characterIds: next });
  };

  const toggleProp = (pid: string) => {
    const next = selectedProps.includes(pid)
      ? selectedProps.filter((x) => x !== pid)
      : [...selectedProps, pid];
    onUpdateScene({ propIds: next });
  };

  return (
    <div className="space-y-2 text-[11px]">
      {/* Characters */}
      <div className="space-y-1">
        <div className="flex items-center justify-between gap-2">
          <span className="font-medium text-[#374151] flex items-center gap-1">
            <Users className="w-3 h-3 text-[#2563eb]" /> Nhân vật có mặt
          </span>
          <button
            type="button"
            onClick={() => onUpdateScene({ characterIds: [] })}
            className={`px-1.5 py-0.5 rounded border text-[10px] cursor-pointer ${
              Array.isArray(scene.characterIds) && scene.characterIds.length === 0
                ? 'bg-[#fef2f2] border-[#fecaca] text-[#be123c] font-semibold'
                : 'bg-[#f8f9fb] border-[#e5e7eb] text-[#6b7280] hover:text-[#111827]'
            }`}
            title="Đánh dấu cảnh này không có nhân vật (tránh gửi nhầm SVG người)"
          >
            Không người
          </button>
        </div>
        {allKnownCharIds.length > 0 ? (
          <div className="flex flex-wrap gap-1">
            {allKnownCharIds.map((cid) => {
              const active = selectedChars.includes(cid);
              const hasSvg = Boolean(storedChars[cid]?.svg);
              const label = castList.find((c) => slugifyEntityId(c.id) === cid)?.label || cid;
              return (
                <button
                  key={cid}
                  type="button"
                  onClick={() => toggleChar(cid)}
                  className={`px-1.5 py-0.5 rounded border text-[10px] flex items-center gap-1 cursor-pointer transition ${
                    active
                      ? hasSvg
                        ? 'bg-[#f0fdf4] border-[#86efac] text-[#15803d] font-semibold'
                        : 'bg-[#eff6ff] border-[#93c5fd] text-[#1d4ed8] font-semibold'
                      : 'bg-[#f8f9fb] border-[#e5e7eb] text-[#6b7280] hover:text-[#111827]'
                  }`}
                  title={hasSvg ? 'Đã có SVG mẫu — sẽ tái sử dụng rig' : 'Chưa có mẫu — sẽ tạo mới tách biệt'}
                >
                  <span>{label}</span>
                  {active && <span className="opacity-75">{hasSvg ? '· mẫu' : '· mới'}</span>}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-[10px] text-[#9ca3af]">
            Chưa có nhân vật — thêm ở mục “Nhân vật, Bối cảnh &amp; Đạo cụ” phía trên.
          </p>
        )}
      </div>

      {/* Location */}
      <div className="flex items-center gap-1.5">
        <span className="text-[#374151] font-medium flex items-center gap-1 shrink-0">
          <MapPin className="w-3 h-3 text-[#2563eb]" /> Bối cảnh:
        </span>
        <input
          list={`dw-locs-${project.id}`}
          value={scene.locationKey || ''}
          onChange={(e) =>
            onUpdateScene({
              locationKey: e.target.value.trim() ? slugifyEntityId(e.target.value) : undefined,
            })
          }
          placeholder="vd: apartment-living"
          className="studio-input flex-1 px-2 py-1 font-mono text-[10px]"
        />
        <datalist id={`dw-locs-${project.id}`}>
          {allKnownLocIds.map((lk) => (
            <option key={lk} value={lk} />
          ))}
        </datalist>
        {scene.locationKey && (
          <span
            className={`px-1.5 py-0.5 rounded text-[10px] font-medium shrink-0 ${
              storedLocs[slugifyEntityId(scene.locationKey)]?.svg
                ? 'bg-[#f0fdf4] text-[#15803d]'
                : 'bg-[#eff6ff] text-[#1d4ed8]'
            }`}
          >
            {storedLocs[slugifyEntityId(scene.locationKey)]?.svg ? 'Có mẫu' : 'Mới'}
          </span>
        )}
      </div>

      {/* Props */}
      {allKnownPropIds.length > 0 && (
        <div className="space-y-1">
          <span className="font-medium text-[#374151] flex items-center gap-1">
            <Package className="w-3 h-3 text-[#2563eb]" /> Đạo cụ nổi bật
          </span>
          <div className="flex flex-wrap gap-1">
            {allKnownPropIds.map((pid) => {
              const active = selectedProps.includes(pid);
              const hasSvg = Boolean(storedProps[pid]?.svg);
              const label = propList.find((p) => slugifyEntityId(p.id) === pid)?.label || pid;
              return (
                <button
                  key={pid}
                  type="button"
                  onClick={() => toggleProp(pid)}
                  className={`px-1.5 py-0.5 rounded border text-[10px] flex items-center gap-1 cursor-pointer transition ${
                    active
                      ? hasSvg
                        ? 'bg-[#f0fdf4] border-[#86efac] text-[#15803d] font-semibold'
                        : 'bg-[#eff6ff] border-[#93c5fd] text-[#1d4ed8] font-semibold'
                      : 'bg-[#f8f9fb] border-[#e5e7eb] text-[#6b7280] hover:text-[#111827]'
                  }`}
                >
                  <span>{label}</span>
                  {active && <span className="opacity-75">{hasSvg ? '· mẫu' : '· mới'}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

'use client';

import { useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Code2,
  Copy,
  Loader2,
  MapPin,
  Maximize2,
  Package,
  Plus,
  Sparkles,
  Trash2,
  Upload,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import {
  type EntityDefinition,
  type LlmProviderConfig,
  type SceneItem,
  type StoryProject,
  type SvgAssetSnippet,
} from '@/types/project';
import { ensureMangaSharedDefs, stripDuplicateDwDefs } from '@/lib/mangaTextures';
import {
  buildSpriteCharacterSvg,
  cloneSvgAssets,
  scanCastAndLocationsHeuristic,
  slugifyEntityId,
} from '@/lib/svgContinuity';

interface CastRegistryPanelProps {
  project: StoryProject;
  providerConfig?: LlmProviderConfig;
  modelId?: string;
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
  providerConfig,
  modelId,
  onUpdateProject,
  onNotify,
  defaultOpen = false,
}: CastRegistryPanelProps) {
  const [open, setOpen] = useState(defaultOpen);
  const [tab, setTab] = useState<EntityTab>('cast');
  const [draftLabel, setDraftLabel] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [editingSvgId, setEditingSvgId] = useState<string | null>(null);
  const [draftEntitySvg, setDraftEntitySvg] = useState('');
  const [rigBusyId, setRigBusyId] = useState<string | null>(null);
  const [rigBatchProgress, setRigBatchProgress] = useState('');
  const [uploadBusyId, setUploadBusyId] = useState<string | null>(null);
  const [previewModal, setPreviewModal] = useState<{
    label: string;
    svg: string;
    viewBox?: string;
    desc?: string;
  } | null>(null);
  const [previewBg, setPreviewBg] = useState<'dark' | 'navy' | 'light'>('navy');
  const entitySvgFileRef = useRef<HTMLInputElement | null>(null);
  const spriteFileRef = useRef<HTMLInputElement | null>(null);
  const spriteTargetRef = useRef<{ id: string; label: string } | null>(null);

  useEffect(() => {
    if (!previewModal) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setPreviewModal(null);
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [previewModal]);

  const toPreviewDataUrl = (raw?: string, fallbackViewBox = '0 0 1080 1920'): string => {
    const trimmed = (raw || '').trim();
    if (!trimmed) return '';
    const wrapped = trimmed.includes('<svg')
      ? trimmed
      : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${fallbackViewBox}">${trimmed}</svg>`;
    return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(ensureMangaSharedDefs(wrapped))}`;
  };

  const buildManualSnippet = (
    kind: SvgAssetSnippet['kind'],
    entityId: string,
    rawSvg: string
  ): SvgAssetSnippet => {
    const cleaned = stripDuplicateDwDefs(rawSvg.trim())
      .replace(/<!--[\s\S]*?-->/g, '')
      .replace(/>\s+</g, '><')
      .replace(/\s{2,}/g, ' ')
      .trim();
    const vbMatch = cleaned.match(/viewBox\s*=\s*["']([^"']+)["']/i);
    const rigIds = Array.from(cleaned.matchAll(/\bid\s*=\s*["']([^"']+)["']/gi))
      .map((m) => m[1])
      .filter((id) => !id.startsWith('dw-'))
      .slice(0, 30);
    const pivots: Record<string, string> = {};
    for (const m of cleaned.matchAll(/\bid\s*=\s*["']([^"']+)["'][^>]*\bdata-pivot\s*=\s*["']([^"']+)["']/gi)) {
      pivots[m[1]] = m[2];
    }
    return {
      kind,
      entityId,
      svg: cleaned,
      sourceSceneId: 'manual',
      pinned: true,
      rigIds,
      pivots,
      viewBox: vbMatch ? vbMatch[1] : '0 0 1080 1920',
      updatedAt: new Date().toISOString(),
    };
  };

  const handleSaveManualSvg = (id: string, label: string) => {
    const trimmed = draftEntitySvg.trim();
    if (!trimmed || (!trimmed.includes('<svg') && !trimmed.includes('<g') && !trimmed.includes('<path'))) {
      onNotify('Hãy dán mã <svg>...</svg> hoặc nhóm <g>...</g> hợp lệ.', 'err');
      return;
    }
    const next = cloneSvgAssets(project.svgAssets);
    const kind: SvgAssetSnippet['kind'] =
      tab === 'cast' ? 'character' : tab === 'locationCatalog' ? 'location' : 'prop';
    const bucket = tab === 'cast' ? 'characters' : tab === 'locationCatalog' ? 'locations' : 'props';
    if (!next[bucket]) next[bucket] = {};
    next[bucket]![id] = buildManualSnippet(kind, id, trimmed);
    onUpdateProject((p) => ({ ...p, svgAssets: next }));
    setEditingSvgId(null);
    setDraftEntitySvg('');
    onNotify(`Đã lưu & ghim SVG mẫu cho "${label}" (dùng làm model sheet cho mọi cảnh có ${TAB_META[tab].label.toLowerCase()} này).`);
  };

  const handleUploadEntitySvg = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      if (!text.includes('<svg') && !text.includes('<g')) {
        onNotify('File không chứa thẻ <svg> hoặc <g>.', 'err');
        return;
      }
      setDraftEntitySvg(text.trim());
    } catch {
      onNotify('Không đọc được file SVG.', 'err');
    } finally {
      e.target.value = '';
    }
  };

  const handleUploadSpriteImage = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = spriteTargetRef.current;
    if (!file || !target) return;
    setUploadBusyId(target.id);
    try {
      const form = new FormData();
      form.append('projectId', project.id || 'shared');
      form.append('kind', tab === 'cast' ? 'character' : tab === 'locationCatalog' ? 'location' : 'prop');
      form.append('entityId', target.id);
      form.append('file', file);
      const res = await fetch('/api/upload-asset', { method: 'POST', body: form });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Lỗi tải ảnh mẫu.');

      const spriteUrl: string = data.url;
      const safeHref = spriteUrl.replace(/&/g, '&amp;').replace(/"/g, '&quot;');
      const next = cloneSvgAssets(project.svgAssets);

      if (tab === 'cast') {
        if (!next.characters) next.characters = {};
        const svg = buildSpriteCharacterSvg(target.id, spriteUrl, false);
        const sid = slugifyEntityId(target.id);
        next.characters[target.id] = {
          kind: 'character',
          entityId: target.id,
          svg,
          spriteUrl,
          motionMode: next.characters[target.id]?.motionMode || 'cutout',
          sourceSceneId: 'manual',
          pinned: true,
          rigIds: [`char-${sid}-root`, `char-${sid}-flip`],
          pivots: { [`char-${sid}-root`]: '300,840' },
          viewBox: '0 0 600 900',
          updatedAt: new Date().toISOString(),
        };
      } else if (tab === 'locationCatalog') {
        if (!next.locations) next.locations = {};
        const isWide = project.aspectRatio === '16:9';
        const isSq = project.aspectRatio === '1:1';
        const [vw, vh] = isWide ? [1920, 1080] : isSq ? [1080, 1080] : [1080, 1920];
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${vw} ${vh}"><g id="bg"><image href="${safeHref}" x="0" y="0" width="${vw}" height="${vh}" preserveAspectRatio="xMidYMid slice"/></g><g id="mid"/></svg>`;
        next.locations[target.id] = {
          kind: 'location',
          entityId: target.id,
          svg,
          spriteUrl,
          sourceSceneId: 'manual',
          pinned: true,
          rigIds: ['bg', 'mid'],
          pivots: {},
          viewBox: `0 0 ${vw} ${vh}`,
          updatedAt: new Date().toISOString(),
        };
      } else {
        if (!next.props) next.props = {};
        const pid = slugifyEntityId(target.id);
        const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400"><g id="prop-${pid}"><image href="${safeHref}" x="20" y="20" width="360" height="360" preserveAspectRatio="xMidYMid meet"/></g></svg>`;
        next.props[target.id] = {
          kind: 'prop',
          entityId: target.id,
          svg,
          spriteUrl,
          sourceSceneId: 'manual',
          pinned: true,
          rigIds: [`prop-${pid}`],
          pivots: {},
          viewBox: '0 0 400 400',
          updatedAt: new Date().toISOString(),
        };
      }

      onUpdateProject((p) => ({ ...p, svgAssets: next }));
      onNotify(
        `Đã tải ảnh tách nền cho "${target.label}" (Cut-Out an toàn, 0 token, xuất video sắc nét!).`
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi tải ảnh mẫu.', 'err');
    } finally {
      setUploadBusyId(null);
      spriteTargetRef.current = null;
      e.target.value = '';
    }
  };

  const generateCharacterRig = async (charDef: EntityDefinition): Promise<boolean> => {
    setRigBusyId(`${charDef.id}:front`);
    try {
      const res = await fetch('/api/char-rig', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: modelId || project.canvasModel || 'gemini-3.5-flash-lite',
          provider: providerConfig,
          entityId: charDef.id,
          label: charDef.label,
          visualDesc: charDef.visualDesc,
          artStyleId: project.artStyleId || 'ink-noir',
          colorPaletteId: project.colorPaletteId,
          styleBible: project.styleBible || '',
          referenceSvg: project.referenceSvg || undefined,
          view: 'front',
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Lỗi tạo Rig nhân vật.');

      onUpdateProject((p) => {
        const next = cloneSvgAssets(p.svgAssets);
        if (!next.characters) next.characters = {};
        const prev = next.characters[charDef.id];
        next.characters[charDef.id] = {
          kind: 'character',
          entityId: charDef.id,
          svg: data.svg,
          views: { ...(prev?.views || {}), front: data.svg },
          sourceSceneId: 'manual',
          pinned: true,
          rigIds: Array.isArray(data.rigIds) ? data.rigIds : [],
          pivots: data.pivots && typeof data.pivots === 'object' ? data.pivots : {},
          viewBox: typeof data.viewBox === 'string' ? data.viewBox : '0 0 600 900',
          updatedAt: new Date().toISOString(),
        };
        return { ...p, svgAssets: next };
      });
      setEditingSvgId(`cast:${charDef.id}`);
      setDraftEntitySvg(data.svg);
      onNotify(`Đã tạo Rig AI cho "${charDef.label}" (${data.modelUsed}).`);
      return true;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi tạo Rig nhân vật.', 'err');
      return false;
    } finally {
      setRigBusyId(null);
    }
  };

  const generateEntitySvg = async (
    kind: 'location' | 'prop',
    entityDef: EntityDefinition
  ): Promise<boolean> => {
    setRigBusyId(`${kind}:${entityDef.id}`);
    try {
      const res = await fetch('/api/entity-svg', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind,
          model: modelId || project.canvasModel || 'gemini-3.5-flash-lite',
          provider: providerConfig,
          entityId: entityDef.id,
          label: entityDef.label,
          visualDesc: entityDef.visualDesc,
          artStyleId: project.artStyleId || 'ink-noir',
          colorPaletteId: project.colorPaletteId,
          styleBible: project.styleBible || '',
          referenceSvg: project.referenceSvg || undefined,
          aspectRatio: project.aspectRatio,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Lỗi tạo mẫu SVG.');

      const bucket = kind === 'location' ? 'locations' : 'props';
      const snippet: SvgAssetSnippet = {
        kind,
        entityId: entityDef.id,
        svg: data.svg,
        sourceSceneId: 'manual',
        pinned: true,
        rigIds: Array.isArray(data.rigIds) ? data.rigIds : [],
        pivots: data.pivots && typeof data.pivots === 'object' ? data.pivots : {},
        viewBox: typeof data.viewBox === 'string' ? data.viewBox : kind === 'prop' ? '0 0 400 400' : '0 0 1080 1920',
        updatedAt: new Date().toISOString(),
      };
      onUpdateProject((p) => {
        const next = cloneSvgAssets(p.svgAssets);
        if (!next[bucket]) next[bucket] = {};
        next[bucket]![entityDef.id] = snippet;
        return { ...p, svgAssets: next };
      });
      setEditingSvgId(`${kind === 'location' ? 'locationCatalog' : 'propCatalog'}:${entityDef.id}`);
      setDraftEntitySvg(data.svg);
      onNotify(
        `Đã tạo mẫu ${kind === 'location' ? 'bối cảnh' : 'đạo cụ'} "${entityDef.label}" (${data.modelUsed}).`
      );
      return true;
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'Lỗi tạo mẫu SVG.', 'err');
      return false;
    } finally {
      setRigBusyId(null);
    }
  };

  const generateAllMissingRigs = async () => {
    if (tab === 'cast') {
      const cast = assets.cast || [];
      const missing = cast.filter((c) => !assets.characters?.[c.id]?.svg);
      if (missing.length === 0) {
        onNotify('Tất cả nhân vật đều đã có Rig rồi!');
        return;
      }
      setRigBusyId('__all__');
      let ok = 0;
      try {
        for (let i = 0; i < missing.length; i++) {
          setRigBatchProgress(`${i + 1}/${missing.length}`);
          const done = await generateCharacterRig(missing[i]);
          if (done) ok++;
          setRigBusyId('__all__');
        }
        onNotify(`Đã tạo xong ${ok}/${missing.length} Rig nhân vật.`);
      } finally {
        setRigBusyId(null);
        setRigBatchProgress('');
      }
      return;
    }

    const kind: 'location' | 'prop' = tab === 'locationCatalog' ? 'location' : 'prop';
    const map = kind === 'location' ? assets.locations : assets.props;
    const missing = list.filter((item) => !map?.[item.id]?.svg);
    if (missing.length === 0) {
      onNotify(`Tất cả ${TAB_META[tab].label.toLowerCase()} đều đã có mẫu SVG rồi!`);
      return;
    }
    setRigBusyId('__all__');
    let ok = 0;
    try {
      for (let i = 0; i < missing.length; i++) {
        setRigBatchProgress(`${i + 1}/${missing.length}`);
        const done = await generateEntitySvg(kind, missing[i]);
        if (done) ok++;
        setRigBusyId('__all__');
      }
      onNotify(`Đã tạo xong ${ok}/${missing.length} mẫu ${TAB_META[tab].label.toLowerCase()}.`);
    } finally {
      setRigBusyId(null);
      setRigBatchProgress('');
    }
  };

  const handleCloneRigFrom = (target: EntityDefinition, sourceId: string) => {
    const srcSnippet = assets.characters?.[sourceId];
    if (!srcSnippet?.svg) return;
    const oldPrefix = `char-${slugifyEntityId(sourceId)}-`;
    const newPrefix = `char-${slugifyEntityId(target.id)}-`;
    const clonedSvg = srcSnippet.svg.split(oldPrefix).join(newPrefix);
    const clonedViews = srcSnippet.views
      ? Object.fromEntries(
          Object.entries(srcSnippet.views).map(([vk, vv]) => [
            vk,
            typeof vv === 'string' ? vv.split(oldPrefix).join(newPrefix) : vv,
          ])
        )
      : undefined;
    const next = cloneSvgAssets(project.svgAssets);
    if (!next.characters) next.characters = {};
    next.characters[target.id] = {
      ...srcSnippet,
      entityId: target.id,
      svg: clonedSvg,
      views: clonedViews,
      sourceSceneId: 'manual',
      pinned: true,
      rigIds: srcSnippet.rigIds.map((rid) => rid.split(oldPrefix).join(newPrefix)),
      pivots: Object.fromEntries(
        Object.entries(srcSnippet.pivots || {}).map(([k, v]) => [k.split(oldPrefix).join(newPrefix), v])
      ),
      updatedAt: new Date().toISOString(),
    };
    onUpdateProject((p) => ({ ...p, svgAssets: next }));
    onNotify(`Đã nhân bản Rig từ "${sourceId}" sang "${target.label}" (0 token).`);
  };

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
        <span className="flex items-center gap-1.5 text-[11px] font-normal text-[#4b5563]">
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
            <div className="flex items-center gap-1 shrink-0">
              {list.length > 0 && (
                <button
                  type="button"
                  disabled={rigBusyId !== null}
                  onClick={generateAllMissingRigs}
                  className="px-2 py-1 rounded bg-[#f0fdf4] border border-[#bbf7d0] text-[#15803d] font-semibold text-[10px] flex items-center gap-1 cursor-pointer disabled:opacity-50"
                  title={`AI tạo sẵn mẫu SVG cho tất cả ${TAB_META[tab].label.toLowerCase()} chưa có mẫu`}
                >
                  {rigBusyId === '__all__' ? (
                    <Loader2 className="w-3 h-3 animate-spin" />
                  ) : (
                    <Sparkles className="w-3 h-3" />
                  )}
                  {rigBusyId === '__all__'
                    ? `${rigBatchProgress}`
                    : tab === 'cast'
                    ? 'Tạo Rig hết'
                    : 'Tạo mẫu hết'}
                </button>
              )}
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
                <Wand2 className="w-3 h-3" /> Quét
              </button>
            </div>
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

          {/* Hidden file input for PNG/WebP/SVG sprite upload */}
          <input
            ref={spriteFileRef}
            type="file"
            accept=".png,.webp,.svg,.jpg,.jpeg,image/png,image/webp,image/svg+xml,image/jpeg"
            onChange={handleUploadSpriteImage}
            className="hidden"
          />

          {/* Existing definitions list */}
          {list.length === 0 ? (
            <p className="text-[10px] text-[#9ca3af] text-center py-2">
              Chưa có {TAB_META[tab].label.toLowerCase()} nào. Bạn có thể thêm ngay từ đầu hoặc giữa chừng.
            </p>
          ) : (
            <div className="space-y-1.5 max-h-80 overflow-y-auto pr-0.5">
              {list.map((item) => {
                const snippet = storedMap[item.id];
                const isManual = snippet?.sourceSceneId === 'manual';
                const srcIdx =
                  snippet && !isManual
                    ? project.scenes.findIndex((s) => s.id === snippet.sourceSceneId)
                    : -1;
                const isEditingSvg = editingSvgId === `${tab}:${item.id}`;
                return (
                  <div
                    key={item.id}
                    className={`rounded-md border p-2 space-y-1.5 ${
                      snippet?.svg ? 'bg-[#f0fdf4]/60 border-[#bbf7d0]' : 'bg-white border-[#e5e7eb]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1.5">
                      <div className="min-w-0 flex items-center gap-1.5">
                        {snippet?.svg && (
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewModal({
                                label: item.label,
                                svg: snippet.svg,
                                viewBox: snippet.viewBox,
                                desc: item.visualDesc,
                              })
                            }
                            className="group relative w-10 h-12 rounded border border-[#bbf7d0] hover:border-[#2563eb] overflow-hidden bg-[#111318] shrink-0 cursor-zoom-in transition"
                            title="Bấm để phóng to xem chi tiết"
                          >
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={toPreviewDataUrl(snippet.svg, snippet.viewBox)}
                              alt={item.label}
                              className="w-full h-full object-contain"
                            />
                            <span className="absolute inset-0 bg-black/0 group-hover:bg-black/35 flex items-center justify-center transition">
                              <Maximize2 className="w-3 h-3 text-white opacity-0 group-hover:opacity-100 transition" />
                            </span>
                          </button>
                        )}
                        <div className="min-w-0">
                          <div className="flex items-center gap-1 flex-wrap">
                            <span className="font-semibold text-[#111827] truncate">{item.label}</span>
                            <span className="font-mono text-[9px] text-[#6b7280] bg-[#f3f4f6] px-1 rounded">
                              {item.id}
                            </span>
                          </div>
                          {snippet?.svg && (
                            <span className="block text-[9px] text-[#15803d] font-medium">
                              {snippet.spriteUrl
                                ? 'ảnh PNG/WebP tách nền'
                                : isManual
                                ? 'mẫu dán'
                                : `mẫu #${srcIdx >= 0 ? srcIdx + 1 : '?'}`}{' '}
                              · {(snippet.svg.length / 1024).toFixed(1)}KB
                              {snippet.pinned ? ' · ghim' : ''}
                            </span>
                          )}
                        </div>
                      </div>
                      <div className="flex items-center gap-1 shrink-0">
                        {tab === 'cast' ? (
                          <button
                            type="button"
                            disabled={rigBusyId !== null}
                            onClick={() => generateCharacterRig(item)}
                            className="px-1.5 py-0.5 rounded bg-[#f0fdf4] border border-[#bbf7d0] text-[9px] font-semibold text-[#15803d] flex items-center gap-0.5 cursor-pointer disabled:opacity-50"
                            title="Tạo hoặc tạo lại một Rig AI chính diện cho nhân vật này"
                          >
                            {rigBusyId === `${item.id}:front` ? (
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            ) : (
                              <Sparkles className="w-2.5 h-2.5" />
                            )}
                            {snippet?.svg ? 'AI lại' : 'Tạo Rig AI'}
                          </button>
                        ) : (
                          <button
                            type="button"
                            disabled={rigBusyId !== null}
                            onClick={() =>
                              generateEntitySvg(
                                tab === 'locationCatalog' ? 'location' : 'prop',
                                item
                              )
                            }
                            className="px-1.5 py-0.5 rounded bg-[#f0fdf4] border border-[#bbf7d0] text-[9px] font-semibold text-[#15803d] flex items-center gap-0.5 cursor-pointer disabled:opacity-50"
                            title={`AI tạo mẫu SVG riêng cho ${TAB_META[tab].label.toLowerCase()} này`}
                          >
                            {rigBusyId ===
                            `${tab === 'locationCatalog' ? 'location' : 'prop'}:${item.id}` ? (
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                            ) : (
                              <Sparkles className="w-2.5 h-2.5" />
                            )}
                            {snippet?.svg ? 'Vẽ lại' : 'AI mẫu'}
                          </button>
                        )}
                        <button
                          type="button"
                          disabled={uploadBusyId === item.id}
                          onClick={() => {
                            spriteTargetRef.current = { id: item.id, label: item.label };
                            spriteFileRef.current?.click();
                          }}
                          className="px-1.5 py-0.5 rounded bg-[#fef3c7] border border-[#fcd34d] text-[9px] font-semibold text-[#92400e] flex items-center gap-0.5 cursor-pointer disabled:opacity-50"
                          title="Tải ảnh PNG/WebP tách nền đẹp sẵn (Cut-Out an toàn, 0 token, 0 lỗi lật!)"
                        >
                          {uploadBusyId === item.id ? (
                            <Loader2 className="w-2.5 h-2.5 animate-spin" />
                          ) : (
                            <Upload className="w-2.5 h-2.5" />
                          )}
                          Ảnh
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            if (isEditingSvg) {
                              setEditingSvgId(null);
                              setDraftEntitySvg('');
                            } else {
                              setEditingSvgId(`${tab}:${item.id}`);
                              setDraftEntitySvg(snippet?.svg || '');
                            }
                          }}
                          className="px-1.5 py-0.5 rounded bg-[#eff6ff] border border-[#bfdbfe] text-[9px] font-semibold text-[#1d4ed8] flex items-center gap-0.5 cursor-pointer"
                          title="Dán hoặc tải mã SVG mẫu riêng cho mục này (làm model sheet)"
                        >
                          <Code2 className="w-2.5 h-2.5" />
                          {snippet?.svg ? 'SVG' : 'Dán'}
                        </button>
                        {snippet?.svg && (
                          <button
                            type="button"
                            onClick={() => handleRemoveSnippet(item.id)}
                            className="text-[10px] text-[#d97706] hover:underline cursor-pointer"
                            title="Gỡ mẫu SVG để vẽ lại từ đầu"
                          >
                            Gỡ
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

                    {tab === 'cast' && snippet?.svg && (
                      <div className="flex items-center flex-wrap gap-1 pt-0.5">
                        <button
                          type="button"
                          onClick={() => {
                            const nextMode =
                              (snippet.motionMode || project.rigMotionMode || 'cutout') === 'cutout'
                                ? 'articulated'
                                : 'cutout';
                            const next = cloneSvgAssets(project.svgAssets);
                            if (next.characters?.[item.id]) {
                              next.characters[item.id] = {
                                ...next.characters[item.id],
                                motionMode: nextMode,
                              };
                              onUpdateProject((p) => ({ ...p, svgAssets: next }));
                            }
                            onNotify(
                              nextMode === 'cutout'
                                ? `"${item.label}": Cut-Out an toàn (chỉ thở, không xoay khớp bậy).`
                                : `"${item.label}": Xoay khớp (đã kẹp biên góc an toàn).`
                            );
                          }}
                          className={`px-1.5 py-0.5 rounded text-[9px] font-semibold border cursor-pointer ${
                            (snippet.motionMode || project.rigMotionMode || 'cutout') === 'cutout'
                              ? 'bg-[#dcfce7] border-[#86efac] text-[#166534]'
                              : 'bg-[#fef3c7] border-[#fcd34d] text-[#92400e]'
                          }`}
                          title="Cut-Out: giữ nguyên dáng, chỉ thở/parallax/camera (0% gãy khớp). Xoay khớp: cho phép animTracks xoay đầu/tay/chân trong biên an toàn."
                        >
                          {(snippet.motionMode || project.rigMotionMode || 'cutout') === 'cutout'
                            ? '🛡 Cut-Out'
                            : '⚙ Xoay khớp'}
                        </button>
                      </div>
                    )}

                    {tab === 'cast' &&
                      list.some((other) => other.id !== item.id && Boolean(assets.characters?.[other.id]?.svg)) && (
                        <div className="flex items-center gap-1.5 text-[9px] text-[#6b7280]">
                          <Copy className="w-2.5 h-2.5 shrink-0" />
                          <select
                            defaultValue=""
                            onChange={(e) => {
                              const srcId = e.target.value;
                              e.target.value = '';
                              if (srcId) handleCloneRigFrom(item, srcId);
                            }}
                            className="studio-input px-1.5 py-0.5 text-[9px] min-w-0"
                          >
                            <option value="">Nhân bản Rig từ NV khác...</option>
                            {list
                              .filter((other) => other.id !== item.id && Boolean(assets.characters?.[other.id]?.svg))
                              .map((other) => (
                                <option key={other.id} value={other.id}>
                                  Copy từ {other.label} ({other.id})
                                </option>
                              ))}
                          </select>
                        </div>
                      )}

                    {isEditingSvg && (
                      <div className="rounded bg-white border border-[#cbd5e1] p-2 space-y-1.5">
                        <div className="flex items-start gap-2">
                          {(draftEntitySvg.includes('<svg') || draftEntitySvg.includes('<g')) && (
                            <button
                              type="button"
                              onClick={() =>
                                setPreviewModal({
                                  label: item.label,
                                  svg: draftEntitySvg,
                                  viewBox: snippet?.viewBox,
                                  desc: item.visualDesc,
                                })
                              }
                              className="group relative w-12 h-16 rounded border border-[#e5e7eb] hover:border-[#2563eb] overflow-hidden bg-[#111318] shrink-0 cursor-zoom-in transition"
                              title="Bấm để phóng to xem chi tiết"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element */}
                              <img
                                src={toPreviewDataUrl(draftEntitySvg, snippet?.viewBox)}
                                alt="Preview SVG"
                                className="w-full h-full object-contain"
                              />
                              <span className="absolute inset-0 bg-black/0 group-hover:bg-black/35 flex items-center justify-center transition">
                                <Maximize2 className="w-3.5 h-3.5 text-white opacity-0 group-hover:opacity-100 transition" />
                              </span>
                            </button>
                          )}
                          <textarea
                            value={draftEntitySvg}
                            onChange={(e) => setDraftEntitySvg(e.target.value)}
                            rows={4}
                            placeholder={`Dán mã <svg>...</svg> hoặc <g id="char-${item.id}-root">...</g> mẫu cho "${item.label}"...`}
                            className="studio-input flex-1 min-w-0 px-2 py-1 text-[10px] font-mono resize-y"
                          />
                        </div>
                        <div className="flex items-center gap-1.5">
                          <input
                            ref={entitySvgFileRef}
                            type="file"
                            accept=".svg,image/svg+xml"
                            onChange={handleUploadEntitySvg}
                            className="hidden"
                          />
                          <button
                            type="button"
                            onClick={() => entitySvgFileRef.current?.click()}
                            className="studio-btn-secondary px-2 py-0.5 text-[10px] flex items-center gap-1 cursor-pointer"
                          >
                            <Upload className="w-3 h-3" /> Tải .svg
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setEditingSvgId(null);
                              setDraftEntitySvg('');
                            }}
                            className="studio-btn-secondary px-2 py-0.5 text-[10px] cursor-pointer ml-auto"
                          >
                            Hủy
                          </button>
                          <button
                            type="button"
                            onClick={() => handleSaveManualSvg(item.id, item.label)}
                            className="studio-btn-primary px-2.5 py-0.5 text-[10px] cursor-pointer"
                          >
                            Lưu mẫu (Ghim)
                          </button>
                        </div>
                        <p className="text-[9px] text-[#6b7280] leading-snug">
                          Mẫu dán tay luôn được Ghim làm <strong>model sheet tham chiếu</strong> cho mọi cảnh có {item.label} — AI giữ mặt/tóc/áo/tỉ lệ mà vẫn tự do đổi tư thế &amp; biểu cảm.
                        </p>
                      </div>
                    )}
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

      {previewModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setPreviewModal(null)}
          role="dialog"
          aria-modal="true"
          aria-label={`Xem lớn ${previewModal.label}`}
        >
          <div
            className="w-full max-w-2xl rounded-xl border border-[#2c3342] bg-[#161920] text-[#e2e6ee] shadow-2xl overflow-hidden flex flex-col max-h-[90vh]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-2.5 border-b border-[#272d3a] flex items-center justify-between gap-3">
              <div className="min-w-0">
                <h3 className="text-sm font-semibold truncate">{previewModal.label}</h3>
                <p className="text-[11px] text-[#9aa1b0] font-mono">
                  viewBox: {previewModal.viewBox || '0 0 1080 1920'}
                </p>
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                {([
                  { id: 'navy', label: 'Navy' },
                  { id: 'dark', label: 'Đen' },
                  { id: 'light', label: 'Sáng' },
                ] as const).map((bg) => (
                  <button
                    key={bg.id}
                    type="button"
                    onClick={() => setPreviewBg(bg.id)}
                    className={`px-2 py-1 rounded text-[10px] font-medium border cursor-pointer transition ${
                      previewBg === bg.id
                        ? 'bg-[#2563eb] border-[#2563eb] text-white'
                        : 'bg-[#1e232d] border-[#323949] text-[#c9cfdc] hover:border-[#60a5fa]'
                    }`}
                  >
                    {bg.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setPreviewModal(null)}
                  className="ml-1 p-1.5 rounded-lg border border-[#323949] bg-[#1e232d] text-[#c9cfdc] hover:text-white cursor-pointer"
                  title="Đóng (Esc)"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
            <div
              className={`flex-1 min-h-0 flex items-center justify-center p-5 ${
                previewBg === 'light'
                  ? 'bg-[#f4f2ec]'
                  : previewBg === 'dark'
                  ? 'bg-[#090a0d]'
                  : 'bg-[#1e2235]'
              }`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={toPreviewDataUrl(previewModal.svg, previewModal.viewBox)}
                alt={previewModal.label}
                className="max-w-full max-h-[66vh] object-contain"
              />
            </div>
            {previewModal.desc && (
              <div className="px-4 py-2.5 border-t border-[#272d3a] text-[11px] text-[#a5aebf] leading-relaxed">
                {previewModal.desc}
              </div>
            )}
          </div>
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
            className={`px-1.5 py-0.5 rounded border text-[11px] cursor-pointer ${
              Array.isArray(scene.characterIds) && scene.characterIds.length === 0
                ? 'bg-[#fef2f2] border-[#fecaca] text-[#be123c] font-semibold'
                : 'bg-[#f8f9fb] border-[#e5e7eb] text-[#4b5563] hover:text-[#111827]'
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
                  className={`px-1.5 py-0.5 rounded border text-[11px] flex items-center gap-1 cursor-pointer transition ${
                    active
                      ? hasSvg
                        ? 'bg-[#f0fdf4] border-[#86efac] text-[#15803d] font-semibold'
                        : 'bg-[#eff6ff] border-[#93c5fd] text-[#1d4ed8] font-semibold'
                      : 'bg-[#f8f9fb] border-[#e5e7eb] text-[#4b5563] hover:text-[#111827]'
                  }`}
                  title={hasSvg ? 'Đã có SVG mẫu — sẽ tái sử dụng rig' : 'Chưa có mẫu — sẽ tạo mới tách biệt'}
                >
                  <span>{label}</span>
                  {active && <span className="font-normal">{hasSvg ? '· mẫu' : '· mới'}</span>}
                </button>
              );
            })}
          </div>
        ) : (
          <p className="text-[11px] text-[#4b5563]">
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
          className="studio-input flex-1 px-2 py-1 font-mono text-[11px]"
        />
        <datalist id={`dw-locs-${project.id}`}>
          {allKnownLocIds.map((lk) => (
            <option key={lk} value={lk} />
          ))}
        </datalist>
        {scene.locationKey && (
          <span
            className={`px-1.5 py-0.5 rounded text-[11px] font-medium shrink-0 ${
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
                  className={`px-1.5 py-0.5 rounded border text-[11px] flex items-center gap-1 cursor-pointer transition ${
                    active
                      ? hasSvg
                        ? 'bg-[#f0fdf4] border-[#86efac] text-[#15803d] font-semibold'
                        : 'bg-[#eff6ff] border-[#93c5fd] text-[#1d4ed8] font-semibold'
                      : 'bg-[#f8f9fb] border-[#e5e7eb] text-[#4b5563] hover:text-[#111827]'
                  }`}
                >
                  <span>{label}</span>
                  {active && <span className="font-normal">{hasSvg ? '· mẫu' : '· mới'}</span>}
                </button>
              );
            })}
          </div>
        </div>
      )}

    </div>
  );
}

import type {
  CharacterRigView,
  EntityDefinition,
  PuppetAppearance,
  PuppetExpression,
  PuppetHairStyle,
  PuppetOutfitStyle,
  PuppetPose,
  PuppetPropId,
  PuppetShotType,
  SceneItem,
} from '@/types/project';

function slug(raw: string): string {
  return (
    (raw || 'char')
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'char'
  );
}

function parseHex(hex: string): [number, number, number] {
  const clean = (hex || '').replace('#', '').trim();
  const full =
    clean.length === 3
      ? clean
          .split('')
          .map((c) => c + c)
          .join('')
      : clean;
  if (full.length !== 6 || !/^[0-9a-fA-F]{6}$/.test(full)) return [100, 116, 139];
  return [
    parseInt(full.slice(0, 2), 16),
    parseInt(full.slice(2, 4), 16),
    parseInt(full.slice(4, 6), 16),
  ];
}

function toHex(r: number, g: number, b: number): string {
  const cl = (n: number) => Math.max(0, Math.min(255, Math.round(n))).toString(16).padStart(2, '0');
  return `#${cl(r)}${cl(g)}${cl(b)}`;
}

function darkenHex(hex: string, factor = 0.72): string {
  const [r, g, b] = parseHex(hex);
  return toHex(r * factor, g * factor, b * factor);
}

function lightenHex(hex: string, amount = 0.16): string {
  const [r, g, b] = parseHex(hex);
  return toHex(r + (255 - r) * amount, g + (255 - g) * amount, b + (255 - b) * amount);
}

const COLOR_MAP: Array<[RegExp, string]> = [
  [/\b(pale|fair)\b|trắng\s*nhợt|nhợt/i, '#e4cfc0'],
  [/\b(dark skin|brown skin)\b|ngăm/i, '#a97b5b'],
  [/\b(gray|grey)\b|xám/i, '#5a6676'],
  [/\b(black)\b|đen/i, '#181c26'],
  [/\b(brown)\b|nâu/i, '#6c4932'],
  [/\b(red|crimson)\b|đỏ/i, '#b32833'],
  [/\b(blue|navy)\b|xanh\s*dương/i, '#274d7d'],
  [/\b(green|olive)\b|xanh\s*lá/i, '#2f6b4f'],
  [/\b(yellow|gold)\b|vàng/i, '#d49a24'],
  [/\b(white|cream)\b|trắng|kem/i, '#e2e6ec'],
  [/\b(pink)\b|hồng/i, '#d6658c'],
  [/\b(purple|violet)\b|tím/i, '#653e8d'],
];

function pickColorNear(text: string, keywordRe: RegExp, fallback: string): string {
  const m = keywordRe.exec(text);
  if (!m) return fallback;
  const windowText = text.slice(Math.max(0, m.index - 26), m.index + m[0].length + 22);
  for (const [re, hex] of COLOR_MAP) {
    if (re.test(windowText)) return hex;
  }
  return fallback;
}

/**
 * Infers a crisp deterministic PuppetAppearance (including outfitStyle!) directly
 * from a character's text description (0 tokens).
 */
export function inferPuppetAppearance(
  entity: Pick<EntityDefinition, 'id' | 'label' | 'visualDesc'>,
  styleIsDark = true
): PuppetAppearance {
  const text = `${entity.label} ${entity.visualDesc || ''}`;
  const lower = text.toLowerCase();

  let hairStyle: PuppetHairStyle = 'neat-short';
  if (/(gray hair|grey hair|older|55|50|60|trung niên|ông|bà|tóc bạc|hói)/i.test(lower)) {
    hairStyle = 'balding-gray';
  } else if (/(bob|tóc ngang vai|tóc ngắn nữ)/i.test(lower)) {
    hairStyle = 'bob';
  } else if (/(long hair|tóc dài|cô gái|woman|female)/i.test(lower)) {
    hairStyle = 'long';
  } else if (/(messy|rối|spiky|bù xù)/i.test(lower)) {
    hairStyle = 'messy-short';
  }

  let outfitStyle: PuppetOutfitStyle = 'tshirt';
  if (/(pajamas?|nightgown)|đồ\s*ngủ/i.test(lower)) outfitStyle = 'pajamas';
  else if (/(trench|long coat|overcoat)|măng[\s-]*tô|áo\s*choàng\s*dài/i.test(lower)) outfitStyle = 'coat';
  else if (/(suit|blazer|tuxedo)|vest|cà\s*vạt/i.test(lower)) outfitStyle = 'suit';
  else if (/(jacket)|áo\s*khoác/i.test(lower)) outfitStyle = 'jacket';
  else if (/(hoodie)|áo\s*mũ/i.test(lower)) outfitStyle = 'hoodie';
  else if (/(dress|gown)|váy\s*liền|đầm/i.test(lower)) outfitStyle = 'dress';
  else if (/(t-?shirt|tee)|áo\s*thun|áo\s*phông/i.test(lower)) outfitStyle = 'tshirt';
  else if (/\bshirt\b|sơ\s*mi/i.test(lower)) outfitStyle = 'shirt';

  const silhouette = /(silhouette|bóng đen|no eyes|no face|không mắt mũi)/i.test(lower);
  const darkCircles = /(dark circles|tired|quầng|mệt mỏi|exhausted)/i.test(lower);
  const build: PuppetAppearance['build'] = /(slim|thin|gầy|mảnh)/i.test(lower)
    ? 'slim'
    : /(broad|heavy|fat|to con|béo|mập)/i.test(lower)
    ? 'broad'
    : 'average';

  let defaultExpression: PuppetExpression = 'neutral';
  if (silhouette) defaultExpression = 'silhouette';
  else if (/(unsettling smile|creepy|wide smile|mỉm cười|cười bí ẩn|cười rợn)/i.test(lower))
    defaultExpression = 'creepy-smile';
  else if (/(tired|dark circles|mệt|exhausted)/i.test(lower)) defaultExpression = 'tired';
  else if (/(happy|cheerful|vui|hài)/i.test(lower)) defaultExpression = 'happy';

  const skinColor = silhouette
    ? '#0b0e14'
    : /\b(dark skin|brown skin)\b|ngăm/i.test(lower)
    ? '#a97b5b'
    : /\b(pale|fair)\b|nhợt/i.test(lower)
    ? '#e4cfc0'
    : '#dfbf9f';

  const shirtColor = silhouette
    ? '#121620'
    : pickColorNear(
        text,
        /\b(t-?shirt|shirt|jacket|coat|hoodie|suit|dress|pajamas?)\b|áo|váy|sơ\s*mi/i,
        outfitStyle === 'coat' ? '#232a36' : '#5a6676'
      );

  return {
    skinColor,
    hairColor: silhouette
      ? '#080a0f'
      : pickColorNear(text, /\b(hair)\b|tóc/i, hairStyle === 'balding-gray' ? '#8c96a4' : '#161a24'),
    hairStyle,
    outfitStyle,
    shirtColor,
    accentColor:
      outfitStyle === 'suit' ? '#8c1c24' : outfitStyle === 'jacket' ? '#dce2ea' : darkenHex(shirtColor, 0.7),
    pantsColor: silhouette
      ? '#0b0e14'
      : pickColorNear(text, /\b(pants|jeans|trousers|skirt)\b|quần/i, '#181d26'),
    shoeColor: '#10141c',
    outlineColor: styleIsDark ? '#06080e' : '#1f2937',
    rimColor: styleIsDark ? '#9ec0e6' : '#fff8e1',
    darkCircles,
    silhouette,
    build,
    defaultExpression,
    defaultProp: 'none',
  };
}

export interface PuppetDirective {
  view: CharacterRigView;
  mirror: boolean;
  pose: PuppetPose;
  expression: PuppetExpression;
  outfitStyle: PuppetOutfitStyle;
  heldProp: PuppetPropId;
  shot: PuppetShotType;
}

/**
 * Checks whether a secondary character is only heard over a phone call in this scene
 * (so Dorawave does NOT drop the caller standing physically inside the bedroom!).
 */
export function isRemotePhoneCaller(
  scene: SceneItem,
  charId: string,
  allCharIds: string[]
): boolean {
  if (allCharIds.length < 2) return false;
  const text = `${scene.visualPrompt || ''} ${scene.narration || ''}`.toLowerCase();
  const isPhoneCallScene =
    /\b(calls?\s+(?:the|his|her)?|calling|on the phone|phone to (?:his|her) ear|over the phone|other end of the line)\b|gọi điện|đầu dây bên kia|áp điện thoại|nghe máy/i.test(
      text
    );
  if (!isPhoneCallScene) return false;
  // Primary character is the first listed character (e.g. "nam"); remote caller is secondary ("landlord")
  return slug(allCharIds[0]) !== slug(charId);
}

/**
 * Reads a scene's visualPrompt + narration (+ optional user override) to pick the
 * best view, pose, expression, outfitStyle, hand-attached prop, and cinematic shot (0 tokens).
 */
export function detectPuppetDirective(
  scene: SceneItem,
  entity?: Pick<EntityDefinition, 'id' | 'label' | 'visualDesc'>,
  appearance?: PuppetAppearance
): PuppetDirective {
  const text = `${scene.visualPrompt || ''} ${scene.narration || ''}`;
  const lower = text.toLowerCase();
  const ov = scene.puppetOverride;
  const isDouble = Boolean(
    entity && /(double|bản sao|kẻ giống hệt|clone|doppelganger)/i.test(`${entity.id} ${entity.label}`)
  );

  // 0. Special cinematic framing shots
  let shot: PuppetShotType = ov?.shot || 'normal';
  if (!ov?.shot) {
    if (
      /\b(extreme close-?up of (?:a )?(?:black )?smartphone|close-?up of (?:a )?(?:black )?smartphone|smartphone screen)\b|cận cảnh.*điện thoại/i.test(
        lower
      )
    ) {
      shot = 'phone-closeup';
    } else if (/\b(extreme close-?up on eyes|close-?up of.*terrified face)\b|cận cảnh.*đôi mắt/i.test(lower)) {
      shot = 'eyes-closeup';
    } else if (/\b(peephole|circular view of an empty)\b|mắt thần/i.test(lower)) {
      shot = 'peephole-pov';
    }
  }

  // 1. View (4 directions via 3 base angles + mirror; scene.facingOverride is authoritative!)
  let view: CharacterRigView = ov?.view || 'front';
  let mirror = ov?.mirror ?? false;
  if (scene.facingOverride && scene.facingOverride !== 'auto') {
    if (scene.facingOverride === 'back') {
      view = 'back';
      mirror = false;
    } else if (scene.facingOverride === 'left') {
      view = 'side';
      mirror = true;
    } else if (scene.facingOverride === 'right') {
      view = 'side';
      mirror = false;
    } else {
      view = 'front';
      mirror = false;
    }
  } else if (!ov?.view) {
    if (
      /\b(from behind|rear view|back view|facing the door|facing away|turns? away|looking out)\b|sau lưng|phía sau|quay lưng|nhìn cửa/i.test(
        lower
      )
    ) {
      view = 'back';
    } else if (/\b(facing left|looking left|walks? left|turns? left)\b|sang trái|nhìn trái|quay trái/i.test(lower)) {
      view = 'side';
      mirror = true;
    } else if (
      /\b(side view|profile|walking|approaches?|approaching|facing right|looking right|walks? right|turns? right)\b|nghiêng|đi bộ|bước tới|sang phải|nhìn phải/i.test(
        lower
      )
    ) {
      view = 'side';
      mirror = false;
    }
  }

  // 2. Hand-attached prop
  let heldProp: PuppetPropId = ov?.heldProp || appearance?.defaultProp || 'none';
  if (!ov?.heldProp) {
    if (/\b(smartphone|phone|calling|text message)\b|điện thoại|gọi điện|tin nhắn/i.test(lower)) {
      heldProp = 'phone';
    } else if (/\b(binoculars?)\b|ống nhòm/i.test(lower)) {
      heldProp = 'binoculars';
    } else if (/\b(flashlight|torch)\b|đèn pin/i.test(lower)) {
      heldProp = 'flashlight';
    } else if (/\b(house key|tiny key|keys?)\b|chìa khóa/i.test(lower)) {
      heldProp = 'key';
    } else if (/\b(microphone|mic)\b|micro/i.test(lower)) {
      heldProp = 'mic';
    } else if (/\b(cup|mug|teacup|coffee)\b|tách\s*trà|cốc\s*nước|cái\s*cốc|cái\s*ly/i.test(lower)) {
      heldProp = 'cup';
    }
  }

  // 3. Outfit override from scene description (e.g. pajamas at desk!)
  let outfitStyle: PuppetOutfitStyle = ov?.outfitStyle || appearance?.outfitStyle || 'tshirt';
  if (!ov?.outfitStyle) {
    if (/(pajamas?|nightgown)|đồ\s*ngủ/i.test(lower)) outfitStyle = 'pajamas';
    else if (/(trench|long coat)|măng[\s-]*tô/i.test(lower)) outfitStyle = 'coat';
    else if (/(hoodie)/i.test(lower)) outfitStyle = 'hoodie';
    else if (/\bsuit\b|vest/i.test(lower)) outfitStyle = 'suit';
  }

  // 4. Pose
  let pose: PuppetPose = ov?.pose || 'stand';
  if (!ov?.pose) {
    if (
      /\b(lying|lie|asleep|in bed|on a narrow bed|on bed)\b|nằm|trên giường/i.test(lower) &&
      !/edge of a bed|sits?/i.test(lower)
    ) {
      pose = 'lie';
    } else if (/\b(sits?|sitting|desk|chair|edge of a bed|computer|typing)\b|ngồi|mép giường|bàn phím/i.test(lower)) {
      pose = 'sit';
    } else if (/\b(peephole|peeks?|peeking|leans? toward)\b|mắt thần|nhìn qua|ngó/i.test(lower)) {
      pose = 'peek';
    } else if (heldProp === 'phone' || /\b(phone to his ear|holding a phone)\b|áp điện thoại|cầm điện thoại/i.test(lower)) {
      pose = 'hold-phone';
    } else if (/\b(steps? backward|recoils?|terrified|shock|panicked)\b|lùi lại|giật mình|hoảng/i.test(lower) && !isDouble) {
      pose = 'scared';
    } else if (/\b(walking|walks?|approaches?|stepping|entering)\b|đi bộ|bước tới|bước vào/i.test(lower)) {
      pose = 'walk';
    } else if (/\b(pointing|points?)\b|chỉ tay/i.test(lower)) {
      pose = 'point';
    } else if (/\b(waving|waves?)\b|vẫy tay/i.test(lower)) {
      pose = 'wave';
    }
  }

  // 5. Expression (12 crisp emotions!)
  let expression: PuppetExpression = ov?.expression || appearance?.defaultExpression || 'neutral';
  if (!ov?.expression) {
    if (appearance?.silhouette) {
      expression = 'silhouette';
    } else if (
      isDouble ||
      /\b(wide smile|unsettling smile|faint.*smile|smiling)\b|mỉm cười|cười bí ẩn/i.test(lower)
    ) {
      expression = 'creepy-smile';
    } else if (/\b(crying|tears?)\b|khóc|rưng rưng/i.test(lower)) {
      expression = 'crying';
    } else if (/\b(sweat|nervous|trembling|cold sweat)\b|mồ hôi|run rẩy/i.test(lower)) {
      expression = 'nervous-sweat';
    } else if (/\b(blank|empty stare|soulless|frozen)\b|vô hồn|chết lặng|đông cứng/i.test(lower)) {
      expression = 'blank-stare';
    } else if (/\b(suspicious|squint|narrow)\b|nghi ngờ|nheo mắt/i.test(lower)) {
      expression = 'suspicious';
    } else if (/\b(terrified|shocked|eyes widen|horror|disbelief)\b|hoảng|sợ hãi|giật mình|trợn mắt/i.test(lower)) {
      expression = 'shocked';
    } else if (/\b(frightened|anxious|fear|cautious|scared)\b|lo lắng|căng thẳng|sợ/i.test(lower)) {
      expression = 'worried';
    } else if (/\b(tired|awake|exhausted|pale)\b|mệt|thức|mất ngủ/i.test(lower)) {
      expression = 'tired';
    } else if (/\b(angry|furious)\b|giận|tức/i.test(lower)) {
      expression = 'angry';
    } else if (/\b(happy|laugh|cheerful|comedy)\b|vui|cười tươi|hài/i.test(lower)) {
      expression = 'happy';
    }
  }

  return { view, mirror, pose, expression, outfitStyle, heldProp, shot };
}

interface PoseAngles {
  rootRot?: number;
  rootTx?: number;
  rootTy?: number;
  torsoRot?: number;
  headRot?: number;
  armL?: number;
  forearmL?: number;
  armR?: number;
  forearmR?: number;
  legL?: number;
  calfL?: number;
  legR?: number;
  calfR?: number;
}

const POSE_TABLE: Record<PuppetPose, PoseAngles> = {
  stand: { armL: 6, forearmL: -6, armR: -6, forearmR: 6, legL: 2, calfL: 0, legR: -2, calfR: 0 },
  walk: { torsoRot: 5, headRot: -3, armL: 24, forearmL: -14, armR: -32, forearmR: -28, legL: 24, calfL: -14, legR: -22, calfR: -20 },
  sit: { rootTy: 95, torsoRot: 5, headRot: -4, armL: 16, forearmL: -58, armR: -18, forearmR: -62, legL: -78, calfL: 78, legR: -70, calfR: 72 },
  lie: { rootRot: -88, rootTx: 130, rootTy: -210, torsoRot: 0, headRot: 14, armL: 14, forearmL: -24, armR: -20, forearmR: -44, legL: 4, calfL: -8, legR: -6, calfR: 12 },
  'hold-phone': { torsoRot: -2, headRot: -5, armL: 6, forearmL: -10, armR: -112, forearmR: -113, legL: 2, legR: -2 },
  peek: { torsoRot: 8, headRot: -4, armL: -18, forearmL: -26, armR: -24, forearmR: -32, legL: -4, calfL: 6, legR: 8, calfR: -6 },
  scared: { torsoRot: -7, headRot: 4, armL: 108, forearmL: 112, armR: -108, forearmR: -112, legL: 10, calfL: -8, legR: -14, calfR: 12 },
  wave: { torsoRot: -3, headRot: 4, armL: 6, forearmL: -6, armR: -126, forearmR: -28, legL: 2, legR: -2 },
  point: { torsoRot: 3, headRot: -2, armL: 8, forearmL: -8, armR: -84, forearmR: -6, legL: 3, legR: -4 },
};

function renderPropMarkup(prop: PuppetPropId, outline: string): string {
  if (prop === 'none') return '';
  switch (prop) {
    case 'phone':
      return `<g id="held-phone"><rect x="-17" y="-50" width="34" height="62" rx="6" fill="#0d111a" stroke="${outline}" stroke-width="3.2"/><rect x="-13" y="-43" width="26" height="46" rx="2.5" fill="#dbeafe"/><rect x="-10" y="-36" width="20" height="8" rx="2" fill="#93c5fd"/><rect x="-10" y="-24" width="14" height="4.5" rx="1.5" fill="#60a5fa"/><path d="M-10 -41 L7 -10 M5 -34 L-7 -12" stroke="#475569" stroke-width="1.3" opacity="0.55"/></g>`;
    case 'key':
      return `<g id="held-key"><circle cx="0" cy="-12" r="11" fill="none" stroke="#d4a017" stroke-width="5"/><circle cx="0" cy="-12" r="11" fill="none" stroke="${outline}" stroke-width="1.5"/><path d="M0 -1 V32 H11 M0 22 H8" stroke="#d4a017" stroke-width="4.5" stroke-linecap="round" fill="none"/></g>`;
    case 'flashlight':
      return `<g id="held-flashlight"><rect x="-11" y="-14" width="22" height="46" rx="4" fill="#334155" stroke="${outline}" stroke-width="3.2"/><path d="M-13 -14 L13 -14 L20 -30 L-20 -30 Z" fill="#475569" stroke="${outline}" stroke-width="3.2"/><ellipse cx="0" cy="-30" rx="17" ry="5.5" fill="#fef08a"/></g>`;
    case 'cup':
      return `<g id="held-cup"><rect x="-15" y="-26" width="30" height="34" rx="5" fill="#f1f5f9" stroke="${outline}" stroke-width="3.2"/><path d="M15 -19 Q26 -19 26 -9 Q26 1 15 1" fill="none" stroke="${outline}" stroke-width="3.2"/><ellipse cx="0" cy="-24" rx="13" ry="3.8" fill="#7c2d12"/></g>`;
    case 'mic':
      return `<g id="held-mic"><rect x="-7" y="-22" width="14" height="44" rx="6" fill="#1e293b" stroke="${outline}" stroke-width="3.2"/><ellipse cx="0" cy="-29" rx="14" ry="16" fill="#94a3b8" stroke="${outline}" stroke-width="3.2"/><path d="M-12 -29 H12 M0 -45 V-13" stroke="#334155" stroke-width="2"/></g>`;
    case 'binoculars':
      return `<g id="held-binoculars"><rect x="-25" y="-18" width="21" height="34" rx="6" fill="#1e293b" stroke="${outline}" stroke-width="3.2"/><rect x="4" y="-18" width="21" height="34" rx="6" fill="#1e293b" stroke="${outline}" stroke-width="3.2"/><rect x="-6" y="-8" width="12" height="12" fill="#334155" stroke="${outline}" stroke-width="2"/><circle cx="-14.5" cy="-18" r="7.5" fill="#38bdf8" stroke="${outline}" stroke-width="2.6"/><circle cx="14.5" cy="-18" r="7.5" fill="#38bdf8" stroke="${outline}" stroke-width="2.6"/></g>`;
    default:
      return '';
  }
}

function renderHairBack(
  style: PuppetHairStyle,
  hair: string,
  hairDark: string,
  rim: string,
  outline: string,
  view: CharacterRigView
): string {
  if (view === 'back') {
    if (style === 'long') {
      return `<path d="M234 152 Q226 238 240 318 Q300 332 360 318 Q374 238 366 152 Q358 76 300 76 Q242 76 234 152 Z" fill="${hair}" stroke="${outline}" stroke-width="4" stroke-linejoin="round"/><path d="M262 110 Q300 94 338 110" fill="none" stroke="${rim}" stroke-width="2.4" opacity="0.28"/>`;
    }
    if (style === 'bob') {
      return `<path d="M236 148 Q232 214 248 242 Q300 256 352 242 Q368 214 364 148 Q356 80 300 80 Q244 80 236 148 Z" fill="${hair}" stroke="${outline}" stroke-width="4" stroke-linejoin="round"/>`;
    }
    if (style === 'balding-gray') {
      return `<path d="M242 154 Q240 208 256 226 Q300 234 344 226 Q360 208 358 154 Q348 118 300 118 Q252 118 242 154 Z" fill="${hair}" stroke="${outline}" stroke-width="4"/>`;
    }
    return `<path d="M234 152 Q232 206 252 228 Q300 240 348 228 Q368 206 366 152 Q356 78 300 78 Q244 78 234 152 Z" fill="${hair}" stroke="${outline}" stroke-width="4" stroke-linejoin="round"/><path d="M254 222 L268 200 L284 224 L300 200 L316 224 L332 200 L346 222" fill="${hairDark}" opacity="0.7"/><path d="M258 106 Q300 88 342 106" fill="none" stroke="${rim}" stroke-width="2.6" opacity="0.32" stroke-linecap="round"/>`;
  }
  if (style === 'long') {
    return `<path d="M232 154 Q224 252 240 322 H360 Q376 252 368 154 Q358 78 300 78 Q242 78 232 154 Z" fill="${hairDark}" stroke="${outline}" stroke-width="4"/>`;
  }
  if (style === 'bob') {
    return `<path d="M234 148 Q228 216 248 246 H352 Q372 216 366 148 Q358 80 300 80 Q242 80 234 148 Z" fill="${hairDark}" stroke="${outline}" stroke-width="4"/>`;
  }
  return `<path d="M238 158 Q236 92 300 80 Q364 92 362 158 L350 182 H250 Z" fill="${hairDark}" stroke="${outline}" stroke-width="3"/>`;
}

function renderHairFront(
  style: PuppetHairStyle,
  hair: string,
  rim: string,
  outline: string,
  view: CharacterRigView
): string {
  if (view === 'back') return '';
  if (view === 'side') {
    if (style === 'balding-gray') {
      return `<path d="M238 164 Q240 116 280 104 Q266 136 274 174 L254 198 Q240 188 238 164 Z" fill="${hair}" stroke="${outline}" stroke-width="3.8"/>`;
    }
    if (style === 'messy-short') {
      return `<path d="M238 172 Q226 98 294 80 Q342 80 364 118 L348 134 L336 112 L318 140 L298 118 L280 144 L264 186 Q242 198 238 172 Z" fill="${hair}" stroke="${outline}" stroke-width="3.8" stroke-linejoin="round"/><path d="M262 104 Q306 88 338 108" fill="none" stroke="${rim}" stroke-width="2.6" opacity="0.34" stroke-linecap="round"/>`;
    }
    return `<path d="M238 170 Q232 90 298 80 Q348 82 362 122 Q334 128 302 130 Q278 148 264 188 Q242 198 238 170 Z" fill="${hair}" stroke="${outline}" stroke-width="3.8" stroke-linejoin="round"/>`;
  }
  if (style === 'balding-gray') {
    return `<path d="M238 158 Q240 118 264 112 L254 170 Z M362 158 Q360 118 336 112 L346 170 Z" fill="${hair}" stroke="${outline}" stroke-width="3.5" stroke-linejoin="round"/>`;
  }
  if (style === 'messy-short') {
    return `<path d="M236 172 Q228 96 300 78 Q372 96 364 172 L352 142 L338 168 L322 128 L302 162 L286 126 L268 164 L250 138 Z" fill="${hair}" stroke="${outline}" stroke-width="3.8" stroke-linejoin="round"/><path d="M244 168 Q246 192 252 198 M356 168 Q354 192 348 198" stroke="${hair}" stroke-width="7" stroke-linecap="round"/><path d="M260 104 Q300 84 342 104" fill="none" stroke="${rim}" stroke-width="2.8" opacity="0.36" stroke-linecap="round"/>`;
  }
  return `<path d="M236 168 Q232 88 300 78 Q368 88 364 168 Q346 128 300 120 Q254 128 236 168 Z" fill="${hair}" stroke="${outline}" stroke-width="3.8" stroke-linejoin="round"/><path d="M260 104 Q300 86 340 104" fill="none" stroke="${rim}" stroke-width="2.6" opacity="0.34" stroke-linecap="round"/>`;
}

function renderFace(
  expr: PuppetExpression,
  view: CharacterRigView,
  outline: string,
  darkCircles?: boolean
): string {
  if (view === 'back' || expr === 'silhouette') return '';
  const isSide = view === 'side';
  const lx = isSide ? 328 : 275;
  const rx = isSide ? 328 : 325;
  const eyeY = 176;
  const mx = isSide ? 336 : 300;
  const nose = isSide
    ? `<path d="M350 176 L364 198 L348 203" fill="none" stroke="${outline}" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/>`
    : `<path d="M300 182 L296 202 L305 204" fill="none" stroke="${outline}" stroke-width="2.2" stroke-linecap="round" opacity="0.58"/>`;

  const circles =
    darkCircles || expr === 'tired' || expr === 'blank-stare'
      ? isSide
        ? `<path d="M316 188 Q328 196 339 188" fill="none" stroke="#475569" stroke-width="3" opacity="0.48" stroke-linecap="round"/>`
        : `<path d="M262 188 Q275 197 289 188 M311 188 Q325 197 338 188" fill="none" stroke="#475569" stroke-width="3" opacity="0.48" stroke-linecap="round"/>`
      : '';

  const sweatDrop =
    expr === 'nervous-sweat' || expr === 'shocked'
      ? `<path d="M${isSide ? 292 : 344} 148 Q${isSide ? 286 : 352} 162 ${isSide ? 292 : 344} 168 Q${isSide ? 298 : 336} 162 ${isSide ? 292 : 344} 148 Z" fill="#bae6fd" stroke="${outline}" stroke-width="1.8" opacity="0.9"/>`
      : '';

  const tearDrops =
    expr === 'crying'
      ? `<path d="M${lx - 4} 189 Q${lx - 6} 206 ${lx - 2} 212 M${rx + 4} 189 Q${rx + 6} 206 ${rx + 2} 212" fill="none" stroke="#93c5fd" stroke-width="3" stroke-linecap="round"/>`
      : '';

  const animeEye = (cx: number, rX: number, rY: number, pupilR: number, glint = true) =>
    `<g><ellipse cx="${cx}" cy="${eyeY}" rx="${rX}" ry="${rY}" fill="#f8fafc" stroke="${outline}" stroke-width="2.4"/><path d="M${cx - rX - 1} ${eyeY - rY * 0.45} Q${cx} ${eyeY - rY - 2} ${cx + rX + 1} ${eyeY - rY * 0.45}" fill="none" stroke="${outline}" stroke-width="4" stroke-linecap="round"/><circle cx="${cx}" cy="${eyeY + 1}" r="${pupilR}" fill="${outline}"/>${glint ? `<circle cx="${cx - 2.4}" cy="${eyeY - 2.2}" r="1.8" fill="#ffffff"/><circle cx="${cx + 2}" cy="${eyeY + 2.5}" r="0.9" fill="#cbd5e1"/>` : ''}</g>`;

  let eyes = '';
  let brows = '';
  let mouth = '';

  switch (expr) {
    case 'shocked':
      eyes = isSide ? animeEye(lx, 9, 12, 2.4) : `${animeEye(lx, 11, 13, 2.5)}${animeEye(rx, 11, 13, 2.5)}`;
      brows = isSide
        ? `<path d="M316 150 Q328 142 340 150" fill="none" stroke="${outline}" stroke-width="3.6" stroke-linecap="round"/>`
        : `<path d="M261 154 Q275 142 290 152 M310 152 Q325 142 339 154" fill="none" stroke="${outline}" stroke-width="3.6" stroke-linecap="round"/>`;
      mouth = `<path d="M${mx - (isSide ? 7 : 10)} 214 Q${mx} 208 ${mx + (isSide ? 7 : 10)} 214 Q${mx + (isSide ? 9 : 12)} 234 ${mx} 236 Q${mx - (isSide ? 9 : 12)} 234 ${mx - (isSide ? 7 : 10)} 214 Z" fill="#2b1117" stroke="${outline}" stroke-width="2.8"/>`;
      break;
    case 'blank-stare':
      eyes = isSide ? animeEye(lx, 9, 10, 2.2, false) : `${animeEye(lx, 10, 10, 2.4, false)}${animeEye(rx, 10, 10, 2.4, false)}`;
      brows = isSide
        ? `<path d="M316 160 H340" stroke="${outline}" stroke-width="2.8" stroke-linecap="round"/>`
        : `<path d="M262 160 H288 M312 160 H338" stroke="${outline}" stroke-width="2.8" stroke-linecap="round"/>`;
      mouth = `<path d="M${mx - 10} 222 H${mx + 10}" stroke="${outline}" stroke-width="2.8" stroke-linecap="round"/>`;
      break;
    case 'creepy-smile':
      eyes = isSide ? animeEye(lx, 9, 7, 2.2, false) : `${animeEye(lx, 10, 7.5, 2.4, false)}${animeEye(rx, 10, 7.5, 2.4, false)}`;
      brows = isSide
        ? `<path d="M316 162 L340 158" stroke="${outline}" stroke-width="3" stroke-linecap="round"/>`
        : `<path d="M262 160 L289 164 M311 164 L338 160" stroke="${outline}" stroke-width="3" stroke-linecap="round"/>`;
      mouth = isSide
        ? `<path d="M314 218 Q336 238 352 212" fill="none" stroke="${outline}" stroke-width="3.4" stroke-linecap="round"/>`
        : `<path d="M266 212 Q300 248 334 212 Q300 226 266 212 Z" fill="#f8fafc" stroke="${outline}" stroke-width="3" stroke-linejoin="round"/><path d="M276 220 Q300 232 324 220" fill="none" stroke="${outline}" stroke-width="1.3" opacity="0.5"/>`;
      break;
    case 'worried':
    case 'nervous-sweat':
    case 'crying':
      eyes = isSide ? animeEye(lx, 9, 9.5, 3.8) : `${animeEye(lx, 10, 10, 4)}${animeEye(rx, 10, 10, 4)}`;
      brows = isSide
        ? `<path d="M316 156 L340 163" stroke="${outline}" stroke-width="3.4" stroke-linecap="round"/>`
        : `<path d="M260 163 L289 154 M311 154 L340 163" stroke="${outline}" stroke-width="3.4" stroke-linecap="round"/>`;
      mouth = `<path d="M${mx - (isSide ? 9 : 14)} 225 Q${mx} 214 ${mx + (isSide ? 7 : 14)} 225" fill="none" stroke="${outline}" stroke-width="2.8" stroke-linecap="round"/>`;
      break;
    case 'suspicious':
      eyes = isSide ? animeEye(lx, 9, 5, 2.8) : `${animeEye(lx, 10, 5.5, 3)}${animeEye(rx, 10, 5.5, 3)}`;
      brows = isSide
        ? `<path d="M316 164 H340" stroke="${outline}" stroke-width="3.4" stroke-linecap="round"/>`
        : `<path d="M262 162 L288 166 M312 166 L338 158" stroke="${outline}" stroke-width="3.4" stroke-linecap="round"/>`;
      mouth = `<path d="M${mx - 11} 222 Q${mx} 220 ${mx + 12} 218" fill="none" stroke="${outline}" stroke-width="2.8" stroke-linecap="round"/>`;
      break;
    case 'tired':
      eyes = isSide ? animeEye(lx, 9, 6.2, 3.2) : `${animeEye(lx, 10, 6.5, 3.4)}${animeEye(rx, 10, 6.5, 3.4)}`;
      brows = isSide
        ? `<path d="M316 160 L338 164" stroke="${outline}" stroke-width="3" stroke-linecap="round"/>`
        : `<path d="M262 164 L288 160 M312 160 L338 164" stroke="${outline}" stroke-width="3" stroke-linecap="round"/>`;
      mouth = `<path d="M${mx - 11} 222 H${mx + (isSide ? 8 : 11)}" stroke="${outline}" stroke-width="2.8" stroke-linecap="round"/>`;
      break;
    case 'angry':
      eyes = isSide ? animeEye(lx, 9, 6.8, 3.4) : `${animeEye(lx, 10, 7, 3.6)}${animeEye(rx, 10, 7, 3.6)}`;
      brows = isSide
        ? `<path d="M314 152 L340 164" stroke="${outline}" stroke-width="4" stroke-linecap="round"/>`
        : `<path d="M260 152 L289 166 M311 166 L340 152" stroke="${outline}" stroke-width="4" stroke-linecap="round"/>`;
      mouth = `<path d="M${mx - 12} 225 Q${mx} 214 ${mx + 12} 225" fill="none" stroke="${outline}" stroke-width="3.2" stroke-linecap="round"/>`;
      break;
    case 'happy':
      eyes = isSide
        ? `<path d="M318 178 Q328 164 338 178" fill="none" stroke="${outline}" stroke-width="3.5" stroke-linecap="round"/>`
        : `<path d="M265 178 Q275 164 286 178 M314 178 Q325 164 335 178" fill="none" stroke="${outline}" stroke-width="3.5" stroke-linecap="round"/>`;
      brows = isSide
        ? `<path d="M316 156 Q328 148 338 156" fill="none" stroke="${outline}" stroke-width="3" stroke-linecap="round"/>`
        : `<path d="M262 156 Q275 148 288 156 M312 156 Q325 148 338 156" fill="none" stroke="${outline}" stroke-width="3" stroke-linecap="round"/>`;
      mouth = `<path d="M${mx - 15} 216 Q${mx} 238 ${mx + (isSide ? 11 : 15)} 216 Z" fill="#f8fafc" stroke="${outline}" stroke-width="2.8"/>`;
      break;
    default:
      eyes = isSide ? animeEye(lx, 9, 8.8, 3.8) : `${animeEye(lx, 10, 9.2, 4)}${animeEye(rx, 10, 9.2, 4)}`;
      brows = isSide
        ? `<path d="M316 158 L338 158" stroke="${outline}" stroke-width="3.2" stroke-linecap="round"/>`
        : `<path d="M262 158 L288 158 M312 158 L338 158" stroke="${outline}" stroke-width="3.2" stroke-linecap="round"/>`;
      mouth = `<path d="M${mx - 11} 221 Q${mx} 225 ${mx + (isSide ? 8 : 11)} 221" fill="none" stroke="${outline}" stroke-width="2.8" stroke-linecap="round"/>`;
  }

  return `${circles}${eyes}${brows}${nose}${mouth}${sweatDrop}${tearDrops}`;
}

function renderOutfitDetails(
  outfit: PuppetOutfitStyle,
  id: string,
  torsoW: number,
  accent: string,
  shirtDark: string,
  outline: string,
  view: CharacterRigView
): string {
  const half = torsoW / 2;
  const base = `<path d="M${300 - half} 312 Q300 288 ${300 + half} 312 L${300 + half - 14} 516 Q300 532 ${300 - half + 14} 516 Z" fill="url(#pup-${id}-shirt)" stroke="${outline}" stroke-width="4" stroke-linejoin="round"/>`;
  if (view === 'back') {
    const seam =
      outfit === 'coat'
        ? `<path d="M300 320 V524 M${300 - half + 10} 468 H${300 + half - 10}" stroke="${outline}" stroke-width="2.5" opacity="0.5"/>`
        : `<path d="M${300 - 24} 308 Q300 318 ${300 + 24} 308" fill="none" stroke="${outline}" stroke-width="2.5" opacity="0.45"/>`;
    return `${base}${seam}`;
  }
  switch (outfit) {
    case 'shirt':
      return `${base}<path d="M276 298 L300 328 L272 332 Z M324 298 L300 328 L328 332 Z" fill="url(#pup-${id}-shirt)" stroke="${outline}" stroke-width="3" stroke-linejoin="round"/><path d="M300 328 V520" stroke="${outline}" stroke-width="2.5" opacity="0.55"/><circle cx="300" cy="356" r="3" fill="${outline}"/><circle cx="300" cy="396" r="3" fill="${outline}"/><circle cx="300" cy="436" r="3" fill="${outline}"/>`;
    case 'jacket':
      return `${base}<path d="M280 298 L320 298 L314 522 H286 Z" fill="${accent}" stroke="${outline}" stroke-width="2.8"/><path d="M272 298 L286 352 L284 520 M328 298 L314 352 L316 520" fill="none" stroke="${outline}" stroke-width="3.2"/>`;
    case 'coat':
      return `<path d="M${300 - half - 4} 312 Q300 286 ${300 + half + 4} 312 L${300 + half + 10} 618 Q300 634 ${300 - half - 10} 618 Z" fill="url(#pup-${id}-shirt)" stroke="${outline}" stroke-width="4" stroke-linejoin="round"/><path d="M272 300 L300 356 L328 300 M300 356 V624" fill="none" stroke="${outline}" stroke-width="3"/><rect x="${300 - half + 4}" y="468" width="${torsoW - 8}" height="14" rx="4" fill="${shirtDark}" stroke="${outline}" stroke-width="2.8"/>`;
    case 'hoodie':
      return `${base}<path d="M262 302 Q300 344 338 302" fill="${shirtDark}" stroke="${outline}" stroke-width="3.4"/><path d="M288 326 V374 M312 326 V374" stroke="${accent}" stroke-width="3" stroke-linecap="round"/><path d="M${300 - 38} 444 H${300 + 38} L${300 + 48} 494 H${300 - 48} Z" fill="${shirtDark}" opacity="0.45" stroke="${outline}" stroke-width="2.4"/>`;
    case 'pajamas':
      return `${base}<path d="M274 302 L300 336 L326 302" fill="none" stroke="${outline}" stroke-width="3"/><path d="M${300 - half + 20} 318 V512 M${300 - 22} 312 V520 M${300 + 22} 312 V520 M${300 + half - 20} 318 V512" stroke="${accent}" stroke-width="3" opacity="0.55"/>`;
    case 'suit':
      return `${base}<path d="M280 298 L320 298 L300 392 Z" fill="#f1f5f9" stroke="${outline}" stroke-width="2.6"/><path d="M295 316 L305 316 L309 398 L300 412 L291 398 Z" fill="${accent}" stroke="${outline}" stroke-width="2.2"/><path d="M272 298 L294 388 L300 520 M328 298 L306 388" fill="none" stroke="${outline}" stroke-width="3.2"/>`;
    case 'dress':
      return `<path d="M${300 - half + 8} 312 Q300 290 ${300 + half - 8} 312 L${300 + 42} 456 L${300 + half + 18} 658 Q300 676 ${300 - half - 18} 658 L${300 - 42} 456 Z" fill="url(#pup-${id}-shirt)" stroke="${outline}" stroke-width="4" stroke-linejoin="round"/><rect x="256" y="448" width="88" height="12" rx="4" fill="${accent}" stroke="${outline}" stroke-width="2.6"/>`;
    default:
      return `${base}<path d="M274 302 Q300 328 326 302" fill="none" stroke="${outline}" stroke-width="3.5" opacity="0.72"/><path d="M${300 - half + 18} 422 Q300 434 ${300 + half - 18} 418" fill="none" stroke="${shirtDark}" stroke-width="3" opacity="0.45" stroke-linecap="round"/>`;
  }
}

export interface RenderPuppetOptions {
  view?: CharacterRigView;
  mirror?: boolean;
  pose?: PuppetPose;
  expression?: PuppetExpression;
  outfitStyle?: PuppetOutfitStyle;
  heldProp?: PuppetPropId;
  standalone?: boolean;
}

/**
 * Renders a smooth, tapered 2D comic/anime articulated character rig
 * (viewBox 0 0 600 900) using cubic Bézier paths, 8 outfit styles,
 * 12 expressions, 3 views (+ mirrored left), 9 poses, and hand-attached props.
 */
export function renderPuppetSvg(
  entityId: string,
  appearance: PuppetAppearance,
  opts: RenderPuppetOptions = {}
): { svg: string; rigIds: string[]; pivots: Record<string, string>; viewBox: string } {
  const id = slug(entityId);
  const p = `char-${id}`;
  const view: CharacterRigView = opts.view || 'front';
  const pose: PuppetPose = opts.pose || 'stand';
  const expression: PuppetExpression = opts.expression || appearance.defaultExpression || 'neutral';
  const outfit: PuppetOutfitStyle = opts.outfitStyle || appearance.outfitStyle || 'tshirt';
  const heldProp: PuppetPropId = opts.heldProp || 'none';
  const angles = POSE_TABLE[pose] || POSE_TABLE.stand;

  const skin = appearance.skinColor || '#dfbf9f';
  const skinDark = darkenHex(skin, 0.8);
  const hair = appearance.hairColor || '#161a24';
  const hairDark = darkenHex(hair, 0.68);
  const shirt = appearance.shirtColor || '#5a6676';
  const shirtDark = darkenHex(shirt, 0.7);
  const shirtLight = lightenHex(shirt, 0.14);
  const accent = appearance.accentColor || '#dce2ea';
  const pants = appearance.pantsColor || '#181d26';
  const pantsDark = darkenHex(pants, 0.7);
  const shoe = appearance.shoeColor || '#10141c';
  const outline = appearance.outlineColor || '#06080e';
  const rim = appearance.rimColor || '#9ec0e6';

  const torsoW =
    view === 'side'
      ? appearance.build === 'broad'
        ? 96
        : 80
      : appearance.build === 'slim'
      ? 124
      : appearance.build === 'broad'
      ? 162
      : 140;
  const shoulderOff = view === 'side' ? 8 : Math.round(torsoW / 2 - 4);
  const legOff = view === 'side' ? 4 : appearance.build === 'slim' ? 28 : 34;

  const rot = (deg: number | undefined, px: number, py: number) =>
    deg ? ` transform="rotate(${deg} ${px} ${py})"` : '';

  const rootTransforms: string[] = [];
  if (angles.rootTx || angles.rootTy) rootTransforms.push(`translate(${angles.rootTx || 0},${angles.rootTy || 0})`);
  if (angles.rootRot) rootTransforms.push(`rotate(${angles.rootRot} 300 500)`);
  if (opts.mirror) rootTransforms.push('translate(600,0) scale(-1,1)');
  const rootTransformAttr = rootTransforms.length > 0 ? ` transform="${rootTransforms.join(' ')}"` : '';

  const legGroup = (side: 'l' | 'r', cx: number, fill: string, legRot?: number, calfRot?: number) => {
    const dir = view === 'side' ? 16 : side === 'l' ? -4 : 4;
    return `<g id="${p}-leg-${side}" data-pivot="${cx},510"${rot(legRot, cx, 510)}>
      <path d="M${cx - 22} 504 Q${cx - 25} 585 ${cx - 19} 668 Q${cx} 676 ${cx + 19} 668 Q${cx + 25} 585 ${cx + 22} 504 Z" fill="${fill}" stroke="${outline}" stroke-width="4" stroke-linejoin="round"/>
      <g id="${p}-calf-${side}" data-pivot="${cx},658"${rot(calfRot, cx, 658)}>
        <path d="M${cx - 19} 654 Q${cx - 21} 734 ${cx - 14} 816 H${cx + 14} Q${cx + 21} 734 ${cx + 19} 654 Z" fill="${fill}" stroke="${outline}" stroke-width="4" stroke-linejoin="round"/>
        <path d="M${cx - 17} 808 Q${cx} 802 ${cx + 16 + dir} 822 Q${cx + 24 + dir} 838 ${cx + 18 + dir} 844 H${cx - 20} Q${cx - 24} 828 ${cx - 17} 808 Z" fill="${shoe}" stroke="${outline}" stroke-width="4" stroke-linejoin="round"/>
        <path d="M${cx - 19} 838 H${cx + 18 + dir}" stroke="#475569" stroke-width="2.5" stroke-linecap="round"/>
      </g>
    </g>`;
  };

  const isLongSleeve = outfit === 'shirt' || outfit === 'jacket' || outfit === 'coat' || outfit === 'hoodie' || outfit === 'pajamas' || outfit === 'suit';
  const armGroup = (side: 'l' | 'r', sx: number, sleeveFill: string, skinFill: string, armRot?: number, foreRot?: number, prop?: PuppetPropId) => {
    const foreFill = isLongSleeve ? sleeveFill : skinFill;
    const handProp =
      prop && prop !== 'none'
        ? `<g id="${p}-hand-${side}" transform="translate(${sx},548)">${renderPropMarkup(prop, outline)}</g>`
        : '';
    return `<g id="${p}-arm-${side}" data-pivot="${sx},330"${rot(armRot, sx, 330)}>
      <path d="M${sx - 18} 322 Q${sx} 308 ${sx + 18} 322 L${sx + 16} 436 Q${sx} 444 ${sx - 16} 436 Z" fill="${sleeveFill}" stroke="${outline}" stroke-width="3.8" stroke-linejoin="round"/>
      <g id="${p}-forearm-${side}" data-pivot="${sx},434"${rot(foreRot, sx, 434)}>
        <path d="M${sx - 15} 426 Q${sx - 16} 488 ${sx - 12} 540 H${sx + 12} Q${sx + 16} 488 ${sx + 15} 426 Z" fill="${foreFill}" stroke="${outline}" stroke-width="3.8" stroke-linejoin="round"/>
        <path d="M${sx - 14} 538 Q${sx - 16} 558 ${sx - 6} 564 Q${sx + 6} 566 ${sx + 14} 556 Q${sx + 16} 542 ${sx + 10} 536 Z" fill="${skinFill}" stroke="${outline}" stroke-width="3.6" stroke-linejoin="round"/>
        ${handProp}
      </g>
    </g>`;
  };

  const headShape =
    view === 'side'
      ? `<path d="M250 166 Q254 96 312 104 Q358 110 356 172 Q358 206 346 226 Q326 246 296 242 Q256 232 250 166 Z" fill="url(#pup-${id}-skin)" stroke="${outline}" stroke-width="4" stroke-linejoin="round"/>`
      : `<path d="M242 162 Q242 96 300 96 Q358 96 358 162 Q358 214 332 238 Q314 252 300 252 Q286 252 268 238 Q242 214 242 162 Z" fill="url(#pup-${id}-skin)" stroke="${outline}" stroke-width="4" stroke-linejoin="round"/>`;

  const headSvg = `<g id="${p}-head" data-pivot="300,264"${rot(angles.headRot, 300, 264)}>
    ${view !== 'back' ? renderHairBack(appearance.hairStyle, hair, hairDark, rim, outline, view) : ''}
    <path d="M280 238 V298 Q300 310 320 298 V238 Z" fill="${skinDark}" stroke="${outline}" stroke-width="4" stroke-linejoin="round"/>
    ${
      view !== 'side'
        ? `<path d="M244 174 Q230 176 234 194 Q236 206 246 202 Z M356 174 Q370 176 366 194 Q364 206 354 202 Z" fill="${skinDark}" stroke="${outline}" stroke-width="3.6"/>`
        : `<ellipse cx="268" cy="186" rx="11" ry="15" fill="${skinDark}" stroke="${outline}" stroke-width="3.6"/>`
    }
    ${headShape}
    ${renderFace(expression, view, outline, appearance.darkCircles)}
    ${view === 'back' ? renderHairBack(appearance.hairStyle, hair, hairDark, rim, outline, view) : renderHairFront(appearance.hairStyle, hair, rim, outline, view)}
  </g>`;

  const torsoSvg = `<g id="${p}-torso" data-pivot="300,508"${rot(angles.torsoRot, 300, 508)}>
    ${armGroup('l', 300 - shoulderOff, shirtDark, skinDark, angles.armL, angles.forearmL)}
    ${renderOutfitDetails(outfit, id, torsoW, accent, shirtDark, outline, view)}
    <path d="M${300 - torsoW / 2 + 12} 316 Q${300 - torsoW / 2 + 4} 410 ${300 - torsoW / 2 + 18} 508" fill="none" stroke="${rim}" stroke-width="2.6" opacity="0.28" stroke-linecap="round"/>
    ${headSvg}
    ${armGroup('r', 300 + shoulderOff, shirt, skin, angles.armR, angles.forearmR, heldProp)}
  </g>`;

  const defs = `<defs>
    <linearGradient id="pup-${id}-skin" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${skin}"/><stop offset="100%" stop-color="${skinDark}"/></linearGradient>
    <linearGradient id="pup-${id}-shirt" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="${shirtLight}"/><stop offset="55%" stop-color="${shirt}"/><stop offset="100%" stop-color="${shirtDark}"/></linearGradient>
    <linearGradient id="pup-${id}-pants" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${pants}"/><stop offset="100%" stop-color="${pantsDark}"/></linearGradient>
  </defs>`;

  const legsSvg =
    outfit === 'dress'
      ? `${legGroup('l', 300 - legOff, skinDark, angles.legL, angles.calfL)}${legGroup('r', 300 + legOff, skin, angles.legR, angles.calfR)}`
      : `${legGroup('l', 300 - legOff, pantsDark, angles.legL, angles.calfL)}${legGroup('r', 300 + legOff, `url(#pup-${id}-pants)`, angles.legR, angles.calfR)}`;

  const body = `<g id="${p}-root" data-pivot="300,840"${rootTransformAttr}>${legsSvg}${torsoSvg}</g>`;
  const svg =
    opts.standalone === false
      ? `${defs}${body}`
      : `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 900">${defs}${body}</svg>`;

  const rigIds = [
    `${p}-root`,
    `${p}-leg-l`,
    `${p}-calf-l`,
    `${p}-leg-r`,
    `${p}-calf-r`,
    `${p}-torso`,
    `${p}-arm-l`,
    `${p}-forearm-l`,
    `${p}-arm-r`,
    `${p}-forearm-r`,
    `${p}-head`,
  ];
  const pivots: Record<string, string> = {
    [`${p}-root`]: '300,840',
    [`${p}-leg-l`]: `${300 - legOff},510`,
    [`${p}-calf-l`]: `${300 - legOff},658`,
    [`${p}-leg-r`]: `${300 + legOff},510`,
    [`${p}-calf-r`]: `${300 + legOff},658`,
    [`${p}-torso`]: '300,508',
    [`${p}-arm-l`]: `${300 - shoulderOff},330`,
    [`${p}-forearm-l`]: `${300 - shoulderOff},434`,
    [`${p}-arm-r`]: `${300 + shoulderOff},330`,
    [`${p}-forearm-r`]: `${300 + shoulderOff},434`,
    [`${p}-head`]: '300,262',
  };

  return { svg, rigIds, pivots, viewBox: '0 0 600 900' };
}

/**
 * Generates full-frame cinematic horror / motion-comic shots directly in TypeScript
 * (0 tokens, crisp lighting, zero broken defs, zero missing limbs!).
 */
export function renderSpecialShotSvg(
  shot: Exclude<PuppetShotType, 'normal'>,
  appearance: PuppetAppearance,
  aspectRatio: '9:16' | '16:9' | '1:1' = '9:16'
): string {
  const vb = aspectRatio === '16:9' ? '0 0 1920 1080' : aspectRatio === '1:1' ? '0 0 1080 1080' : '0 0 1080 1920';
  const [vw, vh] = aspectRatio === '16:9' ? [1920, 1080] : aspectRatio === '1:1' ? [1080, 1080] : [1080, 1920];
  const cx = vw / 2;
  const cy = vh * 0.44;
  const skin = appearance.skinColor || '#e4cfc0';
  const skinDark = darkenHex(skin, 0.72);
  const outline = '#05070c';

  if (shot === 'phone-closeup') {
    const sleeve = appearance.shirtColor || '#475569';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}">
      <defs>
        <radialGradient id="sp-phone-bg" cx="50%" cy="44%" r="72%"><stop offset="0%" stop-color="#1e3a5f"/><stop offset="42%" stop-color="#0d1522"/><stop offset="100%" stop-color="#05070c"/></radialGradient>
        <linearGradient id="sp-screen" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#f0f9ff"/><stop offset="100%" stop-color="#93c5fd"/></linearGradient>
        <linearGradient id="sp-sleeve" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="${darkenHex(sleeve, 0.55)}"/><stop offset="55%" stop-color="${darkenHex(sleeve, 0.8)}"/><stop offset="100%" stop-color="${darkenHex(sleeve, 0.45)}"/></linearGradient>
        <radialGradient id="sp-glow" cx="50%" cy="50%" r="50%"><stop offset="0%" stop-color="#bae6fd" stop-opacity="0.62"/><stop offset="55%" stop-color="#38bdf8" stop-opacity="0.16"/><stop offset="100%" stop-color="#05070c" stop-opacity="0"/></radialGradient>
      </defs>
      <g id="bg"><rect width="${vw}" height="${vh}" fill="url(#sp-phone-bg)"/></g>
      <g id="mid"><ellipse cx="${cx}" cy="${cy}" rx="440" ry="540" fill="url(#sp-glow)"/></g>
      <g id="subject">
        <g id="char-hand-phone" transform="translate(${cx},${cy + 20}) rotate(-5)">
          <!-- Forearm extending cleanly past bottom edge + sleeve cuff -->
          <path d="M-112 1180 L-136 520 L-116 200 L82 190 L118 520 L176 1180 Z" fill="${skinDark}" stroke="${outline}" stroke-width="6"/>
          <path d="M-130 1180 L-152 600 Q-16 570 132 600 L190 1180 Z" fill="url(#sp-sleeve)" stroke="${outline}" stroke-width="6"/>
          <path d="M-154 600 Q-16 568 134 600 L142 642 Q-16 610 -150 642 Z" fill="${darkenHex(sleeve, 0.95)}" stroke="${outline}" stroke-width="4"/>
          <!-- Back palm shadow -->
          <path d="M-182 88 Q-204 -128 -124 -208 L142 -224 Q206 -124 182 178 Q166 328 70 350 H-98 Q-168 308 -182 88 Z" fill="${skinDark}" stroke="${outline}" stroke-width="6"/>
          <!-- Smartphone body -->
          <rect x="-152" y="-310" width="304" height="560" rx="34" fill="#0d121c" stroke="#475569" stroke-width="6"/>
          <rect x="-132" y="-268" width="264" height="474" rx="16" fill="url(#sp-screen)"/>
          <!-- Cracked glass lines -->
          <path d="M-98 -240 L-12 -46 L86 -160 M-12 -46 L-74 96 M-12 -46 L108 40 M-12 -46 L18 176" stroke="#475569" stroke-width="2.4" opacity="0.58" fill="none"/>
          <!-- Diagonal glass highlight -->
          <path d="M-132 -140 L-20 -268 H40 L-132 -70 Z" fill="#ffffff" opacity="0.32"/>
          <!-- Notification UI bubbles -->
          <rect x="-106" y="-228" width="212" height="32" rx="8" fill="#1e3a5f" opacity="0.22"/>
          <rect x="-104" y="-128" width="188" height="106" rx="18" fill="#1e293b"/>
          <rect x="-82" y="-98" width="128" height="14" rx="6" fill="#e2e8f0"/>
          <rect x="-82" y="-72" width="144" height="14" rx="6" fill="#94a3b8"/>
          <rect x="-82" y="-46" width="96" height="14" rx="6" fill="#f87171"/>
          <rect x="-104" y="6" width="150" height="62" rx="16" fill="#334155" opacity="0.88"/>
          <rect x="-82" y="28" width="102" height="14" rx="6" fill="#93c5fd"/>
          <!-- Gripping fingers wrapped over phone edge -->
          <path d="M-194 -120 Q-128 -126 -118 -84 Q-116 -46 -184 -42 Z" fill="${skin}" stroke="${outline}" stroke-width="5.5"/>
          <path d="M-198 -34 Q-128 -40 -116 2 Q-116 40 -188 46 Z" fill="${skin}" stroke="${outline}" stroke-width="5.5"/>
          <path d="M-192 54 Q-126 50 -116 92 Q-118 128 -182 132 Z" fill="${skin}" stroke="${outline}" stroke-width="5.5"/>
          <!-- Thumb curved naturally -->
          <path d="M180 28 Q112 18 76 74 Q54 118 96 154 Q158 176 196 112 Q204 68 180 28 Z" fill="${skin}" stroke="${outline}" stroke-width="5.5"/>
          <path d="M98 86 Q116 74 134 88 Q128 118 106 118 Q88 112 98 86 Z" fill="${lightenHex(skin, 0.25)}" opacity="0.6"/>
        </g>
      </g>
      <g id="light"><ellipse cx="${cx}" cy="${cy - 40}" rx="300" ry="380" fill="url(#sp-glow)" opacity="0.45"/></g>
      <g id="fg"/>
    </svg>`;
  }

  if (shot === 'eyes-closeup') {
    const hair = appearance.hairColor || '#141822';
    return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}">
      <defs>
        <linearGradient id="sp-split" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#172c48"/><stop offset="52%" stop-color="#0a0e16"/><stop offset="100%" stop-color="#030407"/></linearGradient>
        <linearGradient id="sp-skin-l" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="${skin}"/><stop offset="48%" stop-color="${skinDark}"/><stop offset="100%" stop-color="#141821"/></linearGradient>
        <linearGradient id="sp-fade-bot" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#05070c" stop-opacity="0"/><stop offset="45%" stop-color="#05070c" stop-opacity="0.88"/><stop offset="78%" stop-color="#030407" stop-opacity="1"/><stop offset="100%" stop-color="#030407" stop-opacity="1"/></linearGradient>
        <linearGradient id="sp-fade-top" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="#030407" stop-opacity="1"/><stop offset="35%" stop-color="#070a11" stop-opacity="0.92"/><stop offset="100%" stop-color="#070a11" stop-opacity="0"/></linearGradient>
      </defs>
      <g id="bg"><rect width="${vw}" height="${vh}" fill="url(#sp-split)"/></g>
      <g id="mid"/>
      <g id="subject">
        <g id="char-eyes-cu" transform="translate(${cx},${cy + 40})">
          <!-- Full dark-shaded face canvas fading into black top & bottom (no harsh box seams!) -->
          <rect x="-${vw}" y="-600" width="${vw * 2}" height="1200" fill="url(#sp-skin-l)"/>
          <!-- Hair bangs sweeping across forehead -->
          <path d="M-560 -580 H560 V-130 L440 -10 L330 -150 L195 -16 L60 -160 L-88 -12 L-230 -150 L-382 -34 L-560 -160 Z" fill="${hair}" stroke="${outline}" stroke-width="6"/>
          <!-- Dark eye hollows -->
          <path d="M-334 86 Q-200 156 -66 86 M66 86 Q200 156 334 86" fill="none" stroke="#334155" stroke-width="14" opacity="0.46" stroke-linecap="round"/>
          <!-- Left eye (cold blue rim lit) -->
          <g>
            <ellipse cx="-200" cy="8" rx="116" ry="74" fill="#f1f5f9" stroke="${outline}" stroke-width="7"/>
            <path d="M-322 -12 Q-200 -108 -78 -12" fill="none" stroke="${outline}" stroke-width="18" stroke-linecap="round"/>
            <circle cx="-192" cy="12" r="21" fill="#0f172a"/>
            <circle cx="-206" cy="-4" r="8" fill="#e0f2fe"/>
            <path d="M-328 -114 Q-200 -154 -72 -102" fill="none" stroke="${outline}" stroke-width="15" stroke-linecap="round"/>
          </g>
          <!-- Right eye (shadowed) -->
          <g opacity="0.72">
            <ellipse cx="200" cy="8" rx="116" ry="74" fill="#94a3b8" stroke="${outline}" stroke-width="7"/>
            <path d="M78 -12 Q200 -108 322 -12" fill="none" stroke="${outline}" stroke-width="18" stroke-linecap="round"/>
            <circle cx="192" cy="12" r="19" fill="#020617"/>
            <circle cx="182" cy="-2" r="6" fill="#bae6fd" opacity="0.7"/>
            <path d="M72 -102 Q200 -154 328 -114" fill="none" stroke="${outline}" stroke-width="15" stroke-linecap="round"/>
          </g>
          <!-- Subtle nose bridge & cold sweat drop -->
          <path d="M-10 4 L-24 176 L24 192" fill="none" stroke="${outline}" stroke-width="6" opacity="0.4" stroke-linecap="round"/>
          <path d="M-388 -42 Q-416 20 -388 44 Q-360 20 -388 -42 Z" fill="#bae6fd" stroke="${outline}" stroke-width="4" opacity="0.9"/>
        </g>
      </g>
      <g id="light"/>
      <g id="fg">
        <rect x="0" y="0" width="${vw}" height="${vh * 0.42}" fill="url(#sp-fade-top)"/>
        <rect x="0" y="${vh * 0.48}" width="${vw}" height="${vh * 0.52}" fill="url(#sp-fade-bot)"/>
      </g>
    </svg>`;
  }

  // peephole-pov
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${vb}">
    <defs>
      <radialGradient id="sp-corridor-light" cx="50%" cy="46%" r="52%"><stop offset="0%" stop-color="#dbeafe"/><stop offset="35%" stop-color="#475569"/><stop offset="78%" stop-color="#141a24"/><stop offset="100%" stop-color="#040508"/></radialGradient>
      <radialGradient id="sp-door-wood" cx="50%" cy="44%" r="72%"><stop offset="0%" stop-color="#1f1814"/><stop offset="65%" stop-color="#0e0a09"/><stop offset="100%" stop-color="#040304"/></radialGradient>
      <clipPath id="sp-peep-clip"><circle cx="${cx}" cy="${cy}" r="${Math.min(vw, vh) * 0.37}"/></clipPath>
    </defs>
    <g id="bg">
      <rect width="${vw}" height="${vh}" fill="url(#sp-door-wood)"/>
      <path d="M120 0 V${vh} M260 0 V${vh} M820 0 V${vh} M960 0 V${vh}" stroke="#261b16" stroke-width="3" opacity="0.32"/>
    </g>
    <g id="mid" clip-path="url(#sp-peep-clip)">
      <circle cx="${cx}" cy="${cy}" r="${Math.min(vw, vh) * 0.4}" fill="url(#sp-corridor-light)"/>
      <!-- Curved fisheye corridor walls -->
      <path d="M${cx - 420} ${cy - 390} Q${cx - 150} ${cy - 180} ${cx - 110} ${cy - 90} L${cx - 110} ${cy + 140} Q${cx - 170} ${cy + 230} ${cx - 420} ${cy + 410} Z" fill="#1b2330" stroke="#06080d" stroke-width="5"/>
      <path d="M${cx + 420} ${cy - 390} Q${cx + 150} ${cy - 180} ${cx + 110} ${cy - 90} L${cx + 110} ${cy + 140} Q${cx + 170} ${cy + 230} ${cx + 420} ${cy + 410} Z" fill="#161d28" stroke="#06080d" stroke-width="5"/>
      <!-- Corridor floor tiles -->
      <path d="M${cx - 420} ${cy + 410} Q${cx} ${cy + 300} ${cx + 420} ${cy + 410} L${cx + 110} ${cy + 140} H${cx - 110} Z" fill="#10151e" stroke="#06080d" stroke-width="4"/>
      <path d="M${cx - 240} ${cy + 340} L${cx - 54} ${cy + 140} M${cx + 240} ${cy + 340} L${cx + 54} ${cy + 140} M${cx} ${cy + 350} V${cy + 140}" stroke="#1e293b" stroke-width="3" opacity="0.6"/>
      <!-- Flickering fluorescent ceiling bars -->
      <rect x="${cx - 72}" y="${cy - 182}" width="144" height="16" rx="4" fill="#f8fafc" opacity="0.95"/>
      <rect x="${cx - 42}" y="${cy - 122}" width="84" height="10" rx="3" fill="#cbd5e1" opacity="0.65"/>
      <!-- Empty distant doorway + faint dark shadow at bottom edge -->
      <rect x="${cx - 42}" y="${cy - 54}" width="84" height="162" fill="#080b12" stroke="#2c3748" stroke-width="4"/>
      <ellipse cx="${cx}" cy="${cy - 10}" rx="220" ry="180" fill="url(#sp-corridor-light)" opacity="0.22"/>
    </g>
    <g id="subject"/>
    <g id="light">
      <circle cx="${cx}" cy="${cy}" r="${Math.min(vw, vh) * 0.37}" fill="none" stroke="#1e293b" stroke-width="32"/>
      <circle cx="${cx}" cy="${cy}" r="${Math.min(vw, vh) * 0.355}" fill="none" stroke="#94a3b8" stroke-width="3" opacity="0.55"/>
    </g>
    <g id="fg"/>
  </svg>`;
}

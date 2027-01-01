import type { StoryProject } from '@/types/project';

const DEMO_SVG_LIGHTHOUSE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920">
  <defs>
    <linearGradient id="sky1" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#070b14"/>
      <stop offset="55%" stop-color="#17243b"/>
      <stop offset="100%" stop-color="#0b0c0e"/>
    </linearGradient>
    <radialGradient id="moonGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#f4f1ea" stop-opacity="0.9"/>
      <stop offset="40%" stop-color="#ffd45a" stop-opacity="0.25"/>
      <stop offset="100%" stop-color="#ffd45a" stop-opacity="0"/>
    </radialGradient>
    <linearGradient id="beamGrad" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#ffd45a" stop-opacity="0.85"/>
      <stop offset="100%" stop-color="#ffd45a" stop-opacity="0"/>
    </linearGradient>
  </defs>
  <g data-anim="none">
    <rect width="1080" height="1920" fill="url(#sky1)"/>
  </g>
  <g data-anim="pulse">
    <circle cx="800" cy="400" r="240" fill="url(#moonGlow)"/>
    <circle cx="800" cy="400" r="82" fill="#f4f1ea"/>
  </g>
  <g data-anim="sway">
    <polygon points="390,670 1120,480 1120,860" fill="url(#beamGrad)"/>
  </g>
  <g data-anim="none">
    <path d="M0 1240 Q210 1060 440 1090 L610 1280 L0 1380 Z" fill="#0d111a"/>
    <path d="M350 1100 L368 690 L412 690 L430 1100 Z" fill="#232a38"/>
    <rect x="355" y="650" width="70" height="44" rx="6" fill="#ffd45a"/>
    <path d="M342 650 L390 595 L438 650 Z" fill="#e11d48"/>
  </g>
  <g data-anim="drift">
    <path d="M-120 1240 Q180 1190 480 1240 T1200 1240 L1200 1920 L-120 1920 Z" fill="#131e33" fill-opacity="0.85"/>
    <path d="M-120 1350 Q260 1300 620 1350 T1200 1350 L1200 1920 L-120 1920 Z" fill="#0b0e16" fill-opacity="0.92"/>
  </g>
</svg>`;

const DEMO_SVG_STORM = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920">
  <defs>
    <linearGradient id="sky2" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#06080f"/>
      <stop offset="50%" stop-color="#1b1f33"/>
      <stop offset="100%" stop-color="#0b0c0e"/>
    </linearGradient>
    <radialGradient id="boxGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#e11d48" stop-opacity="0.95"/>
      <stop offset="50%" stop-color="#ffd45a" stop-opacity="0.35"/>
      <stop offset="100%" stop-color="#ffd45a" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <g data-anim="none">
    <rect width="1080" height="1920" fill="url(#sky2)"/>
  </g>
  <g data-anim="pulse">
    <path d="M680 0 L620 260 L710 300 L590 640" stroke="#f4f1ea" stroke-width="10" fill="none" stroke-linecap="round" opacity="0.65"/>
  </g>
  <g data-anim="sway">
    <path d="M360 1060 L720 1060 L660 1150 L420 1150 Z" fill="#2a1f1c" stroke="#52403a" stroke-width="6"/>
    <circle cx="540" cy="1020" r="140" fill="url(#boxGlow)"/>
    <rect x="505" y="995" width="70" height="52" rx="6" fill="#ffd45a" stroke="#0b0c0e" stroke-width="5"/>
  </g>
  <g data-anim="drift">
    <path d="M-140 1110 Q140 1030 420 1110 T1220 1110 L1220 1920 L-140 1920 Z" fill="#162136" fill-opacity="0.9"/>
    <path d="M-140 1230 Q220 1150 560 1230 T1220 1230 L1220 1920 L-140 1920 Z" fill="#0b0d14"/>
  </g>
</svg>`;

const DEMO_SVG_SUNRISE = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1080 1920">
  <defs>
    <linearGradient id="sky3" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="#111827"/>
      <stop offset="45%" stop-color="#2e344e"/>
      <stop offset="72%" stop-color="#9e533c"/>
      <stop offset="100%" stop-color="#ffd45a"/>
    </linearGradient>
    <radialGradient id="sunGlow" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="#fff8d6" stop-opacity="1"/>
      <stop offset="45%" stop-color="#ffd45a" stop-opacity="0.45"/>
      <stop offset="100%" stop-color="#ffd45a" stop-opacity="0"/>
    </radialGradient>
  </defs>
  <g data-anim="none">
    <rect width="1080" height="1140" fill="url(#sky3)"/>
    <rect y="1140" width="1080" height="780" fill="#121622"/>
  </g>
  <g data-anim="pulse">
    <circle cx="540" cy="860" r="340" fill="url(#sunGlow)"/>
    <circle cx="540" cy="860" r="115" fill="#fff4c2"/>
  </g>
  <g data-anim="float">
    <ellipse cx="540" cy="1185" rx="220" ry="12" fill="#ffd45a" opacity="0.55"/>
    <ellipse cx="540" cy="1240" rx="160" ry="9" fill="#ffd45a" opacity="0.38"/>
    <ellipse cx="540" cy="1295" rx="110" ry="7" fill="#ffd45a" opacity="0.25"/>
  </g>
  <g data-anim="drift">
    <path d="M240 1160 L340 1160 L320 1185 L260 1185 Z" fill="#0b0c0e"/>
    <path d="M290 1160 L290 1075 L335 1140 Z" fill="#0b0c0e"/>
    <path d="M720 1200 L840 1200 L815 1230 L745 1230 Z" fill="#0b0c0e"/>
    <path d="M780 1200 L780 1095 L835 1175 Z" fill="#0b0c0e"/>
  </g>
</svg>`;

export function createDefaultProject(): StoryProject {
  return {
    id: 'proj_demo_haidang',
    title: 'Người giữ ngọn hải đăng',
    artStyleId: 'lineless-flat',
    styleBible:
      'Phong cách Lineless Flat Vector Storytelling / Mystery: nền xanh navy dịu (#1b2033 - #252b42) tách rõ với sàn gỗ nâu ấm (#2e241f - #1f1815), màu phẳng sạch dịu mắt (không viền đen cứng, không đổ bóng đen lên mặt/tóc/áo). Nhân vật có đầy đủ khuôn mặt rõ ràng (da đào/be sáng tự nhiên, tóc đen gọn, mắt/lông mày/miệng cân đối, biểu cảm dễ đọc), giữ nhất quán ngoại hình và trang phục theo mô tả từng nhân vật. Chỉ dùng gradient mềm cho ánh sáng đèn, trăng và bầu trời.',
    updatedAt: new Date().toISOString(),
    aspectRatio: '9:16',
    voiceName: 'Charon',
    storyModel: 'gemini-3.5-flash-lite',
    canvasModel: 'gemini-3.5-flash-lite',
    ttsModel: 'gemini-4-live',
    imageModel: 'gemini-2.5-flash-image',
    subtitleStyle: 'minimal',
    subtitleColor: '#f4f1ea',
    showWaveform: false,
    showSceneBadge: false,
    sfxEnabled: false,
    voiceVolume: 1,
    bgmVolume: 0.25,
    scenes: [
      {
        id: 'sc_demo_1',
        order: 1,
        title: 'Đảo sương mù',
        narration:
          'Nơi rìa tận cùng phương Bắc, giữa những con sóng bạc đầu, có một ngọn hải đăng cổ kính đứng lặng trong màn sương.',
        caption: 'Nơi rìa tận cùng phương Bắc, ngọn hải đăng cổ kính đứng lặng trong màn sương.',
        visualPrompt:
          'Ngọn hải đăng cổ trên vách đá trong màn sương đêm, ánh trăng tròn, luồng đèn vàng quét ngang mặt biển đầy sóng.',
        cameraMotion: 'zoom-in',
        weatherEffect: 'fog',
        accentColor: '#ffd45a',
        durationSec: 7.5,
        svgCode: DEMO_SVG_LIGHTHOUSE,
        status: 'ready',
      },
      {
        id: 'sc_demo_2',
        order: 2,
        title: 'Đêm bão lớn',
        narration:
          'Một đêm mưa gió dữ dội, chiếc thuyền gỗ nhỏ bị đánh dạt vào bãi đá, mang theo cô gái trẻ và chiếc hộp đồng bí ẩn.',
        caption: 'Một đêm bão lớn, chiếc thuyền gỗ dạt vào bãi đá mang theo chiếc hộp đồng bí ẩn.',
        visualPrompt:
          'Đêm giông bão với tia sét lóe sáng, chiếc thuyền gỗ chao đảo giữa sóng dữ cùng chiếc hộp đồng phát sáng.',
        cameraMotion: 'pan-right',
        weatherEffect: 'rain',
        accentColor: '#e11d48',
        durationSec: 7.5,
        svgCode: DEMO_SVG_STORM,
        status: 'ready',
      },
      {
        id: 'sc_demo_3',
        order: 3,
        title: 'Ánh sáng trở lại',
        narration:
          'Bình minh hé mở khi ngọn đèn cổ bừng sáng xuyên thủng sương mù, dẫn lối cho những con tàu ngoài khơi trở về bình yên.',
        caption: 'Ngọn đèn cổ bừng sáng xuyên màn sương, dẫn lối những con tàu trở về bình yên.',
        visualPrompt:
          'Bình minh vàng ấm trên mặt biển yên bình, mặt trời mọc tỏa sáng và bóng đoàn thuyền buồm trở về bến.',
        cameraMotion: 'zoom-out',
        weatherEffect: 'embers',
        accentColor: '#38bdf8',
        durationSec: 7.5,
        svgCode: DEMO_SVG_SUNRISE,
        status: 'ready',
      },
    ],
  };
}

import React from 'react';

interface StarburstProps {
  fill: string;
  stroke?: string;
  strokeWidth?: number;
  className?: string;
  children?: React.ReactNode;
}

/**
 * Crisp ink-outlined 12-point comic starburst (SVG stroke never gets clipped like CSS clip-path).
 */
export function ComicStarburst({
  fill,
  stroke = '#111317',
  strokeWidth = 3.5,
  className = 'w-10 h-10',
  children,
}: StarburstProps) {
  return (
    <div className={`relative inline-flex items-center justify-center shrink-0 ${className}`}>
      <svg
        viewBox="0 0 100 100"
        className="absolute inset-0 w-full h-full overflow-visible pointer-events-none"
        aria-hidden="true"
      >
        <polygon
          points="50,3 59,23 79,10 75,32 97,31 82,48 97,65 75,66 80,88 59,77 50,97 41,77 20,88 25,66 3,65 18,48 3,31 25,32 21,10 41,23"
          fill={fill}
          stroke={stroke}
          strokeWidth={strokeWidth}
          strokeLinejoin="round"
        />
      </svg>
      <div className="relative z-10 flex items-center justify-center">{children}</div>
    </div>
  );
}

/**
 * Wide comic burst behind CTA buttons or stickers (with crisp ink stroke).
 */
export function ComicWideBurst({
  fill = '#ffd45a',
  stroke = '#111317',
  className = '',
}: {
  fill?: string;
  stroke?: string;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 240 86"
      preserveAspectRatio="none"
      className={`pointer-events-none overflow-visible ${className}`}
      aria-hidden="true"
    >
      <polygon
        points="16,43 2,26 28,24 22,6 52,16 68,2 90,15 118,3 142,15 170,2 186,17 216,6 210,24 238,26 223,43 238,60 210,62 216,80 186,69 170,84 142,71 118,83 90,71 68,84 52,70 22,80 28,62 2,60"
        fill={fill}
        stroke={stroke}
        strokeWidth="3"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Hand-drawn comic speech bubble with a pointer tail pointing top-left.
 */
export function ComicSpeechBubble({
  children,
  className = '',
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`relative inline-flex items-center justify-center ${className}`}>
      <svg
        viewBox="0 0 120 84"
        className="w-24 h-17 overflow-visible drop-shadow-[3px_3px_0_#111317]"
        aria-hidden="true"
      >
        <path
          d="M28,18 C42,6 84,6 102,20 C116,31 116,55 100,66 C82,78 40,78 24,64 C14,55 12,42 18,31 L4,14 L28,18 Z"
          fill="#f7f2e4"
          stroke="#111317"
          strokeWidth="3.2"
          strokeLinejoin="round"
        />
      </svg>
      <div className="absolute inset-0 flex items-center justify-center pt-1 pl-1 text-center">
        {children}
      </div>
    </div>
  );
}

/**
 * Crisp comic action burst lines (replaces weird unicode glyph).
 */
export function ComicActionLines({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 40 40" className={className} aria-hidden="true">
      <path
        d="M6,26 L16,12 M14,32 L28,18 M20,36 L34,29"
        stroke="#f7f2e4"
        strokeWidth="3.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

/**
 * Hand-drawn curved arrow pointing downward toward the charts.
 */
export function ComicCurvedArrow({ className = 'w-7 h-7' }: { className?: string }) {
  return (
    <svg viewBox="0 0 36 36" fill="none" className={className} aria-hidden="true">
      <path
        d="M14,4 C22,10 23,20 18,30 M11,24 L18,31 L26,25"
        stroke="#ffd45a"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Hand-drawn manga Anywhere Door (Cánh cửa thần kì) with glowing cream doorway & yellow burst behind.
 */
export function AnywhereDoor({ className = 'w-40 h-56' }: { className?: string }) {
  return (
    <svg viewBox="0 0 180 235" className={className} aria-hidden="true">
      {/* Yellow comic burst peeking from the left edge */}
      <polygon
        points="2,58 34,70 10,92 38,108 4,126 36,142 8,166 42,162 46,184 52,184 52,44 26,44 36,62"
        fill="#ffd45a"
        stroke="#0b0c0e"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      {/* Outer door frame */}
      <rect
        x="48"
        y="24"
        width="102"
        height="190"
        rx="2"
        fill="#ec5b9f"
        stroke="#0b0c0e"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
      {/* Top molding */}
      <rect
        x="42"
        y="16"
        width="114"
        height="11"
        rx="2"
        fill="#f072ad"
        stroke="#0b0c0e"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
      {/* Base threshold */}
      <rect
        x="42"
        y="212"
        width="114"
        height="9"
        rx="1.5"
        fill="#d13f84"
        stroke="#0b0c0e"
        strokeWidth="3"
      />
      {/* Open glowing doorway interior */}
      <rect
        x="62"
        y="38"
        width="74"
        height="174"
        fill="#f7f2e4"
        stroke="#0b0c0e"
        strokeWidth="3"
      />
      {/* Subtle warm light gradient inside doorway */}
      <rect x="64" y="40" width="70" height="170" fill="#fff9e8" opacity="0.7" />
      <rect x="64" y="40" width="18" height="170" fill="#e8e0cc" opacity="0.65" />
      {/* Open pink door panel swung left in perspective */}
      <polygon
        points="116,38 50,24 50,214 116,204"
        fill="#f068a8"
        stroke="#0b0c0e"
        strokeWidth="3.5"
        strokeLinejoin="round"
      />
      {/* Inner door bevel panel */}
      <polygon
        points="106,48 59,38 59,198 106,192"
        fill="#e34d92"
        stroke="#0b0c0e"
        strokeWidth="2.5"
        strokeLinejoin="round"
      />
      {/* Round silver/cream doorknob */}
      <circle cx="64" cy="122" r="7.5" fill="#f4f1ea" stroke="#0b0c0e" strokeWidth="2.5" />
      <circle cx="62" cy="120" r="2" fill="#0b0c0e" />
      {/* Subtle vertical wood crease */}
      <line x1="112" y1="42" x2="112" y2="200" stroke="#0b0c0e" strokeWidth="1.5" opacity="0.3" />
    </svg>
  );
}

/**
 * Compact dark studio badge shown at the bottom of the Sidebar.
 */
export function SidebarStudioBadge({ subtitle = 'MOTION STUDIO' }: { subtitle?: string }) {
  return (
    <div className="relative overflow-hidden rounded-xl border border-[#343944] bg-[#1a2232] px-3.5 py-3 select-none">
      {/* Subtle comic speedlines */}
      <div
        className="absolute inset-0 opacity-25 pointer-events-none"
        style={{
          backgroundImage:
            'repeating-conic-gradient(from 0deg at 80% 50%, rgba(155,211,245,0.22) 0deg 2deg, transparent 2deg 12deg)',
        }}
        aria-hidden="true"
      />
      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-dora-display italic text-sm leading-tight text-[#f4f1ea] tracking-wide">
            DORAWAVE
          </p>
          <p className="font-mono text-[10px] leading-tight text-[#98a1b3] tracking-wider truncate mt-0.5">
            {subtitle}
          </p>
        </div>
        <svg viewBox="0 0 36 36" className="w-8 h-8 shrink-0" fill="none" aria-hidden="true">
          <rect x="6" y="8" width="24" height="20" rx="3" fill="#15171c" stroke="#f4f1ea" strokeWidth="2.2" />
          <polygon points="15,13 24,18 15,23" fill="#ffd45a" />
          <path d="M29 5l1.2 2.4L32.6 8l-2.4 1.2L29 11.6l-1.2-2.4-2.4-1.2 2.4-1.2L29 5z" fill="#e6529a" />
        </svg>
      </div>
    </div>
  );
}

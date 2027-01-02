import type { Metadata } from 'next';
import { Anton, Be_Vietnam_Pro, JetBrains_Mono, Patrick_Hand } from 'next/font/google';
import './globals.css';

const beVietnamPro = Be_Vietnam_Pro({
  subsets: ['vietnamese', 'latin'],
  weight: ['400', '500', '600', '700'],
  variable: '--font-body',
  display: 'swap',
});

const jetbrainsMono = JetBrains_Mono({
  subsets: ['vietnamese', 'latin'],
  weight: ['400', '500', '600'],
  variable: '--font-mono',
  display: 'swap',
});

// Loaded for rendered video canvas subtitles & comic titles
const anton = Anton({
  subsets: ['vietnamese', 'latin'],
  weight: '400',
  variable: '--font-display',
  display: 'swap',
});

const patrickHand = Patrick_Hand({
  subsets: ['vietnamese', 'latin'],
  weight: '400',
  variable: '--font-hand',
  display: 'swap',
});

export const metadata: Metadata = {
  title: 'Dorawave Studio · AI Video Editor',
  description: 'Phòng dựng video AI gọn gàng chuẩn Daylight Studio: kịch bản AI, Rigged SVG, giọng đọc và xuất video Canvas 2D.',
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="vi"
      className={`${beVietnamPro.variable} ${jetbrainsMono.variable} ${anton.variable} ${patrickHand.variable}`}
      suppressHydrationWarning
    >
      <body
        suppressHydrationWarning
        className="h-screen w-screen overflow-hidden bg-[#f4f5f7] text-[#111827] flex flex-col font-sans antialiased"
      >
        {children}
      </body>
    </html>
  );
}

import type { Metadata, Viewport } from 'next';
import {
  Almarai,
  Amiri,
  Cairo,
  Changa,
  Noto_Kufi_Arabic,
  Readex_Pro,
  Tajawal,
} from 'next/font/google';
import './globals.css';

const cairo = Cairo({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '700', '800'],
  variable: '--font-cairo',
  display: 'swap',
});

const tajawal = Tajawal({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '700', '800'],
  variable: '--font-tajawal',
  display: 'swap',
});

const readex = Readex_Pro({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '700'],
  variable: '--font-readex',
  display: 'swap',
});

const changa = Changa({
  subsets: ['arabic', 'latin'],
  weight: ['400', '500', '700'],
  variable: '--font-changa',
  display: 'swap',
});

const almarai = Almarai({
  subsets: ['arabic'],
  weight: ['400', '700', '800'],
  variable: '--font-almarai',
  display: 'swap',
});

const amiri = Amiri({
  subsets: ['arabic', 'latin'],
  weight: ['400', '700'],
  variable: '--font-amiri',
  display: 'swap',
});

const kufi = Noto_Kufi_Arabic({
  subsets: ['arabic'],
  weight: ['400', '500', '700'],
  variable: '--font-kufi',
  display: 'swap',
});

export const viewport: Viewport = {
  width: 'device-width',
  initialScale: 1,
  maximumScale: 1,
  viewportFit: 'cover',
  interactiveWidget: 'resizes-content',
};

export const metadata: Metadata = {
  title: 'منصة السلطان | Al-Sultan Platform',
  description: 'منصة السلطان لاستضافة وإدارة الشاتات الكتابية والوسائط المتعددة باللغة العربية',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="ar"
      dir="rtl"
      className={`${cairo.variable} ${tajawal.variable} ${readex.variable} ${changa.variable} ${almarai.variable} ${amiri.variable} ${kufi.variable}`}
    >
      <body className="font-sans antialiased bg-slate-950 text-slate-100 min-h-screen">
        {children}
      </body>
    </html>
  );
}

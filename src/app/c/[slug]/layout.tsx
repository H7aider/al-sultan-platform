import type { Metadata } from 'next';
import type React from 'react';
import { loadTenantForLayout } from '@/components/chat/server/tenant-server';

export const dynamic = 'force-dynamic';

const PRESET_THEMES: Record<
  string,
  { primary: string; accent: string; bg: string; isLight?: boolean }
> = {
  'classic-banoota': {
    primary: '#111827',
    accent: '#e11d48',
    bg: '#ffffff',
    isLight: true,
  },
  'royal-dark': { primary: '#d97706', accent: '#6366f1', bg: '#0f172a' },
  'rose-banoota': { primary: '#e11d48', accent: '#8b5cf6', bg: '#1e1b2e' },
  'tech-blue': { primary: '#0284c7', accent: '#38bdf8', bg: '#0b1120' },
  'emerald-night': { primary: '#10b981', accent: '#14b8a6', bg: '#071713' },
  'light-classic': {
    primary: '#b45309',
    accent: '#4f46e5',
    bg: '#f8fafc',
    isLight: true,
  },
};

export async function generateMetadata({
  params,
}: {
  params: Promise<{ slug: string }>;
}): Promise<Metadata> {
  const { slug } = await params;
  const { tenant, settings } = await loadTenantForLayout(slug);

  if (!tenant) {
    return {
      title: 'الشات غير موجود',
      description: 'تعذر العثور على غرفة الدردشة المطلوبة',
    };
  }

  const title = settings?.chatTitle || tenant.name;
  const description = settings?.welcomeMessage || `مرحباً بكم في ${title}`;

  return {
    title,
    description,
    icons: tenant.logoMediaId
      ? [{ url: `/api/t/${tenant.slug}/media/${tenant.logoMediaId}` }]
      : undefined,
  };
}

export default async function TenantChatLayout({
  children,
  params,
}: Readonly<{
  children: React.ReactNode;
  params: Promise<{ slug: string }>;
}>) {
  const { slug } = await params;
  const { tenant, settings } = await loadTenantForLayout(slug);

  if (!tenant) {
    return (
      <div
        dir="rtl"
        className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6"
      >
        <div className="max-w-md w-full rounded-2xl border border-slate-800 bg-slate-900/90 p-8 text-center shadow-2xl">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-rose-500/15 text-rose-400 text-2xl font-bold">
            !
          </div>
          <h1 className="text-xl font-bold text-white mb-2">
            الشات غير موجود أو تم أرشفته
          </h1>
          <p className="text-sm text-slate-400 leading-relaxed">
            تأكد من صحة الرابط المدخل أو تواصل مع إدارة الشات للحصول على الرابط الصحيح.
          </p>
        </div>
      </div>
    );
  }

  if (tenant.status === 'suspended') {
    return (
      <div
        dir="rtl"
        className="min-h-screen bg-slate-950 text-slate-100 flex items-center justify-center p-6"
      >
        <div className="max-w-md w-full rounded-2xl border border-amber-500/30 bg-slate-900/90 p-8 text-center shadow-2xl">
          <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-full bg-amber-500/15 text-amber-400 text-2xl font-bold">
            ⏸
          </div>
          <h1 className="text-xl font-bold text-white mb-2">{tenant.name}</h1>
          <p className="text-sm text-amber-300 font-medium mb-2">
            هذا الشات موقوف مؤقتاً
          </p>
          <p className="text-xs text-slate-400">
            نعتذر عن الإزعاج، يرجى المحاولة لاحقاً أو مراجعة إدارة الشات.
          </p>
        </div>
      </div>
    );
  }

  const preset = PRESET_THEMES[settings?.themePreset ?? 'royal-dark'] ?? PRESET_THEMES['royal-dark'];
  const styleVars = {
    '--tenant-primary': settings?.primaryColor || preset.primary,
    '--tenant-accent': settings?.accentColor || preset.accent,
    '--tenant-bg': settings?.bgColor || preset.bg,
  } as React.CSSProperties;

  return (
    <div
      dir="rtl"
      data-tenant-slug={tenant.slug}
      data-theme-preset={settings?.themePreset ?? 'royal-dark'}
      style={styleVars}
      className={`min-h-screen bg-[var(--tenant-bg)] ${
        preset.isLight ? 'text-slate-900' : 'text-slate-100'
      }`}
    >
      {children}
    </div>
  );
}

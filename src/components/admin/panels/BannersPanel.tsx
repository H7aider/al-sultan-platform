'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  ImagePlus,
  Link2,
  Monitor,
  Palette,
  Plus,
  Save,
  Smartphone,
  Sparkles,
  ToggleLeft,
  ToggleRight,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  DEFAULT_LOGIN_DESIGN,
  LOGIN_DESIGN_PRESETS,
  normalizeLoginDesign,
  type LoginDesignConfig,
  type LoginTemplateKey,
} from '@/lib/login-design';
import { adminFetch, formatDateAr } from '../api-client';
import type { AdminBannerItem } from '../types';

const PLACEMENT_LABELS: Record<AdminBannerItem['placement'], string> = {
  login_top: 'أعلى صفحة الدخول',
  chat_top: 'أعلى نافذة الدردشة',
  sidebar: 'الشريط الجانبي',
};

export function BannersPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [activeTab, setActiveTab] = useState<'designer' | 'banners'>('designer');
  const [previewDevice, setPreviewDevice] = useState<'mobile' | 'desktop'>('mobile');

  // Visual Login Designer state
  const [design, setDesign] = useState<LoginDesignConfig>({ ...DEFAULT_LOGIN_DESIGN });
  const [chatTitle, setChatTitle] = useState('الشات');
  const [designLoading, setDesignLoading] = useState(true);
  const [savingDesign, setSavingDesign] = useState(false);
  const [uploadingHero, setUploadingHero] = useState(false);

  // Banners state
  const [banners, setBanners] = useState<AdminBannerItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [title, setTitle] = useState('');
  const [placement, setPlacement] = useState<AdminBannerItem['placement']>('login_top');
  const [linkUrl, setLinkUrl] = useState('');
  const [sortOrder, setSortOrder] = useState(0);
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const fetchBanners = useCallback(async () => {
    const res = await adminFetch<{ banners: AdminBannerItem[] }>(
      `/api/t/${slug}/admin/banners`
    );
    return res.banners;
  }, [slug]);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const [bList, dRes] = await Promise.all([
          fetchBanners(),
          adminFetch<{ loginDesign: LoginDesignConfig; chatTitle: string }>(
            `/api/t/${slug}/admin/login-design`
          ),
        ]);
        if (!active) return;
        setBanners(bList);
        setDesign(normalizeLoginDesign(dRes.loginDesign));
        if (dRes.chatTitle) setChatTitle(dRes.chatTitle);
      } catch (err) {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل البيانات', 'error');
        }
      } finally {
        if (active) {
          setLoading(false);
          setDesignLoading(false);
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [fetchBanners, onNotify, slug]);

  const applyPreset = (key: LoginTemplateKey) => {
    const p = LOGIN_DESIGN_PRESETS[key].config;
    setDesign((prev) => ({
      ...prev,
      ...p,
    }));
  };

  const handleUploadHeroBg = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploadingHero(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', 'banner');
      const res = await adminFetch<{ id: string }>(`/api/t/${slug}/admin/media`, {
        method: 'POST',
        body: fd,
      });
      setDesign((prev) => ({
        ...prev,
        heroImageUrl: `/api/t/${slug}/media/${res.id}`,
      }));
      onNotify('تم رفع خلفية الترويسة — شاهد المعاينة الحية!', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر رفع الصورة', 'error');
    } finally {
      setUploadingHero(false);
    }
  };

  const handleSaveDesign = async () => {
    setSavingDesign(true);
    try {
      const res = await adminFetch<{ loginDesign: LoginDesignConfig }>(
        `/api/t/${slug}/admin/login-design`,
        {
          method: 'PUT',
          body: JSON.stringify({ loginDesign: design }),
        }
      );
      setDesign(normalizeLoginDesign(res.loginDesign));
      onNotify('تم حفظ ونشر تصميم صفحة الدخول بنجاح ✨', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ التصميم', 'error');
    } finally {
      setSavingDesign(false);
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', 'banner');
      const res = await adminFetch<{ id: string; adminPreviewUrl: string }>(
        `/api/t/${slug}/admin/media`,
        { method: 'POST', body: fd }
      );
      setMediaId(res.id);
      setPreviewUrl(res.adminPreviewUrl);
      onNotify('تم رفع صورة البنر وعزلها داخل مساحة الشات', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر رفع الصورة', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await adminFetch(`/api/t/${slug}/admin/banners`, {
        method: 'POST',
        body: JSON.stringify({
          title,
          placement,
          mediaId,
          linkUrl: linkUrl.trim() || null,
          sortOrder: Number(sortOrder),
          isActive: true,
          startsAt: startsAt ? new Date(startsAt).toISOString() : null,
          endsAt: endsAt ? new Date(endsAt).toISOString() : null,
        }),
      });
      onNotify('تمت إضافة البنر بنجاح', 'success');
      setTitle('');
      setLinkUrl('');
      setSortOrder(0);
      setStartsAt('');
      setEndsAt('');
      setMediaId(null);
      setPreviewUrl(null);
      setBanners(await fetchBanners());
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إنشاء البنر', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (b: AdminBannerItem) => {
    try {
      await adminFetch(`/api/t/${slug}/admin/banners/${b.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !b.isActive }),
      });
      onNotify(b.isActive ? 'تم إيقاف البنر مؤقتاً' : 'تم تفعيل البنر', 'success');
      setBanners(await fetchBanners());
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث حالة البنر', 'error');
    }
  };

  const handleDelete = async (b: AdminBannerItem) => {
    if (!window.confirm(`حذف البنر "${b.title}"؟`)) return;
    try {
      await adminFetch(`/api/t/${slug}/admin/banners/${b.id}`, { method: 'DELETE' });
      onNotify('تم حذف البنر', 'success');
      setBanners(await fetchBanners());
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حذف البنر', 'error');
    }
  };

  const previewTitle = design.heroTitle.trim() || chatTitle;
  const isLightPreview = design.cardTheme === 'light';

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">محرر تصميم صفحة الدخول والبنرات</h2>
          <p className="text-sm text-slate-400">
            صمّم واجهة دخول شاتك بروح فلة الخليج مع معاينة حية فورية، وأدِر البنرات المجدولة
          </p>
        </div>

        <div className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 p-1">
          <button
            type="button"
            data-testid="banners-tab-designer"
            onClick={() => setActiveTab('designer')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              activeTab === 'designer'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            <Palette className="h-3.5 w-3.5" />
            <span>محرر صفحة الدخول (معاينة حية)</span>
          </button>
          <button
            type="button"
            data-testid="banners-tab-list"
            onClick={() => setActiveTab('banners')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-bold transition ${
              activeTab === 'banners'
                ? 'bg-amber-500 text-slate-950'
                : 'text-slate-300 hover:bg-slate-800'
            }`}
          >
            <ImagePlus className="h-3.5 w-3.5" />
            <span>البنرات المجدولة ({banners.length})</span>
          </button>
        </div>
      </div>

      {/* TAB 1: LIVE VISUAL LOGIN PAGE DESIGNER */}
      {activeTab === 'designer' && (
        <div
          data-testid="login-visual-designer"
          className="grid grid-cols-1 gap-5 xl:grid-cols-12 items-start"
        >
          {/* Controls Column */}
          <div className="xl:col-span-6 space-y-4 rounded-2xl border border-slate-800 bg-slate-900/75 p-5">
            {designLoading ? (
              <p className="py-8 text-center text-sm text-slate-400">جاري تحميل التصميم...</p>
            ) : (
              <>
                <div>
                  <h3 className="mb-2 text-xs font-extrabold text-amber-300">
                    ✨ قوالب جاهزة بضغطة زر
                  </h3>
                  <div className="grid grid-cols-2 gap-2">
                    {(Object.keys(LOGIN_DESIGN_PRESETS) as LoginTemplateKey[]).map((key) => {
                      const preset = LOGIN_DESIGN_PRESETS[key];
                      const active = design.templateKey === key;
                      return (
                        <button
                          key={key}
                          type="button"
                          data-testid={`login-preset-${key}`}
                          onClick={() => applyPreset(key)}
                          className={`rounded-xl border p-2.5 text-right transition ${
                            active
                              ? 'border-amber-400 bg-amber-500/15 text-amber-200'
                              : 'border-slate-700 bg-slate-950/70 text-slate-300 hover:border-slate-500'
                          }`}
                        >
                          <div className="text-xs font-extrabold">{preset.labelAr}</div>
                          <div className="mt-0.5 text-[10px] text-slate-400 line-clamp-1">
                            {preset.descAr}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">عنوان صفحة الدخول</label>
                    <input
                      value={design.heroTitle}
                      onChange={(e) => setDesign({ ...design, heroTitle: e.target.value })}
                      placeholder={chatTitle}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">الشارة الترحيبية</label>
                    <input
                      value={design.heroBadgeText}
                      onChange={(e) => setDesign({ ...design, heroBadgeText: e.target.value })}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs text-slate-300">الوصف الترحيبي</label>
                    <input
                      value={design.heroSubtitle}
                      onChange={(e) => setDesign({ ...design, heroSubtitle: e.target.value })}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="mb-1 block text-xs text-slate-300">نص الشريط المتحرك / الترحيبي</label>
                    <input
                      value={design.welcomeRibbonText}
                      onChange={(e) => setDesign({ ...design, welcomeRibbonText: e.target.value })}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
                    />
                  </div>
                </div>

                {/* Colors & Surface Mode */}
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-300">بداية الترويسة</label>
                    <input
                      type="color"
                      value={design.heroBgFrom}
                      onChange={(e) => setDesign({ ...design, heroBgFrom: e.target.value })}
                      className="h-9 w-full rounded-lg border border-slate-700 bg-slate-950 p-1"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-300">نهاية الترويسة</label>
                    <input
                      type="color"
                      value={design.heroBgTo}
                      onChange={(e) => setDesign({ ...design, heroBgTo: e.target.value })}
                      className="h-9 w-full rounded-lg border border-slate-700 bg-slate-950 p-1"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-300">خلفية الصفحة</label>
                    <input
                      type="color"
                      value={design.pageBgColor}
                      onChange={(e) => setDesign({ ...design, pageBgColor: e.target.value })}
                      className="h-9 w-full rounded-lg border border-slate-700 bg-slate-950 p-1"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-[11px] text-slate-300">لون الأزرار</label>
                    <input
                      type="color"
                      value={design.accentColor}
                      onChange={(e) => setDesign({ ...design, accentColor: e.target.value })}
                      className="h-9 w-full rounded-lg border border-slate-700 bg-slate-950 p-1"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">نمط البطاقة</label>
                    <select
                      value={design.cardTheme}
                      onChange={(e) =>
                        setDesign({
                          ...design,
                          cardTheme: e.target.value as LoginDesignConfig['cardTheme'],
                        })
                      }
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                    >
                      <option value="light">فاتح أنيق (فلة الخليج)</option>
                      <option value="dark">داكن ملكي</option>
                      <option value="glass">زجاجي شفاف</option>
                    </select>
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">نص تبويب الزائر</label>
                    <input
                      value={design.guestBtnLabel}
                      onChange={(e) => setDesign({ ...design, guestBtnLabel: e.target.value })}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                    />
                  </div>
                  <div>
                    <label className="mb-1 block text-xs text-slate-300">نص تبويب الأعضاء</label>
                    <input
                      value={design.memberBtnLabel}
                      onChange={(e) => setDesign({ ...design, memberBtnLabel: e.target.value })}
                      className="w-full rounded-xl border border-slate-700 bg-slate-950 px-2.5 py-2 text-xs text-white"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-3">
                  <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700">
                    <Upload className="h-3.5 w-3.5 text-amber-400" />
                    <span>{uploadingHero ? 'جاري الرفع...' : 'رفع صورة غلاف الترويسة'}</span>
                    <input
                      type="file"
                      accept="image/png,image/jpeg,image/webp,image/gif"
                      onChange={(e) => void handleUploadHeroBg(e)}
                      className="hidden"
                    />
                  </label>
                  {design.heroImageUrl && (
                    <button
                      type="button"
                      onClick={() => setDesign({ ...design, heroImageUrl: '' })}
                      className="rounded-lg bg-rose-500/15 px-2.5 py-1.5 text-xs font-bold text-rose-300 hover:bg-rose-500/25"
                    >
                      إزالة صورة الغلاف
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-xs text-slate-200 cursor-pointer">
                    <span>إظهار بطاقة المتواجدون الآن</span>
                    <input
                      type="checkbox"
                      checked={design.showOnlineCounter}
                      onChange={(e) =>
                        setDesign({ ...design, showOnlineCounter: e.target.checked })
                      }
                      className="alsultan-checkbox"
                    />
                  </label>
                  <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5 text-xs text-slate-200 cursor-pointer">
                    <span>إظهار الشريط الترحيبي</span>
                    <input
                      type="checkbox"
                      checked={design.showWelcomeRibbon}
                      onChange={(e) =>
                        setDesign({ ...design, showWelcomeRibbon: e.target.checked })
                      }
                      className="alsultan-checkbox"
                    />
                  </label>
                </div>

                <button
                  type="button"
                  disabled={savingDesign}
                  data-testid="save-login-design-btn"
                  onClick={() => void handleSaveDesign()}
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-amber-500 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  <Save className="h-4 w-4" />
                  <span>{savingDesign ? 'جاري النشر...' : 'حفظ ونشر تصميم صفحة الدخول'}</span>
                </button>
              </>
            )}
          </div>

          {/* Live Interactive Preview Frame (Mobile / Desktop toggle) */}
          <div className="xl:col-span-6 space-y-3 rounded-2xl border border-slate-800 bg-slate-900/75 p-4">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
                <Sparkles className="h-3.5 w-3.5" />
                <span>معاينة حية فورية لصفحة الدخول</span>
              </span>
              <div className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 p-0.5">
                <button
                  type="button"
                  onClick={() => setPreviewDevice('mobile')}
                  className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-bold ${
                    previewDevice === 'mobile'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Smartphone className="h-3 w-3" />
                  <span>جوال</span>
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewDevice('desktop')}
                  className={`inline-flex items-center gap-1 rounded px-2 py-1 text-[11px] font-bold ${
                    previewDevice === 'desktop'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Monitor className="h-3 w-3" />
                  <span>كمبيوتر</span>
                </button>
              </div>
            </div>

            <div className="flex justify-center">
              <div
                data-testid="login-live-preview-canvas"
                className={`overflow-hidden rounded-2xl border-2 border-slate-700 shadow-2xl transition-all ${
                  previewDevice === 'mobile' ? 'w-full max-w-[340px]' : 'w-full'
                }`}
                style={{ backgroundColor: design.pageBgColor }}
              >
                {/* Preview Hero */}
                <div
                  className="relative px-4 py-4 text-center text-white"
                  style={{
                    background: `linear-gradient(135deg, ${design.heroBgFrom}, ${design.heroBgTo})`,
                  }}
                >
                  {design.heroImageUrl && (
                    <div
                      className="pointer-events-none absolute inset-0 bg-cover bg-center opacity-25"
                      style={{ backgroundImage: `url(${design.heroImageUrl})` }}
                    />
                  )}
                  <div className="relative z-10">
                    <div className="text-base font-black">{previewTitle}</div>
                    {design.heroBadgeText && (
                      <div className="mt-1 inline-block rounded-full bg-white/15 px-2 py-0.5 text-[10px] font-bold">
                        ✨ {design.heroBadgeText}
                      </div>
                    )}
                    {design.heroSubtitle && (
                      <p className="mt-1.5 text-[11px] text-white/85">{design.heroSubtitle}</p>
                    )}
                  </div>
                </div>
                {design.showWelcomeRibbon && design.welcomeRibbonText && (
                  <div className="bg-black/30 px-3 py-1 text-center text-[10px] font-bold text-amber-200">
                    {design.welcomeRibbonText}
                  </div>
                )}

                {/* Preview Body */}
                <div
                  className={`p-3.5 grid gap-3 ${
                    previewDevice === 'desktop' && design.showOnlineCounter
                      ? 'grid-cols-12'
                      : 'grid-cols-1'
                  }`}
                >
                  <div
                    className={`${
                      previewDevice === 'desktop' && design.showOnlineCounter
                        ? 'col-span-7'
                        : 'col-span-1'
                    } rounded-xl border p-3.5 shadow ${
                      isLightPreview
                        ? 'border-slate-200 bg-white text-slate-900'
                        : 'border-white/15 bg-slate-900/90 text-white'
                    }`}
                  >
                    <div className="mb-3 grid grid-cols-3 gap-1 rounded-lg bg-slate-500/15 p-1 text-[10px] font-extrabold">
                      <span
                        className="rounded py-1 text-center text-white"
                        style={{ backgroundColor: design.accentColor }}
                      >
                        {design.guestBtnLabel}
                      </span>
                      <span className="py-1 text-center opacity-70">{design.memberBtnLabel}</span>
                      <span className="py-1 text-center opacity-70">تسجيل</span>
                    </div>
                    <div
                      className={`mb-2.5 rounded-lg border px-3 py-2 text-[11px] opacity-60 ${
                        isLightPreview ? 'border-slate-300 bg-slate-50' : 'border-white/10 bg-slate-950'
                      }`}
                    >
                      اكتب اسمك المستعار للدخول...
                    </div>
                    <div
                      className="rounded-lg py-2 text-center text-xs font-extrabold text-white"
                      style={{ backgroundColor: design.accentColor }}
                    >
                      دخول الدردشة
                    </div>
                  </div>

                  {design.showOnlineCounter && (
                    <div
                      className={`${
                        previewDevice === 'desktop' ? 'col-span-5' : 'col-span-1'
                      } rounded-xl border p-3 shadow ${
                        isLightPreview
                          ? 'border-slate-200 bg-white text-slate-900'
                          : 'border-white/15 bg-slate-900/85 text-white'
                      }`}
                    >
                      <div className="flex items-center justify-between text-[11px] font-extrabold mb-2">
                        <span>🟢 المتواجدون الآن</span>
                        <span className="text-emerald-500">24 متصل</span>
                      </div>
                      <div className="space-y-1 text-[10px]">
                        <div className="rounded-lg bg-amber-500/15 px-2 py-1 font-bold">
                          👑 حيدر • #101
                        </div>
                        <div className="rounded-lg bg-slate-500/10 px-2 py-1">
                          ✨ زائر الخليج • #412
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 2: SCHEDULED BANNERS CRUD */}
      {activeTab === 'banners' && (
        <div className="space-y-6">
          <form
            onSubmit={handleCreate}
            className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
          >
            <h3 className="flex items-center gap-2 font-bold text-white">
              <Plus className="h-4 w-4 text-amber-400" />
              إضافة بنر جديد
            </h3>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">عنوان البنر</label>
                <input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  required
                  placeholder="مثال: مسابقة الجمعة الكبرى"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">مكان العرض</label>
                <select
                  value={placement}
                  onChange={(e) => setPlacement(e.target.value as AdminBannerItem['placement'])}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                >
                  <option value="login_top">أعلى صفحة الدخول</option>
                  <option value="chat_top">أعلى نافذة الدردشة</option>
                  <option value="sidebar">الشريط الجانبي</option>
                </select>
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  رابط الانتقال (اختياري)
                </label>
                <input
                  value={linkUrl}
                  onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder={`/c/${slug}/rules أو https://...`}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">الترتيب</label>
                <input
                  type="number"
                  value={sortOrder}
                  onChange={(e) => setSortOrder(Number(e.target.value))}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  يبدأ في (اختياري)
                </label>
                <input
                  type="datetime-local"
                  value={startsAt}
                  onChange={(e) => setStartsAt(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-medium text-slate-300">
                  ينتهي في (اختياري)
                </label>
                <input
                  type="datetime-local"
                  value={endsAt}
                  onChange={(e) => setEndsAt(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-4">
              <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700">
                <Upload className="h-4 w-4 text-amber-400" />
                <span>{uploading ? 'جاري الرفع...' : 'رفع صورة البنر (PNG/JPEG/WEBP/GIF)'}</span>
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/gif"
                  onChange={(e) => void handleFileUpload(e)}
                  className="hidden"
                />
              </label>
              {previewUrl && (
                <div className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 p-1.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={previewUrl}
                    alt="معاينة البنر"
                    className="h-12 w-28 rounded-lg object-cover"
                  />
                  <span className="text-xs text-emerald-400">جاهز للربط</span>
                </div>
              )}
            </div>

            <div className="flex justify-end">
              <button
                type="submit"
                disabled={saving || uploading}
                className="rounded-xl bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {saving ? 'جاري الحفظ...' : 'حفظ ونشر البنر'}
              </button>
            </div>
          </form>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {loading ? (
              <div className="col-span-full rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-400">
                جاري تحميل البنرات...
              </div>
            ) : banners.length === 0 ? (
              <div className="col-span-full rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-400">
                لا توجد بنرات مضافة بعد.
              </div>
            ) : (
              banners.map((b) => (
                <div
                  key={b.id}
                  className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
                >
                  <div className="space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <h4 className="font-bold text-white">{b.title}</h4>
                        <div className="mt-1 flex flex-wrap gap-2 text-xs">
                          <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                            {PLACEMENT_LABELS[b.placement]}
                          </span>
                          <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-400">
                            ترتيب: {b.sortOrder}
                          </span>
                          <span
                            className={`rounded px-2 py-0.5 ${
                              b.isActive
                                ? 'bg-emerald-500/15 text-emerald-300'
                                : 'bg-slate-800 text-slate-400'
                            }`}
                          >
                            {b.isActive ? 'مفعّل' : 'متوقف'}
                          </span>
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleToggle(b)}
                          title={b.isActive ? 'إيقاف' : 'تفعيل'}
                          className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
                        >
                          {b.isActive ? (
                            <ToggleRight className="h-4 w-4 text-emerald-400" />
                          ) : (
                            <ToggleLeft className="h-4 w-4 text-slate-500" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDelete(b)}
                          className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </div>
                    </div>

                    {b.adminPreviewUrl ? (
                      /* eslint-disable-next-line @next/next/no-img-element */
                      <img
                        src={b.adminPreviewUrl}
                        alt={b.title}
                        className="h-32 w-full rounded-xl border border-slate-800 object-cover"
                      />
                    ) : (
                      <div className="flex h-20 items-center justify-center rounded-xl border border-dashed border-slate-800 bg-slate-950/60 text-xs text-slate-500">
                        <ImagePlus className="me-1.5 h-4 w-4" />
                        بنر نصي بدون صورة مرفقة
                      </div>
                    )}

                    <div className="space-y-1 text-xs text-slate-400">
                      {b.linkUrl && (
                        <div className="flex items-center gap-1 truncate text-sky-400">
                          <Link2 className="h-3.5 w-3.5 shrink-0" />
                          <span className="truncate">{b.linkUrl}</span>
                        </div>
                      )}
                      {(b.startsAt || b.endsAt) && (
                        <div>
                          الجدولة: {formatDateAr(b.startsAt)} ← {formatDateAr(b.endsAt)}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { Heart, Palette, Save, Upload } from 'lucide-react';
import {
  DEFAULT_LIKE_REQUIREMENTS,
  LIKE_GATED_FEATURES_META,
  type LikeRequirementsConfig,
} from '@/lib/like-gates';
import { adminFetch } from '../api-client';
import { THEME_PRESETS, type AdminRoomItem, type ThemeConfig, type ThemePresetKey } from '../types';

export function ThemeStudioPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [rooms, setRooms] = useState<AdminRoomItem[]>([]);
  const [tenantName, setTenantName] = useState('');
  const [chatTitle, setChatTitle] = useState('');
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [themePreset, setThemePreset] = useState<ThemePresetKey>('royal-dark');
  const [primaryColor, setPrimaryColor] = useState('#d97706');
  const [accentColor, setAccentColor] = useState('#6366f1');
  const [bgColor, setBgColor] = useState('#0f172a');
  const [logoMediaId, setLogoMediaId] = useState<string | null>(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);
  const [loginBgMediaId, setLoginBgMediaId] = useState<string | null>(null);
  const [loginBgPreviewUrl, setLoginBgPreviewUrl] = useState<string | null>(null);
  const [allowGuests, setAllowGuests] = useState(true);
  const [allowRegistration, setAllowRegistration] = useState(true);
  const [defaultRoomId, setDefaultRoomId] = useState<string>('');
  const [likeCooldownHours, setLikeCooldownHours] = useState(24);
  const [likeRequirements, setLikeRequirements] = useState<LikeRequirementsConfig>({
    ...DEFAULT_LIKE_REQUIREMENTS,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const fetchThemeData = useCallback(async () => {
    const [themeRes, roomsRes] = await Promise.all([
      adminFetch<{ theme: ThemeConfig }>(`/api/t/${slug}/admin/theme`),
      adminFetch<{ rooms: AdminRoomItem[] }>(`/api/t/${slug}/admin/rooms`),
    ]);
    return { theme: themeRes.theme, rooms: roomsRes.rooms };
  }, [slug]);

  useEffect(() => {
    let active = true;
    fetchThemeData()
      .then(({ theme: t, rooms: r }) => {
        if (active) {
          setTenantName(t.tenantName);
          setChatTitle(t.chatTitle);
          setWelcomeMessage(t.welcomeMessage);
          setThemePreset(t.themePreset);
          setPrimaryColor(t.primaryColor);
          setAccentColor(t.accentColor);
          setBgColor(t.bgColor);
          setLogoMediaId(t.logoMediaId);
          setLogoPreviewUrl(t.logoPreviewUrl);
          setLoginBgMediaId(t.loginBgMediaId);
          setLoginBgPreviewUrl(t.loginBgPreviewUrl);
          setAllowGuests(t.allowGuests);
          setAllowRegistration(t.allowRegistration);
          setDefaultRoomId(t.defaultRoomId ? String(t.defaultRoomId) : '');
          setLikeCooldownHours(t.likeCooldownHours);
          if (t.likeRequirements) {
            setLikeRequirements({
              ...DEFAULT_LIKE_REQUIREMENTS,
              ...t.likeRequirements,
            });
          }
          setRooms(r);
        }
      })
      .catch((err) => {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل إعدادات المظهر', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchThemeData, onNotify]);

  const applyPreset = (presetKey: ThemePresetKey) => {
    setThemePreset(presetKey);
    const p = THEME_PRESETS.find((x) => x.key === presetKey);
    if (p) {
      setPrimaryColor(p.primaryColor);
      setAccentColor(p.accentColor);
      setBgColor(p.bgColor);
    }
  };

  const uploadMedia = async (file: File, kind: 'logo' | 'cover') => {
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', kind);
      const res = await adminFetch<{ id: string; adminPreviewUrl: string }>(
        `/api/t/${slug}/admin/media`,
        { method: 'POST', body: fd }
      );
      if (kind === 'logo') {
        setLogoMediaId(res.id);
        setLogoPreviewUrl(res.adminPreviewUrl);
      } else {
        setLoginBgMediaId(res.id);
        setLoginBgPreviewUrl(res.adminPreviewUrl);
      }
      onNotify('تم رفع الصورة بنجاح', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر رفع الصورة', 'error');
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await adminFetch(`/api/t/${slug}/admin/theme`, {
        method: 'PUT',
        body: JSON.stringify({
          tenantName,
          chatTitle,
          welcomeMessage,
          themePreset,
          primaryColor,
          accentColor,
          bgColor,
          logoMediaId,
          loginBgMediaId,
          allowGuests,
          allowRegistration,
          defaultRoomId: defaultRoomId ? Number(defaultRoomId) : null,
          likeCooldownHours: Number(likeCooldownHours),
          likeRequirements,
        }),
      });
      onNotify('تم تحديث هوية ومظهر الشات بنجاح', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ المظهر', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-400">
        جاري تحميل استوديو المظهر...
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-white">
            <Palette className="h-5 w-5 text-amber-400" />
            استوديو المظهر والهوية
          </h2>
          <p className="text-sm text-slate-400">
            تخصيص ألوان الشات، القالب الجاهز، الشعار، خلفية الدخول، وخيارات الزوار والتسجيل
          </p>
        </div>
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? 'جاري الحفظ...' : 'حفظ الهوية والمظهر'}
        </button>
      </div>

      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        {THEME_PRESETS.map((preset) => {
          const active = themePreset === preset.key;
          return (
            <button
              key={preset.key}
              type="button"
              onClick={() => applyPreset(preset.key)}
              className={`rounded-2xl border p-4 text-start transition ${
                active
                  ? 'border-amber-500 bg-slate-900'
                  : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="font-bold text-white">{preset.labelAr}</span>
                <div className="flex gap-1">
                  <span
                    className="h-4 w-4 rounded-full border border-white/20"
                    style={{ backgroundColor: preset.primaryColor }}
                  />
                  <span
                    className="h-4 w-4 rounded-full border border-white/20"
                    style={{ backgroundColor: preset.accentColor }}
                  />
                  <span
                    className="h-4 w-4 rounded-full border border-white/20"
                    style={{ backgroundColor: preset.bgColor }}
                  />
                </div>
              </div>
              <p className="mt-1.5 text-xs text-slate-400">{preset.descriptionAr}</p>
            </button>
          );
        })}
      </div>

      <div className="grid grid-cols-1 gap-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 md:grid-cols-2">
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-300">اسم الشات</label>
          <input
            value={tenantName}
            onChange={(e) => setTenantName(e.target.value)}
            required
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-medium text-slate-300">عنوان نافذة الشات</label>
          <input
            value={chatTitle}
            onChange={(e) => setChatTitle(e.target.value)}
            required
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>
        <div className="md:col-span-2">
          <label className="mb-1 block text-xs font-medium text-slate-300">رسالة الترحيب</label>
          <textarea
            rows={2}
            value={welcomeMessage}
            onChange={(e) => setWelcomeMessage(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div className="grid grid-cols-3 gap-3 md:col-span-2">
          <div>
            <label className="mb-1 block text-xs text-slate-300">اللون الأساسي</label>
            <input
              type="color"
              value={primaryColor}
              onChange={(e) => setPrimaryColor(e.target.value)}
              className="h-10 w-full cursor-pointer rounded-xl border border-slate-700 bg-slate-950"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-300">اللون الثانوي</label>
            <input
              type="color"
              value={accentColor}
              onChange={(e) => setAccentColor(e.target.value)}
              className="h-10 w-full cursor-pointer rounded-xl border border-slate-700 bg-slate-950"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs text-slate-300">لون الخلفية</label>
            <input
              type="color"
              value={bgColor}
              onChange={(e) => setBgColor(e.target.value)}
              className="h-10 w-full cursor-pointer rounded-xl border border-slate-700 bg-slate-950"
            />
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-300">الغرفة الافتراضية عند الدخول</label>
          <select
            value={defaultRoomId}
            onChange={(e) => setDefaultRoomId(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          >
            <option value="">تلقائي</option>
            {rooms.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-300">
            فترة الانتظار بين الإعجابات (مضبوطة حالياً على 10 دقائق)
          </label>
          <input
            type="number"
            min={0}
            max={720}
            value={likeCooldownHours}
            onChange={(e) => setLikeCooldownHours(Number(e.target.value))}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div className="flex flex-wrap gap-6 pt-2 text-sm text-slate-200 md:col-span-2">
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={allowGuests}
              onChange={(e) => setAllowGuests(e.target.checked)}
            />
            <span>السماح بدخول الزوار</span>
          </label>
          <label className="flex items-center gap-2">
            <input
              type="checkbox"
              checked={allowRegistration}
              onChange={(e) => setAllowRegistration(e.target.checked)}
            />
            <span>فتح تسجيل العضويات الجديدة</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700">
            <Upload className="h-4 w-4 text-amber-400" />
            <span>رفع شعار الشات</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadMedia(f, 'logo');
              }}
              className="hidden"
            />
          </label>
          {logoPreviewUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logoPreviewUrl}
              alt="شعار الشات"
              className="h-12 w-12 rounded-xl border border-slate-700 object-cover"
            />
          )}
        </div>

        <div className="flex flex-wrap items-center gap-4 pt-2">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700">
            <Upload className="h-4 w-4 text-indigo-400" />
            <span>رفع خلفية صفحة الدخول</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void uploadMedia(f, 'cover');
              }}
              className="hidden"
            />
          </label>
          {loginBgPreviewUrl && (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={loginBgPreviewUrl}
              alt="خلفية الدخول"
              className="h-12 w-20 rounded-xl border border-slate-700 object-cover"
            />
          )}
        </div>
      </div>

      {/* Likes-Based Feature Gating Configuration */}
      <div className="rounded-2xl border border-rose-500/30 bg-slate-900/70 p-5 space-y-4">
        <div className="flex items-start gap-2.5">
          <Heart className="mt-0.5 h-5 w-5 shrink-0 text-rose-400" />
          <div>
            <h3 className="text-base font-bold text-white">
              ربط خصائص الشات بعدد اللايكات (قيود الاستخدام للأعضاء والزوار)
            </h3>
            <p className="text-xs text-slate-400">
              حدّد الحد الأدنى من اللايكات المطلوب لاستخدام كل خاصية (0 = مفتوح للجميع، 10 = يتطلب 10 لايكات). المراقبون والإدارة معفون تلقائياً.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {LIKE_GATED_FEATURES_META.map((feat) => (
            <div
              key={feat.key}
              className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 space-y-1.5"
            >
              <label className="block text-xs font-bold text-slate-200">
                {feat.labelAr}
              </label>
              <p className="text-[10px] text-slate-500">{feat.hintAr}</p>
              <div className="flex items-center gap-2">
                <input
                  type="number"
                  min={0}
                  max={1000000}
                  value={likeRequirements[feat.key] ?? 0}
                  onChange={(e) =>
                    setLikeRequirements((prev) => ({
                      ...prev,
                      [feat.key]: Math.max(0, Math.trunc(Number(e.target.value) || 0)),
                    }))
                  }
                  className="w-full rounded-lg border border-slate-700 bg-slate-900 px-3 py-1.5 text-sm font-bold text-white"
                />
                <span className="shrink-0 text-[11px] font-bold text-rose-400">❤️ لايك</span>
              </div>
            </div>
          ))}
        </div>
      </div>
    </form>
  );
}

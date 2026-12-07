'use client';

import { useEffect, useState } from 'react';
import { Camera, Heart, Save, ShieldCheck, Video } from 'lucide-react';
import {
  DEFAULT_PROFILE_MOMENTS_CONFIG,
  normalizeProfileMomentsConfig,
  type ProfileMomentsConfig,
} from '@/lib/profile-moments-config';
import { adminFetch } from '../api-client';

export function ProfileMomentsAdminPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [cfg, setCfg] = useState<ProfileMomentsConfig>({ ...DEFAULT_PROFILE_MOMENTS_CONFIG });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await adminFetch<{ profileMomentsConfig: ProfileMomentsConfig }>(
          `/api/t/${slug}/admin/profile-limits`
        );
        if (!active) return;
        setCfg(normalizeProfileMomentsConfig(res.profileMomentsConfig));
      } catch (err) {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل إعدادات الملف واللحظات', 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [onNotify, slug]);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await adminFetch<{ profileMomentsConfig: ProfileMomentsConfig }>(
        `/api/t/${slug}/admin/profile-limits`,
        {
          method: 'PUT',
          body: JSON.stringify({ profileMomentsConfig: cfg }),
        }
      );
      setCfg(normalizeProfileMomentsConfig(res.profileMomentsConfig));
      onNotify('تم حفظ إعدادات مدير الملف الشخصي واللحظات وربطها باللايكات والصلاحيات ✨', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر الحفظ', 'error');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-6" data-testid="admin-profile-moments-panel">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold text-white">
          <Camera className="h-5 w-5 text-amber-400" />
          مدير الملف الشخصي واللحظات والمعرض
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          تحكم كامل بعدد اللحظات والصور ومقاطع الفيديو وصلاحيات الزوار مقابل الأعضاء المسجلين، مع ربط تلقائي باللايكات وتذاكر المتجر.
        </p>
      </div>

      {loading ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-400">
          جاري تحميل الإعدادات...
        </div>
      ) : (
        <form onSubmit={handleSave} className="space-y-5">
          {/* Toggles */}
          <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
            <label className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-900/75 p-4 cursor-pointer">
              <div>
                <div className="text-sm font-bold text-white">تفعيل قسم اللحظات والمعرض</div>
                <div className="text-xs text-slate-400">إظهار تبويبات اللحظات والمعرض في بطاقة البروفايل</div>
              </div>
              <input
                type="checkbox"
                checked={cfg.enabled}
                onChange={(e) => setCfg({ ...cfg, enabled: e.target.checked })}
                className="alsultan-checkbox"
              />
            </label>

            <label className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-900/75 p-4 cursor-pointer">
              <div>
                <div className="text-sm font-bold text-white">السماح للزوار بنشر اللحظات</div>
                <div className="text-xs text-slate-400">عند الإيقاف يُحصر النشر على الأعضاء المسجلين فقط</div>
              </div>
              <input
                type="checkbox"
                data-testid="pm-allow-guests-moments"
                checked={cfg.allowGuestsMoments}
                onChange={(e) => setCfg({ ...cfg, allowGuestsMoments: e.target.checked })}
                className="alsultan-checkbox"
              />
            </label>

            <label className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-900/75 p-4 cursor-pointer">
              <div>
                <div className="text-sm font-bold text-white">السماح للزوار بالتعليق على اللحظات</div>
                <div className="text-xs text-slate-400">التحكم بإمكانية تعليق الزائر على لحظات الأعضاء</div>
              </div>
              <input
                type="checkbox"
                checked={cfg.allowGuestsComments}
                onChange={(e) => setCfg({ ...cfg, allowGuestsComments: e.target.checked })}
                className="alsultan-checkbox"
              />
            </label>

            <label className="flex items-center justify-between rounded-2xl border border-slate-800 bg-slate-900/75 p-4 cursor-pointer">
              <div className="flex items-center gap-2">
                <Video className="h-4 w-4 text-sky-400" />
                <div>
                  <div className="text-sm font-bold text-white">السماح برفع مقاطع فيديو قصيرة</div>
                  <div className="text-xs text-slate-400">دعم MP4/WebM حتى 4MB داخل اللحظات والمعرض</div>
                </div>
              </div>
              <input
                type="checkbox"
                checked={cfg.allowVideos}
                onChange={(e) => setCfg({ ...cfg, allowVideos: e.target.checked })}
                className="alsultan-checkbox"
              />
            </label>
          </div>

          {/* Quotas */}
          <div className="rounded-2xl border border-slate-800 bg-slate-900/75 p-5 space-y-4">
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-amber-300">
              <ShieldCheck className="h-4 w-4" />
              الحدود القصوى للحصص (اللحظات والصور والفيديو)
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-300">
                  أقصى عدد لحظات يومياً للعضو
                </label>
                <input
                  type="number"
                  min={1}
                  max={200}
                  data-testid="pm-max-per-day"
                  value={cfg.maxMomentsPerDay}
                  onChange={(e) => setCfg({ ...cfg, maxMomentsPerDay: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-300">
                  الحد الأقصى الإجمالي للحظات بالملف
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={cfg.maxMomentsTotal}
                  onChange={(e) => setCfg({ ...cfg, maxMomentsTotal: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-300">
                  أقصى عدد صور في المعرض
                </label>
                <input
                  type="number"
                  min={1}
                  max={500}
                  value={cfg.maxImagesPerMember}
                  onChange={(e) => setCfg({ ...cfg, maxImagesPerMember: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-300">
                  أقصى حجم للفيديو (MB)
                </label>
                <input
                  type="number"
                  min={1}
                  max={4}
                  value={cfg.maxVideoSizeMb}
                  onChange={(e) => setCfg({ ...cfg, maxVideoSizeMb: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>
          </div>

          {/* Direct Likes Gate Linkage */}
          <div className="rounded-2xl border border-rose-500/25 bg-rose-950/15 p-5 space-y-4">
            <h3 className="flex items-center gap-2 text-sm font-extrabold text-rose-300">
              <Heart className="h-4 w-4 fill-rose-400 text-rose-400" />
              الربط المباشر باللايكات وتذاكر المتجر (المراقبون معفون تلقائياً)
            </h3>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-300">
                  أقل لايكات لنشر لحظة
                </label>
                <input
                  type="number"
                  min={0}
                  value={cfg.minLikesMoments}
                  onChange={(e) => setCfg({ ...cfg, minLikesMoments: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-300">
                  أقل لايكات للتعليق على اللحظات
                </label>
                <input
                  type="number"
                  min={0}
                  value={cfg.minLikesMomentComment}
                  onChange={(e) =>
                    setCfg({ ...cfg, minLikesMomentComment: Number(e.target.value) })
                  }
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs font-bold text-slate-300">
                  أقل لايكات لتغيير الصورة الشخصية
                </label>
                <input
                  type="number"
                  min={0}
                  value={cfg.minLikesAvatar}
                  onChange={(e) => setCfg({ ...cfg, minLikesAvatar: Number(e.target.value) })}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                />
              </div>
            </div>
            <p className="text-[11px] text-slate-400">
              💡 ملاحظة ذكية: حدود حروف اللحظات والتعليقات والبايو تُدار ديناميكياً حسب عدد اللايكات من قسم «محاكي حدود الحروف واللايكات»، ويمكن للأعضاء أيضاً فتح هذه الميزات عبر تذكرة «اللحظات والمعرض» في المتجر!
            </p>
          </div>

          <button
            type="submit"
            disabled={saving}
            data-testid="save-profile-moments-cfg-btn"
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-6 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            <span>{saving ? 'جاري الحفظ...' : 'حفظ إعدادات الملف الشخصي واللحظات'}</span>
          </button>
        </form>
      )}
    </div>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Lock, Save, Shield, Upload } from 'lucide-react';
import { adminFetch } from '../api-client';
import type { StaffLoginConfig } from '../types';

export function StaffLoginPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [title, setTitle] = useState('');
  const [subtitle, setSubtitle] = useState('');
  const [showRoster, setShowRoster] = useState(true);
  const [logoMediaId, setLogoMediaId] = useState<string | null>(null);
  const [logoPreviewUrl, setLogoPreviewUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const fetchStaffLogin = useCallback(async () => {
    const res = await adminFetch<{ staffLogin: StaffLoginConfig }>(
      `/api/t/${slug}/admin/staff-login`
    );
    return res.staffLogin;
  }, [slug]);

  useEffect(() => {
    let active = true;
    fetchStaffLogin()
      .then((sl) => {
        if (active) {
          setTitle(sl.staffLoginTitle);
          setSubtitle(sl.staffLoginSubtitle);
          setShowRoster(sl.staffLoginShowRoster);
          setLogoMediaId(sl.staffLoginLogoMediaId);
          setLogoPreviewUrl(sl.staffLoginLogoPreviewUrl);
        }
      })
      .catch((err) => {
        if (active) {
          onNotify(
            err instanceof Error ? err.message : 'تعذر تحميل إعدادات دخول الإدارة',
            'error'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchStaffLogin, onNotify]);

  const handleUploadLogo = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploading(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', 'logo');
      const res = await adminFetch<{ id: string; adminPreviewUrl: string }>(
        `/api/t/${slug}/admin/media`,
        { method: 'POST', body: fd }
      );
      setLogoMediaId(res.id);
      setLogoPreviewUrl(res.adminPreviewUrl);
      onNotify('تم رفع شعار بوابة الإدارة بنجاح', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر رفع الشعار', 'error');
    } finally {
      setUploading(false);
    }
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await adminFetch<{ staffLogin: StaffLoginConfig }>(
        `/api/t/${slug}/admin/staff-login`,
        {
          method: 'PUT',
          body: JSON.stringify({
            staffLoginTitle: title,
            staffLoginSubtitle: subtitle,
            staffLoginShowRoster: showRoster,
            staffLoginLogoMediaId: logoMediaId,
          }),
        }
      );
      setLogoPreviewUrl(res.staffLogin.staffLoginLogoPreviewUrl);
      onNotify('تم حفظ إعدادات صفحة دخول الإدارة بنجاح', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ الإعدادات', 'error');
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-400">
        جاري التحميل...
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
      <form
        onSubmit={handleSave}
        className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-7"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-xl font-bold text-white">منشئ صفحة دخول الإدارة</h2>
            <p className="text-sm text-slate-400">
              تخصيص بوابة دخول المراقبين والسوابر المستقلة لهذا الشات
            </p>
          </div>
          <a
            href={`/c/${slug}/staff-login`}
            target="_blank"
            rel="noreferrer"
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs text-slate-200 hover:bg-slate-700"
          >
            <ExternalLink className="h-3.5 w-3.5" />
            فتح /c/{slug}/staff-login
          </a>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-300">
            عنوان بوابة دخول الإدارة
          </label>
          <input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            required
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-300">
            رسالة الترحيب والتنبيه الأمني للطاقم
          </label>
          <textarea
            rows={3}
            value={subtitle}
            onChange={(e) => setSubtitle(e.target.value)}
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-4 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700">
            <Upload className="h-4 w-4 text-amber-400" />
            <span>{uploading ? 'جاري الرفع...' : 'رفع شعار خاص ببوابة الإدارة'}</span>
            <input
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={(e) => void handleUploadLogo(e)}
              className="hidden"
            />
          </label>
          {logoMediaId && (
            <button
              type="button"
              onClick={() => {
                setLogoMediaId(null);
                setLogoPreviewUrl(null);
              }}
              className="text-xs text-rose-400 hover:underline"
            >
              إزالة الشعار
            </button>
          )}
        </div>

        <label className="flex items-center gap-2 text-sm text-slate-200">
          <input
            type="checkbox"
            checked={showRoster}
            onChange={(e) => setShowRoster(e.target.checked)}
          />
          <span>عرض قائمة الطاقم الإشرافي على صفحة دخول الإدارة</span>
        </label>

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving || uploading}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-6 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {saving ? 'جاري الحفظ...' : 'حفظ إعدادات البوابة'}
          </button>
        </div>
      </form>

      <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-5">
        <div className="mb-3 text-xs font-semibold text-slate-400">معاينة صفحة دخول الإدارة</div>
        <div className="rounded-2xl border border-slate-700 bg-slate-950 p-6 text-center shadow-inner">
          {logoPreviewUrl ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={logoPreviewUrl}
              alt="شعار الإدارة"
              className="mx-auto mb-3 h-16 w-16 rounded-2xl border border-amber-500/40 object-cover"
            />
          ) : (
            <div className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-amber-500/15 text-amber-400">
              <Shield className="h-7 w-7" />
            </div>
          )}
          <h3 className="text-lg font-extrabold text-white">{title || 'بوابة دخول الإدارة'}</h3>
          <p className="mt-2 text-xs leading-relaxed text-slate-400">
            {subtitle || 'مخصصة للمراقبين والسوابر المصرح لهم'}
          </p>
          <div className="mt-5 space-y-2 text-start">
            <div className="h-9 rounded-xl border border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-500">
              اسم المستخدم الإداري
            </div>
            <div className="flex h-9 items-center justify-between rounded-xl border border-slate-800 bg-slate-900 px-3 text-xs text-slate-500">
              <span>كلمة المرور</span>
              <Lock className="h-3.5 w-3.5" />
            </div>
            <div className="rounded-xl bg-amber-500 py-2 text-center text-xs font-bold text-slate-950">
              دخول الطاقم الإداري
            </div>
          </div>
          {showRoster && (
            <div className="mt-4 rounded-xl border border-slate-800/80 bg-slate-900/60 p-2 text-[11px] text-slate-400">
              سيتم عرض شارات طاقم الإشراف النشطين أسفل النموذج
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

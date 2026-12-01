'use client';

import { useCallback, useEffect, useState } from 'react';
import { ImagePlus, Link2, Plus, ToggleLeft, ToggleRight, Trash2, Upload } from 'lucide-react';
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

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setBanners(await fetchBanners());
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل البنرات', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchBanners, onNotify]);

  useEffect(() => {
    let active = true;
    fetchBanners()
      .then((list) => {
        if (active) setBanners(list);
      })
      .catch((err) => {
        if (active) onNotify(err instanceof Error ? err.message : 'تعذر تحميل البنرات', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchBanners, onNotify]);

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
      await load();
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
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث حالة البنر', 'error');
    }
  };

  const handleDelete = async (b: AdminBannerItem) => {
    if (!window.confirm(`حذف البنر "${b.title}"؟`)) return;
    try {
      await adminFetch(`/api/t/${slug}/admin/banners/${b.id}`, { method: 'DELETE' });
      onNotify('تم حذف البنر', 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حذف البنر', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white">إدارة ورفع البنرات</h2>
        <p className="text-sm text-slate-400">
          رفع صور البنرات الإعلانية المعزولة، تحديد مكان الظهور، جدولة التوقيت، والتحكم بالترتيب
        </p>
      </div>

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
              <option value="login_top">أعلى صفحة الدخول (login_top)</option>
              <option value="chat_top">أعلى نافذة الدردشة (chat_top)</option>
              <option value="sidebar">الشريط الجانبي (sidebar)</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">رابط الانتقال (اختياري)</label>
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
            <label className="mb-1 block text-xs font-medium text-slate-300">يبدأ في (اختياري)</label>
            <input
              type="datetime-local"
              value={startsAt}
              onChange={(e) => setStartsAt(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">ينتهي في (اختياري)</label>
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
                  // eslint-disable-next-line @next/next/no-img-element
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
  );
}

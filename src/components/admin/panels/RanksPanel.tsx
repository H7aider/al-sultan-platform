'use client';

import { useCallback, useEffect, useState } from 'react';
import { Award, CheckSquare, Image as ImageIcon, Plus, Square, Trash2, Upload, X } from 'lucide-react';
import type { PermissionKey } from '@/lib/permissions';
import { adminFetch } from '../api-client';
import { PERMISSION_META, type AdminRankItem } from '../types';

export function RanksPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [ranks, setRanks] = useState<AdminRankItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [editing, setEditing] = useState<AdminRankItem | null>(null);

  const [keyName, setKeyName] = useState('');
  const [nameAr, setNameAr] = useState('');
  const [weight, setWeight] = useState(40);
  const [color, setColor] = useState('#38bdf8');
  const [badgeIcon, setBadgeIcon] = useState('award');
  const [bannerMediaId, setBannerMediaId] = useState<string | null>(null);
  const [bannerPreviewUrl, setBannerPreviewUrl] = useState<string | null>(null);
  const [uploadingBanner, setUploadingBanner] = useState(false);
  const [selectedPerms, setSelectedPerms] = useState<Set<PermissionKey>>(new Set());
  const [saving, setSaving] = useState(false);
  const totalPerms = PERMISSION_META.length;

  const fetchRanks = useCallback(async () => {
    const res = await adminFetch<{ ranks: AdminRankItem[] }>(`/api/t/${slug}/admin/ranks`);
    return res.ranks;
  }, [slug]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      setRanks(await fetchRanks());
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل الرتب', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchRanks, onNotify]);

  useEffect(() => {
    let active = true;
    fetchRanks()
      .then((list) => {
        if (active) setRanks(list);
      })
      .catch((err) => {
        if (active) onNotify(err instanceof Error ? err.message : 'تعذر تحميل الرتب', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchRanks, onNotify]);

  const startNew = () => {
    setEditing(null);
    setKeyName('');
    setNameAr('');
    setWeight(40);
    setColor('#38bdf8');
    setBadgeIcon('award');
    setBannerMediaId(null);
    setBannerPreviewUrl(null);
    setSelectedPerms(new Set());
  };

  const startEdit = (rank: AdminRankItem) => {
    setEditing(rank);
    setKeyName(rank.keyName);
    setNameAr(rank.nameAr);
    setWeight(rank.weight);
    setColor(rank.color);
    setBadgeIcon(rank.badgeIcon);
    setBannerMediaId(rank.bannerMediaId ?? null);
    setBannerPreviewUrl(rank.bannerPreviewUrl ?? rank.bannerUrl ?? null);
    setSelectedPerms(new Set(rank.permissionsJson));
  };

  const handleUploadBanner = async (file: File) => {
    setUploadingBanner(true);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('kind', 'banner');
      const res = await adminFetch<{ id: string; adminPreviewUrl: string }>(
        `/api/t/${slug}/admin/media`,
        { method: 'POST', body: fd }
      );
      setBannerMediaId(res.id);
      setBannerPreviewUrl(res.adminPreviewUrl);
      onNotify('تم رفع بنر الرتبة بنجاح', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر رفع بنر الرتبة', 'error');
    } finally {
      setUploadingBanner(false);
    }
  };

  const togglePerm = (key: PermissionKey) => {
    setSelectedPerms((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const permissions = Array.from(selectedPerms);
      if (editing) {
        await adminFetch(`/api/t/${slug}/admin/ranks/${editing.id}`, {
          method: 'PATCH',
          body: JSON.stringify({
            nameAr,
            weight: Number(weight),
            color,
            badgeIcon,
            bannerMediaId,
            permissions,
          }),
        });
        onNotify(`تم تحديث رتبة "${nameAr}"`, 'success');
      } else {
        await adminFetch(`/api/t/${slug}/admin/ranks`, {
          method: 'POST',
          body: JSON.stringify({
            keyName,
            nameAr,
            weight: Number(weight),
            color,
            badgeIcon,
            bannerMediaId,
            permissions,
          }),
        });
        onNotify(`تم إنشاء رتبة "${nameAr}" بنجاح`, 'success');
      }
      startNew();
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ الرتبة', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (rank: AdminRankItem) => {
    if (!window.confirm(`هل تريد حذف الرتبة "${rank.nameAr}"؟`)) return;
    try {
      await adminFetch(`/api/t/${slug}/admin/ranks/${rank.id}`, { method: 'DELETE' });
      onNotify(`تم حذف الرتبة "${rank.nameAr}"`, 'success');
      if (editing?.id === rank.id) startNew();
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حذف الرتبة', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-xl font-bold text-white">
            إدارة الدرجات والرتب ({totalPerms} صلاحية — أوزان لا نهائية + بنرات)
          </h2>
          <p className="text-sm text-slate-400">
            أنشئ عدداً لا نهائياً من الرتب بأي وزن (الأعلى يظهر أولاً في المتواجدين)، واربط كل رتبة ببنر صورة يظهر بدل الاسم
          </p>
        </div>
        <button
          type="button"
          onClick={startNew}
          className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-4 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400"
        >
          <Plus className="h-4 w-4" />
          رتبة جديدة
        </button>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="space-y-3 lg:col-span-5">
          {loading ? (
            <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-6 text-center text-sm text-slate-400">
              جاري التحميل...
            </div>
          ) : (
            ranks.map((r) => (
              <div
                key={r.id}
                className={`rounded-2xl border p-4 transition ${
                  editing?.id === r.id
                    ? 'border-amber-500/70 bg-slate-900'
                    : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2.5 min-w-0">
                    <span
                      className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border"
                      style={{
                        borderColor: `${r.color}55`,
                        backgroundColor: `${r.color}22`,
                        color: r.color,
                      }}
                    >
                      <Award className="h-4 w-4" />
                    </span>
                    <div className="min-w-0">
                      <div className="font-bold text-white truncate">{r.nameAr}</div>
                      <div className="text-xs text-slate-400">
                        {r.keyName} • الوزن: {r.weight} • الصلاحيات: {r.permissionsJson.length}/{totalPerms}
                      </div>
                      {(r.bannerPreviewUrl || r.bannerUrl) && (
                        <div className="mt-1.5 inline-flex items-center rounded-lg border border-slate-700 bg-white px-2 py-0.5">
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img
                            src={r.bannerPreviewUrl || r.bannerUrl || ''}
                            alt={`بنر ${r.nameAr}`}
                            className="h-6 max-w-[160px] object-contain"
                          />
                        </div>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => startEdit(r)}
                      className="rounded-lg border border-slate-700 bg-slate-800 px-3 py-1 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      تعديل
                    </button>
                    {!r.isSystem && (
                      <button
                        type="button"
                        onClick={() => void handleDelete(r)}
                        className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              </div>
            ))
          )}
        </div>

        <form
          onSubmit={handleSubmit}
          className="space-y-5 rounded-2xl border border-slate-800 bg-slate-900/70 p-5 lg:col-span-7"
        >
          <div className="flex items-center justify-between border-b border-slate-800 pb-3">
            <h3 className="font-bold text-white">
              {editing ? `تعديل رتبة: ${editing.nameAr}` : 'إنشاء رتبة مخصصة جديدة'}
            </h3>
            <div className="flex gap-2 text-xs">
              <button
                type="button"
                onClick={() => setSelectedPerms(new Set(PERMISSION_META.map((p) => p.key)))}
                className="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800"
              >
                تحديد الكل
              </button>
              <button
                type="button"
                onClick={() => setSelectedPerms(new Set())}
                className="rounded-lg border border-slate-700 px-2.5 py-1 text-slate-300 hover:bg-slate-800"
              >
                إلغاء الكل
              </button>
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                المعرف الإنجليزي (keyName)
              </label>
              <input
                value={keyName}
                onChange={(e) => setKeyName(e.target.value)}
                disabled={Boolean(editing)}
                required
                pattern="^[a-z][a-z0-9_]{1,48}$"
                placeholder="مثال: senior_mod"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white disabled:opacity-50"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                الاسم العربي للرتبة
              </label>
              <input
                value={nameAr}
                onChange={(e) => setNameAr(e.target.value)}
                required
                placeholder="مثال: مراقب متقدم"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                وزن الرتبة (بلا حد — كلما زاد الرقم ارتفع الترتيب في المتواجدين)
              </label>
              <input
                type="number"
                min={editing?.keyName === 'owner' ? 100 : 0}
                max={999999}
                value={weight}
                onChange={(e) => setWeight(Number(e.target.value))}
                required
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                لون الشارة (Hex)
              </label>
              <div className="flex items-center gap-2">
                <input
                  type="color"
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="h-9 w-12 cursor-pointer rounded-lg border border-slate-700 bg-slate-950"
                />
                <input
                  value={color}
                  onChange={(e) => setColor(e.target.value)}
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 font-mono text-sm text-white"
                />
              </div>
            </div>
          </div>

          {/* Rank Name Image Banner Upload */}
          <div className="rounded-xl border border-slate-800 bg-slate-950/60 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <ImageIcon className="h-4 w-4 text-amber-400" />
                <div>
                  <div className="text-xs font-bold text-white">
                    بنر الرتبة (صورة تظهر بدل الاسم في المتواجدين والشات)
                  </div>
                  <div className="text-[11px] text-slate-400">
                    ارفع صورة PNG/GIF/WebP شفافة (مقاس مقترح 220×40) لتمييز أصحاب هذه الرتبة
                  </div>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-500/15 px-3 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/25">
                  <Upload className="h-3.5 w-3.5" />
                  <span>{uploadingBanner ? 'جاري الرفع...' : 'رفع بنر الرتبة'}</span>
                  <input
                    type="file"
                    accept="image/png,image/jpeg,image/webp,image/gif"
                    disabled={uploadingBanner}
                    onChange={(e) => {
                      const f = e.target.files?.[0];
                      e.target.value = '';
                      if (f) void handleUploadBanner(f);
                    }}
                    className="hidden"
                  />
                </label>
                {bannerMediaId && (
                  <button
                    type="button"
                    onClick={() => {
                      setBannerMediaId(null);
                      setBannerPreviewUrl(null);
                    }}
                    className="inline-flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-2.5 py-1.5 text-xs font-bold text-rose-300 hover:bg-rose-500/20"
                  >
                    <X className="h-3.5 w-3.5" />
                    <span>إزالة</span>
                  </button>
                )}
              </div>
            </div>
            {bannerPreviewUrl && (
              <div className="flex items-center gap-3 rounded-xl border border-slate-700 bg-white px-3 py-2">
                <div
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-xs font-extrabold text-white"
                  style={{ backgroundColor: color }}
                >
                  {(nameAr || 'ر').slice(0, 1)}
                </div>
                <div className="min-w-0">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={bannerPreviewUrl}
                    alt="معاينة بنر الرتبة"
                    className="h-7 max-w-[200px] object-contain"
                  />
                  <div className="text-[10px] text-slate-500">معاينة الظهور في قائمة المتواجدين والشات</div>
                </div>
              </div>
            )}
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold text-amber-300">
              مصفوفة الصلاحيات ({selectedPerms.size} / {totalPerms} محددة)
            </div>
            <div className="grid max-h-96 grid-cols-1 gap-2 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/60 p-3 sm:grid-cols-2">
              {PERMISSION_META.map((perm) => {
                const checked = selectedPerms.has(perm.key);
                const isNew = perm.bit >= 25;
                return (
                  <button
                    key={perm.key}
                    type="button"
                    onClick={() => togglePerm(perm.key)}
                    className={`flex items-center justify-between rounded-xl border px-3 py-2 text-start text-xs transition ${
                      checked
                        ? 'border-amber-500/50 bg-amber-500/10 text-white'
                        : isNew
                          ? 'border-purple-500/35 bg-purple-950/25 text-purple-200 hover:border-purple-400/60'
                          : 'border-slate-800 bg-slate-900/60 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <div>
                      <div className="flex items-center gap-1.5 font-semibold">
                        <span>{perm.labelAr}</span>
                        {isNew && (
                          <span className="rounded bg-purple-500/30 px-1.5 py-0.2 text-[9px] font-extrabold text-purple-200">
                            جديد ✨
                          </span>
                        )}
                      </div>
                      <div className="text-[10px] text-slate-500">
                        {perm.categoryAr} • Bit {perm.bit}
                      </div>
                    </div>
                    {checked ? (
                      <CheckSquare className="h-4 w-4 shrink-0 text-amber-400" />
                    ) : (
                      <Square className="h-4 w-4 shrink-0 text-slate-600" />
                    )}
                  </button>
                );
              })}
            </div>
          </div>

          <div className="flex justify-end gap-2">
            {editing && (
              <button
                type="button"
                onClick={startNew}
                className="rounded-xl border border-slate-700 px-4 py-2 text-sm text-slate-300 hover:bg-slate-800"
              >
                إلغاء التعديل
              </button>
            )}
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-amber-500 px-6 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
            >
              {saving ? 'جاري الحفظ...' : editing ? 'تحديث الرتبة' : 'إنشاء الرتبة'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

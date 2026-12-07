'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Gift,
  ImagePlus,
  Link2,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { NameGiftDTO } from '@/components/chat/types';
import { adminFetch, adminUploadMedia } from '../api-client';

export function NameGiftsPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [gifts, setGifts] = useState<NameGiftDTO[]>([]);
  const [loading, setLoading] = useState(true);

  const [sourceMode, setSourceMode] = useState<'upload' | 'url'>('upload');
  const [name, setName] = useState('');
  const [imageUrl, setImageUrl] = useState('');
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');

  const fileRef = useRef<HTMLInputElement | null>(null);

  const fetchGifts = useCallback(async () => {
    return adminFetch<{ nameGifts: NameGiftDTO[] }>(`/api/t/${slug}/admin/name-gifts`);
  }, [slug]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchGifts();
      setGifts(res.nameGifts ?? []);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل هدايا الأسماء', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchGifts, onNotify]);

  useEffect(() => {
    let active = true;
    fetchGifts()
      .then((res) => {
        if (active) setGifts(res.nameGifts ?? []);
      })
      .catch((err) => {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل هدايا الأسماء', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchGifts, onNotify]);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const uploaded = await adminUploadMedia(slug, file, 'gift');
      setMediaId(uploaded.id);
      setImageUrl('');
      onNotify('تم رفع أيقونة هدية الاسم بنجاح — أدخل اسماً لها واضغط إضافة', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل رفع الملف', 'error');
    } finally {
      setUploading(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const cleanedName = name.trim();
    if (!cleanedName) {
      onNotify('يرجى إدخال اسم لهدية الاسم (مثل: تاج ملكي)', 'error');
      return;
    }
    if (sourceMode === 'upload' && !mediaId) {
      onNotify('يرجى رفع صورة أو GIF متحرك أولاً', 'error');
      return;
    }
    if (sourceMode === 'url' && !imageUrl.trim()) {
      onNotify('يرجى إدخال رابط الصورة أو GIF', 'error');
      return;
    }

    setSaving(true);
    try {
      await adminFetch(`/api/t/${slug}/admin/name-gifts`, {
        method: 'POST',
        body: JSON.stringify({
          name: cleanedName,
          mediaId: sourceMode === 'upload' ? mediaId : null,
          imageUrl: sourceMode === 'url' ? imageUrl.trim() : null,
        }),
      });
      onNotify(`تمت إضافة هدية الاسم "${cleanedName}" بنجاح ✨`, 'success');
      setName('');
      setMediaId(null);
      setImageUrl('');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إضافة هدية الاسم', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveInlineEdit(item: NameGiftDTO) {
    const trimmed = editName.trim();
    if (!trimmed) return;
    try {
      await adminFetch(`/api/t/${slug}/admin/name-gifts/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ name: trimmed }),
      });
      onNotify('تم تحديث اسم الهدية بنجاح', 'success');
      setEditingId(null);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر التعديل', 'error');
    }
  }

  async function handleToggle(item: NameGiftDTO) {
    try {
      await adminFetch(`/api/t/${slug}/admin/name-gifts/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !item.isActive }),
      });
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث الحالة', 'error');
    }
  }

  async function handleDelete(item: NameGiftDTO) {
    if (!window.confirm(`حذف هدية الاسم "${item.name}" نهائياً؟`)) return;
    try {
      await adminFetch(`/api/t/${slug}/admin/name-gifts/${item.id}`, { method: 'DELETE' });
      onNotify('تم حذف هدية الاسم بنجاح', 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر الحذف', 'error');
    }
  }

  const previewSrc =
    sourceMode === 'upload' && mediaId
      ? `/api/t/${slug}/media/${mediaId}`
      : sourceMode === 'url' && imageUrl.trim()
        ? imageUrl.trim()
        : null;

  return (
    <div className="space-y-6" data-testid="admin-name-gifts-panel">
      <div>
        <h2 className="flex items-center gap-2 text-xl font-bold text-white">
          <Sparkles className="h-5 w-5 text-amber-400" />
          هدايا الأسماء المتحركة والمخصصة ({gifts.length})
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          ارفع أيقونات متحركة (GIF / WebP / PNG) لتمنحها الإدارة والمراقبون (أصحاب صلاحية إرسال الهدايا) أمام أسماء الزوار والأعضاء في قائمة المتواجدين والرسائل والملف الشخصي.
        </p>
      </div>

      {/* Add Name Gift Form */}
      <form
        onSubmit={handleCreate}
        className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-bold text-white">
            <Plus className="h-4 w-4 text-amber-400" />
            إضافة هدية اسم جديدة
          </h3>
          <div className="inline-flex rounded-xl border border-slate-700 bg-slate-950 p-1 text-xs">
            <button
              type="button"
              onClick={() => setSourceMode('upload')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-bold transition ${
                sourceMode === 'upload'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <ImagePlus className="h-3.5 w-3.5" />
              رفع صورة / GIF
            </button>
            <button
              type="button"
              onClick={() => setSourceMode('url')}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1 font-bold transition ${
                sourceMode === 'url'
                  ? 'bg-amber-500 text-slate-950'
                  : 'text-slate-300 hover:text-white'
              }`}
            >
              <Link2 className="h-3.5 w-3.5" />
              رابط مباشر URL
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              اسم الهدية
            </label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              maxLength={80}
              placeholder="مثال: تاج ملكي متحرك، وردة VIP، قلب ماسي"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>

          {sourceMode === 'upload' ? (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                رفع ملف الأيقونة (GIF / PNG / WebP)
              </label>
              <div className="flex items-center gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/gif,image/png,image/webp,image/jpeg"
                  onChange={(e) => void handleFileUpload(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={uploading}
                  onClick={() => fileRef.current?.click()}
                  className="inline-flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 px-4 py-2 text-xs font-bold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
                >
                  <ImagePlus className="h-4 w-4" />
                  <span>{uploading ? 'جاري الرفع...' : mediaId ? 'تغيير الملف المرفوع' : 'اختيار صورة / GIF'}</span>
                </button>
                {mediaId && (
                  <span className="text-xs font-semibold text-emerald-300">تم الرفع ✅</span>
                )}
              </div>
            </div>
          ) : (
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">
                رابط الصورة المباشر (https://...)
              </label>
              <input
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                dir="ltr"
                placeholder="https://example.com/crown.gif"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
          )}
        </div>

        {/* Live Preview Beside Sample Nickname */}
        {previewSrc && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-amber-500/30 bg-slate-950/80 px-4 py-3">
            <div className="flex items-center gap-2">
              <span className="text-xs text-slate-400">معاينة أمام الاسم:</span>
              <span className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-slate-900 px-3 py-1.5">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={previewSrc}
                  alt={name || 'هدية'}
                  className="h-5 w-5 object-contain"
                />
                <span className="text-sm font-bold text-amber-300">السلطان</span>
              </span>
            </div>
            <span className="text-[11px] text-slate-400">
              يظهر بنفس الحجم المتناسق أمام اسم العضو
            </span>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving || uploading}
            className="inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            <Gift className="h-4 w-4" />
            <span>{saving ? 'جاري الإضافة...' : 'إضافة هدية الاسم'}</span>
          </button>
        </div>
      </form>

      {/* Existing Name Gifts Grid */}
      {loading ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
          جاري تحميل هدايا الأسماء...
        </div>
      ) : gifts.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-700 bg-slate-900/40 p-10 text-center">
          <Sparkles className="mx-auto mb-2 h-8 w-8 text-amber-400/60" />
          <p className="text-sm font-bold text-slate-200">لا توجد هدايا أسماء مرفوعة بعد</p>
          <p className="mt-1 text-xs text-slate-400">
            ارفع أول أيقونة متحركة أو صورة من النموذج أعلاه ليتمكن المراقبون من منحها للأعضاء!
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {gifts.map((item) => (
            <div
              key={item.id}
              className={`flex items-center justify-between gap-3 rounded-2xl border p-3.5 transition ${
                item.isActive
                  ? 'border-slate-800 bg-slate-900/80'
                  : 'border-slate-800/50 bg-slate-950/60 opacity-60'
              }`}
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-slate-950 p-1.5">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img
                    src={item.src}
                    alt={item.name}
                    className="max-h-9 max-w-9 object-contain"
                  />
                </div>
                <div className="min-w-0">
                  {editingId === item.id ? (
                    <div className="flex items-center gap-1">
                      <input
                        value={editName}
                        onChange={(e) => setEditName(e.target.value)}
                        className="w-28 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                      />
                      <button
                        type="button"
                        onClick={() => void handleSaveInlineEdit(item)}
                        className="rounded-lg bg-emerald-500/20 p-1 text-emerald-300"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg bg-slate-800 p-1 text-slate-400"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  ) : (
                    <>
                      <div className="truncate text-sm font-bold text-white">{item.name}</div>
                      <button
                        type="button"
                        onClick={() => void handleToggle(item)}
                        className={`mt-1 inline-flex rounded-md px-2 py-0.5 text-[10px] font-bold ${
                          item.isActive
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : 'bg-slate-800 text-slate-400'
                        }`}
                      >
                        {item.isActive ? 'مفعّلة' : 'مخفية'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  title="تعديل الاسم"
                  onClick={() => {
                    setEditingId(item.id);
                    setEditName(item.name);
                  }}
                  className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-300 hover:text-white"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  title="حذف"
                  onClick={() => void handleDelete(item)}
                  className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

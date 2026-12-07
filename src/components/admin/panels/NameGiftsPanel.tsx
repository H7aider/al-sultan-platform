'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Gift,
  ImagePlus,
  Link2,
  Pencil,
  Plus,
  RefreshCw,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { NameGiftDTO } from '@/components/chat/types';
import { NAME_GIFT_CATEGORY_LABELS, type NameGiftCategory } from '@/lib/default-name-gifts';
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
  const [categoryFilter, setCategoryFilter] = useState<'all' | NameGiftCategory>('all');

  const [sourceMode, setSourceMode] = useState<'upload' | 'url'>('upload');
  const [name, setName] = useState('');
  const [category, setCategory] = useState<NameGiftCategory>('vip');
  const [pricePoints, setPricePoints] = useState<number>(80);
  const [imageUrl, setImageUrl] = useState('');
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [bulkUploading, setBulkUploading] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [saving, setSaving] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editName, setEditName] = useState('');
  const [editCategory, setEditCategory] = useState<NameGiftCategory>('classic');
  const [editPrice, setEditPrice] = useState<number>(0);

  const fileRef = useRef<HTMLInputElement | null>(null);
  const bulkFileRef = useRef<HTMLInputElement | null>(null);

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
    (async () => {
      try {
        const res = await fetchGifts();
        if (!active) return;
        setGifts(res.nameGifts ?? []);
      } catch (err) {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل هدايا الأسماء', 'error');
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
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

  async function handleBulkUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files ?? []).slice(0, 15);
    e.target.value = '';
    if (files.length === 0) return;
    setBulkUploading(true);
    try {
      const uploadedItems: Array<{ name: string; mediaId: string; category: NameGiftCategory; pricePoints: number }> = [];
      for (const f of files) {
        const up = await adminUploadMedia(slug, f, 'gift');
        const cleanBase = f.name.replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').trim().slice(0, 60) || 'هدية مميزة';
        uploadedItems.push({
          name: cleanBase,
          mediaId: up.id,
          category,
          pricePoints,
        });
      }
      const res = await adminFetch<{ createdCount: number }>(`/api/t/${slug}/admin/name-gifts`, {
        method: 'POST',
        body: JSON.stringify({ bulkItems: uploadedItems }),
      });
      onNotify(`تم رفع وإضافة ${res.createdCount} هدية اسم بنجاح ✨`, 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر الرفع المتعدد', 'error');
    } finally {
      setBulkUploading(false);
    }
  }

  async function handleRestoreDefaults() {
    setRestoring(true);
    try {
      const res = await adminFetch<{ restoredCount: number; nameGifts: NameGiftDTO[] }>(
        `/api/t/${slug}/admin/name-gifts`,
        {
          method: 'POST',
          body: JSON.stringify({ action: 'restore_defaults' }),
        }
      );
      setGifts(res.nameGifts ?? []);
      onNotify(
        res.restoredCount > 0
          ? `تمت استعادة ${res.restoredCount} هدية راقية متحركة إلى الحزمة الافتراضية ✨`
          : 'جميع الـ 20 هدية الراقية المتحركة متوفرة ومفعّلة بالفعل ✨',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر استعادة الحزمة', 'error');
    } finally {
      setRestoring(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const cleanedName = name.trim();
    if (!cleanedName) {
      onNotify('يرجى إدخال اسم لهدية الاسم', 'error');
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
          category,
          pricePoints,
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
        body: JSON.stringify({
          name: trimmed,
          category: editCategory,
          pricePoints: editPrice,
        }),
      });
      onNotify('تم تحديث بيانات الهدية بنجاح', 'success');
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

  const filteredGifts =
    categoryFilter === 'all'
      ? gifts
      : gifts.filter((g) => (g.category ?? 'classic') === categoryFilter);

  const previewSrc =
    sourceMode === 'upload' && mediaId
      ? `/api/t/${slug}/media/${mediaId}`
      : sourceMode === 'url' && imageUrl.trim()
        ? imageUrl.trim()
        : null;

  return (
    <div className="space-y-6" data-testid="admin-name-gifts-panel">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-xl font-bold text-white">
            <Sparkles className="h-5 w-5 text-amber-400" />
            هدايا الأسماء الراقية المتحركة ({gifts.length})
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            حزمة افتراضية مدمجة من 20 هدية متحركة راقية (60fps بدون استهلاك للتخزين) + رفع صور/GIF فردي أو جماعي + ربط بسعر نقاط المتجر.
          </p>
        </div>

        <button
          type="button"
          disabled={restoring}
          data-testid="restore-default-name-gifts-btn"
          onClick={() => void handleRestoreDefaults()}
          className="inline-flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 px-3.5 py-2 text-xs font-extrabold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${restoring ? 'animate-spin' : ''}`} />
          <span>{restoring ? 'جاري الاستعادة...' : 'استعادة الحزمة الافتراضية (20 هدية)'}</span>
        </button>
      </div>

      {/* Add Name Gift Form + Bulk Upload */}
      <form
        onSubmit={handleCreate}
        className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-bold text-white">
            <Plus className="h-4 w-4 text-amber-400" />
            إضافة هدية اسم جديدة (أو رفع حزمة متعددة)
          </h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={bulkUploading}
              onClick={() => bulkFileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-500/40 bg-emerald-500/15 px-3 py-1.5 text-xs font-bold text-emerald-200 hover:bg-emerald-500/25"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>{bulkUploading ? 'جاري الرفع المتعدد...' : 'رفع عدة هدايا دفعة واحدة'}</span>
            </button>
            <input
              ref={bulkFileRef}
              type="file"
              multiple
              accept="image/gif,image/png,image/webp,image/jpeg,image/svg+xml"
              onChange={(e) => void handleBulkUpload(e)}
              className="hidden"
            />
            <div className="inline-flex rounded-xl border border-slate-700 bg-slate-950 p-1 text-xs">
              <button
                type="button"
                onClick={() => setSourceMode('upload')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-bold transition ${
                  sourceMode === 'upload'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <ImagePlus className="h-3.5 w-3.5" />
                رفع ملف
              </button>
              <button
                type="button"
                onClick={() => setSourceMode('url')}
                className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 font-bold transition ${
                  sourceMode === 'url'
                    ? 'bg-amber-500 text-slate-950'
                    : 'text-slate-300 hover:text-white'
                }`}
              >
                <Link2 className="h-3.5 w-3.5" />
                رابط URL
              </button>
            </div>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          <div className="md:col-span-2">
            <label className="mb-1 block text-xs font-semibold text-slate-300">اسم الهدية</label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="مثال: تاج ملكي متحرك، وردة VIP..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-300">التصنيف</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as NameGiftCategory)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="classic">كلاسيك ✨</option>
              <option value="vip">VIP 💎</option>
              <option value="royal">ملكي 👑</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-semibold text-slate-300">
              سعر المتجر (0 = منح إداري فقط)
            </label>
            <input
              type="number"
              min={0}
              max={100000}
              value={pricePoints}
              onChange={(e) => setPricePoints(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-3">
          {sourceMode === 'upload' ? (
            <>
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/15 px-4 py-2 text-xs font-bold text-amber-200 hover:bg-amber-500/25"
              >
                <ImagePlus className="h-4 w-4" />
                <span>{uploading ? 'جاري الرفع...' : 'اختيار صورة / GIF / WebP'}</span>
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="image/gif,image/png,image/webp,image/jpeg"
                onChange={(e) => void handleFileUpload(e)}
                className="hidden"
              />
            </>
          ) : (
            <input
              type="url"
              dir="ltr"
              value={imageUrl}
              onChange={(e) => setImageUrl(e.target.value)}
              placeholder="https://example.com/crown.gif"
              className="flex-1 min-w-[220px] rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white text-left"
            />
          )}

          {previewSrc && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={previewSrc} alt="معاينة" className="h-8 w-8 object-contain" />
              <span className="text-xs font-bold text-emerald-300">جاهزة</span>
            </div>
          )}

          <button
            type="submit"
            disabled={saving || uploading}
            className="ms-auto inline-flex items-center gap-2 rounded-xl bg-amber-500 px-5 py-2 text-sm font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            <Gift className="h-4 w-4" />
            <span>{saving ? 'جاري الإضافة...' : 'إضافة هدية الاسم'}</span>
          </button>
        </div>
      </form>

      {/* Category Filter Tabs */}
      <div className="flex flex-wrap items-center gap-2">
        {(
          [
            { key: 'all', label: `الكل (${gifts.length})` },
            { key: 'royal', label: `ملكي 👑 (${gifts.filter((g) => g.category === 'royal').length})` },
            { key: 'vip', label: `VIP 💎 (${gifts.filter((g) => g.category === 'vip').length})` },
            { key: 'classic', label: `كلاسيك ✨ (${gifts.filter((g) => (g.category ?? 'classic') === 'classic').length})` },
          ] as const
        ).map((tab) => (
          <button
            key={tab.key}
            type="button"
            onClick={() => setCategoryFilter(tab.key)}
            className={`rounded-xl border px-3 py-1.5 text-xs font-bold transition ${
              categoryFilter === tab.key
                ? 'border-amber-400 bg-amber-500 text-slate-950'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {tab.label}
          </button>
        ))}
      </div>

      {/* Name Gifts Grid */}
      {loading ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-400">
          جاري تحميل حزمة هدايا الأسماء...
        </div>
      ) : filteredGifts.length === 0 ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-400">
          لا توجد هدايا في هذا القسم — اضغط «استعادة الحزمة الافتراضية» لإضافة 20 هدية متحركة راقية فوراً!
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredGifts.map((item) => {
            const isEditing = editingId === item.id;
            const cat = (item.category ?? 'classic') as NameGiftCategory;
            return (
              <div
                key={item.id}
                data-testid={`admin-name-gift-card-${item.id}`}
                className={`rounded-2xl border p-3.5 transition ${
                  item.isActive
                    ? 'border-slate-800 bg-slate-900/75'
                    : 'border-slate-800/50 bg-slate-950/50 opacity-60'
                }`}
              >
                <div className="flex items-center gap-3">
                  <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl border border-amber-400/25 bg-slate-950 p-1.5">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.src} alt={item.name} className="h-9 w-9 object-contain" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-xs font-extrabold text-white">{item.name}</p>
                    <div className="mt-1 flex flex-wrap items-center gap-1 text-[10px]">
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-bold text-amber-300">
                        {NAME_GIFT_CATEGORY_LABELS[cat]}
                      </span>
                      {(item.pricePoints ?? 0) > 0 ? (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 font-bold text-emerald-300">
                          ⭐ {item.pricePoints} نقطة
                        </span>
                      ) : (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-slate-400">
                          منح إداري
                        </span>
                      )}
                    </div>
                  </div>
                </div>

                {isEditing ? (
                  <div className="mt-3 space-y-2 border-t border-slate-800 pt-2.5">
                    <input
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
                    />
                    <div className="grid grid-cols-2 gap-1.5">
                      <select
                        value={editCategory}
                        onChange={(e) => setEditCategory(e.target.value as NameGiftCategory)}
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                      >
                        <option value="classic">كلاسيك</option>
                        <option value="vip">VIP</option>
                        <option value="royal">ملكي</option>
                      </select>
                      <input
                        type="number"
                        min={0}
                        value={editPrice}
                        onChange={(e) => setEditPrice(Number(e.target.value))}
                        placeholder="السعر بالنقاط"
                        className="rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-xs text-white"
                      />
                    </div>
                    <div className="flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => void handleSaveInlineEdit(item)}
                        className="flex-1 inline-flex items-center justify-center gap-1 rounded-lg bg-emerald-600 py-1 text-[11px] font-bold text-white"
                      >
                        <Check className="h-3 w-3" /> حفظ
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg bg-slate-800 px-2.5 py-1 text-[11px] text-slate-300"
                      >
                        <X className="h-3 w-3" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <div className="mt-3 flex items-center justify-between gap-1.5 border-t border-slate-800 pt-2.5 text-[11px]">
                    <button
                      type="button"
                      onClick={() => void handleToggle(item)}
                      className={`rounded-lg px-2 py-1 font-bold ${
                        item.isActive
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {item.isActive ? 'مفعّلة' : 'موقفة'}
                    </button>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(item.id);
                          setEditName(item.name);
                          setEditCategory(cat);
                          setEditPrice(item.pricePoints ?? 0);
                        }}
                        className="rounded-lg border border-slate-700 bg-slate-800 p-1.5 text-slate-200 hover:bg-slate-700"
                        title="تعديل"
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(item)}
                        className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                        title="حذف"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

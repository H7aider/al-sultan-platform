'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  ImagePlus,
  Link2,
  Pencil,
  Plus,
  RotateCcw,
  Smile,
  Trash2,
  X,
} from 'lucide-react';
import type { SmileyDTO } from '@/lib/default-smileys';
import { adminFetch, adminUploadMedia } from '../api-client';

export function SmileysPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [smileys, setSmileys] = useState<SmileyDTO[]>([]);
  const [loading, setLoading] = useState(true);

  const [sourceMode, setSourceMode] = useState<'upload' | 'url'>('upload');
  const [code, setCode] = useState('');
  const [label, setLabel] = useState('');
  const [category, setCategory] = useState('custom');
  const [imageUrl, setImageUrl] = useState('');
  const [mediaId, setMediaId] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [restoring, setRestoring] = useState(false);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [editCode, setEditCode] = useState('');
  const [editLabel, setEditLabel] = useState('');

  const fileRef = useRef<HTMLInputElement | null>(null);

  const fetchSmileys = useCallback(async () => {
    return adminFetch<{ smileys: SmileyDTO[] }>(`/api/t/${slug}/admin/smileys`);
  }, [slug]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchSmileys();
      setSmileys(res.smileys);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل السمايلات', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchSmileys, onNotify]);

  useEffect(() => {
    let active = true;
    fetchSmileys()
      .then((res) => {
        if (active) setSmileys(res.smileys);
      })
      .catch((err) => {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل السمايلات', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchSmileys, onNotify]);

  async function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const uploaded = await adminUploadMedia(slug, file, 'smiley');
      setMediaId(uploaded.id);
      setImageUrl('');
      onNotify('تم رفع ملف السمايل بنجاح — أدخل الاختصار واضغط إضافة', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل رفع السمايل', 'error');
    } finally {
      setUploading(false);
    }
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    const cleanedCode = code.replace(/\s+/g, '').trim();
    if (!cleanedCode) {
      onNotify('يرجى إدخال اختصار للسمايل مثل ف25', 'error');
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
      await adminFetch(`/api/t/${slug}/admin/smileys`, {
        method: 'POST',
        body: JSON.stringify({
          code: cleanedCode,
          label: label.trim() || cleanedCode,
          category,
          mediaId: sourceMode === 'upload' ? mediaId : null,
          imageUrl: sourceMode === 'url' ? imageUrl.trim() : null,
        }),
      });
      onNotify(`تمت إضافة السمايل بالاختصار "${cleanedCode}" بنجاح`, 'success');
      setCode('');
      setLabel('');
      setMediaId(null);
      setImageUrl('');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إضافة السمايل', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleSaveInlineEdit(item: SmileyDTO) {
    try {
      await adminFetch(`/api/t/${slug}/admin/smileys/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({
          code: editCode.replace(/\s+/g, '').trim(),
          label: editLabel.trim(),
        }),
      });
      onNotify('تم تحديث اختصار السمايل بنجاح', 'success');
      setEditingId(null);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تعديل السمايل', 'error');
    }
  }

  async function handleToggle(item: SmileyDTO) {
    try {
      await adminFetch(`/api/t/${slug}/admin/smileys/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !item.isActive }),
      });
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث الحالة', 'error');
    }
  }

  async function handleDelete(item: SmileyDTO) {
    if (!window.confirm(`حذف السمايل "${item.label}" (${item.code})؟`)) return;
    try {
      await adminFetch(`/api/t/${slug}/admin/smileys/${item.id}`, { method: 'DELETE' });
      onNotify('تم حذف السمايل', 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حذف السمايل', 'error');
    }
  }

  async function handleRestoreDefaults() {
    setRestoring(true);
    try {
      const res = await adminFetch<{ restored: number; smileys: SmileyDTO[] }>(
        `/api/t/${slug}/admin/smileys`,
        {
          method: 'POST',
          body: JSON.stringify({ action: 'restore_defaults' }),
        }
      );
      setSmileys(res.smileys);
      onNotify(
        res.restored > 0
          ? `تمت استعادة ${res.restored} سمايل متحرك من الحزمة الأساسية`
          : 'جميع سمايلات الحزمة الأساسية موجودة بالفعل',
        'success'
      );
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر الاستعادة', 'error');
    } finally {
      setRestoring(false);
    }
  }

  const previewSrc =
    sourceMode === 'upload' && mediaId
      ? `/api/t/${slug}/media/${mediaId}`
      : sourceMode === 'url' && imageUrl.trim()
        ? imageUrl.trim()
        : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <Smile className="h-5 w-5 text-amber-400" />
            إدارة السمايلات التفاعلية والمتحركة ({smileys.length})
          </h2>
          <p className="mt-1 text-sm text-slate-400">
            ارفع سمايلات متحركة (GIF / WebP / PNG) أو أضف روابط مباشرة وحدّد اختصاراً لكل سمايل (مثل: ف1، ف2) ليظهر فوراً في الدردشة والخاص والحائط
          </p>
        </div>
        <button
          type="button"
          disabled={restoring}
          onClick={() => void handleRestoreDefaults()}
          className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700 disabled:opacity-50"
        >
          <RotateCcw className="h-3.5 w-3.5 text-amber-400" />
          <span>{restoring ? 'جاري الاستعادة...' : 'استعادة حزمة iOS/Telegram الأساسية'}</span>
        </button>
      </div>

      {/* Add Smiley Form */}
      <form
        onSubmit={handleCreate}
        className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="flex items-center gap-2 font-bold text-white">
            <Plus className="h-4 w-4 text-amber-400" />
            إضافة سمايل جديد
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

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              الاختصار (يكتبه العضو ليظهر السمايل)
            </label>
            <input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              required
              maxLength={32}
              placeholder="مثال: ف25 أو ق1 أو :وردة:"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              اسم السمايل (وصف قصير)
            </label>
            <input
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              maxLength={80}
              placeholder="مثال: وردة حمراء متحركة"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">التصنيف</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="custom">مخصص للإدارة</option>
              <option value="ios">تليجرام / iOS متحرك</option>
              <option value="love">حب وورود</option>
              <option value="funny">ضحك وتفاعل</option>
            </select>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          {sourceMode === 'upload' ? (
            <div className="flex items-center gap-3">
              <input
                ref={fileRef}
                type="file"
                accept="image/gif,image/webp,image/png,image/jpeg"
                onChange={handleFileUpload}
                className="hidden"
              />
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-4 py-2 text-xs font-bold text-amber-200 hover:bg-amber-500/25 disabled:opacity-50"
              >
                <ImagePlus className="h-4 w-4" />
                <span>{uploading ? 'جاري الرفع...' : mediaId ? 'تغيير الملف المرفوع' : 'اختر صورة أو GIF متحرك'}</span>
              </button>
            </div>
          ) : (
            <div className="flex-1 min-w-[240px]">
              <input
                type="url"
                value={imageUrl}
                onChange={(e) => setImageUrl(e.target.value)}
                placeholder="https://example.com/animated-smiley.webp"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
            </div>
          )}

          {previewSrc && (
            <div className="flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={previewSrc} alt="معاينة" className="h-9 w-9 object-contain" />
              <span className="text-xs font-bold text-amber-300">{code || 'معاينة'}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={saving || uploading}
            className="mr-auto rounded-xl bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            {saving ? 'جاري الإضافة...' : 'حفظ السمايل'}
          </button>
        </div>
      </form>

      {/* Smileys Grid */}
      {loading ? (
        <div className="rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-400">
          جاري تحميل مكتبة السمايلات...
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
          {smileys.map((item) => {
            const isEditing = editingId === item.id;
            return (
              <div
                key={item.id}
                className={`flex flex-col items-center justify-between gap-2 rounded-2xl border p-3 transition ${
                  item.isActive
                    ? 'border-slate-800 bg-slate-900/80'
                    : 'border-slate-800/50 bg-slate-950/60 opacity-55'
                }`}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={item.src}
                  alt={item.label}
                  loading="lazy"
                  className="h-12 w-12 object-contain"
                />

                {isEditing ? (
                  <div className="w-full space-y-1.5">
                    <input
                      value={editCode}
                      onChange={(e) => setEditCode(e.target.value)}
                      placeholder="الاختصار"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-center text-xs font-bold text-amber-300"
                    />
                    <input
                      value={editLabel}
                      onChange={(e) => setEditLabel(e.target.value)}
                      placeholder="الاسم"
                      className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1 text-center text-[11px] text-white"
                    />
                    <div className="flex items-center justify-center gap-1">
                      <button
                        type="button"
                        onClick={() => void handleSaveInlineEdit(item)}
                        className="rounded-lg bg-emerald-600 p-1 text-white hover:bg-emerald-500"
                      >
                        <Check className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => setEditingId(null)}
                        className="rounded-lg bg-slate-700 p-1 text-white hover:bg-slate-600"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <>
                    <div className="text-center">
                      <span className="inline-block rounded-md bg-amber-500/20 px-2 py-0.5 text-xs font-extrabold text-amber-300">
                        {item.code}
                      </span>
                      <p className="mt-1 truncate max-w-[120px] text-[11px] text-slate-300">
                        {item.label}
                      </p>
                    </div>

                    <div className="flex items-center gap-1 border-t border-slate-800 pt-2 w-full justify-center">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingId(item.id);
                          setEditCode(item.code);
                          setEditLabel(item.label);
                        }}
                        title="تعديل الاختصار"
                        className="rounded-lg border border-slate-700 bg-slate-800 p-1 text-amber-300 hover:bg-slate-700"
                      >
                        <Pencil className="h-3 w-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleToggle(item)}
                        className="rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[10px] font-bold text-slate-200 hover:bg-slate-700"
                      >
                        {item.isActive ? 'إخفاء' : 'تفعيل'}
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDelete(item)}
                        title="حذف السمايل"
                        className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1 text-rose-300 hover:bg-rose-500/20"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </div>
                  </>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

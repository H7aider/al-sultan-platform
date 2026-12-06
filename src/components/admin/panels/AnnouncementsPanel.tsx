'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Clock,
  ImagePlus,
  Megaphone,
  Pause,
  Pencil,
  Play,
  Plus,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import { adminFetch, adminUploadMedia } from '../api-client';

interface ScheduledAnnouncementItem {
  id: number;
  title: string;
  content: string;
  titleColor: string;
  textColor: string;
  bgColor: string;
  avatarMediaId: string | null;
  avatarPreviewUrl: string | null;
  roomId: number | null;
  intervalMinutes: number;
  isActive: boolean;
  lastSentAt: string | null;
  createdAt: string;
}

interface SimpleRoom {
  id: number;
  name: string;
}

const COLOR_PRESETS = [
  { label: 'تذكير دافئ', titleColor: '#dc2626', textColor: '#111827', bgColor: '#fffbeb' },
  { label: 'إعلان مهم', titleColor: '#b91c1c', textColor: '#1f2937', bgColor: '#fef2f2' },
  { label: 'رسالة ترحيب', titleColor: '#9f1239', textColor: '#1e1b4b', bgColor: '#fdf2f8' },
  { label: 'تنبيه سماوي', titleColor: '#0369a1', textColor: '#0f172a', bgColor: '#eff6ff' },
  { label: 'أخضر هادئ', titleColor: '#047857', textColor: '#064e3b', bgColor: '#ecfdf5' },
  { label: 'ملكي داكن', titleColor: '#fbbf24', textColor: '#f8fafc', bgColor: '#1e293b' },
];

export function AnnouncementsPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [items, setItems] = useState<ScheduledAnnouncementItem[]>([]);
  const [rooms, setRooms] = useState<SimpleRoom[]>([]);
  const [loading, setLoading] = useState(true);

  const [editingId, setEditingId] = useState<number | null>(null);
  const [title, setTitle] = useState('تذكير');
  const [content, setContent] = useState('');
  const [titleColor, setTitleColor] = useState('#dc2626');
  const [textColor, setTextColor] = useState('#111827');
  const [bgColor, setBgColor] = useState('#fffbeb');
  const [intervalMinutes, setIntervalMinutes] = useState(10);
  const [roomId, setRoomId] = useState<string>('');
  const [avatarMediaId, setAvatarMediaId] = useState<string | null>(null);
  const [isActive, setIsActive] = useState(true);
  const [saving, setSaving] = useState(false);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const fetchAnnouncements = useCallback(async () => {
    return adminFetch<{
      announcements: ScheduledAnnouncementItem[];
      rooms: SimpleRoom[];
    }>(`/api/t/${slug}/admin/announcements`);
  }, [slug]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchAnnouncements();
      setItems(res.announcements);
      setRooms(res.rooms);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل الإعلانات', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchAnnouncements, onNotify]);

  useEffect(() => {
    let active = true;
    fetchAnnouncements()
      .then((res) => {
        if (active) {
          setItems(res.announcements);
          setRooms(res.rooms);
        }
      })
      .catch((err) => {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل الإعلانات', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchAnnouncements, onNotify]);

  function resetForm() {
    setEditingId(null);
    setTitle('تذكير');
    setContent('');
    setTitleColor('#dc2626');
    setTextColor('#111827');
    setBgColor('#fffbeb');
    setIntervalMinutes(10);
    setRoomId('');
    setAvatarMediaId(null);
    setIsActive(true);
  }

  function startEdit(item: ScheduledAnnouncementItem) {
    setEditingId(item.id);
    setTitle(item.title);
    setContent(item.content);
    setTitleColor(item.titleColor);
    setTextColor(item.textColor);
    setBgColor(item.bgColor);
    setIntervalMinutes(item.intervalMinutes);
    setRoomId(item.roomId ? String(item.roomId) : '');
    setAvatarMediaId(item.avatarMediaId);
    setIsActive(item.isActive);
  }

  async function handleUploadAvatar(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setUploading(true);
    try {
      const uploaded = await adminUploadMedia(slug, file, 'announcement');
      setAvatarMediaId(uploaded.id);
      onNotify('تم رفع أيقونة الإعلان بنجاح', 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشل رفع الصورة', 'error');
    } finally {
      setUploading(false);
    }
  }

  async function handleSubmit(e: React.FormEvent, instantOnly = false) {
    e.preventDefault();
    if (!title.trim() || !content.trim()) return;
    setSaving(true);
    try {
      const payload = {
        title: title.trim(),
        content: content.trim(),
        titleColor,
        textColor,
        bgColor,
        avatarMediaId,
        roomId: roomId ? Number(roomId) : null,
        intervalMinutes: Number(intervalMinutes) || 10,
        isActive,
        mode: instantOnly ? 'instant' : 'scheduled',
      };

      if (instantOnly) {
        await adminFetch(`/api/t/${slug}/admin/announcements`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('تم إرسال الإعلان الفوري في ساحة الدردشة الآن', 'success');
        return;
      }

      if (editingId) {
        await adminFetch(`/api/t/${slug}/admin/announcements/${editingId}`, {
          method: 'PATCH',
          body: JSON.stringify(payload),
        });
        onNotify('تم تحديث الإعلان الدوري بنجاح', 'success');
      } else {
        await adminFetch(`/api/t/${slug}/admin/announcements`, {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('تمت إضافة الإعلان الدوري بنجاح', 'success');
      }
      resetForm();
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ الإعلان', 'error');
    } finally {
      setSaving(false);
    }
  }

  async function handleSendNow(item: ScheduledAnnouncementItem) {
    try {
      await adminFetch(`/api/t/${slug}/admin/announcements/${item.id}`, {
        method: 'POST',
      });
      onNotify(`تم إرسال "${item.title}" مباشرة في الدردشة`, 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر الإرسال الفوري', 'error');
    }
  }

  async function handleToggleActive(item: ScheduledAnnouncementItem) {
    try {
      await adminFetch(`/api/t/${slug}/admin/announcements/${item.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !item.isActive }),
      });
      onNotify(item.isActive ? 'تم إيقاف الإعلان الدوري مؤقتاً' : 'تم تفعيل الإعلان الدوري', 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث الحالة', 'error');
    }
  }

  async function handleDelete(item: ScheduledAnnouncementItem) {
    if (!window.confirm(`هل تريد حذف الإعلان "${item.title}"؟`)) return;
    try {
      await adminFetch(`/api/t/${slug}/admin/announcements/${item.id}`, {
        method: 'DELETE',
      });
      onNotify('تم حذف الإعلان الدوري', 'success');
      if (editingId === item.id) resetForm();
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حذف الإعلان', 'error');
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-xl font-bold text-white flex items-center gap-2">
          <Megaphone className="h-5 w-5 text-amber-400" />
          مدير التنبيهات والإعلانات الدورية
        </h2>
        <p className="mt-1 text-sm text-slate-400">
          إعداد إعلانات وتذكيرات دورية تُنشر تلقائياً داخل ساحة الدردشة كل 5 أو 10 دقائق أو أي مدة تختارها، مع عنوان ولون وخلفية مخصصة لكل إعلان
        </p>
      </div>

      {/* Create / Edit Form */}
      <form
        onSubmit={(e) => void handleSubmit(e, false)}
        className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
      >
        <div className="flex items-center justify-between">
          <h3 className="flex items-center gap-2 font-bold text-white">
            <Plus className="h-4 w-4 text-amber-400" />
            {editingId ? 'تعديل الإعلان الدوري' : 'إضافة إعلان أو تذكير دوري جديد'}
          </h3>
          {editingId && (
            <button
              type="button"
              onClick={resetForm}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-700 px-2.5 py-1 text-xs text-slate-300 hover:bg-slate-800"
            >
              <X className="h-3.5 w-3.5" />
              إلغاء التعديل
            </button>
          )}
        </div>

        {/* Color Presets */}
        <div className="flex flex-wrap gap-1.5">
          {COLOR_PRESETS.map((p) => (
            <button
              key={p.label}
              type="button"
              onClick={() => {
                setTitleColor(p.titleColor);
                setTextColor(p.textColor);
                setBgColor(p.bgColor);
              }}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-700 px-2.5 py-1 text-[11px] font-bold transition hover:scale-[1.02]"
              style={{ backgroundColor: p.bgColor, color: p.titleColor }}
            >
              <span>{p.label}</span>
            </button>
          ))}
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              عنوان الإعلان (مثل: تذكير / إعلان مهم / رسالة ترحيب)
            </label>
            <input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              required
              maxLength={100}
              placeholder="مثال: تذكير"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              التكرار كل (بالدقائق)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="number"
                min={1}
                max={1440}
                value={intervalMinutes}
                onChange={(e) => setIntervalMinutes(Number(e.target.value))}
                className="w-24 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
              />
              {[5, 10, 15, 30].map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => setIntervalMinutes(m)}
                  className={`rounded-lg border px-2 py-1.5 text-xs font-bold ${
                    intervalMinutes === m
                      ? 'border-amber-400 bg-amber-500/20 text-amber-300'
                      : 'border-slate-700 bg-slate-950 text-slate-300'
                  }`}
                >
                  {m}د
                </button>
              ))}
            </div>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              الغرفة المستهدفة
            </label>
            <select
              value={roomId}
              onChange={(e) => setRoomId(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="">جميع الغرف النشطة</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  #{r.name}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-300">
            نص الإعلان أو التذكير
          </label>
          <textarea
            rows={3}
            required
            maxLength={1200}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="مثال: 🌹 عطروا أفواهكم بالصلاة على النبي 🌹 أو تنبيه إداري للزوار..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
          />
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <span>لون العنوان</span>
            <input
              type="color"
              value={titleColor}
              onChange={(e) => setTitleColor(e.target.value)}
              className="h-8 w-12 cursor-pointer rounded-lg border border-slate-700 bg-slate-950"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <span>لون النص</span>
            <input
              type="color"
              value={textColor}
              onChange={(e) => setTextColor(e.target.value)}
              className="h-8 w-12 cursor-pointer rounded-lg border border-slate-700 bg-slate-950"
            />
          </label>
          <label className="flex items-center gap-2 text-xs text-slate-300">
            <span>لون الخلفية</span>
            <input
              type="color"
              value={bgColor}
              onChange={(e) => setBgColor(e.target.value)}
              className="h-8 w-12 cursor-pointer rounded-lg border border-slate-700 bg-slate-950"
            />
          </label>
          <div>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              onChange={handleUploadAvatar}
              className="hidden"
            />
            <button
              type="button"
              disabled={uploading}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-slate-800"
            >
              <ImagePlus className="h-3.5 w-3.5 text-amber-400" />
              <span>{uploading ? 'جاري الرفع...' : avatarMediaId ? 'تغيير الأيقونة' : 'أيقونة مخصصة (اختياري)'}</span>
            </button>
            {avatarMediaId && (
              <button
                type="button"
                onClick={() => setAvatarMediaId(null)}
                className="mr-1.5 text-[11px] text-rose-400 hover:underline"
              >
                حذف
              </button>
            )}
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-200">
            <input
              type="checkbox"
              checked={isActive}
              onChange={(e) => setIsActive(e.target.checked)}
              className="h-4 w-4 accent-emerald-500"
            />
            <span>مفعّل تلقائياً</span>
          </label>
        </div>

        {/* Live Preview */}
        <div
          className="rounded-xl border border-white/15 p-3 shadow-sm"
          style={{ backgroundColor: bgColor }}
        >
          <div className="flex items-start gap-2.5">
            {avatarMediaId ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={`/api/t/${slug}/media/${avatarMediaId}`}
                alt={title}
                className="h-10 w-10 rounded-lg object-cover border border-black/15 shrink-0"
              />
            ) : (
              <div
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-white font-extrabold"
                style={{ backgroundColor: titleColor }}
              >
                <Megaphone className="h-5 w-5" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2">
                <span className="text-xs font-extrabold" style={{ color: titleColor }}>
                  {title || 'عنوان الإعلان'}
                </span>
                <span className="rounded bg-blue-600 px-1.5 py-0.5 text-[9px] font-bold text-white">
                  إعلان
                </span>
              </div>
              <p
                className="mt-1 whitespace-pre-wrap text-sm font-semibold leading-relaxed"
                style={{ color: textColor }}
              >
                {content || 'معاينة شكل الإعلان كما سيظهر تماماً داخل ساحة الدردشة...'}
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-end gap-2">
          <button
            type="button"
            disabled={saving || !content.trim()}
            onClick={(e) => void handleSubmit(e, true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-sky-500/40 bg-sky-500/15 px-4 py-2 text-xs font-bold text-sky-200 hover:bg-sky-500/25 disabled:opacity-50"
          >
            <Send className="h-3.5 w-3.5" />
            <span>إرسال فوري مرة واحدة الآن</span>
          </button>
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            {saving ? 'جاري الحفظ...' : editingId ? 'حفظ تعديلات الإعلان' : 'حفظ كإعلان دوري'}
          </button>
        </div>
      </form>

      {/* Scheduled Announcements List */}
      <div className="space-y-3">
        <h3 className="text-sm font-bold text-slate-200">
          الإعلانات الدورية المسجّلة ({items.length})
        </h3>
        {loading ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-slate-400">
            جاري تحميل الإعلانات...
          </div>
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-8 text-center text-sm text-slate-400">
            لا توجد إعلانات دورية بعد — أضف أول إعلان أو تذكير دوري من النموذج أعلاه ليبدأ بالظهور تلقائياً في الدردشة.
          </div>
        ) : (
          items.map((item) => {
            const targetRoom = item.roomId
              ? rooms.find((r) => r.id === item.roomId)?.name || `غرفة #${item.roomId}`
              : 'جميع الغرف النشطة';
            return (
              <div
                key={item.id}
                className="rounded-2xl border border-slate-800 bg-slate-900/70 p-4 space-y-3"
              >
                <div
                  className="rounded-xl p-3 border border-white/10"
                  style={{ backgroundColor: item.bgColor }}
                >
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-extrabold" style={{ color: item.titleColor }}>
                      {item.title}
                    </span>
                    <span className="rounded bg-blue-600 px-1.5 py-0.5 text-[9px] font-bold text-white">
                      إعلان دوري
                    </span>
                  </div>
                  <p
                    className="mt-1 whitespace-pre-wrap text-sm font-semibold"
                    style={{ color: item.textColor }}
                  >
                    {item.content}
                  </p>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <div className="flex flex-wrap items-center gap-2 text-slate-300">
                    <span className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-2.5 py-1">
                      <Clock className="h-3.5 w-3.5 text-amber-400" />
                      كل {item.intervalMinutes} دقيقة
                    </span>
                    <span className="rounded-lg bg-slate-800 px-2.5 py-1">
                      النطاق: {targetRoom}
                    </span>
                    <span
                      className={`rounded-lg px-2.5 py-1 font-bold ${
                        item.isActive
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {item.isActive ? 'نشط' : 'متوقف مؤقتاً'}
                    </span>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleSendNow(item)}
                      className="inline-flex items-center gap-1 rounded-lg border border-sky-500/40 bg-sky-500/15 px-2.5 py-1 text-xs font-bold text-sky-300 hover:bg-sky-500/25"
                    >
                      <Send className="h-3.5 w-3.5" />
                      إرسال الآن
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleToggleActive(item)}
                      className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                    >
                      {item.isActive ? (
                        <>
                          <Pause className="h-3.5 w-3.5 text-amber-400" />
                          إيقاف
                        </>
                      ) : (
                        <>
                          <Play className="h-3.5 w-3.5 text-emerald-400" />
                          تفعيل
                        </>
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => startEdit(item)}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-300 hover:bg-amber-500/25"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                      تعديل
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(item)}
                      className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
    </div>
  );
}

'use client';

import { useCallback, useEffect, useState } from 'react';
import { Gift, Plus, Sparkles, StopCircle, Trash2, Trophy } from 'lucide-react';
import { adminFetch, formatDateAr } from '../api-client';
import type { AdminEventItem, AdminGiftItem, AdminRoomItem } from '../types';

const EVENT_KIND_LABELS: Record<AdminEventItem['kind'], string> = {
  quiz: 'مسابقة سؤال وجواب',
  poll: 'تصويت مباشر',
  wheel: 'عجلة الحظ',
  kick_rival: 'تحدي طرد الخصم',
};

export function GiftsEventsPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [gifts, setGifts] = useState<AdminGiftItem[]>([]);
  const [events, setEvents] = useState<AdminEventItem[]>([]);
  const [rooms, setRooms] = useState<AdminRoomItem[]>([]);
  const [loading, setLoading] = useState(true);

  const [giftName, setGiftName] = useState('');
  const [giftEmoji, setGiftEmoji] = useState('🎁');
  const [giftPoints, setGiftPoints] = useState(50);
  const [giftAnim, setGiftAnim] = useState('sparkle');

  const [eventTitle, setEventTitle] = useState('');
  const [eventKind, setEventKind] = useState<AdminEventItem['kind']>('quiz');
  const [eventRoomId, setEventRoomId] = useState('');
  const [eventQuestion, setEventQuestion] = useState('');
  const [eventDurationMins, setEventDurationMins] = useState(15);

  const fetchGiftsEvents = useCallback(async () => {
    const [gRes, eRes, rRes] = await Promise.all([
      adminFetch<{ gifts: AdminGiftItem[] }>(`/api/t/${slug}/admin/gifts`),
      adminFetch<{ events: AdminEventItem[] }>(`/api/t/${slug}/admin/events`),
      adminFetch<{ rooms: AdminRoomItem[] }>(`/api/t/${slug}/admin/rooms`),
    ]);
    return { gifts: gRes.gifts, events: eRes.events, rooms: rRes.rooms };
  }, [slug]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchGiftsEvents();
      setGifts(res.gifts);
      setEvents(res.events);
      setRooms(res.rooms);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل الهدايا والفعاليات', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchGiftsEvents, onNotify]);

  useEffect(() => {
    let active = true;
    fetchGiftsEvents()
      .then((res) => {
        if (active) {
          setGifts(res.gifts);
          setEvents(res.events);
          setRooms(res.rooms);
        }
      })
      .catch((err) => {
        if (active) {
          onNotify(err instanceof Error ? err.message : 'تعذر تحميل الهدايا والفعاليات', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchGiftsEvents, onNotify]);

  const handleCreateGift = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await adminFetch(`/api/t/${slug}/admin/gifts`, {
        method: 'POST',
        body: JSON.stringify({
          name: giftName,
          iconEmoji: giftEmoji,
          pointsValue: Number(giftPoints),
          animationStyle: giftAnim,
          isActive: true,
        }),
      });
      onNotify('تمت إضافة الهدية بنجاح', 'success');
      setGiftName('');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إضافة الهدية', 'error');
    }
  };

  const handleToggleGift = async (g: AdminGiftItem) => {
    try {
      await adminFetch(`/api/t/${slug}/admin/gifts/${g.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ isActive: !g.isActive }),
      });
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث الهدية', 'error');
    }
  };

  const handleDeleteGift = async (g: AdminGiftItem) => {
    if (!window.confirm(`حذف الهدية "${g.name}"؟`)) return;
    try {
      await adminFetch(`/api/t/${slug}/admin/gifts/${g.id}`, { method: 'DELETE' });
      onNotify('تم حذف الهدية', 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حذف الهدية', 'error');
    }
  };

  const handleCreateEvent = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await adminFetch(`/api/t/${slug}/admin/events`, {
        method: 'POST',
        body: JSON.stringify({
          title: eventTitle,
          kind: eventKind,
          roomId: eventRoomId ? Number(eventRoomId) : null,
          durationMinutes: Number(eventDurationMins),
          payloadJson: {
            question: eventQuestion || eventTitle,
            rewardPoints: 50,
          },
        }),
      });
      onNotify('تم إطلاق الفعالية التفاعلية بنجاح', 'success');
      setEventTitle('');
      setEventQuestion('');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إنشاء الفعالية', 'error');
    }
  };

  const handleEndEvent = async (ev: AdminEventItem) => {
    try {
      await adminFetch(`/api/t/${slug}/admin/events/${ev.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ status: 'ended' }),
      });
      onNotify('تم إنهاء الفعالية', 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إنهاء الفعالية', 'error');
    }
  };

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-xl font-bold text-white">مدير الهدايا والفعاليات التفاعلية</h2>
        <p className="text-sm text-slate-400">
          تخصيص متجر هدايا الشات وإطلاق مسابقات الأسئلة، التصويت، عجلة الحظ، وتحدي الخصم
        </p>
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Gifts section */}
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h3 className="flex items-center gap-2 font-bold text-white">
            <Gift className="h-5 w-5 text-amber-400" />
            كتالوج الهدايا ({gifts.length})
          </h3>
          <form onSubmit={handleCreateGift} className="grid grid-cols-2 gap-2.5">
            <input
              value={giftName}
              onChange={(e) => setGiftName(e.target.value)}
              required
              placeholder="اسم الهدية"
              className="col-span-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <input
              value={giftEmoji}
              onChange={(e) => setGiftEmoji(e.target.value)}
              placeholder="الأيقونة"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <input
              type="number"
              min={0}
              value={giftPoints}
              onChange={(e) => setGiftPoints(Number(e.target.value))}
              placeholder="النقاط"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <input
              value={giftAnim}
              onChange={(e) => setGiftAnim(e.target.value)}
              placeholder="نمط الحركة (sparkle)"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 rounded-xl bg-amber-500 px-3 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400"
            >
              <Plus className="h-4 w-4" />
              إضافة هدية
            </button>
          </form>

          <div className="space-y-2">
            {loading ? (
              <p className="text-xs text-slate-400">جاري التحميل...</p>
            ) : (
              gifts.map((g) => (
                <div
                  key={g.id}
                  className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5"
                >
                  <div className="flex items-center gap-2.5">
                    <span className="text-xl">{g.iconEmoji}</span>
                    <div>
                      <div className="text-sm font-bold text-white">{g.name}</div>
                      <div className="text-xs text-slate-400">
                        ⭐ {g.pointsValue} نقطة • {g.animationStyle}
                      </div>
                    </div>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleToggleGift(g)}
                      className={`rounded-lg px-2.5 py-1 text-xs font-medium ${
                        g.isActive
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {g.isActive ? 'مفعّلة' : 'معطلة'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDeleteGift(g)}
                      className="rounded-lg p-1.5 text-rose-400 hover:bg-rose-950"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Events section */}
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5">
          <h3 className="flex items-center gap-2 font-bold text-white">
            <Trophy className="h-5 w-5 text-indigo-400" />
            الفعاليات والمسابقات ({events.length})
          </h3>

          <form onSubmit={handleCreateEvent} className="grid grid-cols-2 gap-2.5">
            <input
              value={eventTitle}
              onChange={(e) => setEventTitle(e.target.value)}
              required
              placeholder="عنوان المسابقة أو الفعالية"
              className="col-span-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <select
              value={eventKind}
              onChange={(e) => setEventKind(e.target.value as AdminEventItem['kind'])}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="quiz">مسابقة سؤال وجواب</option>
              <option value="poll">تصويت مباشر</option>
              <option value="wheel">عجلة الحظ</option>
              <option value="kick_rival">تحدي طرد الخصم</option>
            </select>
            <select
              value={eventRoomId}
              onChange={(e) => setEventRoomId(e.target.value)}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            >
              <option value="">كل الغرف</option>
              {rooms.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            <input
              value={eventQuestion}
              onChange={(e) => setEventQuestion(e.target.value)}
              placeholder="نص السؤال أو تفاصيل الفعالية"
              className="col-span-2 rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <input
              type="number"
              min={1}
              value={eventDurationMins}
              onChange={(e) => setEventDurationMins(Number(e.target.value))}
              placeholder="المدة بالدقائق"
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <button
              type="submit"
              className="inline-flex items-center justify-center gap-1 rounded-xl bg-indigo-500 px-3 py-2 text-sm font-bold text-white hover:bg-indigo-400"
            >
              <Sparkles className="h-4 w-4" />
              إطلاق الفعالية
            </button>
          </form>

          <div className="space-y-2">
            {events.map((ev) => (
              <div
                key={ev.id}
                className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2.5"
              >
                <div>
                  <div className="text-sm font-bold text-white">{ev.title}</div>
                  <div className="text-xs text-slate-400">
                    {EVENT_KIND_LABELS[ev.kind]} • مشاركات: {ev.entriesCount} •{' '}
                    {formatDateAr(ev.createdAt)}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span
                    className={`rounded px-2 py-0.5 text-xs ${
                      ev.status === 'active'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {ev.status === 'active' ? 'جارية' : 'منتهية'}
                  </span>
                  {ev.status === 'active' && (
                    <button
                      type="button"
                      onClick={() => void handleEndEvent(ev)}
                      className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2 py-1 text-xs text-amber-300 hover:bg-amber-500/20"
                    >
                      <StopCircle className="h-3.5 w-3.5" />
                      إنهاء
                    </button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

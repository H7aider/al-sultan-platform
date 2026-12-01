'use client';

import { useCallback, useEffect, useState } from 'react';
import { DoorOpen, Lock, Mic, MicOff, Plus, Snowflake, Star, Trash2 } from 'lucide-react';
import { adminFetch } from '../api-client';
import type { AdminRoomItem } from '../types';

export function RoomsPanel({
  slug,
  onNotify,
}: {
  slug: string;
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [rooms, setRooms] = useState<AdminRoomItem[]>([]);
  const [maxRooms, setMaxRooms] = useState(25);
  const [loading, setLoading] = useState(true);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [password, setPassword] = useState('');
  const [maxUsers, setMaxUsers] = useState(50);
  const [minLikes, setMinLikes] = useState(0);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [color, setColor] = useState('#d97706');
  const [saving, setSaving] = useState(false);

  const fetchRooms = useCallback(async () => {
    return adminFetch<{ rooms: AdminRoomItem[]; maxRooms: number }>(
      `/api/t/${slug}/admin/rooms`
    );
  }, [slug]);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchRooms();
      setRooms(res.rooms);
      setMaxRooms(res.maxRooms);
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحميل الغرف', 'error');
    } finally {
      setLoading(false);
    }
  }, [fetchRooms, onNotify]);

  useEffect(() => {
    let active = true;
    fetchRooms()
      .then((res) => {
        if (active) {
          setRooms(res.rooms);
          setMaxRooms(res.maxRooms);
        }
      })
      .catch((err) => {
        if (active) onNotify(err instanceof Error ? err.message : 'تعذر تحميل الغرف', 'error');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [fetchRooms, onNotify]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await adminFetch(`/api/t/${slug}/admin/rooms`, {
        method: 'POST',
        body: JSON.stringify({
          name,
          description: description.trim() || null,
          password: password.trim() || undefined,
          maxUsers: Number(maxUsers),
          minLikes: Number(minLikes),
          voiceEnabled,
          color,
        }),
      });
      onNotify(`تم إنشاء غرفة "${name}" بنجاح`, 'success');
      setName('');
      setDescription('');
      setPassword('');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إنشاء الغرفة', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleToggle = async (room: AdminRoomItem, patch: Record<string, unknown>, msg: string) => {
    try {
      await adminFetch(`/api/t/${slug}/admin/rooms/${room.id}`, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      });
      onNotify(msg, 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر تحديث الغرفة', 'error');
    }
  };

  const handleDelete = async (room: AdminRoomItem) => {
    if (!window.confirm(`هل تريد حذف غرفة "${room.name}"؟`)) return;
    try {
      await adminFetch(`/api/t/${slug}/admin/rooms/${room.id}`, { method: 'DELETE' });
      onNotify(`تم حذف غرفة "${room.name}"`, 'success');
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حذف الغرفة', 'error');
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="text-xl font-bold text-white">
            مدير الغرف ({rooms.length} / {maxRooms})
          </h2>
          <p className="text-sm text-slate-400">
            إنشاء وتخصيص الغرف، قفل كلمة المرور، حد اللايكات، تجميد الدردشة، وإعدادات المايك الصوتي
          </p>
        </div>
      </div>

      <form
        onSubmit={handleCreate}
        className="space-y-4 rounded-2xl border border-slate-800 bg-slate-900/70 p-5"
      >
        <h3 className="flex items-center gap-2 font-bold text-white">
          <Plus className="h-4 w-4 text-amber-400" />
          إضافة غرفة جديدة
        </h3>
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">اسم الغرفة</label>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              placeholder="مثال: ديوانية VIP"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">وصف مختصر</label>
            <input
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="اختياري"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              كلمة مرور الغرفة (اختياري)
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="اتركه فارغاً لغرفة مفتوحة"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">أقصى عدد أعضاء</label>
            <input
              type="number"
              min={2}
              max={500}
              value={maxUsers}
              onChange={(e) => setMaxUsers(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">الحد الأدنى للايكات</label>
            <input
              type="number"
              min={0}
              value={minLikes}
              onChange={(e) => setMinLikes(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div className="flex items-end gap-3">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">اللون</label>
              <input
                type="color"
                value={color}
                onChange={(e) => setColor(e.target.value)}
                className="h-9 w-14 cursor-pointer rounded-xl border border-slate-700 bg-slate-950"
              />
            </div>
            <label className="flex items-center gap-2 pb-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={voiceEnabled}
                onChange={(e) => setVoiceEnabled(e.target.checked)}
              />
              <span>تفعيل المايكات الصوتية</span>
            </label>
          </div>
        </div>
        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-amber-500 px-5 py-2 text-sm font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
          >
            {saving ? 'جاري الإنشاء...' : 'إنشاء الغرفة'}
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {loading ? (
          <div className="col-span-full rounded-2xl border border-slate-800 bg-slate-900/70 p-8 text-center text-slate-400">
            جاري تحميل الغرف...
          </div>
        ) : (
          rooms.map((room) => (
            <div
              key={room.id}
              className="flex flex-col justify-between rounded-2xl border border-slate-800 bg-slate-900/70 p-4"
            >
              <div>
                <div className="flex items-start justify-between gap-2">
                  <div className="flex items-center gap-2.5">
                    <span
                      className="flex h-9 w-9 items-center justify-center rounded-xl"
                      style={{ backgroundColor: `${room.color}25`, color: room.color }}
                    >
                      <DoorOpen className="h-4 w-4" />
                    </span>
                    <div>
                      <div className="flex items-center gap-1.5 font-bold text-white">
                        <span>{room.name}</span>
                        {room.isDefault && (
                          <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] text-amber-300">
                            الافتراضية
                          </span>
                        )}
                        {room.isPasswordProtected && (
                          <Lock className="h-3.5 w-3.5 text-amber-400" />
                        )}
                      </div>
                      <p className="text-xs text-slate-400">
                        {room.description || 'بدون وصف'}
                      </p>
                    </div>
                  </div>
                  <span className="rounded-lg bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                    {room.onlineCount} / {room.maxUsers}
                  </span>
                </div>

                <div className="mt-3 flex flex-wrap gap-1.5 text-[11px]">
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                    لايكات الدخول: {room.minLikes}
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 ${
                      room.voiceEnabled
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {room.voiceEnabled ? 'مايكات مفتوحة' : 'مايكات مغلقة'}
                  </span>
                  {room.isFrozen && (
                    <span className="rounded bg-sky-500/15 px-2 py-0.5 text-sky-300">
                      مجمّدة
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-800 pt-3">
                {!room.isDefault && (
                  <button
                    type="button"
                    onClick={() =>
                      void handleToggle(room, { isDefault: true }, 'تم تعيينها كغرفة افتراضية')
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                  >
                    <Star className="h-3.5 w-3.5 text-amber-400" />
                    افتراضية
                  </button>
                )}
                <button
                  type="button"
                  onClick={() =>
                    void handleToggle(
                      room,
                      { voiceEnabled: !room.voiceEnabled },
                      room.voiceEnabled ? 'تم إغلاق المايكات' : 'تم فتح المايكات'
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                >
                  {room.voiceEnabled ? (
                    <MicOff className="h-3.5 w-3.5 text-amber-400" />
                  ) : (
                    <Mic className="h-3.5 w-3.5 text-emerald-400" />
                  )}
                  المايك
                </button>
                <button
                  type="button"
                  onClick={() =>
                    void handleToggle(
                      room,
                      { isFrozen: !room.isFrozen },
                      room.isFrozen ? 'تم إلغاء تجميد الغرفة' : 'تم تجميد الغرفة'
                    )
                  }
                  className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-700"
                >
                  <Snowflake className="h-3.5 w-3.5 text-sky-400" />
                  {room.isFrozen ? 'فك التجميد' : 'تجميد'}
                </button>
                {!room.isDefault && (
                  <button
                    type="button"
                    onClick={() => void handleDelete(room)}
                    className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-1.5 text-rose-300 hover:bg-rose-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
}

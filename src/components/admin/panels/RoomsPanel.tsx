'use client';

import { useCallback, useEffect, useState } from 'react';
import {
  DoorOpen,
  Lock,
  Mic,
  MicOff,
  Pencil,
  Plus,
  Snowflake,
  Star,
  Trash2,
  X,
} from 'lucide-react';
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

  // Create form state
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [welcomeMessage, setWelcomeMessage] = useState('');
  const [password, setPassword] = useState('');
  const [maxUsers, setMaxUsers] = useState(50);
  const [minLikes, setMinLikes] = useState(0);
  const [voiceEnabled, setVoiceEnabled] = useState(true);
  const [maxMics, setMaxMics] = useState(5);
  const [micMinLikes, setMicMinLikes] = useState(0);
  const [color, setColor] = useState('#d97706');
  const [saving, setSaving] = useState(false);

  // Edit modal state
  const [editingRoom, setEditingRoom] = useState<AdminRoomItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editWelcome, setEditWelcome] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editClearPassword, setEditClearPassword] = useState(false);
  const [editMaxUsers, setEditMaxUsers] = useState(50);
  const [editMinLikes, setEditMinLikes] = useState(0);
  const [editVoiceEnabled, setEditVoiceEnabled] = useState(true);
  const [editMaxMics, setEditMaxMics] = useState(5);
  const [editMicMinLikes, setEditMicMinLikes] = useState(0);
  const [editColor, setEditColor] = useState('#d97706');
  const [editFrozen, setEditFrozen] = useState(false);
  const [editTemporary, setEditTemporary] = useState(false);
  const [editDefault, setEditDefault] = useState(false);
  const [editSaving, setEditSaving] = useState(false);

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

  const openEditModal = (room: AdminRoomItem) => {
    setEditingRoom(room);
    setEditName(room.name);
    setEditDesc(room.description ?? '');
    setEditWelcome(room.welcomeMessage ?? '');
    setEditPassword('');
    setEditClearPassword(false);
    setEditMaxUsers(room.maxUsers);
    setEditMinLikes(room.minLikes);
    setEditVoiceEnabled(room.voiceEnabled);
    setEditMaxMics(Math.max(0, Math.min(10, Number(room.maxMics ?? 5))));
    setEditMicMinLikes(room.micMinLikes);
    setEditColor(room.color || '#d97706');
    setEditFrozen(room.isFrozen);
    setEditTemporary(room.isTemporary);
    setEditDefault(room.isDefault);
  };

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      await adminFetch(`/api/t/${slug}/admin/rooms`, {
        method: 'POST',
        body: JSON.stringify({
          name,
          description: description.trim() || null,
          welcomeMessage: welcomeMessage.trim() || null,
          password: password.trim() || undefined,
          maxUsers: Number(maxUsers),
          minLikes: Number(minLikes),
          voiceEnabled,
          maxMics: Math.max(0, Math.min(10, Number(maxMics))),
          micMinLikes: Number(micMinLikes),
          color,
        }),
      });
      onNotify(`تم إنشاء غرفة "${name}" بنجاح`, 'success');
      setName('');
      setDescription('');
      setWelcomeMessage('');
      setPassword('');
      setMaxMics(5);
      setMicMinLikes(0);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر إنشاء الغرفة', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingRoom) return;
    setEditSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: editName.trim(),
        description: editDesc.trim() || null,
        welcomeMessage: editWelcome.trim() || null,
        maxUsers: Number(editMaxUsers),
        minLikes: Number(editMinLikes),
        voiceEnabled: editVoiceEnabled,
        maxMics: Math.max(0, Math.min(10, Number(editMaxMics))),
        micMinLikes: Number(editMicMinLikes),
        color: editColor,
        isFrozen: editFrozen,
      };
      if (!editingRoom.isDefault) {
        payload.isTemporary = editTemporary;
        if (editDefault) payload.isDefault = true;
      }
      if (editPassword.trim().length > 0) {
        payload.password = editPassword.trim();
      } else if (editClearPassword) {
        payload.password = '';
        payload.isPasswordProtected = false;
      }

      await adminFetch(`/api/t/${slug}/admin/rooms/${editingRoom.id}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      onNotify(`تم تحديث إعدادات غرفة "${editName.trim()}" بنجاح`, 'success');
      setEditingRoom(null);
      await load();
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'تعذر حفظ تعديلات الغرفة', 'error');
    } finally {
      setEditSaving(false);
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
            إنشاء وتعديل الغرف، قفل كلمة المرور، حد اللايكات، عدد المايكات المتاحة (0–10)، وإعدادات الصوت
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
            <label className="mb-1 block text-xs font-medium text-slate-300">
              الحد الأدنى للايكات الدخول
            </label>
            <input
              type="number"
              min={0}
              value={minLikes}
              onChange={(e) => setMinLikes(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              لايكات الصعود للمايك
            </label>
            <input
              type="number"
              min={0}
              value={micMinLikes}
              onChange={(e) => setMicMinLikes(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              عدد المايكات المتاحة (0 إلى 10)
            </label>
            <input
              type="number"
              min={0}
              max={10}
              value={maxMics}
              onChange={(e) => setMaxMics(Number(e.target.value))}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">
              رسالة ترحيب الغرفة (اختياري)
            </label>
            <input
              value={welcomeMessage}
              onChange={(e) => setWelcomeMessage(e.target.value)}
              placeholder="تظهر عند دخول الغرفة..."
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
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                    لايكات المايك: {room.micMinLikes}
                  </span>
                  <span
                    className={`rounded px-2 py-0.5 ${
                      room.voiceEnabled && (room.maxMics ?? 5) > 0
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                  >
                    {room.voiceEnabled && (room.maxMics ?? 5) > 0
                      ? `مايكات مفتوحة (${room.maxMics ?? 5})`
                      : 'مايكات مغلقة'}
                  </span>
                  {room.isFrozen && (
                    <span className="rounded bg-sky-500/15 px-2 py-0.5 text-sky-300">
                      مجمّدة
                    </span>
                  )}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-end gap-1.5 border-t border-slate-800 pt-3">
                <button
                  type="button"
                  data-testid={`admin-edit-room-${room.id}`}
                  onClick={() => openEditModal(room)}
                  className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 text-xs font-bold text-amber-300 hover:bg-amber-500/25"
                >
                  <Pencil className="h-3.5 w-3.5" />
                  تعديل
                </button>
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

      {/* Full Edit Existing Room Modal */}
      {editingRoom && (
        <div
          onClick={() => setEditingRoom(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-slate-700 bg-slate-900 p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Pencil className="h-4 w-4 text-amber-400" />
                <h3 className="text-base font-bold text-white">
                  تعديل الغرفة: {editingRoom.name}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingRoom(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-slate-300">اسم الغرفة</label>
                  <input
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    required
                    minLength={2}
                    maxLength={100}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">وصف مختصر</label>
                  <input
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    maxLength={255}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div className="md:col-span-2">
                  <label className="mb-1 block text-xs text-slate-300">رسالة ترحيب الغرفة</label>
                  <input
                    value={editWelcome}
                    onChange={(e) => setEditWelcome(e.target.value)}
                    maxLength={1000}
                    placeholder="رسالة ترحيب مخصصة داخل هذه الغرفة..."
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">
                    تغيير كلمة المرور (اتركه فارغاً للإبقاء على الحالية)
                  </label>
                  <input
                    type="password"
                    value={editPassword}
                    onChange={(e) => setEditPassword(e.target.value)}
                    placeholder={
                      editingRoom.isPasswordProtected ? 'محمية بكلمة مرور حالياً' : 'بدون كلمة مرور'
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                  {editingRoom.isPasswordProtected && (
                    <label className="mt-1.5 inline-flex items-center gap-1.5 text-[11px] text-rose-300">
                      <input
                        type="checkbox"
                        checked={editClearPassword}
                        onChange={(e) => setEditClearPassword(e.target.checked)}
                      />
                      <span>إزالة كلمة المرور وجعل الغرفة مفتوحة</span>
                    </label>
                  )}
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">أقصى عدد أعضاء (2–500)</label>
                  <input
                    type="number"
                    min={2}
                    max={500}
                    value={editMaxUsers}
                    onChange={(e) => setEditMaxUsers(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">الحد الأدنى للايكات الدخول</label>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={editMinLikes}
                    onChange={(e) => setEditMinLikes(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">حد لايكات الصعود للمايك</label>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={editMicMinLikes}
                    onChange={(e) => setEditMicMinLikes(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">
                    عدد المايكات المتاحة في الغرفة (0 إلى 10)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={editMaxMics}
                    onChange={(e) => setEditMaxMics(Number(e.target.value))}
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">لون الغرفة</label>
                  <input
                    type="color"
                    value={editColor}
                    onChange={(e) => setEditColor(e.target.value)}
                    className="h-10 w-20 cursor-pointer rounded-xl border border-slate-700 bg-slate-950"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 cursor-pointer">
                  <span>تفعيل المايكات الصوتية في الغرفة</span>
                  <input
                    type="checkbox"
                    checked={editVoiceEnabled}
                    onChange={(e) => setEditVoiceEnabled(e.target.checked)}
                    className="h-4 w-4 accent-emerald-500"
                  />
                </label>
                <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 cursor-pointer">
                  <span>تجميد الدردشة الكتابية في الغرفة</span>
                  <input
                    type="checkbox"
                    checked={editFrozen}
                    onChange={(e) => setEditFrozen(e.target.checked)}
                    className="h-4 w-4 accent-sky-500"
                  />
                </label>
                {!editingRoom.isDefault && (
                  <>
                    <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 cursor-pointer">
                      <span>غرفة مؤقتة (تُحذف عند خلوها)</span>
                      <input
                        type="checkbox"
                        checked={editTemporary}
                        onChange={(e) => setEditTemporary(e.target.checked)}
                        className="h-4 w-4 accent-amber-500"
                      />
                    </label>
                    <label className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2 text-xs text-slate-200 cursor-pointer">
                      <span>تعيينها كغرفة افتراضية للشات</span>
                      <input
                        type="checkbox"
                        checked={editDefault}
                        onChange={(e) => setEditDefault(e.target.checked)}
                        className="h-4 w-4 accent-amber-500"
                      />
                    </label>
                  </>
                )}
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-800 pt-3">
                <button
                  type="button"
                  onClick={() => setEditingRoom(null)}
                  className="rounded-xl border border-slate-700 px-4 py-2 text-xs font-bold text-slate-300 hover:bg-slate-800"
                >
                  إلغاء
                </button>
                <button
                  type="submit"
                  disabled={editSaving}
                  className="rounded-xl bg-amber-500 px-5 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                >
                  {editSaving ? 'جاري الحفظ...' : 'حفظ التعديلات'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

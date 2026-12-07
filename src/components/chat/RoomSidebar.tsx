'use client';

import React, { useState } from 'react';
import {
  Flame,
  Heart,
  Lock,
  MessageSquare,
  Mic,
  Pencil,
  Plus,
  Snowflake,
  Sparkles,
  Trash2,
  Trophy,
  Users,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import { buildTenantFetchHeaders } from './fingerprint';
import type {
  BannerDTO,
  ChatRoomDTO,
  SerializableViewer,
} from './types';

interface RoomSidebarProps {
  slug: string;
  viewer: SerializableViewer;
  rooms: ChatRoomDTO[];
  activeRoomId: number | null;
  activeCenterTab: 'chat' | 'wall' | 'events';
  wallUnreadCount?: number;
  sidebarBanners: BannerDTO[];
  primaryColor: string;
  isClassic?: boolean;
  isKhaleej?: boolean;
  onSelectCenterTab: (tab: 'chat' | 'wall' | 'events') => void;
  onJoinRoom: (roomId: number, password?: string) => Promise<{ ok: boolean; error?: string; code?: string }>;
  onRoomCreated: () => Promise<void>;
}

export function RoomSidebar({
  slug,
  viewer,
  rooms,
  activeRoomId,
  activeCenterTab,
  wallUnreadCount = 0,
  sidebarBanners,
  primaryColor,
  isClassic = false,
  isKhaleej = false,
  onSelectCenterTab,
  onJoinRoom,
  onRoomCreated,
}: RoomSidebarProps) {
  const isLight = isClassic || isKhaleej;
  const viewerActor = {
    memberId: viewer.memberId,
    rankWeight: viewer.rankWeight,
    permissionsMask: viewer.permissionsMask,
    platformRole: viewer.platformRole,
  };
  const canManageRooms =
    viewer.platformRole === 'super_admin' ||
    hasPermission(viewerActor, 'MANAGE_ROOMS');
  const canCreateTemp =
    hasPermission(viewerActor, 'CREATE_TEMP_ROOM') || canManageRooms;

  // Create modal state (full Room Manager options — default to PERMANENT for Owners/Managers!)
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [roomDesc, setRoomDesc] = useState('');
  const [roomWelcome, setRoomWelcome] = useState('');
  const [roomPassword, setRoomPassword] = useState('');
  const [roomMinLikes, setRoomMinLikes] = useState(0);
  const [roomMaxUsers, setRoomMaxUsers] = useState(50);
  const [roomVoiceEnabled, setRoomVoiceEnabled] = useState(true);
  const [roomMaxMics, setRoomMaxMics] = useState(5);
  const [roomMicMinLikes, setRoomMicMinLikes] = useState(0);
  const [roomColor, setRoomColor] = useState('#d97706');
  const [isTemporary, setIsTemporary] = useState(!canManageRooms);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // In-chat Edit modal state
  const [editingRoom, setEditingRoom] = useState<ChatRoomDTO | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editWelcome, setEditWelcome] = useState('');
  const [editPassword, setEditPassword] = useState('');
  const [editClearPassword, setEditClearPassword] = useState(false);
  const [editMinLikes, setEditMinLikes] = useState(0);
  const [editMaxUsers, setEditMaxUsers] = useState(50);
  const [editVoiceEnabled, setEditVoiceEnabled] = useState(true);
  const [editMaxMics, setEditMaxMics] = useState(5);
  const [editMicMinLikes, setEditMicMinLikes] = useState(0);
  const [editColor, setEditColor] = useState('#d97706');
  const [editFrozen, setEditFrozen] = useState(false);
  const [editTemporary, setEditTemporary] = useState(false);
  const [editSaving, setEditSaving] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  const [passwordPromptRoom, setPasswordPromptRoom] = useState<ChatRoomDTO | null>(null);
  const [promptPassword, setPromptPassword] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  function canEditRoom(room: ChatRoomDTO): boolean {
    if (canManageRooms) return true;
    return (
      room.isTemporary &&
      room.createdByMemberId !== null &&
      room.createdByMemberId === viewer.memberId
    );
  }

  function openEditModal(room: ChatRoomDTO) {
    setEditingRoom(room);
    setEditName(room.name);
    setEditDesc(room.description ?? '');
    setEditWelcome(room.welcomeMessage ?? '');
    setEditPassword('');
    setEditClearPassword(false);
    setEditMinLikes(room.minLikes);
    setEditMaxUsers(room.maxUsers);
    setEditVoiceEnabled(room.voiceEnabled);
    setEditMaxMics(Math.max(0, Math.min(10, Number(room.maxMics ?? 5))));
    setEditMicMinLikes(room.micMinLikes);
    setEditColor(room.color || '#d97706');
    setEditFrozen(room.isFrozen);
    setEditTemporary(room.isTemporary);
    setEditError(null);
  }

  async function handleRoomClick(room: ChatRoomDTO) {
    setJoinError(null);
    if (room.id === activeRoomId) {
      onSelectCenterTab('chat');
      return;
    }
    const bypass =
      viewer.platformRole === 'super_admin' ||
      viewer.rankWeight >= 100 ||
      canManageRooms;

    if (room.isPasswordProtected && !bypass) {
      setPasswordPromptRoom(room);
      setPromptPassword('');
      return;
    }
    const res = await onJoinRoom(room.id);
    if (!res.ok) {
      if (res.code === 'ROOM_PASSWORD_REQUIRED') {
        setPasswordPromptRoom(room);
      } else {
        setJoinError(res.error || 'تعذر دخول الغرفة');
      }
    } else {
      onSelectCenterTab('chat');
    }
  }

  async function handlePasswordJoin(e: React.FormEvent) {
    e.preventDefault();
    if (!passwordPromptRoom) return;
    setJoinError(null);
    const res = await onJoinRoom(passwordPromptRoom.id, promptPassword);
    if (!res.ok) {
      setJoinError(res.error || 'كلمة المرور غير صحيحة');
      return;
    }
    setPasswordPromptRoom(null);
    setPromptPassword('');
    onSelectCenterTab('chat');
  }

  async function handleCreateRoom(e: React.FormEvent) {
    e.preventDefault();
    setCreateError(null);
    setCreating(true);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/rooms`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          name: roomName.trim(),
          description: roomDesc.trim() || null,
          welcomeMessage: roomWelcome.trim() || null,
          password: roomPassword.trim() || null,
          minLikes: Number(roomMinLikes) || 0,
          maxUsers: Number(roomMaxUsers) || 50,
          voiceEnabled: roomVoiceEnabled,
          maxMics: Math.max(0, Math.min(10, Number(roomMaxMics) || 0)),
          micMinLikes: Number(roomMicMinLikes) || 0,
          color: roomColor,
          isTemporary: canManageRooms ? isTemporary : true,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        room?: ChatRoomDTO;
      };
      if (!res.ok || !data.room) {
        setCreateError(data.error || 'تعذر إنشاء الغرفة');
        return;
      }
      const enteredPassword = roomPassword.trim() || undefined;
      const joinRes = await onJoinRoom(data.room.id, enteredPassword);
      if (!joinRes.ok) {
        await onRoomCreated();
      }
      setShowCreateModal(false);
      setRoomName('');
      setRoomDesc('');
      setRoomWelcome('');
      setRoomPassword('');
      setRoomMinLikes(0);
      setRoomMaxUsers(50);
      setRoomVoiceEnabled(true);
      setRoomMaxMics(5);
      setRoomMicMinLikes(0);
      onSelectCenterTab('chat');
    } catch {
      setCreateError('حدث خطأ في الاتصال');
    } finally {
      setCreating(false);
    }
  }

  async function handleSaveEditRoom(e: React.FormEvent) {
    e.preventDefault();
    if (!editingRoom) return;
    setEditError(null);
    setEditSaving(true);
    try {
      const payload: Record<string, unknown> = {
        name: editName.trim(),
        description: editDesc.trim() || null,
        welcomeMessage: editWelcome.trim() || null,
        minLikes: Number(editMinLikes) || 0,
        maxUsers: Number(editMaxUsers) || 50,
        voiceEnabled: editVoiceEnabled,
        maxMics: Math.max(0, Math.min(10, Number(editMaxMics) || 0)),
        micMinLikes: Number(editMicMinLikes) || 0,
        color: editColor,
      };
      if (canManageRooms) {
        payload.isFrozen = editFrozen;
        if (!editingRoom.isDefault) {
          payload.isTemporary = editTemporary;
        }
      }
      if (editPassword.trim().length > 0) {
        payload.password = editPassword.trim();
      } else if (editClearPassword) {
        payload.clearPassword = true;
      }

      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/rooms/${editingRoom.id}`,
        {
          method: 'PATCH',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify(payload),
        }
      );
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        setEditError(data.error || 'تعذر حفظ تعديلات الغرفة');
        return;
      }
      setEditingRoom(null);
      await onRoomCreated();
    } catch {
      setEditError('تعذر الاتصال بالخادم');
    } finally {
      setEditSaving(false);
    }
  }

  async function handleDeleteEditingRoom() {
    if (!editingRoom || editingRoom.isDefault) return;
    if (!window.confirm(`هل تريد حذف غرفة "${editingRoom.name}"؟`)) return;
    setEditSaving(true);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/rooms/${editingRoom.id}`,
        {
          method: 'DELETE',
          headers: buildTenantFetchHeaders(),
        }
      );
      if (res.ok) {
        setEditingRoom(null);
        await onRoomCreated();
      } else {
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        setEditError(data.error || 'تعذر حذف الغرفة');
      }
    } finally {
      setEditSaving(false);
    }
  }

  return (
    <aside
      className={`flex h-full flex-col border-l p-3 ${
        isKhaleej
          ? 'border-slate-200 bg-[#f8fafc] text-slate-900'
          : isClassic
            ? 'border-slate-200 bg-white text-slate-900'
            : 'border-white/10 bg-slate-900'
      }`}
    >
      {/* Desktop center-tab switcher */}
      <div
        className={`mb-3 grid grid-cols-3 gap-1 rounded-xl p-1 border ${
          isLight
            ? 'border-slate-200 bg-slate-100'
            : 'border-white/5 bg-slate-950/70'
        }`}
      >
        <button
          type="button"
          onClick={() => onSelectCenterTab('chat')}
          className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-bold transition ${
            activeCenterTab === 'chat'
              ? 'text-white shadow'
              : 'text-slate-400 hover:text-white'
          }`}
          style={
            activeCenterTab === 'chat' ? { backgroundColor: primaryColor } : undefined
          }
        >
          <MessageSquare className="h-3.5 w-3.5" />
          <span>الدردشة</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectCenterTab('wall')}
          className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-bold transition ${
            activeCenterTab === 'wall'
              ? 'text-white shadow'
              : wallUnreadCount > 0
                ? 'text-amber-300 hover:text-amber-200'
                : 'text-slate-400 hover:text-white'
          }`}
          style={
            activeCenterTab === 'wall' ? { backgroundColor: primaryColor } : undefined
          }
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>{wallUnreadCount > 0 ? `الحائط ${wallUnreadCount}` : 'الحائط'}</span>
        </button>
        <button
          type="button"
          onClick={() => onSelectCenterTab('events')}
          className={`flex items-center justify-center gap-1 rounded-lg py-1.5 text-xs font-bold transition ${
            activeCenterTab === 'events'
              ? 'text-white shadow'
              : 'text-slate-400 hover:text-white'
          }`}
          style={
            activeCenterTab === 'events' ? { backgroundColor: primaryColor } : undefined
          }
        >
          <Trophy className="h-3.5 w-3.5" />
          <span>الفعاليات</span>
        </button>
      </div>

      {/* Header + Create button */}
      <div className="mb-2.5 flex items-center justify-between px-1">
        <h2
          className={`text-xs font-extrabold uppercase tracking-wide ${
            isLight ? 'text-slate-700' : 'text-slate-300'
          }`}
        >
          غرف الشات ({rooms.length})
        </h2>
        {canCreateTemp && (
          <button
            type="button"
            data-testid="create-room-btn"
            onClick={() => setShowCreateModal(true)}
            className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-bold transition ${
              isLight
                ? 'border-amber-500/50 bg-amber-100 text-amber-900 hover:bg-amber-200'
                : 'border-amber-500/30 bg-amber-500/15 text-amber-300 hover:bg-amber-500/25'
            }`}
          >
            <Plus className="h-3.5 w-3.5" />
            <span>غرفة جديدة</span>
          </button>
        )}
      </div>

      {joinError && (
        <div className="mb-2 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
          {joinError}
        </div>
      )}

      {/* Room List */}
      <div className="flex-1 space-y-1.5 overflow-y-auto pr-0.5">
        {rooms.map((room) => {
          const isActive = room.id === activeRoomId;
          const editable = canEditRoom(room);
          const roomMaxMics = Math.max(0, Math.min(10, Number(room.maxMics ?? 5)));
          const hasVoice = room.voiceEnabled && roomMaxMics > 0;
          return (
            <div
              key={room.id}
              className={`group flex items-stretch gap-1 rounded-xl border transition ${
                isActive
                  ? isLight
                    ? 'border-amber-400 bg-amber-50 shadow-sm'
                    : 'border-amber-400/50 bg-amber-500/15 shadow-md'
                  : isLight
                    ? 'border-slate-200 bg-white hover:bg-slate-50'
                    : 'border-white/5 bg-slate-950/50 hover:border-white/15 hover:bg-slate-900/90'
              }`}
            >
              <button
                type="button"
                data-testid={`room-item-${room.id}`}
                onClick={() => handleRoomClick(room)}
                className="flex-1 min-w-0 p-2.5 text-right"
              >
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full"
                      style={{ backgroundColor: room.color || primaryColor }}
                    />
                    <span
                      className={`truncate text-xs font-bold ${
                        isLight ? 'text-slate-900' : 'text-white'
                      }`}
                    >
                      {room.name}
                    </span>
                  </div>
                  {/* Color-Coded Khaleej-Pro Occupancy Badge: Red+Mic = Voice, Blue = Text */}
                  <span
                    data-testid={`room-occupancy-badge-${room.id}`}
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-extrabold text-white shrink-0 shadow-xs ${
                      hasVoice
                        ? 'bg-rose-600'
                        : 'bg-sky-600'
                    }`}
                  >
                    {room.isPasswordProtected && <Lock className="h-2.5 w-2.5" />}
                    {hasVoice ? (
                      <Mic className="h-2.5 w-2.5" />
                    ) : (
                      <Users className="h-2.5 w-2.5" />
                    )}
                    <span>
                      {room.onlineCount}/{room.maxUsers}
                    </span>
                  </span>
                </div>

                <div className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[10px] text-slate-400">
                  {room.isTemporary && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-purple-500/20 px-1.5 py-0.5 text-purple-300">
                      <Flame className="h-2.5 w-2.5" />
                      مؤقتة
                    </span>
                  )}
                  {room.isFrozen && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-cyan-500/20 px-1.5 py-0.5 text-cyan-300">
                      <Snowflake className="h-2.5 w-2.5" />
                      مجمدة
                    </span>
                  )}
                  {room.isPasswordProtected && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-amber-500/20 px-1.5 py-0.5 text-amber-300">
                      <Lock className="h-2.5 w-2.5" />
                      مقفلة
                    </span>
                  )}
                  {room.minLikes > 0 && (
                    <span className="inline-flex items-center gap-0.5 rounded bg-rose-500/20 px-1.5 py-0.5 text-rose-300">
                      <Heart className="h-2.5 w-2.5" />
                      {room.minLikes}+
                    </span>
                  )}
                  {room.voiceEnabled && roomMaxMics > 0 ? (
                    <span className="inline-flex items-center gap-0.5 text-emerald-400">
                      <Volume2 className="h-2.5 w-2.5" />
                      صوتي ({roomMaxMics})
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-0.5 text-slate-500">
                      <VolumeX className="h-2.5 w-2.5" />
                      بدون مايك
                    </span>
                  )}
                </div>
              </button>

              {editable && (
                <button
                  type="button"
                  data-testid={`edit-room-btn-${room.id}`}
                  onClick={(e) => {
                    e.stopPropagation();
                    openEditModal(room);
                  }}
                  title="تعديل إعدادات الغرفة"
                  className="flex items-center justify-center border-r border-white/10 px-2.5 text-amber-300 hover:bg-amber-500/20 rounded-l-xl transition"
                >
                  <Pencil className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* Sidebar Banners */}
      {sidebarBanners.length > 0 && (
        <div className="mt-3 space-y-2 border-t border-white/10 pt-3">
          {sidebarBanners.map((b) => (
            <div
              key={b.id}
              className="rounded-xl border border-white/10 bg-slate-950/70 p-2.5 text-xs text-slate-200"
            >
              {b.mediaId ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={`/api/t/${slug}/media/${b.mediaId}`}
                  alt={b.title}
                  className="w-full rounded-lg object-cover max-h-24 mb-1.5"
                />
              ) : null}
              <p className="font-semibold text-amber-300">{b.title}</p>
            </div>
          ))}
        </div>
      )}

      {/* Create Room Modal (Full Room Manager Options) */}
      {showCreateModal && (
        <div
          onClick={() => setShowCreateModal(false)}
          className="fixed inset-0 z-[75] flex items-center justify-center bg-black/75 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-white/15 bg-slate-900 p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
              <h3 className="text-base font-bold text-white">إنشاء غرفة جديدة</h3>
              <button
                type="button"
                onClick={() => setShowCreateModal(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {createError && (
              <div className="mb-3 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
                {createError}
              </div>
            )}

            <form onSubmit={handleCreateRoom} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-slate-300">اسم الغرفة</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={roomName}
                    onChange={(e) => setRoomName(e.target.value)}
                    placeholder="مثال: جلسة السهر"
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">وصف قصير (اختياري)</label>
                  <input
                    type="text"
                    maxLength={200}
                    value={roomDesc}
                    onChange={(e) => setRoomDesc(e.target.value)}
                    placeholder="وصف الغرفة..."
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs text-slate-300">رسالة ترحيب الغرفة (اختياري)</label>
                  <input
                    type="text"
                    maxLength={500}
                    value={roomWelcome}
                    onChange={(e) => setRoomWelcome(e.target.value)}
                    placeholder="تظهر للأعضاء عند دخول هذه الغرفة..."
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">كلمة مرور (اختياري)</label>
                  <input
                    type="password"
                    value={roomPassword}
                    onChange={(e) => setRoomPassword(e.target.value)}
                    placeholder="اتركه فارغاً لغرفة مفتوحة"
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">أقصى عدد أعضاء (2–500)</label>
                  <input
                    type="number"
                    min={2}
                    max={500}
                    value={roomMaxUsers}
                    onChange={(e) => setRoomMaxUsers(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">الحد الأدنى للايكات الدخول</label>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={roomMinLikes}
                    onChange={(e) => setRoomMinLikes(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">حد لايكات الصعود للمايك</label>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={roomMicMinLikes}
                    onChange={(e) => setRoomMicMinLikes(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">
                    عدد المايكات المتاحة (0 إلى 10)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={roomMaxMics}
                    onChange={(e) => setRoomMaxMics(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">لون الغرفة</label>
                  <input
                    type="color"
                    value={roomColor}
                    onChange={(e) => setRoomColor(e.target.value)}
                    className="h-10 w-20 cursor-pointer rounded-xl border border-white/10 bg-slate-950"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-200 cursor-pointer">
                <span>السماح بالمايكات الصوتية في هذه الغرفة</span>
                <input
                  type="checkbox"
                  checked={roomVoiceEnabled}
                  onChange={(e) => setRoomVoiceEnabled(e.target.checked)}
                  className="h-4 w-4 accent-emerald-500"
                />
              </label>

              {canManageRooms && (
                <label className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-950/60 px-3.5 py-2.5 text-xs text-slate-200 cursor-pointer">
                  <span>غرفة مؤقتة (تُحذف تلقائياً عند خلوها)</span>
                  <input
                    type="checkbox"
                    checked={isTemporary}
                    onChange={(e) => setIsTemporary(e.target.checked)}
                    className="h-4 w-4 accent-amber-500"
                  />
                </label>
              )}

              <button
                type="submit"
                disabled={creating}
                className="w-full rounded-xl py-2.5 text-sm font-bold text-white transition hover:opacity-95 disabled:opacity-60"
                style={{ backgroundColor: primaryColor }}
              >
                {creating ? 'جاري الإنشاء...' : 'إنشاء ودخول الغرفة'}
              </button>
            </form>
          </div>
        </div>
      )}

      {/* In-Chat Edit Room Modal */}
      {editingRoom && (
        <div
          onClick={() => setEditingRoom(null)}
          className="fixed inset-0 z-[75] flex items-center justify-center bg-black/75 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-lg max-h-[90vh] overflow-y-auto rounded-2xl border border-white/15 bg-slate-900 p-5 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between border-b border-white/10 pb-3">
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

            {editError && (
              <div className="mb-3 rounded-xl border border-rose-500/40 bg-rose-950/60 px-3 py-2 text-xs text-rose-200">
                {editError}
              </div>
            )}

            <form onSubmit={handleSaveEditRoom} className="space-y-3">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs text-slate-300">اسم الغرفة</label>
                  <input
                    type="text"
                    required
                    minLength={2}
                    maxLength={80}
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">وصف مختصر</label>
                  <input
                    type="text"
                    maxLength={255}
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div className="sm:col-span-2">
                  <label className="mb-1 block text-xs text-slate-300">رسالة ترحيب الغرفة</label>
                  <input
                    type="text"
                    maxLength={1000}
                    value={editWelcome}
                    onChange={(e) => setEditWelcome(e.target.value)}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">كلمة مرور جديدة</label>
                  <input
                    type="password"
                    value={editPassword}
                    onChange={(e) => setEditPassword(e.target.value)}
                    placeholder={
                      editingRoom.isPasswordProtected ? 'محمية حالياً (اتركه للإبقاء)' : 'بدون كلمة مرور'
                    }
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                  />
                  {editingRoom.isPasswordProtected && (
                    <label className="mt-1 inline-flex items-center gap-1.5 text-[11px] text-rose-300">
                      <input
                        type="checkbox"
                        checked={editClearPassword}
                        onChange={(e) => setEditClearPassword(e.target.checked)}
                      />
                      <span>إزالة كلمة المرور</span>
                    </label>
                  )}
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">أقصى عدد أعضاء</label>
                  <input
                    type="number"
                    min={2}
                    max={500}
                    value={editMaxUsers}
                    onChange={(e) => setEditMaxUsers(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">لايكات الدخول</label>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={editMinLikes}
                    onChange={(e) => setEditMinLikes(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">لايكات الصعود للمايك</label>
                  <input
                    type="number"
                    min={0}
                    max={100000}
                    value={editMicMinLikes}
                    onChange={(e) => setEditMicMinLikes(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">
                    عدد المايكات المتاحة (0 إلى 10)
                  </label>
                  <input
                    type="number"
                    min={0}
                    max={10}
                    value={editMaxMics}
                    onChange={(e) => setEditMaxMics(Number(e.target.value))}
                    className="w-full rounded-xl border border-white/10 bg-slate-950 px-3 py-2 text-sm text-white"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-slate-300">لون الغرفة</label>
                  <input
                    type="color"
                    value={editColor}
                    onChange={(e) => setEditColor(e.target.value)}
                    className="h-10 w-20 cursor-pointer rounded-xl border border-white/10 bg-slate-950"
                  />
                </div>
              </div>

              <label className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-950/60 px-3.5 py-2 text-xs text-slate-200 cursor-pointer">
                <span>تفعيل المايكات الصوتية لهذه الغرفة</span>
                <input
                  type="checkbox"
                  checked={editVoiceEnabled}
                  onChange={(e) => setEditVoiceEnabled(e.target.checked)}
                  className="h-4 w-4 accent-emerald-500"
                />
              </label>

              {canManageRooms && (
                <>
                  <label className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-950/60 px-3.5 py-2 text-xs text-slate-200 cursor-pointer">
                    <span>تجميد الدردشة الكتابية في الغرفة</span>
                    <input
                      type="checkbox"
                      checked={editFrozen}
                      onChange={(e) => setEditFrozen(e.target.checked)}
                      className="h-4 w-4 accent-sky-500"
                    />
                  </label>
                  {!editingRoom.isDefault && (
                    <label className="flex items-center justify-between rounded-xl border border-white/10 bg-slate-950/60 px-3.5 py-2 text-xs text-slate-200 cursor-pointer">
                      <span>غرفة مؤقتة (تُحذف عند خلوها)</span>
                      <input
                        type="checkbox"
                        checked={editTemporary}
                        onChange={(e) => setEditTemporary(e.target.checked)}
                        className="h-4 w-4 accent-amber-500"
                      />
                    </label>
                  )}
                </>
              )}

              <div className="flex items-center justify-between gap-2 border-t border-white/10 pt-3">
                {!editingRoom.isDefault ? (
                  <button
                    type="button"
                    disabled={editSaving}
                    onClick={() => void handleDeleteEditingRoom()}
                    className="inline-flex items-center gap-1 rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-300 hover:bg-rose-500/25"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>حذف الغرفة</span>
                  </button>
                ) : (
                  <span />
                )}
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingRoom(null)}
                    className="rounded-xl border border-white/15 px-4 py-2 text-xs font-bold text-slate-300 hover:bg-white/5"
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
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Room Password Prompt */}
      {passwordPromptRoom && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/15 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-3 flex items-center justify-between">
              <h3 className="text-sm font-bold text-white">
                غرفة محمية: {passwordPromptRoom.name}
              </h3>
              <button
                type="button"
                onClick={() => setPasswordPromptRoom(null)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            {joinError && (
              <p className="mb-2 text-xs text-rose-300">{joinError}</p>
            )}
            <form onSubmit={handlePasswordJoin} className="space-y-3">
              <input
                type="password"
                required
                value={promptPassword}
                onChange={(e) => setPromptPassword(e.target.value)}
                placeholder="أدخل كلمة مرور الغرفة"
                className="w-full rounded-xl border border-white/10 bg-slate-950 px-3.5 py-2.5 text-sm text-white focus:border-amber-500 focus:outline-none"
              />
              <button
                type="submit"
                className="w-full rounded-xl py-2.5 text-sm font-bold text-white"
                style={{ backgroundColor: primaryColor }}
              >
                دخول الغرفة
              </button>
            </form>
          </div>
        </div>
      )}
    </aside>
  );
}

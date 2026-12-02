'use client';

import React, { useState } from 'react';
import {
  Flame,
  Heart,
  Lock,
  MessageSquare,
  Plus,
  Snowflake,
  Sparkles,
  Trophy,
  Users,
  Volume2,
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
  sidebarBanners: BannerDTO[];
  primaryColor: string;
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
  sidebarBanners,
  primaryColor,
  onSelectCenterTab,
  onJoinRoom,
  onRoomCreated,
}: RoomSidebarProps) {
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [roomName, setRoomName] = useState('');
  const [roomDesc, setRoomDesc] = useState('');
  const [roomPassword, setRoomPassword] = useState('');
  const [isTemporary, setIsTemporary] = useState(true);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [passwordPromptRoom, setPasswordPromptRoom] = useState<ChatRoomDTO | null>(null);
  const [promptPassword, setPromptPassword] = useState('');
  const [joinError, setJoinError] = useState<string | null>(null);

  const viewerActor = {
    memberId: viewer.memberId,
    rankWeight: viewer.rankWeight,
    permissionsMask: viewer.permissionsMask,
    platformRole: viewer.platformRole,
  };
  const canCreateTemp =
    hasPermission(viewerActor, 'CREATE_TEMP_ROOM') ||
    hasPermission(viewerActor, 'MANAGE_ROOMS');
  const canCreatePerm = hasPermission(viewerActor, 'MANAGE_ROOMS');

  async function handleRoomClick(room: ChatRoomDTO) {
    setJoinError(null);
    if (room.id === activeRoomId) {
      onSelectCenterTab('chat');
      return;
    }
    const bypass =
      viewer.platformRole === 'super_admin' ||
      viewer.rankWeight >= 100 ||
      hasPermission(viewerActor, 'MANAGE_ROOMS');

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
          password: roomPassword.trim() || null,
          isTemporary: canCreatePerm ? isTemporary : true,
          voiceEnabled: true,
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
      setRoomPassword('');
      onSelectCenterTab('chat');
    } catch {
      setCreateError('حدث خطأ في الاتصال');
    } finally {
      setCreating(false);
    }
  }

  return (
    <aside className="flex h-full flex-col border-l border-white/10 bg-slate-900/75 p-3">
      {/* Desktop center-tab switcher */}
      <div className="mb-3 grid grid-cols-3 gap-1 rounded-xl bg-slate-950/70 p-1 border border-white/5">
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
              : 'text-slate-400 hover:text-white'
          }`}
          style={
            activeCenterTab === 'wall' ? { backgroundColor: primaryColor } : undefined
          }
        >
          <Sparkles className="h-3.5 w-3.5" />
          <span>الحائط</span>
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
        <h2 className="text-xs font-extrabold uppercase tracking-wide text-slate-300">
          غرف الشات ({rooms.length})
        </h2>
        {canCreateTemp && (
          <button
            type="button"
            data-testid="create-room-btn"
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1 rounded-lg border border-amber-500/30 bg-amber-500/15 px-2.5 py-1 text-[11px] font-bold text-amber-300 hover:bg-amber-500/25 transition"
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
          return (
            <button
              key={room.id}
              type="button"
              data-testid={`room-item-${room.id}`}
              onClick={() => handleRoomClick(room)}
              className={`w-full rounded-xl border p-2.5 text-right transition ${
                isActive
                  ? 'border-amber-400/50 bg-amber-500/15 shadow-md'
                  : 'border-white/5 bg-slate-950/50 hover:border-white/15 hover:bg-slate-900/90'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 min-w-0">
                  <span
                    className="h-2.5 w-2.5 shrink-0 rounded-full"
                    style={{ backgroundColor: room.color || primaryColor }}
                  />
                  <span className="truncate text-xs font-bold text-white">
                    {room.name}
                  </span>
                </div>
                <span className="inline-flex items-center gap-1 rounded-full bg-white/5 px-2 py-0.5 text-[10px] font-semibold text-slate-300 shrink-0">
                  <Users className="h-3 w-3 text-emerald-400" />
                  {room.onlineCount}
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
                {room.voiceEnabled && (
                  <span className="inline-flex items-center gap-0.5 text-emerald-400">
                    <Volume2 className="h-2.5 w-2.5" />
                    صوتي
                  </span>
                )}
              </div>
            </button>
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

      {/* Create Room Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4">
          <div className="w-full max-w-md rounded-2xl border border-white/15 bg-slate-900 p-5 shadow-2xl">
            <div className="mb-4 flex items-center justify-between">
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
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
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
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-slate-300">كلمة مرور (اختياري)</label>
                <input
                  type="password"
                  value={roomPassword}
                  onChange={(e) => setRoomPassword(e.target.value)}
                  placeholder="اتركه فارغاً لغرفة مفتوحة"
                  className="w-full rounded-xl border border-white/10 bg-slate-950 px-3.5 py-2 text-sm text-white focus:border-amber-500 focus:outline-none"
                />
              </div>
              {canCreatePerm && (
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

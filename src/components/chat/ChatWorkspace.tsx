'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  Bell,
  BookOpen,
  Crown,
  DoorOpen,
  Headphones,
  LogOut,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Settings,
  Shield,
  Snowflake,
  Sparkles,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import type { TenantBootstrapData } from './server/tenant-server';
import { buildTenantFetchHeaders } from './fingerprint';
import { ChatComposer } from './ChatComposer';
import { ChatFeed } from './ChatFeed';
import { MemberContextMenu } from './MemberContextMenu';
import { MembersSidebar } from './MembersSidebar';
import { PrivateMessagesDrawer } from './PrivateMessagesDrawer';
import { RoomMicStage } from './RoomMicStage';
import { RoomSidebar } from './RoomSidebar';
import { SettingsDrawer } from './SettingsDrawer';
import { WebRtcCallModal } from './WebRtcCallModal';
import {
  EventsPanel,
  GiftCelebrationToast,
  GiftPickerModal,
  MemberRatingCard,
  WallPanel,
} from '@/components/social';
import type {
  ActiveEventDTO,
  AlertDTO,
  AnnouncementDTO,
  BannerDTO,
  ChatMemberDTO,
  ChatMessageDTO,
  ChatRoomDTO,
  M5WorkspaceSlots,
  PrivateMessageDTO,
  RoomMicDTO,
  SerializableViewer,
  TenantPublicInfo,
  WebRtcSignalDTO,
} from './types';

export type { M5WorkspaceSlots };

interface ChatWorkspaceProps {
  tenant: TenantPublicInfo;
  initialData: TenantBootstrapData;
  slots?: M5WorkspaceSlots;
}

type MobileTab = 'chat' | 'members' | 'pm' | 'rooms' | 'wall' | 'events' | 'settings';

export function ChatWorkspace({
  tenant,
  initialData,
  slots,
}: ChatWorkspaceProps) {
  const router = useRouter();
  const [viewer, setViewer] = useState<SerializableViewer>(initialData.viewer);
  const [rooms, setRooms] = useState<ChatRoomDTO[]>(initialData.rooms);
  const [activeRoomId, setActiveRoomId] = useState<number | null>(
    initialData.activeRoomId
  );
  const [mics, setMics] = useState<RoomMicDTO[]>(initialData.activeRoomMics);
  const [onlineMembers, setOnlineMembers] = useState<ChatMemberDTO[]>(
    initialData.onlineMembers
  );
  const [messages, setMessages] = useState<ChatMessageDTO[]>(
    initialData.initialMessages
  );
  const [privateMessages, setPrivateMessages] = useState<PrivateMessageDTO[]>([]);
  const [signals, setSignals] = useState<WebRtcSignalDTO[]>([]);
  const [alerts, setAlerts] = useState<AlertDTO[]>([]);
  const [ignoredIds, setIgnoredIds] = useState<number[]>(initialData.ignoredIds);
  const [banners, setBanners] = useState<BannerDTO[]>(initialData.banners);
  const [announcement, setAnnouncement] = useState<AnnouncementDTO | null>(
    initialData.announcement
  );
  const [dismissedAnnouncementId, setDismissedAnnouncementId] = useState<number | null>(
    null
  );
  const [activeEvent, setActiveEvent] = useState<ActiveEventDTO | null>(
    initialData.activeEvent
  );

  // Navigation & Drawers
  const [centerTab, setCenterTab] = useState<'chat' | 'wall' | 'events'>('chat');
  const [mobileTab, setMobileTab] = useState<MobileTab>('chat');
  const [selectedMember, setSelectedMember] = useState<ChatMemberDTO | null>(null);
  const [pmOpen, setPmOpen] = useState(false);
  const [pmPeerId, setPmPeerId] = useState<number | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessageDTO | null>(null);
  const [outgoingCall, setOutgoingCall] = useState<{
    target: ChatMemberDTO;
    mode: 'audio' | 'video';
  } | null>(null);
  const [systemToast, setSystemToast] = useState<string | null>(null);
  const [giftModalTarget, setGiftModalTarget] = useState<ChatMemberDTO | null>(null);
  const [giftToast, setGiftToast] = useState<ChatMessageDTO | null>(null);

  // Incremental cursors (start strictly from session join / latest room cursor)
  const afterMessageIdRef = useRef<number>(
    initialData.initialMessageCursor > 0
      ? initialData.initialMessageCursor
      : initialData.initialMessages.length > 0
        ? initialData.initialMessages[initialData.initialMessages.length - 1].id
        : 0
  );
  const lastCelebratedGiftIdRef = useRef<number>(
    Math.max(
      initialData.initialMessageCursor,
      initialData.initialMessages.length > 0
        ? Math.max(...initialData.initialMessages.map((m) => m.id))
        : 0
    )
  );
  const afterPmIdRef = useRef<number>(0);
  const afterSignalIdRef = useRef<number>(0);
  const afterAlertIdRef = useRef<number>(0);
  const activeRoomIdRef = useRef<number | null>(initialData.activeRoomId);
  const syncInFlightRef = useRef<boolean>(false);
  const ejectedRef = useRef<boolean>(false);
  const syncEpochRef = useRef<number>(0);
  const pendingSyncOptsRef = useRef<{
    forceRoomId?: number | null;
    resetMessages?: boolean;
  } | null>(null);

  useEffect(() => {
    activeRoomIdRef.current = activeRoomId;
  }, [activeRoomId]);

  const viewerActor = useMemo(
    () => ({
      memberId: viewer.memberId,
      rankWeight: viewer.rankWeight,
      permissionsMask: viewer.permissionsMask,
      platformRole: viewer.platformRole,
    }),
    [viewer]
  );
  const canAdminPanel = hasPermission(viewerActor, 'ADMIN_PANEL');

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) ?? null,
    [rooms, activeRoomId]
  );
  const chatTopBanners = useMemo(
    () => banners.filter((b) => b.placement === 'chat_top'),
    [banners]
  );
  const sidebarBanners = useMemo(
    () => banners.filter((b) => b.placement === 'sidebar'),
    [banners]
  );
  const unreadPmCount = useMemo(
    () =>
      privateMessages.filter(
        (pm) => pm.toMemberId === viewer.memberId && !pm.isRead
      ).length,
    [privateMessages, viewer.memberId]
  );
  const resolvedSelectedMember = useMemo(() => {
    if (!selectedMember) return null;
    return onlineMembers.find((m) => m.id === selectedMember.id) ?? selectedMember;
  }, [onlineMembers, selectedMember]);

  const runSync = useCallback(
    async (opts?: { forceRoomId?: number | null; resetMessages?: boolean }) => {
      if (ejectedRef.current) {
        return;
      }
      if (syncInFlightRef.current) {
        if (opts?.forceRoomId !== undefined || opts?.resetMessages) {
          pendingSyncOptsRef.current = opts;
        }
        return;
      }
      syncInFlightRef.current = true;
      const startEpoch = syncEpochRef.current;
      try {
        const roomToQuery =
          opts?.forceRoomId !== undefined ? opts.forceRoomId : activeRoomIdRef.current;
        if (opts?.resetMessages) {
          afterMessageIdRef.current = 0;
        }
        const qs = new URLSearchParams({
          roomId: String(roomToQuery ?? 0),
          afterMessageId: String(afterMessageIdRef.current),
          afterPmId: String(afterPmIdRef.current),
          afterSignalId: String(afterSignalIdRef.current),
          afterAlertId: String(afterAlertIdRef.current),
        });

        const res = await fetch(
          `/api/t/${encodeURIComponent(tenant.slug)}/sync?${qs.toString()}`,
          {
            headers: buildTenantFetchHeaders(),
            cache: 'no-store',
          }
        );

        if (res.status === 401 || res.status === 403 || res.status === 404) {
          const errData = (await res.json().catch(() => ({}))) as { code?: string };
          if (
            errData.code === 'TENANT_BANNED' ||
            errData.code === 'SESSION_REVOKED' ||
            errData.code === 'UNAUTHORIZED' ||
            errData.code === 'MEMBER_INACTIVE'
          ) {
            ejectedRef.current = true;
            router.refresh();
            return;
          }
          if (
            (errData.code === 'ROOM_ACCESS_DENIED' ||
              errData.code === 'ROOM_NOT_FOUND') &&
            roomToQuery &&
            roomToQuery > 0
          ) {
            activeRoomIdRef.current = null;
            setActiveRoomId(null);
            setMessages([]);
            afterMessageIdRef.current = 0;
            syncEpochRef.current += 1;
            pendingSyncOptsRef.current = { forceRoomId: null, resetMessages: true };
            return;
          }
        }

        if (!res.ok) return;

        const data = (await res.json()) as {
          self: SerializableViewer;
          onlineMembers: ChatMemberDTO[];
          ignoredIds: number[];
          rooms: ChatRoomDTO[];
          activeRoomState: { room: ChatRoomDTO | null; mics: RoomMicDTO[] };
          messages: ChatMessageDTO[];
          privateMessages: PrivateMessageDTO[];
          signals: WebRtcSignalDTO[];
          alerts: AlertDTO[];
          announcement: AnnouncementDTO | null;
          banners: BannerDTO[];
          activeEvent: ActiveEventDTO | null;
        };

        if (startEpoch !== syncEpochRef.current) {
          return;
        }

        setViewer(data.self);
        setOnlineMembers(data.onlineMembers);
        setIgnoredIds(data.ignoredIds);
        setRooms(data.rooms);
        setBanners(data.banners);
        setAnnouncement(data.announcement);
        setActiveEvent(data.activeEvent);

        const serverRoomId =
          data.activeRoomState?.room?.id ?? data.self.currentRoomId ?? null;
        if (serverRoomId && serverRoomId !== activeRoomIdRef.current) {
          activeRoomIdRef.current = serverRoomId;
          setActiveRoomId(serverRoomId);
          setMics(data.activeRoomState?.mics ?? []);
          if (data.messages.length > 0) {
            setMessages((prev) => {
              const seen = new Set(prev.map((m) => m.id));
              const next = [...prev];
              for (const m of data.messages) {
                if (!seen.has(m.id)) {
                  next.push(m);
                  seen.add(m.id);
                }
              }
              next.sort((a, b) => a.id - b.id);
              return next.slice(-50);
            });
            afterMessageIdRef.current =
              data.messages[data.messages.length - 1].id;
            lastCelebratedGiftIdRef.current = Math.max(
              lastCelebratedGiftIdRef.current,
              afterMessageIdRef.current
            );
          }
          setSystemToast(
            `أنت الآن في غرفة: ${data.activeRoomState?.room?.name ?? 'الغرفة العامة'}`
          );
        } else if (!serverRoomId && activeRoomIdRef.current !== null) {
          activeRoomIdRef.current = null;
          setActiveRoomId(null);
          setMics([]);
          setMessages([]);
          afterMessageIdRef.current = 0;
        } else {
          if (data.activeRoomState?.mics) {
            setMics(data.activeRoomState.mics);
          }
          if (opts?.resetMessages) {
            const capped = data.messages.slice(-50);
            setMessages(capped);
            afterMessageIdRef.current =
              capped.length > 0 ? capped[capped.length - 1].id : 0;
            lastCelebratedGiftIdRef.current = Math.max(
              lastCelebratedGiftIdRef.current,
              afterMessageIdRef.current
            );
          } else if (data.messages.length > 0) {
            setMessages((prev) => {
              const seen = new Set(prev.map((m) => m.id));
              const next = [...prev];
              for (const m of data.messages) {
                if (!seen.has(m.id)) {
                  next.push(m);
                  seen.add(m.id);
                }
              }
              next.sort((a, b) => a.id - b.id);
              return next.slice(-50);
            });
            afterMessageIdRef.current =
              data.messages[data.messages.length - 1].id;
            const newGifts = data.messages.filter(
              (m) => m.kind === 'gift' && m.id > lastCelebratedGiftIdRef.current
            );
            if (newGifts.length > 0) {
              const latestGift = newGifts[newGifts.length - 1];
              lastCelebratedGiftIdRef.current = latestGift.id;
              setGiftToast(latestGift);
            }
          }
        }

        if (data.privateMessages.length > 0) {
          setPrivateMessages((prev) => {
            const seen = new Set(prev.map((p) => p.id));
            const next = [...prev];
            for (const pm of data.privateMessages) {
              if (!seen.has(pm.id)) {
                next.push(pm);
                seen.add(pm.id);
              }
            }
            return next;
          });
          afterPmIdRef.current =
            data.privateMessages[data.privateMessages.length - 1].id;
        }

        if (data.signals.length > 0) {
          setSignals((prev) => [...prev.slice(-80), ...data.signals]);
          afterSignalIdRef.current = data.signals[data.signals.length - 1].id;
        }

        if (data.alerts.length > 0) {
          setAlerts((prev) => [...prev, ...data.alerts]);
          afterAlertIdRef.current = data.alerts[data.alerts.length - 1].id;
        }
      } catch {
        // transient network error
      } finally {
        syncInFlightRef.current = false;
        const pending = pendingSyncOptsRef.current;
        if (pending) {
          pendingSyncOptsRef.current = null;
          void runSync(pending);
        }
      }
    },
    [router, tenant.slug]
  );

  // 1s sync loop + visibilitychange catch-up
  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden && !ejectedRef.current) {
        void runSync();
      }
    }, 1000);

    const onVisibility = () => {
      if (!document.hidden && !ejectedRef.current) {
        void runSync();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [runSync]);

  async function handleJoinRoom(roomId: number, password?: string) {
    if (roomId === activeRoomIdRef.current) {
      return { ok: true };
    }
    const res = await fetch(
      `/api/t/${encodeURIComponent(tenant.slug)}/rooms/${roomId}/join`,
      {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ password }),
      }
    );
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      code?: string;
      mics?: RoomMicDTO[];
      joinMessage?: ChatMessageDTO | null;
      roomCursorId?: number;
    };
    if (!res.ok) {
      return { ok: false, error: data.error, code: data.code };
    }
    syncEpochRef.current += 1;
    activeRoomIdRef.current = roomId;
    setActiveRoomId(roomId);
    setMics(data.mics ?? []);
    if (data.joinMessage) {
      const joinMsg = data.joinMessage;
      setMessages((prev) => {
        if (prev.some((m) => m.id === joinMsg.id)) return prev;
        return [...prev, joinMsg].slice(-50);
      });
    }
    setReplyTo(null);
    afterMessageIdRef.current = data.roomCursorId ?? data.joinMessage?.id ?? 0;
    lastCelebratedGiftIdRef.current = Math.max(
      lastCelebratedGiftIdRef.current,
      afterMessageIdRef.current
    );
    await runSync({ forceRoomId: roomId });
    return { ok: true };
  }

  async function handleLeaveRoom() {
    if (!activeRoomId || activeRoom?.isDefault) return;
    const res = await fetch(
      `/api/t/${encodeURIComponent(tenant.slug)}/rooms/${activeRoomId}/leave`,
      {
        method: 'POST',
        headers: buildTenantFetchHeaders(),
      }
    );
    const data = (await res.json().catch(() => ({}))) as {
      fallbackRoomId?: number | null;
      leaveMessage?: ChatMessageDTO | null;
      joinMessage?: ChatMessageDTO | null;
      roomCursorId?: number;
    };
    if (res.ok && data.fallbackRoomId) {
      syncEpochRef.current += 1;
      activeRoomIdRef.current = data.fallbackRoomId;
      setActiveRoomId(data.fallbackRoomId);
      const appended = [data.leaveMessage, data.joinMessage].filter(
        (m): m is ChatMessageDTO => Boolean(m)
      );
      if (appended.length > 0) {
        setMessages((prev) => {
          const seen = new Set(prev.map((m) => m.id));
          const next = [...prev];
          for (const m of appended) {
            if (!seen.has(m.id)) {
              next.push(m);
              seen.add(m.id);
            }
          }
          next.sort((a, b) => a.id - b.id);
          return next.slice(-50);
        });
      }
      setReplyTo(null);
      afterMessageIdRef.current = data.roomCursorId ?? data.joinMessage?.id ?? 0;
      lastCelebratedGiftIdRef.current = Math.max(
        lastCelebratedGiftIdRef.current,
        afterMessageIdRef.current
      );
      await runSync({ forceRoomId: data.fallbackRoomId });
    }
  }

  async function handleSendMessage(input: {
    content: string;
    kind: 'text' | 'image';
    mediaId?: string | null;
    replyToMessageId?: number | null;
  }) {
    const res = await fetch(`/api/t/${encodeURIComponent(tenant.slug)}/messages`, {
      method: 'POST',
      headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        roomId: activeRoomId,
        ...input,
      }),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      message?: ChatMessageDTO;
      warning?: string | null;
    };
    if (!res.ok || !data.message) {
      return { ok: false, error: data.error || 'تعذر إرسال الرسالة' };
    }
    const sentMsg = data.message;
    setMessages((prev) => {
      if (prev.some((m) => m.id === sentMsg.id)) return prev;
      return [...prev, sentMsg].slice(-50);
    });
    return { ok: true, warning: data.warning };
  }

  async function handleReactMessage(messageId: number, emoji: string) {
    const res = await fetch(
      `/api/t/${encodeURIComponent(tenant.slug)}/messages/${messageId}/react`,
      {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ emoji }),
      }
    );
    const data = (await res.json().catch(() => ({}))) as {
      reactionsJson?: Record<string, number[]>;
    };
    if (res.ok && data.reactionsJson) {
      setMessages((prev) =>
        prev.map((m) =>
          m.id === messageId ? { ...m, reactionsJson: data.reactionsJson ?? null } : m
        )
      );
    }
  }

  async function handleDeleteMessage(messageId: number) {
    const res = await fetch(
      `/api/t/${encodeURIComponent(tenant.slug)}/messages/${messageId}`,
      {
        method: 'DELETE',
        headers: buildTenantFetchHeaders(),
      }
    );
    if (res.ok) {
      setMessages((prev) => prev.filter((m) => m.id !== messageId));
    }
  }

  async function handleLogout() {
    await fetch(`/api/t/${encodeURIComponent(tenant.slug)}/auth/logout`, {
      method: 'POST',
      headers: buildTenantFetchHeaders(),
    }).catch(() => {});
    router.refresh();
  }

  function handleMemberClickById(memberId: number) {
    const found = onlineMembers.find((m) => m.id === memberId);
    if (found) setSelectedMember(found);
  }

  const visibleAnnouncement =
    announcement && announcement.id !== dismissedAnnouncementId
      ? announcement
      : null;

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      {/* Top Header */}
      <header className="shrink-0 border-b border-white/10 bg-slate-900/90 px-3 md:px-4 h-14 flex items-center justify-between gap-2 backdrop-blur">
        <div className="flex items-center gap-2.5 min-w-0">
          {tenant.logoMediaId ? (
            <img
              src={`/api/t/${tenant.slug}/media/${tenant.logoMediaId}`}
              alt={tenant.settings.chatTitle}
              className="h-9 w-9 rounded-xl object-cover border border-white/15 shrink-0"
            />
          ) : (
            <div
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-sm font-extrabold text-white"
              style={{ backgroundColor: tenant.settings.primaryColor }}
            >
              {tenant.settings.chatTitle.slice(0, 1)}
            </div>
          )}

          <div className="min-w-0">
            <h1 className="truncate text-sm md:text-base font-extrabold text-white">
              {tenant.settings.chatTitle}
            </h1>
            {activeRoom && (
              <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                <span className="truncate">#{activeRoom.name}</span>
                {activeRoom.isFrozen && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-cyan-500/20 px-1.5 text-[10px] text-cyan-300">
                    <Snowflake className="h-2.5 w-2.5" />
                    مجمدة
                  </span>
                )}
                {!activeRoom.isDefault && (
                  <button
                    type="button"
                    onClick={handleLeaveRoom}
                    className="inline-flex items-center gap-0.5 text-[10px] text-rose-300 hover:underline"
                    title="مغادرة الغرفة"
                  >
                    <DoorOpen className="h-3 w-3" />
                    مغادرة
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Center Chat Top Banner */}
        {chatTopBanners.length > 0 && (
          <div className="hidden xl:flex items-center gap-2 max-w-md truncate rounded-xl border border-amber-400/30 bg-amber-500/10 px-3 py-1 text-xs font-semibold text-amber-200">
            <Sparkles className="h-3.5 w-3.5 shrink-0 text-amber-400" />
            <span className="truncate">{chatTopBanners[0].title}</span>
          </div>
        )}

        {/* Left controls */}
        <div className="flex items-center gap-1.5 shrink-0">
          <div className="hidden sm:flex items-center gap-1.5 rounded-xl border border-white/10 bg-slate-950/60 px-2.5 py-1 text-xs">
            <span
              className="font-bold max-w-28 truncate"
              style={{ color: viewer.nickColor }}
            >
              {viewer.decoratedNick}
            </span>
            {viewer.platformRole === 'super_admin' ? (
              <Crown className="h-3.5 w-3.5 text-amber-400" />
            ) : viewer.platformRole === 'support' ? (
              <Headphones className="h-3.5 w-3.5 text-cyan-400" />
            ) : null}
          </div>

          <button
            type="button"
            onClick={() => setPmOpen(true)}
            className="relative hidden lg:inline-flex items-center justify-center rounded-xl border border-white/10 bg-slate-950/70 p-2 text-slate-300 hover:text-white"
            title="الرسائل الخاصة"
          >
            <MessageCircle className="h-4 w-4" />
            {unreadPmCount > 0 && (
              <span className="absolute -top-1 -left-1 rounded-full bg-rose-500 px-1 text-[9px] font-bold text-white">
                {unreadPmCount}
              </span>
            )}
          </button>

          <Link
            href={`/c/${tenant.slug}/rules`}
            className="hidden sm:inline-flex items-center justify-center rounded-xl border border-white/10 bg-slate-950/70 p-2 text-slate-300 hover:text-white"
            title="قوانين الشات"
          >
            <BookOpen className="h-4 w-4" />
          </Link>

          {canAdminPanel && (
            <Link
              href={`/c/${tenant.slug}/admin`}
              data-testid="admin-panel-link"
              className="inline-flex items-center gap-1 rounded-xl border border-indigo-500/40 bg-indigo-500/20 px-2.5 py-1.5 text-xs font-bold text-indigo-200 hover:bg-indigo-500/30"
            >
              <Shield className="h-3.5 w-3.5" />
              <span className="hidden md:inline">الإدارة</span>
            </Link>
          )}

          <button
            type="button"
            onClick={() => setSettingsOpen(true)}
            className="hidden lg:inline-flex items-center justify-center rounded-xl border border-white/10 bg-slate-950/70 p-2 text-slate-300 hover:text-white"
            title="الضبط"
          >
            <Settings className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/15 p-2 text-rose-300 hover:bg-rose-500/25"
            title="تسجيل الخروج"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Announcement Ticker */}
      {visibleAnnouncement && (
        <div className="shrink-0 flex items-center justify-between gap-3 border-b border-amber-500/30 bg-amber-500/15 px-4 py-2 text-xs text-amber-100">
          <div className="flex items-center gap-2 min-w-0">
            <Megaphone className="h-4 w-4 shrink-0 text-amber-400" />
            <span className="font-bold text-amber-300 shrink-0">
              {visibleAnnouncement.senderLabel}:
            </span>
            <span className="truncate">{visibleAnnouncement.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setDismissedAnnouncementId(visibleAnnouncement.id)}
            className="text-amber-300 hover:text-white shrink-0"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Alerts / System Toast */}
      {(alerts.length > 0 || systemToast) && (
        <div className="shrink-0 space-y-1 bg-slate-950/90 px-4 py-1.5 border-b border-white/10">
          {systemToast && (
            <div className="flex items-center justify-between text-xs text-emerald-300">
              <span>{systemToast}</span>
              <button type="button" onClick={() => setSystemToast(null)}>
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
          {alerts.slice(-2).map((a) => (
            <div
              key={a.id}
              className={`flex items-center justify-between gap-2 text-xs ${
                a.isOfficialWarning ? 'text-rose-300 font-bold' : 'text-amber-200'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <Bell className="h-3.5 w-3.5 shrink-0" />
                {a.isOfficialWarning ? 'تحذير إداري: ' : 'تنبيه: '}
                {a.message}
              </span>
              <button
                type="button"
                onClick={() =>
                  setAlerts((prev) => prev.filter((item) => item.id !== a.id))
                }
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Responsive Workspace: 3-Column Desktop Grid + Single-Pane Mobile View */}
      <div className="flex flex-1 min-h-0 flex-col lg:grid lg:grid-cols-[260px_minmax(0,1fr)_280px] xl:grid-cols-[280px_minmax(0,1fr)_310px]">
        {/* Right in RTL (Start): Room Sidebar */}
        <div
          className={`${
            mobileTab === 'rooms' ? 'flex-1 min-h-0 overflow-hidden' : 'hidden'
          } lg:block lg:flex-none lg:min-h-0 lg:overflow-hidden`}
        >
          <RoomSidebar
            slug={tenant.slug}
            viewer={viewer}
            rooms={rooms}
            activeRoomId={activeRoomId}
            activeCenterTab={centerTab}
            sidebarBanners={sidebarBanners}
            primaryColor={tenant.settings.primaryColor}
            onSelectCenterTab={(tab) => {
              setCenterTab(tab);
              setMobileTab(tab);
            }}
            onJoinRoom={async (id, pwd) => {
              const res = await handleJoinRoom(id, pwd);
              if (res.ok) {
                setCenterTab('chat');
                setMobileTab('chat');
              }
              return res;
            }}
            onRoomCreated={() => runSync()}
          />
        </div>

        {/* Center: Chat / Wall / Events (+ mobile PM/Settings tab cards) */}
        <main
          className={`${
            mobileTab === 'rooms' || mobileTab === 'members' ? 'hidden' : 'flex flex-1'
          } lg:flex lg:flex-none min-h-0 flex-col bg-slate-950/40`}
        >
          {centerTab === 'chat' && (
            <div
              className={`${
                mobileTab === 'pm' || mobileTab === 'settings' ? 'hidden lg:flex' : 'flex'
              } flex-1 min-h-0 flex-col`}
            >
              <RoomMicStage
                slug={tenant.slug}
                viewer={viewer}
                room={activeRoom}
                mics={mics}
                roomOccupants={onlineMembers}
                incomingMicSignals={signals}
                onMicsUpdated={setMics}
                onRefreshMics={() => runSync()}
              />
              <ChatFeed
                slug={tenant.slug}
                chatTitle={tenant.settings.chatTitle}
                chatLogoMediaId={tenant.logoMediaId}
                primaryColor={tenant.settings.primaryColor}
                tenantWelcomeMessage={tenant.settings.welcomeMessage}
                roomWelcomeMessage={activeRoom?.welcomeMessage ?? null}
                viewer={viewer}
                messages={messages}
                onlineMembers={onlineMembers}
                onReplyMessage={setReplyTo}
                onReactMessage={handleReactMessage}
                onDeleteMessage={handleDeleteMessage}
                onMemberClick={handleMemberClickById}
              />
              <ChatComposer
                slug={tenant.slug}
                viewer={viewer}
                activeRoom={activeRoom}
                replyTo={replyTo}
                primaryColor={tenant.settings.primaryColor}
                onCancelReply={(expectedId) =>
                  setReplyTo((prev) =>
                    expectedId === undefined || (prev?.id ?? null) === expectedId
                      ? null
                      : prev
                  )
                }
                onSendMessage={handleSendMessage}
              />
            </div>
          )}

          {centerTab === 'wall' && (
            <div
              className={`${
                mobileTab === 'pm' || mobileTab === 'settings' ? 'hidden lg:block' : 'block'
              } flex-1 overflow-y-auto p-3 sm:p-4 lg:p-6`}
            >
              {slots?.wallTabSlot ?? (
                <WallPanel
                  slug={tenant.slug}
                  viewer={viewer}
                  primaryColor={tenant.settings.primaryColor}
                  onRefreshSync={() => runSync()}
                />
              )}
            </div>
          )}

          {centerTab === 'events' && (
            <div
              className={`${
                mobileTab === 'pm' || mobileTab === 'settings' ? 'hidden lg:block' : 'block'
              } flex-1 overflow-y-auto p-3 sm:p-4 lg:p-6 space-y-4`}
            >
              {slots?.eventsTabSlot ? (
                <>
                  {activeEvent && (
                    <div className="rounded-2xl border border-purple-500/40 bg-purple-950/50 p-4 text-sm text-purple-100">
                      <p className="font-bold text-purple-300">فعالية نشطة الآن:</p>
                      <p className="mt-1">{activeEvent.title}</p>
                    </div>
                  )}
                  {slots.eventsTabSlot}
                </>
              ) : (
                <EventsPanel
                  slug={tenant.slug}
                  viewer={viewer}
                  activeRoomId={activeRoomId}
                  onlineMembers={onlineMembers}
                  gifts={initialData.gifts}
                  activeEvent={activeEvent}
                  primaryColor={tenant.settings.primaryColor}
                  onOpenGiftModal={(target) => setGiftModalTarget(target)}
                  onRefreshSync={() => runSync()}
                />
              )}
            </div>
          )}

          {mobileTab === 'pm' && (
            <div className="lg:hidden flex-1 overflow-y-auto p-3">
              <button
                type="button"
                onClick={() => setPmOpen(true)}
                className="w-full rounded-xl py-3 text-sm font-bold text-white"
                style={{ backgroundColor: tenant.settings.primaryColor }}
              >
                فتح محادثات الخاص ({unreadPmCount} غير مقروءة)
              </button>
            </div>
          )}

          {mobileTab === 'settings' && (
            <div className="lg:hidden flex-1 overflow-y-auto p-4">
              <button
                type="button"
                onClick={() => setSettingsOpen(true)}
                className="w-full rounded-xl py-3 text-sm font-bold text-white"
                style={{ backgroundColor: tenant.settings.primaryColor }}
              >
                فتح إعدادات الحساب
              </button>
            </div>
          )}
        </main>

        {/* Left in RTL (End): Members Sidebar */}
        <div
          className={`${
            mobileTab === 'members' ? 'flex-1 min-h-0 overflow-hidden' : 'hidden'
          } lg:block lg:flex-none lg:min-h-0 lg:overflow-hidden`}
        >
          <MembersSidebar
            slug={tenant.slug}
            viewer={viewer}
            members={onlineMembers}
            rooms={rooms}
            unreadPmCount={unreadPmCount}
            onSelectMember={setSelectedMember}
            onOpenPmDrawer={() => setPmOpen(true)}
          />
        </div>
      </div>

      {/* Mobile Bottom Nav */}
      <nav
        aria-label="التنقل السفلي"
        className="relative z-[45] lg:hidden shrink-0 grid grid-cols-7 border-t border-white/10 bg-slate-900/95 text-[10px]"
      >
        {(
          [
            { key: 'chat', label: 'الدردشة', icon: MessageSquare },
            { key: 'members', label: 'المتواجدين', icon: Users },
            { key: 'pm', label: 'الخاص', icon: MessageCircle },
            { key: 'rooms', label: 'الغرف', icon: DoorOpen },
            { key: 'wall', label: 'الحائط', icon: Sparkles },
            { key: 'events', label: 'الفعاليات', icon: Trophy },
            { key: 'settings', label: 'الضبط', icon: Settings },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active = mobileTab === item.key;
          return (
            <button
              key={item.key}
              type="button"
              onClick={() => {
                setMobileTab(item.key);
                if (
                  item.key === 'chat' ||
                  item.key === 'wall' ||
                  item.key === 'events'
                ) {
                  setCenterTab(item.key);
                }
                if (item.key === 'pm') {
                  setPmOpen(true);
                  setSettingsOpen(false);
                } else if (item.key === 'settings') {
                  setSettingsOpen(true);
                  setPmOpen(false);
                } else {
                  setPmOpen(false);
                  setSettingsOpen(false);
                }
              }}
              className={`flex flex-col items-center justify-center gap-0.5 py-2 transition ${
                active ? 'text-amber-400 font-bold' : 'text-slate-400'
              }`}
            >
              <Icon className="h-4 w-4" />
              <span className="truncate max-w-full px-0.5">{item.label}</span>
            </button>
          );
        })}
      </nav>

      {/* Member Click Context Menu */}
      {resolvedSelectedMember && (
        <MemberContextMenu
          slug={tenant.slug}
          viewer={viewer}
          target={resolvedSelectedMember}
          rooms={rooms}
          ranks={initialData.ranks}
          gifts={initialData.gifts}
          ignoredIds={ignoredIds}
          memberCardRatingSlot={
            slots?.memberCardRatingSlot ??
            ((member) => (
              <MemberRatingCard
                key={member.id}
                slug={tenant.slug}
                viewer={viewer}
                target={member}
                primaryColor={tenant.settings.primaryColor}
                onRefreshSync={() => runSync()}
              />
            ))
          }
          onOpenGiftModal={
            slots?.onOpenGiftModal ?? ((target) => setGiftModalTarget(target))
          }
          onClose={() => setSelectedMember(null)}
          onOpenPm={(target) => {
            setPmPeerId(target.id);
            setPmOpen(true);
          }}
          onStartCall={(target, mode) => setOutgoingCall({ target, mode })}
          onRefreshSync={() => runSync()}
          onToggleLocalIgnore={(memberId, ignored) => {
            setIgnoredIds((prev) =>
              ignored
                ? Array.from(new Set([...prev, memberId]))
                : prev.filter((id) => id !== memberId)
            );
          }}
        />
      )}

      {/* Gift Picker Modal */}
      {giftModalTarget && (
        <GiftPickerModal
          slug={tenant.slug}
          target={giftModalTarget}
          gifts={initialData.gifts}
          activeRoomId={activeRoomId}
          onClose={() => setGiftModalTarget(null)}
          onRefreshSync={() => runSync()}
        />
      )}

      {/* Celebratory Gift Toast */}
      {giftToast && (
        <GiftCelebrationToast
          message={giftToast}
          onDone={() => setGiftToast(null)}
        />
      )}

      {/* PM Drawer */}
      {pmOpen && (
        <PrivateMessagesDrawer
          slug={tenant.slug}
          viewer={viewer}
          members={onlineMembers}
          privateMessages={privateMessages}
          activePeerId={pmPeerId}
          primaryColor={tenant.settings.primaryColor}
          onSelectPeer={setPmPeerId}
          onClose={() => setPmOpen(false)}
          onStartCall={(target, mode) => setOutgoingCall({ target, mode })}
          onPmSent={() => runSync()}
        />
      )}

      {/* Settings Drawer */}
      {settingsOpen && (
        <SettingsDrawer
          slug={tenant.slug}
          viewer={viewer}
          primaryColor={tenant.settings.primaryColor}
          onClose={() => setSettingsOpen(false)}
          onRefreshSync={() => runSync()}
          onLogout={handleLogout}
        />
      )}

      {/* 1-on-1 WebRTC Audio/Video Call Modal */}
      <WebRtcCallModal
        slug={tenant.slug}
        selfMemberId={viewer.memberId}
        incomingSignals={signals}
        outgoingRequest={outgoingCall}
        onClearOutgoing={() => setOutgoingCall(null)}
      />
    </div>
  );
}

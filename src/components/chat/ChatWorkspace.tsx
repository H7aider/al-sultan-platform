'use client';

import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getAvatarInitial } from '@/lib/avatar-initial';
import {
  Bell,
  BookOpen,
  ChevronDown,
  ChevronUp,
  Crown,
  DoorOpen,
  Headphones,
  Heart,
  LogOut,
  Megaphone,
  MessageCircle,
  MessageSquare,
  Mic,
  RefreshCw,
  Settings,
  Shield,
  Snowflake,
  Sparkles,
  Trophy,
  Tv,
  Users,
  Wand2,
  X,
} from 'lucide-react';
import {
  normalizeChatFontId,
  normalizeChatFontSize,
  resolveChatFontCss,
} from '@/lib/chat-fonts';
import { hasPermission } from '@/lib/permissions';
import { getNickGradientClass } from '@/lib/name-gradients';
import type { TenantBootstrapData } from './server/tenant-server';
import { buildTenantFetchHeaders } from './fingerprint';
import { ChatComposer } from './ChatComposer';
import { ChatFeed } from './ChatFeed';
import { MemberContextMenu } from './MemberContextMenu';
import { MembersSidebar } from './MembersSidebar';
import {
  PrivateChatDockedWindow,
  PrivateMessagesDrawer,
} from './PrivateMessagesDrawer';
import { RoomEffectsOverlay } from './RoomEffectsOverlay';
import { RoomMicStage } from './RoomMicStage';
import { RoomSidebar } from './RoomSidebar';
import { SettingsDrawer, type ChatStyleOverride } from './SettingsDrawer';
import { StoriesBar } from './StoriesBar';
import { WatchPartyWidget, type WatchLaunchRequest } from './WatchPartyWidget';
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
  NameGiftDTO,
  PrivateMessageDTO,
  RoomMicDTO,
  SerializableViewer,
  SmileyDTO,
  TenantPublicInfo,
  WatchSessionDTO,
  WebRtcSignalDTO,
} from './types';

export type { M5WorkspaceSlots };

interface ChatWorkspaceProps {
  tenant: TenantPublicInfo;
  initialData: TenantBootstrapData;
  slots?: M5WorkspaceSlots;
}

type MobileTab = 'chat' | 'members' | 'pm' | 'rooms' | 'wall' | 'events' | 'settings';

// Tracks sessions mounted in the current JS runtime so React StrictMode double-mounts
// are distinguished from an actual browser page reload (F5 / Ctrl+R).
const mountedSessionsInRuntime = new Set<string>();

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
  const [smileys, setSmileys] = useState<SmileyDTO[]>(initialData.smileys ?? []);
  const [nameGifts, setNameGifts] = useState<NameGiftDTO[]>(initialData.nameGifts ?? []);
  const [insertTextSignal, setInsertTextSignal] = useState<{
    text: string;
    nonce: number;
  } | null>(null);
  const [mobileMicsCollapsed, setMobileMicsCollapsed] = useState(false);
  const [quickStatusBusy, setQuickStatusBusy] = useState(false);
  const [uiZoom, setUiZoom] = useState<number>(100);
  const [tapToRevealMedia, setTapToRevealMedia] = useState<boolean>(false);
  const [activeWatchSessions, setActiveWatchSessions] = useState<WatchSessionDTO[]>(
    initialData.activeWatchSessions ?? []
  );
  const [watchLaunchRequest, setWatchLaunchRequest] = useState<WatchLaunchRequest | null>(
    null
  );
  const [focusWatchSignal, setFocusWatchSignal] = useState<{
    id: number;
    nonce: number;
  } | null>(null);
  const [hasSwitchedRoom, setHasSwitchedRoom] = useState(false);
  const [wallUnreadCount, setWallUnreadCount] = useState<number>(0);

  // Font Family (applies to self immediately + persists to profile for outgoing messages)
  // and Font Size (personal chat reading density)
  const [chatFontFamily, setChatFontFamily] = useState<string>(() =>
    normalizeChatFontId(initialData.viewer.fontFamily)
  );
  const [chatFontSize, setChatFontSize] = useState<number>(() =>
    normalizeChatFontSize(initialData.viewer.fontSize)
  );

  // Navigation & Drawers
  const [centerTab, setCenterTab] = useState<'chat' | 'wall' | 'events'>('chat');
  const [mobileTab, setMobileTab] = useState<MobileTab>('chat');
  const [selectedMember, setSelectedMember] = useState<ChatMemberDTO | null>(null);
  const [wallOpen, setWallOpen] = useState(false);
  const [pmInboxOpen, setPmInboxOpen] = useState(false);
  const [dockedPmPeerId, setDockedPmPeerId] = useState<number | null>(null);
  const [hiddenPmPeerIds, setHiddenPmPeerIds] = useState<number[]>([]);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [replyTo, setReplyTo] = useState<ChatMessageDTO | null>(null);
  const [outgoingCall, setOutgoingCall] = useState<{
    target: ChatMemberDTO;
    mode: 'audio' | 'video';
  } | null>(null);
  const [systemToast, setSystemToast] = useState<string | null>(null);
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const isIntentionalUpdateReloadRef = useRef(false);
  const [giftModalTarget, setGiftModalTarget] = useState<ChatMemberDTO | null>(null);
  const [giftToast, setGiftToast] = useState<ChatMessageDTO | null>(null);
  const [disconnectedState, setDisconnectedState] = useState<'none' | 'offline' | 'reloading'>('none');
  const [effectsMenuOpen, setEffectsMenuOpen] = useState(false);
  const [effectsBusy, setEffectsBusy] = useState(false);
  const [effectsError, setEffectsError] = useState<string | null>(null);
  const [spotlightDraft, setSpotlightDraft] = useState('');

  // SSR-safe instant style preference per tenant via useSyncExternalStore
  const styleStorageKey = `alsultan_chat_style_${tenant.slug}`;
  const styleOverride = useSyncExternalStore<ChatStyleOverride>(
    useCallback((onStoreChange) => {
      const handler = () => onStoreChange();
      window.addEventListener('storage', handler);
      window.addEventListener('alsultan-style-change', handler);
      return () => {
        window.removeEventListener('storage', handler);
        window.removeEventListener('alsultan-style-change', handler);
      };
    }, []),
    useCallback((): ChatStyleOverride => {
      try {
        const saved = window.localStorage.getItem(styleStorageKey);
        if (
          saved === 'auto' ||
          saved === 'classic-banoota' ||
          saved === 'khaleej-classic' ||
          saved === 'royal-dark'
        ) {
          return saved;
        }
      } catch {
        // ignore storage access errors
      }
      return 'auto';
    }, [styleStorageKey]),
    () => 'auto'
  );

  const handleChangeStyleOverride = useCallback(
    (mode: ChatStyleOverride) => {
      try {
        window.localStorage.setItem(styleStorageKey, mode);
        window.dispatchEvent(new Event('alsultan-style-change'));
      } catch {
        // ignore storage access errors
      }
    },
    [styleStorageKey]
  );

  const isKhaleej =
    styleOverride === 'khaleej-classic' ||
    (styleOverride === 'auto' && tenant.settings.themePreset === 'khaleej-classic');

  const isClassic =
    styleOverride === 'classic-banoota' ||
    (styleOverride === 'auto' &&
      (tenant.settings.themePreset === 'classic-banoota' ||
        tenant.settings.themePreset === 'light-classic'));

  const isLightTheme = isClassic || isKhaleej;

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
  const lastSeenWallPostIdRef = useRef<number>(initialData.latestWallPostId ?? 0);
  const latestWallPostIdRef = useRef<number>(initialData.latestWallPostId ?? 0);
  const wallOpenRef = useRef<boolean>(false);
  const activeRoomIdRef = useRef<number | null>(initialData.activeRoomId);
  const dockedPmPeerIdRef = useRef<number | null>(null);
  const syncInFlightRef = useRef<boolean>(false);
  const ejectedRef = useRef<boolean>(false);
  const networkFailCountRef = useRef<number>(0);
  const syncEpochRef = useRef<number>(0);
  const workspaceRootRef = useRef<HTMLDivElement | null>(null);
  const pendingSyncOptsRef = useRef<{
    forceRoomId?: number | null;
    resetMessages?: boolean;
  } | null>(null);

  useEffect(() => {
    activeRoomIdRef.current = activeRoomId;
  }, [activeRoomId]);

  useEffect(() => {
    dockedPmPeerIdRef.current = dockedPmPeerId;
  }, [dockedPmPeerId]);

  useEffect(() => {
    wallOpenRef.current = wallOpen;
  }, [wallOpen]);

  // Restore saved local font preferences on mount (keeps personal density across sessions)
  const fontPrefHydratedRef = useRef(false);
  useEffect(() => {
    if (fontPrefHydratedRef.current) return;
    fontPrefHydratedRef.current = true;
    try {
      const savedSize = window.localStorage.getItem(`alsultan_font_size_${tenant.slug}`);
      if (savedSize) {
        const parsed = normalizeChatFontSize(savedSize);
        if (parsed !== chatFontSize) {
          window.setTimeout(() => setChatFontSize(parsed), 0);
        }
      }
      const savedFont = window.localStorage.getItem(`alsultan_font_family_${tenant.slug}`);
      if (savedFont) {
        const parsed = normalizeChatFontId(savedFont);
        if (parsed !== chatFontFamily) {
          window.setTimeout(() => setChatFontFamily(parsed), 0);
        }
      }
      const savedZoom = window.localStorage.getItem(`alsultan_ui_zoom_${tenant.slug}`);
      if (savedZoom) {
        const parsedZoom = Number(savedZoom);
        if ([90, 100, 110, 120].includes(parsedZoom)) {
          window.setTimeout(() => setUiZoom(parsedZoom), 0);
        }
      }
      const savedTapMedia = window.localStorage.getItem(`alsultan_tap_media_${tenant.slug}`);
      if (savedTapMedia === '1') {
        window.setTimeout(() => setTapToRevealMedia(true), 0);
      }
    } catch {
      // ignore storage errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenant.slug]);

  const handleChangeUiZoom = useCallback(
    (zoomPct: number) => {
      const safe = [90, 100, 110, 120].includes(zoomPct) ? zoomPct : 100;
      setUiZoom(safe);
      try {
        window.localStorage.setItem(`alsultan_ui_zoom_${tenant.slug}`, String(safe));
      } catch {
        // ignore
      }
    },
    [tenant.slug]
  );

  const handleChangeTapToRevealMedia = useCallback(
    (enabled: boolean) => {
      setTapToRevealMedia(enabled);
      try {
        window.localStorage.setItem(
          `alsultan_tap_media_${tenant.slug}`,
          enabled ? '1' : '0'
        );
      } catch {
        // ignore
      }
    },
    [tenant.slug]
  );

  const handleChangeFontFamily = useCallback(
    (nextFont: string) => {
      const normalized = normalizeChatFontId(nextFont);
      setChatFontFamily(normalized);
      try {
        window.localStorage.setItem(`alsultan_font_family_${tenant.slug}`, normalized);
      } catch {
        // ignore
      }
      void fetch(`/api/t/${encodeURIComponent(tenant.slug)}/auth/profile`, {
        method: 'PATCH',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ fontFamily: normalized }),
      }).catch(() => {});
    },
    [tenant.slug]
  );

  const handleChangeFontSize = useCallback(
    (nextSize: number) => {
      const normalized = normalizeChatFontSize(nextSize);
      setChatFontSize(normalized);
      try {
        window.localStorage.setItem(`alsultan_font_size_${tenant.slug}`, String(normalized));
      } catch {
        // ignore
      }
      void fetch(`/api/t/${encodeURIComponent(tenant.slug)}/auth/profile`, {
        method: 'PATCH',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ fontSize: normalized }),
      }).catch(() => {});
    },
    [tenant.slug]
  );

  const openOrToggleWall = useCallback((forceOpen?: boolean) => {
    setWallOpen((prev) => {
      const next = forceOpen !== undefined ? forceOpen : !prev;
      if (next) {
        lastSeenWallPostIdRef.current = Math.max(
          lastSeenWallPostIdRef.current,
          latestWallPostIdRef.current
        );
        setWallUnreadCount(0);
      }
      return next;
    });
    setPmInboxOpen(false);
    setSettingsOpen(false);
    setCenterTab('chat');
    setMobileTab('chat');
  }, []);

  // Mobile virtual-keyboard viewport lock:
  // Keeps the fixed chat shell + bottom tab bar + drawers flush with visualViewport
  // so there is NEVER a blank gap underneath or hidden send buttons when typing.
  useEffect(() => {
    const prevBodyOverflow = document.body.style.overflow;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';

    const syncViewportSize = () => {
      const el = workspaceRootRef.current;
      if (!el) return;
      const vv = window.visualViewport;
      if (vv) {
        el.style.height = `${Math.round(vv.height)}px`;
        el.style.top = `${Math.max(0, Math.round(vv.offsetTop))}px`;
      } else {
        el.style.height = `${window.innerHeight}px`;
        el.style.top = '0px';
      }
      if (window.scrollY !== 0) {
        window.scrollTo(0, 0);
      }
    };

    const handleFocusOut = () => {
      window.setTimeout(() => {
        window.scrollTo(0, 0);
        syncViewportSize();
      }, 60);
    };

    syncViewportSize();
    const vv = window.visualViewport;
    vv?.addEventListener('resize', syncViewportSize);
    vv?.addEventListener('scroll', syncViewportSize);
    window.addEventListener('resize', syncViewportSize);
    window.addEventListener('orientationchange', syncViewportSize);
    document.addEventListener('focusout', handleFocusOut);

    return () => {
      vv?.removeEventListener('resize', syncViewportSize);
      vv?.removeEventListener('scroll', syncViewportSize);
      window.removeEventListener('resize', syncViewportSize);
      window.removeEventListener('orientationchange', syncViewportSize);
      document.removeEventListener('focusout', handleFocusOut);
      document.body.style.overflow = prevBodyOverflow;
      document.documentElement.style.overflow = prevHtmlOverflow;
    };
  }, []);

  const markPmRead = useCallback(
    (peerId?: number) => {
      setPrivateMessages((prev) => {
        let changed = false;
        const next = prev.map((pm) => {
          if (
            pm.toMemberId === viewer.memberId &&
            !pm.isRead &&
            (peerId === undefined || pm.fromMemberId === peerId)
          ) {
            changed = true;
            return { ...pm, isRead: true };
          }
          return pm;
        });
        return changed ? next : prev;
      });
      void fetch(`/api/t/${encodeURIComponent(tenant.slug)}/pm`, {
        method: 'PATCH',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify(peerId !== undefined ? { peerMemberId: peerId } : {}),
      }).catch(() => {});
    },
    [tenant.slug, viewer.memberId]
  );

  const openPmInbox = useCallback(() => {
    setPmInboxOpen(true);
    setWallOpen(false);
    setSettingsOpen(false);
    markPmRead();
  }, [markPmRead]);

  const openPmWithPeer = useCallback(
    (peerId: number) => {
      setHiddenPmPeerIds((prev) => prev.filter((id) => id !== peerId));
      setDockedPmPeerId(peerId);
      setPmInboxOpen(false);
      setWallOpen(false);
      setSettingsOpen(false);
      setCenterTab('chat');
      setMobileTab('chat');
      markPmRead(peerId);
    },
    [markPmRead]
  );

  const handleGiftToastDone = useCallback(() => {
    setGiftToast(null);
  }, []);

  const dismissAlert = useCallback(
    (alertId: number) => {
      setAlerts((prev) => prev.filter((item) => item.id !== alertId));
      void fetch(`/api/t/${encodeURIComponent(tenant.slug)}/moderation/alert`, {
        method: 'PATCH',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ alertIds: [alertId] }),
      }).catch(() => {});
    },
    [tenant.slug]
  );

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
  const canAmbiance = hasPermission(viewerActor, 'ROOM_AMBIANCE');
  const canSpotlight = hasPermission(viewerActor, 'PIN_ROOM_SPOTLIGHT');

  const triggerRoomEffect = useCallback(
    async (payload: {
      type: 'ambiance' | 'spotlight' | 'applause';
      effect?: string;
      text?: string | null;
    }) => {
      if (!activeRoomId) return;
      setEffectsBusy(true);
      setEffectsError(null);
      try {
        const res = await fetch(
          `/api/t/${encodeURIComponent(tenant.slug)}/rooms/${activeRoomId}/effects`,
          {
            method: 'POST',
            headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
            body: JSON.stringify(payload),
          }
        );
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          ambianceEffect?: string | null;
          spotlightText?: string | null;
        };
        if (!res.ok) {
          setEffectsError(data.error || 'تعذر تطبيق المؤثر');
          return;
        }
        // Apply immediately in local state so effect shows instantaneously
        if (payload.type === 'ambiance') {
          const nextEff = data.ambianceEffect ?? null;
          setRooms((prev) =>
            prev.map((r) =>
              r.id === activeRoomId ? { ...r, ambianceEffect: nextEff } : r
            )
          );
        } else if (payload.type === 'spotlight') {
          const nextText = data.spotlightText ?? null;
          setRooms((prev) =>
            prev.map((r) =>
              r.id === activeRoomId ? { ...r, spotlightText: nextText } : r
            )
          );
          setSpotlightDraft('');
        }
        setEffectsMenuOpen(false);
        setSystemToast(
          payload.type === 'applause'
            ? '👏 تم إطلاق موجة التصفيق الجماعي في الغرفة!'
            : payload.type === 'spotlight'
              ? payload.text
                ? '👑 تم تثبيت رسالة الأضواء أعلى الغرفة'
                : 'تمت إزالة رسالة الأضواء'
              : '✨ تم تحديث المؤثرات الجوية للغرفة'
        );
      } catch {
        setEffectsError('تعذر الاتصال بالخادم لتطبيق المؤثر');
      } finally {
        setEffectsBusy(false);
      }
    },
    [activeRoomId, tenant.slug]
  );

  const activeRoom = useMemo(
    () => rooms.find((r) => r.id === activeRoomId) ?? null,
    [rooms, activeRoomId]
  );
  const canHostRoomWatch = useMemo(() => {
    if (!activeRoom) return false;
    return (
      viewer.platformRole === 'super_admin' ||
      viewer.platformRole === 'owner' ||
      viewer.rankWeight >= 80 ||
      hasPermission(viewerActor, 'HOST_WATCH_PARTY') ||
      hasPermission(viewerActor, 'MANAGE_ROOMS') ||
      (activeRoom.isTemporary && activeRoom.createdByMemberId === viewer.memberId)
    );
  }, [activeRoom, viewer.memberId, viewer.platformRole, viewer.rankWeight, viewerActor]);
  const activeRoomWatchSession = useMemo(
    () =>
      activeWatchSessions.find(
        (s) => s.isActive && s.scopeType === 'room' && s.roomId === activeRoomId
      ) ?? null,
    [activeRoomId, activeWatchSessions]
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
          afterWallPostId: String(lastSeenWallPostIdRef.current),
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
        networkFailCountRef.current = 0;

        const data = (await res.json()) as {
          appVersion?: string;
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
          wallUnreadCount?: number;
          latestWallPostId?: number;
          smileys?: SmileyDTO[];
          nameGifts?: NameGiftDTO[];
          activeWatchSessions?: WatchSessionDTO[];
        };

        if (startEpoch !== syncEpochRef.current) {
          return;
        }

        if (
          typeof data.appVersion === 'string' &&
          data.appVersion &&
          initialData.appVersion &&
          data.appVersion !== initialData.appVersion
        ) {
          setUpdateAvailable(true);
        }

        setViewer(data.self);
        setOnlineMembers(data.onlineMembers);
        setIgnoredIds(data.ignoredIds);
        setRooms(data.rooms);
        setBanners(data.banners);
        setAnnouncement(data.announcement);
        setActiveEvent(data.activeEvent);
        if (Array.isArray(data.smileys)) {
          setSmileys(data.smileys);
        }
        if (Array.isArray(data.nameGifts)) {
          setNameGifts(data.nameGifts);
        }
        if (Array.isArray(data.activeWatchSessions)) {
          setActiveWatchSessions(data.activeWatchSessions);
        }
        if (typeof data.latestWallPostId === 'number') {
          latestWallPostIdRef.current = Math.max(
            latestWallPostIdRef.current,
            data.latestWallPostId
          );
          if (wallOpenRef.current) {
            lastSeenWallPostIdRef.current = Math.max(
              lastSeenWallPostIdRef.current,
              latestWallPostIdRef.current
            );
            setWallUnreadCount(0);
          } else if (typeof data.wallUnreadCount === 'number') {
            setWallUnreadCount(data.wallUnreadCount);
          }
        }

        const serverRoomId =
          data.activeRoomState?.room?.id ?? data.self.currentRoomId ?? null;
        if (serverRoomId && serverRoomId !== activeRoomIdRef.current) {
          activeRoomIdRef.current = serverRoomId;
          setHasSwitchedRoom(true);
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
          const openPeer = dockedPmPeerIdRef.current;
          const activePeers = new Set<number>();
          let needsMarkOpenPeer = false;

          setPrivateMessages((prev) => {
            const seen = new Set(prev.map((p) => p.id));
            const next = [...prev];
            for (const pm of data.privateMessages) {
              const peerId =
                pm.fromMemberId === data.self.memberId
                  ? pm.toMemberId
                  : pm.fromMemberId;
              activePeers.add(peerId);
              if (!seen.has(pm.id)) {
                const autoRead =
                  openPeer !== null &&
                  pm.toMemberId === data.self.memberId &&
                  pm.fromMemberId === openPeer;
                if (autoRead && !pm.isRead) {
                  needsMarkOpenPeer = true;
                }
                next.push(autoRead ? { ...pm, isRead: true } : pm);
                seen.add(pm.id);
              }
            }
            return next;
          });
          if (activePeers.size > 0) {
            setHiddenPmPeerIds((prev) =>
              prev.filter((id) => !activePeers.has(id))
            );
          }
          if (needsMarkOpenPeer && openPeer !== null) {
            void fetch(`/api/t/${encodeURIComponent(tenant.slug)}/pm`, {
              method: 'PATCH',
              headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
              body: JSON.stringify({ peerMemberId: openPeer }),
            }).catch(() => {});
          }
          afterPmIdRef.current =
            data.privateMessages[data.privateMessages.length - 1].id;
        }

        if (data.signals.length > 0) {
          setSignals((prev) => [...prev.slice(-200), ...data.signals]);
          afterSignalIdRef.current = data.signals[data.signals.length - 1].id;
        }

        if (data.alerts.length > 0) {
          setAlerts((prev) => {
            const seen = new Set(prev.map((a) => a.id));
            const next = [...prev];
            for (const al of data.alerts) {
              if (!seen.has(al.id)) {
                next.push(al);
                seen.add(al.id);
              }
            }
            return next;
          });
          afterAlertIdRef.current = data.alerts[data.alerts.length - 1].id;
        }
      } catch {
        // Network error / internet drop
        networkFailCountRef.current += 1;
        if (
          !ejectedRef.current &&
          (networkFailCountRef.current >= 5 ||
            (typeof navigator !== 'undefined' && navigator.onLine === false))
        ) {
          ejectedRef.current = true;
          try {
            window.sessionStorage.setItem(
              `alsultan_exited_sid_${tenant.slug}`,
              initialData.sessionId
            );
          } catch {
            // ignore storage errors
          }
          setDisconnectedState('offline');
        }
      } finally {
        syncInFlightRef.current = false;
        const pending = pendingSyncOptsRef.current;
        if (pending && !ejectedRef.current) {
          pendingSyncOptsRef.current = null;
          void runSync(pending);
        }
      }
    },
    [initialData.appVersion, initialData.sessionId, router, tenant.slug]
  );

  // Auto-logout on tab close, reload, or internet disconnect (and force login screen on return)
  useEffect(() => {
    const sid = initialData.sessionId;
    const activeSidKey = `alsultan_active_sid_${tenant.slug}`;
    const exitedSidKey = `alsultan_exited_sid_${tenant.slug}`;
    const updateReloadKey = `alsultan_app_update_reload_${tenant.slug}`;
    const logoutUrl = `/api/t/${encodeURIComponent(tenant.slug)}/auth/logout`;
    const loginPageUrl = `/c/${encodeURIComponent(tenant.slug)}`;

    const forceLogoutToLoginPage = () => {
      ejectedRef.current = true;
      try {
        window.sessionStorage.removeItem(activeSidKey);
        window.sessionStorage.removeItem(exitedSidKey);
        window.sessionStorage.removeItem(updateReloadKey);
      } catch {
        // ignore
      }
      void fetch(logoutUrl, {
        method: 'POST',
        headers: buildTenantFetchHeaders(),
      })
        .catch(() => {})
        .finally(() => {
          window.location.replace(loginPageUrl);
        });
    };

    // If this exact sessionId already existed before a full page reload (sendBeacon race),
    // immediately log out and redirect to the login page — UNLESS triggered by the in-chat Auto-Update Banner!
    if (!mountedSessionsInRuntime.has(sid)) {
      let wasReloadedSameSession = false;
      try {
        const intentionalReloadSid = window.sessionStorage.getItem(updateReloadKey);
        if (intentionalReloadSid === sid) {
          window.sessionStorage.removeItem(updateReloadKey);
          window.sessionStorage.removeItem(exitedSidKey);
          window.sessionStorage.setItem(activeSidKey, sid);
        } else {
          const prevActive = window.sessionStorage.getItem(activeSidKey);
          const prevExited = window.sessionStorage.getItem(exitedSidKey);
          if (prevExited === sid || prevActive === sid) {
            wasReloadedSameSession = true;
          } else {
            window.sessionStorage.setItem(activeSidKey, sid);
          }
        }
      } catch {
        // ignore
      }
      if (wasReloadedSameSession) {
        forceLogoutToLoginPage();
        return;
      }
      mountedSessionsInRuntime.add(sid);
    }

    const handlePageExit = () => {
      if (ejectedRef.current || isIntentionalUpdateReloadRef.current) return;
      ejectedRef.current = true;
      try {
        window.sessionStorage.setItem(exitedSidKey, sid);
      } catch {
        // ignore
      }
      try {
        if (typeof navigator.sendBeacon === 'function') {
          navigator.sendBeacon(logoutUrl);
        } else {
          void fetch(logoutUrl, {
            method: 'POST',
            keepalive: true,
            headers: buildTenantFetchHeaders(),
          });
        }
      } catch {
        // ignore
      }
    };

    const handleOffline = () => {
      if (ejectedRef.current) return;
      ejectedRef.current = true;
      try {
        window.sessionStorage.setItem(exitedSidKey, sid);
      } catch {
        // ignore
      }
      setDisconnectedState('offline');
    };

    const handleOnline = () => {
      if (!ejectedRef.current) return;
      setDisconnectedState('reloading');
      forceLogoutToLoginPage();
    };

    window.addEventListener('pagehide', handlePageExit);
    window.addEventListener('beforeunload', handlePageExit);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('pagehide', handlePageExit);
      window.removeEventListener('beforeunload', handlePageExit);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [initialData.sessionId, tenant.slug]);

  // 1s active sync loop + 5s background-tab heartbeat + visibilitychange catch-up
  useEffect(() => {
    let hiddenTick = 0;
    const timer = window.setInterval(() => {
      if (ejectedRef.current) return;
      if (!document.hidden) {
        hiddenTick = 0;
        void runSync();
      } else {
        hiddenTick += 1;
        if (hiddenTick % 5 === 0) {
          void runSync();
        }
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
    setHasSwitchedRoom(true);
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
    if (!activeRoomId) return;
    const res = await fetch(
      `/api/t/${encodeURIComponent(tenant.slug)}/rooms/${activeRoomId}/leave`,
      {
        method: 'POST',
        headers: buildTenantFetchHeaders(),
      }
    );
    if (res.ok) {
      syncEpochRef.current += 1;
      activeRoomIdRef.current = null;
      setActiveRoomId(null);
      setMics([]);
      setMessages([]);
      setReplyTo(null);
      afterMessageIdRef.current = 0;
      setViewer((prev) => ({ ...prev, currentRoomId: null, isRoomless: true }));
      setSystemToast(
        'غادرت الغرفة — يمكنك تصفح الحائط والخاص والمتواجدين بحرية أو اختيار غرفة أخرى'
      );
      await runSync({ forceRoomId: null });
    }
  }

  async function handleCycleQuickStatus() {
    if (quickStatusBusy) return;
    // Cycle: Online (available) -> Away -> PM Closed -> Online
    let nextAway = false;
    let nextPmDisabled = false;
    let toastMsg = '🟢 حالتك الآن: متاح والخاص مفتوح';
    if (!viewer.pmDisabled && !viewer.isAway) {
      nextAway = true;
      nextPmDisabled = false;
      toastMsg = '🟡 حالتك الآن: بعيد مؤقتاً';
    } else if (viewer.isAway && !viewer.pmDisabled) {
      nextAway = false;
      nextPmDisabled = true;
      toastMsg = '🔴 حالتك الآن: مغلق الخاص';
    }
    setQuickStatusBusy(true);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(tenant.slug)}/auth/profile`, {
        method: 'PATCH',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ isAway: nextAway, pmDisabled: nextPmDisabled }),
      });
      if (res.ok) {
        const data = (await res.json().catch(() => ({}))) as { self?: SerializableViewer };
        if (data.self) setViewer(data.self);
        setSystemToast(toastMsg);
        void runSync();
      }
    } finally {
      setQuickStatusBusy(false);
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
    ejectedRef.current = true;
    try {
      window.sessionStorage.removeItem(`alsultan_active_sid_${tenant.slug}`);
      window.sessionStorage.removeItem(`alsultan_exited_sid_${tenant.slug}`);
    } catch {
      // ignore
    }
    await fetch(`/api/t/${encodeURIComponent(tenant.slug)}/auth/logout`, {
      method: 'POST',
      headers: buildTenantFetchHeaders(),
    }).catch(() => {});
    window.location.replace(`/c/${encodeURIComponent(tenant.slug)}`);
  }

  function handleMemberClickById(memberId: number) {
    const found = onlineMembers.find((m) => m.id === memberId);
    if (found) setSelectedMember(found);
  }

  const visibleAnnouncement =
    announcement && announcement.id !== dismissedAnnouncementId
      ? announcement
      : null;

  const dockedPmMember = useMemo(() => {
    if (dockedPmPeerId === null) return null;
    return onlineMembers.find((m) => m.id === dockedPmPeerId) ?? null;
  }, [dockedPmPeerId, onlineMembers]);

  return (
    <div
      ref={workspaceRootRef}
      data-theme-preset={isKhaleej ? 'khaleej-classic' : isClassic ? 'classic-banoota' : 'royal-dark'}
      style={{
        fontFamily: resolveChatFontCss(chatFontFamily),
        zoom: uiZoom !== 100 ? `${uiZoom}%` : undefined,
      }}
      className={`fixed inset-x-0 top-0 flex h-[100dvh] flex-col overflow-hidden ${
        isKhaleej
          ? 'bg-[#f4f6f9] text-slate-900'
          : isClassic
            ? 'bg-white text-slate-900'
            : 'bg-slate-950'
      }`}
    >
      {/* Top Header */}
      <header
        className={`relative z-20 shrink-0 border-b px-3 md:px-4 h-14 flex items-center justify-between gap-2 ${
          isKhaleej
            ? 'border-[#1e293b] bg-[#2d3b4e] text-white'
            : isClassic
              ? 'border-slate-800 bg-[#111318] text-white'
              : 'border-white/10 bg-slate-900'
        }`}
      >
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
              {getAvatarInitial(tenant.settings.chatTitle, 'س')}
            </div>
          )}

          <div className="min-w-0">
            <h1 className="truncate text-sm md:text-base font-extrabold text-white">
              {tenant.settings.chatTitle}
            </h1>
            {activeRoom ? (
              <div className="flex items-center gap-1.5 text-[11px] text-slate-300">
                <span className="truncate">#{activeRoom.name}</span>
                {activeRoom.isFrozen && (
                  <span className="inline-flex items-center gap-0.5 rounded bg-cyan-500/20 px-1.5 text-[10px] text-cyan-300">
                    <Snowflake className="h-2.5 w-2.5" />
                    مجمدة
                  </span>
                )}
              </div>
            ) : (
              <div className="flex items-center gap-1 text-[11px] text-amber-300 font-semibold">
                <span className="truncate">خارج الغرف (وضع التصفح الحر)</span>
              </div>
            )}
          </div>

          {/* Mobile 1-Tap Return to Chat button when browsing Members / Rooms / Events */}
          {(mobileTab !== 'chat' || centerTab !== 'chat') && (
            <button
              type="button"
              data-testid="mobile-back-to-chat-btn"
              onClick={() => {
                setMobileTab('chat');
                setCenterTab('chat');
                setWallOpen(false);
                setPmInboxOpen(false);
                setSettingsOpen(false);
              }}
              className="lg:hidden inline-flex items-center gap-1 rounded-xl bg-amber-500 px-2.5 py-1 text-[11px] font-extrabold text-slate-950 shadow shrink-0"
            >
              <MessageSquare className="h-3.5 w-3.5" />
              <span>الدردشة</span>
            </button>
          )}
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
          {/* 1-Tap Quick Status Pill (Available / Away / PM Closed) */}
          <button
            type="button"
            data-testid="quick-status-pill"
            disabled={quickStatusBusy}
            onClick={() => void handleCycleQuickStatus()}
            title="تبديل حالتك السريعة بضغطة واحدة (متاح / بعيد / إغلاق الخاص)"
            className={`inline-flex items-center gap-1.5 rounded-xl border px-2 py-1 text-[11px] font-bold transition disabled:opacity-60 ${
              viewer.pmDisabled
                ? 'border-rose-400/50 bg-rose-500/20 text-rose-200 hover:bg-rose-500/30'
                : viewer.isAway
                  ? 'border-amber-400/50 bg-amber-500/20 text-amber-200 hover:bg-amber-500/30'
                  : 'border-emerald-400/45 bg-emerald-500/15 text-emerald-200 hover:bg-emerald-500/25'
            }`}
          >
            <span
              className={`h-2 w-2 rounded-full ${
                viewer.pmDisabled
                  ? 'bg-rose-500'
                  : viewer.isAway
                    ? 'bg-amber-400'
                    : 'bg-emerald-400'
              }`}
            />
            <span className="hidden sm:inline">
              {viewer.pmDisabled ? 'مغلق الخاص' : viewer.isAway ? 'بعيد' : 'متاح'}
            </span>
          </button>

          {/* Mobile quick access to Events & Points Store */}
          <button
            type="button"
            data-testid="header-events-btn"
            onClick={() => {
              const nextEvents = centerTab !== 'events';
              setWallOpen(false);
              setPmInboxOpen(false);
              setSettingsOpen(false);
              setCenterTab(nextEvents ? 'events' : 'chat');
              setMobileTab(nextEvents ? 'events' : 'chat');
            }}
            className={`lg:hidden inline-flex items-center justify-center rounded-xl border p-2 transition ${
              centerTab === 'events'
                ? 'border-amber-400 bg-amber-500/25 text-amber-200'
                : 'border-white/10 bg-slate-950/60 text-amber-300 hover:bg-white/10'
            }`}
            title="الفعاليات ومتجر النقاط"
          >
            <Trophy className="h-4 w-4" />
          </button>

          <div className="hidden sm:flex items-center gap-1.5 rounded-xl border border-white/10 bg-slate-950/60 px-2.5 py-1 text-xs">
            {viewer.activeNameGiftSrc && (
              /* eslint-disable-next-line @next/next/no-img-element */
              <img
                src={viewer.activeNameGiftSrc}
                alt={viewer.activeNameGiftName || 'هدية'}
                className="h-4 w-4 shrink-0 object-contain"
              />
            )}
            <span
              className={`font-bold max-w-28 truncate ${getNickGradientClass(viewer.nickGradient)}`}
              style={viewer.nickGradient ? undefined : { color: viewer.nickColor }}
            >
              {viewer.decoratedNick}
            </span>
            {viewer.memberNumber && (
              <span className="font-mono text-[10px] font-bold text-amber-300/90">
                #{viewer.memberNumber}
              </span>
            )}
            {viewer.platformRole === 'super_admin' ? (
              <Crown className="h-3.5 w-3.5 text-amber-400" />
            ) : viewer.platformRole === 'support' ? (
              <Headphones className="h-3.5 w-3.5 text-cyan-400" />
            ) : null}
          </div>

          {(canAmbiance || canSpotlight) && activeRoom && (
            <button
              type="button"
              data-testid="room-effects-btn"
              onClick={() => {
                setEffectsError(null);
                setEffectsMenuOpen((v) => !v);
              }}
              className={`inline-flex items-center gap-1 rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
                effectsMenuOpen
                  ? 'border-purple-400 bg-purple-500/30 text-purple-100'
                  : 'border-purple-500/40 bg-purple-500/15 text-purple-200 hover:bg-purple-500/25'
              }`}
              title="مؤثرات الغرفة وأضواء الغرفة"
            >
              <Wand2 className="h-3.5 w-3.5" />
              <span className="hidden md:inline">المؤثرات</span>
            </button>
          )}

          {canHostRoomWatch && activeRoom && (
            <button
              type="button"
              data-testid="room-watch-party-btn"
              onClick={() =>
                setWatchLaunchRequest({
                  scopeType: 'room',
                  roomId: activeRoom.id,
                })
              }
              className="inline-flex items-center gap-1 rounded-xl border border-amber-400/45 bg-amber-500/15 px-2.5 py-1.5 text-xs font-bold text-amber-200 hover:bg-amber-500/25 transition"
              title="بدء جلسة مشاهدة واستماع مشتركة للغرفة"
            >
              <Tv className="h-3.5 w-3.5" />
              <span className="hidden md:inline">سينما الغرفة</span>
            </button>
          )}

          <button
            type="button"
            onClick={() => openOrToggleWall()}
            data-testid="header-wall-btn"
            className={`hidden lg:inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
              wallOpen || wallUnreadCount > 0
                ? 'border-amber-400/60 bg-amber-500/20 text-amber-300'
                : 'border-white/10 bg-slate-950/70 text-slate-200 hover:text-white'
            }`}
            title="الحائط"
          >
            <Sparkles className="h-3.5 w-3.5 text-amber-400" />
            <span>الحائط</span>
            {wallUnreadCount > 0 && (
              <span
                data-testid="header-wall-unread-badge"
                className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-950"
              >
                {wallUnreadCount}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={openPmInbox}
            data-testid="header-pm-btn"
            className={`relative hidden lg:inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-bold transition ${
              unreadPmCount > 0
                ? 'border-amber-400/70 bg-amber-500/20 text-amber-300'
                : 'border-white/10 bg-slate-950/70 text-slate-200 hover:text-white'
            }`}
            title="الرسائل الخاصة"
          >
            <MessageCircle className="h-3.5 w-3.5" />
            <span>خاص</span>
            {unreadPmCount > 0 && (
              <span
                data-testid="unread-pm-badge"
                className="rounded-full bg-amber-500 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-950"
              >
                {unreadPmCount}
              </span>
            )}
          </button>

          <Link
            href={`/c/${tenant.slug}/rules`}
            target="_blank"
            rel="noopener noreferrer"
            className="hidden sm:inline-flex items-center justify-center rounded-xl border border-white/10 bg-slate-950/70 p-2 text-slate-300 hover:text-white"
            title="قوانين الشات"
          >
            <BookOpen className="h-4 w-4" />
          </Link>

          {canAdminPanel && (
            <Link
              href={`/c/${tenant.slug}/admin`}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="admin-panel-link"
              className="inline-flex items-center gap-1 rounded-xl border border-indigo-500/40 bg-indigo-500/20 px-2.5 py-1.5 text-xs font-bold text-indigo-200 hover:bg-indigo-500/30"
            >
              <Shield className="h-3.5 w-3.5" />
              <span className="hidden md:inline">الإدارة</span>
            </Link>
          )}

          <button
            type="button"
            onClick={() => {
              setSettingsOpen(true);
              setWallOpen(false);
              setPmInboxOpen(false);
            }}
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

      {/* Auto-Update Banner (detects new production deploys for open cached tabs!) */}
      {updateAvailable && (
        <div
          data-testid="app-update-banner"
          className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-emerald-400/40 bg-gradient-to-l from-emerald-600/95 via-teal-600/95 to-emerald-700/95 px-4 py-2 text-xs text-white shadow"
        >
          <div className="flex items-center gap-2 min-w-0 font-extrabold">
            <Sparkles className="h-4 w-4 shrink-0 text-amber-300 animate-pulse" />
            <span className="truncate">
              يتوفر تحديث جديد لمنصة الشات بمزايا وتحسينات أحدث — حدّث الصفحة الآن بدون فقدان جلستك!
            </span>
          </div>
          <button
            type="button"
            data-testid="app-update-reload-btn"
            onClick={() => {
              isIntentionalUpdateReloadRef.current = true;
              try {
                window.sessionStorage.setItem(
                  `alsultan_app_update_reload_${tenant.slug}`,
                  initialData.sessionId
                );
              } catch {
                // ignore
              }
              window.location.reload();
            }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-amber-400 px-3 py-1 text-xs font-extrabold text-slate-950 shadow hover:bg-amber-300 transition"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            <span>تحديث الآن</span>
          </button>
        </div>
      )}

      {/* Announcement Ticker */}
      {visibleAnnouncement && (
        <div
          className={`shrink-0 flex items-center justify-between gap-3 border-b px-4 py-2 text-xs ${
            isClassic
              ? 'border-amber-300 bg-amber-50 text-amber-950 font-semibold'
              : 'border-amber-500/30 bg-amber-500/15 text-amber-100'
          }`}
        >
          <div className="flex items-center gap-2 min-w-0">
            <Megaphone
              className={`h-4 w-4 shrink-0 ${
                isClassic ? 'text-amber-600' : 'text-amber-400'
              }`}
            />
            <span
              className={`font-bold shrink-0 ${
                isClassic ? 'text-rose-700' : 'text-amber-300'
              }`}
            >
              {visibleAnnouncement.senderLabel}:
            </span>
            <span className="truncate">{visibleAnnouncement.message}</span>
          </div>
          <button
            type="button"
            onClick={() => setDismissedAnnouncementId(visibleAnnouncement.id)}
            className={
              isClassic
                ? 'text-amber-800 hover:text-slate-950 shrink-0'
                : 'text-amber-300 hover:text-white shrink-0'
            }
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* System Toast */}
      {systemToast && (
        <div className="shrink-0 bg-slate-950/90 px-4 py-1.5 border-b border-white/10">
          <div className="flex items-center justify-between text-xs text-emerald-300">
            <span>{systemToast}</span>
            <button type="button" onClick={() => setSystemToast(null)}>
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Middle Workspace Area: 3-Column Grid + Slide-Over Drawers strictly ABOVE Bottom Tab Bar */}
      <div className="relative flex-1 min-h-0 overflow-hidden">
        <div className="flex h-full min-h-0 flex-col lg:grid lg:grid-cols-[260px_minmax(0,1fr)_280px] xl:grid-cols-[280px_minmax(0,1fr)_310px]">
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
            activeCenterTab={wallOpen ? 'wall' : centerTab}
            wallUnreadCount={wallUnreadCount}
            sidebarBanners={sidebarBanners}
            primaryColor={tenant.settings.primaryColor}
            isClassic={isClassic}
            isKhaleej={isKhaleej}
            onSelectCenterTab={(tab) => {
              if (tab === 'wall') {
                openOrToggleWall(true);
                return;
              }
              setWallOpen(false);
              setCenterTab(tab);
              setMobileTab(tab);
            }}
            onJoinRoom={async (id, pwd) => {
              const res = await handleJoinRoom(id, pwd);
              if (res.ok) {
                setWallOpen(false);
                setCenterTab('chat');
                setMobileTab('chat');
              }
              return res;
            }}
            onRoomCreated={() => runSync()}
          />
        </div>

        {/* Center: Chat / Events (Wall & PM Inbox slide cleanly over the chat!) */}
        <main
          className={`${
            mobileTab === 'rooms' || mobileTab === 'members' ? 'hidden' : 'flex flex-1'
          } lg:flex lg:flex-none min-h-0 flex-col ${
            isKhaleej ? 'bg-[#f4f6f9]' : isClassic ? 'bg-white' : 'bg-slate-950'
          }`}
        >
          <div
            className={
              centerTab === 'chat'
                ? 'flex flex-1 min-h-0 flex-col'
                : 'hidden'
            }
          >
              <StoriesBar
                slug={tenant.slug}
                viewer={viewer}
                isClassic={isLightTheme}
              />

              {/* Collapsible Mobile Mic Bar Toggle (Maximizes Phone Chat Reading Area!) */}
              {activeRoom && activeRoom.voiceEnabled && (
                <div
                  className={`lg:hidden flex items-center justify-between border-b px-3 py-1 text-[11px] ${
                    isLightTheme
                      ? 'border-slate-200 bg-slate-50 text-slate-700'
                      : 'border-white/10 bg-slate-900/80 text-slate-300'
                  }`}
                >
                  <span className="inline-flex items-center gap-1.5 font-bold">
                    <Mic className="h-3.5 w-3.5 text-rose-500" />
                    <span>
                      المايكات الصوتية ({mics.filter((m) => m.holderMemberId !== null).length}/{mics.length})
                    </span>
                  </span>
                  <button
                    type="button"
                    data-testid="mobile-mics-toggle-btn"
                    onClick={() => setMobileMicsCollapsed((v) => !v)}
                    className={`inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-[10px] font-extrabold transition ${
                      isLightTheme
                        ? 'bg-slate-200 text-slate-800 hover:bg-slate-300'
                        : 'bg-slate-800 text-amber-300 hover:bg-slate-700'
                    }`}
                  >
                    {mobileMicsCollapsed ? (
                      <>
                        <span>إظهار المايكات</span>
                        <ChevronDown className="h-3 w-3" />
                      </>
                    ) : (
                      <>
                        <span>إخفاء المايكات</span>
                        <ChevronUp className="h-3 w-3" />
                      </>
                    )}
                  </button>
                </div>
              )}

              <div className={mobileMicsCollapsed ? 'hidden lg:block' : 'block'}>
                <RoomMicStage
                  slug={tenant.slug}
                  viewer={viewer}
                  room={activeRoom}
                  mics={mics}
                  roomOccupants={onlineMembers}
                  incomingMicSignals={signals}
                  isClassic={isLightTheme}
                  canHostWatchParty={canHostRoomWatch}
                  activeRoomWatchSession={activeRoomWatchSession}
                  onOpenWatchParty={() => {
                    if (!activeRoom) return;
                    setWatchLaunchRequest({
                      scopeType: 'room',
                      roomId: activeRoom.id,
                    });
                  }}
                  onFocusWatchParty={(sessionId) =>
                    setFocusWatchSignal({ id: sessionId, nonce: Date.now() })
                  }
                  onMicsUpdated={setMics}
                  onRefreshMics={() => runSync()}
                />
              </div>
              <RoomEffectsOverlay
                ambianceEffect={activeRoom?.ambianceEffect}
                spotlightText={activeRoom?.spotlightText}
                canClearSpotlight={canSpotlight}
                onClearSpotlight={() =>
                  void triggerRoomEffect({ type: 'spotlight', text: null })
                }
              />

              {/* Split-Top Docked Private Chat Window above live chat feed (Screenshot 5 style) */}
              {dockedPmPeerId !== null && (
                <PrivateChatDockedWindow
                  slug={tenant.slug}
                  viewer={viewer}
                  peerId={dockedPmPeerId}
                  peerMember={dockedPmMember}
                  privateMessages={privateMessages}
                  primaryColor={tenant.settings.primaryColor}
                  isClassic={isClassic}
                  smileys={smileys}
                  onClose={() => setDockedPmPeerId(null)}
                  onStartCall={(target, mode) => setOutgoingCall({ target, mode })}
                  onStartWatchParty={(peerId, peerName) =>
                    setWatchLaunchRequest({
                      scopeType: 'pm',
                      peerMemberId: peerId,
                      peerName,
                    })
                  }
                  onMemberClick={handleMemberClickById}
                  onMarkRead={markPmRead}
                  onPmSent={() => runSync()}
                />
              )}

              <ChatFeed
                slug={tenant.slug}
                chatTitle={tenant.settings.chatTitle}
                chatLogoMediaId={tenant.logoMediaId}
                primaryColor={tenant.settings.primaryColor}
                isClassic={isClassic}
                isKhaleej={isKhaleej}
                isRoomless={activeRoomId === null}
                tapToRevealMedia={tapToRevealMedia}
                viewerFontSize={chatFontSize}
                viewerFontFamily={chatFontFamily}
                smileys={smileys}
                rooms={rooms}
                tenantWelcomeMessage={tenant.settings.welcomeMessage}
                roomWelcomeMessage={activeRoom?.welcomeMessage ?? null}
                showGlobalWelcome={!hasSwitchedRoom}
                viewer={viewer}
                messages={messages}
                onlineMembers={onlineMembers}
                onReplyMessage={setReplyTo}
                onReactMessage={handleReactMessage}
                onDeleteMessage={handleDeleteMessage}
                onMemberClick={handleMemberClickById}
                onJoinRoom={(rid) => {
                  void handleJoinRoom(rid).then((r) => {
                    if (r.ok) {
                      setCenterTab('chat');
                      setMobileTab('chat');
                    }
                  });
                }}
                onOpenRoomsList={() => {
                  setMobileTab('rooms');
                  setCenterTab('chat');
                }}
              />
              <ChatComposer
                slug={tenant.slug}
                viewer={viewer}
                activeRoom={activeRoom}
                replyTo={replyTo}
                primaryColor={tenant.settings.primaryColor}
                isClassic={isClassic}
                isKhaleej={isKhaleej}
                smileys={smileys}
                insertTextSignal={insertTextSignal}
                onLeaveRoom={handleLeaveRoom}
                onOpenRoomsList={() => {
                  setMobileTab('rooms');
                  setCenterTab('chat');
                }}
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

          {centerTab === 'events' && (
            <div className="flex-1 overflow-y-auto p-3 sm:p-4 lg:p-6 space-y-4">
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
            activeRoomId={activeRoomId}
            unreadPmCount={unreadPmCount}
            isClassic={isClassic}
            isKhaleej={isKhaleej}
            onSelectMember={setSelectedMember}
            onOpenPmDrawer={openPmInbox}
          />
        </div>
        </div>

        {/* Slide-Over Wall Drawer (stays strictly above mobile tab bar & keyboard!) */}
        {wallOpen && (
          <div
            onClick={() => setWallOpen(false)}
            className="absolute inset-0 z-30 flex justify-end bg-black/35"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              className="h-full w-[90%] sm:w-[440px] md:w-[500px] shadow-2xl"
            >
              {slots?.wallTabSlot ?? (
                <WallPanel
                  slug={tenant.slug}
                  viewer={viewer}
                  primaryColor={tenant.settings.primaryColor}
                  variant="drawer"
                  isClassic={isLightTheme}
                  smileys={smileys}
                  onClose={() => setWallOpen(false)}
                  onRefreshSync={() => runSync()}
                />
              )}
            </div>
          </div>
        )}

        {/* PM Inbox Slide-Over Drawer (stays strictly above mobile tab bar & keyboard!) */}
        {pmInboxOpen && (
          <PrivateMessagesDrawer
            slug={tenant.slug}
            viewer={viewer}
            members={onlineMembers}
            privateMessages={privateMessages}
            activePeerId={dockedPmPeerId}
            primaryColor={tenant.settings.primaryColor}
            isClassic={isClassic}
            hiddenPeerIds={hiddenPmPeerIds}
            onSelectPeer={(peerId) => openPmWithPeer(peerId)}
            onDismissPeer={(peerId) => {
              setHiddenPmPeerIds((prev) => Array.from(new Set([...prev, peerId])));
              if (dockedPmPeerId === peerId) {
                setDockedPmPeerId(null);
              }
              markPmRead(peerId);
            }}
            onMarkRead={markPmRead}
            onClose={() => setPmInboxOpen(false)}
          />
        )}

        {/* Settings Drawer (stays strictly above mobile tab bar & keyboard!) */}
        {settingsOpen && (
          <SettingsDrawer
            slug={tenant.slug}
            viewer={viewer}
            activeRoomId={activeRoomId}
            primaryColor={tenant.settings.primaryColor}
            isClassic={isClassic}
            isKhaleej={isKhaleej}
            styleOverride={styleOverride}
            onChangeStyleOverride={handleChangeStyleOverride}
            fontFamily={chatFontFamily}
            fontSize={chatFontSize}
            uiZoom={uiZoom}
            tapToRevealMedia={tapToRevealMedia}
            onChangeFontFamily={handleChangeFontFamily}
            onChangeFontSize={handleChangeFontSize}
            onChangeUiZoom={handleChangeUiZoom}
            onChangeTapToRevealMedia={handleChangeTapToRevealMedia}
            onOpenStore={() => {
              setCenterTab('events');
              setMobileTab('events');
              setWallOpen(false);
              setPmInboxOpen(false);
            }}
            onClose={() => setSettingsOpen(false)}
            onRefreshSync={() => runSync()}
            onLogout={handleLogout}
          />
        )}
      </div>

      {/* Modern Glassy 5-Button Mobile Bottom Nav (Clear, Spacious, Zero-Overlap) */}
      <nav
        aria-label="التنقل السفلي"
        data-testid="mobile-bottom-nav"
        className={`relative z-40 lg:hidden shrink-0 grid grid-cols-5 border-t backdrop-blur-md pb-[env(safe-area-inset-bottom)] text-[11px] ${
          isKhaleej
            ? 'border-[#1e293b] bg-[#2d3b4e]/95 text-white'
            : isClassic
              ? 'border-slate-800 bg-[#0e1015]/95 text-white'
              : 'border-white/10 bg-slate-900/95 text-slate-200'
        }`}
      >
        {(
          [
            { key: 'members', label: 'المتواجدين', icon: Users },
            { key: 'pm', label: 'خاص', icon: MessageCircle },
            { key: 'rooms', label: 'الغرف', icon: DoorOpen },
            { key: 'wall', label: 'الحائط', icon: Sparkles },
            { key: 'settings', label: 'الضبط', icon: Settings },
          ] as const
        ).map((item) => {
          const Icon = item.icon;
          const active =
            (item.key === 'wall' && wallOpen) ||
            (item.key === 'pm' && pmInboxOpen) ||
            (item.key === 'settings' && settingsOpen) ||
            (!wallOpen && !pmInboxOpen && !settingsOpen && mobileTab === item.key);
          const showPmBadge = item.key === 'pm' && unreadPmCount > 0;
          const showWallBadge = item.key === 'wall' && wallUnreadCount > 0 && !wallOpen;
          const showOnlineCount = item.key === 'members';
          return (
            <button
              key={item.key}
              type="button"
              data-testid={`mobile-nav-${item.key}`}
              onClick={() => {
                if (item.key === 'wall') {
                  openOrToggleWall();
                  return;
                }
                if (item.key === 'pm') {
                  if (pmInboxOpen) {
                    setPmInboxOpen(false);
                  } else {
                    openPmInbox();
                  }
                  return;
                }
                if (item.key === 'settings') {
                  setSettingsOpen((v) => !v);
                  setWallOpen(false);
                  setPmInboxOpen(false);
                  return;
                }
                setWallOpen(false);
                setPmInboxOpen(false);
                setSettingsOpen(false);
                // Tapping active Members or Rooms tab toggles cleanly back to Chat Feed!
                if (mobileTab === item.key) {
                  setMobileTab('chat');
                  setCenterTab('chat');
                } else {
                  setMobileTab(item.key);
                }
              }}
              className={`relative flex flex-col items-center justify-center gap-0.5 py-2 transition ${
                active
                  ? 'text-amber-300 font-extrabold bg-white/10'
                  : showPmBadge || showWallBadge
                    ? 'text-amber-400 font-extrabold'
                    : 'text-slate-200/85 hover:text-white'
              }`}
            >
              <div className="relative">
                <Icon className="h-4 w-4" />
                {showOnlineCount && (
                  <span
                    data-testid="mobile-online-count-badge"
                    className="absolute -top-1.5 -left-3 rounded-full bg-emerald-500 px-1.5 text-[9px] font-extrabold text-white"
                  >
                    {onlineMembers.length}
                  </span>
                )}
                {showPmBadge && (
                  <span
                    data-testid="mobile-unread-pm-badge"
                    className="absolute -top-1.5 -left-2.5 rounded-full bg-rose-500 px-1.5 text-[9px] font-extrabold text-white"
                  >
                    {unreadPmCount}
                  </span>
                )}
                {showWallBadge && (
                  <span
                    data-testid="mobile-unread-wall-badge"
                    className="absolute -top-1.5 -left-2.5 rounded-full bg-amber-500 px-1.5 text-[9px] font-extrabold text-slate-950"
                  >
                    {wallUnreadCount}
                  </span>
                )}
              </div>
              <span className="truncate max-w-full px-0.5 text-[10px] font-bold">
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>

      {/* Prominent Live Alert & Like Popup Cards (Screenshots 7 & 8) */}
      {alerts.length > 0 && (
        <div
          data-testid="live-alerts-popup-stack"
          className="fixed top-16 sm:top-20 left-1/2 -translate-x-1/2 z-[75] w-[92%] max-w-sm space-y-2.5 pointer-events-none"
        >
          {alerts.slice(-3).map((a) => {
            const sender = a.fromMemberId
              ? onlineMembers.find((m) => m.id === a.fromMemberId)
              : null;
            const senderName =
              a.fromNickname || sender?.decoratedNick || 'الإدارة';
            const senderAvatar =
              a.fromAvatarMediaId ?? sender?.avatarMediaId ?? null;
            const isLikeAlert = a.message.includes('حصلت على إعجاب');
            return (
              <div
                key={a.id}
                data-testid={`alert-popup-${a.id}`}
                className={`pointer-events-auto rounded-xl border-2 bg-white text-slate-900 shadow-2xl overflow-hidden ${
                  a.isOfficialWarning
                    ? 'border-rose-600'
                    : isLikeAlert
                      ? 'border-rose-400'
                      : 'border-slate-900'
                }`}
              >
                {/* Top centered dark pill matching Screenshot 7 & 8 */}
                <div className="flex items-center justify-between px-3 pt-2 pb-1">
                  <span className="text-[10px] font-bold text-slate-400">
                    #{a.id}
                  </span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-md px-3.5 py-1 text-xs font-extrabold text-white shadow-sm ${
                      a.isOfficialWarning
                        ? 'bg-rose-600'
                        : isLikeAlert
                          ? 'bg-rose-500'
                          : 'bg-[#111318]'
                    }`}
                  >
                    {isLikeAlert ? (
                      <Heart className="h-3.5 w-3.5 fill-current" />
                    ) : (
                      <Bell className="h-3.5 w-3.5" />
                    )}
                    <span>
                      {a.isOfficialWarning
                        ? 'تحذير إداري'
                        : isLikeAlert
                          ? 'تنبيه إعجاب'
                          : 'تنبيه'}
                    </span>
                  </span>
                  <button
                    type="button"
                    onClick={() => dismissAlert(a.id)}
                    aria-label="إغلاق التنبيه"
                    className="rounded-md p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>

                {/* Body: Sender avatar + bold nickname + message */}
                <div className="flex items-start gap-2.5 px-3.5 py-2.5">
                  {senderAvatar ? (
                    <img
                      src={`/api/t/${tenant.slug}/media/${senderAvatar}`}
                      alt={senderName}
                      className="h-11 w-11 shrink-0 rounded-lg object-cover border border-slate-300"
                    />
                  ) : (
                    <div
                      className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-sm font-extrabold text-white ${
                        isLikeAlert ? 'bg-rose-500' : 'bg-[#111318]'
                      }`}
                    >
                      {getAvatarInitial(senderName)}
                    </div>
                  )}
                  <div className="min-w-0 flex-1">
                    <p className="text-xs font-extrabold text-slate-900 truncate">
                      {senderName}
                    </p>
                    <p className="mt-1 whitespace-pre-wrap break-words text-sm font-bold leading-snug text-slate-800">
                      {a.message}
                    </p>
                  </div>
                </div>

                {/* Quick footer actions */}
                <div className="flex items-center justify-end gap-1.5 border-t border-slate-200 bg-slate-50 px-3 py-1.5">
                  {a.fromMemberId && a.fromMemberId !== viewer.memberId && (
                    <button
                      type="button"
                      onClick={() => {
                        const targetId = a.fromMemberId!;
                        dismissAlert(a.id);
                        openPmWithPeer(targetId);
                      }}
                      className="rounded-md border border-slate-300 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-100"
                    >
                      رد خاص
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => dismissAlert(a.id)}
                    className="rounded-md bg-[#111318] px-3 py-1 text-[11px] font-bold text-white hover:bg-slate-800"
                  >
                    حسناً
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Member Click Context Menu */}
      {resolvedSelectedMember && (
        <MemberContextMenu
          slug={tenant.slug}
          viewer={viewer}
          target={resolvedSelectedMember}
          rooms={rooms}
          ranks={initialData.ranks}
          gifts={initialData.gifts}
          nameGifts={nameGifts}
          ignoredIds={ignoredIds}
          onQuickMention={(target) => {
            setInsertTextSignal({
              text: `@${target.nickname}${target.memberNumber ? ` (#${target.memberNumber})` : ''} `,
              nonce: Date.now(),
            });
            setWallOpen(false);
            setPmInboxOpen(false);
            setSettingsOpen(false);
            setCenterTab('chat');
            setMobileTab('chat');
          }}
          onJoinRoom={(rid) => {
            void handleJoinRoom(rid).then((r) => {
              if (r.ok) {
                setWallOpen(false);
                setPmInboxOpen(false);
                setSettingsOpen(false);
                setCenterTab('chat');
                setMobileTab('chat');
              }
            });
          }}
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
            openPmWithPeer(target.id);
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
          onDone={handleGiftToastDone}
        />
      )}

      {/* Room Effects & Spotlight Modal (top-level z-[80] — never trapped behind header/rooms/chat!) */}
      {effectsMenuOpen && (canAmbiance || canSpotlight) && activeRoom && (
        <div
          onClick={() => setEffectsMenuOpen(false)}
          data-testid="room-effects-modal"
          className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl border border-purple-400/40 bg-slate-900 p-5 text-white shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-3">
              <div className="flex items-center gap-2">
                <Wand2 className="h-4 w-4 text-purple-400" />
                <h3 className="text-sm font-extrabold text-white">
                  مؤثرات وأضواء الغرفة (#{activeRoom.name})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEffectsMenuOpen(false)}
                className="rounded-lg p-1 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {effectsError && (
              <div className="rounded-xl border border-rose-500/40 bg-rose-950/70 px-3 py-2 text-xs text-rose-200">
                {effectsError}
              </div>
            )}

            {canAmbiance && (
              <div className="space-y-2">
                <div className="text-xs font-extrabold text-purple-300">
                  ✨ المؤثرات الجوية للغرفة
                </div>
                <div className="grid grid-cols-3 gap-2 text-xs">
                  {(
                    [
                      { id: 'snow', label: '❄️ ثلج' },
                      { id: 'roses', label: '🌹 ورد' },
                      { id: 'stars', label: '✨ نجوم' },
                      { id: 'confetti', label: '🎉 احتفال' },
                      { id: 'night', label: '🌙 ليلي' },
                      { id: 'none', label: 'إيقاف' },
                    ] as const
                  ).map((eff) => (
                    <button
                      key={eff.id}
                      type="button"
                      disabled={effectsBusy}
                      onClick={() =>
                        void triggerRoomEffect({ type: 'ambiance', effect: eff.id })
                      }
                      className={`rounded-xl border px-2.5 py-2 font-bold transition disabled:opacity-50 ${
                        (activeRoom.ambianceEffect ?? 'none') === eff.id
                          ? 'border-amber-400 bg-amber-500/25 text-amber-200 shadow'
                          : 'border-white/10 bg-slate-800 text-slate-200 hover:bg-slate-700'
                      }`}
                    >
                      {eff.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {canSpotlight && (
              <div className="space-y-2.5 border-t border-white/10 pt-3">
                <div className="text-xs font-extrabold text-amber-300">
                  👑 أضواء الغرفة والتصفيق الجماعي
                </div>
                <div className="flex gap-2">
                  <input
                    type="text"
                    maxLength={220}
                    value={spotlightDraft}
                    onChange={(e) => setSpotlightDraft(e.target.value)}
                    placeholder="اكتب رسالة الأضواء لتثبيتها أعلى الغرفة..."
                    className="flex-1 min-w-0 rounded-xl border border-white/15 bg-slate-950 px-3 py-2 text-xs text-white focus:border-amber-400 focus:outline-none"
                  />
                  <button
                    type="button"
                    disabled={effectsBusy}
                    onClick={() =>
                      void triggerRoomEffect({
                        type: 'spotlight',
                        text: spotlightDraft.trim() || null,
                      })
                    }
                    className="rounded-xl bg-amber-500 px-3.5 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                  >
                    تثبيت
                  </button>
                </div>
                {activeRoom.spotlightText && (
                  <button
                    type="button"
                    disabled={effectsBusy}
                    onClick={() =>
                      void triggerRoomEffect({ type: 'spotlight', text: null })
                    }
                    className="w-full rounded-xl border border-rose-500/40 bg-rose-500/15 py-1.5 text-xs font-bold text-rose-300 hover:bg-rose-500/25"
                  >
                    إزالة رسالة الأضواء المثبتة حالياً
                  </button>
                )}
                <button
                  type="button"
                  disabled={effectsBusy}
                  onClick={() => void triggerRoomEffect({ type: 'applause' })}
                  className="w-full rounded-xl border border-amber-400/50 bg-gradient-to-l from-amber-500/25 to-rose-500/25 py-2.5 text-xs font-extrabold text-amber-200 hover:from-amber-500/35 hover:to-rose-500/35 disabled:opacity-50"
                >
                  👏🔥👑 إطلاق تصفيق جماعي للغرفة!
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* 1-on-1 WebRTC Audio/Video Call Modal */}
      <WebRtcCallModal
        slug={tenant.slug}
        selfMemberId={viewer.memberId}
        incomingSignals={signals}
        outgoingRequest={outgoingCall}
        onClearOutgoing={() => setOutgoingCall(null)}
      />

      {/* Synced Watch & Listen Party (Public Room + Private Chat) */}
      <WatchPartyWidget
        slug={tenant.slug}
        viewer={viewer}
        activeRoomId={activeRoomId}
        onlineMembers={onlineMembers}
        roomMessages={messages}
        activeRoomMics={mics}
        activeWatchSessions={activeWatchSessions}
        incomingSignals={signals}
        launchRequest={watchLaunchRequest}
        focusSessionSignal={focusWatchSignal}
        onCloseLaunch={() => setWatchLaunchRequest(null)}
        onOpenSwapVideo={(session) =>
          setWatchLaunchRequest({
            scopeType: session.scopeType,
            roomId: session.roomId,
            peerMemberId: session.peerMemberId,
            replaceSessionId: session.id,
          })
        }
        onSendQuickRoomMessage={async (text) => {
          await handleSendMessage({ content: text, kind: 'text' });
        }}
        onRefreshSync={() => runSync()}
        onToast={(msg) => setSystemToast(msg)}
      />

      {/* Disconnected / Offline Overlay -> redirects to login page upon reconnect */}
      {disconnectedState !== 'none' && (
        <div
          data-testid="disconnected-overlay"
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/90 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-sm rounded-2xl border border-rose-500/40 bg-slate-900 p-6 text-center text-white shadow-2xl space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-rose-500/20 text-rose-400">
              <LogOut className="h-6 w-6" />
            </div>
            <h3 className="text-base font-extrabold">
              {disconnectedState === 'reloading'
                ? 'تمت استعادة الاتصال — جاري التحويل...'
                : 'انقطع الاتصال بالإنترنت'}
            </h3>
            <p className="text-xs leading-relaxed text-slate-300">
              {disconnectedState === 'reloading'
                ? 'جاري تسجيل خروجك وتحويلك تلقائياً إلى صفحة تسجيل الدخول.'
                : 'تم تسجيل خروجك من الشات تلقائياً بسبب انقطاع الاتصال. عند عودة الإنترنت سيتم تحويلك لصفحة تسجيل الدخول.'}
            </p>
            <button
              type="button"
              onClick={handleLogout}
              className="w-full rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition"
            >
              العودة إلى صفحة تسجيل الدخول
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

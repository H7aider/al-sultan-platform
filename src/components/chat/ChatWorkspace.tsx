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
  Crown,
  DoorOpen,
  Eraser,
  Headphones,
  Heart,
  LogOut,
  Megaphone,
  MessageCircle,
  MessageSquare,
  RefreshCw,
  Settings,
  Shield,
  Snowflake,
  Sparkles,
  Timer,
  Trophy,
  Tv,
  Users,
  Volume2,
  VolumeX,
  Wand2,
  WifiOff,
  X,
} from 'lucide-react';
import {
  activateBackgroundAudioSession,
  deactivateBackgroundAudioSession,
  releaseScreenWakeLock,
  requestScreenWakeLock,
} from '@/lib/background-audio';
import { playChatNotificationSound } from '@/lib/chat-sounds';
import { startResilientTicker } from '@/lib/heartbeat-worker';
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
  const [ultraCompact, setUltraCompact] = useState<boolean>(false);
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
  const [reconnectState, setReconnectState] = useState<'connected' | 'reconnecting' | 'expired'>('connected');
  const [reconnectSecondsLeft, setReconnectSecondsLeft] = useState<number>(300);
  const [reconnectAttempt, setReconnectAttempt] = useState<number>(0);
  const [keepScreenAwake, setKeepScreenAwake] = useState<boolean>(false);
  const [soundsMuted, setSoundsMuted] = useState<boolean>(false);
  const [quickModBusy, setQuickModBusy] = useState<boolean>(false);
  const [clearConfirmPending, setClearConfirmPending] = useState<boolean>(false);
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
          saved === 'royal-dark' ||
          saved === 'royal-gold' ||
          saved === 'rose-banoota' ||
          saved === 'tech-blue' ||
          saved === 'emerald-night'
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

  const effectiveThemePreset =
    styleOverride === 'auto' ? tenant.settings.themePreset : styleOverride;

  const isKhaleej = effectiveThemePreset === 'khaleej-classic';

  const isClassic =
    effectiveThemePreset === 'classic-banoota' ||
    effectiveThemePreset === 'light-classic';

  const isLightTheme = isClassic || isKhaleej;

  const darkThemeShellClass =
    effectiveThemePreset === 'royal-gold'
      ? 'bg-[#120e06] text-amber-50'
      : effectiveThemePreset === 'rose-banoota'
        ? 'bg-[#160814] text-pink-50'
        : effectiveThemePreset === 'tech-blue'
          ? 'bg-[#06111f] text-sky-50'
          : effectiveThemePreset === 'emerald-night'
            ? 'bg-[#051410] text-emerald-50'
            : effectiveThemePreset === 'royal-dark'
              ? 'bg-[#090812] text-slate-100'
              : 'bg-slate-950 text-slate-100';

  const darkThemeHeaderClass =
    effectiveThemePreset === 'royal-gold'
      ? 'border-amber-500/25 bg-[#1b1408] text-amber-50'
      : effectiveThemePreset === 'rose-banoota'
        ? 'border-pink-500/25 bg-[#230c1f] text-pink-50'
        : effectiveThemePreset === 'tech-blue'
          ? 'border-sky-500/25 bg-[#0a1b30] text-sky-50'
          : effectiveThemePreset === 'emerald-night'
            ? 'border-emerald-500/25 bg-[#09211a] text-emerald-50'
            : effectiveThemePreset === 'royal-dark'
              ? 'border-purple-500/25 bg-[#120f24] text-white'
              : 'border-white/10 bg-slate-900 text-white';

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
  const disconnectedSinceRef = useRef<number | null>(null);
  const hiddenSinceRef = useRef<number | null>(null);
  const autoAwaySentRef = useRef<boolean>(false);
  const soundsMutedRef = useRef<boolean>(false);
  const drawerTouchStartXRef = useRef<number | null>(null);
  const syncEpochRef = useRef<number>(0);
  const workspaceRootRef = useRef<HTMLDivElement | null>(null);
  const pendingSyncOptsRef = useRef<{
    forceRoomId?: number | null;
    resetMessages?: boolean;
    autoAway?: '1' | '0';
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
        if ([85, 90, 100, 110, 120].includes(parsedZoom)) {
          window.setTimeout(() => setUiZoom(parsedZoom), 0);
        }
      }
      const savedUltraCompact = window.localStorage.getItem(`alsultan_ultra_compact_${tenant.slug}`);
      if (savedUltraCompact === '1') {
        window.setTimeout(() => setUltraCompact(true), 0);
      }
      const savedTapMedia = window.localStorage.getItem(`alsultan_tap_media_${tenant.slug}`);
      if (savedTapMedia === '1') {
        window.setTimeout(() => setTapToRevealMedia(true), 0);
      }
      const savedWakeLock = window.localStorage.getItem(`alsultan_wakelock_${tenant.slug}`);
      if (savedWakeLock === '1') {
        window.setTimeout(() => setKeepScreenAwake(true), 0);
      }
      const savedSoundsMuted = window.localStorage.getItem(`alsultan_sounds_muted_${tenant.slug}`);
      if (savedSoundsMuted === '1') {
        soundsMutedRef.current = true;
        window.setTimeout(() => setSoundsMuted(true), 0);
      }
    } catch {
      // ignore storage errors
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenant.slug]);

  const handleChangeKeepScreenAwake = useCallback(
    (enabled: boolean) => {
      setKeepScreenAwake(enabled);
      try {
        window.localStorage.setItem(`alsultan_wakelock_${tenant.slug}`, enabled ? '1' : '0');
      } catch {
        // ignore
      }
      if (enabled) {
        void requestScreenWakeLock();
      } else {
        void releaseScreenWakeLock();
      }
    },
    [tenant.slug]
  );

  const handleChangeSoundsMuted = useCallback(
    (muted: boolean) => {
      soundsMutedRef.current = muted;
      setSoundsMuted(muted);
      try {
        window.localStorage.setItem(`alsultan_sounds_muted_${tenant.slug}`, muted ? '1' : '0');
      } catch {
        // ignore
      }
    },
    [tenant.slug]
  );

  const handleChangeUiZoom = useCallback(
    (zoomPct: number) => {
      const safe = [85, 90, 100, 110, 120].includes(zoomPct) ? zoomPct : 100;
      setUiZoom(safe);
      try {
        window.localStorage.setItem(`alsultan_ui_zoom_${tenant.slug}`, String(safe));
      } catch {
        // ignore
      }
    },
    [tenant.slug]
  );

  const handleChangeUltraCompact = useCallback(
    (enabled: boolean) => {
      setUltraCompact(enabled);
      try {
        window.localStorage.setItem(`alsultan_ultra_compact_${tenant.slug}`, enabled ? '1' : '0');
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

  // Root rem UI Zoom scaling (85% - 120%): scales all Tailwind rem UI elements
  // proportionally across Chrome/Safari/Firefox while keeping h-[100dvh], fixed drawers,
  // and mobile visualViewport 100% flush with ZERO blank bottom space!
  useEffect(() => {
    const html = document.documentElement;
    if (uiZoom === 100) {
      html.style.fontSize = '';
    } else {
      html.style.fontSize = `${((16 * uiZoom) / 100).toFixed(2)}px`;
    }
    return () => {
      html.style.fontSize = '';
    };
  }, [uiZoom]);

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
  const canFreezeRoom =
    viewer.platformRole === 'super_admin' ||
    hasPermission(viewerActor, 'FREEZE_ROOM') ||
    hasPermission(viewerActor, 'MANAGE_ROOMS');
  const canClearRoom =
    viewer.platformRole === 'super_admin' ||
    hasPermission(viewerActor, 'DELETE_MESSAGES') ||
    hasPermission(viewerActor, 'MANAGE_ROOMS') ||
    hasPermission(viewerActor, 'FREEZE_ROOM');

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
    async (opts?: { forceRoomId?: number | null; resetMessages?: boolean; autoAway?: '1' | '0' }) => {
      if (ejectedRef.current) {
        return;
      }
      if (syncInFlightRef.current) {
        if (opts?.forceRoomId !== undefined || opts?.resetMessages || opts?.autoAway !== undefined) {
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
        if (opts?.autoAway === '1' || opts?.autoAway === '0') {
          qs.set('autoAway', opts.autoAway);
        }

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
        const wasReconnecting = disconnectedSinceRef.current !== null;
        networkFailCountRef.current = 0;
        if (wasReconnecting) {
          disconnectedSinceRef.current = null;
          setReconnectState('connected');
          setReconnectSecondsLeft(300);
          setReconnectAttempt(0);
          setSystemToast('✅ تمت استعادة الاتصال تلقائياً بنجاح!');
        }

        const data = (await res.json()) as {
          appVersion?: string;
          self: SerializableViewer;
          onlineMembers: ChatMemberDTO[];
          ignoredIds: number[];
          rooms: ChatRoomDTO[];
          activeRoomState: { room: ChatRoomDTO | null; mics: RoomMicDTO[] };
          messages: ChatMessageDTO[];
          recentReactions?: Array<{
            id: number;
            reactionsJson: Record<string, number[]> | null;
          }>;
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
          const clearedWatermark = Number(
            data.activeRoomState?.room?.clearedBeforeMessageId ?? 0
          );
          if (opts?.resetMessages) {
            const capped = data.messages
              .filter((m) => m.id > clearedWatermark)
              .slice(-50);
            setMessages(capped);
            afterMessageIdRef.current =
              capped.length > 0 ? capped[capped.length - 1].id : 0;
            lastCelebratedGiftIdRef.current = Math.max(
              lastCelebratedGiftIdRef.current,
              afterMessageIdRef.current
            );
          } else {
            const reactionsPatchMap = new Map<number, Record<string, number[]> | null>(
              (data.recentReactions ?? []).map((r) => [r.id, r.reactionsJson ?? null])
            );
            if (clearedWatermark > 0 || data.messages.length > 0 || reactionsPatchMap.size > 0) {
              setMessages((prev) => {
                const base =
                  clearedWatermark > 0
                    ? prev.filter(
                        (m) => m.roomId !== serverRoomId || m.id > clearedWatermark
                      )
                    : prev;
                const map = new Map(base.map((m) => [m.id, m]));
                for (const m of data.messages) {
                  if (clearedWatermark > 0 && m.roomId === serverRoomId && m.id <= clearedWatermark) {
                    continue;
                  }
                  map.set(m.id, m);
                }
                if (reactionsPatchMap.size > 0) {
                  for (const [msgId, rJson] of reactionsPatchMap.entries()) {
                    const existing = map.get(msgId);
                    if (existing) {
                      map.set(msgId, { ...existing, reactionsJson: rJson });
                    }
                  }
                }
                const next = Array.from(map.values());
                next.sort((a, b) => a.id - b.id);
                return next.slice(-50);
              });
            }
            if (data.messages.length > 0) {
              const prevAfterId = afterMessageIdRef.current;
              const maxIncomingId = data.messages.reduce(
                (acc, m) => (m.id > acc ? m.id : acc),
                prevAfterId
              );
              afterMessageIdRef.current = maxIncomingId;
              const genuinelyNewMessages = data.messages.filter(
                (m) => m.id > prevAfterId
              );
              const newGifts = genuinelyNewMessages.filter(
                (m) => m.kind === 'gift' && m.id > lastCelebratedGiftIdRef.current
              );
              const hasRoyalSoundJoin = genuinelyNewMessages.some((m) => {
                if (m.kind !== 'system' || m.senderMemberId === data.self.memberId) return false;
                const meta = m.metadataJson as { royalEntranceSound?: boolean } | null;
                return Boolean(meta?.royalEntranceSound);
              });
              if (newGifts.length > 0) {
                const latestGift = newGifts[newGifts.length - 1];
                lastCelebratedGiftIdRef.current = latestGift.id;
                setGiftToast(latestGift);
                if (!soundsMutedRef.current) {
                  playChatNotificationSound('gift');
                }
              } else if (hasRoyalSoundJoin && !soundsMutedRef.current) {
                playChatNotificationSound('gift');
              } else if (!soundsMutedRef.current) {
                // Play soft chime if any incoming message mentions the viewer by nick or #memberNumber
                const myNick = data.self.nickname.trim().toLowerCase();
                const myDec = data.self.decoratedNick.trim().toLowerCase();
                const myNumToken = data.self.memberNumber ? `#${data.self.memberNumber}` : '';
                const gotMention = genuinelyNewMessages.some((m) => {
                  if (m.senderMemberId === data.self.memberId || m.kind === 'system') return false;
                const txt = (m.content || '').toLowerCase();
                return (
                  (myNumToken && txt.includes(myNumToken)) ||
                  (myNick.length >= 2 && txt.includes(myNick)) ||
                  (myDec.length >= 2 && txt.includes(myDec))
                );
              });
              if (gotMention) {
                playChatNotificationSound('mention');
              }
            }
          }
          }
        }

        if (data.privateMessages.length > 0) {
          const openPeer = dockedPmPeerIdRef.current;
          const activePeers = new Set<number>();
          let needsMarkOpenPeer = false;
          const hasNewIncomingPm =
            afterPmIdRef.current > 0 &&
            data.privateMessages.some(
              (pm) => pm.toMemberId === data.self.memberId && pm.id > afterPmIdRef.current
            );
          if (hasNewIncomingPm && !soundsMutedRef.current) {
            playChatNotificationSound('pm');
          }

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
        // Resilient auto-reconnect (NEVER force-logout on Wi-Fi switch or brief blip!)
        networkFailCountRef.current += 1;
        if (!ejectedRef.current) {
          const nowMs = Date.now();
          if (disconnectedSinceRef.current === null) {
            disconnectedSinceRef.current = nowMs;
          }
          const elapsedMs = nowMs - disconnectedSinceRef.current;
          const remainingSec = Math.max(0, Math.ceil((300_000 - elapsedMs) / 1000));
          setReconnectSecondsLeft(remainingSec);
          setReconnectAttempt((a) => a + 1);
          if (elapsedMs >= 300_000) {
            setReconnectState('expired');
          } else if (
            networkFailCountRef.current >= 2 ||
            (typeof navigator !== 'undefined' && navigator.onLine === false)
          ) {
            setReconnectState('reconnecting');
          }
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

  // Resilient lifecycle:
  // - Registered Members & Staff STAY logged in on F5 / pull-to-refresh; Guests keep intentional F5 logout
  // - NEVER logout on Wi-Fi switch (`offline`/`online`) or mobile bfcache (`pagehide` with `e.persisted`)
  // - On real non-persisted tab close, notify `/auth/closing` (10-min server grace window)
  useEffect(() => {
    const sid = initialData.sessionId;
    const isGuestSession = initialData.viewer.isGuest;
    const activeSidKey = `alsultan_active_sid_${tenant.slug}`;
    const exitedSidKey = `alsultan_exited_sid_${tenant.slug}`;
    const updateReloadKey = `alsultan_app_update_reload_${tenant.slug}`;
    const closingUrl = `/api/t/${encodeURIComponent(tenant.slug)}/auth/closing`;
    const logoutUrl = `/api/t/${encodeURIComponent(tenant.slug)}/auth/logout`;
    const loginPageUrl = `/c/${encodeURIComponent(tenant.slug)}`;

    const forceGuestReloadLogout = () => {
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

    if (!mountedSessionsInRuntime.has(sid)) {
      let wasGuestReloaded = false;
      try {
        const intentionalReloadSid = window.sessionStorage.getItem(updateReloadKey);
        if (intentionalReloadSid === sid) {
          window.sessionStorage.removeItem(updateReloadKey);
          window.sessionStorage.removeItem(exitedSidKey);
          window.sessionStorage.setItem(activeSidKey, sid);
        } else if (isGuestSession) {
          const prevActive = window.sessionStorage.getItem(activeSidKey);
          const prevExited = window.sessionStorage.getItem(exitedSidKey);
          if (prevExited === sid || prevActive === sid) {
            wasGuestReloaded = true;
          } else {
            window.sessionStorage.setItem(activeSidKey, sid);
          }
        } else {
          window.sessionStorage.removeItem(exitedSidKey);
          window.sessionStorage.setItem(activeSidKey, sid);
        }
      } catch {
        // ignore
      }
      if (wasGuestReloaded) {
        forceGuestReloadLogout();
        return;
      }
      mountedSessionsInRuntime.add(sid);
    }

    const handlePageHide = (e: PageTransitionEvent) => {
      // Ignore mobile bfcache / background freeze transitions!
      if (e.persisted || ejectedRef.current || isIntentionalUpdateReloadRef.current) {
        return;
      }
      try {
        if (isGuestSession) {
          window.sessionStorage.setItem(exitedSidKey, sid);
        }
      } catch {
        // ignore
      }
      try {
        if (typeof navigator.sendBeacon === 'function') {
          navigator.sendBeacon(closingUrl);
        } else {
          void fetch(closingUrl, {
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
      if (disconnectedSinceRef.current === null) {
        disconnectedSinceRef.current = Date.now();
      }
      setReconnectState('reconnecting');
    };

    const handleOnline = () => {
      if (ejectedRef.current) return;
      // Network is back (e.g., Wi-Fi switched or 4G restored) — immediately reconnect seamlessly!
      void runSync();
    };

    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, [initialData.sessionId, initialData.viewer.isGuest, runSync, tenant.slug]);

  // Resilient Web Worker ticker (active 1s / background 4s / reconnect retry 2.5s) + Smart Auto-Away (60s hidden -> away, instant online on return!)
  useEffect(() => {
    let tickCount = 0;
    const stopTicker = startResilientTicker(() => {
      if (ejectedRef.current) return;
      tickCount += 1;

      if (disconnectedSinceRef.current !== null) {
        const elapsedMs = Date.now() - disconnectedSinceRef.current;
        const rem = Math.max(0, Math.ceil((300_000 - elapsedMs) / 1000));
        setReconnectSecondsLeft(rem);
        if (elapsedMs >= 300_000) {
          setReconnectState('expired');
          return;
        }
        // Retry every 2s while offline/reconnecting
        if (tickCount % 2 === 0) {
          void runSync();
        }
        return;
      }

      if (!document.hidden) {
        hiddenSinceRef.current = null;
        void runSync();
      } else {
        if (hiddenSinceRef.current === null) {
          hiddenSinceRef.current = Date.now();
        }
        const hiddenMs = Date.now() - hiddenSinceRef.current;
        // Background heartbeat every 4s (keeps audio & connection alive on lock screen)
        if (tickCount % 4 === 0) {
          if (hiddenMs >= 60_000 && !autoAwaySentRef.current) {
            autoAwaySentRef.current = true;
            void runSync({ autoAway: '1' });
          } else {
            void runSync();
          }
        }
      }
    }, 1000);

    const onVisibility = () => {
      if (ejectedRef.current) return;
      if (document.hidden) {
        hiddenSinceRef.current = Date.now();
      } else {
        hiddenSinceRef.current = null;
        if (keepScreenAwake) {
          void requestScreenWakeLock();
        }
        if (autoAwaySentRef.current) {
          autoAwaySentRef.current = false;
          void runSync({ autoAway: '0' });
        } else {
          void runSync();
        }
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      stopTicker();
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [keepScreenAwake, runSync]);

  // Background Audio Session (Media Session API) when listening to active mics or Watch Party
  const hasActiveRoomAudio = useMemo(
    () =>
      Boolean(
        activeRoomWatchSession ||
          mics.some((m) => m.holderMemberId !== null)
      ),
    [activeRoomWatchSession, mics]
  );

  useEffect(() => {
    if (hasActiveRoomAudio) {
      activateBackgroundAudioSession({
        title: tenant.settings.chatTitle,
        roomName: activeRoom?.name || 'الغرفة العامة',
        artworkUrl: tenant.logoMediaId
          ? `/api/t/${encodeURIComponent(tenant.slug)}/media/${tenant.logoMediaId}`
          : null,
      });
    } else {
      deactivateBackgroundAudioSession();
    }
    return () => {
      deactivateBackgroundAudioSession();
    };
  }, [activeRoom?.name, hasActiveRoomAudio, tenant.logoMediaId, tenant.settings.chatTitle, tenant.slug]);

  // Manage Screen Wake Lock cleanly
  useEffect(() => {
    if (keepScreenAwake) {
      void requestScreenWakeLock();
    } else {
      void releaseScreenWakeLock();
    }
    return () => {
      void releaseScreenWakeLock();
    };
  }, [keepScreenAwake]);

  // Global Escape key handler to close any open modal or side drawer cleanly
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (selectedMember) {
        setSelectedMember(null);
      } else if (giftModalTarget) {
        setGiftModalTarget(null);
      } else if (effectsMenuOpen) {
        setEffectsMenuOpen(false);
      } else if (settingsOpen) {
        setSettingsOpen(false);
      } else if (wallOpen) {
        setWallOpen(false);
      } else if (pmInboxOpen) {
        setPmInboxOpen(false);
      } else if (mobileTab === 'members' || mobileTab === 'rooms') {
        setMobileTab('chat');
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [effectsMenuOpen, giftModalTarget, mobileTab, pmInboxOpen, selectedMember, settingsOpen, wallOpen]);

  // 1-Click Quick Room Moderation Handlers (Freeze / Clear / Slow Mode)
  const handleQuickToggleFreeze = useCallback(async () => {
    if (!activeRoom || quickModBusy) return;
    setQuickModBusy(true);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(tenant.slug)}/rooms/${activeRoom.id}/freeze`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ isFrozen: !activeRoom.isFrozen }),
        }
      );
      if (res.ok) {
        const nextFrozen = !activeRoom.isFrozen;
        setRooms((prev) =>
          prev.map((r) => (r.id === activeRoom.id ? { ...r, isFrozen: nextFrozen } : r))
        );
        setSystemToast(nextFrozen ? '❄️ تم تجميد الغرفة مؤقتاً' : '✅ تم فك تجميد الغرفة');
        void runSync();
      }
    } finally {
      setQuickModBusy(false);
    }
  }, [activeRoom, quickModBusy, runSync, tenant.slug]);

  const handleQuickClearRoom = useCallback(async () => {
    if (!activeRoom || quickModBusy) return;
    if (!clearConfirmPending) {
      setClearConfirmPending(true);
      window.setTimeout(() => setClearConfirmPending(false), 4000);
      return;
    }
    setClearConfirmPending(false);
    setQuickModBusy(true);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(tenant.slug)}/rooms/${activeRoom.id}/clear`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders(),
        }
      );
      if (res.ok) {
        setMessages([]);
        afterMessageIdRef.current = 0;
        setSystemToast('🧹 تم مسح رسائل الغرفة بنجاح');
        void runSync({ resetMessages: true });
      }
    } finally {
      setQuickModBusy(false);
    }
  }, [activeRoom, clearConfirmPending, quickModBusy, runSync, tenant.slug]);

  const handleQuickCycleSlowMode = useCallback(async () => {
    if (!activeRoom || quickModBusy) return;
    const steps = [0, 5, 15, 30];
    const curr = Number(activeRoom.slowModeSeconds ?? 0);
    const idx = steps.indexOf(curr);
    const nextSec = steps[(idx + 1) % steps.length];
    setQuickModBusy(true);
    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(tenant.slug)}/rooms/${activeRoom.id}`,
        {
          method: 'PATCH',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ slowModeSeconds: nextSec }),
        }
      );
      if (res.ok) {
        setRooms((prev) =>
          prev.map((r) => (r.id === activeRoom.id ? { ...r, slowModeSeconds: nextSec } : r))
        );
        setSystemToast(
          nextSec > 0
            ? `🐢 الوضع البطيء مفعّل (${nextSec} ثوانٍ بين الرسائل)`
            : '⚡ تم إيقاف الوضع البطيء في الغرفة'
        );
        void runSync();
      }
    } finally {
      setQuickModBusy(false);
    }
  }, [activeRoom, quickModBusy, runSync, tenant.slug]);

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

  async function handleEditMessage(
    messageId: number,
    newContent: string
  ): Promise<{ ok: boolean; error?: string }> {
    const res = await fetch(
      `/api/t/${encodeURIComponent(tenant.slug)}/messages/${messageId}`,
      {
        method: 'PATCH',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ content: newContent }),
      }
    );
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      message?: ChatMessageDTO;
    };
    if (!res.ok) {
      return { ok: false, error: data.error || 'تعذر تعديل الرسالة' };
    }
    if (data.message) {
      setMessages((prev) =>
        prev.map((m) => (m.id === messageId ? data.message! : m))
      );
    }
    return { ok: true };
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
      data-theme-preset={effectiveThemePreset}
      data-ui-zoom={uiZoom}
      style={{
        fontFamily: resolveChatFontCss(chatFontFamily),
      }}
      className={`fixed inset-x-0 top-0 flex h-[100dvh] flex-col overflow-hidden ${
        isKhaleej
          ? 'bg-[#f4f6f9] text-slate-900'
          : isClassic
            ? 'bg-white text-slate-900'
            : darkThemeShellClass
      }`}
    >
      {/* Top Header */}
      <header
        className={`relative z-20 shrink-0 border-b px-3 md:px-4 h-14 flex items-center justify-between gap-2 ${
          isKhaleej
            ? 'border-[#1e293b] bg-[#2d3b4e] text-white'
            : isClassic
              ? 'border-slate-800 bg-[#111318] text-white'
              : darkThemeHeaderClass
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

          {/* Quick Sound Alerts Mute/Unmute Toggle */}
          <button
            type="button"
            data-testid="header-sound-toggle-btn"
            aria-label={soundsMuted ? 'تفعيل صوت التنبيهات' : 'كتم صوت التنبيهات'}
            onClick={() => handleChangeSoundsMuted(!soundsMuted)}
            title={soundsMuted ? 'صوت التنبيهات مكتوم — اضغط للتفعيل' : 'كتم أصوات التنبيه'}
            className={`inline-flex items-center justify-center rounded-xl border p-2 transition ${
              soundsMuted
                ? 'border-rose-400/40 bg-rose-500/15 text-rose-300'
                : 'border-white/10 bg-slate-950/70 text-slate-300 hover:text-white'
            }`}
          >
            {soundsMuted ? <VolumeX className="h-4 w-4" /> : <Volume2 className="h-4 w-4" />}
          </button>

          <Link
            href={`/c/${tenant.slug}/rules`}
            target="_blank"
            rel="noopener noreferrer"
            aria-label="قوانين الشات"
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
              aria-label="لوحة الإدارة"
              data-testid="admin-panel-link"
              className="inline-flex items-center gap-1 rounded-xl border border-indigo-500/40 bg-indigo-500/20 px-2.5 py-1.5 text-xs font-bold text-indigo-200 hover:bg-indigo-500/30"
            >
              <Shield className="h-3.5 w-3.5" />
              <span className="hidden md:inline">الإدارة</span>
            </Link>
          )}

          <button
            type="button"
            aria-label="الضبط"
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
            aria-label="تسجيل الخروج"
            onClick={handleLogout}
            className="inline-flex items-center justify-center rounded-xl border border-rose-500/30 bg-rose-500/15 p-2 text-rose-300 hover:bg-rose-500/25"
            title="تسجيل الخروج"
          >
            <LogOut className="h-4 w-4" />
          </button>
        </div>
      </header>

      {/* Calm Non-Blocking Auto-Reconnect Banner (Wi-Fi switch / brief drop — ZERO forced logout!) */}
      {reconnectState === 'reconnecting' && (
        <div
          data-testid="reconnect-banner"
          className="shrink-0 flex flex-wrap items-center justify-between gap-2 border-b border-amber-400/40 bg-amber-950/95 px-4 py-2 text-xs text-amber-100 shadow"
        >
          <div className="flex items-center gap-2 min-w-0 font-bold">
            <WifiOff className="h-4 w-4 shrink-0 text-amber-400 animate-pulse" />
            <span className="truncate">
              انقطع الاتصال بالشبكة — جاري إعادة المحاولة تلقائياً (المحاولة {Math.max(1, reconnectAttempt)} • متبقي{' '}
              {Math.floor(reconnectSecondsLeft / 60)}:{String(reconnectSecondsLeft % 60).padStart(2, '0')})...
            </span>
          </div>
          <button
            type="button"
            data-testid="reconnect-retry-now-btn"
            onClick={() => void runSync()}
            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-amber-400 px-3 py-1 text-[11px] font-extrabold text-slate-950 hover:bg-amber-300 transition"
          >
            <RefreshCw className="h-3 w-3" />
            <span>أعد المحاولة الآن</span>
          </button>
        </div>
      )}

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
        {/* Right in RTL (Start): Room Sidebar (Desktop inline column; Mobile uses side slide-over drawer!) */}
        <div className="hidden lg:block lg:flex-none lg:min-h-0 lg:overflow-hidden">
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

        {/* Center: Live Chat / Events (ALWAYS mounted on mobile so chat stays live behind side drawers!) */}
        <main
          className={`flex flex-1 lg:flex lg:flex-none min-h-0 flex-col ${
            isKhaleej ? 'bg-[#f4f6f9]' : isClassic ? 'bg-white' : darkThemeShellClass
          }`}
        >
          <div
            className={
              centerTab === 'chat'
                ? 'flex flex-1 min-h-0 flex-col'
                : 'hidden'
            }
          >
              {!ultraCompact && (
                <StoriesBar
                  slug={tenant.slug}
                  viewer={viewer}
                  isClassic={isLightTheme}
                />
              )}

              {/* 1-Click Quick Room Moderation Toolbar (Owner / Moderators — hidden in Ultra-Compact Mode) */}
              {!ultraCompact && activeRoom && (canFreezeRoom || canClearRoom) && (
                <div
                  data-testid="room-quick-mod-toolbar"
                  className={`flex flex-wrap items-center justify-between gap-1.5 border-b px-3 py-1 text-[11px] ${
                    isLightTheme
                      ? 'border-slate-200 bg-slate-100/90 text-slate-700'
                      : 'border-white/10 bg-slate-900/75 text-slate-300'
                  }`}
                >
                  <span className="font-extrabold text-[10px] opacity-80">
                    ⚡ تحكم سريع بالغرفة:
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {canFreezeRoom && (
                      <button
                        type="button"
                        disabled={quickModBusy}
                        data-testid="quick-room-freeze-btn"
                        onClick={() => void handleQuickToggleFreeze()}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-extrabold transition ${
                          activeRoom.isFrozen
                            ? 'border-cyan-400 bg-cyan-500/20 text-cyan-500'
                            : isLightTheme
                              ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-200'
                              : 'border-white/10 bg-slate-800 text-slate-200 hover:bg-slate-700'
                        }`}
                      >
                        <Snowflake className="h-3 w-3" />
                        <span>{activeRoom.isFrozen ? 'فك التجميد' : 'تجميد الغرفة'}</span>
                      </button>
                    )}

                    {canFreezeRoom && (
                      <button
                        type="button"
                        disabled={quickModBusy}
                        data-testid="quick-room-slowmode-btn"
                        onClick={() => void handleQuickCycleSlowMode()}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-extrabold transition ${
                          (activeRoom.slowModeSeconds ?? 0) > 0
                            ? 'border-amber-400 bg-amber-500/20 text-amber-500'
                            : isLightTheme
                              ? 'border-slate-300 bg-white text-slate-700 hover:bg-slate-200'
                              : 'border-white/10 bg-slate-800 text-slate-200 hover:bg-slate-700'
                        }`}
                      >
                        <Timer className="h-3 w-3" />
                        <span>
                          {(activeRoom.slowModeSeconds ?? 0) > 0
                            ? `بطيء (${activeRoom.slowModeSeconds}ث)`
                            : 'الوضع البطيء'}
                        </span>
                      </button>
                    )}

                    {canClearRoom && (
                      <button
                        type="button"
                        disabled={quickModBusy}
                        data-testid="quick-room-clear-btn"
                        onClick={() => void handleQuickClearRoom()}
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-extrabold transition ${
                          clearConfirmPending
                            ? 'border-rose-500 bg-rose-600 text-white animate-pulse'
                            : isLightTheme
                              ? 'border-rose-300 bg-rose-50 text-rose-700 hover:bg-rose-100'
                              : 'border-rose-500/35 bg-rose-500/15 text-rose-300 hover:bg-rose-500/25'
                        }`}
                      >
                        <Eraser className="h-3 w-3" />
                        <span>{clearConfirmPending ? 'اضغط للتأكيد!' : 'مسح الدردشة'}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}

              <RoomMicStage
                slug={tenant.slug}
                viewer={viewer}
                room={activeRoom}
                mics={mics}
                roomOccupants={onlineMembers}
                incomingMicSignals={signals}
                isClassic={isLightTheme}
                collapsed={mobileMicsCollapsed}
                onToggleCollapse={() => setMobileMicsCollapsed((v) => !v)}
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
                onEditMessage={handleEditMessage}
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

        {/* Left in RTL (End): Members Sidebar (Desktop inline column; Mobile uses side slide-over drawer!) */}
        <div className="hidden lg:block lg:flex-none lg:min-h-0 lg:overflow-hidden">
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

        {/* Mobile Slide-Over Side Drawer: Members (~86% width, leaving live chat peeking on edge!) */}
        {mobileTab === 'members' && (
          <div
            data-testid="mobile-members-drawer-backdrop"
            onClick={() => setMobileTab('chat')}
            className="lg:hidden absolute inset-0 z-30 flex justify-end bg-black/30"
          >
            <div
              data-testid="mobile-members-drawer"
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => {
                drawerTouchStartXRef.current = e.touches[0]?.clientX ?? null;
              }}
              onTouchEnd={(e) => {
                const sx = drawerTouchStartXRef.current;
                const ex = e.changedTouches[0]?.clientX ?? null;
                drawerTouchStartXRef.current = null;
                if (sx !== null && ex !== null && Math.abs(ex - sx) > 75) {
                  setMobileTab('chat');
                }
              }}
              className="alsultan-drawer-enter h-full w-[86vw] max-w-[360px] shadow-2xl overflow-hidden"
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
                onSelectMember={(m) => {
                  setSelectedMember(m);
                }}
                onOpenPmDrawer={() => {
                  setMobileTab('chat');
                  openPmInbox();
                }}
              />
            </div>
          </div>
        )}

        {/* Mobile Slide-Over Side Drawer: Rooms (~86% width, leaving live chat peeking on edge!) */}
        {mobileTab === 'rooms' && (
          <div
            data-testid="mobile-rooms-drawer-backdrop"
            onClick={() => setMobileTab('chat')}
            className="lg:hidden absolute inset-0 z-30 flex justify-end bg-black/30"
          >
            <div
              data-testid="mobile-rooms-drawer"
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => {
                drawerTouchStartXRef.current = e.touches[0]?.clientX ?? null;
              }}
              onTouchEnd={(e) => {
                const sx = drawerTouchStartXRef.current;
                const ex = e.changedTouches[0]?.clientX ?? null;
                drawerTouchStartXRef.current = null;
                if (sx !== null && ex !== null && Math.abs(ex - sx) > 75) {
                  setMobileTab('chat');
                }
              }}
              className="alsultan-drawer-enter h-full w-[86vw] max-w-[360px] shadow-2xl overflow-hidden"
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
                  setMobileTab('chat');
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
          </div>
        )}

        {/* Slide-Over Wall Drawer (stays strictly above mobile tab bar & keyboard!) */}
        {wallOpen && (
          <div
            onClick={() => setWallOpen(false)}
            className="absolute inset-0 z-30 flex justify-end bg-black/35"
          >
            <div
              onClick={(e) => e.stopPropagation()}
              onTouchStart={(e) => {
                drawerTouchStartXRef.current = e.touches[0]?.clientX ?? null;
              }}
              onTouchEnd={(e) => {
                const sx = drawerTouchStartXRef.current;
                const ex = e.changedTouches[0]?.clientX ?? null;
                drawerTouchStartXRef.current = null;
                if (sx !== null && ex !== null && Math.abs(ex - sx) > 75) {
                  setWallOpen(false);
                }
              }}
              className="alsultan-drawer-enter h-full w-[88vw] sm:w-[440px] md:w-[500px] shadow-2xl"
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
            ultraCompact={ultraCompact}
            tapToRevealMedia={tapToRevealMedia}
            keepScreenAwake={keepScreenAwake}
            soundsMuted={soundsMuted}
            onChangeFontFamily={handleChangeFontFamily}
            onChangeFontSize={handleChangeFontSize}
            onChangeUiZoom={handleChangeUiZoom}
            onChangeUltraCompact={handleChangeUltraCompact}
            onChangeTapToRevealMedia={handleChangeTapToRevealMedia}
            onChangeKeepScreenAwake={handleChangeKeepScreenAwake}
            onChangeSoundsMuted={handleChangeSoundsMuted}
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
          likeRequirements={tenant.settings.likeRequirements}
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

      {/* Reconnect Expired Overlay (ONLY appears after full 5-minute continuous drop!) */}
      {reconnectState === 'expired' && (
        <div
          data-testid="disconnected-overlay"
          className="fixed inset-0 z-[90] flex items-center justify-center bg-slate-950/90 p-4 backdrop-blur-sm"
        >
          <div className="w-full max-w-sm rounded-2xl border border-amber-500/40 bg-slate-900 p-6 text-center text-white shadow-2xl space-y-4">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-500/20 text-amber-400">
              <WifiOff className="h-6 w-6" />
            </div>
            <h3 className="text-base font-extrabold">انتهت محاولات إعادة الاتصال (5 دقائق)</h3>
            <p className="text-xs leading-relaxed text-slate-300">
              استمر انقطاع الإنترنت لأكثر من 5 دقائق متواصلة. تأكد من اتصالك بالشبكة واضغط أدناه لاستئناف جلستك فوراً.
            </p>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  disconnectedSinceRef.current = Date.now();
                  setReconnectSecondsLeft(300);
                  setReconnectState('reconnecting');
                  void runSync();
                }}
                className="w-full rounded-xl bg-amber-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400 transition"
              >
                محاولة إعادة الاتصال الآن
              </button>
              <button
                type="button"
                onClick={() => window.location.reload()}
                className="w-full rounded-xl border border-white/15 bg-slate-800 px-4 py-2 text-xs font-bold text-slate-200 hover:bg-slate-700 transition"
              >
                إعادة تحميل الشات
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  BarChart3,
  Bookmark,
  CheckCircle2,
  Coffee,
  Crop,
  Eye,
  EyeOff,
  FastForward,
  FileVideo,
  Gamepad2,
  GripHorizontal,
  Hand,
  Link2,
  ListVideo,
  Loader2,
  Lock,
  Maximize,
  Maximize2,
  MessageSquare,
  Mic,
  MicOff,
  Minimize,
  Minimize2,
  MonitorPlay,
  Palette,
  Pause,
  PictureInPicture2,
  Play,
  Radio,
  RefreshCw,
  Rewind,
  Scale,
  Search,
  Send,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Square,
  Subtitles,
  Trophy,
  Tv,
  UserPlus,
  Users,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import { CloudRelayViewerPlayer } from './CloudRelayViewerPlayer';
import {
  LiveKitViewerPlayer,
  type LiveKitViewerActions,
} from './LiveKitViewerPlayer';
import { YouTubeSyncPlayer } from './YouTubeSyncPlayer';
import { buildTenantFetchHeaders } from './fingerprint';
import {
  buildCssVideoFilter,
  QUICK_WATCH_POLL_PRESETS,
  type WatchBookmark,
  type WatchCountdownState,
  type WatchIntermissionState,
  type WatchLivePoll,
  type WatchNowNextInfo,
  type WatchPlaybackClock,
  type WatchQueueItem,
  type WatchRemoteControlAction,
  type WatchRemoteRequestEvent,
  type WatchScoreboardState,
  type WatchViewerPresence,
  type WatchVisualFilters,
} from './watch-livekit-protocol';
import {
  WatchCountdownOverlay,
  WatchFloatingCommentsOverlay,
  WatchIntermissionOverlay,
  WatchJoinToastOverlay,
  WatchNowNextTicker,
  WatchPasswordGate,
  WatchScoreboardOverlay,
  WatchViewersRosterPopover,
} from './WatchOverlays';
import {
  WatchBookmarksPanel,
  WatchInviteFriendPanel,
  WatchQueueAndTickerPanel,
  WatchQuickCommentsDrawer,
  WatchScoreboardEditorPanel,
  WatchShowToolsPanel,
  WatchVisualFiltersPanel,
} from './WatchStudioPanels';
import {
  CloudRelayBroadcaster,
  type CloudRelayStats,
  type HostBroadcastController,
} from './watch-relay-host';
import { LiveKitWatchPublisher } from './watch-livekit-host';
import {
  extractCinemanaIdFromUrl,
  extractCinemanaMovieFromBrowser,
  fetchAndParseSubtitles,
  findActiveSubtitleText,
  parseSubtitlesText,
  pickBestRelayMimeType,
  RELAY_QUALITY_PRESETS,
  type CinemanaExtractedMovie,
  type NormalizedCropRect,
  type RelayQualityKey,
  type SubtitleCue,
} from './watch-relay-utils';
import type {
  ChatMemberDTO,
  ChatMessageDTO,
  RoomMicDTO,
  SerializableViewer,
  WatchSessionDTO,
  WebRtcSignalDTO,
} from './types';

export interface WatchLaunchRequest {
  scopeType: 'room' | 'pm';
  roomId?: number | null;
  peerMemberId?: number | null;
  peerName?: string | null;
  replaceSessionId?: number | null;
}

interface InspectedCandidate {
  id: string;
  label: string;
  embedType: 'youtube' | 'video' | 'embed';
  url: string;
  isVideoOnly: boolean;
  recommended: boolean;
}

interface WatchPartyWidgetProps {
  slug: string;
  viewer: SerializableViewer;
  activeRoomId: number | null;
  onlineMembers: ChatMemberDTO[];
  roomMessages: ChatMessageDTO[];
  activeRoomMics?: RoomMicDTO[];
  activeWatchSessions: WatchSessionDTO[];
  incomingSignals: WebRtcSignalDTO[];
  launchRequest: WatchLaunchRequest | null;
  focusSessionSignal?: { id: number; nonce: number } | null;
  onCloseLaunch: () => void;
  onOpenSwapVideo?: (session: WatchSessionDTO) => void;
  onSendQuickRoomMessage?: (text: string) => Promise<void>;
  onRefreshSync: () => Promise<void>;
  onToast?: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
}

type WatchPanelKey =
  | 'tools'
  | 'comments'
  | 'filters'
  | 'poll'
  | 'remote'
  | 'scoreboard'
  | 'bookmarks'
  | 'queue'
  | 'show_tools'
  | 'invite'
  | null;

type WatchFloatingSize = 'sm' | 'md' | 'lg';

const REACTION_EMOJIS = ['❤️', '🔥', '😂', '👏', '🍿', '😮'] as const;
const HIDE_REACTIONS_STORAGE_KEY = 'alsultan_watch_hide_reactions';
const WATCH_POS_STORAGE_KEY = 'alsultan_watch_pos_v1';
const WATCH_SIZE_STORAGE_KEY = 'alsultan_watch_size_v1';
const FLOATING_WIDTH_PX: Record<WatchFloatingSize, number> = {
  sm: 320,
  md: 430,
  lg: 540,
};
const MINIMIZED_WIDTH_PX = 276;
const DEFAULT_DRAG_POS = { x: 14, y: 112 };
const DEFAULT_VISUAL_FILTERS: WatchVisualFilters = {
  brightness: 100,
  contrast: 100,
  preset: 'default',
};
const DEFAULT_SCOREBOARD: WatchScoreboardState = {
  active: false,
  homeName: 'الفريق 1',
  awayName: 'الفريق 2',
  homeScore: 0,
  awayScore: 0,
  periodLabel: 'الشوط الأول',
};
const DEFAULT_INTERMISSION: WatchIntermissionState = {
  active: false,
  message: '',
  resumeAtMs: null,
};
const DEFAULT_COUNTDOWN: WatchCountdownState = {
  active: false,
  title: '',
  endsAtMs: 0,
};
const DELAY_OPTIONS = [12, 16, 20] as const;
let localReactionSeqCounter = 0;
let localQueueSeqCounter = 0;
let localJoinToastSeqCounter = 0;

function clampDragPosition(
  x: number,
  y: number,
  width: number,
  height: number
): { x: number; y: number } {
  if (typeof window === 'undefined') return { x, y };
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const safeW = Math.min(width, vw - 12);
  const safeH = Math.min(height, Math.max(120, vh - 58));
  const maxX = Math.max(6, vw - safeW - 6);
  const maxY = Math.max(48, vh - safeH - 10);
  return {
    x: Math.max(6, Math.min(maxX, Math.round(x))),
    y: Math.max(48, Math.min(maxY, Math.round(y))),
  };
}

function estimatePlaybackSec(session: WatchSessionDTO): number {
  const base = Math.max(0, Number(session.playbackSec ?? 0));
  if (!session.isPlaying) return base;
  const elapsed = Math.max(
    0,
    Math.floor((Date.now() - new Date(session.playbackUpdatedAt).getTime()) / 1000)
  );
  return base + elapsed;
}

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const h = Math.floor(safe / 3600);
  const m = Math.floor((safe % 3600) / 60);
  const s = safe % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function hashOffsetPct(id: string): number {
  let h = 0;
  for (let i = 0; i < id.length; i += 1) {
    h = (h * 31 + id.charCodeAt(i)) % 76;
  }
  return 10 + Math.abs(h);
}

/**
 * Direct MP4 / WebM / Audio + HLS (.m3u8) video player powered by hls.js
 */
function HlsVideoPlayer({
  src,
  autoPlay,
  muted,
  crossOrigin,
  className,
  videoRef,
  onUnmuteRequest,
  onPlay,
  onPause,
  onSeeked,
  onTimeUpdate,
}: {
  src: string;
  autoPlay?: boolean;
  muted?: boolean;
  crossOrigin?: 'anonymous' | 'use-credentials';
  className?: string;
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  onUnmuteRequest?: () => void;
  onPlay?: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  onPause?: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  onSeeked?: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  onTimeUpdate?: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
}) {
  const internalRef = useRef<HTMLVideoElement | null>(null);
  const targetRef = videoRef ?? internalRef;
  const [needsAudioTap, setNeedsAudioTap] = useState(false);

  useEffect(() => {
    const el = targetRef.current;
    if (!el || !src) return;

    const tryPlay = () => {
      if (!autoPlay) return;
      el.muted = Boolean(muted);
      el.play()
        .then(() => {
          setNeedsAudioTap(false);
        })
        .catch(() => {
          el.muted = true;
          el.play()
            .then(() => setNeedsAudioTap(true))
            .catch(() => setNeedsAudioTap(true));
        });
    };

    const isHls = /\.m3u8(\?|$)/i.test(src);
    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
      });
      hls.loadSource(src);
      hls.attachMedia(el);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        tryPlay();
      });
      return () => {
        hls.destroy();
      };
    }

    el.src = src;
    tryPlay();
    return undefined;
  }, [src, autoPlay, muted, targetRef]);

  return (
    <div className="relative h-full w-full">
      <video
        ref={targetRef}
        crossOrigin={crossOrigin}
        controls
        autoPlay={autoPlay}
        muted={muted}
        playsInline
        className={className}
        onPlay={onPlay}
        onPause={onPause}
        onSeeked={onSeeked}
        onTimeUpdate={onTimeUpdate}
      />
      {needsAudioTap && (
        <button
          type="button"
          onClick={() => {
            const el = targetRef.current;
            if (el) {
              el.muted = false;
              el.volume = 1.0;
              el.play().catch(() => {});
            }
            setNeedsAudioTap(false);
            onUnmuteRequest?.();
          }}
          className="absolute bottom-14 left-1/2 -translate-x-1/2 z-20 inline-flex items-center gap-1.5 rounded-full border border-amber-300 bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 shadow-xl animate-bounce"
        >
          <Volume2 className="h-4 w-4" />
          <span>اضغط لتشغيل صوت الفلم</span>
        </button>
      )}
    </div>
  );
}

export function WatchPartyWidget({
  slug,
  viewer,
  onlineMembers,
  roomMessages,
  activeRoomMics,
  activeWatchSessions,
  launchRequest,
  focusSessionSignal,
  onCloseLaunch,
  onOpenSwapVideo,
  onSendQuickRoomMessage,
  onRefreshSync,
  onToast,
}: WatchPartyWidgetProps) {
  // === 1. Preview-First Studio State ===
  const [launchTab, setLaunchTab] = useState<'url' | 'webrtc_tab' | 'local_file'>('url');
  const [studioExpanded, setStudioExpanded] = useState(false);
  const [rawInputUrl, setRawInputUrl] = useState('');
  const [mediaTitle, setMediaTitle] = useState('');
  const [mediaSummaryInput, setMediaSummaryInput] = useState('');
  const [partyAccessCodeInput, setPartyAccessCodeInput] = useState('');
  const [inspecting, setInspecting] = useState(false);
  const [candidates, setCandidates] = useState<InspectedCandidate[]>([]);
  const [selectedCandidateId, setSelectedCandidateId] = useState<string | null>(null);
  const [suggestTabCaptureNotice, setSuggestTabCaptureNotice] = useState<string | null>(
    null
  );
  const [useCloudRelayForDirectUrl, setUseCloudRelayForDirectUrl] = useState(true);
  const [starting, setStarting] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // Smart Hybrid Broadcast Engine: LiveKit Cloud SFU (default when configured) vs Cloud Relay Buffer
  const [livekitAvailable, setLivekitAvailable] = useState<boolean>(false);
  const [broadcastEngine, setBroadcastEngine] = useState<'livekit' | 'cloud_relay'>('cloud_relay');
  const [relayQuality, setRelayQuality] = useState<RelayQualityKey>('480p');
  const [relayDelaySec, setRelayDelaySec] = useState<number>(20);

  // Cinemana client-side extracted movie state
  const [cinemanaMovie, setCinemanaMovie] = useState<CinemanaExtractedMovie | null>(null);
  const [cinemanaQualityUrl, setCinemanaQualityUrl] = useState<string>('');
  const [cinemanaSubUrl, setCinemanaSubUrl] = useState<string>('');
  const [previewSubCues, setPreviewSubCues] = useState<SubtitleCue[]>([]);
  const [subtitlesEnabled, setSubtitlesEnabled] = useState<boolean>(true);
  const [previewSubOverlayText, setPreviewSubOverlayText] = useState<string | null>(null);
  const urlPreviewVideoRef = useRef<HTMLVideoElement | null>(null);

  // Preview state for Tab Capture + Interactive Video-Only Crop Box!
  const [tabPreviewReady, setTabPreviewReady] = useState(false);
  const [tabPreviewHasAudio, setTabPreviewHasAudio] = useState(false);
  const [cropRect, setCropRect] = useState<NormalizedCropRect>({
    x: 0,
    y: 0,
    w: 1,
    h: 1,
  });
  const tabPreviewStreamRef = useRef<MediaStream | null>(null);
  const tabPreviewVideoRef = useRef<HTMLVideoElement | null>(null);

  // Preview state for Local Video/Audio File (Direct GPU LiveKit Stream — Zero DB Upload Stutter!)
  const [localFileObjectUrl, setLocalFileObjectUrl] = useState<string | null>(null);
  const [localFileName, setLocalFileName] = useState<string | null>(null);
  const [localFileSizeBytes, setLocalFileSizeBytes] = useState<number>(0);
  const localFilePreviewRef = useRef<HTMLVideoElement | null>(null);

  // Host's active LiveKit / Cloud Relay broadcaster controller (uses visible GPU direct video!)
  const broadcasterRef = useRef<HostBroadcastController | null>(null);
  const livekitPublisherRef = useRef<LiveKitWatchPublisher | null>(null);
  const hostDirectVideoSlotRef = useRef<HTMLDivElement | null>(null);
  const hostDirectVideoElRef = useRef<HTMLVideoElement | null>(null);
  const hostPreviewVideoRef = useRef<HTMLVideoElement | null>(null);
  const hostPreviewStreamRef = useRef<MediaStream | null>(null);
  const hostingSessionIdRef = useRef<number | null>(null);
  const [hasActiveHostRelay, setHasActiveHostRelay] = useState(false);
  const [hasDirectHostVideo, setHasDirectHostVideo] = useState(false);
  const [activeRelayHasSubtitles, setActiveRelayHasSubtitles] = useState(false);
  const [hostSubtitleText, setHostSubtitleText] = useState<string | null>(null);
  const [hostRelayStats, setHostRelayStats] = useState<CloudRelayStats | null>(null);
  const [hostRelayStreamTick, setHostRelayStreamTick] = useState(0);

  // === 2. Floating & Cinema Player UI State ===
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [dismissedSessionIds, setDismissedSessionIds] = useState<number[]>([]);
  const [minimized, setMinimized] = useState(false);
  const [cinemaMode, setCinemaMode] = useState(false);
  const [muted, setMuted] = useState(false);
  const [playerVolume, setPlayerVolume] = useState(0.9);
  const [ytSyncEpoch, setYtSyncEpoch] = useState(0);
  const [busyControl, setBusyControl] = useState(false);
  const [activePanel, setActivePanel] = useState<WatchPanelKey>(null);
  const [quickChatDraft, setQuickChatDraft] = useState('');
  const [sendingQuickChat, setSendingQuickChat] = useState(false);

  // Free Drag-and-Drop + Resizable Floating Width + Ghost Opacity State (SSR-safe hydration!)
  const [floatingSize, setFloatingSize] = useState<WatchFloatingSize>('md');
  const [ghostOpacity, setGhostOpacity] = useState(false);
  const [dragPos, setDragPos] = useState<{ x: number; y: number }>(DEFAULT_DRAG_POS);
  const [isDragging, setIsDragging] = useState(false);
  const dragContainerRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    pointerId: number;
    startX: number;
    startY: number;
    origX: number;
    origY: number;
  } | null>(null);

  // Independent Viewer Subtitle & Fixed Hybrid Floating Comments State
  const [viewerSubtitlesAvailable, setViewerSubtitlesAvailable] = useState(false);
  const [viewerSubtitleEnabled, setViewerSubtitleEnabled] = useState(true);
  const [viewerSubtitleSize, setViewerSubtitleSize] = useState<'sm' | 'md' | 'lg'>('md');
  const [showFloatingComments, setShowFloatingComments] = useState(true);
  const [floatingComments, setFloatingComments] = useState<
    Array<{ id: number; nick: string; color: string; text: string }>
  >([]);
  const seenCommentIdsRef = useRef<Set<number>>(new Set());
  const commentsSeededSessionRef = useRef<number | null>(null);
  const commentTimersRef = useRef<Map<number, number>>(new Map());

  // Cinema Studio Pro: Live Poll, Remote, Commentary Mic, Auto-Duck, Show States & Privacy Lock
  const [livePoll, setLivePoll] = useState<WatchLivePoll | null>(null);
  const [livePollVotes, setLivePollVotes] = useState<Record<string, number>>({});
  const [customPollQuestion, setCustomPollQuestion] = useState('');
  const [customPollOptA, setCustomPollOptA] = useState('');
  const [customPollOptB, setCustomPollOptB] = useState('');
  const [incomingRemoteReq, setIncomingRemoteReq] = useState<WatchRemoteRequestEvent | null>(
    null
  );
  const [remoteRequestCooldown, setRemoteRequestCooldown] = useState(false);
  const [commentaryActive, setCommentaryActive] = useState(false);
  const [commentarySpeaking, setCommentarySpeaking] = useState(false);
  const [commentaryBusy, setCommentaryBusy] = useState(false);
  const [autoDuckWithMics, setAutoDuckWithMics] = useState(true);
  const [intermissionState, setIntermissionState] =
    useState<WatchIntermissionState>(DEFAULT_INTERMISSION);
  const [countdownState, setCountdownState] =
    useState<WatchCountdownState>(DEFAULT_COUNTDOWN);
  const [scoreboardState, setScoreboardState] =
    useState<WatchScoreboardState>(DEFAULT_SCOREBOARD);
  const [bookmarks, setBookmarks] = useState<WatchBookmark[]>([]);
  const [nowNextInfo, setNowNextInfo] = useState<WatchNowNextInfo>({
    nowTitle: '',
    summary: '',
    queue: [],
  });
  const [viewersRoster, setViewersRoster] = useState<WatchViewerPresence[]>([]);
  const [rosterOpen, setRosterOpen] = useState(false);
  const [joinToasts, setJoinToasts] = useState<Array<{ id: string; nick: string }>>([]);
  const [visualFilters, setVisualFilters] = useState<WatchVisualFilters>(
    DEFAULT_VISUAL_FILTERS
  );
  const [unlockedSessionIds, setUnlockedSessionIds] = useState<number[]>([]);
  const [passwordError, setPasswordError] = useState<string | null>(null);
  const [passwordBusy, setPasswordBusy] = useState(false);

  // Synced Broadcast/Movie Clock, Container Fullscreen (Mobile & Desktop) & Auto-Hiding Cinema Touch HUD
  const [liveClock, setLiveClock] = useState<WatchPlaybackClock | null>(null);
  const [nativeFullscreen, setNativeFullscreen] = useState(false);
  const [immersiveTheater, setImmersiveTheater] = useState(false);
  const [stageHudVisible, setStageHudVisible] = useState(true);
  const [cinemaChatOpen, setCinemaChatOpen] = useState(true);
  const mediaStageRef = useRef<HTMLDivElement | null>(null);
  const stageHudTimerRef = useRef<number | null>(null);

  const viewerLiveKitActionsRef = useRef<LiveKitViewerActions | null>(null);
  const [hideReactions, setHideReactions] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(HIDE_REACTIONS_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [floatingBurst, setFloatingBurst] = useState<
    Array<{ id: string; emoji: string; nick: string; leftPct: number }>
  >([]);
  const seenReactionIdsRef = useRef<Set<string>>(new Set());
  const html5VideoRef = useRef<HTMLVideoElement | null>(null);
  const lastHostSyncAtRef = useRef<number>(0);

  const selectedCandidate = useMemo(() => {
    if (candidates.length === 0) return null;
    return candidates.find((c) => c.id === selectedCandidateId) ?? candidates[0];
  }, [candidates, selectedCandidateId]);

  const visibleSessions = useMemo(
    () =>
      activeWatchSessions.filter(
        (s) => s.isActive && !dismissedSessionIds.includes(s.id)
      ),
    [activeWatchSessions, dismissedSessionIds]
  );

  const activeSession = useMemo(() => {
    if (visibleSessions.length === 0) return null;
    if (selectedSessionId !== null) {
      const exact = visibleSessions.find((s) => s.id === selectedSessionId);
      if (exact) return exact;
    }
    return visibleSessions[0];
  }, [selectedSessionId, visibleSessions]);

  const viewerActor = useMemo(
    () => ({
      memberId: viewer.memberId,
      rankWeight: viewer.rankWeight,
      permissionsMask: viewer.permissionsMask,
      platformRole: viewer.platformRole,
    }),
    [viewer]
  );

  const isHostOrAdmin = useMemo(() => {
    if (!activeSession) return false;
    if (activeSession.hostMemberId === viewer.memberId) return true;
    if (viewer.platformRole === 'super_admin' || viewer.platformRole === 'owner') {
      return true;
    }
    return (
      hasPermission(viewerActor, 'HOST_WATCH_PARTY') ||
      hasPermission(viewerActor, 'MANAGE_ROOMS')
    );
  }, [activeSession, viewer.memberId, viewer.platformRole, viewerActor]);

  const isCoHostRemote = Boolean(
    activeSession && activeSession.coHostMemberId === viewer.memberId
  );
  const canControlActiveSession = isHostOrAdmin || isCoHostRemote;

  // Smart Mic-vs-Movie Auto-Ducking (smoothly lowers movie to 35% whenever ANY room mic speaks!)
  const anyRoomMicSpeaking = useMemo(
    () =>
      (activeRoomMics ?? []).some(
        (m) => m.holderMemberId !== null && !m.isMutedByMod && Boolean(m.isSpeaking)
      ),
    [activeRoomMics]
  );
  const effectiveDuckActive = autoDuckWithMics && anyRoomMicSpeaking;
  const effectiveMovieVolume = effectiveDuckActive ? playerVolume * 0.35 : playerVolume;

  const isSessionLockedForViewer = Boolean(
    activeSession &&
      activeSession.hasAccessCode &&
      !isHostOrAdmin &&
      !unlockedSessionIds.includes(activeSession.id)
  );

  const cssVideoFilter = useMemo(
    () => buildCssVideoFilter(visualFilters),
    [visualFilters]
  );

  const isStageFullscreen = nativeFullscreen || immersiveTheater;

  const scheduleHudAutoHide = useCallback(() => {
    if (stageHudTimerRef.current !== null) {
      window.clearTimeout(stageHudTimerRef.current);
    }
    stageHudTimerRef.current = window.setTimeout(() => {
      stageHudTimerRef.current = null;
      setStageHudVisible(false);
    }, 3400);
  }, []);

  const revealStageHud = useCallback(() => {
    setStageHudVisible(true);
    scheduleHudAutoHide();
  }, [scheduleHudAutoHide]);

  const handleStageSurfaceClick = useCallback(
    (e: React.MouseEvent<HTMLDivElement>) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, select, textarea, a, label')) return;
      setStageHudVisible((prev) => {
        const next = !prev;
        if (stageHudTimerRef.current !== null) {
          window.clearTimeout(stageHudTimerRef.current);
          stageHudTimerRef.current = null;
        }
        if (next) {
          stageHudTimerRef.current = window.setTimeout(() => {
            stageHudTimerRef.current = null;
            setStageHudVisible(false);
          }, 3400);
        }
        return next;
      });
    },
    []
  );

  const handleToggleStageFullscreen = useCallback(async () => {
    const stageEl = mediaStageRef.current;
    if (!stageEl || typeof document === 'undefined') return;

    // Exit whichever fullscreen mode is active
    if (document.fullscreenElement) {
      try {
        await document.exitFullscreen();
      } catch {
        // ignore
      }
      setNativeFullscreen(false);
      setImmersiveTheater(false);
      return;
    }
    if (immersiveTheater) {
      setImmersiveTheater(false);
      return;
    }

    // Prefer true W3C Container Fullscreen (keeps RTL Arabic Subtitles, Comments, Scoreboard & HUD inside!)
    if (
      typeof stageEl.requestFullscreen === 'function' &&
      document.fullscreenEnabled !== false
    ) {
      try {
        await stageEl.requestFullscreen();
        if (document.fullscreenElement === stageEl) {
          setNativeFullscreen(true);
          revealStageHud();
          try {
            const orient = screen.orientation as ScreenOrientation & {
              lock?: (o: string) => Promise<void>;
            };
            if (
              typeof orient?.lock === 'function' &&
              typeof window !== 'undefined' &&
              window.innerWidth <= 900
            ) {
              await orient.lock('landscape').catch(() => {});
            }
          } catch {
            // orientation lock is optional
          }
          return;
        }
      } catch {
        // Fallback to iOS-safe edge-to-edge Immersive Theater Fullscreen
      }
    }
    setImmersiveTheater(true);
    revealStageHud();
  }, [immersiveTheater, revealStageHud]);

  // Sync browser native fullscreen exit (e.g. hardware Back button / Esc key)
  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(
        document.fullscreenElement &&
          mediaStageRef.current &&
          document.fullscreenElement === mediaStageRef.current
      );
      setNativeFullscreen(active);
      if (active) {
        revealStageHud();
      }
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (stageHudTimerRef.current !== null) {
        window.clearTimeout(stageHudTimerRef.current);
      }
    };
  }, [revealStageHud]);

  // Smoothly tick synced broadcast/movie clock locally every 1s between LiveKit heartbeats
  useEffect(() => {
    if (!activeSession) return;
    const timer = window.setInterval(() => {
      setLiveClock((prev) => {
        if (!prev) {
          const elapsed = activeSession.createdAt
            ? Math.max(
                0,
                Math.floor((Date.now() - new Date(activeSession.createdAt).getTime()) / 1000)
              )
            : 0;
          return {
            currentTimeSec: elapsed,
            durationSec: 0,
            startedAtMs: activeSession.createdAt
              ? new Date(activeSession.createdAt).getTime()
              : Date.now(),
            paused: !activeSession.isPlaying,
            isSeekable: false,
          };
        }
        if (prev.paused) return prev;
        const nextSec =
          prev.durationSec > 0
            ? Math.min(prev.durationSec, prev.currentTimeSec + 1)
            : prev.currentTimeSec + 1;
        return { ...prev, currentTimeSec: nextSec };
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [activeSession]);

  const togglePanel = useCallback((panel: Exclude<WatchPanelKey, null>) => {
    setActivePanel((prev) => (prev === panel ? null : panel));
  }, []);

  const handleSelectFloatingSize = useCallback((size: WatchFloatingSize) => {
    setFloatingSize(size);
    try {
      window.localStorage.setItem(WATCH_SIZE_STORAGE_KEY, size);
    } catch {
      // ignore
    }
    setDragPos((prev) =>
      clampDragPosition(prev.x, prev.y, FLOATING_WIDTH_PX[size], 340)
    );
  }, []);

  const handleDragPointerDown = useCallback(
    (e: React.PointerEvent<HTMLElement>) => {
      if (cinemaMode) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, select, textarea, a, label')) return;
      e.preventDefault();
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }
      dragStateRef.current = {
        pointerId: e.pointerId,
        startX: e.clientX,
        startY: e.clientY,
        origX: dragPos.x,
        origY: dragPos.y,
      };
      setIsDragging(true);
    },
    [cinemaMode, dragPos.x, dragPos.y]
  );

  const handleDragPointerMove = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    const rect = dragContainerRef.current?.getBoundingClientRect();
    const w = rect?.width || (minimized ? MINIMIZED_WIDTH_PX : FLOATING_WIDTH_PX[floatingSize]);
    const h = rect?.height || (minimized ? 52 : 340);
    const next = clampDragPosition(
      st.origX + (e.clientX - st.startX),
      st.origY + (e.clientY - st.startY),
      w,
      h
    );
    setDragPos(next);
  }, [floatingSize, minimized]);

  const handleDragPointerUp = useCallback((e: React.PointerEvent<HTMLElement>) => {
    const st = dragStateRef.current;
    if (!st || st.pointerId !== e.pointerId) return;
    dragStateRef.current = null;
    setIsDragging(false);
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setDragPos((curr) => {
      try {
        window.localStorage.setItem(WATCH_POS_STORAGE_KEY, JSON.stringify(curr));
      } catch {
        // ignore
      }
      return curr;
    });
  }, []);

  // Hydrate saved floating position & width from localStorage cleanly after mount (zero SSR hydration mismatch!)
  useEffect(() => {
    Promise.resolve().then(() => {
      try {
        const savedSize = window.localStorage.getItem(WATCH_SIZE_STORAGE_KEY);
        const validSize: WatchFloatingSize =
          savedSize === 'sm' || savedSize === 'md' || savedSize === 'lg'
            ? savedSize
            : 'md';
        setFloatingSize(validSize);

        const rawPos = window.localStorage.getItem(WATCH_POS_STORAGE_KEY);
        if (rawPos) {
          const parsed = JSON.parse(rawPos) as { x?: number; y?: number };
          if (typeof parsed.x === 'number' && typeof parsed.y === 'number') {
            setDragPos(
              clampDragPosition(parsed.x, parsed.y, FLOATING_WIDTH_PX[validSize], 320)
            );
            return;
          }
        }
        setDragPos(
          clampDragPosition(
            DEFAULT_DRAG_POS.x,
            DEFAULT_DRAG_POS.y,
            FLOATING_WIDTH_PX[validSize],
            320
          )
        );
      } catch {
        // ignore storage errors
      }
    });
  }, []);

  // Reset transient live show overlays cleanly whenever switching to a different watch session
  const activeSessionIdRef = activeSession?.id ?? null;
  const activeSessionHostIdRef = activeSession?.hostMemberId ?? null;
  useEffect(() => {
    if (activeSessionIdRef !== null && activeSessionHostIdRef === viewer.memberId) {
      return;
    }
    Promise.resolve().then(() => {
      setLivePoll(null);
      setLivePollVotes({});
      setIntermissionState(DEFAULT_INTERMISSION);
      setCountdownState(DEFAULT_COUNTDOWN);
      setScoreboardState(DEFAULT_SCOREBOARD);
      setBookmarks([]);
      setNowNextInfo({ nowTitle: '', summary: '', queue: [] });
      setViewersRoster([]);
      setRosterOpen(false);
      setPasswordError(null);
      setCommentaryActive(false);
      setCommentarySpeaking(false);
      setLiveClock(null);
      setImmersiveTheater(false);
    });
  }, [activeSessionIdRef, activeSessionHostIdRef, viewer.memberId]);

  // Auto-clamp draggable floating player cleanly inside viewport whenever resized, expanded, or a Studio drawer opens!
  useEffect(() => {
    if (cinemaMode || !activeSession) return;
    const clampToRenderedBox = () => {
      const rect = dragContainerRef.current?.getBoundingClientRect();
      const w = rect?.width || (minimized ? MINIMIZED_WIDTH_PX : FLOATING_WIDTH_PX[floatingSize]);
      const h = rect?.height || (minimized ? 52 : 420);
      setDragPos((prev) => {
        const next = clampDragPosition(prev.x, prev.y, w, h);
        return next.x === prev.x && next.y === prev.y ? prev : next;
      });
    };
    const rafId = window.requestAnimationFrame(clampToRenderedBox);
    window.addEventListener('resize', clampToRenderedBox);
    return () => {
      window.cancelAnimationFrame(rafId);
      window.removeEventListener('resize', clampToRenderedBox);
    };
  }, [activePanel, activeSession, cinemaMode, floatingSize, minimized]);

  // Keep Host LiveKit publisher informed of who holds the Co-Host Remote!
  useEffect(() => {
    livekitPublisherRef.current?.setCoHostMemberId(activeSession?.coHostMemberId ?? null);
  }, [activeSession?.coHostMemberId]);

  const supportsDisplayMedia =
    typeof navigator !== 'undefined' &&
    Boolean(
      navigator.mediaDevices &&
        typeof navigator.mediaDevices.getDisplayMedia === 'function'
    );

  // Check LiveKit Cloud availability once on mount so Studio defaults automatically to LiveKit SFU
  useEffect(() => {
    let alive = true;
    void fetch(`/api/t/${encodeURIComponent(slug)}/watch-party/livekit-token`, {
      headers: buildTenantFetchHeaders(),
      cache: 'no-store',
    })
      .then((res) => (res.ok ? res.json() : null))
      .then((data: { configured?: boolean } | null) => {
        if (!alive || !data) return;
        const ok = Boolean(data.configured);
        setLivekitAvailable(ok);
        if (ok) {
          setBroadcastEngine('livekit');
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [slug]);

  // Re-open player when user taps the glowing Live pill in the Mic Bar
  useEffect(() => {
    if (!focusSessionSignal) return;
    const { id } = focusSessionSignal;
    Promise.resolve().then(() => {
      setDismissedSessionIds((prev) => prev.filter((x) => x !== id));
      setSelectedSessionId(id);
      setMinimized(false);
    });
  }, [focusSessionSignal]);

  // Attach tab preview stream
  useEffect(() => {
    if (tabPreviewReady && tabPreviewVideoRef.current && tabPreviewStreamRef.current) {
      if (tabPreviewVideoRef.current.srcObject !== tabPreviewStreamRef.current) {
        tabPreviewVideoRef.current.srcObject = tabPreviewStreamRef.current;
      }
      tabPreviewVideoRef.current.play().catch(() => {});
    }
  }, [tabPreviewReady, launchTab, studioExpanded]);

  // Mount Host's REAL direct hardware-decoding <video> VISIBLY inside the monitor slot (ZERO occlusion!)
  useEffect(() => {
    const slot = hostDirectVideoSlotRef.current;
    const directEl = hostDirectVideoElRef.current;
    if (hasActiveHostRelay && hasDirectHostVideo && slot && directEl) {
      directEl.style.cssText = '';
      directEl.className = 'h-full w-full object-contain bg-black';
      if (directEl.parentElement !== slot) {
        slot.innerHTML = '';
        slot.appendChild(directEl);
      }
      if (directEl.paused && !hostRelayStats?.paused) {
        directEl.play().catch(() => {});
      }
      return;
    }

    // Fallback for Tab Capture / Cloud Relay stream monitor
    if (
      hasActiveHostRelay &&
      !hasDirectHostVideo &&
      hostPreviewVideoRef.current &&
      hostPreviewStreamRef.current
    ) {
      if (hostPreviewVideoRef.current.srcObject !== hostPreviewStreamRef.current) {
        hostPreviewVideoRef.current.srcObject = hostPreviewStreamRef.current;
      }
      hostPreviewVideoRef.current.play().catch(() => {});
    }
  }, [
    hasActiveHostRelay,
    hasDirectHostVideo,
    hostRelayStreamTick,
    minimized,
    cinemaMode,
    activeSession?.id,
    hostRelayStats?.paused,
  ]);

  // Sync host local monitor mute & personal volume (with smart room-mic auto-ducking!) cleanly without affecting viewers!
  useEffect(() => {
    broadcasterRef.current?.setLocalMonitorMuted(muted);
    livekitPublisherRef.current?.setLocalMonitorVolume(effectiveMovieVolume);
    if (html5VideoRef.current) {
      html5VideoRef.current.muted = muted;
      html5VideoRef.current.volume = Math.max(0, Math.min(1, effectiveMovieVolume));
    }
  }, [muted, effectiveMovieVolume]);

  // Fixed Hybrid Auto-Fading Floating Live Chat Comments (independent per-message timer so new comments NEVER cancel earlier fades!)
  useEffect(() => {
    const sid = activeSession?.id ?? null;
    if (!sid || activeSession?.scopeType !== 'room') {
      commentsSeededSessionRef.current = null;
      return;
    }
    if (commentsSeededSessionRef.current !== sid) {
      commentsSeededSessionRef.current = sid;
      seenCommentIdsRef.current.clear();
      for (const m of roomMessages) seenCommentIdsRef.current.add(m.id);
      return;
    }

    const fresh: Array<{ id: number; nick: string; color: string; text: string }> = [];
    for (const m of roomMessages) {
      if (seenCommentIdsRef.current.has(m.id)) continue;
      seenCommentIdsRef.current.add(m.id);
      if (m.kind !== 'text' || !m.content.trim()) continue;
      fresh.push({
        id: m.id,
        nick: m.senderNickSnapshot,
        color: m.senderColorSnapshot || '#fbbf24',
        text: m.content.trim().slice(0, 120),
      });
    }
    if (fresh.length === 0 || !showFloatingComments) return;

    Promise.resolve().then(() => {
      setFloatingComments((prev) => [...prev, ...fresh].slice(-4));
    });

    for (const item of fresh) {
      const existing = commentTimersRef.current.get(item.id);
      if (existing !== undefined) window.clearTimeout(existing);
      const tid = window.setTimeout(() => {
        commentTimersRef.current.delete(item.id);
        setFloatingComments((prev) => prev.filter((c) => c.id !== item.id));
      }, 5500);
      commentTimersRef.current.set(item.id, tid);
    }
  }, [activeSession?.id, activeSession?.scopeType, roomMessages, showFloatingComments]);

  // Clear all independent floating comment timers ONLY on unmount
  useEffect(() => {
    const timersMap = commentTimersRef.current;
    return () => {
      timersMap.forEach((tid) => window.clearTimeout(tid));
      timersMap.clear();
    };
  }, []);

  const handleRegisterViewerActions = useCallback(
    (actions: LiveKitViewerActions | null) => {
      viewerLiveKitActionsRef.current = actions;
    },
    []
  );

  const handlePollUpdate = useCallback(
    (poll: WatchLivePoll | null, votes: Record<string, number>) => {
      setLivePoll(poll);
      setLivePollVotes(votes);
    },
    []
  );

  const handleSubtitlesAvailableChange = useCallback((available: boolean) => {
    setViewerSubtitlesAvailable(available);
  }, []);

  const handleViewerJoinedToast = useCallback((nick: string) => {
    const clean = (nick || '').trim();
    if (!clean) return;
    localJoinToastSeqCounter += 1;
    const id = `join-${localJoinToastSeqCounter}`;
    setJoinToasts((prev) => [...prev, { id, nick: clean }].slice(-3));
    window.setTimeout(() => {
      setJoinToasts((prev) => prev.filter((x) => x.id !== id));
    }, 2700);
  }, []);

  const handleCommentaryStateChange = useCallback(
    (active: boolean, speaking: boolean) => {
      setCommentaryActive(active);
      setCommentarySpeaking(speaking);
    },
    []
  );

  const handleToggleCommentaryMic = useCallback(async () => {
    const pub = livekitPublisherRef.current;
    const viewerAct = viewerLiveKitActionsRef.current;
    if ((!pub && !viewerAct) || commentaryBusy) return;
    setCommentaryBusy(true);
    try {
      const next = pub
        ? await pub.toggleCommentaryMic(!commentaryActive)
        : await viewerAct!.toggleCommentaryMic(!commentaryActive);
      setCommentaryActive(next);
      onToast?.(
        next
          ? '🎙️ مايك المذيع مفعّل — صوتك يُبث مباشرة للمشاهدين!'
          : '🎙️ تم إغلاق مايك التعليق وعودة صوت الفلم بالكامل',
        'info'
      );
    } catch (err) {
      onToast?.(
        err instanceof Error ? err.message : 'تعذر تشغيل المايكروفون — تأكد من إذن المايك في المتصفح',
        'error'
      );
    } finally {
      setCommentaryBusy(false);
    }
  }, [commentaryActive, commentaryBusy, onToast]);

  const handleToggleFloatingBubbles = useCallback(() => {
    setShowFloatingComments((prev) => {
      if (prev) {
        commentTimersRef.current.forEach((tid) => window.clearTimeout(tid));
        commentTimersRef.current.clear();
        setFloatingComments([]);
      }
      return !prev;
    });
  }, []);

  const stopTabPreview = useCallback(() => {
    if (tabPreviewStreamRef.current) {
      for (const t of tabPreviewStreamRef.current.getTracks()) {
        try {
          t.stop();
        } catch {
          // ignore
        }
      }
      tabPreviewStreamRef.current = null;
    }
    setTabPreviewReady(false);
    setTabPreviewHasAudio(false);
  }, []);

  const stopHostBroadcaster = useCallback(() => {
    if (broadcasterRef.current) {
      broadcasterRef.current.stop();
      broadcasterRef.current = null;
    }
    livekitPublisherRef.current = null;
    hostDirectVideoElRef.current = null;
    hostPreviewStreamRef.current = null;
    hostingSessionIdRef.current = null;
    setHasActiveHostRelay(false);
    setHasDirectHostVideo(false);
    setActiveRelayHasSubtitles(false);
    setHostSubtitleText(null);
    setHostRelayStats(null);
    setLivePoll(null);
    setLivePollVotes({});
    setIncomingRemoteReq(null);
    setCommentaryActive(false);
    setCommentarySpeaking(false);
    setIntermissionState(DEFAULT_INTERMISSION);
    setCountdownState(DEFAULT_COUNTDOWN);
    setScoreboardState(DEFAULT_SCOREBOARD);
    setBookmarks([]);
    setNowNextInfo({ nowTitle: '', summary: '', queue: [] });
    setViewersRoster([]);
    setRosterOpen(false);
    setLiveClock(null);
    setImmersiveTheater(false);
    setActivePanel(null);
  }, []);

  useEffect(() => {
    return () => {
      stopHostBroadcaster();
      stopTabPreview();
    };
  }, [stopHostBroadcaster, stopTabPreview]);

  // Stop local broadcaster automatically if server marks session inactive
  useEffect(() => {
    if (hostingSessionIdRef.current === null) return;
    const stillLive = activeWatchSessions.some(
      (s) => s.id === hostingSessionIdRef.current && s.isActive
    );
    if (!stillLive) {
      Promise.resolve().then(() => {
        stopHostBroadcaster();
      });
    }
  }, [activeWatchSessions, stopHostBroadcaster]);

  const handleCloseStudio = useCallback(() => {
    stopTabPreview();
    if (localFileObjectUrl) {
      URL.revokeObjectURL(localFileObjectUrl);
      setLocalFileObjectUrl(null);
      setLocalFileName(null);
    }
    setLocalFileSizeBytes(0);
    setCandidates([]);
    setSelectedCandidateId(null);
    setCinemanaMovie(null);
    setCinemanaQualityUrl('');
    setCinemanaSubUrl('');
    setPreviewSubCues([]);
    setPreviewSubOverlayText(null);
    setSuggestTabCaptureNotice(null);
    setLaunchError(null);
    setStudioExpanded(false);
    setMediaSummaryInput('');
    setPartyAccessCodeInput('');
    onCloseLaunch();
  }, [localFileObjectUrl, onCloseLaunch, stopTabPreview]);

  // Floating reactions burst listener
  useEffect(() => {
    const reactions = activeSession?.reactions ?? [];
    if (reactions.length === 0) return;
    const fresh: Array<{ id: string; emoji: string; nick: string; leftPct: number }> = [];
    for (const r of reactions) {
      if (!seenReactionIdsRef.current.has(r.id)) {
        seenReactionIdsRef.current.add(r.id);
        fresh.push({
          id: r.id,
          emoji: r.emoji,
          nick: r.nick,
          leftPct: hashOffsetPct(r.id),
        });
      }
    }
    if (fresh.length === 0) return;
    if (seenReactionIdsRef.current.size > 200) {
      seenReactionIdsRef.current.clear();
      for (const r of reactions) seenReactionIdsRef.current.add(r.id);
    }
    if (hideReactions) return;

    Promise.resolve().then(() => {
      setFloatingBurst((prev) => [...prev, ...fresh].slice(-24));
    });
    const idsToRemove = new Set(fresh.map((f) => f.id));
    const t = window.setTimeout(() => {
      setFloatingBurst((prev) => prev.filter((item) => !idsToRemove.has(item.id)));
    }, 3400);
    return () => window.clearTimeout(t);
  }, [activeSession?.reactions, hideReactions]);

  // Viewer drift sync for direct HTML5/HLS URL mode (fires ONLY when server playback state changes, NEVER every 1s!)
  const directSyncId = activeSession?.id ?? null;
  const directSyncEmbed = activeSession?.embedType ?? null;
  const directSyncHost = activeSession?.hostMemberId ?? null;
  const directSyncPlaying = activeSession?.isPlaying ?? false;
  const directSyncSec = activeSession?.playbackSec ?? 0;
  const directSyncUpdatedAt = activeSession?.playbackUpdatedAt ?? '';

  useEffect(() => {
    if (!directSyncId || directSyncEmbed !== 'video') return;
    if (directSyncHost === viewer.memberId) return;
    const vid = html5VideoRef.current;
    if (!vid) return;

    const elapsed = directSyncPlaying
      ? Math.max(0, Math.floor((Date.now() - new Date(directSyncUpdatedAt).getTime()) / 1000))
      : 0;
    const expectedSec = Math.max(0, Number(directSyncSec) + elapsed);
    if (Number.isFinite(vid.duration) && Math.abs(vid.currentTime - expectedSec) > 5.0) {
      try {
        vid.currentTime = expectedSec;
      } catch {
        // ignore
      }
    }
    if (directSyncPlaying && vid.paused) {
      vid.play().catch(() => {});
    } else if (!directSyncPlaying && !vid.paused) {
      vid.pause();
    }
  }, [
    directSyncId,
    directSyncEmbed,
    directSyncHost,
    directSyncPlaying,
    directSyncSec,
    directSyncUpdatedAt,
    viewer.memberId,
  ]);

  const toggleHideReactions = () => {
    setHideReactions((prev) => {
      const next = !prev;
      try {
        window.localStorage.setItem(HIDE_REACTIONS_STORAGE_KEY, next ? '1' : '0');
      } catch {
        // ignore
      }
      if (next) setFloatingBurst([]);
      return next;
    });
  };

  // === STUDIO ACTIONS ===

  async function handleInspectUrl(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = rawInputUrl.trim();
    if (!cleaned || inspecting) return;

    setLaunchError(null);
    setSuggestTabCaptureNotice(null);
    setCandidates([]);
    setSelectedCandidateId(null);
    setCinemanaMovie(null);
    setCinemanaQualityUrl('');
    setCinemanaSubUrl('');
    setPreviewSubCues([]);
    setPreviewSubOverlayText(null);
    setInspecting(true);

    try {
      // 1. Check Cinemana private ISP VOD FIRST directly inside Host's browser!
      const cinemanaId = extractCinemanaIdFromUrl(cleaned);
      if (cinemanaId) {
        const movie = await extractCinemanaMovieFromBrowser(cinemanaId);
        setCinemanaMovie(movie);
        const preferredQ =
          movie.qualities.find((q) => /480/i.test(q.resolution)) ??
          movie.qualities.find((q) => /360/i.test(q.resolution)) ??
          movie.qualities[0];
        setCinemanaQualityUrl(preferredQ.url);
        if (!mediaTitle.trim()) {
          setMediaTitle(movie.title);
        }
        const arSub = movie.subtitles.find((s) => s.lang === 'ar') ?? movie.subtitles[0];
        if (arSub) {
          setCinemanaSubUrl(arSub.url);
          const cues = await fetchAndParseSubtitles(arSub.url);
          setPreviewSubCues(cues);
          setSubtitlesEnabled(cues.length > 0);
        }
        return;
      }

      // 2. Otherwise inspect via server extractor (YouTube, Vimeo, direct MP4/M3U8, clean player)
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/watch-party/inspect`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ url: cleaned }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        notice?: string;
        pageTitle?: string;
        suggestTabCapture?: boolean;
        clientSideExtractor?: string;
        extractorVideoId?: string;
        candidates?: InspectedCandidate[];
      };

      if (!res.ok) {
        setLaunchError(data.error || 'تعذر فحص الرابط');
        return;
      }

      if (data.clientSideExtractor === 'cinemana' && data.extractorVideoId) {
        const movie = await extractCinemanaMovieFromBrowser(data.extractorVideoId);
        setCinemanaMovie(movie);
        const preferredQ =
          movie.qualities.find((q) => /480/i.test(q.resolution)) ?? movie.qualities[0];
        setCinemanaQualityUrl(preferredQ.url);
        if (!mediaTitle.trim()) setMediaTitle(movie.title);
        const arSub = movie.subtitles.find((s) => s.lang === 'ar') ?? movie.subtitles[0];
        if (arSub) {
          setCinemanaSubUrl(arSub.url);
          const cues = await fetchAndParseSubtitles(arSub.url);
          setPreviewSubCues(cues);
          setSubtitlesEnabled(cues.length > 0);
        }
        return;
      }

      if (data.suggestTabCapture || !data.candidates || data.candidates.length === 0) {
        setSuggestTabCaptureNotice(
          data.notice ||
            'لم يُعثر على رابط فيديو مباشر خارجي في هذا الموقع. لحماية المشاهدين من ظهور أي متصفح أو قوائم موقع، استخدم تبويب «التقاط الفيديو من التبويب مع أداة قص الفيديو فقط».'
        );
        return;
      }

      // Keep ONLY video-only candidates (never full webpages!)
      const pureCandidates = data.candidates.filter((c) => c.isVideoOnly);
      if (pureCandidates.length === 0) {
        setSuggestTabCaptureNotice(
          'هذا الموقع يعرض صفحة ويب كاملة بدون رابط فيديو معزول — استخدم «التقاط الفيديو من التبويب مع قص مربع الفيديو فقط» ليظهر للمشاهدين الفلم الصافي فقط!'
        );
        return;
      }

      setCandidates(pureCandidates);
      const rec = pureCandidates.find((c) => c.recommended) ?? pureCandidates[0];
      setSelectedCandidateId(rec.id);
      if (!mediaTitle.trim() && data.pageTitle) {
        setMediaTitle(data.pageTitle);
      }
    } catch (err) {
      setLaunchError(
        err instanceof Error ? err.message : 'تعذر فحص الرابط أو استخراج الفيديو'
      );
    } finally {
      setInspecting(false);
    }
  }

  /**
   * Unified Smart Hybrid Broadcaster Launcher:
   * - Engine 1 (Default): LiveKit Cloud SFU (<1s ultra-low latency, H.264 simulcast, works on iOS/Android/Desktop & ALL ISPs!)
   * - Engine 2 (Fallback): Temporary H.264 MP4/WebM Cloud Relay Buffer (12-20s delay for weak connections!)
   * Both use a fresh GPU-active 320x180 hidden decoder so hardware GPUs NEVER output black screens!
   */
  async function launchLiveBroadcast(opts: {
    sourceType: 'video_url' | 'display_tab' | 'local_file';
    videoUrl?: string;
    startTimeSec?: number;
    displayStream?: MediaStream;
    crop?: NormalizedCropRect;
    subtitles?: SubtitleCue[];
    title: string;
  }) {
    if (!launchRequest || starting) return;
    setLaunchError(null);
    setStarting(true);

    const useLiveKit = broadcastEngine === 'livekit' && livekitAvailable;

    try {
      const mimeType = pickBestRelayMimeType();
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          action: 'start',
          scopeType: launchRequest.scopeType,
          roomId: launchRequest.roomId ?? null,
          peerMemberId: launchRequest.peerMemberId ?? null,
          mode: useLiveKit ? 'livekit' : 'cloud_relay',
          relayMimeType: useLiveKit ? undefined : mimeType,
          relayDelaySec,
          relayQuality,
          mediaTitle: opts.title,
          mediaSummary: mediaSummaryInput.trim() || undefined,
          accessCode: partyAccessCodeInput.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        session?: WatchSessionDTO;
      };
      if (!res.ok || !data.session) {
        setLaunchError(data.error || 'تعذر بدء جلسة البث المباشر');
        return;
      }

      stopHostBroadcaster();

      const sessionId = data.session.id;
      const initialNowNext: WatchNowNextInfo = {
        nowTitle: opts.title,
        summary: mediaSummaryInput.trim(),
        queue: [],
      };
      const commonOpts = {
        slug,
        sessionId,
        quality: relayQuality,
        crop: opts.crop ?? { x: 0, y: 0, w: 1, h: 1 },
        subtitles: opts.subtitles ?? [],
        subtitlesEnabled,
        videoUrl: opts.videoUrl ?? null,
        crossOrigin:
          opts.sourceType === 'video_url' ? ('anonymous' as const) : null,
        startTimeSec: opts.startTimeSec ?? 0,
        revokeObjectUrlOnStop: opts.sourceType === 'local_file',
        displayStream: opts.displayStream ?? null,
        localMuted: muted,
        onStats: (stats: CloudRelayStats) => {
          setHostRelayStats(stats);
        },
        onError: (msg: string) => {
          onToast?.(msg, 'warn');
        },
      };

      const livekitPub = useLiveKit
        ? new LiveKitWatchPublisher({
            ...commonOpts,
            localVolume: effectiveMovieVolume,
            sessionStartedAtMs: data.session.createdAt
              ? new Date(data.session.createdAt).getTime()
              : Date.now(),
            initialNowNext,
            onClockUpdate: (clk) => setLiveClock(clk),
            onSubtitleChange: (txt) => setHostSubtitleText(txt),
            onPollUpdate: (poll, votes) => {
              setLivePoll(poll);
              setLivePollVotes(votes);
            },
            onRemoteRequest: (req) => {
              setIncomingRemoteReq(req);
              onToast?.(`✋ طلب ${req.nick} استلام ريموت التحكم في البث`, 'info');
            },
            onRemoteCommandApplied: (senderNick, act) => {
              const label =
                act.cmd === 'toggle_play'
                  ? 'تبديل التشغيل/الإيقاف'
                  : act.cmd === 'seek_by'
                    ? `تقديم/ترجيع ${act.deltaSec > 0 ? `+${act.deltaSec}` : act.deltaSec}ث`
                    : act.cmd === 'add_bookmark'
                      ? `حفظ لحظة «${act.label}»`
                      : act.cmd === 'intermission'
                        ? 'تحديث الاستراحة'
                        : act.cmd === 'scoreboard'
                          ? 'تحديث نتيجة المباراة'
                          : 'تحكم بالريموت';
              onToast?.(`🎮 ${senderNick}: ${label}`, 'info');
            },
            onIntermissionChange: (st) => setIntermissionState(st),
            onCountdownChange: (st) => setCountdownState(st),
            onScoreboardChange: (st) => setScoreboardState(st),
            onBookmarksChange: (items) => setBookmarks(items),
            onNowNextChange: (info) => setNowNextInfo(info),
            onCommentaryStateChange: handleCommentaryStateChange,
            onViewersChange: (list) => setViewersRoster(list),
            onViewerJoined: handleViewerJoinedToast,
          })
        : null;

      const broadcaster: HostBroadcastController & {
        start(localMuted?: boolean): Promise<MediaStream>;
      } =
        livekitPub ??
        new CloudRelayBroadcaster({
          ...commonOpts,
          chunkDurationMs: 4000,
        });

      let previewStream: MediaStream;
      try {
        previewStream = await broadcaster.start(muted);
      } catch (startErr) {
        broadcaster.stop();
        // Clean up the newly created session on server if broadcaster failed to initialize
        void fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ action: 'stop', sessionId }),
        }).catch(() => {});
        throw startErr;
      }

      broadcasterRef.current = broadcaster;
      livekitPublisherRef.current = livekitPub;
      const directEl = livekitPub?.getDirectVideoElement() ?? null;
      hostDirectVideoElRef.current = directEl;
      hostPreviewStreamRef.current = previewStream;
      hostingSessionIdRef.current = sessionId;
      setHasActiveHostRelay(true);
      setHasDirectHostVideo(Boolean(directEl));
      setActiveRelayHasSubtitles(Boolean(opts.subtitles && opts.subtitles.length > 0));
      setNowNextInfo(initialNowNext);
      setHostRelayStreamTick((t) => t + 1);

      if (opts.displayStream) {
        // Detach ownership from preview ref so handleCloseStudio doesn't stop live capture!
        tabPreviewStreamRef.current = null;
        setTabPreviewReady(false);
        const vt = opts.displayStream.getVideoTracks()[0];
        if (vt) {
          vt.onended = () => {
            stopHostBroadcaster();
            void fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
              method: 'POST',
              headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
              body: JSON.stringify({ action: 'stop', sessionId }),
            }).then(() => onRefreshSync());
          };
        }
      }
      if (opts.sourceType === 'local_file') {
        // Prevent handleCloseStudio from revoking the live local object URL
        setLocalFileObjectUrl(null);
        setLocalFileName(null);
      }

      setSelectedSessionId(sessionId);
      setDismissedSessionIds((prev) => prev.filter((id) => id !== sessionId));
      setMinimized(false);
      setRawInputUrl('');
      setMediaTitle('');
      handleCloseStudio();
      onToast?.(
        useLiveKit
          ? `⚡ بدأ بث «${opts.title}» عبر LiveKit SFU فائق السرعة (${relayQuality}) لجميع الهواتف والدول!`
          : `🚀 بدأ نقل وبث «${opts.title}» عبر السيرفر المؤقت (تأخير ~${relayDelaySec} ثانية • ${relayQuality}) لجميع الدول والشبكات!`,
        'info'
      );
      await onRefreshSync();
    } catch (err) {
      setLaunchError(
        err instanceof Error
          ? err.message
          : 'تعذر بدء البث المباشر — جرّب التبديل إلى محرك السيرفر المؤقت.'
      );
    } finally {
      setStarting(false);
    }
  }

  async function handlePublishCinemana() {
    if (!cinemanaMovie || !cinemanaQualityUrl) return;
    const previewTime = urlPreviewVideoRef.current?.currentTime || 0;
    urlPreviewVideoRef.current?.pause();
    await launchLiveBroadcast({
      sourceType: 'video_url',
      videoUrl: cinemanaQualityUrl,
      startTimeSec: previewTime,
      subtitles: previewSubCues,
      title: mediaTitle.trim() || cinemanaMovie.title,
    });
  }

  async function handlePublishInspectedCandidate() {
    if (!launchRequest || !selectedCandidate || starting) return;

    // If direct video & host opted for LiveKit / Cloud Relay (works across private ISPs/countries!)
    if (
      selectedCandidate.embedType === 'video' &&
      useCloudRelayForDirectUrl &&
      !launchRequest.replaceSessionId
    ) {
      const previewTime = urlPreviewVideoRef.current?.currentTime || 0;
      urlPreviewVideoRef.current?.pause();
      await launchLiveBroadcast({
        sourceType: 'video_url',
        videoUrl: selectedCandidate.url,
        startTimeSec: previewTime,
        subtitles: previewSubCues,
        title: mediaTitle.trim() || 'فيديو مباشر صافي',
      });
      return;
    }

    // Standard YouTube / Direct public video sync
    setLaunchError(null);
    setStarting(true);
    try {
      const isSwap = Boolean(launchRequest.replaceSessionId);
      const payload = isSwap
        ? {
            action: 'sync_state',
            sessionId: launchRequest.replaceSessionId,
            mediaUrl: selectedCandidate.url,
            embedType: selectedCandidate.embedType,
            mediaTitle: mediaTitle.trim() || 'جلسة مشاهدة مشتركة',
            isPlaying: true,
            playbackSec: 0,
          }
        : {
            action: 'start',
            scopeType: launchRequest.scopeType,
            roomId: launchRequest.roomId ?? null,
            peerMemberId: launchRequest.peerMemberId ?? null,
            mode: 'url',
            embedType: selectedCandidate.embedType,
            mediaUrl: selectedCandidate.url,
            mediaTitle: mediaTitle.trim() || undefined,
            mediaSummary: mediaSummaryInput.trim() || undefined,
            accessCode: partyAccessCodeInput.trim() || undefined,
          };

      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify(payload),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        session?: WatchSessionDTO;
      };
      if (!res.ok || !data.session) {
        setLaunchError(data.error || 'تعذر مشاركة الجلسة الآن');
        return;
      }

      setRawInputUrl('');
      setMediaTitle('');
      setSelectedSessionId(data.session.id);
      setDismissedSessionIds((prev) => prev.filter((id) => id !== data.session!.id));
      setMinimized(false);
      handleCloseStudio();
      onToast?.(
        isSwap
          ? 'تم تغيير الفيديو للجميع بنجاح 🎬'
          : 'تمت مشاركة الفيديو الصافي مع الجلسة الآن 🎬',
        'info'
      );
      await onRefreshSync();
    } finally {
      setStarting(false);
    }
  }

  async function handlePickTabForPreview() {
    setLaunchError(null);
    if (!supportsDisplayMedia) {
      setLaunchError(
        'التقاط تبويب المتصفح متاح على متصفحات الكمبيوتر (Chrome / Edge / Brave). على الهاتف استخدم رابط سينمانا/يوتيوب أو ملف من جهازك.'
      );
      return;
    }
    try {
      stopTabPreview();
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: 25, max: 30 },
        },
        audio: true,
      });
      tabPreviewStreamRef.current = stream;
      setTabPreviewHasAudio(stream.getAudioTracks().length > 0);
      setCropRect({ x: 0, y: 0, w: 1, h: 1 });
      setTabPreviewReady(true);

      const vt = stream.getVideoTracks()[0];
      if (vt) {
        vt.onended = () => {
          stopTabPreview();
        };
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      const msgLower = (
        err instanceof Error ? err.message : String(err || '')
      ).toLowerCase();
      if (name === 'NotAllowedError') {
        setLaunchError('تم إلغاء اختيار التبويب — اختر تبويب الفلم لمعاينته وقصه أولاً.');
      } else if (
        name === 'NotSupportedError' ||
        name === 'TypeError' ||
        msgLower.includes('not supported') ||
        msgLower.includes('unsupported')
      ) {
        setLaunchError(
          'متصفحك الحالي أو تطبيق العرض الداخلي لا يدعم التقاط شاشة/تبويب المتصفح. افتح الشات في Chrome أو Edge على الكمبيوتر، أو استخدم تبويب «سينمانا / يوتيوب / رابط» أو «فيلم من جهازك» اللذين يعملان بسلاسة على جميع الهواتف والأجهزة!'
        );
      } else {
        setLaunchError(
          'تعذر التقاط تبويب الفلم في هذا المتصفح — جرّب «سينمانا / يوتيوب / رابط» أو «فيلم من جهازك».'
        );
      }
    }
  }

  async function handlePublishTabRelay() {
    if (!tabPreviewStreamRef.current) return;
    await launchLiveBroadcast({
      sourceType: 'display_tab',
      displayStream: tabPreviewStreamRef.current,
      crop: cropRect,
      title: mediaTitle.trim() || 'بث مباشر للفلم (فيديو صافي مقصوص)',
    });
  }

  function handleLocalFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLaunchError(null);
    if (localFileObjectUrl) URL.revokeObjectURL(localFileObjectUrl);
    const objUrl = URL.createObjectURL(file);
    setLocalFileObjectUrl(objUrl);
    setLocalFileName(file.name);
    setLocalFileSizeBytes(file.size);
    if (!mediaTitle.trim()) {
      setMediaTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 120));
    }
  }

  async function handleLocalSubtitleSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const text = await file.text();
    const cues = parseSubtitlesText(text);
    setPreviewSubCues(cues);
    setSubtitlesEnabled(cues.length > 0);
    onToast?.(
      cues.length > 0
        ? `تم تحميل ملف الترجمة بنجاح (${cues.length} سطر) — ستصل للمشاهدين كنص فائق الوضوح ✅`
        : 'تعذر قراءة ملف الترجمة (.SRT / .VTT)',
      cues.length > 0 ? 'info' : 'warn'
    );
  }

  async function handlePublishLocalFileRelay() {
    if (!localFileObjectUrl) return;
    const previewTime = localFilePreviewRef.current?.currentTime || 0;
    localFilePreviewRef.current?.pause();
    await launchLiveBroadcast({
      sourceType: 'local_file',
      videoUrl: localFileObjectUrl,
      startTimeSec: previewTime,
      subtitles: previewSubCues,
      title: mediaTitle.trim() || localFileName || 'فيلم مباشر من جهاز المضيف',
    });
  }

  const handleStartWatchPoll = useCallback(
    async (question: string, options: string[]) => {
      const cleanQ = question.trim();
      const cleanOpts = options.map((o) => o.trim()).filter(Boolean).slice(0, 3);
      if (!cleanQ || cleanOpts.length < 2) return;

      const pub = livekitPublisherRef.current;
      if (pub) {
        await pub.launchQuickPoll(
          cleanQ,
          cleanOpts,
          viewer.decoratedNick || viewer.nickname
        );
      } else if (isCoHostRemote && viewerLiveKitActionsRef.current) {
        await viewerLiveKitActionsRef.current.sendRemoteCommand({
          cmd: 'launch_poll',
          question: cleanQ,
          options: cleanOpts,
        });
      } else {
        onToast?.('التصويت الحي متاح أثناء البث المباشر عبر LiveKit', 'warn');
        return;
      }

      setActivePanel(null);
      setCustomPollQuestion('');
      setCustomPollOptA('');
      setCustomPollOptB('');
      onToast?.('📊 تم إطلاق التصويت الحي على شاشة البث!', 'info');
    },
    [isCoHostRemote, onToast, viewer.decoratedNick, viewer.nickname]
  );

  // Unified Control Action Dispatcher (works seamlessly for BOTH Host AND Co-Host holding Remote over LiveKit!)
  const dispatchLiveControl = useCallback(
    async (action: WatchRemoteControlAction) => {
      if (!activeSession) return;
      const pub = livekitPublisherRef.current;
      if (pub) {
        switch (action.cmd) {
          case 'toggle_play':
            pub.togglePlayPause();
            break;
          case 'play':
            pub.setPlaying(true);
            break;
          case 'pause':
            pub.setPlaying(false);
            break;
          case 'seek_by':
            pub.seekBy(action.deltaSec);
            break;
          case 'seek_to':
          case 'jump_bookmark':
            pub.seekTo(action.timeSec);
            break;
          case 'intermission':
            await pub.setIntermission(action.state);
            break;
          case 'scoreboard':
            await pub.setScoreboard(action.state);
            break;
          case 'add_bookmark':
            await pub.addBookmark(action.label, viewer.decoratedNick || viewer.nickname);
            break;
        }
        return;
      }

      if (activeSession.embedType === 'livekit' && isCoHostRemote && viewerLiveKitActionsRef.current) {
        await viewerLiveKitActionsRef.current.sendRemoteCommand(action);
        return;
      }

      if (broadcasterRef.current) {
        if (action.cmd === 'toggle_play') broadcasterRef.current.togglePlayPause();
        else if (action.cmd === 'seek_by') broadcasterRef.current.seekBy(action.deltaSec);
      }
    },
    [activeSession, isCoHostRemote, viewer.decoratedNick, viewer.nickname]
  );

  const handleTriggerIntermission = useCallback(
    (minutes: number, msg: string) => {
      const nextState: WatchIntermissionState =
        minutes <= 0
          ? DEFAULT_INTERMISSION
          : {
              active: true,
              message: msg.trim() || '☕ استراحة مؤقتة — نعود بعد قليل',
              resumeAtMs: Date.now() + minutes * 60_000,
            };
      void dispatchLiveControl({ cmd: 'intermission', state: nextState });
      if (minutes > 0) setActivePanel(null);
    },
    [dispatchLiveControl]
  );

  const handleStartPremiereCountdown = useCallback(
    async (seconds: number) => {
      const pub = livekitPublisherRef.current;
      if (!pub || !activeSession) return;
      await pub.startPremiereCountdown(seconds, activeSession.mediaTitle);
      setActivePanel(null);
      if (activeSession.scopeType === 'room') {
        void fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            action: 'announce_countdown',
            sessionId: activeSession.id,
            seconds,
          }),
        }).catch(() => {});
      }
      onToast?.(`⏱️ بدأ عدّاد السهرة التنازلي (${seconds} ثانية) وتم تنبيه الغرفة!`, 'info');
    },
    [activeSession, onToast, slug]
  );

  const handleUpdateScoreboard = useCallback(
    (next: WatchScoreboardState) => {
      setScoreboardState(next);
      void dispatchLiveControl({ cmd: 'scoreboard', state: next });
    },
    [dispatchLiveControl]
  );

  const handleAddBookmark = useCallback(
    (label: string) => {
      void dispatchLiveControl({ cmd: 'add_bookmark', label });
      onToast?.(`🔖 تم حفظ اللحظة: ${label}`, 'info');
    },
    [dispatchLiveControl, onToast]
  );

  const handleJumpBookmark = useCallback(
    (timeSec: number) => {
      void dispatchLiveControl({ cmd: 'jump_bookmark', timeSec });
      onToast?.(`⏩ تم القفز إلى الدقيقة ${formatClock(timeSec)}`, 'info');
    },
    [dispatchLiveControl, onToast]
  );

  const handleRemoveBookmark = useCallback((id: string) => {
    void livekitPublisherRef.current?.removeBookmark(id);
  }, []);

  const handleSaveNowSummary = useCallback(
    (summary: string) => {
      if (!activeSession) return;
      const next: WatchNowNextInfo = {
        nowTitle: nowNextInfo.nowTitle || activeSession.mediaTitle,
        summary,
        queue: nowNextInfo.queue,
      };
      setNowNextInfo(next);
      void livekitPublisherRef.current?.setNowNext(next);
      onToast?.('📝 تم تحديث شريط النبذة للمتأخرين!', 'info');
    },
    [activeSession, nowNextInfo.nowTitle, nowNextInfo.queue, onToast]
  );

  const handleAddQueueItem = useCallback(
    (title: string, url: string) => {
      localQueueSeqCounter += 1;
      const item: WatchQueueItem = {
        id: `q-${localQueueSeqCounter}`,
        title,
        url,
        addedBy: viewer.decoratedNick || viewer.nickname,
      };
      if (livekitPublisherRef.current) {
        void livekitPublisherRef.current.addQueueItem(item);
      } else {
        setNowNextInfo((prev) => ({ ...prev, queue: [...prev.queue, item].slice(0, 12) }));
      }
      onToast?.(`🎬 تمت إضافة «${title}» إلى قائمة التالي!`, 'info');
    },
    [onToast, viewer.decoratedNick, viewer.nickname]
  );

  const handleRemoveQueueItem = useCallback((id: string) => {
    if (livekitPublisherRef.current) {
      void livekitPublisherRef.current.removeQueueItem(id);
    } else {
      setNowNextInfo((prev) => ({
        ...prev,
        queue: prev.queue.filter((q) => q.id !== id),
      }));
    }
  }, []);

  const handlePlayQueueItem = useCallback(
    (item: { id: string; title: string; url: string }) => {
      handleRemoveQueueItem(item.id);
      setRawInputUrl(item.url);
      setMediaTitle(item.title);
      setActivePanel(null);
      if (activeSession && onOpenSwapVideo && activeSession.mode === 'url') {
        onOpenSwapVideo(activeSession);
        return;
      }
      onToast?.(`🎬 تم تجهيز «${item.title}» في استوديو البث لتشغيله التالي!`, 'info');
    },
    [activeSession, handleRemoveQueueItem, onOpenSwapVideo, onToast]
  );

  const handleVerifyAccessCode = useCallback(
    async (code: string) => {
      if (!activeSession || passwordBusy) return;
      setPasswordError(null);
      setPasswordBusy(true);
      try {
        const res = await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            action: 'verify_code',
            sessionId: activeSession.id,
            code,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) {
          setPasswordError(data.error || 'رمز السهرة غير صحيح');
          return;
        }
        setUnlockedSessionIds((prev) =>
          prev.includes(activeSession.id) ? prev : [...prev, activeSession.id]
        );
        onToast?.('🔓 تم فتح السهرة الخاصة — مشاهدة ممتعة!', 'info');
      } finally {
        setPasswordBusy(false);
      }
    },
    [activeSession, onToast, passwordBusy, slug]
  );

  const handleInviteFriend = useCallback(
    async (targetMemberId: number) => {
      if (!activeSession || busyControl) return;
      setBusyControl(true);
      try {
        const res = await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            action: 'invite_friend',
            sessionId: activeSession.id,
            targetMemberId,
          }),
        });
        const data = (await res.json().catch(() => ({}))) as {
          error?: string;
          targetNick?: string;
        };
        if (!res.ok) {
          onToast?.(data.error || 'تعذر إرسال الدعوة', 'error');
          return;
        }
        setActivePanel(null);
        onToast?.(
          `📩 تم إرسال دعوة البث إلى ${data.targetNick || 'صديقك'} عبر الرسائل الخاصة!`,
          'info'
        );
      } finally {
        setBusyControl(false);
      }
    },
    [activeSession, busyControl, onToast, slug]
  );

  const handleVoteLivePoll = useCallback(
    async (optionIndex: number) => {
      if (livekitPublisherRef.current) {
        await livekitPublisherRef.current.voteInPoll(
          optionIndex,
          `m-${viewer.memberId}`,
          viewer.decoratedNick || viewer.nickname
        );
        return;
      }
      if (viewerLiveKitActionsRef.current) {
        await viewerLiveKitActionsRef.current.voteInPoll(optionIndex);
      }
    },
    [viewer.decoratedNick, viewer.memberId, viewer.nickname]
  );

  const handleViewerRequestRemote = useCallback(async () => {
    if (remoteRequestCooldown || !viewerLiveKitActionsRef.current) return;
    setRemoteRequestCooldown(true);
    await viewerLiveKitActionsRef.current.requestRemote();
    onToast?.('✋ تم إرسال طلب الريموت إلى مضيف البث!', 'info');
    window.setTimeout(() => setRemoteRequestCooldown(false), 12_000);
  }, [onToast, remoteRequestCooldown]);

  // === LIVE PLAYER ACTIONS ===

  async function syncPlaybackState(
    sessionId: number,
    patch: { isPlaying?: boolean; playbackSec?: number }
  ) {
    setBusyControl(true);
    try {
      await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          action: 'sync_state',
          sessionId,
          ...patch,
        }),
      });
      await onRefreshSync();
    } finally {
      setBusyControl(false);
    }
  }

  const handleSendReaction = useCallback(
    async (sessionId: number, emoji: string) => {
      if (!hideReactions) {
        localReactionSeqCounter += 1;
        const localId = `opt-${sessionId}-${localReactionSeqCounter}`;
        setFloatingBurst((prev) =>
          [
            ...prev,
            {
              id: localId,
              emoji,
              nick: viewer.decoratedNick,
              leftPct: hashOffsetPct(localId),
            },
          ].slice(-24)
        );
        window.setTimeout(() => {
          setFloatingBurst((prev) => prev.filter((x) => x.id !== localId));
        }, 3400);
      }
      try {
        await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            action: 'react',
            sessionId,
            emoji,
          }),
        });
      } catch {
        // ignore
      }
    },
    [hideReactions, slug, viewer.decoratedNick]
  );

  async function handlePassRemote(sessionId: number, targetMemberId: number | null) {
    setBusyControl(true);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          action: 'pass_remote',
          sessionId,
          targetMemberId,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as { error?: string };
      if (!res.ok) {
        onToast?.(data.error || 'تعذر نقل الريموت', 'error');
        return;
      }
      setActivePanel(null);
      onToast?.(
        targetMemberId
          ? '🎮 تم تسليم ريموت التحكم في البث بنجاح!'
          : '🎮 تم سحب ريموت التحكم بنجاح',
        'info'
      );
      await onRefreshSync();
    } finally {
      setBusyControl(false);
    }
  }

  async function handleStopSession(session: WatchSessionDTO) {
    setBusyControl(true);
    try {
      if (hostingSessionIdRef.current === session.id) {
        stopHostBroadcaster();
      }
      await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ action: 'stop', sessionId: session.id }),
      });
      setCinemaMode(false);
      onToast?.('تم إنهاء جلسة البث وتفريغ السيرفر المؤقت', 'info');
      await onRefreshSync();
    } finally {
      setBusyControl(false);
    }
  }

  async function handleQuickChatSubmit(e: React.FormEvent) {
    e.preventDefault();
    const txt = quickChatDraft.trim();
    if (!txt || sendingQuickChat || !onSendQuickRoomMessage) return;
    setSendingQuickChat(true);
    try {
      await onSendQuickRoomMessage(txt);
      setQuickChatDraft('');
    } finally {
      setSendingQuickChat(false);
    }
  }

  const remoteCandidates = useMemo(() => {
    if (!activeSession) return [];
    return onlineMembers.filter(
      (m) =>
        m.id !== activeSession.hostMemberId &&
        (!activeSession.roomId || m.currentRoomId === activeSession.roomId)
    );
  }, [activeSession, onlineMembers]);

  // Shared Smart Hybrid Broadcast Engine + Quality + Delay bar inside Studio
  const renderRelayConfigBar = () => {
    const usingLiveKit = broadcastEngine === 'livekit' && livekitAvailable;
    return (
      <div className="space-y-2.5 rounded-xl border border-amber-400/25 bg-slate-900/90 p-3">
        {livekitAvailable && (
          <div className="space-y-1">
            <span className="text-[11px] font-bold text-emerald-300">
              محرك البث الذكي (يعمل على كل الدول والآيفون والأندرويد):
            </span>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5">
              <button
                type="button"
                data-testid="watch-engine-livekit"
                onClick={() => setBroadcastEngine('livekit')}
                className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-extrabold transition ${
                  usingLiveKit
                    ? 'bg-emerald-500 text-slate-950 shadow'
                    : 'bg-slate-950 text-slate-300 border border-white/10 hover:bg-white/10'
                }`}
              >
                <Zap className="h-3.5 w-3.5 shrink-0" />
                <span>بث فائق السرعة LiveKit (مُوصى به • فوري)</span>
              </button>
              <button
                type="button"
                data-testid="watch-engine-cloud-relay"
                onClick={() => setBroadcastEngine('cloud_relay')}
                className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-extrabold transition ${
                  !usingLiveKit
                    ? 'bg-amber-500 text-slate-950 shadow'
                    : 'bg-slate-950 text-slate-300 border border-white/10 hover:bg-white/10'
                }`}
              >
                <Radio className="h-3.5 w-3.5 shrink-0" />
                <span>سيرفر مؤقت بتأخير 12-20ث (للإنترنت الضعيف)</span>
              </button>
            </div>
          </div>
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <label className="block space-y-1">
            <span className="text-[11px] font-bold text-amber-300">
              جودة البث:
            </span>
            <select
              data-testid="watch-relay-quality-select"
              value={relayQuality}
              onChange={(e) => setRelayQuality(e.target.value as RelayQualityKey)}
              className="w-full rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1.5 text-xs font-bold text-white outline-none focus:border-amber-400"
            >
              {(Object.keys(RELAY_QUALITY_PRESETS) as RelayQualityKey[]).map((key) => (
                <option key={key} value={key}>
                  {RELAY_QUALITY_PRESETS[key].labelAr}
                </option>
              ))}
            </select>
          </label>

          {usingLiveKit ? (
            <div className="flex items-center rounded-lg border border-emerald-400/25 bg-emerald-500/10 px-3 py-2 text-[11px] font-bold text-emerald-200">
              ⚡ LiveKit Cloud SFU يضبط الدقة تلقائياً (H.264) لكل مشاهد بدون تأخير أو تقطيع!
            </div>
          ) : (
            <div className="space-y-1">
              <span className="text-[11px] font-bold text-amber-300">
                تأخير التخزين المؤقت لمنع التقطيع (ثانية):
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {DELAY_OPTIONS.map((sec) => (
                  <button
                    key={sec}
                    type="button"
                    data-testid={`watch-delay-${sec}`}
                    onClick={() => setRelayDelaySec(sec)}
                    className={`rounded-lg py-1.5 text-xs font-extrabold transition ${
                      relayDelaySec === sec
                        ? 'bg-amber-500 text-slate-950'
                        : 'bg-slate-950 text-slate-300 border border-white/10 hover:bg-white/10'
                    }`}
                  >
                    {sec} ثانية
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      </div>
    );
  };

  // Optional Studio Metadata Fields: Short Summary for Latecomers + Private Party Password Lock
  const renderStudioMetaFields = () => (
    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
      <input
        type="text"
        maxLength={240}
        data-testid="watch-studio-summary-input"
        value={mediaSummaryInput}
        onChange={(e) => setMediaSummaryInput(e.target.value)}
        placeholder="📝 نبذة سريعة لمن يدخل لاحقاً (اختياري)..."
        className="w-full rounded-xl border border-white/15 bg-slate-900 px-3 py-2 text-xs text-white outline-none focus:border-amber-400"
      />
      <div className="relative">
        <Lock className="pointer-events-none absolute right-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-amber-300" />
        <input
          type="text"
          maxLength={32}
          data-testid="watch-access-code-input"
          value={partyAccessCodeInput}
          onChange={(e) => setPartyAccessCodeInput(e.target.value)}
          placeholder="رمز سري لسهرة خاصة (اتركه فارغاً للبث العام)"
          className="w-full rounded-xl border border-white/15 bg-slate-900 pr-8 pl-3 py-2 text-xs text-white outline-none focus:border-amber-400"
        />
      </div>
    </div>
  );

  // Shared video stage renderer (single unified mount across Floating, Minimized Strip, Full Cinema & True Mobile Fullscreen!)
  const renderMediaStage = (inCinema: boolean, isMiniStrip = false) => {
    if (!activeSession) return null;
    const pollVoteValues = Object.values(livePollVotes);
    const totalPollVotes = pollVoteValues.length;
    const myPollChoice = livePollVotes[`m-${viewer.memberId}`];

    const isHostLiveKit =
      activeSession.embedType === 'livekit' &&
      activeSession.hostMemberId === viewer.memberId &&
      hasActiveHostRelay;
    const canControlStageClock =
      (activeSession.embedType === 'livekit' && (isHostLiveKit || isCoHostRemote)) ||
      (activeSession.embedType === 'cloud_relay' &&
        activeSession.hostMemberId === viewer.memberId &&
        hasActiveHostRelay);
    const stageFull = isStageFullscreen || inCinema;
    const clockCurrentSec =
      liveClock?.currentTimeSec ??
      (isHostLiveKit ? hostRelayStats?.currentTimeSec ?? 0 : 0);
    const clockDurationSec =
      liveClock?.durationSec ??
      (isHostLiveKit ? hostRelayStats?.durationSec ?? 0 : 0);
    const clockPaused =
      liveClock?.paused ?? (isHostLiveKit ? Boolean(hostRelayStats?.paused) : false);
    const clockSeekable = Boolean(
      (liveClock?.isSeekable || clockDurationSec > 0) &&
        activeSession.embedType === 'livekit'
    );
    const progressPct =
      clockDurationSec > 0
        ? Math.max(0, Math.min(100, (clockCurrentSec / clockDurationSec) * 100))
        : 100;
    const showCustomStageHud =
      !isMiniStrip &&
      !isSessionLockedForViewer &&
      (activeSession.embedType === 'livekit' || activeSession.embedType === 'cloud_relay');

    return (
      <div
        ref={mediaStageRef}
        data-testid="watch-media-stage"
        onClick={showCustomStageHud ? handleStageSurfaceClick : undefined}
        className={`relative bg-black overflow-hidden select-none ${
          (immersiveTheater || nativeFullscreen) && !isMiniStrip
            ? 'h-full w-full flex-1'
            : isMiniStrip
              ? 'h-9 w-16 shrink-0 rounded-lg border border-white/15'
              : inCinema
                ? 'w-full flex-1 min-h-[200px]'
                : 'w-full aspect-video'
        }`}
      >
        {/* Private Party Password Lock Gate (prevents connecting or viewing frames until code verified!) */}
        {isSessionLockedForViewer ? (
          isMiniStrip ? (
            <div className="flex h-full w-full items-center justify-center bg-slate-950 text-amber-400">
              <Lock className="h-4 w-4" />
            </div>
          ) : (
            <WatchPasswordGate
              mediaTitle={activeSession.mediaTitle}
              hostNick={activeSession.hostNickSnapshot}
              error={passwordError}
              busy={passwordBusy}
              onSubmitCode={(code) => void handleVerifyAccessCode(code)}
            />
          )
        ) : (
          <>
            {/* 1. LiveKit SFU (Zero-Canvas GPU Direct) OR Temporary Cloud Relay Broadcast */}
            {(activeSession.embedType === 'livekit' ||
              activeSession.embedType === 'cloud_relay') && (
              activeSession.hostMemberId === viewer.memberId ? (
                hasActiveHostRelay ? (
                  <div
                    data-testid={
                      activeSession.embedType === 'livekit'
                        ? 'livekit-host-monitor'
                        : 'cloud-relay-host-monitor'
                    }
                    className="relative flex h-full w-full items-center justify-center bg-black"
                  >
                    {hasDirectHostVideo ? (
                      <div
                        ref={hostDirectVideoSlotRef}
                        style={{ filter: cssVideoFilter }}
                        className="h-full w-full"
                      />
                    ) : (
                      <video
                        ref={hostPreviewVideoRef}
                        muted
                        autoPlay
                        playsInline
                        style={{ filter: cssVideoFilter }}
                        className="h-full w-full object-contain"
                      />
                    )}
                    {!isMiniStrip && (
                      <>
                        <div className="absolute top-2 right-2 z-10 flex flex-wrap items-center gap-1.5">
                          {activeSession.embedType === 'livekit' ? (
                            <>
                              <span className="pointer-events-none inline-flex items-center gap-1 rounded-md bg-emerald-600/95 px-2 py-0.5 text-[10px] font-extrabold text-white shadow">
                                <Zap className="h-2.5 w-2.5 animate-pulse" />
                                <span>
                                  بث LiveKit GPU • {activeSession.relayQuality || relayQuality}
                                </span>
                              </span>
                              <button
                                type="button"
                                data-testid="watch-viewers-roster-btn"
                                onClick={() => setRosterOpen((v) => !v)}
                                className="inline-flex items-center gap-1 rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-bold text-amber-200 shadow hover:bg-black/95 transition"
                                title="عرض قائمة من يشاهد معنا الآن"
                              >
                                <Users className="h-2.5 w-2.5" />
                                <span>
                                  مشاهدون:{' '}
                                  {Math.max(
                                    hostRelayStats?.viewerCount ?? 0,
                                    Math.max(0, viewersRoster.length - 1)
                                  )}
                                </span>
                              </button>
                              {commentaryActive && (
                                <span
                                  data-testid="watch-commentary-live-pill"
                                  className={`pointer-events-none inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-extrabold shadow ${
                                    commentarySpeaking
                                      ? 'bg-amber-500 text-slate-950 animate-pulse'
                                      : 'bg-emerald-500/80 text-slate-950'
                                  }`}
                                >
                                  <Mic className="h-2.5 w-2.5" />
                                  <span>{commentarySpeaking ? 'المذيع يتحدث...' : 'مايك المذيع'}</span>
                                </span>
                              )}
                            </>
                          ) : (
                            <>
                              <span className="pointer-events-none inline-flex items-center gap-1 rounded-md bg-rose-600/95 px-2 py-0.5 text-[10px] font-extrabold text-white shadow">
                                <Radio className="h-2.5 w-2.5 animate-pulse" />
                                <span>
                                  بث سحابي مؤقت • {activeSession.relayQuality || relayQuality}
                                </span>
                              </span>
                              {hostRelayStats && hostRelayStats.seqUploaded >= 0 && (
                                <span className="pointer-events-none rounded-md bg-emerald-600/90 px-2 py-0.5 text-[10px] font-bold text-white shadow">
                                  مقطع #{hostRelayStats.seqUploaded + 1} ({hostRelayStats.lastChunkKb} KB)
                                </span>
                              )}
                            </>
                          )}
                        </div>
                        {/* Crisp Eye-Friendly RTL Arabic Subtitles on Host's Own Direct Video Monitor! */}
                        {subtitlesEnabled && hostSubtitleText && (
                          <div
                            dir="rtl"
                            className={`pointer-events-none absolute left-1/2 -translate-x-1/2 z-15 max-w-[92%] whitespace-pre-line rounded-xl bg-black/58 px-3 py-1 text-center font-extrabold leading-snug text-white shadow-lg backdrop-blur-[2px] transition-[bottom] duration-200 ${
                              stageFull
                                ? stageHudVisible
                                  ? 'bottom-20 text-sm sm:text-lg'
                                  : 'bottom-6 text-sm sm:text-lg'
                                : stageHudVisible
                                  ? 'bottom-14 text-[12px] sm:text-sm'
                                  : 'bottom-7 text-[12px] sm:text-sm'
                            }`}
                            style={{
                              textShadow:
                                '0 1px 3px rgba(0,0,0,0.98), 0 2px 10px rgba(0,0,0,0.92)',
                            }}
                          >
                            {hostSubtitleText}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                ) : (
                  <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-2 text-center text-xs text-slate-300">
                    {!isMiniStrip && (
                      <>
                        <p>توقف البث المباشر من جهازك.</p>
                        <button
                          type="button"
                          onClick={() => void handleStopSession(activeSession)}
                          className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white"
                        >
                          إنهاء الجلسة
                        </button>
                      </>
                    )}
                  </div>
                )
              ) : activeSession.embedType === 'livekit' ? (
                <LiveKitViewerPlayer
                  slug={slug}
                  session={activeSession}
                  muted={muted}
                  volume={playerVolume}
                  duckedByRoomMic={effectiveDuckActive}
                  visualFilters={visualFilters}
                  isMiniStrip={isMiniStrip}
                  isFullscreen={stageFull}
                  hudVisible={stageHudVisible}
                  viewerMemberId={viewer.memberId}
                  viewerNick={viewer.decoratedNick || viewer.nickname}
                  subtitleEnabled={viewerSubtitleEnabled && !isMiniStrip}
                  subtitleSize={viewerSubtitleSize}
                  onUnmuteRequest={() => setMuted(false)}
                  onToggleViewersRoster={() => setRosterOpen((v) => !v)}
                  onSubtitlesAvailableChange={handleSubtitlesAvailableChange}
                  onPollUpdate={handlePollUpdate}
                  onIntermissionChange={setIntermissionState}
                  onCountdownChange={setCountdownState}
                  onScoreboardChange={setScoreboardState}
                  onBookmarksChange={setBookmarks}
                  onNowNextChange={setNowNextInfo}
                  onCommentaryStateChange={handleCommentaryStateChange}
                  onClockUpdate={setLiveClock}
                  onViewersChange={setViewersRoster}
                  onViewerJoined={handleViewerJoinedToast}
                  onRegisterActions={handleRegisterViewerActions}
                />
              ) : (
                <CloudRelayViewerPlayer
                  slug={slug}
                  session={activeSession}
                  muted={muted}
                  onUnmuteRequest={() => setMuted(false)}
                />
              )
            )}

            {/* 2. Zero-Reload Synchronized YouTube Player (postMessage API — NEVER reloads every second!) */}
            {activeSession.embedType === 'youtube' && activeSession.mediaUrl && (
              <div className="h-full w-full" style={{ filter: cssVideoFilter }}>
                <YouTubeSyncPlayer
                  sessionId={activeSession.id}
                  mediaUrl={activeSession.mediaUrl}
                  mediaTitle={activeSession.mediaTitle}
                  isHost={activeSession.hostMemberId === viewer.memberId}
                  isPlaying={activeSession.isPlaying}
                  playbackSec={activeSession.playbackSec}
                  playbackUpdatedAt={activeSession.playbackUpdatedAt}
                  muted={muted}
                  volume={effectiveMovieVolume}
                  syncEpoch={ytSyncEpoch}
                  onUnmuteRequest={() => setMuted(false)}
                />
              </div>
            )}

            {/* 3. Direct Public Video / HLS */}
            {activeSession.embedType === 'video' && activeSession.mediaUrl && (
              <div
                data-testid="direct-video-player"
                className="relative h-full w-full"
                style={{ filter: cssVideoFilter }}
              >
                <HlsVideoPlayer
                  src={activeSession.mediaUrl}
                  videoRef={html5VideoRef}
                  autoPlay={activeSession.isPlaying}
                  muted={muted}
                  onUnmuteRequest={() => setMuted(false)}
                  className="h-full w-full object-contain"
                  onPlay={(e) => {
                    if (!canControlActiveSession) return;
                    const now = Date.now();
                    if (now - lastHostSyncAtRef.current < 1500) return;
                    lastHostSyncAtRef.current = now;
                    void syncPlaybackState(activeSession.id, {
                      isPlaying: true,
                      playbackSec: Math.floor(e.currentTarget.currentTime),
                    });
                  }}
                  onPause={(e) => {
                    if (!canControlActiveSession) return;
                    const now = Date.now();
                    if (now - lastHostSyncAtRef.current < 1500) return;
                    lastHostSyncAtRef.current = now;
                    void syncPlaybackState(activeSession.id, {
                      isPlaying: false,
                      playbackSec: Math.floor(e.currentTarget.currentTime),
                    });
                  }}
                  onSeeked={(e) => {
                    if (!canControlActiveSession) return;
                    const now = Date.now();
                    if (now - lastHostSyncAtRef.current < 1200) return;
                    lastHostSyncAtRef.current = now;
                    void syncPlaybackState(activeSession.id, {
                      isPlaying: !e.currentTarget.paused,
                      playbackSec: Math.floor(e.currentTarget.currentTime),
                    });
                  }}
                />
              </div>
            )}

            {/* 4. Isolated Known Video Player Embed (Vimeo/Dailymotion) */}
            {activeSession.embedType === 'embed' && activeSession.mediaUrl && (
              <iframe
                src={activeSession.mediaUrl}
                title={activeSession.mediaTitle}
                style={{ filter: cssVideoFilter }}
                className="h-full w-full"
                allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                allowFullScreen
              />
            )}

            {/* Live Sports Match Scoreboard Overlay */}
            {!isMiniStrip && <WatchScoreboardOverlay scoreboard={scoreboardState} />}

            {/* Fixed Auto-Fading Floating Live Chat Comments Overlay (zero-collision with Scoreboard & Subtitles!) */}
            {!isMiniStrip && showFloatingComments && (
              <WatchFloatingCommentsOverlay
                comments={floatingComments}
                hasScoreboard={scoreboardState.active}
              />
            )}

            {/* Now Playing Summary & Up-Next Queue Ticker (auto-hides while bottom HUD is shown!) */}
            {!isMiniStrip && (
              <WatchNowNextTicker
                info={nowNextInfo}
                fallbackSummary={activeSession.mediaSummary}
                hidden={showCustomStageHud && stageHudVisible}
              />
            )}

            {/* Sleek Auto-Hiding Cinema Touch HUD (Real Synced Clock, Scrubber, Mobile Fullscreen & Subtitles Controls!) */}
            {showCustomStageHud && (
              <div
                data-testid="watch-stage-hud"
                onClick={(e) => e.stopPropagation()}
                className={`absolute inset-x-0 bottom-0 z-25 bg-gradient-to-t from-black/90 via-black/55 to-transparent px-2.5 pt-5 pb-2 transition-opacity duration-200 ${
                  stageHudVisible
                    ? 'opacity-100 pointer-events-auto'
                    : 'opacity-0 pointer-events-none'
                }`}
              >
                {/* Synced Movie Timeline Scrubber (Interactive for Host & Co-Host Remote, Live Progress Bar for Viewers!) */}
                {clockSeekable && clockDurationSec > 0 && (
                  <div className="mb-1.5 flex items-center gap-2">
                    {canControlStageClock ? (
                      <input
                        type="range"
                        data-testid="watch-timeline-scrubber"
                        min={0}
                        max={Math.max(1, Math.floor(clockDurationSec))}
                        value={Math.min(
                          Math.floor(clockDurationSec),
                          Math.floor(clockCurrentSec)
                        )}
                        onChange={(e) => {
                          const target = Number(e.target.value);
                          setLiveClock((prev) =>
                            prev ? { ...prev, currentTimeSec: target } : prev
                          );
                          void dispatchLiveControl({ cmd: 'seek_to', timeSec: target });
                          revealStageHud();
                        }}
                        className="h-1.5 w-full cursor-pointer accent-amber-400"
                        aria-label="شريط التقدّم الفعلي للفلم"
                      />
                    ) : (
                      <div
                        data-testid="watch-timeline-progress"
                        className="h-1 w-full overflow-hidden rounded-full bg-white/25"
                      >
                        <div
                          className="h-full rounded-full bg-amber-400 transition-all duration-500"
                          style={{ width: `${progressPct}%` }}
                        />
                      </div>
                    )}
                  </div>
                )}

                <div className="flex items-center justify-between gap-2 text-[10.5px] text-white">
                  {/* Right side (RTL): Real Synced Broadcast/Movie Clock + Quick Play/Seek in Fullscreen */}
                  <div className="flex items-center gap-1.5 min-w-0">
                    {canControlStageClock && isStageFullscreen && (
                      <div className="flex items-center gap-1">
                        <button
                          type="button"
                          onClick={() => {
                            void dispatchLiveControl({ cmd: 'seek_by', deltaSec: -10 });
                            revealStageHud();
                          }}
                          className="rounded-md bg-white/15 px-1.5 py-1 font-mono text-[10px] font-bold hover:bg-white/25"
                        >
                          -10
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void dispatchLiveControl({ cmd: 'toggle_play' });
                            revealStageHud();
                          }}
                          className="flex h-7 w-7 items-center justify-center rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400"
                        >
                          {clockPaused ? (
                            <Play className="h-3.5 w-3.5" />
                          ) : (
                            <Pause className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void dispatchLiveControl({ cmd: 'seek_by', deltaSec: 10 });
                            revealStageHud();
                          }}
                          className="rounded-md bg-white/15 px-1.5 py-1 font-mono text-[10px] font-bold hover:bg-white/25"
                        >
                          +10
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void dispatchLiveControl({ cmd: 'seek_by', deltaSec: 90 });
                            revealStageHud();
                          }}
                          className="rounded-md bg-amber-500/25 border border-amber-400/40 px-1.5 py-1 text-[10px] font-extrabold text-amber-200"
                        >
                          +90ث
                        </button>
                      </div>
                    )}

                    <span
                      data-testid="watch-synced-clock"
                      className="inline-flex items-center gap-1 rounded-md bg-black/55 px-2 py-0.5 font-mono text-[10.5px] font-bold text-amber-200 whitespace-nowrap"
                    >
                      {clockDurationSec > 0 ? (
                        <>
                          <span>{clockPaused ? '⏸' : '▶'}</span>
                          <span>
                            {formatClock(clockCurrentSec)} / {formatClock(clockDurationSec)}
                          </span>
                        </>
                      ) : (
                        <>
                          <span className="h-1.5 w-1.5 rounded-full bg-rose-500 animate-pulse" />
                          <span>مباشر • {formatClock(clockCurrentSec)}</span>
                        </>
                      )}
                    </span>
                  </div>

                  {/* Left side (RTL): Mute, Fullscreen Subtitles/Comments Toggles & True Container Fullscreen Button! */}
                  <div className="flex items-center gap-1 shrink-0">
                    {isStageFullscreen &&
                      activeSession.embedType === 'livekit' &&
                      activeSession.hostMemberId !== viewer.memberId &&
                      viewerSubtitlesAvailable && (
                        <>
                          <button
                            type="button"
                            onClick={() => {
                              setViewerSubtitleEnabled((v) => !v);
                              revealStageHud();
                            }}
                            className={`rounded-md px-2 py-1 text-[10px] font-bold ${
                              viewerSubtitleEnabled
                                ? 'bg-emerald-500/30 text-emerald-200'
                                : 'bg-white/15 text-slate-300'
                            }`}
                          >
                            ترجمة
                          </button>
                          {viewerSubtitleEnabled && (
                            <button
                              type="button"
                              onClick={() => {
                                setViewerSubtitleSize((s) =>
                                  s === 'sm' ? 'md' : s === 'md' ? 'lg' : 'sm'
                                );
                                revealStageHud();
                              }}
                              className="rounded-md bg-white/15 px-1.5 py-1 text-[10px] font-extrabold text-white"
                              title="حجم الترجمة"
                            >
                              {viewerSubtitleSize === 'sm'
                                ? 'أ-'
                                : viewerSubtitleSize === 'lg'
                                  ? 'أ+'
                                  : 'أ'}
                            </button>
                          )}
                        </>
                      )}

                    {isStageFullscreen && activeSession.scopeType === 'room' && (
                      <button
                        type="button"
                        onClick={() => {
                          handleToggleFloatingBubbles();
                          revealStageHud();
                        }}
                        className={`rounded-md px-2 py-1 text-[10px] font-bold ${
                          showFloatingComments
                            ? 'bg-sky-500/30 text-sky-200'
                            : 'bg-white/15 text-slate-300'
                        }`}
                      >
                        تعليقات
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => {
                        setMuted((m) => !m);
                        revealStageHud();
                      }}
                      className="flex h-7 w-7 items-center justify-center rounded-md bg-white/15 text-white hover:bg-white/25"
                      title={muted ? 'تشغيل الصوت' : 'كتم الصوت'}
                    >
                      {muted ? (
                        <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" />
                      )}
                    </button>

                    <button
                      type="button"
                      data-testid="watch-fullscreen-btn"
                      onClick={() => void handleToggleStageFullscreen()}
                      className="flex h-7 items-center gap-1 rounded-md bg-amber-500/90 px-2 text-[10px] font-extrabold text-slate-950 hover:bg-amber-400"
                      title={
                        isStageFullscreen
                          ? 'الخروج من ملء الشاشة'
                          : 'ملء الشاشة الكامل مع بقاء الترجمة والتعليقات'
                      }
                    >
                      {isStageFullscreen ? (
                        <>
                          <Minimize className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">خروج</span>
                        </>
                      ) : (
                        <>
                          <Maximize className="h-3.5 w-3.5" />
                          <span className="hidden sm:inline">ملء الشاشة</span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </div>
            )}

            {/* Live Viewer Join Pill Toast */}
            {!isMiniStrip && <WatchJoinToastOverlay joinToasts={joinToasts} />}

            {/* Live Viewers Roster Popover */}
            {!isMiniStrip && (
              <WatchViewersRosterPopover
                open={rosterOpen}
                viewers={viewersRoster}
                coHostMemberId={activeSession.coHostMemberId}
                onClose={() => setRosterOpen(false)}
              />
            )}

            {/* Intermission Curtain Overlay (works on ALL modes including Tab Capture!) */}
            {!isMiniStrip && (
              <WatchIntermissionOverlay
                state={intermissionState}
                canControl={canControlActiveSession}
                onResume={() => handleTriggerIntermission(0, '')}
              />
            )}

            {/* Premiere Countdown Curtain Overlay */}
            {!isMiniStrip && (
              <WatchCountdownOverlay
                state={countdownState}
                canControl={isHostOrAdmin}
                onSkipNow={() => void livekitPublisherRef.current?.finishPremiereCountdown()}
              />
            )}

            {/* Interactive Live Watch Poll Overlay Card */}
            {!isMiniStrip && livePoll && (
              <div
                data-testid="watch-live-poll-card"
                onClick={(e) => e.stopPropagation()}
                className={`absolute ${
                  showCustomStageHud && stageHudVisible ? 'bottom-16' : 'bottom-7'
                } right-2.5 z-25 w-[min(90%,250px)] rounded-2xl border border-amber-400/45 bg-slate-950/90 p-2.5 text-white shadow-2xl backdrop-blur-md space-y-2 transition-[bottom] duration-200`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-[11px] font-extrabold text-amber-300 leading-snug">
                      {livePoll.question}
                    </p>
                    <p className="text-[9px] text-slate-400">
                      تصويت حي • {totalPollVotes} صوت
                    </p>
                  </div>
                  {activeSession.hostMemberId === viewer.memberId && (
                    <button
                      type="button"
                      onClick={() => void livekitPublisherRef.current?.closeLivePoll()}
                      className="rounded bg-white/10 p-0.5 text-slate-300 hover:bg-white/20"
                      title="إغلاق التصويت"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  )}
                </div>
                <div className="space-y-1.5">
                  {livePoll.options.map((opt, idx) => {
                    const count = pollVoteValues.filter((v) => v === idx).length;
                    const pct =
                      totalPollVotes > 0 ? Math.round((count / totalPollVotes) * 100) : 0;
                    const picked = myPollChoice === idx;
                    return (
                      <button
                        key={`${livePoll.id}-${idx}`}
                        type="button"
                        data-testid={`watch-poll-option-${idx}`}
                        onClick={() => void handleVoteLivePoll(idx)}
                        className={`relative w-full overflow-hidden rounded-lg border px-2.5 py-1.5 text-right text-[11px] font-bold transition ${
                          picked
                            ? 'border-emerald-400 bg-emerald-500/20 text-white'
                            : 'border-white/15 bg-white/5 text-slate-200 hover:bg-white/15'
                        }`}
                      >
                        <div
                          className="pointer-events-none absolute inset-y-0 right-0 bg-amber-400/25 transition-all duration-300"
                          style={{ width: `${pct}%` }}
                        />
                        <div className="relative flex items-center justify-between gap-2">
                          <span className="truncate">{opt}</span>
                          <span className="shrink-0 font-mono text-[10px] text-amber-200">
                            {pct}% ({count})
                          </span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Incoming Remote Request Banner for Host (1-click Accept!) */}
            {!isMiniStrip &&
              incomingRemoteReq &&
              isHostOrAdmin &&
              activeSession.scopeType === 'room' && (
                <div
                  data-testid="watch-remote-request-banner"
                  onClick={(e) => e.stopPropagation()}
                  className={`absolute ${
                    showCustomStageHud && stageHudVisible ? 'bottom-16' : 'bottom-7'
                  } left-2.5 z-25 flex items-center gap-2 rounded-xl border border-indigo-400/50 bg-indigo-950/92 px-3 py-2 text-[11px] text-white shadow-xl backdrop-blur-md transition-[bottom] duration-200`}
                >
                  <span>✋ طلب {incomingRemoteReq.nick} الريموت</span>
                  <button
                    type="button"
                    onClick={() => {
                      const req = incomingRemoteReq;
                      setIncomingRemoteReq(null);
                      void handlePassRemote(activeSession.id, req.memberId);
                    }}
                    className="rounded-lg bg-emerald-500 px-2 py-0.5 text-[10px] font-extrabold text-slate-950 hover:bg-emerald-400"
                  >
                    تسليم
                  </button>
                  <button
                    type="button"
                    onClick={() => setIncomingRemoteReq(null)}
                    className="text-slate-300 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
              )}

            {/* Live Floating Emoji Rain Overlay (hideable per viewer!) */}
            {!isMiniStrip && !hideReactions && floatingBurst.length > 0 && (
              <div className="pointer-events-none absolute inset-0 z-20 overflow-hidden">
                {floatingBurst.map((item) => (
                  <div
                    key={item.id}
                    style={{ left: `${item.leftPct}%` }}
                    className="animate-watch-float absolute bottom-3 flex flex-col items-center drop-shadow-[0_2px_8px_rgba(0,0,0,0.85)]"
                  >
                    <span className="text-2xl sm:text-3xl leading-none">{item.emoji}</span>
                    <span className="mt-0.5 rounded-full bg-black/65 px-1.5 py-0.5 text-[9px] font-bold text-amber-200 whitespace-nowrap">
                      {item.nick.slice(0, 14)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </>
        )}
      </div>
    );
  };

  // Shared Cinema Studio Pro Modern Controls Footer + Mobile-First Studio Hub
  const renderControlsFooter = () => {
    if (!activeSession) return null;
    if (isSessionLockedForViewer) {
      return (
        <div className="bg-slate-900/95 border-t border-white/10 px-3 py-2 text-center text-[11px] font-bold text-amber-200">
          🔒 أدخل رمز السهرة أعلاه للمشاهدة والتفاعل مع الجميع
        </div>
      );
    }

    const isHostCloudRelay =
      (activeSession.embedType === 'cloud_relay' ||
        activeSession.embedType === 'livekit') &&
      activeSession.hostMemberId === viewer.memberId &&
      hasActiveHostRelay;
    const isLiveKitCoHostControlled =
      activeSession.embedType === 'livekit' && isCoHostRemote;
    const canControlLiveKitShow = isHostCloudRelay || isLiveKitCoHostControlled;
    const isSyncedDirectMode =
      activeSession.mode === 'url' || activeSession.mode === 'local_file';

    const clockPaused =
      liveClock?.paused ?? (isHostCloudRelay ? Boolean(hostRelayStats?.paused) : false);
    const inviteCandidates = onlineMembers.filter((m) => m.id !== viewer.memberId);
    const hasActiveToolHighlight =
      scoreboardState.active ||
      commentaryActive ||
      intermissionState.active ||
      countdownState.active ||
      visualFilters.preset !== 'default' ||
      ghostOpacity;

    return (
      <div className="bg-slate-900/95 border-t border-white/10 px-2.5 py-2 space-y-2 max-h-[45vh] overflow-y-auto">
        {/* Row 1: Sleek Primary Bar — Reactions + Comments + Subtitles + Modern Studio Tools Hub */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1">
            {REACTION_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => void handleSendReaction(activeSession.id, emoji)}
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/8 text-sm hover:bg-amber-500/25 hover:scale-110 active:scale-95 transition"
                title={`أرسل تفاعل ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1">
            {/* Independent Viewer Arabic Subtitle Quick Toggle + Size Cycler */}
            {activeSession.embedType === 'livekit' &&
              activeSession.hostMemberId !== viewer.memberId &&
              viewerSubtitlesAvailable && (
                <div className="inline-flex items-center">
                  <button
                    type="button"
                    data-testid="viewer-toggle-subtitles-btn"
                    onClick={() => setViewerSubtitleEnabled((v) => !v)}
                    className={`inline-flex h-7 items-center gap-1 rounded-r-lg px-2 text-[10px] font-bold transition ${
                      viewerSubtitleEnabled
                        ? 'bg-emerald-500/25 text-emerald-200'
                        : 'bg-slate-800 text-slate-400'
                    }`}
                    title="إظهار أو إخفاء الترجمة العربية لديك فقط"
                  >
                    <Subtitles className="h-3.5 w-3.5" />
                    <span className="hidden sm:inline">
                      {viewerSubtitleEnabled ? 'ترجمة' : 'مخفية'}
                    </span>
                  </button>
                  {viewerSubtitleEnabled && (
                    <button
                      type="button"
                      data-testid="viewer-subtitle-size-btn"
                      onClick={() =>
                        setViewerSubtitleSize((s) =>
                          s === 'sm' ? 'md' : s === 'md' ? 'lg' : 'sm'
                        )
                      }
                      className="h-7 rounded-l-lg bg-emerald-500/15 px-1.5 text-[10px] font-extrabold text-emerald-200 hover:bg-emerald-500/30"
                      title="تغيير حجم خط الترجمة"
                    >
                      {viewerSubtitleSize === 'sm'
                        ? 'أ-'
                        : viewerSubtitleSize === 'lg'
                          ? 'أ+'
                          : 'أ'}
                    </button>
                  )}
                </div>
              )}

            {/* Hybrid Quick Comments Drawer Button */}
            {activeSession.scopeType === 'room' && (
              <button
                type="button"
                data-testid="watch-comments-drawer-btn"
                onClick={() => togglePanel('comments')}
                className={`inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[10.5px] font-extrabold transition ${
                  activePanel === 'comments'
                    ? 'bg-sky-500 text-slate-950 shadow'
                    : showFloatingComments
                      ? 'bg-sky-500/20 text-sky-200 hover:bg-sky-500/30'
                      : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
                }`}
                title="فتح لوحة التعليقات السريعة وإرسال تعليق فوق البث"
              >
                <MessageSquare className="h-3.5 w-3.5" />
                <span>تعليقات</span>
              </button>
            )}

            {/* Modern Unified Studio Tools Hub Button (keeps Mobile 360px razor-clean!) */}
            <button
              type="button"
              data-testid="watch-tools-menu-btn"
              onClick={() => togglePanel('tools')}
              className={`relative inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[10.5px] font-extrabold transition ${
                activePanel !== null && activePanel !== 'comments'
                  ? 'bg-amber-500 text-slate-950 shadow'
                  : 'bg-white/10 text-amber-200 hover:bg-white/20'
              }`}
              title="فتح مركز أدوات البث والتحكم الكامل"
            >
              <SlidersHorizontal className="h-3.5 w-3.5" />
              <span>أدوات</span>
              {hasActiveToolHighlight && activePanel !== 'tools' && (
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />
              )}
            </button>
          </div>
        </div>

        {/* Row 2: Role-Aware Playback Capsule (Clean Co-Host Remote & Host Transport OR Viewer Quick Strip!) */}
        <div className="flex flex-wrap items-center justify-between gap-1.5 text-[11px]">
          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
            {isCoHostRemote ? (
              <span
                data-testid="watch-cohost-remote-badge"
                className="inline-flex items-center gap-1 rounded-full bg-indigo-500/25 border border-indigo-400/50 px-2.5 py-0.5 text-[10px] font-extrabold text-indigo-200"
              >
                <Gamepad2 className="h-3 w-3 text-indigo-300" />
                <span>الريموت معك</span>
              </span>
            ) : activeSession.coHostNickSnapshot ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-indigo-500/20 border border-indigo-400/35 px-2 py-0.5 text-[10px] font-bold text-indigo-200">
                <Gamepad2 className="h-3 w-3" />
                <span className="max-w-[110px] truncate">{activeSession.coHostNickSnapshot}</span>
                {isHostOrAdmin && (
                  <button
                    type="button"
                    disabled={busyControl}
                    onClick={() => void handlePassRemote(activeSession.id, null)}
                    className="mr-0.5 rounded bg-rose-600/85 px-1.5 py-0.2 text-[9px] font-extrabold text-white hover:bg-rose-500"
                  >
                    سحب
                  </button>
                )}
              </span>
            ) : isSyncedDirectMode ? (
              <span className="font-mono text-amber-300">
                {activeSession.isPlaying ? '▶' : '⏸'}{' '}
                {formatClock(estimatePlaybackSec(activeSession))}
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-300">
                <Zap className="h-3 w-3" />
                <span>{isHostCloudRelay ? 'أنت المضيف' : 'بث مباشر متزامن'}</span>
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {/* Ergonomic Touch-Friendly Transport Capsule for BOTH Host & Co-Host Remote! */}
            {canControlLiveKitShow && (
              <div className="inline-flex items-center gap-1 rounded-xl bg-slate-950/75 border border-white/10 p-0.5">
                {isHostCloudRelay && activeRelayHasSubtitles && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubtitlesEnabled((prev) => {
                        const next = !prev;
                        broadcasterRef.current?.setSubtitlesEnabled(next);
                        return next;
                      });
                    }}
                    className={`flex h-7 w-7 items-center justify-center rounded-lg transition ${
                      subtitlesEnabled
                        ? 'bg-emerald-500/25 text-emerald-200'
                        : 'text-slate-400 hover:bg-white/10'
                    }`}
                    title="تشغيل/إيقاف الترجمة العربية"
                  >
                    <Subtitles className="h-3.5 w-3.5" />
                  </button>
                )}
                <button
                  type="button"
                  data-testid="watch-seek-back-10"
                  onClick={() => void dispatchLiveControl({ cmd: 'seek_by', deltaSec: -10 })}
                  className="h-7 rounded-lg px-2 font-mono text-[10.5px] font-bold text-slate-200 hover:bg-white/15"
                  title="رجوع 10 ثوانٍ"
                >
                  -10
                </button>
                <button
                  type="button"
                  data-testid="watch-play-pause-btn"
                  onClick={() => void dispatchLiveControl({ cmd: 'toggle_play' })}
                  className="flex h-7 w-9 items-center justify-center rounded-lg bg-amber-500 text-slate-950 shadow hover:bg-amber-400"
                  title={clockPaused ? 'تشغيل الفلم' : 'إيقاف مؤقت'}
                >
                  {clockPaused ? (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  ) : (
                    <Pause className="h-3.5 w-3.5 fill-current" />
                  )}
                </button>
                <button
                  type="button"
                  data-testid="watch-seek-fwd-10"
                  onClick={() => void dispatchLiveControl({ cmd: 'seek_by', deltaSec: 10 })}
                  className="h-7 rounded-lg px-2 font-mono text-[10.5px] font-bold text-slate-200 hover:bg-white/15"
                  title="تقديم 10 ثوانٍ"
                >
                  +10
                </button>
                <button
                  type="button"
                  data-testid="watch-skip-intro-btn"
                  onClick={() => void dispatchLiveControl({ cmd: 'seek_by', deltaSec: 90 })}
                  className="inline-flex h-7 items-center gap-0.5 rounded-lg bg-amber-500/20 px-2 text-[10px] font-extrabold text-amber-200 hover:bg-amber-500/35"
                  title="تخطي المقدمة (+90 ثانية)"
                >
                  <SkipForward className="h-3 w-3" />
                  <span>+90ث</span>
                </button>
              </div>
            )}

            {/* Quick 1-Tap Commentary Mic right on bar (Host OR Co-Host Remote Holder!) */}
            {(isHostCloudRelay || isCoHostRemote) && activeSession.embedType === 'livekit' && (
              <button
                type="button"
                disabled={commentaryBusy}
                data-testid="watch-commentary-mic-btn"
                onClick={() => void handleToggleCommentaryMic()}
                className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[10px] font-extrabold transition ${
                  commentaryActive
                    ? commentarySpeaking
                      ? 'bg-amber-500 text-slate-950 animate-pulse'
                      : 'bg-emerald-500 text-slate-950'
                    : 'bg-emerald-500/20 text-emerald-200 hover:bg-emerald-500/30'
                }`}
                title="مايك التعليق الصوتي (متاح للمضيف وصاحب الريموت)"
              >
                {commentaryActive ? <Mic className="h-3.5 w-3.5" /> : <MicOff className="h-3.5 w-3.5" />}
                <span>{commentaryActive ? 'مذيع حي' : 'مذيع'}</span>
              </button>
            )}

            {/* Request Remote Pill for Regular Viewers */}
            {activeSession.embedType === 'livekit' &&
              activeSession.scopeType === 'room' &&
              !isHostOrAdmin &&
              !isCoHostRemote && (
                <button
                  type="button"
                  disabled={remoteRequestCooldown}
                  data-testid="watch-request-remote-btn"
                  onClick={() => void handleViewerRequestRemote()}
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-indigo-500/20 border border-indigo-400/30 px-2 text-[10px] font-bold text-indigo-200 hover:bg-indigo-500/30 disabled:opacity-45"
                  title="طلب استلام الريموت من مضيف البث"
                >
                  <Hand className="h-3 w-3" />
                  <span>{remoteRequestCooldown ? 'تم الطلب ✓' : 'طلب الريموت'}</span>
                </button>
              )}

            {/* Swap Video Button (for Host OR Co-Host on URL mode) */}
            {canControlActiveSession && activeSession.mode === 'url' && onOpenSwapVideo && (
              <button
                type="button"
                onClick={() => onOpenSwapVideo(activeSession)}
                className="inline-flex h-7 items-center gap-1 rounded-lg bg-white/10 px-2 text-[10px] font-bold text-amber-200 hover:bg-white/20"
              >
                <Sparkles className="h-3 w-3" />
                <span>تغيير</span>
              </button>
            )}

            {/* URL / Direct Video Sync Controls */}
            {isSyncedDirectMode &&
              (canControlActiveSession ? (
                <div className="inline-flex items-center gap-1 rounded-xl bg-slate-950/75 border border-white/10 p-0.5">
                  <button
                    type="button"
                    disabled={busyControl}
                    onClick={() =>
                      void syncPlaybackState(activeSession.id, {
                        playbackSec: Math.max(0, estimatePlaybackSec(activeSession) - 10),
                        isPlaying: activeSession.isPlaying,
                      })
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-white/15 disabled:opacity-40"
                    title="رجوع 10 ثوانٍ"
                  >
                    <Rewind className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busyControl}
                    onClick={() =>
                      void syncPlaybackState(activeSession.id, {
                        isPlaying: !activeSession.isPlaying,
                        playbackSec: estimatePlaybackSec(activeSession),
                      })
                    }
                    className="flex h-7 w-9 items-center justify-center rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-40"
                  >
                    {activeSession.isPlaying ? (
                      <Pause className="h-3.5 w-3.5" />
                    ) : (
                      <Play className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    disabled={busyControl}
                    onClick={() =>
                      void syncPlaybackState(activeSession.id, {
                        playbackSec: estimatePlaybackSec(activeSession) + 10,
                        isPlaying: activeSession.isPlaying,
                      })
                    }
                    className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-white/15 disabled:opacity-40"
                    title="تقديم 10 ثوانٍ"
                  >
                    <FastForward className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    disabled={busyControl}
                    onClick={() =>
                      void syncPlaybackState(activeSession.id, {
                        playbackSec: estimatePlaybackSec(activeSession) + 90,
                        isPlaying: activeSession.isPlaying,
                      })
                    }
                    className="inline-flex h-7 items-center gap-0.5 rounded-lg bg-amber-500/20 px-2 text-[10px] font-extrabold text-amber-200 hover:bg-amber-500/35 disabled:opacity-40"
                    title="تخطي المقدمة (+90 ثانية)"
                  >
                    <SkipForward className="h-3 w-3" />
                    <span>+90ث</span>
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setYtSyncEpoch((e) => e + 1)}
                  className="inline-flex h-7 items-center gap-1 rounded-lg bg-white/10 px-2 text-[10px] font-bold text-slate-200 hover:bg-white/20"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>مزامنة</span>
                </button>
              ))}
          </div>
        </div>

        {/* === MODERN STUDIO TOOLS HUB (Clean 1-Tap Access to EVERY Feature on Mobile & Desktop!) === */}
        {activePanel === 'tools' && (
          <div
            data-testid="watch-tools-hub"
            className="rounded-xl border border-white/15 bg-slate-950/95 p-2.5 space-y-2.5 shadow-xl"
          >
            <div className="flex items-center justify-between border-b border-white/10 pb-1.5">
              <span className="inline-flex items-center gap-1.5 text-[11px] font-extrabold text-amber-300">
                <SlidersHorizontal className="h-3.5 w-3.5" />
                <span>مركز التحكم وأدوات الاستوديو</span>
              </span>
              <button
                type="button"
                onClick={() => setActivePanel(null)}
                className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {/* Personal Volume Slider + Smart Auto-Duck + Reactions Visibility */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg bg-white/5 px-2.5 py-1.5">
              <label className="flex flex-1 min-w-[120px] items-center gap-2 text-[10px] font-bold text-slate-200">
                <Volume2 className="h-3.5 w-3.5 shrink-0 text-amber-300" />
                <input
                  type="range"
                  data-testid="watch-volume-slider"
                  min={0}
                  max={100}
                  value={muted ? 0 : Math.round(playerVolume * 100)}
                  onChange={(e) => {
                    const val = Number(e.target.value) / 100;
                    setPlayerVolume(val);
                    if (val > 0 && muted) setMuted(false);
                    if (val === 0 && !muted) setMuted(true);
                  }}
                  className="flex-1 accent-amber-400 cursor-pointer"
                />
                <span className="w-7 text-left font-mono text-[10px] text-amber-200">
                  {muted ? '0%' : `${Math.round(playerVolume * 100)}%`}
                </span>
              </label>

              {activeSession.scopeType === 'room' && (
                <button
                  type="button"
                  data-testid="watch-auto-duck-btn"
                  onClick={() => setAutoDuckWithMics((v) => !v)}
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-bold transition ${
                    autoDuckWithMics
                      ? 'bg-emerald-500/25 text-emerald-200'
                      : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  <Scale className="h-3 w-3" />
                  <span>{autoDuckWithMics ? 'توازن المايك ✓' : 'توازن متوقف'}</span>
                </button>
              )}
            </div>

            {/* Clean Visual Tool Cards Grid */}
            <div className="grid grid-cols-3 gap-1.5 text-[10.5px] font-bold">
              {/* Viewer + Everyone Tools */}
              <button
                type="button"
                data-testid="watch-filters-btn"
                onClick={() => setActivePanel('filters')}
                className="flex flex-col items-center justify-center gap-1 rounded-xl border border-purple-400/25 bg-purple-500/12 px-2 py-2 text-purple-200 hover:bg-purple-500/25 transition"
              >
                <Palette className="h-4 w-4" />
                <span>فلاتر وشفافية</span>
              </button>

              {activeSession.embedType === 'livekit' && (
                <button
                  type="button"
                  data-testid="watch-bookmarks-btn"
                  onClick={() => setActivePanel('bookmarks')}
                  className="flex flex-col items-center justify-center gap-1 rounded-xl border border-emerald-400/25 bg-emerald-500/12 px-2 py-2 text-emerald-200 hover:bg-emerald-500/25 transition"
                >
                  <Bookmark className="h-4 w-4" />
                  <span>لحظات ({bookmarks.length})</span>
                </button>
              )}

              <button
                type="button"
                data-testid="watch-queue-btn"
                onClick={() => setActivePanel('queue')}
                className="flex flex-col items-center justify-center gap-1 rounded-xl border border-amber-400/25 bg-amber-500/12 px-2 py-2 text-amber-200 hover:bg-amber-500/25 transition"
              >
                <ListVideo className="h-4 w-4" />
                <span>التالي ({nowNextInfo.queue.length})</span>
              </button>

              {activeSession.scopeType === 'room' && (
                <button
                  type="button"
                  data-testid="watch-invite-btn"
                  onClick={() => setActivePanel('invite')}
                  className="flex flex-col items-center justify-center gap-1 rounded-xl border border-emerald-400/25 bg-emerald-500/12 px-2 py-2 text-emerald-200 hover:bg-emerald-500/25 transition"
                >
                  <UserPlus className="h-4 w-4" />
                  <span>دعوة صديق</span>
                </button>
              )}

              <button
                type="button"
                data-testid="watch-toggle-reactions-btn"
                onClick={toggleHideReactions}
                className="flex flex-col items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/8 px-2 py-2 text-slate-200 hover:bg-white/15 transition"
              >
                {hideReactions ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                <span>{hideReactions ? 'تفاعلات مخفية' : 'إخفاء التفاعلات'}</span>
              </button>

              {activeSession.embedType === 'livekit' &&
                activeSession.hostMemberId !== viewer.memberId && (
                  <button
                    type="button"
                    onClick={() => {
                      void viewerLiveKitActionsRef.current?.togglePictureInPicture();
                      setActivePanel(null);
                    }}
                    className="flex flex-col items-center justify-center gap-1 rounded-xl border border-white/15 bg-white/8 px-2 py-2 text-slate-200 hover:bg-white/15 transition"
                  >
                    <PictureInPicture2 className="h-4 w-4" />
                    <span>صورة مصغّرة PiP</span>
                  </button>
                )}

              {/* Host + Co-Host Remote Pro Controls */}
              {activeSession.embedType === 'livekit' && canControlLiveKitShow && (
                <>
                  <button
                    type="button"
                    data-testid="watch-poll-launcher-btn"
                    onClick={() => setActivePanel('poll')}
                    className="flex flex-col items-center justify-center gap-1 rounded-xl border border-amber-400/35 bg-amber-500/18 px-2 py-2 text-amber-100 hover:bg-amber-500/30 transition"
                  >
                    <BarChart3 className="h-4 w-4" />
                    <span>تصويت حي</span>
                  </button>

                  <button
                    type="button"
                    data-testid="watch-show-tools-btn"
                    onClick={() => setActivePanel('show_tools')}
                    className="flex flex-col items-center justify-center gap-1 rounded-xl border border-indigo-400/35 bg-indigo-500/18 px-2 py-2 text-indigo-100 hover:bg-indigo-500/30 transition"
                  >
                    <Coffee className="h-4 w-4" />
                    <span>استراحة وعدّاد</span>
                  </button>

                  <button
                    type="button"
                    data-testid="watch-scoreboard-btn"
                    onClick={() => setActivePanel('scoreboard')}
                    className="flex flex-col items-center justify-center gap-1 rounded-xl border border-amber-400/35 bg-amber-500/18 px-2 py-2 text-amber-100 hover:bg-amber-500/30 transition"
                  >
                    <Trophy className="h-4 w-4" />
                    <span>نتيجة مباراة</span>
                  </button>
                </>
              )}

              {/* Host-Only Remote Delegation */}
              {isHostOrAdmin && activeSession.scopeType === 'room' && (
                <button
                  type="button"
                  data-testid="watch-pass-remote-btn"
                  onClick={() => setActivePanel('remote')}
                  className="flex flex-col items-center justify-center gap-1 rounded-xl border border-indigo-400/40 bg-indigo-500/20 px-2 py-2 text-indigo-100 hover:bg-indigo-500/35 transition"
                >
                  <Gamepad2 className="h-4 w-4" />
                  <span>تسليم الريموت</span>
                </button>
              )}
            </div>

            {/* Extra -30s / +30s Quick Jumps for Host & Co-Host */}
            {canControlLiveKitShow && (
              <div className="flex items-center justify-center gap-2 border-t border-white/10 pt-2 text-[10px]">
                <button
                  type="button"
                  data-testid="watch-seek-back-30"
                  onClick={() => void dispatchLiveControl({ cmd: 'seek_by', deltaSec: -30 })}
                  className="rounded-lg bg-white/10 px-3 py-1 font-mono font-bold text-slate-200 hover:bg-white/20"
                >
                  ⏪ -30 ثانية
                </button>
                <button
                  type="button"
                  data-testid="watch-seek-fwd-30"
                  onClick={() => void dispatchLiveControl({ cmd: 'seek_by', deltaSec: 30 })}
                  className="rounded-lg bg-white/10 px-3 py-1 font-mono font-bold text-slate-200 hover:bg-white/20"
                >
                  +30 ثانية ⏩
                </button>
              </div>
            )}
          </div>
        )}

        {/* === UNIFIED SINGLE-DRAWER ACCORDION PANELS === */}

        {/* 1. Fixed Hybrid Quick Broadcast Comments Drawer */}
        {activePanel === 'comments' &&
          activeSession.scopeType === 'room' &&
          onSendQuickRoomMessage && (
            <WatchQuickCommentsDrawer
              messages={roomMessages}
              showFloatingBubbles={showFloatingComments}
              onToggleFloatingBubbles={handleToggleFloatingBubbles}
              onSendComment={onSendQuickRoomMessage}
              onClose={() => setActivePanel(null)}
            />
          )}

        {/* 2. Personal Visual Cinema Filters & Ghost Transparency Panel */}
        {activePanel === 'filters' && (
          <WatchVisualFiltersPanel
            filters={visualFilters}
            ghostOpacity={ghostOpacity}
            onChangeFilters={setVisualFilters}
            onToggleGhostOpacity={() => setGhostOpacity((v) => !v)}
            onClose={() => setActivePanel(null)}
          />
        )}

        {/* 3. Live Sports Match Scoreboard Editor */}
        {activePanel === 'scoreboard' && canControlLiveKitShow && (
          <WatchScoreboardEditorPanel
            scoreboard={scoreboardState}
            onUpdate={handleUpdateScoreboard}
            onClose={() => setActivePanel(null)}
          />
        )}

        {/* 4. Scene & Goal Bookmarks Panel */}
        {activePanel === 'bookmarks' && (
          <WatchBookmarksPanel
            bookmarks={bookmarks}
            canControl={canControlLiveKitShow}
            onAddBookmark={handleAddBookmark}
            onJumpBookmark={handleJumpBookmark}
            onRemoveBookmark={isHostCloudRelay ? handleRemoveBookmark : undefined}
            onClose={() => setActivePanel(null)}
          />
        )}

        {/* 5. Up-Next Watch Queue & Now Playing Summary Ticker */}
        {activePanel === 'queue' && (
          <WatchQueueAndTickerPanel
            info={{
              ...nowNextInfo,
              summary: nowNextInfo.summary || activeSession.mediaSummary || '',
            }}
            canControl={isHostOrAdmin}
            onSaveSummary={handleSaveNowSummary}
            onAddQueueItem={handleAddQueueItem}
            onRemoveQueueItem={handleRemoveQueueItem}
            onPlayQueueItem={handlePlayQueueItem}
            onClose={() => setActivePanel(null)}
          />
        )}

        {/* 6. Show Tools Panel (Intermission Curtain + Premiere Countdown) */}
        {activePanel === 'show_tools' && canControlLiveKitShow && (
          <WatchShowToolsPanel
            intermission={intermissionState}
            canStartCountdown={isHostCloudRelay}
            onTriggerIntermission={handleTriggerIntermission}
            onStartCountdown={(sec) => void handleStartPremiereCountdown(sec)}
            onClose={() => setActivePanel(null)}
          />
        )}

        {/* 7. 1-Click Friend Invite Panel */}
        {activePanel === 'invite' && activeSession.scopeType === 'room' && (
          <WatchInviteFriendPanel
            candidates={inviteCandidates}
            busy={busyControl}
            onInvite={(memberId) => void handleInviteFriend(memberId)}
            onClose={() => setActivePanel(null)}
          />
        )}

        {/* 8. Inline Live Poll Launcher (available to BOTH Host & Co-Host holding Remote!) */}
        {activePanel === 'poll' &&
          canControlLiveKitShow &&
          activeSession.embedType === 'livekit' && (
          <div
            data-testid="watch-poll-creator"
            className="rounded-xl border border-amber-400/35 bg-slate-950/92 p-2.5 space-y-2"
          >
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-extrabold text-amber-300">
                📊 أطلق تصويتاً حياً فوق البث (يظهر للجميع 28 ثانية):
              </span>
              <button
                type="button"
                onClick={() => setActivePanel(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {QUICK_WATCH_POLL_PRESETS.map((preset, idx) => (
                <button
                  key={preset.label}
                  type="button"
                  data-testid={`watch-poll-preset-${idx}`}
                  onClick={() => void handleStartWatchPoll(preset.question, preset.options)}
                  className="rounded-lg bg-amber-500/20 border border-amber-400/35 px-2.5 py-1 text-[11px] font-bold text-amber-100 hover:bg-amber-500/35"
                >
                  {preset.label}
                </button>
              ))}
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-1.5">
              <input
                type="text"
                value={customPollQuestion}
                onChange={(e) => setCustomPollQuestion(e.target.value)}
                placeholder="سؤال مخصص..."
                className="rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-white outline-none focus:border-amber-400"
              />
              <input
                type="text"
                value={customPollOptA}
                onChange={(e) => setCustomPollOptA(e.target.value)}
                placeholder="خيار 1"
                className="rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-white outline-none focus:border-amber-400"
              />
              <div className="flex gap-1">
                <input
                  type="text"
                  value={customPollOptB}
                  onChange={(e) => setCustomPollOptB(e.target.value)}
                  placeholder="خيار 2"
                  className="flex-1 min-w-0 rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-white outline-none focus:border-amber-400"
                />
                <button
                  type="button"
                  onClick={() =>
                    void handleStartWatchPoll(customPollQuestion, [
                      customPollOptA,
                      customPollOptB,
                    ])
                  }
                  disabled={
                    !customPollQuestion.trim() ||
                    !customPollOptA.trim() ||
                    !customPollOptB.trim()
                  }
                  className="rounded-lg bg-amber-500 px-2.5 py-1 text-[11px] font-extrabold text-slate-950 disabled:opacity-40"
                >
                  إرسال
                </button>
              </div>
            </div>
          </div>
        )}

        {/* 9. Inline Pass Remote Member Picker */}
        {activePanel === 'remote' && isHostOrAdmin && (
          <div className="rounded-xl border border-indigo-400/35 bg-slate-950/90 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-extrabold text-indigo-300">
                اختر شريكاً في الغرفة لإعطائه ريموت التحكم الكامل:
              </span>
              <button
                type="button"
                onClick={() => setActivePanel(null)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
            {remoteCandidates.length === 0 ? (
              <p className="text-[11px] text-slate-400">
                لا يوجد أعضاء آخرون متواجدون في هذه الغرفة حالياً.
              </p>
            ) : (
              <div className="flex flex-wrap gap-1.5 max-h-28 overflow-y-auto">
                {remoteCandidates.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    data-testid={`watch-remote-member-${m.id}`}
                    disabled={busyControl}
                    onClick={() => void handlePassRemote(activeSession.id, m.id)}
                    className={`rounded-lg px-2.5 py-1 text-[11px] font-bold transition ${
                      activeSession.coHostMemberId === m.id
                        ? 'bg-indigo-500 text-white'
                        : 'bg-white/10 text-slate-200 hover:bg-indigo-500/30'
                    }`}
                  >
                    🎮 {m.decoratedNick || m.nickname}
                  </button>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    );
  };

  return (
    <>
      {/* === 1. PREVIEW-FIRST VIDEO-ONLY WATCH STUDIO === */}
      {launchRequest && (
        <div
          className="fixed inset-0 z-[92] flex items-center justify-center bg-black/80 p-2 sm:p-4"
          onClick={handleCloseStudio}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            data-testid="watch-party-launch-modal"
            className={`flex flex-col overflow-hidden rounded-2xl border border-amber-400/40 bg-slate-900 text-white shadow-2xl transition-all ${
              studioExpanded
                ? 'h-[95vh] w-[96vw]'
                : 'max-h-[92vh] w-full max-w-4xl'
            }`}
          >
            {/* Studio Header */}
            <header className="shrink-0 flex items-center justify-between gap-2 border-b border-white/10 bg-slate-950/95 px-4 py-3">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-amber-500/20 text-amber-400">
                  <Tv className="h-5 w-5" />
                </div>
                <div className="min-w-0">
                  <h3 className="truncate text-sm font-extrabold">
                    {launchRequest.replaceSessionId
                      ? 'تغيير الفيديو عبر استوديو المعاينة'
                      : livekitAvailable
                        ? 'استوديو البث المباشر — بث LiveKit فائق السرعة'
                        : 'استوديو البث المباشر — فيديو صافي عبر السيرفر المؤقت'}
                  </h3>
                  <p className="truncate text-[11px] text-slate-400">
                    {launchRequest.scopeType === 'pm'
                      ? `تجهيز ومعاينة جلسة خاصة مع ${launchRequest.peerName || 'صديقك'}`
                      : 'يرى المشاهدون الفيديو الصافي والصوت فقط بدون أي متصفح — ويعمل من كل الدول والشبكات!'}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setStudioExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-bold text-slate-200 hover:bg-white/20"
                >
                  {studioExpanded ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">تصغير</span>
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">توسيع المعاينة</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleCloseStudio}
                  className="rounded-lg bg-rose-600/85 p-1.5 text-white hover:bg-rose-500"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            </header>

            {/* Studio Scrollable Body */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4">
              {/* 3 Source Mode Tabs */}
              {!launchRequest.replaceSessionId && (
                <div className="grid grid-cols-3 gap-1.5 rounded-xl bg-slate-950/85 p-1">
                  <button
                    type="button"
                    onClick={() => {
                      setLaunchTab('url');
                      setLaunchError(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-[11px] sm:text-xs font-extrabold transition ${
                      launchTab === 'url'
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-300 hover:bg-white/5'
                    }`}
                  >
                    <Link2 className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">سينمانا / يوتيوب / رابط</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLaunchTab('webrtc_tab');
                      setLaunchError(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-[11px] sm:text-xs font-extrabold transition ${
                      launchTab === 'webrtc_tab'
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-300 hover:bg-white/5'
                    }`}
                  >
                    <Crop className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">التقاط تبويب + قص الفيديو</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setLaunchTab('local_file');
                      setLaunchError(null);
                    }}
                    className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-[11px] sm:text-xs font-extrabold transition ${
                      launchTab === 'local_file'
                        ? 'bg-amber-500 text-slate-950'
                        : 'text-slate-300 hover:bg-white/5'
                    }`}
                  >
                    <FileVideo className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">فيلم من جهازك</span>
                  </button>
                </div>
              )}

              {launchError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3.5 py-2.5 text-xs font-bold text-rose-200">
                  {launchError}
                </div>
              )}

              {/* === TAB 1: Cinemana / YouTube / Direct Video Sniffer + Preview === */}
              {launchTab === 'url' && (
                <div className="space-y-3.5">
                  <form onSubmit={handleInspectUrl} className="flex flex-col sm:flex-row gap-2">
                    <input
                      type="url"
                      required
                      dir="ltr"
                      data-testid="watch-url-input"
                      value={rawInputUrl}
                      onChange={(e) => setRawInputUrl(e.target.value)}
                      placeholder="ألصق رابط سينمانا (cinemana.shabakaty.cc) أو يوتيوب أو رابط MP4 / M3U8..."
                      className="flex-1 rounded-xl border border-white/15 bg-slate-950 px-3.5 py-2.5 text-xs text-white outline-none focus:border-amber-400"
                    />
                    <button
                      type="submit"
                      disabled={inspecting}
                      data-testid="watch-inspect-btn"
                      className="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl bg-sky-500 px-4 py-2.5 text-xs font-extrabold text-slate-950 hover:bg-sky-400 disabled:opacity-50"
                    >
                      {inspecting ? (
                        <Loader2 className="h-4 w-4 animate-spin" />
                      ) : (
                        <Search className="h-4 w-4" />
                      )}
                      <span>{inspecting ? 'جاري اصطياد الفيديو...' : 'فحص ومعاينة الفلم'}</span>
                    </button>
                  </form>

                  {/* Notice directing complex sites cleanly to Video-Only Tab Capture + Crop */}
                  {suggestTabCaptureNotice && (
                    <div className="rounded-2xl border border-amber-400/40 bg-amber-500/10 p-4 space-y-2.5">
                      <p className="text-xs leading-relaxed text-amber-100 font-semibold">
                        {suggestTabCaptureNotice}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSuggestTabCaptureNotice(null);
                          setLaunchTab('webrtc_tab');
                        }}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
                      >
                        <Crop className="h-4 w-4" />
                        <span>الانتقال لالتقاط التبويب وقص مربع الفيديو فقط</span>
                      </button>
                    </div>
                  )}

                  {/* A) CINEMANA PURE VIDEO PREVIEW (Zero webpage UI! Auto Arabic Subtitles! Cloud Relay!) */}
                  {cinemanaMovie && cinemanaQualityUrl && (
                    <div
                      data-testid="cinemana-preview-card"
                      className="space-y-3 rounded-2xl border border-emerald-400/40 bg-slate-950/85 p-3.5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
                          <CheckCircle2 className="h-4 w-4" />
                          <span>
                            تم اصطياد فيلم «{cinemanaMovie.title}» من سينمانا كفيديو صافي فقط (بدون متصفح)!
                          </span>
                        </div>
                        <span className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-bold text-emerald-200">
                          {broadcastEngine === 'livekit' && livekitAvailable
                            ? 'بث LiveKit فوري لكل الدول والهواتف ⚡'
                            : 'سيرفر مؤقت لكل الدول والشبكات 🌍'}
                        </span>
                      </div>

                      {/* Cinemana Source Quality + Subtitle Selectors */}
                      <div className="flex flex-wrap items-center gap-2 text-xs">
                        <div className="flex flex-wrap items-center gap-1">
                          <span className="text-[11px] text-slate-400">جودة المصدر:</span>
                          {cinemanaMovie.qualities.map((q) => (
                            <button
                              key={q.url}
                              type="button"
                              onClick={() => setCinemanaQualityUrl(q.url)}
                              className={`rounded-lg px-2 py-1 text-[11px] font-bold ${
                                cinemanaQualityUrl === q.url
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'bg-white/10 text-slate-200 hover:bg-white/20'
                              }`}
                            >
                              {q.resolution}
                            </button>
                          ))}
                        </div>

                        {cinemanaMovie.subtitles.length > 0 && (
                          <div className="flex items-center gap-1.5 mr-auto">
                            <label className="inline-flex cursor-pointer items-center gap-1 text-[11px] font-bold text-amber-200">
                              <input
                                type="checkbox"
                                checked={subtitlesEnabled}
                                onChange={(e) => setSubtitlesEnabled(e.target.checked)}
                                className="accent-amber-500"
                              />
                              <Subtitles className="h-3.5 w-3.5" />
                              <span>ترجمة مدمجة</span>
                            </label>
                            <select
                              value={cinemanaSubUrl}
                              onChange={async (e) => {
                                const u = e.target.value;
                                setCinemanaSubUrl(u);
                                const cues = u ? await fetchAndParseSubtitles(u) : [];
                                setPreviewSubCues(cues);
                              }}
                              className="rounded-lg border border-white/15 bg-slate-900 px-2 py-1 text-[11px] text-white"
                            >
                              {cinemanaMovie.subtitles.map((s) => (
                                <option key={s.id} value={s.url}>
                                  {s.label}
                                </option>
                              ))}
                            </select>
                          </div>
                        )}
                      </div>

                      {/* Pure Video Preview Stage with Live Subtitle Preview Overlay */}
                      <div
                        data-testid="watch-preview-stage"
                        className={`relative w-full overflow-hidden rounded-xl border border-white/15 bg-black ${
                          studioExpanded ? 'h-[54vh]' : 'h-[300px] sm:h-[370px]'
                        }`}
                      >
                        <HlsVideoPlayer
                          src={cinemanaQualityUrl}
                          videoRef={urlPreviewVideoRef}
                          crossOrigin="anonymous"
                          autoPlay={false}
                          muted={false}
                          className="h-full w-full object-contain"
                          onTimeUpdate={(e) => {
                            if (!subtitlesEnabled || previewSubCues.length === 0) {
                              setPreviewSubOverlayText(null);
                              return;
                            }
                            setPreviewSubOverlayText(
                              findActiveSubtitleText(
                                previewSubCues,
                                e.currentTarget.currentTime
                              )
                            );
                          }}
                        />
                        {subtitlesEnabled && previewSubOverlayText && (
                          <div className="pointer-events-none absolute bottom-12 left-1/2 -translate-x-1/2 max-w-[90%] rounded-lg bg-black/75 px-3 py-1 text-center text-xs sm:text-sm font-bold text-white shadow">
                            {previewSubOverlayText}
                          </div>
                        )}
                      </div>

                      {/* Quality & Buffer Delay Bar (360p/480p/720p + 12/16/20s) */}
                      {renderRelayConfigBar()}
                      {renderStudioMetaFields()}

                      {/* Title + Share Button */}
                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          type="text"
                          maxLength={120}
                          value={mediaTitle}
                          onChange={(e) => setMediaTitle(e.target.value)}
                          placeholder="اسم الفلم المعروض في الشات"
                          className="flex-1 rounded-xl border border-white/15 bg-slate-900 px-3 py-2.5 text-xs font-bold text-white outline-none focus:border-amber-400"
                        />
                        <button
                          type="button"
                          disabled={starting}
                          data-testid="watch-publish-btn"
                          onClick={() => void handlePublishCinemana()}
                          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-amber-500 to-emerald-500 px-6 py-2.5 text-sm font-extrabold text-slate-950 shadow-lg hover:opacity-95 disabled:opacity-50"
                        >
                          {broadcastEngine === 'livekit' && livekitAvailable ? (
                            <Zap className="h-4 w-4" />
                          ) : (
                            <Radio className="h-4 w-4" />
                          )}
                          <span>
                            {starting
                              ? 'جاري تهيئة البث المباشر...'
                              : broadcastEngine === 'livekit' && livekitAvailable
                                ? 'شارك الفلم الآن (بث LiveKit فوري • فيديو فقط)'
                                : `شارك الفلم الآن (سيرفر مؤقت ${relayDelaySec}ث • فيديو فقط)`}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {/* B) STANDARD EXTRACTED PURE VIDEO / YOUTUBE PREVIEW */}
                  {!cinemanaMovie && candidates.length > 0 && selectedCandidate && (
                    <div className="space-y-3 rounded-2xl border border-emerald-400/35 bg-slate-950/75 p-3.5">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
                        <CheckCircle2 className="h-4 w-4" />
                        <span>
                          تم عزل الفيديو الصافي بنجاح — عاينه أولاً ثم اضغط «شارك الجلسة الآن»:
                        </span>
                      </div>

                      {candidates.length > 1 && (
                        <div className="flex flex-wrap gap-1.5">
                          {candidates.map((cand) => (
                            <button
                              key={cand.id}
                              type="button"
                              onClick={() => setSelectedCandidateId(cand.id)}
                              className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold transition ${
                                cand.id === selectedCandidate.id
                                  ? 'bg-amber-500 text-slate-950'
                                  : 'bg-white/10 text-slate-200 hover:bg-white/20'
                              }`}
                            >
                              🎬 {cand.label}
                            </button>
                          ))}
                        </div>
                      )}

                      <div
                        data-testid="watch-preview-stage"
                        className={`w-full overflow-hidden rounded-xl border border-white/15 bg-black ${
                          studioExpanded ? 'h-[54vh]' : 'h-[300px] sm:h-[380px]'
                        }`}
                      >
                        {selectedCandidate.embedType === 'youtube' && (
                          <iframe
                            key={selectedCandidate.url}
                            src={`${selectedCandidate.url}?rel=0&modestbranding=1`}
                            title="معاينة يوتيوب"
                            className="h-full w-full"
                            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                            allowFullScreen
                          />
                        )}
                        {selectedCandidate.embedType === 'video' && (
                          <HlsVideoPlayer
                            src={selectedCandidate.url}
                            videoRef={urlPreviewVideoRef}
                            crossOrigin="anonymous"
                            autoPlay={false}
                            muted={false}
                            className="h-full w-full object-contain"
                          />
                        )}
                        {selectedCandidate.embedType === 'embed' && (
                          <iframe
                            key={selectedCandidate.url}
                            src={selectedCandidate.url}
                            title="معاينة مشغل الفيديو"
                            className="h-full w-full"
                            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                            allowFullScreen
                          />
                        )}
                      </div>

                      {/* Optional Cloud Relay toggle for Direct Video URLs */}
                      {selectedCandidate.embedType === 'video' && !launchRequest.replaceSessionId && (
                        <div className="space-y-2.5">
                          <label className="flex cursor-pointer items-center gap-2 rounded-xl border border-emerald-400/30 bg-emerald-500/10 px-3 py-2 text-xs font-bold text-emerald-200">
                            <input
                              type="checkbox"
                              checked={useCloudRelayForDirectUrl}
                              onChange={(e) =>
                                setUseCloudRelayForDirectUrl(e.target.checked)
                              }
                              className="h-4 w-4 accent-emerald-500"
                            />
                            <span>
                              نقل البث عبر السيرفر المؤقت (يعمل حتى لو كان الرابط محلياً أو محظوراً في دول أخرى)
                            </span>
                          </label>
                          {useCloudRelayForDirectUrl && renderRelayConfigBar()}
                        </div>
                      )}

                      {!launchRequest.replaceSessionId && renderStudioMetaFields()}

                      <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
                        <input
                          type="text"
                          maxLength={120}
                          value={mediaTitle}
                          onChange={(e) => setMediaTitle(e.target.value)}
                          placeholder="اسم الفلم / عنوان الجلسة"
                          className="flex-1 rounded-xl border border-white/15 bg-slate-900 px-3 py-2.5 text-xs font-bold text-white outline-none focus:border-amber-400"
                        />
                        <button
                          type="button"
                          disabled={starting}
                          data-testid="watch-publish-btn"
                          onClick={() => void handlePublishInspectedCandidate()}
                          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-amber-500 to-emerald-500 px-6 py-2.5 text-sm font-extrabold text-slate-950 shadow-lg hover:opacity-95 disabled:opacity-50"
                        >
                          <Play className="h-4 w-4" />
                          <span>
                            {starting
                              ? 'جاري المشاركة...'
                              : launchRequest.replaceSessionId
                                ? 'تبديل الفيديو الآن'
                                : 'شارك الجلسة الآن (الفيديو فقط)'}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}

                  {!cinemanaMovie && candidates.length === 0 && !suggestTabCaptureNotice && (
                    <div className="rounded-xl border border-white/10 bg-slate-950/60 p-5 text-center text-xs leading-relaxed text-slate-400 space-y-1.5">
                      <p className="font-bold text-slate-200">
                        يدعم اصطياد الفيديو الصافي تلقائياً من: سينمانا (مع الترجمة العربية!)، يوتيوب، وروابط MP4 / M3U8
                      </p>
                      <p>
                        ألصق الرابط واضغط «فحص ومعاينة الفلم» — يُبث الفيديو مباشرة من كرت الشاشة عبر LiveKit بأقصى سلاسة وبدون أي متصفح أو تقطيع!
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* === TAB 2: Live Tab Capture + Video-Only Crop Box -> Cloud Relay === */}
              {launchTab === 'webrtc_tab' && (
                <div className="space-y-3.5">
                  <div className="rounded-xl border border-sky-400/30 bg-sky-500/10 p-3.5 text-xs leading-relaxed text-sky-100 space-y-1">
                    <p className="font-extrabold text-amber-300">
                      لأي موقع أفلام خاص أو محمي — التقط التبويب وقص مربع الفلم فقط:
                    </p>
                    <p>
                      1. افتح موقع الفلم بحرية تامة في تبويب آخر بمتصفحك واضغط تشغيل الفلم.
                    </p>
                    <p>
                      2. اضغط الزر أدناه، اختر التبويب مع تفعيل <strong>Share tab audio</strong>، ثم حدد مربع الفلم فقط بأداة القص ليصل للمشاهدين <strong>الفلم الصافي فقط عبر السيرفر المؤقت</strong>!
                    </p>
                  </div>

                  {!tabPreviewReady ? (
                    <button
                      type="button"
                      disabled={!supportsDisplayMedia}
                      onClick={() => void handlePickTabForPreview()}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-sky-500 py-3 text-sm font-extrabold text-slate-950 hover:bg-sky-400 disabled:opacity-45"
                    >
                      <MonitorPlay className="h-4 w-4" />
                      <span>
                        {supportsDisplayMedia
                          ? 'اختيار تبويب الفلم للمعاينة والقص أولاً'
                          : 'التقاط التبويب متاح على الكمبيوتر فقط (استخدم رابط سينمانا أو ملف الجهاز على الهاتف)'}
                      </span>
                    </button>
                  ) : (
                    <div className="space-y-3 rounded-2xl border border-emerald-400/35 bg-slate-950/80 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span
                          className={`font-extrabold ${
                            tabPreviewHasAudio ? 'text-emerald-300' : 'text-amber-300'
                          }`}
                        >
                          {tabPreviewHasAudio
                            ? '✅ المعاينة جاهزة (فيديو + صوت التبويب مفعّل)'
                            : '⚠️ بدون صوت! أعد اختيار التبويب وفعّل «Share tab audio»'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handlePickTabForPreview()}
                          className="rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-white/20"
                        >
                          تغيير التبويب
                        </button>
                      </div>

                      {/* Live Preview with Visual Dashed Emerald Crop Frame Overlay */}
                      <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black border border-white/15">
                        <video
                          ref={tabPreviewVideoRef}
                          muted
                          autoPlay
                          playsInline
                          className="h-full w-full object-fill"
                        />
                        {/* Visual Crop Region Highlight */}
                        <div
                          className="pointer-events-none absolute border-2 border-dashed border-emerald-400 shadow-[0_0_0_9999px_rgba(0,0,0,0.58)]"
                          style={{
                            left: `${cropRect.x * 100}%`,
                            top: `${cropRect.y * 100}%`,
                            width: `${cropRect.w * 100}%`,
                            height: `${cropRect.h * 100}%`,
                          }}
                        >
                          <span className="absolute top-1 right-1 rounded bg-emerald-500/90 px-1.5 py-0.5 text-[10px] font-extrabold text-slate-950">
                            هذا المربع فقط سيظهر للمشاهدين
                          </span>
                        </div>
                      </div>

                      {/* Video-Only Crop Presets & Edge Precision Sliders */}
                      <div className="rounded-xl border border-white/10 bg-slate-900/80 p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1 text-xs font-extrabold text-emerald-300">
                            <Crop className="h-3.5 w-3.5" />
                            <span>أداة قص مربع الفيديو فقط (إخفاء قوائم وإعلانات الموقع):</span>
                          </span>
                          <div className="flex flex-wrap gap-1">
                            <button
                              type="button"
                              onClick={() => setCropRect({ x: 0, y: 0, w: 1, h: 1 })}
                              className="rounded-md bg-white/10 px-2 py-1 text-[10px] font-bold hover:bg-white/20"
                            >
                              كامل التبويب
                            </button>
                            <button
                              type="button"
                              onClick={() => setCropRect({ x: 0.05, y: 0.14, w: 0.9, h: 0.78 })}
                              className="rounded-md bg-white/10 px-2 py-1 text-[10px] font-bold hover:bg-white/20"
                            >
                              إزالة الشريط العلوي
                            </button>
                            <button
                              type="button"
                              onClick={() => setCropRect({ x: 0.12, y: 0.14, w: 0.76, h: 0.72 })}
                              className="rounded-md bg-white/10 px-2 py-1 text-[10px] font-bold hover:bg-white/20"
                            >
                              مربع الفلم بالوسط
                            </button>
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px]">
                          <label className="space-y-1">
                            <span className="text-slate-300">قص من الأعلى ({Math.round(cropRect.y * 100)}%)</span>
                            <input
                              type="range"
                              min={0}
                              max={60}
                              value={Math.round(cropRect.y * 100)}
                              onChange={(e) => {
                                const top = Number(e.target.value) / 100;
                                setCropRect((p) => ({
                                  ...p,
                                  y: top,
                                  h: Math.max(0.2, Math.min(p.h, 1 - top)),
                                }));
                              }}
                              className="w-full accent-emerald-400"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-slate-300">ارتفاع الفلم ({Math.round(cropRect.h * 100)}%)</span>
                            <input
                              type="range"
                              min={20}
                              max={100}
                              value={Math.round(cropRect.h * 100)}
                              onChange={(e) => {
                                const h = Number(e.target.value) / 100;
                                setCropRect((p) => ({
                                  ...p,
                                  h: Math.max(0.2, Math.min(h, 1 - p.y)),
                                }));
                              }}
                              className="w-full accent-emerald-400"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-slate-300">قص من اليسار ({Math.round(cropRect.x * 100)}%)</span>
                            <input
                              type="range"
                              min={0}
                              max={60}
                              value={Math.round(cropRect.x * 100)}
                              onChange={(e) => {
                                const left = Number(e.target.value) / 100;
                                setCropRect((p) => ({
                                  ...p,
                                  x: left,
                                  w: Math.max(0.2, Math.min(p.w, 1 - left)),
                                }));
                              }}
                              className="w-full accent-emerald-400"
                            />
                          </label>
                          <label className="space-y-1">
                            <span className="text-slate-300">عرض الفلم ({Math.round(cropRect.w * 100)}%)</span>
                            <input
                              type="range"
                              min={20}
                              max={100}
                              value={Math.round(cropRect.w * 100)}
                              onChange={(e) => {
                                const w = Number(e.target.value) / 100;
                                setCropRect((p) => ({
                                  ...p,
                                  w: Math.max(0.2, Math.min(w, 1 - p.x)),
                                }));
                              }}
                              className="w-full accent-emerald-400"
                            />
                          </label>
                        </div>
                      </div>

                      {renderRelayConfigBar()}
                      {renderStudioMetaFields()}

                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          type="text"
                          maxLength={120}
                          value={mediaTitle}
                          onChange={(e) => setMediaTitle(e.target.value)}
                          placeholder="عنوان الفلم"
                          className="flex-1 rounded-xl border border-white/15 bg-slate-900 px-3 py-2.5 text-xs font-bold text-white outline-none focus:border-amber-400"
                        />
                        <button
                          type="button"
                          disabled={starting}
                          onClick={() => void handlePublishTabRelay()}
                          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-amber-500 to-rose-500 px-6 py-2.5 text-sm font-extrabold text-white hover:opacity-95 disabled:opacity-50"
                        >
                          {broadcastEngine === 'livekit' && livekitAvailable ? (
                            <Zap className="h-4 w-4" />
                          ) : (
                            <Radio className="h-4 w-4" />
                          )}
                          <span>
                            {starting
                              ? 'جاري النشر...'
                              : broadcastEngine === 'livekit' && livekitAvailable
                                ? 'شارك مربع الفيديو الآن (LiveKit فوري)'
                                : `شارك مربع الفيديو الآن (تأخير ${relayDelaySec}ث)`}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* === TAB 3: Local Device Video File -> Zero-Canvas Direct GPU LiveKit Stream === */}
              {launchTab === 'local_file' && (
                <div className="space-y-3.5">
                  <div className="rounded-xl border border-purple-400/30 bg-purple-500/10 p-3.5 text-xs leading-relaxed text-purple-100">
                    اختر أي فيلم أو فيديو من جهازك (MP4 / WebM / MKV / MP3) بأي حجم — يُبث مباشرة من كرت الشاشة عبر <strong>LiveKit</strong> بسلاسة كاملة بدون انتظار رفع أو تقطيع، مع دعم ملفات الترجمة العربية (.SRT / .VTT)!
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-amber-400/50 bg-slate-950/75 px-4 py-3.5 text-xs font-extrabold text-amber-200 hover:bg-slate-950">
                      <FileVideo className="h-5 w-5 text-amber-400" />
                      <span className="truncate">
                        {localFileName
                          ? `${localFileName} (${(localFileSizeBytes / (1024 * 1024)).toFixed(1)} MB)`
                          : 'اختيار فيلم / فيديو من جهازك'}
                      </span>
                      <input
                        type="file"
                        data-testid="watch-local-file-input"
                        accept="video/*,audio/*"
                        onChange={handleLocalFileSelect}
                        className="hidden"
                      />
                    </label>

                    <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-sky-400/45 bg-slate-950/75 px-4 py-3.5 text-xs font-bold text-sky-200 hover:bg-slate-950">
                      <Subtitles className="h-5 w-5 text-sky-400" />
                      <span>
                        {previewSubCues.length > 0
                          ? `تم إرفاق ترجمة (${previewSubCues.length} سطر)`
                          : 'إرفاق ملف ترجمة .SRT / .VTT (اختياري)'}
                      </span>
                      <input
                        type="file"
                        accept=".srt,.vtt,text/vtt,text/plain"
                        onChange={(e) => void handleLocalSubtitleSelect(e)}
                        className="hidden"
                      />
                    </label>
                  </div>

                  {localFileObjectUrl && (
                    <div className="space-y-3 rounded-2xl border border-emerald-400/35 bg-slate-950/80 p-3.5">
                      <div className="aspect-video w-full overflow-hidden rounded-xl bg-black border border-white/10">
                        <video
                          ref={localFilePreviewRef}
                          src={localFileObjectUrl}
                          controls
                          playsInline
                          className="h-full w-full object-contain"
                        />
                      </div>

                      {renderRelayConfigBar()}
                      {renderStudioMetaFields()}

                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          type="text"
                          maxLength={120}
                          value={mediaTitle}
                          onChange={(e) => setMediaTitle(e.target.value)}
                          placeholder="اسم الفلم"
                          className="flex-1 rounded-xl border border-white/15 bg-slate-900 px-3 py-2.5 text-xs font-bold text-white outline-none focus:border-amber-400"
                        />
                        <button
                          type="button"
                          disabled={starting}
                          data-testid="watch-local-publish-btn"
                          onClick={() => void handlePublishLocalFileRelay()}
                          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-amber-500 to-emerald-500 px-6 py-2.5 text-sm font-extrabold text-slate-950 hover:opacity-95 disabled:opacity-50"
                        >
                          {broadcastEngine === 'livekit' && livekitAvailable ? (
                            <Zap className="h-4 w-4" />
                          ) : (
                            <Radio className="h-4 w-4" />
                          )}
                          <span>
                            {starting
                              ? 'جاري بدء البث...'
                              : broadcastEngine === 'livekit' && livekitAvailable
                                ? 'شارك الفيلم الآن (بث LiveKit فائق السلاسة)'
                                : `شارك الفيلم الآن (تأخير ${relayDelaySec}ث)`}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* === 2. UNIFIED FREELY-DRAGGABLE & RESIZABLE FLOATING / MINIMIZED STRIP / FULL CINEMA PLAYER === */}
      {/* Single mount guarantees ZERO interruption & ZERO Chrome occlusion throttling when minimizing, dragging, or entering Cinema! */}
      {activeSession && (
        <div
          ref={dragContainerRef}
          data-testid={
            cinemaMode
              ? 'watch-cinema-overlay'
              : minimized
                ? 'watch-party-minimized'
                : 'watch-party-player'
          }
          style={
            cinemaMode || immersiveTheater
              ? undefined
              : {
                  left: `${dragPos.x}px`,
                  top: `${dragPos.y}px`,
                  width: `${minimized ? MINIMIZED_WIDTH_PX : FLOATING_WIDTH_PX[floatingSize]}px`,
                  maxWidth: 'calc(100vw - 12px)',
                }
          }
          className={
            immersiveTheater
              ? 'fixed inset-0 z-[95] flex flex-col bg-black text-white h-[100dvh] w-[100vw]'
              : cinemaMode
                ? 'fixed inset-0 z-[75] flex flex-col bg-slate-950 text-white'
                : `fixed z-[65] shadow-2xl border border-amber-400/45 bg-slate-950/95 text-white overflow-hidden ${
                    isDragging ? '' : 'transition-[width,opacity] duration-150'
                  } ${minimized ? 'rounded-xl' : 'rounded-2xl max-h-[calc(100vh-56px)] flex flex-col'} ${
                    ghostOpacity && !minimized ? 'opacity-70 hover:opacity-100' : ''
                  }`
          }
        >
          {/* Unified Draggable Header Bar (hidden in minimized strip & immersive fullscreen!) */}
          {!minimized && !immersiveTheater && (
            <div
              data-testid={cinemaMode ? undefined : 'watch-drag-handle'}
              onPointerDown={cinemaMode ? undefined : handleDragPointerDown}
              onPointerMove={cinemaMode ? undefined : handleDragPointerMove}
              onPointerUp={cinemaMode ? undefined : handleDragPointerUp}
              onPointerCancel={cinemaMode ? undefined : handleDragPointerUp}
              className={
                cinemaMode
                  ? 'shrink-0 flex items-center justify-between gap-2 border-b border-white/10 bg-[#0d1016] px-4 py-2.5'
                  : 'flex items-center justify-between gap-2 bg-gradient-to-l from-slate-900 via-[#161922] to-slate-900 px-3 py-2 border-b border-white/10 touch-none select-none cursor-grab active:cursor-grabbing'
              }
            >
              <div className="flex items-center gap-2 min-w-0">
                {!cinemaMode && (
                  <GripHorizontal
                    className="h-4 w-4 shrink-0 text-slate-400"
                    aria-hidden="true"
                  />
                )}
                <span
                  className={`flex shrink-0 items-center justify-center rounded-lg ${
                    cinemaMode
                      ? 'h-8 w-8 bg-rose-600/25 text-rose-400'
                      : 'h-6 w-6 bg-amber-500/20 text-amber-400'
                  }`}
                >
                  {activeSession.embedType === 'livekit' ? (
                    <Zap className="h-3.5 w-3.5 animate-pulse text-emerald-400" />
                  ) : activeSession.embedType === 'cloud_relay' ? (
                    <Radio className="h-3.5 w-3.5 animate-pulse" />
                  ) : (
                    <Tv className="h-3.5 w-3.5" />
                  )}
                </span>
                <div className="min-w-0">
                  <p
                    className={`flex items-center gap-1 truncate font-extrabold text-white ${
                      cinemaMode ? 'text-sm' : 'text-xs'
                    }`}
                  >
                    {activeSession.hasAccessCode && (
                      <Lock className="h-3 w-3 shrink-0 text-amber-400" />
                    )}
                    <span className="truncate">
                      {cinemaMode
                        ? `🎬 وضع السينما — ${activeSession.mediaTitle}`
                        : activeSession.mediaTitle}
                    </span>
                  </p>
                  <p className="truncate text-[10px] text-amber-300/90">
                    {activeSession.scopeType === 'pm' ? '🎬 جلسة خاصة' : '🎬 سينما الغرفة'} •{' '}
                    {activeSession.hostNickSnapshot}
                    {activeSession.coHostNickSnapshot
                      ? ` • 🎮 الريموت: ${activeSession.coHostNickSnapshot}`
                      : ''}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {/* Floating Width Resizer (S / M / L) */}
                {!cinemaMode && (
                  <div className="hidden sm:inline-flex items-center rounded-lg bg-white/10 p-0.5 text-[9px] font-black">
                    {(['sm', 'md', 'lg'] as const).map((sz) => (
                      <button
                        key={sz}
                        type="button"
                        data-testid={`watch-size-${sz}`}
                        onClick={() => handleSelectFloatingSize(sz)}
                        className={`rounded px-1.5 py-0.5 uppercase transition ${
                          floatingSize === sz
                            ? 'bg-amber-500 text-slate-950'
                            : 'text-slate-300 hover:text-white'
                        }`}
                        title={
                          sz === 'sm'
                            ? 'حجم صغير (320px)'
                            : sz === 'md'
                              ? 'حجم متوسط (430px)'
                              : 'حجم كبير (540px)'
                        }
                      >
                        {sz}
                      </button>
                    ))}
                  </div>
                )}

                {cinemaMode ? (
                  <div className="flex items-center gap-1">
                    {activeSession.scopeType === 'room' && (
                      <button
                        type="button"
                        data-testid="watch-cinema-toggle-chat-btn"
                        onClick={() => setCinemaChatOpen((v) => !v)}
                        className={`inline-flex h-7 items-center gap-1 rounded-lg px-2 text-[10px] font-extrabold transition ${
                          cinemaChatOpen
                            ? 'bg-sky-500/25 text-sky-200'
                            : 'bg-white/10 text-slate-300'
                        }`}
                        title="إظهار أو إخفاء دردشة السينما"
                      >
                        <MessageSquare className="h-3 w-3" />
                        <span className="hidden sm:inline">
                          {cinemaChatOpen ? 'إخفاء الدردشة' : 'إظهار الدردشة'}
                        </span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setCinemaMode(false)}
                      className="inline-flex h-7 items-center gap-1 rounded-lg bg-amber-500 px-2.5 text-[11px] font-extrabold text-slate-950 hover:bg-amber-400"
                    >
                      <Minimize2 className="h-3.5 w-3.5" />
                      <span className="hidden sm:inline">العودة للمشغل العائم</span>
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    data-testid="watch-enter-cinema-btn"
                    onClick={() => {
                      setMinimized(false);
                      setCinemaMode(true);
                    }}
                    className="flex h-7 items-center gap-1 rounded-lg bg-amber-500/20 border border-amber-400/40 px-2 text-[10px] font-extrabold text-amber-200 hover:bg-amber-500/30"
                    title="وضع السينما الكامل"
                  >
                    <Maximize className="h-3 w-3" />
                    <span className="hidden sm:inline">سينما</span>
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => setMuted((m) => !m)}
                  className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-slate-200 hover:bg-white/20"
                  title={muted ? 'تشغيل الصوت' : 'كتم الصوت'}
                >
                  {muted ? (
                    <VolumeX className="h-3.5 w-3.5 text-rose-400" />
                  ) : (
                    <Volume2 className="h-3.5 w-3.5" />
                  )}
                </button>

                {!cinemaMode && (
                  <button
                    type="button"
                    data-testid="watch-minimize-btn"
                    onClick={() => setMinimized(true)}
                    className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-slate-200 hover:bg-white/20"
                    title="تصغير إلى شريط زاوية صغير لتصفح الشات"
                  >
                    <Minimize2 className="h-3.5 w-3.5" />
                  </button>
                )}

                {isHostOrAdmin ? (
                  <button
                    type="button"
                    disabled={busyControl}
                    onClick={() => void handleStopSession(activeSession)}
                    className="flex h-7 items-center gap-1 rounded-lg bg-rose-600 px-2 text-[10px] font-extrabold text-white hover:bg-rose-500 disabled:opacity-50"
                  >
                    <Square className="h-3 w-3" />
                    <span>{cinemaMode ? 'إنهاء البث' : 'إنهاء'}</span>
                  </button>
                ) : (
                  !cinemaMode && (
                    <button
                      type="button"
                      onClick={() =>
                        setDismissedSessionIds((prev) => [...prev, activeSession.id])
                      }
                      className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-600/80 text-white hover:bg-rose-500"
                      title="إخفاء المشغل (يمكنك العودة له من شريط المايكات)"
                    >
                      <X className="h-3.5 w-3.5" />
                    </button>
                  )
                )}
              </div>
            </div>
          )}

          {!cinemaMode && !immersiveTheater && visibleSessions.length > 1 && !minimized && (
            <div className="flex items-center gap-1 overflow-x-auto bg-slate-900/90 px-2.5 py-1.5 border-b border-white/10">
              {visibleSessions.map((s) => (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedSessionId(s.id)}
                  className={`shrink-0 rounded-md px-2 py-0.5 text-[10px] font-bold transition ${
                    s.id === activeSession.id
                      ? 'bg-amber-500 text-slate-950'
                      : 'bg-white/10 text-slate-300 hover:bg-white/20'
                  }`}
                >
                  {s.scopeType === 'pm' ? 'خاص' : 'الغرفة'}: {s.mediaTitle.slice(0, 18)}
                </button>
              ))}
            </div>
          )}

          {/* Unified Body: NEVER uses display:none! When minimized, collapses into an ultra-compact 50px FREELY-DRAGGABLE strip so 24-30 FPS hardware video NEVER throttles while chatting! */}
          <div
            data-testid={minimized && !cinemaMode ? 'watch-minimized-drag-handle' : undefined}
            onPointerDown={minimized && !cinemaMode ? handleDragPointerDown : undefined}
            onPointerMove={minimized && !cinemaMode ? handleDragPointerMove : undefined}
            onPointerUp={minimized && !cinemaMode ? handleDragPointerUp : undefined}
            onPointerCancel={minimized && !cinemaMode ? handleDragPointerUp : undefined}
            className={
              immersiveTheater
                ? 'flex-1 min-h-0 flex flex-col'
                : cinemaMode
                  ? 'flex-1 min-h-0 flex flex-col sm:flex-row'
                  : minimized
                    ? 'flex items-center gap-2 px-2 py-1.5 bg-gradient-to-l from-slate-900 via-[#161922] to-slate-900 touch-none select-none cursor-grab active:cursor-grabbing'
                    : 'block'
            }
          >
            <div
              className={
                immersiveTheater || cinemaMode
                  ? 'flex-1 min-h-0 flex flex-col'
                  : minimized
                    ? 'flex flex-1 min-w-0 items-center gap-2'
                    : 'block'
              }
            >
              {minimized && !cinemaMode && !immersiveTheater && (
                <GripHorizontal
                  className="h-4 w-4 shrink-0 text-slate-400"
                  aria-hidden="true"
                />
              )}
              {renderMediaStage(cinemaMode, minimized && !cinemaMode && !immersiveTheater)}
              {immersiveTheater ? null : minimized && !cinemaMode ? (
                <>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[11px] font-extrabold text-white">
                      {activeSession.mediaTitle}
                    </p>
                    <p className="truncate text-[9px] text-emerald-300 font-bold">
                      {activeSession.hostMemberId === viewer.memberId
                        ? `⚡ يبث الآن • ${hostRelayStats?.viewerCount ?? 0} مشاهد`
                        : '⚡ بث مباشر مستمر'}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setMuted((m) => !m)}
                      className="flex h-6 w-6 items-center justify-center rounded-md bg-white/10 text-slate-200 hover:bg-white/20"
                      title={muted ? 'تشغيل الصوت' : 'كتم الصوت'}
                    >
                      {muted ? (
                        <VolumeX className="h-3 w-3 text-rose-400" />
                      ) : (
                        <Volume2 className="h-3 w-3" />
                      )}
                    </button>
                    <button
                      type="button"
                      data-testid="watch-expand-btn"
                      onClick={() => setMinimized(false)}
                      className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-500 text-slate-950 hover:bg-amber-400"
                      title="توسيع المشغل"
                    >
                      <Maximize2 className="h-3 w-3" />
                    </button>
                  </div>
                </>
              ) : (
                renderControlsFooter()
              )}
            </div>

            {cinemaMode && !immersiveTheater && cinemaChatOpen && activeSession.scopeType === 'room' && (
              <aside className="flex h-48 sm:h-auto sm:w-64 md:w-72 lg:w-80 xl:w-96 shrink-0 flex-col border-t sm:border-t-0 sm:border-r border-white/10 bg-slate-900/95">
                <div className="shrink-0 border-b border-white/10 px-3 py-2 text-xs font-extrabold text-amber-300">
                  💬 دردشة السينما المباشرة
                </div>
                <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1.5 text-xs">
                  {roomMessages.slice(-30).map((m) => (
                    <div
                      key={m.id}
                      className="rounded-lg bg-slate-950/75 px-2.5 py-1.5 leading-relaxed"
                    >
                      <span
                        className="font-extrabold ml-1.5"
                        style={{ color: m.senderColorSnapshot || '#fbbf24' }}
                      >
                        {m.senderNickSnapshot}:
                      </span>
                      <span className="text-slate-200 break-words">{m.content}</span>
                    </div>
                  ))}
                </div>
                {onSendQuickRoomMessage && (
                  <form
                    onSubmit={handleQuickChatSubmit}
                    className="shrink-0 flex items-center gap-1.5 border-t border-white/10 p-2"
                  >
                    <input
                      type="text"
                      value={quickChatDraft}
                      onChange={(e) => setQuickChatDraft(e.target.value)}
                      placeholder="علّق مع الجميع أثناء المشاهدة..."
                      className="flex-1 rounded-lg border border-white/15 bg-slate-950 px-2.5 py-1.5 text-xs text-white outline-none focus:border-amber-400"
                    />
                    <button
                      type="submit"
                      disabled={sendingQuickChat || !quickChatDraft.trim()}
                      className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-500 text-slate-950 hover:bg-amber-400 disabled:opacity-45"
                    >
                      <Send className="h-3.5 w-3.5" />
                    </button>
                  </form>
                )}
              </aside>
            )}
          </div>
        </div>
      )}
    </>
  );
}

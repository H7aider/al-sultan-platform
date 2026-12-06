'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  CheckCircle2,
  Crop,
  Eye,
  EyeOff,
  FastForward,
  FileVideo,
  Gamepad2,
  Link2,
  Loader2,
  Maximize,
  Maximize2,
  Minimize2,
  MonitorPlay,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Rewind,
  Search,
  Send,
  Sparkles,
  Square,
  Subtitles,
  Tv,
  Upload,
  Volume2,
  VolumeX,
  X,
  Zap,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import { CloudRelayViewerPlayer } from './CloudRelayViewerPlayer';
import { LiveKitViewerPlayer } from './LiveKitViewerPlayer';
import { buildTenantFetchHeaders } from './fingerprint';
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
  LOCAL_INSTANT_UPLOAD_MAX_BYTES,
  LOCAL_UPLOAD_SLICE_BYTES,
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

const REACTION_EMOJIS = ['❤️', '🔥', '😂', '👏', '🍿', '😮'] as const;
const HIDE_REACTIONS_STORAGE_KEY = 'alsultan_watch_hide_reactions';
const DELAY_OPTIONS = [12, 16, 20] as const;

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

  // Preview state for Local Video/Audio File (Smart Instant Original Upload <= 25MB OR Live Stream!)
  const localFileRef = useRef<File | null>(null);
  const [localFileObjectUrl, setLocalFileObjectUrl] = useState<string | null>(null);
  const [localFileName, setLocalFileName] = useState<string | null>(null);
  const [localFileSizeBytes, setLocalFileSizeBytes] = useState<number>(0);
  const [localFileDeliveryMode, setLocalFileDeliveryMode] = useState<
    'instant_upload' | 'live_stream'
  >('instant_upload');
  const [uploadProgressPct, setUploadProgressPct] = useState<number | null>(null);
  const localFilePreviewRef = useRef<HTMLVideoElement | null>(null);

  // Host's active LiveKit / Cloud Relay broadcaster controller (uses GPU-safe fresh decoder!)
  const broadcasterRef = useRef<HostBroadcastController | null>(null);
  const hostPreviewVideoRef = useRef<HTMLVideoElement | null>(null);
  const hostPreviewStreamRef = useRef<MediaStream | null>(null);
  const hostingSessionIdRef = useRef<number | null>(null);
  const [hasActiveHostRelay, setHasActiveHostRelay] = useState(false);
  const [activeRelayHasSubtitles, setActiveRelayHasSubtitles] = useState(false);
  const [hostRelayStats, setHostRelayStats] = useState<CloudRelayStats | null>(null);
  const [hostRelayStreamTick, setHostRelayStreamTick] = useState(0);

  // === 2. Floating & Cinema Player UI State ===
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [dismissedSessionIds, setDismissedSessionIds] = useState<number[]>([]);
  const [minimized, setMinimized] = useState(false);
  const [cinemaMode, setCinemaMode] = useState(false);
  const [muted, setMuted] = useState(false);
  const [ytSyncEpoch, setYtSyncEpoch] = useState(0);
  const [busyControl, setBusyControl] = useState(false);
  const [remotePickerOpen, setRemotePickerOpen] = useState(false);
  const [quickChatDraft, setQuickChatDraft] = useState('');
  const [sendingQuickChat, setSendingQuickChat] = useState(false);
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
  const localReactionSeqRef = useRef<number>(0);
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

  // Attach host relay preview stream to floating/cinema <video>
  useEffect(() => {
    if (
      hasActiveHostRelay &&
      hostPreviewVideoRef.current &&
      hostPreviewStreamRef.current
    ) {
      if (hostPreviewVideoRef.current.srcObject !== hostPreviewStreamRef.current) {
        hostPreviewVideoRef.current.srcObject = hostPreviewStreamRef.current;
      }
      hostPreviewVideoRef.current.play().catch(() => {});
    }
  }, [hasActiveHostRelay, hostRelayStreamTick, minimized, cinemaMode, activeSession?.id]);

  // Sync host local monitor mute toggle cleanly without muting viewers!
  useEffect(() => {
    broadcasterRef.current?.setLocalMonitorMuted(muted);
  }, [muted]);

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
    hostPreviewStreamRef.current = null;
    hostingSessionIdRef.current = null;
    setHasActiveHostRelay(false);
    setActiveRelayHasSubtitles(false);
    setHostRelayStats(null);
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
    localFileRef.current = null;
    setLocalFileSizeBytes(0);
    setUploadProgressPct(null);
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

  // Viewer drift sync for direct HTML5/HLS URL mode
  useEffect(() => {
    if (!activeSession || activeSession.embedType !== 'video') return;
    if (activeSession.hostMemberId === viewer.memberId) return;
    const vid = html5VideoRef.current;
    if (!vid) return;

    const expectedSec = estimatePlaybackSec(activeSession);
    if (Number.isFinite(vid.duration) && Math.abs(vid.currentTime - expectedSec) > 2.5) {
      try {
        vid.currentTime = expectedSec;
      } catch {
        // ignore
      }
    }
    if (activeSession.isPlaying && vid.paused) {
      vid.play().catch(() => {});
    } else if (!activeSession.isPlaying && !vid.paused) {
      vid.pause();
    }
  }, [activeSession, viewer.memberId]);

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

      const broadcaster: HostBroadcastController & {
        start(localMuted?: boolean): Promise<MediaStream>;
      } = useLiveKit
        ? new LiveKitWatchPublisher(commonOpts)
        : new CloudRelayBroadcaster({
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
      hostPreviewStreamRef.current = previewStream;
      hostingSessionIdRef.current = sessionId;
      setHasActiveHostRelay(true);
      setActiveRelayHasSubtitles(Boolean(opts.subtitles && opts.subtitles.length > 0));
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
        localFileRef.current = null;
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
    setUploadProgressPct(null);
    if (localFileObjectUrl) URL.revokeObjectURL(localFileObjectUrl);
    const objUrl = URL.createObjectURL(file);
    localFileRef.current = file;
    setLocalFileObjectUrl(objUrl);
    setLocalFileName(file.name);
    setLocalFileSizeBytes(file.size);
    setLocalFileDeliveryMode(
      file.size <= LOCAL_INSTANT_UPLOAD_MAX_BYTES ? 'instant_upload' : 'live_stream'
    );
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
    if (cues.length > 0) {
      // Burning in subtitles requires live stream mode
      setLocalFileDeliveryMode('live_stream');
    }
    onToast?.(
      cues.length > 0
        ? `تم تحميل ملف الترجمة بنجاح (${cues.length} سطر) وتفعيل البث الحي لدمجها ✅`
        : 'تعذر قراءة ملف الترجمة (.SRT / .VTT)',
      cues.length > 0 ? 'info' : 'warn'
    );
  }

  async function handlePublishLocalFileInstantUpload() {
    const file = localFileRef.current;
    if (!launchRequest || !file || starting) return;
    if (file.size > LOCAL_INSTANT_UPLOAD_MAX_BYTES) {
      setLaunchError('حجم الملف يتجاوز 25MB — استخدم وضع البث المباشر للأفلام الطويلة.');
      return;
    }

    setLaunchError(null);
    setStarting(true);
    setUploadProgressPct(2);

    const title = mediaTitle.trim() || file.name.replace(/\.[^.]+$/, '') || 'فيديو مباشر من جهاز المضيف';
    const mimeType = file.type || 'video/mp4';
    const previewTime = localFilePreviewRef.current?.currentTime || 0;
    localFilePreviewRef.current?.pause();

    let createdSessionId: number | null = null;
    try {
      // 1. Create synced local_file session
      const startRes = await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          action: 'start',
          scopeType: launchRequest.scopeType,
          roomId: launchRequest.roomId ?? null,
          peerMemberId: launchRequest.peerMemberId ?? null,
          mode: 'local_file',
          relayMimeType: mimeType,
          mediaTitle: title,
        }),
      });
      const startData = (await startRes.json().catch(() => ({}))) as {
        error?: string;
        session?: WatchSessionDTO;
      };
      if (!startRes.ok || !startData.session) {
        setLaunchError(startData.error || 'تعذر إنشاء جلسة رفع الفيديو');
        return;
      }

      createdSessionId = startData.session.id;
      const totalParts = Math.max(1, Math.ceil(file.size / LOCAL_UPLOAD_SLICE_BYTES));

      // 2. Upload 3MB slices cleanly to /watch-party/media/[sessionId]
      for (let i = 0; i < totalParts; i += 1) {
        const startByte = i * LOCAL_UPLOAD_SLICE_BYTES;
        const endByte = Math.min(file.size, startByte + LOCAL_UPLOAD_SLICE_BYTES);
        const slice = file.slice(startByte, endByte);

        const qs = new URLSearchParams({
          part: String(i),
          mimeType,
        });
        const upRes = await fetch(
          `/api/t/${encodeURIComponent(slug)}/watch-party/media/${createdSessionId}?${qs.toString()}`,
          {
            method: 'POST',
            headers: buildTenantFetchHeaders({
              'content-type': 'application/octet-stream',
            }),
            body: slice,
          }
        );
        if (!upRes.ok) {
          const errBody = (await upRes.json().catch(() => ({}))) as { error?: string };
          throw new Error(errBody.error || `فشل رفع الجزء ${i + 1} من الفيديو`);
        }
        setUploadProgressPct(Math.round(((i + 1) / totalParts) * 95));
      }

      // 3. Flip session to playing so Host & ALL Viewers play crisp original video immediately!
      await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          action: 'sync_state',
          sessionId: createdSessionId,
          isPlaying: true,
          playbackSec: Math.floor(previewTime),
        }),
      });

      setUploadProgressPct(100);
      setSelectedSessionId(createdSessionId);
      setDismissedSessionIds((prev) => prev.filter((id) => id !== createdSessionId));
      setMinimized(false);
      setRawInputUrl('');
      setMediaTitle('');
      handleCloseStudio();
      onToast?.(
        `✅ تم رفع ومشاركة «${title}» بالجودة الأصلية 100% لجميع المشاهدين والهواتف!`,
        'info'
      );
      await onRefreshSync();
    } catch (err) {
      if (createdSessionId) {
        void fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ action: 'stop', sessionId: createdSessionId }),
        }).catch(() => {});
      }
      setLaunchError(
        err instanceof Error ? err.message : 'تعذر رفع الفيديو — جرّب وضع البث المباشر.'
      );
    } finally {
      setStarting(false);
      setUploadProgressPct(null);
    }
  }

  async function handlePublishLocalFileRelay() {
    if (!localFileObjectUrl) return;
    if (
      localFileDeliveryMode === 'instant_upload' &&
      localFileRef.current &&
      localFileRef.current.size <= LOCAL_INSTANT_UPLOAD_MAX_BYTES
    ) {
      await handlePublishLocalFileInstantUpload();
      return;
    }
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

  async function handleSendReaction(sessionId: number, emoji: string) {
    if (!hideReactions) {
      localReactionSeqRef.current += 1;
      const localId = `opt-${sessionId}-${localReactionSeqRef.current}`;
      setFloatingBurst((prev) =>
        [
          ...prev,
          { id: localId, emoji, nick: viewer.decoratedNick, leftPct: hashOffsetPct(localId) },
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
  }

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
      setRemotePickerOpen(false);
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

  const youtubeSrc = useMemo(() => {
    if (!activeSession || activeSession.embedType !== 'youtube' || !activeSession.mediaUrl) {
      return null;
    }
    const startSec = estimatePlaybackSec(activeSession);
    const sep = activeSession.mediaUrl.includes('?') ? '&' : '?';
    const autoplayFlag = activeSession.isPlaying ? '1' : '0';
    const muteFlag = muted ? '1' : '0';
    return `${activeSession.mediaUrl}${sep}autoplay=${autoplayFlag}&mute=${muteFlag}&start=${startSec}&rel=0&modestbranding=1&v=${ytSyncEpoch}`;
  }, [activeSession, muted, ytSyncEpoch]);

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

  // Shared video stage renderer (used cleanly in both Floating & Full Cinema Mode)
  const renderMediaStage = (inCinema: boolean) => {
    if (!activeSession) return null;

    return (
      <div
        className={`relative w-full bg-black overflow-hidden ${
          inCinema ? 'flex-1 min-h-[260px]' : 'aspect-video'
        }`}
      >
        {/* 1. LiveKit SFU OR Temporary Cloud Relay Broadcast (Pure Video + Audio for ALL ISPs & Countries!) */}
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
                <video
                  ref={hostPreviewVideoRef}
                  muted
                  autoPlay
                  playsInline
                  className="h-full w-full object-contain"
                />
                <div className="pointer-events-none absolute top-2 right-2 z-10 flex flex-wrap items-center gap-1.5">
                  {activeSession.embedType === 'livekit' ? (
                    <>
                      <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600/95 px-2 py-0.5 text-[10px] font-extrabold text-white shadow">
                        <Zap className="h-2.5 w-2.5 animate-pulse" />
                        <span>
                          بث LiveKit SFU • {activeSession.relayQuality || relayQuality}
                        </span>
                      </span>
                      {hostRelayStats && (
                        <span className="rounded-md bg-black/75 px-2 py-0.5 text-[10px] font-bold text-amber-200 shadow">
                          مشاهدون: {hostRelayStats.viewerCount ?? 0}
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="inline-flex items-center gap-1 rounded-md bg-rose-600/95 px-2 py-0.5 text-[10px] font-extrabold text-white shadow">
                        <Radio className="h-2.5 w-2.5 animate-pulse" />
                        <span>
                          بث سحابي مؤقت • {activeSession.relayQuality || relayQuality}
                        </span>
                      </span>
                      {hostRelayStats && hostRelayStats.seqUploaded >= 0 && (
                        <span className="rounded-md bg-emerald-600/90 px-2 py-0.5 text-[10px] font-bold text-white shadow">
                          مقطع #{hostRelayStats.seqUploaded + 1} ({hostRelayStats.lastChunkKb} KB)
                        </span>
                      )}
                    </>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-xs text-slate-300">
                <p>توقف البث المباشر من جهازك.</p>
                <button
                  type="button"
                  onClick={() => void handleStopSession(activeSession)}
                  className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white"
                >
                  إنهاء الجلسة
                </button>
              </div>
            )
          ) : activeSession.embedType === 'livekit' ? (
            <LiveKitViewerPlayer
              slug={slug}
              session={activeSession}
              muted={muted}
              onUnmuteRequest={() => setMuted(false)}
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

        {/* 2. YouTube */}
        {activeSession.embedType === 'youtube' && youtubeSrc && (
          <iframe
            key={`${activeSession.id}-${ytSyncEpoch}-${activeSession.isPlaying ? 'p' : 's'}`}
            src={youtubeSrc}
            title={activeSession.mediaTitle}
            className="h-full w-full"
            allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
            allowFullScreen
          />
        )}

        {/* 3. Direct Public Video / HLS / Instant Original-Quality Local Upload */}
        {activeSession.embedType === 'video' && activeSession.mediaUrl && (
          activeSession.mode === 'local_file' &&
          !activeSession.isPlaying &&
          activeSession.playbackSec === 0 ? (
            <div className="flex h-full w-full flex-col items-center justify-center gap-2.5 bg-slate-950/90 p-4 text-center">
              <Loader2 className="h-6 w-6 animate-spin text-amber-400" />
              <p className="text-xs font-extrabold text-white">
                جاري رفع الفيلم بالجودة الأصلية من جهاز المضيف...
              </p>
            </div>
          ) : (
            <div
              data-testid={
                activeSession.mode === 'local_file'
                  ? 'local-upload-video-player'
                  : 'direct-video-player'
              }
              className="relative h-full w-full"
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
              {activeSession.mode === 'local_file' && (
                <span className="pointer-events-none absolute top-2 right-2 z-10 inline-flex items-center gap-1 rounded-md bg-emerald-600/90 px-2 py-0.5 text-[10px] font-extrabold text-white shadow">
                  <Upload className="h-2.5 w-2.5" />
                  <span>جودة أصلية 100%</span>
                </span>
              )}
            </div>
          )
        )}

        {/* 4. Isolated Known Video Player Embed (Vimeo/Dailymotion) */}
        {activeSession.embedType === 'embed' && activeSession.mediaUrl && (
          <iframe
            src={activeSession.mediaUrl}
            title={activeSession.mediaTitle}
            className="h-full w-full"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
          />
        )}

        {/* Feature #1: Live Floating Emoji Rain Overlay (hideable per viewer!) */}
        {!hideReactions && floatingBurst.length > 0 && (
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
      </div>
    );
  };

  // Shared reaction + remote + playback bar
  const renderControlsFooter = () => {
    if (!activeSession) return null;
    const isHostCloudRelay =
      (activeSession.embedType === 'cloud_relay' ||
        activeSession.embedType === 'livekit') &&
      activeSession.hostMemberId === viewer.memberId &&
      hasActiveHostRelay;
    const isSyncedDirectMode =
      activeSession.mode === 'url' || activeSession.mode === 'local_file';

    return (
      <div className="bg-slate-900/95 border-t border-white/10 px-3 py-2 space-y-2">
        {/* Live Reactions Row + Viewer Hide/Show Reactions Toggle */}
        <div className="flex flex-wrap items-center justify-between gap-1.5">
          <div className="flex items-center gap-1">
            {REACTION_EMOJIS.map((emoji) => (
              <button
                key={emoji}
                type="button"
                onClick={() => void handleSendReaction(activeSession.id, emoji)}
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-sm hover:bg-amber-500/25 hover:scale-110 active:scale-95 transition"
                title={`أرسل تفاعل ${emoji}`}
              >
                {emoji}
              </button>
            ))}
          </div>

          <button
            type="button"
            data-testid="watch-toggle-reactions-btn"
            onClick={toggleHideReactions}
            className={`inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[10px] font-bold transition ${
              hideReactions
                ? 'bg-slate-800 text-slate-400 hover:bg-slate-700'
                : 'bg-white/10 text-amber-200 hover:bg-white/20'
            }`}
          >
            {hideReactions ? (
              <>
                <EyeOff className="h-3 w-3" />
                <span>التفاعلات مخفية</span>
              </>
            ) : (
              <>
                <Eye className="h-3 w-3" />
                <span>إخفاء التفاعلات</span>
              </>
            )}
          </button>
        </div>

        {/* Playback + Remote Holder Row */}
        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
          <div className="flex flex-wrap items-center gap-2">
            {isHostCloudRelay && hostRelayStats ? (
              <span className="font-mono text-amber-300">
                {hostRelayStats.paused ? '⏸' : '▶'}{' '}
                {formatClock(hostRelayStats.currentTimeSec)}
                {hostRelayStats.durationSec > 0
                  ? ` / ${formatClock(hostRelayStats.durationSec)}`
                  : ''}
              </span>
            ) : isSyncedDirectMode ? (
              <span className="font-mono text-amber-300">
                {activeSession.isPlaying ? '▶' : '⏸'}{' '}
                {formatClock(estimatePlaybackSec(activeSession))}
              </span>
            ) : activeSession.embedType === 'livekit' ? (
              <span className="text-[10px] font-bold text-emerald-300">
                ⚡ بث فائق السرعة LiveKit (مباشر بدون تأخير)
              </span>
            ) : (
              <span className="text-[10px] font-bold text-emerald-300">
                📡 بث سحابي صافي (تأخير ~{activeSession.relayDelaySec}ث)
              </span>
            )}

            {activeSession.coHostNickSnapshot && (
              <span className="inline-flex items-center gap-1 rounded-md bg-indigo-500/20 border border-indigo-400/35 px-2 py-0.5 text-[10px] font-bold text-indigo-200">
                <Gamepad2 className="h-3 w-3" />
                <span>الريموت: {activeSession.coHostNickSnapshot}</span>
                {isHostOrAdmin && (
                  <button
                    type="button"
                    disabled={busyControl}
                    onClick={() => void handlePassRemote(activeSession.id, null)}
                    className="mr-1 rounded bg-rose-600/80 px-1 text-[9px] text-white hover:bg-rose-500"
                  >
                    سحب
                  </button>
                )}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1">
            {/* Host Controls for Cloud Relay Movie Playback */}
            {isHostCloudRelay && (
              <>
                {activeRelayHasSubtitles && (
                  <button
                    type="button"
                    onClick={() => {
                      setSubtitlesEnabled((prev) => {
                        const next = !prev;
                        broadcasterRef.current?.setSubtitlesEnabled(next);
                        return next;
                      });
                    }}
                    className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-bold ${
                      subtitlesEnabled
                        ? 'bg-emerald-500/25 text-emerald-200'
                        : 'bg-white/10 text-slate-400'
                    }`}
                    title="تشغيل/إيقاف الترجمة العربية المدمجة"
                  >
                    <Subtitles className="h-3 w-3" />
                    <span>ترجمة</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => broadcasterRef.current?.seekBy(-15)}
                  className="rounded-md bg-white/10 p-1.5 hover:bg-white/20"
                  title="رجوع 15 ثانية"
                >
                  <Rewind className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    broadcasterRef.current?.togglePlayPause();
                  }}
                  className="rounded-md bg-amber-500 px-2.5 py-1 font-extrabold text-slate-950 hover:bg-amber-400"
                >
                  {hostRelayStats?.paused ? (
                    <Play className="h-3.5 w-3.5" />
                  ) : (
                    <Pause className="h-3.5 w-3.5" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => broadcasterRef.current?.seekBy(15)}
                  className="rounded-md bg-white/10 p-1.5 hover:bg-white/20"
                  title="تقديم 15 ثانية"
                >
                  <FastForward className="h-3.5 w-3.5" />
                </button>
              </>
            )}

            {/* Pass Remote Button (Feature #2) */}
            {isHostOrAdmin && activeSession.scopeType === 'room' && (
              <button
                type="button"
                data-testid="watch-pass-remote-btn"
                onClick={() => setRemotePickerOpen((v) => !v)}
                className={`inline-flex items-center gap-1 rounded-md px-2 py-1 text-[10px] font-extrabold transition ${
                  remotePickerOpen
                    ? 'bg-indigo-500 text-white'
                    : 'bg-indigo-500/20 text-indigo-200 hover:bg-indigo-500/30'
                }`}
              >
                <Gamepad2 className="h-3.5 w-3.5" />
                <span>إعطاء الريموت</span>
              </button>
            )}

            {/* Swap Video Button (for Host OR Co-Host holding Remote!) */}
            {canControlActiveSession && activeSession.mode === 'url' && onOpenSwapVideo && (
              <button
                type="button"
                onClick={() => onOpenSwapVideo(activeSession)}
                className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[10px] font-bold text-amber-200 hover:bg-white/20"
              >
                <Sparkles className="h-3 w-3" />
                <span>تغيير الفلم</span>
              </button>
            )}

            {/* URL / Local Uploaded Video Sync Controls */}
            {isSyncedDirectMode &&
              (canControlActiveSession ? (
                <>
                  <button
                    type="button"
                    disabled={busyControl}
                    onClick={() =>
                      void syncPlaybackState(activeSession.id, {
                        playbackSec: Math.max(0, estimatePlaybackSec(activeSession) - 15),
                        isPlaying: activeSession.isPlaying,
                      })
                    }
                    className="rounded-md bg-white/10 p-1.5 hover:bg-white/20 disabled:opacity-40"
                    title="رجوع 15 ثانية"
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
                    className="rounded-md bg-amber-500 px-2.5 py-1 font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-40"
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
                        playbackSec: estimatePlaybackSec(activeSession) + 15,
                        isPlaying: activeSession.isPlaying,
                      })
                    }
                    className="rounded-md bg-white/10 p-1.5 hover:bg-white/20 disabled:opacity-40"
                    title="تقديم 15 ثانية"
                  >
                    <FastForward className="h-3.5 w-3.5" />
                  </button>
                </>
              ) : (
                <button
                  type="button"
                  onClick={() => setYtSyncEpoch((e) => e + 1)}
                  className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 font-bold text-slate-200 hover:bg-white/20"
                >
                  <RefreshCw className="h-3 w-3" />
                  <span>مزامنة</span>
                </button>
              ))}
          </div>
        </div>

        {/* Inline Pass Remote Member Picker */}
        {remotePickerOpen && isHostOrAdmin && (
          <div className="rounded-xl border border-indigo-400/35 bg-slate-950/90 p-2.5 space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-extrabold text-indigo-300">
                اختر شريكاً في الغرفة لإعطائه ريموت التحكم:
              </span>
              <button
                type="button"
                onClick={() => setRemotePickerOpen(false)}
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
                        ألصق الرابط واضغط «فحص ومعاينة الفلم» — ولا يُبث للمشاهدين إلا الفيديو الصافي والصوت عبر السيرفر المؤقت.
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

              {/* === TAB 3: Local Device Video File (Smart Instant Original Upload <= 25MB OR Live Stream!) === */}
              {launchTab === 'local_file' && (
                <div className="space-y-3.5">
                  <div className="rounded-xl border border-purple-400/30 bg-purple-500/10 p-3.5 text-xs leading-relaxed text-purple-100">
                    اختر أي فيلم أو مقطع فيديو/صوت من جهازك (MP4 / WebM / MP3): المقاطع حتى <strong>25MB</strong> تُرفع فوراً <strong>بالجودة الأصلية 100% بدون أي شاشة سوداء</strong> وتعمل على الآيفون والأندرويد والكمبيوتر، والأفلام الطويلة تُبث مباشرة عبر LiveKit بدون انتظار!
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

                      {/* Smart Delivery Mode Selector for Local Files */}
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 rounded-xl border border-emerald-400/25 bg-slate-900/90 p-2">
                        <button
                          type="button"
                          disabled={localFileSizeBytes > LOCAL_INSTANT_UPLOAD_MAX_BYTES}
                          data-testid="watch-local-mode-upload"
                          onClick={() => setLocalFileDeliveryMode('instant_upload')}
                          className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-extrabold transition disabled:opacity-40 ${
                            localFileDeliveryMode === 'instant_upload'
                              ? 'bg-emerald-500 text-slate-950 shadow'
                              : 'bg-slate-950 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          <Upload className="h-3.5 w-3.5 shrink-0" />
                          <span>
                            {localFileSizeBytes <= LOCAL_INSTANT_UPLOAD_MAX_BYTES
                              ? 'رفع فوري بالجودة الأصلية 100% (مُوصى به)'
                              : 'الرفع الفوري للملفات حتى 25MB فقط'}
                          </span>
                        </button>
                        <button
                          type="button"
                          data-testid="watch-local-mode-stream"
                          onClick={() => setLocalFileDeliveryMode('live_stream')}
                          className={`flex items-center justify-center gap-1.5 rounded-lg px-2.5 py-2 text-xs font-extrabold transition ${
                            localFileDeliveryMode === 'live_stream'
                              ? 'bg-amber-500 text-slate-950 shadow'
                              : 'bg-slate-950 text-slate-300 hover:bg-white/10'
                          }`}
                        >
                          <Zap className="h-3.5 w-3.5 shrink-0" />
                          <span>بث حي مباشر (للأفلام الطويلة أو دمج الترجمة)</span>
                        </button>
                      </div>

                      {localFileDeliveryMode === 'live_stream' && renderRelayConfigBar()}

                      {uploadProgressPct !== null && (
                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px] font-bold text-emerald-300">
                            <span>جاري رفع الفيديو بالجودة الأصلية إلى السيرفر...</span>
                            <span>{uploadProgressPct}%</span>
                          </div>
                          <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                            <div
                              className="h-full rounded-full bg-gradient-to-l from-amber-400 to-emerald-400 transition-all duration-300"
                              style={{ width: `${uploadProgressPct}%` }}
                            />
                          </div>
                        </div>
                      )}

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
                          {localFileDeliveryMode === 'instant_upload' ? (
                            <Upload className="h-4 w-4" />
                          ) : broadcastEngine === 'livekit' && livekitAvailable ? (
                            <Zap className="h-4 w-4" />
                          ) : (
                            <Radio className="h-4 w-4" />
                          )}
                          <span>
                            {starting
                              ? uploadProgressPct !== null
                                ? `جاري الرفع (${uploadProgressPct}%)...`
                                : 'جاري بدء البث...'
                              : localFileDeliveryMode === 'instant_upload'
                                ? 'ارفع وشارك الفيلم بالجودة الأصلية الآن'
                                : broadcastEngine === 'livekit' && livekitAvailable
                                  ? 'شارك الفيلم الآن (بث LiveKit فوري)'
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

      {/* === 2. UNIFIED FLOATING / FULL CINEMA PLAYER (Single mount = ZERO interruption when toggling Cinema!) === */}
      {activeSession && (
        <div
          data-testid={cinemaMode ? 'watch-cinema-overlay' : 'watch-party-player'}
          className={
            cinemaMode
              ? 'fixed inset-0 z-[75] flex flex-col bg-slate-950 text-white'
              : `fixed z-[65] transition-all shadow-2xl border border-amber-400/45 bg-slate-950/95 text-white overflow-hidden ${
                  minimized
                    ? 'bottom-[68px] left-3 w-72 rounded-2xl'
                    : 'bottom-[68px] left-3 w-[min(95vw,440px)] rounded-2xl'
                }`
          }
        >
          {/* Unified Header Bar */}
          <div
            className={
              cinemaMode
                ? 'shrink-0 flex items-center justify-between gap-2 border-b border-white/10 bg-[#0d1016] px-4 py-2.5'
                : 'flex items-center justify-between gap-2 bg-gradient-to-l from-slate-900 via-[#161922] to-slate-900 px-3 py-2 border-b border-white/10'
            }
          >
            <div className="flex items-center gap-2 min-w-0">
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
                  className={`truncate font-extrabold text-white ${
                    cinemaMode ? 'text-sm' : 'text-xs'
                  }`}
                >
                  {cinemaMode ? `🎬 وضع السينما — ${activeSession.mediaTitle}` : activeSession.mediaTitle}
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
              {cinemaMode ? (
                <button
                  type="button"
                  onClick={() => setCinemaMode(false)}
                  className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
                >
                  <Minimize2 className="h-3.5 w-3.5" />
                  <span>العودة للمشغل العائم</span>
                </button>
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
                  onClick={() => setMinimized((v) => !v)}
                  className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-slate-200 hover:bg-white/20"
                  title={minimized ? 'توسيع المشغل' : 'تصغير'}
                >
                  {minimized ? (
                    <Maximize2 className="h-3.5 w-3.5" />
                  ) : (
                    <Minimize2 className="h-3.5 w-3.5" />
                  )}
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

          {!cinemaMode && visibleSessions.length > 1 && !minimized && (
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

          {/* Unified Body: Keeps <CloudRelayViewerPlayer> mounted seamlessly across Cinema & Floating modes! */}
          <div
            className={
              cinemaMode
                ? 'flex-1 min-h-0 flex flex-col lg:flex-row'
                : minimized
                  ? 'hidden'
                  : 'block'
            }
          >
            <div className={cinemaMode ? 'flex-1 min-h-0 flex flex-col' : 'block'}>
              {renderMediaStage(cinemaMode)}
              {renderControlsFooter()}
            </div>

            {cinemaMode && activeSession.scopeType === 'room' && (
              <aside className="flex h-56 lg:h-auto lg:w-80 xl:w-96 shrink-0 flex-col border-t lg:border-t-0 lg:border-r border-white/10 bg-slate-900/95">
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

'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import {
  CheckCircle2,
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
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import { buildTenantFetchHeaders } from './fingerprint';
import {
  extractIceCandidatesFromPayload,
  getRtcConfiguration,
  IceCandidateBatcher,
} from './webrtc-utils';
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
  className,
  videoRef,
  onPlay,
  onPause,
  onSeeked,
}: {
  src: string;
  autoPlay?: boolean;
  muted?: boolean;
  className?: string;
  videoRef?: React.RefObject<HTMLVideoElement | null>;
  onPlay?: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  onPause?: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
  onSeeked?: (e: React.SyntheticEvent<HTMLVideoElement>) => void;
}) {
  const internalRef = useRef<HTMLVideoElement | null>(null);
  const targetRef = videoRef ?? internalRef;

  useEffect(() => {
    const el = targetRef.current;
    if (!el || !src) return;

    const isHls = /\.m3u8(\?|$)/i.test(src);
    if (isHls && Hls.isSupported()) {
      const hls = new Hls({
        enableWorker: true,
        lowLatencyMode: true,
      });
      hls.loadSource(src);
      hls.attachMedia(el);
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        if (autoPlay) el.play().catch(() => {});
      });
      return () => {
        hls.destroy();
      };
    }

    el.src = src;
    if (autoPlay) {
      el.play().catch(() => {});
    }
    return undefined;
  }, [src, autoPlay, targetRef]);

  return (
    <video
      ref={targetRef}
      controls
      autoPlay={autoPlay}
      muted={muted}
      playsInline
      className={className}
      onPlay={onPlay}
      onPause={onPause}
      onSeeked={onSeeked}
    />
  );
}

export function WatchPartyWidget({
  slug,
  viewer,
  onlineMembers,
  roomMessages,
  activeWatchSessions,
  incomingSignals,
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
  const [frameBlockedWarning, setFrameBlockedWarning] = useState(false);
  const [starting, setStarting] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // Preview state for Live Tab Capture (preview BEFORE sharing!)
  const [tabPreviewReady, setTabPreviewReady] = useState(false);
  const [tabPreviewHasAudio, setTabPreviewHasAudio] = useState(false);
  const tabPreviewStreamRef = useRef<MediaStream | null>(null);
  const tabPreviewVideoRef = useRef<HTMLVideoElement | null>(null);

  // Preview state for Local Video/Audio File (preview BEFORE sharing!)
  const [localFileObjectUrl, setLocalFileObjectUrl] = useState<string | null>(null);
  const [localFileName, setLocalFileName] = useState<string | null>(null);
  const localFilePreviewRef = useRef<HTMLVideoElement | null>(null);
  const localFileBroadcastVideoRef = useRef<HTMLVideoElement | null>(null);
  const [activeLocalFileUrl, setActiveLocalFileUrl] = useState<string | null>(null);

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

  // === 3. WebRTC Live Broadcast State & Refs ===
  const [liveStatus, setLiveStatus] = useState<
    'idle' | 'hosting' | 'connecting' | 'watching' | 'error'
  >('idle');
  const [liveViewerCount, setLiveViewerCount] = useState(0);
  const [liveStreamVersion, setLiveStreamVersion] = useState(0);
  const [hasLocalStream, setHasLocalStream] = useState(false);
  const [hasRemoteStream, setHasRemoteStream] = useState(false);

  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const hostingSessionIdRef = useRef<number | null>(null);
  const outboundPeersRef = useRef<Map<number, RTCPeerConnection>>(new Map());
  const inboundPeerRef = useRef<RTCPeerConnection | null>(null);
  const inboundSessionIdRef = useRef<number | null>(null);
  const processedSignalIdsRef = useRef<Set<number>>(new Set());
  const pendingIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const localVideoElRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoElRef = useRef<HTMLVideoElement | null>(null);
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

  // React to mic-bar "Live Watch" focus clicks
  useEffect(() => {
    if (!focusSessionSignal) return;
    const { id } = focusSessionSignal;
    Promise.resolve().then(() => {
      setDismissedSessionIds((prev) => prev.filter((x) => x !== id));
      setSelectedSessionId(id);
      setMinimized(false);
    });
  }, [focusSessionSignal]);

  // Attach tab preview stream to preview <video> element
  useEffect(() => {
    if (tabPreviewReady && tabPreviewVideoRef.current && tabPreviewStreamRef.current) {
      if (tabPreviewVideoRef.current.srcObject !== tabPreviewStreamRef.current) {
        tabPreviewVideoRef.current.srcObject = tabPreviewStreamRef.current;
      }
      tabPreviewVideoRef.current.play().catch(() => {});
    }
  }, [tabPreviewReady, launchTab, studioExpanded]);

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

  const handleCloseStudio = useCallback(() => {
    stopTabPreview();
    if (localFileObjectUrl) {
      URL.revokeObjectURL(localFileObjectUrl);
      setLocalFileObjectUrl(null);
      setLocalFileName(null);
    }
    setCandidates([]);
    setSelectedCandidateId(null);
    setFrameBlockedWarning(false);
    setLaunchError(null);
    setStudioExpanded(false);
    onCloseLaunch();
  }, [localFileObjectUrl, onCloseLaunch, stopTabPreview]);

  // Helper to send WebRTC signal (`callMode: 'watch'`)
  const sendWatchSignal = useCallback(
    async (input: {
      callId: string;
      roomId: number | null;
      toMemberId: number;
      signalType: 'ring' | 'offer' | 'answer' | 'ice' | 'hangup';
      payload: Record<string, unknown>;
    }) => {
      try {
        await fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/signal`, {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            callId: input.callId,
            roomId: input.roomId,
            toMemberId: input.toMemberId,
            callMode: 'watch',
            signalType: input.signalType,
            payload: input.payload,
          }),
        });
      } catch {
        // non-blocking
      }
    },
    [slug]
  );

  const iceBatcherRef = useRef<IceCandidateBatcher | null>(null);
  useEffect(() => {
    const batcher = new IceCandidateBatcher((key, candidatesList) => {
      const parts = key.split(':');
      if (parts.length !== 3) return;
      const sessionId = Number(parts[0]);
      const toMemberId = Number(parts[1]);
      const roomId = Number(parts[2]) || null;
      if (!sessionId || !toMemberId) return;
      void sendWatchSignal({
        callId: `watch-${sessionId}`,
        roomId,
        toMemberId,
        signalType: 'ice',
        payload: { candidates: candidatesList },
      });
    }, 150);
    iceBatcherRef.current = batcher;
    return () => {
      batcher.clear();
      iceBatcherRef.current = null;
    };
  }, [sendWatchSignal]);

  const cleanupOutbound = useCallback(() => {
    for (const pc of outboundPeersRef.current.values()) {
      try {
        pc.close();
      } catch {
        // ignore
      }
    }
    outboundPeersRef.current.clear();
    if (localStreamRef.current) {
      for (const track of localStreamRef.current.getTracks()) {
        try {
          track.stop();
        } catch {
          // ignore
        }
      }
      localStreamRef.current = null;
    }
    hostingSessionIdRef.current = null;
    setHasLocalStream(false);
    setLiveViewerCount(0);
    setLiveStatus((prev) => (prev === 'hosting' ? 'idle' : prev));
    setActiveLocalFileUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, []);

  const cleanupInbound = useCallback(() => {
    if (inboundPeerRef.current) {
      try {
        inboundPeerRef.current.close();
      } catch {
        // ignore
      }
      inboundPeerRef.current = null;
    }
    inboundSessionIdRef.current = null;
    remoteStreamRef.current = null;
    setHasRemoteStream(false);
    setLiveStatus((prev) =>
      prev === 'watching' || prev === 'connecting' ? 'idle' : prev
    );
    setLiveStreamVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    return () => {
      cleanupOutbound();
      cleanupInbound();
      stopTabPreview();
    };
  }, [cleanupInbound, cleanupOutbound, stopTabPreview]);

  // Attach local/remote live MediaStreams to their <video> elements safely
  useEffect(() => {
    if (localVideoElRef.current && localStreamRef.current) {
      if (localVideoElRef.current.srcObject !== localStreamRef.current) {
        localVideoElRef.current.srcObject = localStreamRef.current;
      }
      localVideoElRef.current.play().catch(() => {});
    }
    if (remoteVideoElRef.current && remoteStreamRef.current) {
      if (remoteVideoElRef.current.srcObject !== remoteStreamRef.current) {
        remoteVideoElRef.current.srcObject = remoteStreamRef.current;
      }
      remoteVideoElRef.current.muted = muted;
      remoteVideoElRef.current.play().catch(() => {});
    }
  }, [liveStreamVersion, activeSession?.id, minimized, cinemaMode, muted]);

  // Release local capture if hosted session ends on server
  useEffect(() => {
    if (hostingSessionIdRef.current === null) return;
    const stillActive = activeWatchSessions.some(
      (s) => s.id === hostingSessionIdRef.current && s.isActive
    );
    if (!stillActive) {
      Promise.resolve().then(() => {
        cleanupOutbound();
      });
    }
  }, [activeWatchSessions, cleanupOutbound]);

  // Trigger floating reactions animation whenever new reactions arrive from sync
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

  // Host: create outbound peer connection to a joining viewer
  const createOutboundPeerForViewer = useCallback(
    async (session: WatchSessionDTO, viewerMemberId: number) => {
      const stream = localStreamRef.current;
      if (!stream) return;

      const existing = outboundPeersRef.current.get(viewerMemberId);
      if (existing) {
        try {
          existing.close();
        } catch {
          // ignore
        }
        outboundPeersRef.current.delete(viewerMemberId);
      }

      const pc = new RTCPeerConnection(getRtcConfiguration());
      outboundPeersRef.current.set(viewerMemberId, pc);
      setLiveViewerCount(outboundPeersRef.current.size);

      for (const track of stream.getTracks()) {
        pc.addTrack(track, stream);
      }

      const batchKey = `${session.id}:${viewerMemberId}:${session.roomId ?? 0}`;
      pc.onicecandidate = (ev) => {
        if (ev.candidate && iceBatcherRef.current) {
          iceBatcherRef.current.push(batchKey, ev.candidate.toJSON());
        }
      };

      pc.onconnectionstatechange = () => {
        if (
          pc.connectionState === 'failed' ||
          pc.connectionState === 'closed' ||
          pc.connectionState === 'disconnected'
        ) {
          if (outboundPeersRef.current.get(viewerMemberId) === pc) {
            outboundPeersRef.current.delete(viewerMemberId);
            setLiveViewerCount(outboundPeersRef.current.size);
          }
        }
      };

      try {
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        await sendWatchSignal({
          callId: `watch-${session.id}`,
          roomId: session.roomId,
          toMemberId: viewerMemberId,
          signalType: 'offer',
          payload: { sdp: offer },
        });
      } catch {
        pc.close();
        outboundPeersRef.current.delete(viewerMemberId);
        setLiveViewerCount(outboundPeersRef.current.size);
      }
    },
    [sendWatchSignal]
  );

  const handleJoinLiveStream = useCallback(
    async (session: WatchSessionDTO) => {
      if (session.hostMemberId === viewer.memberId) return;
      cleanupInbound();
      inboundSessionIdRef.current = session.id;
      setLiveStatus('connecting');
      await sendWatchSignal({
        callId: `watch-${session.id}`,
        roomId: session.roomId,
        toMemberId: session.hostMemberId,
        signalType: 'ring',
        payload: { sessionId: session.id },
      });
    },
    [cleanupInbound, sendWatchSignal, viewer.memberId]
  );

  // Process incoming WebRTC `watch` signals for both live_tab and live_file modes
  useEffect(() => {
    const watchSignals = incomingSignals.filter(
      (s) => s.callMode === 'watch' && !processedSignalIdsRef.current.has(s.id)
    );
    if (watchSignals.length === 0) return;

    const run = async () => {
      for (const sig of watchSignals) {
        processedSignalIdsRef.current.add(sig.id);
        const match = /^watch-(\d+)$/.exec(sig.callId);
        if (!match) continue;
        const sessionId = Number(match[1]);
        const session = activeWatchSessions.find(
          (s) =>
            s.id === sessionId &&
            s.isActive &&
            (s.mode === 'webrtc_tab' || s.mode === 'local_file')
        );
        if (!session) continue;

        if (
          session.hostMemberId === viewer.memberId &&
          hostingSessionIdRef.current === session.id
        ) {
          if (sig.signalType === 'ring') {
            await createOutboundPeerForViewer(session, sig.fromMemberId);
          } else if (sig.signalType === 'answer') {
            const pc = outboundPeersRef.current.get(sig.fromMemberId);
            const sdp = sig.payloadJson.sdp as RTCSessionDescriptionInit | undefined;
            if (pc && sdp) {
              try {
                await pc.setRemoteDescription(new RTCSessionDescription(sdp));
                const iceKey = `out:${session.id}:${sig.fromMemberId}`;
                const queued = pendingIceRef.current.get(iceKey) ?? [];
                pendingIceRef.current.delete(iceKey);
                for (const c of queued) {
                  await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
                }
              } catch {
                // ignore race
              }
            }
          } else if (sig.signalType === 'ice') {
            const pc = outboundPeersRef.current.get(sig.fromMemberId);
            const list = extractIceCandidatesFromPayload(sig.payloadJson);
            if (pc && pc.remoteDescription) {
              for (const c of list) {
                await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
              }
            } else if (list.length > 0) {
              const iceKey = `out:${session.id}:${sig.fromMemberId}`;
              const prev = pendingIceRef.current.get(iceKey) ?? [];
              pendingIceRef.current.set(iceKey, [...prev, ...list]);
            }
          } else if (sig.signalType === 'hangup') {
            const pc = outboundPeersRef.current.get(sig.fromMemberId);
            if (pc) {
              pc.close();
              outboundPeersRef.current.delete(sig.fromMemberId);
              setLiveViewerCount(outboundPeersRef.current.size);
            }
          }
          continue;
        }

        if (sig.fromMemberId === session.hostMemberId) {
          if (sig.signalType === 'offer') {
            const sdp = sig.payloadJson.sdp as RTCSessionDescriptionInit | undefined;
            if (!sdp) continue;
            if (inboundPeerRef.current) {
              try {
                inboundPeerRef.current.close();
              } catch {
                // ignore
              }
            }
            const pc = new RTCPeerConnection(getRtcConfiguration());
            inboundPeerRef.current = pc;
            inboundSessionIdRef.current = session.id;

            const incomingStream = new MediaStream();
            remoteStreamRef.current = incomingStream;

            pc.ontrack = (ev) => {
              if (ev.streams && ev.streams[0]) {
                remoteStreamRef.current = ev.streams[0];
              } else {
                incomingStream.addTrack(ev.track);
                remoteStreamRef.current = incomingStream;
              }
              setHasRemoteStream(true);
              setLiveStatus('watching');
              setLiveStreamVersion((v) => v + 1);
            };

            const batchKey = `${session.id}:${session.hostMemberId}:${session.roomId ?? 0}`;
            pc.onicecandidate = (ev) => {
              if (ev.candidate && iceBatcherRef.current) {
                iceBatcherRef.current.push(batchKey, ev.candidate.toJSON());
              }
            };

            pc.onconnectionstatechange = () => {
              if (pc.connectionState === 'connected') {
                setLiveStatus('watching');
              } else if (pc.connectionState === 'failed') {
                setLiveStatus('error');
              }
            };

            try {
              await pc.setRemoteDescription(new RTCSessionDescription(sdp));
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              await sendWatchSignal({
                callId: `watch-${session.id}`,
                roomId: session.roomId,
                toMemberId: session.hostMemberId,
                signalType: 'answer',
                payload: { sdp: answer },
              });
              const iceKey = `in:${session.id}`;
              const queued = pendingIceRef.current.get(iceKey) ?? [];
              pendingIceRef.current.delete(iceKey);
              for (const c of queued) {
                await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
              }
            } catch {
              setLiveStatus('error');
            }
          } else if (sig.signalType === 'ice') {
            const pc = inboundPeerRef.current;
            const list = extractIceCandidatesFromPayload(sig.payloadJson);
            if (pc && pc.remoteDescription && inboundSessionIdRef.current === session.id) {
              for (const c of list) {
                await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
              }
            } else if (list.length > 0) {
              const iceKey = `in:${session.id}`;
              const prev = pendingIceRef.current.get(iceKey) ?? [];
              pendingIceRef.current.set(iceKey, [...prev, ...list]);
            }
          } else if (sig.signalType === 'hangup') {
            cleanupInbound();
          }
        }
      }
    };

    void run();
  }, [
    activeWatchSessions,
    cleanupInbound,
    createOutboundPeerForViewer,
    incomingSignals,
    sendWatchSignal,
    viewer.memberId,
  ]);

  // Viewer drift sync for direct HTML5/HLS video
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
        // ignore before metadata loaded
      }
    }
    if (activeSession.isPlaying && vid.paused) {
      vid.play().catch(() => {});
    } else if (!activeSession.isPlaying && !vid.paused) {
      vid.pause();
    }
  }, [activeSession, viewer.memberId]);

  // === Studio Actions ===

  async function handleInspectUrl(e: React.FormEvent) {
    e.preventDefault();
    if (!rawInputUrl.trim() || inspecting) return;
    setLaunchError(null);
    setInspecting(true);
    setCandidates([]);
    setSelectedCandidateId(null);
    setFrameBlockedWarning(false);

    try {
      const res = await fetch(
        `/api/t/${encodeURIComponent(slug)}/watch-party/inspect`,
        {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({ url: rawInputUrl.trim() }),
        }
      );
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        pageTitle?: string;
        frameBlockedWarning?: boolean;
        candidates?: InspectedCandidate[];
      };
      if (!res.ok || !data.candidates || data.candidates.length === 0) {
        setLaunchError(
          data.error ||
            'تعذر استخراج فيديو قابل للتضمين من الرابط — جرّب خيار «بث تبويب الفلم مباشرة» أو رابط يوتيوب/MP4.'
        );
        return;
      }
      setCandidates(data.candidates);
      const recommended =
        data.candidates.find((c) => c.recommended) ?? data.candidates[0];
      setSelectedCandidateId(recommended.id);
      setFrameBlockedWarning(Boolean(data.frameBlockedWarning));
      if (!mediaTitle.trim() && data.pageTitle) {
        setMediaTitle(data.pageTitle);
      }
    } catch {
      setLaunchError('تعذر الاتصال بالخادم لفحص الرابط');
    } finally {
      setInspecting(false);
    }
  }

  async function handlePublishInspectedUrl() {
    if (!launchRequest || !selectedCandidate || starting) return;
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
        'مشاركة تبويب الفلم المباشرة تتطلب متصفح كمبيوتر (Chrome / Edge / Brave). يمكنك على الهاتف استخدام «رابط يوتيوب / فلم» أو «فيلم من جهازك».'
      );
      return;
    }
    try {
      stopTabPreview();
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: true,
      });
      tabPreviewStreamRef.current = stream;
      setTabPreviewHasAudio(stream.getAudioTracks().length > 0);
      setTabPreviewReady(true);

      const vt = stream.getVideoTracks()[0];
      if (vt) {
        vt.onended = () => {
          stopTabPreview();
        };
      }
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError') {
        setLaunchError('تم إلغاء اختيار التبويب — اختر تبويب الفلم لمعاينته أولاً.');
      } else {
        setLaunchError(err instanceof Error ? err.message : 'تعذر التقاط تبويب الفلم');
      }
    }
  }

  async function handlePublishTabPreview() {
    if (!launchRequest || !tabPreviewStreamRef.current || starting) return;
    setLaunchError(null);
    setStarting(true);
    try {
      const stream = tabPreviewStreamRef.current;
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          action: 'start',
          scopeType: launchRequest.scopeType,
          roomId: launchRequest.roomId ?? null,
          peerMemberId: launchRequest.peerMemberId ?? null,
          mode: 'webrtc_tab',
          mediaTitle: mediaTitle.trim() || 'بث مباشر لتبويب الفلم (فيديو + صوت)',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        session?: WatchSessionDTO;
      };
      if (!res.ok || !data.session) {
        setLaunchError(data.error || 'تعذر بدء بث التبويب المباشر');
        return;
      }

      // Transfer preview stream ownership cleanly to active live host ref
      tabPreviewStreamRef.current = null;
      setTabPreviewReady(false);

      cleanupOutbound();
      localStreamRef.current = stream;
      hostingSessionIdRef.current = data.session.id;
      setHasLocalStream(true);
      setLiveStatus('hosting');
      setLiveStreamVersion((v) => v + 1);
      setSelectedSessionId(data.session.id);
      setDismissedSessionIds((prev) => prev.filter((id) => id !== data.session!.id));
      setMinimized(false);

      const startedId = data.session.id;
      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        videoTrack.onended = () => {
          cleanupOutbound();
          void fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
            method: 'POST',
            headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
            body: JSON.stringify({ action: 'stop', sessionId: startedId }),
          }).then(() => onRefreshSync());
        };
      }

      setMediaTitle('');
      onCloseLaunch();
      onToast?.('بدأ البث المباشر لتبويب الفلم للجميع الآن! 🎬📡', 'info');
      await onRefreshSync();
    } finally {
      setStarting(false);
    }
  }

  function handleLocalFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setLaunchError(null);
    if (localFileObjectUrl) {
      URL.revokeObjectURL(localFileObjectUrl);
    }
    const objUrl = URL.createObjectURL(file);
    setLocalFileObjectUrl(objUrl);
    setLocalFileName(file.name);
    if (!mediaTitle.trim()) {
      setMediaTitle(file.name.replace(/\.[^.]+$/, '').slice(0, 120));
    }
  }

  async function handlePublishLocalFile() {
    if (!launchRequest || !localFileObjectUrl || starting) return;
    setLaunchError(null);

    const previewEl = localFilePreviewRef.current;
    if (!previewEl) {
      setLaunchError('يرجى معاينة الملف أولاً قبل المشاركة');
      return;
    }

    const captureFn =
      (previewEl as HTMLVideoElement & {
        captureStream?: () => MediaStream;
        mozCaptureStream?: () => MediaStream;
      }).captureStream ||
      (previewEl as HTMLVideoElement & {
        mozCaptureStream?: () => MediaStream;
      }).mozCaptureStream;

    if (typeof captureFn !== 'function') {
      setLaunchError(
        'متصفحك لا يدعم بث الملفات المحلية عبر WebRTC — جرّب متصفح Chrome/Edge أو استخدم رابط فيديو.'
      );
      return;
    }

    setStarting(true);
    try {
      const startTime = previewEl.currentTime || 0;
      const broadcastObjUrl = localFileObjectUrl;

      // Mount hidden persistent playback source & capture its stream
      setActiveLocalFileUrl(broadcastObjUrl);

      // Give React 1 tick to bind activeLocalFileUrl to hidden source <video>
      await new Promise((r) => window.setTimeout(r, 80));
      const srcEl = localFileBroadcastVideoRef.current;
      if (!srcEl) {
        setLaunchError('تعذر تهيئة مشغّل البث المحلي');
        return;
      }
      srcEl.src = broadcastObjUrl;
      srcEl.currentTime = startTime;
      srcEl.muted = false;
      await srcEl.play().catch(() => {});

      const srcCapture =
        (srcEl as HTMLVideoElement & {
          captureStream?: () => MediaStream;
          mozCaptureStream?: () => MediaStream;
        }).captureStream ||
        (srcEl as HTMLVideoElement & {
          mozCaptureStream?: () => MediaStream;
        }).mozCaptureStream;
      const stream = srcCapture!.call(srcEl);

      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          action: 'start',
          scopeType: launchRequest.scopeType,
          roomId: launchRequest.roomId ?? null,
          peerMemberId: launchRequest.peerMemberId ?? null,
          mode: 'local_file',
          mediaTitle: mediaTitle.trim() || localFileName || 'فيلم مباشر من جهاز المضيف',
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        session?: WatchSessionDTO;
      };
      if (!res.ok || !data.session) {
        for (const t of stream.getTracks()) t.stop();
        setActiveLocalFileUrl(null);
        setLaunchError(data.error || 'تعذر بدء بث الفيلم');
        return;
      }

      // Detach ownership from modal so handleCloseStudio doesn't revoke the active URL
      setLocalFileObjectUrl(null);
      setLocalFileName(null);

      // Clean up previous peers (without revoking our brand-new broadcastObjUrl!)
      for (const pc of outboundPeersRef.current.values()) {
        try {
          pc.close();
        } catch {
          // ignore
        }
      }
      outboundPeersRef.current.clear();
      if (localStreamRef.current) {
        for (const t of localStreamRef.current.getTracks()) t.stop();
      }
      localStreamRef.current = stream;
      hostingSessionIdRef.current = data.session.id;
      setHasLocalStream(true);
      setLiveStatus('hosting');
      setLiveStreamVersion((v) => v + 1);
      setSelectedSessionId(data.session.id);
      setDismissedSessionIds((prev) => prev.filter((id) => id !== data.session!.id));
      setMinimized(false);
      setMediaTitle('');
      onCloseLaunch();
      onToast?.('بدأ بث الفيلم من جهازك بصوت وصورة صافية الآن! 🎬✨', 'info');
      await onRefreshSync();
    } finally {
      setStarting(false);
    }
  }

  // === Live Player Actions ===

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
    // Optimistic local burst if viewer didn't hide reactions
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
        for (const viewerId of outboundPeersRef.current.keys()) {
          void sendWatchSignal({
            callId: `watch-${session.id}`,
            roomId: session.roomId,
            toMemberId: viewerId,
            signalType: 'hangup',
            payload: {},
          });
        }
        cleanupOutbound();
      }
      await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({ action: 'stop', sessionId: session.id }),
      });
      setCinemaMode(false);
      onToast?.('تم إنهاء جلسة المشاهدة المشتركة', 'info');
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

  // Shared video stage renderer (used cleanly in both Floating & Full Cinema Mode)
  const renderMediaStage = (inCinema: boolean) => {
    if (!activeSession) return null;
    const isLiveP2p =
      activeSession.embedType === 'live_tab' || activeSession.embedType === 'live_file';

    return (
      <div
        className={`relative w-full bg-black overflow-hidden ${
          inCinema ? 'flex-1 min-h-[260px]' : 'aspect-video'
        }`}
      >
        {/* 1. YouTube */}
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

        {/* 2. Direct Video / HLS (.m3u8 / .mp4 / .mp3) */}
        {activeSession.embedType === 'video' && activeSession.mediaUrl && (
          <HlsVideoPlayer
            src={activeSession.mediaUrl}
            videoRef={html5VideoRef}
            autoPlay={activeSession.isPlaying}
            muted={muted}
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
        )}

        {/* 3. Isolated Clean Player Embed */}
        {activeSession.embedType === 'embed' && activeSession.mediaUrl && (
          <iframe
            src={activeSession.mediaUrl}
            title={activeSession.mediaTitle}
            className="h-full w-full"
            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
            allowFullScreen
          />
        )}

        {/* 4. Live WebRTC Stream (Tab Capture or Local Device Movie) */}
        {isLiveP2p && (
          <div className="flex h-full w-full items-center justify-center">
            {activeSession.hostMemberId === viewer.memberId ? (
              hasLocalStream ? (
                <>
                  <video
                    ref={localVideoElRef}
                    muted
                    autoPlay
                    playsInline
                    className="h-full w-full object-contain"
                  />
                  <span className="absolute top-2 right-2 z-10 rounded-md bg-rose-600/90 px-2 py-0.5 text-[10px] font-extrabold text-white shadow">
                    🔴 بث مباشر ({liveViewerCount} مشاهد)
                  </span>
                </>
              ) : (
                <div className="p-4 text-center text-xs text-slate-300 space-y-2">
                  <p>انتهى بث المصدر من جهازك.</p>
                  <button
                    type="button"
                    onClick={() => void handleStopSession(activeSession)}
                    className="rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-bold text-white"
                  >
                    إنهاء الجلسة
                  </button>
                </div>
              )
            ) : liveStatus === 'watching' && hasRemoteStream ? (
              <video
                ref={remoteVideoElRef}
                autoPlay
                playsInline
                muted={muted}
                controls
                className="h-full w-full object-contain"
              />
            ) : (
              <div className="flex flex-col items-center justify-center gap-2.5 p-4 text-center">
                <Radio
                  className={`h-8 w-8 ${
                    liveStatus === 'connecting'
                      ? 'animate-spin text-amber-400'
                      : 'text-rose-400'
                  }`}
                />
                <p className="text-xs font-bold text-slate-200">
                  {liveStatus === 'connecting'
                    ? 'جاري الاتصال ببث الفلم المباشر...'
                    : liveStatus === 'error'
                      ? 'تعذر الاتصال بالبث — أعد المحاولة'
                      : `يبث ${activeSession.hostNickSnapshot} فلماً مباشرة الآن`}
                </p>
                <button
                  type="button"
                  onClick={() => void handleJoinLiveStream(activeSession)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
                >
                  <Play className="h-3.5 w-3.5" />
                  <span>
                    {liveStatus === 'connecting'
                      ? 'إعادة طلب البث'
                      : 'انضمام للمشاهدة (فيديو + صوت)'}
                  </span>
                </button>
              </div>
            )}
          </div>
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
    return (
      <div className="bg-slate-900/95 border-t border-white/10 px-3 py-2 space-y-2">
        {/* Live Reactions Row + Hide Reactions Toggle (Viewer Control!) */}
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
            title={
              hideReactions
                ? 'إظهار التفاعلات الطائرة على الشاشة'
                : 'إخفاء التفاعلات الطائرة عن شاشتي'
            }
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
            {activeSession.mode === 'url' && (
              <span className="font-mono text-amber-300">
                {activeSession.isPlaying ? '▶' : '⏸'}{' '}
                {formatClock(estimatePlaybackSec(activeSession))}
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
                title="إعطاء ريموت التحكم لشريك في الغرفة"
              >
                <Gamepad2 className="h-3.5 w-3.5" />
                <span>إعطاء الريموت</span>
              </button>
            )}

            {/* Change Video Button (for Host OR Co-Host holding Remote!) */}
            {canControlActiveSession && activeSession.mode === 'url' && onOpenSwapVideo && (
              <button
                type="button"
                onClick={() => onOpenSwapVideo(activeSession)}
                className="inline-flex items-center gap-1 rounded-md bg-white/10 px-2 py-1 text-[10px] font-bold text-amber-200 hover:bg-white/20"
                title="تغيير الفلم عبر استوديو المعاينة"
              >
                <Sparkles className="h-3 w-3" />
                <span>تغيير الفلم</span>
              </button>
            )}

            {/* URL Sync Controls */}
            {activeSession.mode === 'url' &&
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
      {/* Hidden persistent source <video> for Local Device Movie Broadcasts */}
      <video
        ref={localFileBroadcastVideoRef}
        playsInline
        loop={false}
        className={activeLocalFileUrl ? 'sr-only' : 'hidden'}
      />

      {/* === 1. PREVIEW-FIRST WATCH STUDIO MODAL === */}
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
                      : 'استوديو المعاينة والبث المباشر المشترك'}
                  </h3>
                  <p className="truncate text-[11px] text-slate-400">
                    {launchRequest.scopeType === 'pm'
                      ? `معاينة وتجهيز جلسة خاصة مع ${launchRequest.peerName || 'صديقك'}`
                      : 'عاين وتأكد من الفيديو والصوت أولاً، ثم اضغط «شارك الجلسة الآن» لعرض الفيديو الصافي للغرفة'}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setStudioExpanded((v) => !v)}
                  className="inline-flex items-center gap-1 rounded-lg bg-white/10 px-2.5 py-1.5 text-[11px] font-bold text-slate-200 hover:bg-white/20"
                  title={studioExpanded ? 'حجم عادي' : 'تكبير الاستوديو لتصفح ومعاينة أوسع'}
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
                    <span className="truncate">رابط فلم / يوتيوب</span>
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
                    <MonitorPlay className="h-3.5 w-3.5 shrink-0" />
                    <span className="truncate">بث تبويب الفلم</span>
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

              {/* === TAB 1: URL + Server Video Extractor + Large Preview Stage === */}
              {launchTab === 'url' && (
                <div className="space-y-3.5">
                  <form onSubmit={handleInspectUrl} className="space-y-2.5">
                    <div className="flex flex-col sm:flex-row gap-2">
                      <input
                        type="url"
                        required
                        dir="ltr"
                        value={rawInputUrl}
                        onChange={(e) => setRawInputUrl(e.target.value)}
                        placeholder="ألصق رابط صفحة الفلم أو يوتيوب أو رابط MP4 / M3U8..."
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
                        <span>{inspecting ? 'جاري الفحص والعزل...' : 'فحص ومعاينة الفلم'}</span>
                      </button>
                    </div>
                  </form>

                  {/* Candidate Switcher & Spacious Preview Stage */}
                  {candidates.length > 0 && selectedCandidate ? (
                    <div className="space-y-3 rounded-2xl border border-emerald-400/35 bg-slate-950/75 p-3.5">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5 text-xs font-extrabold text-emerald-300">
                          <CheckCircle2 className="h-4 w-4" />
                          <span>
                            {selectedCandidate.isVideoOnly
                              ? 'تم عزل مشغّل الفيديو الصافي بنجاح — اختبره في المعاينة أدناه قبل المشاركة:'
                              : 'معاينة الصفحة — تأكد من التشغيل قبل المشاركة:'}
                          </span>
                        </div>
                        {frameBlockedWarning && (
                          <button
                            type="button"
                            onClick={() => setLaunchTab('webrtc_tab')}
                            className="rounded-lg bg-amber-500/20 border border-amber-400/40 px-2.5 py-1 text-[11px] font-bold text-amber-200 hover:bg-amber-500/30"
                          >
                            الموقع يمنع التضمين؟ انتقل لـ «بث تبويب الفلم»
                          </button>
                        )}
                      </div>

                      {/* Switch between extracted video-only players / streams */}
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
                              {cand.isVideoOnly ? '🎬 ' : '🌐 '}
                              {cand.label}
                            </button>
                          ))}
                        </div>
                      )}

                      {/* LARGE Scrollable Interactive Preview Stage */}
                      <div
                        data-testid="watch-preview-stage"
                        className={`w-full overflow-auto rounded-xl border border-white/15 bg-black ${
                          studioExpanded ? 'h-[58vh]' : 'h-[320px] sm:h-[400px]'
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
                            autoPlay={false}
                            muted={false}
                            className="h-full w-full object-contain"
                          />
                        )}
                        {selectedCandidate.embedType === 'embed' && (
                          <iframe
                            key={selectedCandidate.url}
                            src={selectedCandidate.url}
                            title="معاينة الفلم"
                            className="h-full w-full"
                            allow="autoplay; fullscreen; encrypted-media; picture-in-picture"
                            allowFullScreen
                          />
                        )}
                      </div>

                      {/* Title + Publish Button (Unlocked ONLY after Preview!) */}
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
                          onClick={() => void handlePublishInspectedUrl()}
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
                  ) : (
                    <div className="rounded-xl border border-white/10 bg-slate-950/60 p-5 text-center text-xs leading-relaxed text-slate-400 space-y-1">
                      <p className="font-bold text-slate-200">
                        ألصق الرابط أعلاه واضغط «فحص ومعاينة الفلم» أولاً
                      </p>
                      <p>
                        سيقوم النظام تلقائياً باستخراج مشغّل الفيديو فقط وعرضه في شاشة معاينة واسعة قبل مشاركته مع الغرفة.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {/* === TAB 2: Live Browser Tab Capture with Mandatory Preview === */}
              {launchTab === 'webrtc_tab' && (
                <div className="space-y-3.5">
                  <div className="rounded-xl border border-sky-400/30 bg-sky-500/10 p-3.5 text-xs leading-relaxed text-sky-100 space-y-1">
                    <p className="font-extrabold text-amber-300">
                      حرية تصفح كاملة لأي موقع أفلام في متصفحك + معاينة قبل النشر:
                    </p>
                    <p>
                      1. افتح موقع الفلم في تبويب عادي بمتصفحك، تصفّح بحرية كاملة، شغّل الفلم وكبّره بوضع ملء التبويب.
                    </p>
                    <p>
                      2. اضغط <strong>«اختيار تبويب الفلم للمعاينة»</strong> واختر التبويب مع تفعيل{' '}
                      <strong>مشاركة صوت التبويب (Share tab audio)</strong>.
                    </p>
                    <p>3. ستظهر لك معاينة حية هنا أولاً، وعندما تتأكد من الصورة والصوت اضغط «شارك الجلسة الآن».</p>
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
                          ? 'اختيار تبويب الفلم للمعاينة أولاً'
                          : 'بث تبويب المتصفح متاح على الكمبيوتر فقط (استخدم الرابط أو ملف الجهاز على الهاتف)'}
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
                            : '⚠️ المعاينة بدون صوت! أعد اختيار التبويب وفعّل خيار «Share tab audio»'}
                        </span>
                        <button
                          type="button"
                          onClick={() => void handlePickTabForPreview()}
                          className="rounded-lg bg-white/10 px-2.5 py-1 text-[11px] font-bold text-slate-200 hover:bg-white/20"
                        >
                          تغيير التبويب
                        </button>
                      </div>

                      <div className="aspect-video w-full overflow-hidden rounded-xl bg-black border border-white/10">
                        <video
                          ref={tabPreviewVideoRef}
                          muted
                          autoPlay
                          playsInline
                          className="h-full w-full object-contain"
                        />
                      </div>

                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          type="text"
                          maxLength={120}
                          value={mediaTitle}
                          onChange={(e) => setMediaTitle(e.target.value)}
                          placeholder="عنوان البث (مثال: سهرة الفيلم المباشرة)"
                          className="flex-1 rounded-xl border border-white/15 bg-slate-900 px-3 py-2.5 text-xs font-bold text-white outline-none focus:border-amber-400"
                        />
                        <button
                          type="button"
                          disabled={starting}
                          onClick={() => void handlePublishTabPreview()}
                          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-amber-500 to-rose-500 px-6 py-2.5 text-sm font-extrabold text-white hover:opacity-95 disabled:opacity-50"
                        >
                          <Radio className="h-4 w-4" />
                          <span>{starting ? 'جاري النشر...' : 'شارك البث مع الجلسة الآن'}</span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* === TAB 3: Local Video/Audio File Broadcast with Mandatory Preview === */}
              {launchTab === 'local_file' && (
                <div className="space-y-3.5">
                  <div className="rounded-xl border border-purple-400/30 bg-purple-500/10 p-3.5 text-xs leading-relaxed text-purple-100">
                    اختر أي فيلم أو مقطع فيديو/صوت محفوظ على جهازك (MP4 / WebM / MP3) — ستشاهده في المعاينة أولاً ثم يُبث مباشرة بصورة وصوت صافي بدون أي إعلانات أو مواقع خارجية!
                  </div>

                  <label className="flex cursor-pointer items-center justify-center gap-2 rounded-xl border border-dashed border-amber-400/50 bg-slate-950/75 px-4 py-4 text-xs font-extrabold text-amber-200 hover:bg-slate-950">
                    <FileVideo className="h-5 w-5 text-amber-400" />
                    <span>
                      {localFileName
                        ? `تغيير الملف المختار (${localFileName})`
                        : 'اضغط لاختيار ملف فيلم أو فيديو/صوت من جهازك للمعاينة'}
                    </span>
                    <input
                      type="file"
                      accept="video/*,audio/*"
                      onChange={handleLocalFileSelect}
                      className="hidden"
                    />
                  </label>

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

                      <div className="flex flex-col sm:flex-row gap-2.5">
                        <input
                          type="text"
                          maxLength={120}
                          value={mediaTitle}
                          onChange={(e) => setMediaTitle(e.target.value)}
                          placeholder="اسم الفلم / المقطع"
                          className="flex-1 rounded-xl border border-white/15 bg-slate-900 px-3 py-2.5 text-xs font-bold text-white outline-none focus:border-amber-400"
                        />
                        <button
                          type="button"
                          disabled={starting}
                          onClick={() => void handlePublishLocalFile()}
                          className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-amber-500 to-emerald-500 px-6 py-2.5 text-sm font-extrabold text-slate-950 hover:opacity-95 disabled:opacity-50"
                        >
                          <Play className="h-4 w-4" />
                          <span>{starting ? 'جاري بدء البث...' : 'شارك الفيلم مع الجلسة الآن'}</span>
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

      {/* === 2. FULL THEATER CINEMA MODE OVERLAY (Feature #1) === */}
      {activeSession && cinemaMode && (
        <div
          data-testid="watch-cinema-overlay"
          className="fixed inset-0 z-[75] flex flex-col bg-slate-950 text-white"
        >
          {/* Cinema Header */}
          <header className="shrink-0 flex items-center justify-between gap-2 border-b border-white/10 bg-[#0d1016] px-4 py-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-rose-600/25 text-rose-400">
                <Tv className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm font-extrabold text-white">
                  🎬 وضع السينما — {activeSession.mediaTitle}
                </p>
                <p className="truncate text-[11px] text-amber-300/90">
                  المضيف: {activeSession.hostNickSnapshot}
                  {activeSession.coHostNickSnapshot
                    ? ` • 🎮 الريموت: ${activeSession.coHostNickSnapshot}`
                    : ''}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMuted((m) => !m)}
                className="flex h-8 w-8 items-center justify-center rounded-lg bg-white/10 hover:bg-white/20"
                title={muted ? 'تشغيل الصوت' : 'كتم الصوت'}
              >
                {muted ? (
                  <VolumeX className="h-4 w-4 text-rose-400" />
                ) : (
                  <Volume2 className="h-4 w-4" />
                )}
              </button>
              <button
                type="button"
                onClick={() => setCinemaMode(false)}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-extrabold text-slate-950 hover:bg-amber-400"
              >
                <Minimize2 className="h-3.5 w-3.5" />
                <span>العودة للمشغل العائم</span>
              </button>
              {isHostOrAdmin && (
                <button
                  type="button"
                  disabled={busyControl}
                  onClick={() => void handleStopSession(activeSession)}
                  className="inline-flex items-center gap-1 rounded-lg bg-rose-600 px-3 py-1.5 text-xs font-extrabold text-white hover:bg-rose-500"
                >
                  <Square className="h-3.5 w-3.5" />
                  <span>إنهاء البث</span>
                </button>
              )}
            </div>
          </header>

          {/* Cinema Main Split: Giant Screen + Live Side Chat */}
          <div className="flex-1 min-h-0 flex flex-col lg:flex-row">
            <div className="flex-1 min-h-0 flex flex-col">
              {renderMediaStage(true)}
              {renderControlsFooter()}
            </div>

            {/* Live Room Chat Sidebar inside Cinema Mode */}
            {activeSession.scopeType === 'room' && (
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

      {/* === 3. FLOATING NON-BLOCKING PLAYER (when not in full Cinema Mode) === */}
      {activeSession && !cinemaMode && (
        <div
          data-testid="watch-party-player"
          className={`fixed z-[65] transition-all shadow-2xl border border-amber-400/45 bg-slate-950/95 text-white overflow-hidden ${
            minimized
              ? 'bottom-[68px] left-3 w-72 rounded-2xl'
              : 'bottom-[68px] left-3 w-[min(95vw,440px)] rounded-2xl'
          }`}
        >
          {/* Floating Compact Header */}
          <div className="flex items-center justify-between gap-2 bg-gradient-to-l from-slate-900 via-[#161922] to-slate-900 px-3 py-2 border-b border-white/10">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-400">
                {activeSession.mode === 'url' ? (
                  <Tv className="h-3.5 w-3.5" />
                ) : (
                  <Radio className="h-3.5 w-3.5 animate-pulse" />
                )}
              </span>
              <div className="min-w-0">
                <p className="truncate text-xs font-extrabold text-white">
                  {activeSession.mediaTitle}
                </p>
                <p className="truncate text-[10px] text-amber-300/90">
                  {activeSession.scopeType === 'pm' ? '🎬 جلسة خاصة' : '🎬 سينما الغرفة'} •{' '}
                  {activeSession.hostNickSnapshot}
                </p>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                data-testid="watch-enter-cinema-btn"
                onClick={() => {
                  setMinimized(false);
                  setCinemaMode(true);
                }}
                className="flex h-7 items-center gap-1 rounded-lg bg-amber-500/20 border border-amber-400/40 px-2 text-[10px] font-extrabold text-amber-200 hover:bg-amber-500/30"
                title="وضع السينما الكامل مع الدردشة"
              >
                <Maximize className="h-3 w-3" />
                <span className="hidden sm:inline">سينما</span>
              </button>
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
              <button
                type="button"
                onClick={() => setMinimized((v) => !v)}
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-slate-200 hover:bg-white/20"
                title={minimized ? 'توسيع المشغل' : 'تصغير (استمر بالدردشة)'}
              >
                {minimized ? (
                  <Maximize2 className="h-3.5 w-3.5" />
                ) : (
                  <Minimize2 className="h-3.5 w-3.5" />
                )}
              </button>
              {isHostOrAdmin ? (
                <button
                  type="button"
                  disabled={busyControl}
                  onClick={() => void handleStopSession(activeSession)}
                  className="flex h-7 items-center gap-1 rounded-lg bg-rose-600 px-2 text-[10px] font-extrabold text-white hover:bg-rose-500 disabled:opacity-50"
                  title="إنهاء الجلسة للجميع"
                >
                  <Square className="h-3 w-3" />
                  <span>إنهاء</span>
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    cleanupInbound();
                    setDismissedSessionIds((prev) => [...prev, activeSession.id]);
                  }}
                  className="flex h-7 w-7 items-center justify-center rounded-lg bg-rose-600/80 text-white hover:bg-rose-500"
                  title="إخفاء المشغل عن شاشتي (يمكنك العودة له من شريط المايكات)"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Multi-Session Switcher (Room + PM simultaneously) */}
          {visibleSessions.length > 1 && !minimized && (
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

          {/* Player Body (kept mounted when minimized so audio keeps playing smoothly) */}
          <div className={minimized ? 'hidden' : 'block'}>
            {renderMediaStage(false)}
            {renderControlsFooter()}
          </div>
        </div>
      )}
    </>
  );
}

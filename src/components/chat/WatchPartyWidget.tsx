'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FastForward,
  Link2,
  Maximize2,
  Minimize2,
  MonitorPlay,
  Pause,
  Play,
  Radio,
  RefreshCw,
  Rewind,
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
  SerializableViewer,
  WatchSessionDTO,
  WebRtcSignalDTO,
} from './types';

export interface WatchLaunchRequest {
  scopeType: 'room' | 'pm';
  roomId?: number | null;
  peerMemberId?: number | null;
  peerName?: string | null;
}

interface WatchPartyWidgetProps {
  slug: string;
  viewer: SerializableViewer;
  activeRoomId: number | null;
  activeWatchSessions: WatchSessionDTO[];
  incomingSignals: WebRtcSignalDTO[];
  launchRequest: WatchLaunchRequest | null;
  onCloseLaunch: () => void;
  onRefreshSync: () => Promise<void>;
  onToast?: (msg: string, tone?: 'info' | 'warn' | 'error') => void;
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

export function WatchPartyWidget({
  slug,
  viewer,
  activeWatchSessions,
  incomingSignals,
  launchRequest,
  onCloseLaunch,
  onRefreshSync,
  onToast,
}: WatchPartyWidgetProps) {
  // Launch Modal state
  const [launchTab, setLaunchTab] = useState<'url' | 'webrtc_tab'>('url');
  const [mediaUrl, setMediaUrl] = useState('');
  const [mediaTitle, setMediaTitle] = useState('');
  const [starting, setStarting] = useState(false);
  const [launchError, setLaunchError] = useState<string | null>(null);

  // Floating Player UI state
  const [selectedSessionId, setSelectedSessionId] = useState<number | null>(null);
  const [dismissedSessionIds, setDismissedSessionIds] = useState<number[]>([]);
  const [minimized, setMinimized] = useState(false);
  const [muted, setMuted] = useState(false);
  const [ytSyncEpoch, setYtSyncEpoch] = useState(0);
  const [busyControl, setBusyControl] = useState(false);

  // WebRTC live tab stream state & refs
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

  const canControlActiveSession = useMemo(() => {
    if (!activeSession) return false;
    if (activeSession.hostMemberId === viewer.memberId) return true;
    if (viewer.platformRole === 'super_admin' || viewer.platformRole === 'owner') {
      return true;
    }
    return hasPermission(
      {
        memberId: viewer.memberId,
        rankWeight: viewer.rankWeight,
        permissionsMask: viewer.permissionsMask,
        platformRole: viewer.platformRole,
      },
      'MANAGE_ROOMS'
    );
  }, [activeSession, viewer]);

  const supportsDisplayMedia =
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices && typeof navigator.mediaDevices.getDisplayMedia === 'function');

  // Helper to send a WebRTC signal (`callMode: 'watch'`)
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
    const batcher = new IceCandidateBatcher((key, candidates) => {
      // key format: "<sessionId>:<toMemberId>:<roomIdOr0>"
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
        payload: { candidates },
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
    setLiveStatus((prev) => (prev === 'watching' || prev === 'connecting' ? 'idle' : prev));
    setLiveStreamVersion((v) => v + 1);
  }, []);

  useEffect(() => {
    return () => {
      cleanupOutbound();
      cleanupInbound();
    };
  }, [cleanupInbound, cleanupOutbound]);

  // Attach local/remote MediaStreams to their <video> elements safely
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
  }, [liveStreamVersion, activeSession?.id, minimized, muted]);

  // If the hosted live_tab session was stopped on server, release local display capture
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

  // Host: create outbound peer connection to a requesting viewer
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

  // Viewer: join host's live tab stream
  const handleJoinLiveTab = useCallback(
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

  // Process incoming WebRTC `watch` signals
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
          (s) => s.id === sessionId && s.isActive && s.mode === 'webrtc_tab'
        );
        if (!session) continue;

        // HOST side handles 'ring', 'answer', 'ice', 'hangup'
        if (session.hostMemberId === viewer.memberId && hostingSessionIdRef.current === session.id) {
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
            const candidates = extractIceCandidatesFromPayload(sig.payloadJson);
            if (pc && pc.remoteDescription) {
              for (const c of candidates) {
                await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
              }
            } else if (candidates.length > 0) {
              const iceKey = `out:${session.id}:${sig.fromMemberId}`;
              const prev = pendingIceRef.current.get(iceKey) ?? [];
              pendingIceRef.current.set(iceKey, [...prev, ...candidates]);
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

        // VIEWER side handles 'offer', 'ice', 'hangup' from host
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
            const candidates = extractIceCandidatesFromPayload(sig.payloadJson);
            if (pc && pc.remoteDescription && inboundSessionIdRef.current === session.id) {
              for (const c of candidates) {
                await pc.addIceCandidate(new RTCIceCandidate(c)).catch(() => {});
              }
            } else if (candidates.length > 0) {
              const iceKey = `in:${session.id}`;
              const prev = pendingIceRef.current.get(iceKey) ?? [];
              pendingIceRef.current.set(iceKey, [...prev, ...candidates]);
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

  // Sync HTML5 direct video/audio player for viewers (drift correction > 2.5s)
  useEffect(() => {
    if (!activeSession || activeSession.embedType !== 'video') return;
    if (activeSession.hostMemberId === viewer.memberId) return;
    const vid = html5VideoRef.current;
    if (!vid) return;

    const expectedSec = estimatePlaybackSec(activeSession);
    if (Math.abs(vid.currentTime - expectedSec) > 2.5) {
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

  async function handleStartUrlSession(e: React.FormEvent) {
    e.preventDefault();
    if (!launchRequest || starting) return;
    setLaunchError(null);
    if (!mediaUrl.trim()) {
      setLaunchError('يرجى لصق رابط يوتيوب أو فيديو مباشر أولاً');
      return;
    }

    setStarting(true);
    try {
      const res = await fetch(`/api/t/${encodeURIComponent(slug)}/watch-party`, {
        method: 'POST',
        headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
        body: JSON.stringify({
          action: 'start',
          scopeType: launchRequest.scopeType,
          roomId: launchRequest.roomId ?? null,
          peerMemberId: launchRequest.peerMemberId ?? null,
          mode: 'url',
          mediaUrl: mediaUrl.trim(),
          mediaTitle: mediaTitle.trim() || undefined,
        }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        error?: string;
        session?: WatchSessionDTO;
      };
      if (!res.ok || !data.session) {
        setLaunchError(data.error || 'تعذر بدء جلسة المشاهدة المشتركة');
        return;
      }
      setMediaUrl('');
      setMediaTitle('');
      setSelectedSessionId(data.session.id);
      setDismissedSessionIds((prev) => prev.filter((id) => id !== data.session!.id));
      setMinimized(false);
      onCloseLaunch();
      onToast?.('تم تشغيل جلسة المشاهدة المشتركة بنجاح 🎬', 'info');
      await onRefreshSync();
    } finally {
      setStarting(false);
    }
  }

  async function handleStartLiveTabSession() {
    if (!launchRequest || starting) return;
    setLaunchError(null);

    if (!supportsDisplayMedia) {
      setLaunchError(
        'مشاركة تبويب الفلم المباشرة تتطلب متصفح كمبيوتر (Chrome / Edge / Brave). على الهاتف يمكنك استخدام تبويب «رابط يوتيوب / فيديو مباشر».'
      );
      return;
    }

    setStarting(true);
    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: 1280, max: 1920 },
          height: { ideal: 720, max: 1080 },
          frameRate: { ideal: 30, max: 30 },
        },
        audio: true,
      });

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
        for (const t of stream.getTracks()) t.stop();
        setLaunchError(data.error || 'تعذر بدء بث التبويب المباشر');
        return;
      }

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
      onToast?.('بدأ بث تبويب الفلم المباشر الآن! 🎬📡', 'info');
      await onRefreshSync();
    } catch (err) {
      const name = err instanceof Error ? err.name : '';
      if (name === 'NotAllowedError') {
        setLaunchError('تم إلغاء اختيار التبويب — أعد المحاولة واختر تبويب الفلم.');
      } else {
        setLaunchError(err instanceof Error ? err.message : 'تعذر التقاط تبويب الفلم');
      }
    } finally {
      setStarting(false);
    }
  }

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
      onToast?.('تم إنهاء جلسة المشاهدة المشتركة', 'info');
      await onRefreshSync();
    } finally {
      setBusyControl(false);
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

  return (
    <>
      {/* 1. Host Setup Modal */}
      {launchRequest && (
        <div
          className="fixed inset-0 z-[90] flex items-center justify-center bg-black/75 p-4"
          onClick={onCloseLaunch}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            data-testid="watch-party-launch-modal"
            className="w-full max-w-lg overflow-hidden rounded-2xl border border-amber-400/35 bg-slate-900 text-white shadow-2xl"
          >
            <header className="flex items-center justify-between border-b border-white/10 bg-slate-950/90 px-4 py-3">
              <div className="flex items-center gap-2">
                <Tv className="h-5 w-5 text-amber-400" />
                <div>
                  <h3 className="text-sm font-extrabold">
                    جلسة الاستماع والمشاهدة المشتركة
                  </h3>
                  <p className="text-[11px] text-slate-400">
                    {launchRequest.scopeType === 'pm'
                      ? `جلسة خاصة مع ${launchRequest.peerName || 'صديقك'}`
                      : 'بث جماعي لكل المتواجدين في الغرفة الحالية'}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={onCloseLaunch}
                className="rounded-lg bg-white/10 p-1.5 text-slate-300 hover:bg-white/20"
              >
                <X className="h-4 w-4" />
              </button>
            </header>

            <div className="p-4 space-y-4">
              {/* Dual Mode Tabs */}
              <div className="grid grid-cols-2 gap-2 rounded-xl bg-slate-950/80 p-1">
                <button
                  type="button"
                  onClick={() => {
                    setLaunchTab('url');
                    setLaunchError(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-extrabold transition ${
                    launchTab === 'url'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <Link2 className="h-3.5 w-3.5" />
                  <span>رابط يوتيوب / فيديو مباشر</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setLaunchTab('webrtc_tab');
                    setLaunchError(null);
                  }}
                  className={`flex items-center justify-center gap-1.5 rounded-lg py-2 text-xs font-extrabold transition ${
                    launchTab === 'webrtc_tab'
                      ? 'bg-amber-500 text-slate-950'
                      : 'text-slate-300 hover:bg-white/5'
                  }`}
                >
                  <MonitorPlay className="h-3.5 w-3.5" />
                  <span>بث تبويب الفلم مباشرة</span>
                </button>
              </div>

              {launchError && (
                <div className="rounded-xl border border-rose-500/40 bg-rose-500/15 px-3 py-2 text-xs font-bold text-rose-200">
                  {launchError}
                </div>
              )}

              {launchTab === 'url' ? (
                <form onSubmit={handleStartUrlSession} className="space-y-3">
                  <label className="block">
                    <span className="text-xs font-bold text-slate-300">
                      رابط يوتيوب أو رابط فيديو/صوت مباشر (MP4 / MP3 / Embed)
                    </span>
                    <input
                      type="url"
                      required
                      dir="ltr"
                      value={mediaUrl}
                      onChange={(e) => setMediaUrl(e.target.value)}
                      placeholder="https://www.youtube.com/watch?v=... أو https://.../movie.mp4"
                      className="mt-1.5 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2.5 text-xs text-white outline-none focus:border-amber-400"
                    />
                  </label>
                  <label className="block">
                    <span className="text-xs font-bold text-slate-300">
                      عنوان الجلسة (اختياري)
                    </span>
                    <input
                      type="text"
                      maxLength={120}
                      value={mediaTitle}
                      onChange={(e) => setMediaTitle(e.target.value)}
                      placeholder="مثال: سهرة الفيلم المسائية أو موسيقى هادئة"
                      className="mt-1.5 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2.5 text-xs text-white outline-none focus:border-amber-400"
                    />
                  </label>
                  <p className="text-[11px] leading-relaxed text-slate-400">
                    يعمل بسلاسة على جميع الهواتف (Android / iPhone) والكمبيوتر مع مزامنة التشغيل والإيقاف والوقت.
                  </p>
                  <button
                    type="submit"
                    disabled={starting}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-amber-500 py-2.5 text-sm font-extrabold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
                  >
                    <Play className="h-4 w-4" />
                    <span>{starting ? 'جاري التشغيل...' : 'بدء الجلسة المشتركة الآن'}</span>
                  </button>
                </form>
              ) : (
                <div className="space-y-3">
                  <div className="rounded-xl border border-sky-400/30 bg-sky-500/10 p-3 text-xs leading-relaxed text-sky-100 space-y-1.5">
                    <p className="font-extrabold text-amber-300">
                      شاهد أي فيلم من أي موقع خارجي معاً (فيديو + صوت صافي فقط):
                    </p>
                    <p>1. افتح موقع الفلم الذي تريد مشاهدته في تبويب آخر على متصفحك.</p>
                    <p>
                      2. اضغط الزر أدناه، اختر <strong>تبويب الفلم</strong>، وتأكد من تفعيل خيار{' '}
                      <strong>مشاركة صوت التبويب (Share tab audio)</strong>.
                    </p>
                    <p className="text-[11px] text-sky-200/80">
                      يُبث الفلم مباشرة بصورة وصوت نقي داخل شاشة المشاهدة لجميع المشاركين (على الكمبيوتر والهاتف!) بدون إعلانات أو روابط منبثقة.
                    </p>
                  </div>

                  <label className="block">
                    <span className="text-xs font-bold text-slate-300">
                      اسم الفيلم أو العرض (اختياري)
                    </span>
                    <input
                      type="text"
                      maxLength={120}
                      value={mediaTitle}
                      onChange={(e) => setMediaTitle(e.target.value)}
                      placeholder="مثال: فيلم السهرة المباشر"
                      className="mt-1.5 w-full rounded-xl border border-white/15 bg-slate-950 px-3 py-2.5 text-xs text-white outline-none focus:border-amber-400"
                    />
                  </label>

                  <button
                    type="button"
                    disabled={starting || !supportsDisplayMedia}
                    onClick={() => void handleStartLiveTabSession()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-amber-500 to-rose-500 py-2.5 text-sm font-extrabold text-white hover:opacity-95 disabled:opacity-45"
                  >
                    <Radio className="h-4 w-4" />
                    <span>
                      {starting
                        ? 'جاري تجهيز البث...'
                        : supportsDisplayMedia
                          ? 'اختيار تبويب الفلم وبدء البث المباشر'
                          : 'البث من التبويب متاح على متصفحات الكمبيوتر فقط'}
                    </span>
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* 2. Floating Non-Blocking Watch Party Player */}
      {activeSession && (
        <div
          data-testid="watch-party-player"
          className={`fixed z-[65] transition-all shadow-2xl border border-amber-400/45 bg-slate-950/95 text-white overflow-hidden ${
            minimized
              ? 'bottom-[68px] left-3 w-72 rounded-2xl'
              : 'bottom-[68px] left-3 w-[min(94vw,400px)] rounded-2xl'
          }`}
        >
          {/* Compact Top Bar */}
          <div className="flex items-center justify-between gap-2 bg-gradient-to-l from-slate-900 via-[#161922] to-slate-900 px-3 py-2 border-b border-white/10">
            <div className="flex items-center gap-2 min-w-0">
              <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-amber-500/20 text-amber-400">
                {activeSession.mode === 'webrtc_tab' ? (
                  <Radio className="h-3.5 w-3.5 animate-pulse" />
                ) : (
                  <Tv className="h-3.5 w-3.5" />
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
                onClick={() => setMuted((m) => !m)}
                className="flex h-7 w-7 items-center justify-center rounded-lg bg-white/10 text-slate-200 hover:bg-white/20"
                title={muted ? 'تشغيل الصوت' : 'كتم الصوت'}
              >
                {muted ? <VolumeX className="h-3.5 w-3.5 text-rose-400" /> : <Volume2 className="h-3.5 w-3.5" />}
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
              {canControlActiveSession ? (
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
                  title="إخفاء المشغل عن شاشتي"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Session Switcher if multiple active sessions (Room + PM) */}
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

          {/* Player Body (kept hidden cleanly when minimized, except audio/video keeps playing smoothly for HTML5/WebRTC) */}
          <div className={minimized ? 'hidden' : 'block'}>
            {/* Mode A1: YouTube Synced Embed */}
            {activeSession.embedType === 'youtube' && youtubeSrc && (
              <div className="aspect-video w-full bg-black">
                <iframe
                  key={`${activeSession.id}-${ytSyncEpoch}-${activeSession.isPlaying ? 'p' : 's'}`}
                  src={youtubeSrc}
                  title={activeSession.mediaTitle}
                  className="h-full w-full"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; fullscreen"
                  allowFullScreen
                />
              </div>
            )}

            {/* Mode A2: Direct Video / Audio File */}
            {activeSession.embedType === 'video' && activeSession.mediaUrl && (
              <div className="w-full bg-black">
                <video
                  ref={html5VideoRef}
                  src={activeSession.mediaUrl}
                  controls
                  autoPlay={activeSession.isPlaying}
                  muted={muted}
                  playsInline
                  className="aspect-video w-full max-h-[240px]"
                  onPlay={(e) => {
                    if (activeSession.hostMemberId !== viewer.memberId) return;
                    const now = Date.now();
                    if (now - lastHostSyncAtRef.current < 1500) return;
                    lastHostSyncAtRef.current = now;
                    void syncPlaybackState(activeSession.id, {
                      isPlaying: true,
                      playbackSec: Math.floor(e.currentTarget.currentTime),
                    });
                  }}
                  onPause={(e) => {
                    if (activeSession.hostMemberId !== viewer.memberId) return;
                    const now = Date.now();
                    if (now - lastHostSyncAtRef.current < 1500) return;
                    lastHostSyncAtRef.current = now;
                    void syncPlaybackState(activeSession.id, {
                      isPlaying: false,
                      playbackSec: Math.floor(e.currentTarget.currentTime),
                    });
                  }}
                  onSeeked={(e) => {
                    if (activeSession.hostMemberId !== viewer.memberId) return;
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

            {/* Mode A3: Safe HTTPS Embed */}
            {activeSession.embedType === 'embed' && activeSession.mediaUrl && (
              <div className="aspect-video w-full bg-black">
                <iframe
                  src={activeSession.mediaUrl}
                  title={activeSession.mediaTitle}
                  className="h-full w-full"
                  allow="autoplay; fullscreen; encrypted-media"
                  allowFullScreen
                />
              </div>
            )}

            {/* Mode B: Live WebRTC Tab Stream */}
            {activeSession.embedType === 'live_tab' && (
              <div className="relative aspect-video w-full bg-black flex items-center justify-center">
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
                      <span className="absolute top-2 right-2 rounded-md bg-rose-600/90 px-2 py-0.5 text-[10px] font-extrabold text-white">
                        🔴 بث مباشر ({liveViewerCount} مشاهد)
                      </span>
                    </>
                  ) : (
                    <div className="p-4 text-center text-xs text-slate-300 space-y-2">
                      <p>انتهت مشاركة التبويب من متصفحك.</p>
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
                      onClick={() => void handleJoinLiveTab(activeSession)}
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

            {/* Playback Sync Control Footer (for URL sessions) */}
            {activeSession.mode === 'url' && (
              <div className="flex items-center justify-between gap-2 bg-slate-900/95 px-3 py-2 border-t border-white/10 text-[11px]">
                <span className="font-mono text-amber-300">
                  {activeSession.isPlaying ? '▶ قيد التشغيل' : '⏸ متوقف'} •{' '}
                  {formatClock(estimatePlaybackSec(activeSession))}
                </span>

                <div className="flex items-center gap-1">
                  {canControlActiveSession ? (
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
                      <span>مزامنة الآن</span>
                    </button>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      )}
    </>
  );
}

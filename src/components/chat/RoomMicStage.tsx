'use client';

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ChevronDown,
  ChevronUp,
  Mic,
  MicOff,
  PhoneOff,
  Radio,
  Tv,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { hasPermission } from '@/lib/permissions';
import { buildTenantFetchHeaders } from './fingerprint';
import {
  IceCandidateBatcher,
  acquireVoiceAudioStream,
  computeTimeDomainRms,
  extractIceCandidatesFromPayload,
  getRtcConfiguration,
  getSharedAudioContext,
  optimizeOpusSdp,
  tuneAudioSender,
  unlockSharedAudioContext,
} from './webrtc-utils';
import type {
  ChatMemberDTO,
  ChatRoomDTO,
  RoomMicDTO,
  SerializableViewer,
  WatchSessionDTO,
  WebRtcSignalDTO,
} from './types';

interface RoomMicStageProps {
  slug: string;
  viewer: SerializableViewer;
  room: ChatRoomDTO | null;
  mics: RoomMicDTO[];
  roomOccupants?: ChatMemberDTO[];
  incomingMicSignals: WebRtcSignalDTO[];
  isClassic?: boolean;
  collapsed?: boolean;
  onToggleCollapse?: () => void;
  canHostWatchParty?: boolean;
  activeRoomWatchSession?: WatchSessionDTO | null;
  onOpenWatchParty?: () => void;
  onFocusWatchParty?: (sessionId: number) => void;
  onMicsUpdated?: (mics: RoomMicDTO[]) => void;
  onRefreshMics: () => Promise<void>;
}

interface OutboundPeerEntry {
  pc: RTCPeerConnection;
  callId: string;
  disconnectTimer: number | null;
  reconnectAttempts: number;
  createdAt: number;
}

interface InboundPeerEntry {
  pc: RTCPeerConnection;
  callId: string;
  disconnectTimer: number | null;
  createdAt: number;
}

interface VadNodeEntry {
  stream: MediaStream;
  source: MediaStreamAudioSourceNode;
  analyser: AnalyserNode;
  buf: Uint8Array<ArrayBuffer>;
  lastLoudAt: number;
  speaking: boolean;
}

const MAX_OUTBOUND_PEERS = 20;
const VAD_ATTACK_RMS = 0.018;
const VAD_RELEASE_RMS = 0.012;
const VAD_HOLD_MS = 420;
const VAD_TICK_MS = 65;

export function RoomMicStage({
  slug,
  viewer,
  room,
  mics,
  roomOccupants = [],
  incomingMicSignals,
  isClassic = false,
  collapsed = false,
  onToggleCollapse,
  canHostWatchParty = false,
  activeRoomWatchSession = null,
  onOpenWatchParty,
  onFocusWatchParty,
  onMicsUpdated,
  onRefreshMics,
}: RoomMicStageProps) {
  const [muteAllLocal, setMuteAllLocal] = useState(false);
  const [selfMuted, setSelfMuted] = useState(false);
  const [busySlot, setBusySlot] = useState<number | null>(null);
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [audioUnlockNeeded, setAudioUnlockNeeded] = useState(false);
  const [localStreamActive, setLocalStreamActive] = useState(false);
  const [remoteStreams, setRemoteStreams] = useState<Record<number, MediaStream>>({});
  const [inboundStatus, setInboundStatus] = useState<
    Record<number, 'connecting' | 'connected' | 'reconnecting'>
  >({});
  const [liveSpeakingMap, setLiveSpeakingMap] = useState<Record<number, boolean>>({});
  const [audioCtxRunning, setAudioCtxRunning] = useState(false);
  const [audioPlayTrigger, setAudioPlayTrigger] = useState(0);

  const localStreamRef = useRef<MediaStream | null>(null);
  // Separated unidirectional peer maps eliminate WebRTC glare and prevent
  // a 2nd/3rd speaker joining or leaving from ever interrupting other speakers' audio!
  const outboundPeersRef = useRef<Map<number, OutboundPeerEntry>>(new Map());
  const inboundPeersRef = useRef<Map<number, InboundPeerEntry>>(new Map());
  const pendingOutboundIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const pendingInboundIceRef = useRef<Map<string, RTCIceCandidateInit[]>>(new Map());
  const lastSubscribeReqAtRef = useRef<Map<number, number>>(new Map());
  const lastClaimedAtRef = useRef<number>(0);
  const lastProcessedSignalIdRef = useRef<number>(0);
  const micSignalQueueRef = useRef<Promise<void>>(Promise.resolve());

  const myHeldMicRef = useRef<RoomMicDTO | null>(null);
  const wasHoldingMicRef = useRef<boolean>(false);
  const selfMutedRef = useRef<boolean>(false);
  const roomRef = useRef<ChatRoomDTO | null>(room);
  const micsRef = useRef<RoomMicDTO[]>(mics);
  const remoteStreamsRef = useRef<Record<number, MediaStream>>({});
  const vadNodesRef = useRef<Map<number, VadNodeEntry>>(new Map());
  const lastServerSpeakingSentRef = useRef<boolean | null>(null);
  const serverSpeakingTimerRef = useRef<number | null>(null);

  const myHeldMic = mics.find((m) => m.holderMemberId === viewer.memberId) ?? null;

  useEffect(() => {
    myHeldMicRef.current = myHeldMic;
    micsRef.current = mics;
  }, [myHeldMic, mics]);

  useEffect(() => {
    selfMutedRef.current = selfMuted;
  }, [selfMuted]);

  useEffect(() => {
    roomRef.current = room;
  }, [room]);

  useEffect(() => {
    remoteStreamsRef.current = remoteStreams;
  }, [remoteStreams]);

  const viewerActor = {
    memberId: viewer.memberId,
    rankWeight: viewer.rankWeight,
    permissionsMask: viewer.permissionsMask,
    platformRole: viewer.platformRole,
  };
  const canControlMics = hasPermission(viewerActor, 'MIC_CONTROL');

  const sendMicSignal = useCallback(
    async (params: {
      callId: string;
      roomId: number;
      toMemberId: number;
      signalType: 'ring' | 'offer' | 'answer' | 'ice' | 'hangup';
      payload?: Record<string, unknown>;
    }) => {
      try {
        await fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/signal`, {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            callId: params.callId,
            roomId: params.roomId,
            toMemberId: params.toMemberId,
            callMode: 'mic',
            signalType: params.signalType,
            payload: params.payload ?? {},
          }),
        });
      } catch {
        // transient network failure handled by watchdog / ICE recovery
      }
    },
    [slug]
  );

  // Batch ICE candidates per (direction, peerId, callId) to cut HTTP load by ~85%
  const iceBatcherRef = useRef<IceCandidateBatcher | null>(null);
  useEffect(() => {
    const batcher = new IceCandidateBatcher((key, candidates) => {
      // key format: `${peerId}:${callId}`
      const sep = key.indexOf(':');
      if (sep === -1) return;
      const peerId = Number(key.slice(0, sep));
      const callId = key.slice(sep + 1);
      const currentRoom = roomRef.current;
      if (!currentRoom || !Number.isFinite(peerId) || peerId <= 0) return;
      void sendMicSignal({
        callId,
        roomId: currentRoom.id,
        toMemberId: peerId,
        signalType: 'ice',
        payload: { candidates },
      });
    }, 150);
    iceBatcherRef.current = batcher;
    return () => {
      batcher.clear();
      iceBatcherRef.current = null;
    };
  }, [sendMicSignal]);

  // Unlock shared AudioContext & retry blocked mobile <audio> elements on user gesture
  useEffect(() => {
    const unlock = () => {
      unlockSharedAudioContext();
      setAudioUnlockNeeded((prev) => {
        if (prev) {
          setAudioPlayTrigger((n) => n + 1);
        }
        return false;
      });
    };
    window.addEventListener('pointerdown', unlock, { passive: true });
    window.addEventListener('touchstart', unlock, { passive: true });
    window.addEventListener('keydown', unlock, { passive: true });
    return () => {
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('touchstart', unlock);
      window.removeEventListener('keydown', unlock);
    };
  }, []);

  const closeOutboundPeer = useCallback(
    (peerId: number, notifyHangup: boolean) => {
      const entry = outboundPeersRef.current.get(peerId);
      if (!entry) return;
      outboundPeersRef.current.delete(peerId);
      if (entry.disconnectTimer !== null) {
        window.clearTimeout(entry.disconnectTimer);
      }
      iceBatcherRef.current?.clear(`${peerId}:${entry.callId}`);
      pendingOutboundIceRef.current.delete(entry.callId);
      try {
        entry.pc.onicecandidate = null;
        entry.pc.oniceconnectionstatechange = null;
        entry.pc.onconnectionstatechange = null;
        entry.pc.close();
      } catch {
        // ignore
      }
      const currentRoom = roomRef.current;
      if (notifyHangup && currentRoom) {
        void sendMicSignal({
          callId: entry.callId,
          roomId: currentRoom.id,
          toMemberId: peerId,
          signalType: 'hangup',
        });
      }
    },
    [sendMicSignal]
  );

  const closeInboundPeer = useCallback((speakerId: number) => {
    const entry = inboundPeersRef.current.get(speakerId);
    if (entry) {
      inboundPeersRef.current.delete(speakerId);
      if (entry.disconnectTimer !== null) {
        window.clearTimeout(entry.disconnectTimer);
      }
      iceBatcherRef.current?.clear(`${speakerId}:${entry.callId}`);
      pendingInboundIceRef.current.delete(entry.callId);
      try {
        entry.pc.ontrack = null;
        entry.pc.onicecandidate = null;
        entry.pc.oniceconnectionstatechange = null;
        entry.pc.onconnectionstatechange = null;
        entry.pc.close();
      } catch {
        // ignore
      }
    }
    setRemoteStreams((prev) => {
      if (!(speakerId in prev)) return prev;
      const next = { ...prev };
      delete next[speakerId];
      return next;
    });
    setInboundStatus((prev) => {
      if (!(speakerId in prev)) return prev;
      const next = { ...prev };
      delete next[speakerId];
      return next;
    });
    setLiveSpeakingMap((prev) => {
      if (!(speakerId in prev)) return prev;
      const next = { ...prev };
      delete next[speakerId];
      return next;
    });
  }, []);

  /**
   * Clean up ONLY my outgoing microphone broadcast (outbound peers + local mic track),
   * keeping all incoming remote speaker streams 100% uninterrupted!
   */
  const cleanupOutboundOnly = useCallback(
    (notifyHangup: boolean) => {
      if (serverSpeakingTimerRef.current !== null) {
        window.clearTimeout(serverSpeakingTimerRef.current);
        serverSpeakingTimerRef.current = null;
      }
      lastServerSpeakingSentRef.current = null;

      const peerIds = Array.from(outboundPeersRef.current.keys());
      for (const peerId of peerIds) {
        closeOutboundPeer(peerId, notifyHangup);
      }

      if (localStreamRef.current) {
        localStreamRef.current.getTracks().forEach((t) => t.stop());
        localStreamRef.current = null;
      }
      setLocalStreamActive(false);
      setSelfMuted(false);
      setLiveSpeakingMap((prev) => {
        if (!(viewer.memberId in prev)) return prev;
        const next = { ...prev };
        delete next[viewer.memberId];
        return next;
      });
    },
    [closeOutboundPeer, viewer.memberId]
  );

  /**
   * Full teardown only when switching rooms or unmounting the component.
   */
  const cleanupAllAudio = useCallback(() => {
    cleanupOutboundOnly(true);
    const speakerIds = Array.from(inboundPeersRef.current.keys());
    for (const speakerId of speakerIds) {
      closeInboundPeer(speakerId);
    }
    for (const node of vadNodesRef.current.values()) {
      try {
        node.source.disconnect();
        node.analyser.disconnect();
      } catch {
        // ignore
      }
    }
    vadNodesRef.current.clear();
    lastSubscribeReqAtRef.current.clear();
  }, [cleanupOutboundOnly, closeInboundPeer]);

  useEffect(() => {
    return () => {
      cleanupAllAudio();
    };
  }, [room?.id, cleanupAllAudio]);

  // Stop broadcasting cleanly if a moderator pulls us off the mic (mod_pull),
  // using a 2.5s grace window so an in-flight pre-claim sync never kills a freshly claimed mic.
  useEffect(() => {
    if (myHeldMic) {
      wasHoldingMicRef.current = true;
      return;
    }
    if (wasHoldingMicRef.current && localStreamRef.current) {
      const elapsedSinceClaim = Date.now() - lastClaimedAtRef.current;
      const waitMs = Math.max(2500, 3500 - elapsedSinceClaim);
      const timer = window.setTimeout(() => {
        if (!myHeldMicRef.current && localStreamRef.current) {
          wasHoldingMicRef.current = false;
          cleanupOutboundOnly(true);
        }
      }, waitMs);
      return () => window.clearTimeout(timer);
    }
  }, [myHeldMic, cleanupOutboundOnly]);

  // Apply mute state immediately to outgoing mic tracks (mod mute OR personal self-mute)
  useEffect(() => {
    if (!localStreamRef.current) return;
    const shouldMute = Boolean(myHeldMic?.isMutedByMod) || selfMuted;
    localStreamRef.current.getAudioTracks().forEach((track) => {
      track.enabled = !shouldMute;
    });
  }, [myHeldMic?.isMutedByMod, selfMuted, localStreamActive]);

  const flushIceQueue = useCallback(
    async (
      map: Map<string, RTCIceCandidateInit[]>,
      callId: string,
      pc: RTCPeerConnection
    ) => {
      const queued = map.get(callId);
      if (!queued || queued.length === 0) return;
      map.delete(callId);
      for (const cand of queued) {
        try {
          await pc.addIceCandidate(new RTCIceCandidate(cand));
        } catch {
          // ignore stale candidate
        }
      }
    },
    []
  );

  const connectOutboundRef = useRef<
    ((targetId: number, reconnectAttempt?: number) => Promise<void>) | null
  >(null);

  /**
   * Create (or restart) an outbound send-only PeerConnection from me -> targetPeerId.
   * Never touches inboundPeersRef!
   */
  const connectOutboundToPeer = useCallback(
    async (targetId: number, reconnectAttempt = 0) => {
      const stream = localStreamRef.current;
      const currentRoom = roomRef.current;
      if (!stream || !currentRoom || !currentRoom.voiceEnabled || !myHeldMicRef.current) {
        return;
      }
      if (targetId === viewer.memberId) return;

      // Close previous outbound attempt to this target cleanly
      const prev = outboundPeersRef.current.get(targetId);
      if (prev) {
        closeOutboundPeer(targetId, false);
      }

      const callId = crypto.randomUUID();
      const pc = new RTCPeerConnection(getRtcConfiguration());
      const entry: OutboundPeerEntry = {
        pc,
        callId,
        disconnectTimer: null,
        reconnectAttempts: reconnectAttempt,
        createdAt: Date.now(),
      };
      outboundPeersRef.current.set(targetId, entry);

      // Attach local audio track in sendonly mode for crystal-clear unidirectional routing
      const audioTracks = stream.getAudioTracks();
      for (const track of audioTracks) {
        if (typeof pc.addTransceiver === 'function') {
          pc.addTransceiver(track, { direction: 'sendonly', streams: [stream] });
        } else {
          pc.addTrack(track, stream);
        }
      }
      void tuneAudioSender(pc);

      const batchKey = `${targetId}:${callId}`;
      pc.onicecandidate = (ev) => {
        if (outboundPeersRef.current.get(targetId)?.callId !== callId) return;
        if (ev.candidate) {
          iceBatcherRef.current?.push(batchKey, ev.candidate.toJSON());
        } else {
          iceBatcherRef.current?.flush(batchKey);
        }
      };

      const scheduleOutboundRecovery = () => {
        const cur = outboundPeersRef.current.get(targetId);
        if (!cur || cur.callId !== callId) return;
        if (!myHeldMicRef.current || !localStreamRef.current) return;
        if (cur.reconnectAttempts >= 4) return;
        const nextAttempt = cur.reconnectAttempts + 1;
        window.setTimeout(() => {
          const latest = outboundPeersRef.current.get(targetId);
          if (!latest || latest.callId !== callId) return;
          if (
            latest.pc.iceConnectionState === 'connected' ||
            latest.pc.iceConnectionState === 'completed'
          ) {
            return;
          }
          void connectOutboundRef.current?.(targetId, nextAttempt);
        }, 650 * nextAttempt);
      };

      pc.oniceconnectionstatechange = () => {
        const cur = outboundPeersRef.current.get(targetId);
        if (!cur || cur.callId !== callId) return;
        const st = pc.iceConnectionState;
        if (st === 'connected' || st === 'completed') {
          cur.reconnectAttempts = 0;
          if (cur.disconnectTimer !== null) {
            window.clearTimeout(cur.disconnectTimer);
            cur.disconnectTimer = null;
          }
        } else if (st === 'disconnected') {
          if (cur.disconnectTimer === null) {
            cur.disconnectTimer = window.setTimeout(() => {
              cur.disconnectTimer = null;
              if (
                pc.iceConnectionState === 'disconnected' ||
                pc.iceConnectionState === 'failed'
              ) {
                scheduleOutboundRecovery();
              }
            }, 3500);
          }
        } else if (st === 'failed') {
          scheduleOutboundRecovery();
        }
      };

      try {
        const offer = await pc.createOffer({
          offerToReceiveAudio: false,
          offerToReceiveVideo: false,
        });
        const optimizedOffer: RTCSessionDescriptionInit = {
          type: offer.type,
          sdp: optimizeOpusSdp(offer.sdp),
        };
        await pc.setLocalDescription(optimizedOffer);
        if (outboundPeersRef.current.get(targetId)?.callId !== callId) {
          pc.close();
          return;
        }
        await sendMicSignal({
          callId,
          roomId: currentRoom.id,
          toMemberId: targetId,
          signalType: 'offer',
          payload: { sdp: pc.localDescription?.toJSON() },
        });
      } catch {
        closeOutboundPeer(targetId, false);
      }
    },
    [closeOutboundPeer, sendMicSignal, viewer.memberId]
  );

  useEffect(() => {
    connectOutboundRef.current = connectOutboundToPeer;
  }, [connectOutboundToPeer]);

  // Dynamically maintain outbound peers for room occupants while I hold a mic
  // (connects late joiners automatically and drops listeners who left the room)
  useEffect(() => {
    if (!localStreamActive || !myHeldMic || !room?.voiceEnabled) return;
    if (!localStreamRef.current) return;

    const otherHolders = mics
      .map((m) => m.holderMemberId)
      .filter((id): id is number => id !== null && id !== viewer.memberId);
    const roomListeners = roomOccupants
      .filter(
        (m) =>
          m.id !== viewer.memberId &&
          m.currentRoomId === room.id &&
          !m.isStealth
      )
      .map((m) => m.id);
    const desiredIds = Array.from(
      new Set([...otherHolders, ...roomListeners])
    ).slice(0, MAX_OUTBOUND_PEERS);
    const desiredSet = new Set(desiredIds);

    // Connect to any new occupants not yet receiving our audio
    for (const targetId of desiredIds) {
      if (!outboundPeersRef.current.has(targetId)) {
        void connectOutboundToPeer(targetId);
      }
    }

    // Drop outbound peers who left the room (with a brief 4s grace for transient syncs)
    const now = Date.now();
    for (const [peerId, entry] of outboundPeersRef.current.entries()) {
      if (!desiredSet.has(peerId) && now - entry.createdAt > 4000) {
        closeOutboundPeer(peerId, true);
      }
    }
  }, [
    localStreamActive,
    myHeldMic,
    mics,
    room?.id,
    room?.voiceEnabled,
    roomOccupants,
    viewer.memberId,
    connectOutboundToPeer,
    closeOutboundPeer,
  ]);

  // Clean up inbound audio for speakers who left their mic slot
  useEffect(() => {
    const activeSpeakerIds = new Set(
      mics
        .map((m) => m.holderMemberId)
        .filter((id): id is number => id !== null && id !== viewer.memberId)
    );
    const now = Date.now();
    const staleIds: number[] = [];
    for (const [speakerId, entry] of inboundPeersRef.current.entries()) {
      if (!activeSpeakerIds.has(speakerId) && now - entry.createdAt > 2000) {
        staleIds.push(speakerId);
      }
    }
    if (staleIds.length === 0) return;
    const timer = window.setTimeout(() => {
      for (const speakerId of staleIds) {
        closeInboundPeer(speakerId);
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [mics, viewer.memberId, closeInboundPeer]);

  // Self-healing listener watchdog: if an occupied mic has no active inbound stream
  // (e.g., we just entered the room or network dropped), send a lightweight 'ring' subscribe request!
  useEffect(() => {
    if (!room?.voiceEnabled) return;
    const roomId = room.id;

    const checkMissingStreams = () => {
      const now = Date.now();
      for (const slot of micsRef.current) {
        const speakerId = slot.holderMemberId;
        if (!speakerId || speakerId === viewer.memberId) continue;
        const entry = inboundPeersRef.current.get(speakerId);
        const state = entry?.pc.iceConnectionState;
        const hasAudio = Boolean(remoteStreamsRef.current[speakerId]);

        const needsSubscribe =
          !entry ||
          state === 'failed' ||
          state === 'closed' ||
          (!hasAudio && now - entry.createdAt > 5500) ||
          (state === 'disconnected' && now - entry.createdAt > 5500);

        if (!needsSubscribe) continue;

        const lastReq = lastSubscribeReqAtRef.current.get(speakerId) ?? 0;
        if (now - lastReq < 6000) continue;
        lastSubscribeReqAtRef.current.set(speakerId, now);

        void sendMicSignal({
          callId: crypto.randomUUID(),
          roomId,
          toMemberId: speakerId,
          signalType: 'ring',
          payload: { reason: entry ? 'recover' : 'subscribe' },
        });
      }
    };

    const initialTimer = window.setTimeout(checkMissingStreams, 1400);
    const interval = window.setInterval(checkMissingStreams, 3500);
    return () => {
      window.clearTimeout(initialTimer);
      window.clearInterval(interval);
    };
  }, [room?.id, room?.voiceEnabled, viewer.memberId, sendMicSignal]);

  // Handle incoming P2P callMode === 'mic' WebRTC signals (glare-free!)
  useEffect(() => {
    const newSignals = incomingMicSignals.filter(
      (s) => s.callMode === 'mic' && s.id > lastProcessedSignalIdRef.current
    );
    if (newSignals.length === 0) return;

    for (const sig of newSignals) {
      lastProcessedSignalIdRef.current = Math.max(
        lastProcessedSignalIdRef.current,
        sig.id
      );

      micSignalQueueRef.current = micSignalQueueRef.current
        .then(async () => {
          const currentRoom = roomRef.current;
          if (!currentRoom?.voiceEnabled) return;
          if (
            sig.roomId !== null &&
            sig.roomId !== undefined &&
            sig.roomId !== currentRoom.id
          ) {
            return;
          }

          // 1) 'ring' from a listener asking this mic speaker to send/re-send an outbound offer
          if (sig.signalType === 'ring') {
            if (!myHeldMicRef.current || !localStreamRef.current) return;
            const existing = outboundPeersRef.current.get(sig.fromMemberId);
            const reason =
              typeof sig.payloadJson?.reason === 'string'
                ? sig.payloadJson.reason
                : 'subscribe';
            // Avoid interrupting a healthy freshly connected outbound stream unless recovery requested
            if (
              existing &&
              reason !== 'recover' &&
              (existing.pc.iceConnectionState === 'connected' ||
                existing.pc.iceConnectionState === 'completed' ||
                Date.now() - existing.createdAt < 3000)
            ) {
              return;
            }
            await connectOutboundToPeer(sig.fromMemberId, 0);
            return;
          }

          // 2) 'offer' from a remote mic speaker -> ONLY touches inboundPeersRef[fromMemberId]
          if (sig.signalType === 'offer' && sig.payloadJson.sdp) {
            const existingIn = inboundPeersRef.current.get(sig.fromMemberId);
            if (existingIn) {
              if (existingIn.disconnectTimer !== null) {
                window.clearTimeout(existingIn.disconnectTimer);
              }
              iceBatcherRef.current?.clear(`${sig.fromMemberId}:${existingIn.callId}`);
              pendingInboundIceRef.current.delete(existingIn.callId);
              try {
                existingIn.pc.close();
              } catch {
                // ignore
              }
            }

            const pc = new RTCPeerConnection(getRtcConfiguration());
            const inEntry: InboundPeerEntry = {
              pc,
              callId: sig.callId,
              disconnectTimer: null,
              createdAt: Date.now(),
            };
            inboundPeersRef.current.set(sig.fromMemberId, inEntry);
            setInboundStatus((prev) => ({
              ...prev,
              [sig.fromMemberId]: 'connecting',
            }));

            pc.ontrack = (ev) => {
              if (inboundPeersRef.current.get(sig.fromMemberId)?.callId !== sig.callId) {
                return;
              }
              const stream = ev.streams[0] ?? new MediaStream([ev.track]);
              setRemoteStreams((prev) => ({
                ...prev,
                [sig.fromMemberId]: stream,
              }));
              setInboundStatus((prev) => ({
                ...prev,
                [sig.fromMemberId]: 'connected',
              }));
            };

            const batchKey = `${sig.fromMemberId}:${sig.callId}`;
            pc.onicecandidate = (ev) => {
              if (inboundPeersRef.current.get(sig.fromMemberId)?.callId !== sig.callId) {
                return;
              }
              if (ev.candidate) {
                iceBatcherRef.current?.push(batchKey, ev.candidate.toJSON());
              } else {
                iceBatcherRef.current?.flush(batchKey);
              }
            };

            pc.oniceconnectionstatechange = () => {
              const cur = inboundPeersRef.current.get(sig.fromMemberId);
              if (!cur || cur.callId !== sig.callId) return;
              const st = pc.iceConnectionState;
              if (st === 'connected' || st === 'completed') {
                if (cur.disconnectTimer !== null) {
                  window.clearTimeout(cur.disconnectTimer);
                  cur.disconnectTimer = null;
                }
                setInboundStatus((prev) => ({
                  ...prev,
                  [sig.fromMemberId]: 'connected',
                }));
              } else if (st === 'disconnected') {
                setInboundStatus((prev) => ({
                  ...prev,
                  [sig.fromMemberId]: 'reconnecting',
                }));
                if (cur.disconnectTimer === null) {
                  cur.disconnectTimer = window.setTimeout(() => {
                    cur.disconnectTimer = null;
                    if (
                      pc.iceConnectionState === 'disconnected' ||
                      pc.iceConnectionState === 'failed'
                    ) {
                      const activeRoom = roomRef.current;
                      if (activeRoom) {
                        void sendMicSignal({
                          callId: crypto.randomUUID(),
                          roomId: activeRoom.id,
                          toMemberId: sig.fromMemberId,
                          signalType: 'ring',
                          payload: { reason: 'recover' },
                        });
                      }
                    }
                  }, 3200);
                }
              } else if (st === 'failed') {
                setInboundStatus((prev) => ({
                  ...prev,
                  [sig.fromMemberId]: 'reconnecting',
                }));
                const activeRoom = roomRef.current;
                if (activeRoom) {
                  void sendMicSignal({
                    callId: crypto.randomUUID(),
                    roomId: activeRoom.id,
                    toMemberId: sig.fromMemberId,
                    signalType: 'ring',
                    payload: { reason: 'recover' },
                  });
                }
              }
            };

            await pc.setRemoteDescription(
              new RTCSessionDescription(
                sig.payloadJson.sdp as RTCSessionDescriptionInit
              )
            );
            if (inboundPeersRef.current.get(sig.fromMemberId)?.callId !== sig.callId) {
              pc.close();
              return;
            }
            await flushIceQueue(pendingInboundIceRef.current, sig.callId, pc);

            const answer = await pc.createAnswer();
            const optimizedAnswer: RTCSessionDescriptionInit = {
              type: answer.type,
              sdp: optimizeOpusSdp(answer.sdp),
            };
            await pc.setLocalDescription(optimizedAnswer);
            if (inboundPeersRef.current.get(sig.fromMemberId)?.callId !== sig.callId) {
              pc.close();
              return;
            }
            await sendMicSignal({
              callId: sig.callId,
              roomId: currentRoom.id,
              toMemberId: sig.fromMemberId,
              signalType: 'answer',
              payload: { sdp: pc.localDescription?.toJSON() },
            });
            return;
          }

          // 3) 'answer' from a listener -> ONLY matches outboundPeersRef[fromMemberId]
          if (sig.signalType === 'answer' && sig.payloadJson.sdp) {
            if (!myHeldMicRef.current) return;
            const outEntry = outboundPeersRef.current.get(sig.fromMemberId);
            if (!outEntry || outEntry.callId !== sig.callId) return;
            if (!outEntry.pc.currentRemoteDescription) {
              await outEntry.pc.setRemoteDescription(
                new RTCSessionDescription(
                  sig.payloadJson.sdp as RTCSessionDescriptionInit
                )
              );
              await flushIceQueue(
                pendingOutboundIceRef.current,
                sig.callId,
                outEntry.pc
              );
            }
            return;
          }

          // 4) 'ice' (supports both batched candidates[] and legacy single candidate)
          if (sig.signalType === 'ice') {
            const candidates = extractIceCandidatesFromPayload(sig.payloadJson);
            if (candidates.length === 0) return;

            const outEntry = outboundPeersRef.current.get(sig.fromMemberId);
            if (outEntry && outEntry.callId === sig.callId) {
              if (outEntry.pc.remoteDescription) {
                for (const cand of candidates) {
                  await outEntry.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
                }
              } else {
                const q = pendingOutboundIceRef.current.get(sig.callId) ?? [];
                q.push(...candidates);
                pendingOutboundIceRef.current.set(sig.callId, q);
              }
              return;
            }

            const inEntry = inboundPeersRef.current.get(sig.fromMemberId);
            if (inEntry && inEntry.callId === sig.callId) {
              if (inEntry.pc.remoteDescription) {
                for (const cand of candidates) {
                  await inEntry.pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
                }
              } else {
                const q = pendingInboundIceRef.current.get(sig.callId) ?? [];
                q.push(...candidates);
                pendingInboundIceRef.current.set(sig.callId, q);
              }
              return;
            }

            // ICE may arrive slightly before its offer/answer -> queue by callId
            const q = pendingInboundIceRef.current.get(sig.callId) ?? [];
            q.push(...candidates);
            pendingInboundIceRef.current.set(sig.callId, q);
            return;
          }

          // 5) 'hangup' -> closes ONLY the matching inbound stream (never kills our outbound broadcast!)
          if (sig.signalType === 'hangup') {
            const inEntry = inboundPeersRef.current.get(sig.fromMemberId);
            if (inEntry && inEntry.callId === sig.callId) {
              closeInboundPeer(sig.fromMemberId);
            }
          }
        })
        .catch(() => {
          // keep signal queue alive on transient WebRTC errors
        });
    }
  }, [
    incomingMicSignals,
    connectOutboundToPeer,
    closeInboundPeer,
    flushIceQueue,
    sendMicSignal,
  ]);

  // Real-Time Synchronized Voice Activity Detection (65ms RMS on BOTH local + remote streams!)
  useEffect(() => {
    const ctx = getSharedAudioContext();
    if (!ctx) return;

    const desiredStreams = new Map<number, MediaStream>();
    if (localStreamActive && localStreamRef.current) {
      desiredStreams.set(viewer.memberId, localStreamRef.current);
    }
    for (const [idStr, stream] of Object.entries(remoteStreams)) {
      const id = Number(idStr);
      if (Number.isFinite(id) && id > 0 && stream) {
        desiredStreams.set(id, stream);
      }
    }

    // Remove obsolete analyzers
    for (const [memberId, node] of vadNodesRef.current.entries()) {
      const targetStream = desiredStreams.get(memberId);
      if (!targetStream || targetStream !== node.stream) {
        try {
          node.source.disconnect();
          node.analyser.disconnect();
        } catch {
          // ignore
        }
        vadNodesRef.current.delete(memberId);
      }
    }

    // Attach analyzers for new streams (connected ONLY to AnalyserNode, never to speakers -> zero echo!)
    for (const [memberId, stream] of desiredStreams.entries()) {
      if (vadNodesRef.current.has(memberId)) continue;
      if (stream.getAudioTracks().length === 0) continue;
      try {
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        analyser.smoothingTimeConstant = 0.25;
        source.connect(analyser);
        vadNodesRef.current.set(memberId, {
          stream,
          source,
          analyser,
          buf: new Uint8Array(new ArrayBuffer(analyser.fftSize)),
          lastLoudAt: 0,
          speaking: false,
        });
      } catch {
        // ignore streams that fail WebAudio attachment
      }
    }
  }, [localStreamActive, remoteStreams, viewer.memberId]);

  useEffect(() => {
    if (!room?.voiceEnabled) return;

    const syncLocalSpeakingToServer = (isSpeaking: boolean) => {
      const held = myHeldMicRef.current;
      const activeRoom = roomRef.current;
      if (!held || !activeRoom) return;
      if (lastServerSpeakingSentRef.current === isSpeaking) return;

      if (serverSpeakingTimerRef.current !== null) {
        window.clearTimeout(serverSpeakingTimerRef.current);
      }
      const delay = isSpeaking ? 80 : 280;
      serverSpeakingTimerRef.current = window.setTimeout(() => {
        serverSpeakingTimerRef.current = null;
        const latestHeld = myHeldMicRef.current;
        const latestRoom = roomRef.current;
        if (!latestHeld || !latestRoom) return;
        lastServerSpeakingSentRef.current = isSpeaking;
        void fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/mic`, {
          method: 'POST',
          headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
          body: JSON.stringify({
            action: 'speaking',
            roomId: latestRoom.id,
            slotIndex: latestHeld.slotIndex,
            isSpeaking,
          }),
        }).catch(() => {});
      }, delay);
    };

    const interval = window.setInterval(() => {
      if (vadNodesRef.current.size === 0) return;
      const ctx = getSharedAudioContext();
      const running = Boolean(ctx && ctx.state === 'running');
      setAudioCtxRunning((prev) => (prev === running ? prev : running));
      if (!running || !ctx) return;

      const now = Date.now();
      let changed = false;
      const updates: Record<number, boolean> = {};

      for (const [memberId, node] of vadNodesRef.current.entries()) {
        const slot = micsRef.current.find((m) => m.holderMemberId === memberId);
        const isMuted =
          Boolean(slot?.isMutedByMod) ||
          (memberId === viewer.memberId && selfMutedRef.current);

        let nextSpeaking = node.speaking;
        if (isMuted) {
          nextSpeaking = false;
          node.lastLoudAt = 0;
        } else {
          const rms = computeTimeDomainRms(node.analyser, node.buf);
          if (rms >= VAD_ATTACK_RMS) {
            node.lastLoudAt = now;
            nextSpeaking = true;
          } else if (node.speaking && rms < VAD_RELEASE_RMS && now - node.lastLoudAt > VAD_HOLD_MS) {
            nextSpeaking = false;
          }
        }

        if (nextSpeaking !== node.speaking) {
          node.speaking = nextSpeaking;
          changed = true;
          updates[memberId] = nextSpeaking;
          if (memberId === viewer.memberId) {
            syncLocalSpeakingToServer(nextSpeaking);
          }
        }
      }

      if (changed) {
        setLiveSpeakingMap((prev) => ({ ...prev, ...updates }));
      }
    }, VAD_TICK_MS);

    return () => {
      window.clearInterval(interval);
    };
  }, [room?.id, room?.voiceEnabled, slug, viewer.memberId]);

  async function postMicAction(payload: Record<string, unknown>) {
    const res = await fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/mic`, {
      method: 'POST',
      headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify(payload),
    });
    const data = (await res.json().catch(() => ({}))) as {
      error?: string;
      mics?: RoomMicDTO[];
    };
    if (!res.ok) {
      setStatusNotice(data.error || 'تعذر تنفيذ إجراء المايك');
      return false;
    }
    if (Array.isArray(data.mics) && onMicsUpdated) {
      onMicsUpdated(data.mics);
    }
    await onRefreshMics();
    return true;
  }

  async function handleClaimMic(slotIndex: number) {
    if (!room) return;
    // Unlock WebAudio & remote playback inside the synchronous user tap gesture!
    unlockSharedAudioContext();
    setAudioUnlockNeeded(false);
    setAudioPlayTrigger((n) => n + 1);

    setStatusNotice(null);
    setBusySlot(slotIndex);
    try {
      // If switching from another mic slot, stop old outbound stream first (keep inbound alive!)
      if (localStreamRef.current) {
        cleanupOutboundOnly(true);
      }

      const ok = await postMicAction({
        action: 'claim',
        roomId: room.id,
        slotIndex,
      });
      if (!ok) return;

      myHeldMicRef.current = {
        id: slotIndex,
        roomId: room.id,
        slotIndex,
        holderMemberId: viewer.memberId,
        holderNickname: viewer.nickname,
        holderDecoratedNick: viewer.decoratedNick,
        holderAvatarMediaId: viewer.avatarMediaId,
        holderNickColor: viewer.nickColor,
        isMutedByMod: false,
        isSpeaking: false,
        updatedAt: new Date().toISOString(),
      };
      wasHoldingMicRef.current = true;
      lastClaimedAtRef.current = Date.now();
      setSelfMuted(false);

      if (typeof navigator !== 'undefined' && typeof navigator.mediaDevices?.getUserMedia === 'function') {
        try {
          const stream = await acquireVoiceAudioStream(false);
          if (!myHeldMicRef.current) {
            stream.getTracks().forEach((t) => t.stop());
            return;
          }
          localStreamRef.current = stream;
          setLocalStreamActive(true);
          unlockSharedAudioContext();

          // Connect outbound sendonly audio to all active mic holders + room listeners
          // without ever closing or interrupting our existing inbound remote streams!
          const otherHolders = micsRef.current
            .map((m) => m.holderMemberId)
            .filter(
              (id): id is number => id !== null && id !== viewer.memberId
            );
          const roomListenerIds = roomOccupants
            .filter(
              (m) =>
                m.id !== viewer.memberId &&
                m.currentRoomId === room.id &&
                !m.isStealth
            )
            .map((m) => m.id);
          const targetPeerIds = Array.from(
            new Set([...otherHolders, ...roomListenerIds])
          ).slice(0, MAX_OUTBOUND_PEERS);

          await Promise.all(
            targetPeerIds.map((targetId) => connectOutboundToPeer(targetId, 0))
          );

          // Fast catch-up sync shortly after sending offers so answers arrive rapidly
          window.setTimeout(() => {
            void onRefreshMics();
          }, 450);
        } catch {
          setStatusNotice(
            'تم حجز المايك، لكن تعذر الوصول إلى الميكروفون في هذا المتصفح'
          );
        }
      }
    } finally {
      setBusySlot(null);
    }
  }

  async function handleLeaveMic(slotIndex: number) {
    if (!room) return;
    setBusySlot(slotIndex);
    myHeldMicRef.current = null;
    wasHoldingMicRef.current = false;
    try {
      // Tear down ONLY my outbound mic broadcast — keep hearing all other speakers cleanly!
      cleanupOutboundOnly(true);
      await postMicAction({
        action: 'leave',
        roomId: room.id,
        slotIndex,
      });
    } finally {
      setBusySlot(null);
    }
  }

  const roomMaxMics = Math.max(0, Math.min(10, Number(room?.maxMics ?? 5)));
  const showVoiceMics = Boolean(room && room.voiceEnabled && roomMaxMics > 0);
  const showWatchControls = Boolean(
    room && (canHostWatchParty || activeRoomWatchSession)
  );

  if (!room || (!showVoiceMics && !showWatchControls)) {
    return null;
  }

  const slotIndices = showVoiceMics
    ? Array.from({ length: roomMaxMics }, (_, i) => i)
    : [];
  const orderedSlots = slotIndices.map(
    (idx) =>
      mics.find((m) => m.slotIndex === idx) ?? {
        id: idx,
        roomId: room.id,
        slotIndex: idx,
        holderMemberId: null,
        holderNickname: null,
        holderDecoratedNick: null,
        holderAvatarMediaId: null,
        holderNickColor: null,
        isMutedByMod: false,
        isSpeaking: false,
        updatedAt: '',
      }
  );

  const occupiedCount = orderedSlots.filter((s) => s.holderMemberId !== null).length;

  return (
    <section
      data-testid="room-mic-stage"
      className={`shrink-0 border-b px-2.5 ${collapsed ? 'py-1' : 'py-1.5'} ${
        isClassic
          ? 'border-slate-800 bg-[#0d1016]'
          : 'border-white/10 bg-slate-900'
      }`}
    >
      <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar">
        {/* Compact inline collapse/count pill on the EXACT same single row (saves an entire header line!) */}
        {showVoiceMics && onToggleCollapse && (
          <button
            type="button"
            data-testid="mobile-mics-toggle-btn"
            onClick={onToggleCollapse}
            title={collapsed ? 'إظهار المايكات الصوتية' : 'إخفاء المايكات لتوسيع الدردشة'}
            className={`shrink-0 inline-flex items-center gap-1 rounded-xl border px-2 font-extrabold transition ${
              collapsed
                ? 'h-7 border-amber-400/40 bg-slate-800/90 text-[11px] text-amber-200 hover:bg-slate-700'
                : 'h-11 flex-col justify-center gap-0.5 border-white/15 bg-slate-800/80 text-[10px] text-slate-200 hover:bg-slate-700'
            }`}
          >
            <span className="inline-flex items-center gap-0.5">
              <Mic className="h-3 w-3 text-rose-400" />
              <span>
                {occupiedCount}/{orderedSlots.length}
              </span>
            </span>
            {collapsed ? (
              <ChevronDown className="h-3 w-3 text-amber-300" />
            ) : (
              <ChevronUp className="h-3 w-3 text-slate-400" />
            )}
          </button>
        )}

        {/* Speaker Mute/Unmute Tile */}
        {showVoiceMics && !collapsed && (
          <button
            id="muteall"
            type="button"
            onClick={() => {
              unlockSharedAudioContext();
              setAudioUnlockNeeded(false);
              setMuteAllLocal((v) => {
                const next = !v;
                if (!next) {
                  setAudioPlayTrigger((n) => n + 1);
                }
                return next;
              });
            }}
            title={muteAllLocal ? 'إلغاء كتم السماع' : 'كتم جميع المايكات'}
            aria-label={muteAllLocal ? 'إلغاء كتم السماع' : 'كتم الكل'}
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border font-bold shadow-sm transition active:scale-95 ${
              muteAllLocal
                ? 'border-rose-400/60 bg-rose-600 text-white hover:bg-rose-500'
                : 'border-emerald-400/60 bg-emerald-500 text-slate-950 hover:bg-emerald-400'
            }`}
          >
            {muteAllLocal ? (
              <VolumeX className="h-5 w-5" />
            ) : (
              <Volume2 className="h-5 w-5" />
            )}
          </button>
        )}

        {/* One-tap Audio Unlock Banner when mobile browser blocks autoplay */}
        {audioUnlockNeeded && !muteAllLocal && (
          <button
            type="button"
            onClick={() => {
              unlockSharedAudioContext();
              setAudioUnlockNeeded(false);
              setAudioPlayTrigger((n) => n + 1);
            }}
            className="shrink-0 inline-flex items-center gap-1 rounded-xl border border-amber-400 bg-amber-500 px-2.5 py-2 text-[11px] font-extrabold text-slate-950 shadow animate-pulse"
          >
            <Volume2 className="h-3.5 w-3.5" />
            <span>اضغط لتفعيل الصوت</span>
          </button>
        )}

        {/* 5 Crisp Top Mic Tiles (hidden cleanly when collapsed, while keeping Live Watch button accessible!) */}
        {!collapsed && (
        <div className="flex items-center gap-1.5">
          {orderedSlots.map((slot) => {
            const isOccupied = slot.holderMemberId !== null;
            const isMine = slot.holderMemberId === viewer.memberId;
            const holderId = slot.holderMemberId;
            const isEffectiveMuted = slot.isMutedByMod || (isMine && selfMuted);

            // Real-time 65ms VAD locked directly to live local/remote audio streams
            // (gracefully falls back to server slot.isSpeaking until AudioContext is running)
            const hasLiveAudioVad =
              audioCtxRunning &&
              holderId !== null &&
              (isMine ? localStreamActive : Boolean(remoteStreams[holderId]));
            const speakingActive = isEffectiveMuted
              ? false
              : hasLiveAudioVad && holderId !== null
                ? Boolean(liveSpeakingMap[holderId])
                : slot.isSpeaking;

            const remoteConn =
              !isMine && holderId !== null ? inboundStatus[holderId] : undefined;

            return (
              <div
                key={slot.slotIndex}
                id={`mic${slot.slotIndex}`}
                data-testid={`mic-slot-${slot.slotIndex}`}
                className={`relative flex h-11 shrink-0 items-center rounded-xl border transition-all duration-150 ${
                  !isOccupied
                    ? isClassic
                      ? 'w-11 sm:w-12 justify-center border-slate-300 bg-white text-slate-900 hover:bg-slate-100 shadow-sm'
                      : 'w-11 sm:w-12 justify-center border-white/15 bg-slate-800/90 text-slate-100 hover:border-amber-400/60 hover:bg-slate-800 shadow-sm'
                    : speakingActive
                      ? 'gap-1.5 px-2 border-emerald-400 bg-emerald-950/95 text-white ring-2 ring-emerald-400/70 shadow-md shadow-emerald-500/25'
                      : 'gap-1.5 px-2 border-amber-400/60 bg-slate-950 text-white shadow-sm'
                }`}
              >
                {!isOccupied ? (
                  <button
                    type="button"
                    disabled={busySlot === slot.slotIndex}
                    onClick={() => handleClaimMic(slot.slotIndex)}
                    className="flex h-full w-full items-center justify-center focus:outline-none disabled:opacity-50"
                    title={`استلام مايك ${slot.slotIndex + 1}`}
                    aria-label={`مايك ${slot.slotIndex + 1}`}
                  >
                    <Mic
                      className={`h-5 w-5 ${
                        isClassic ? 'text-slate-900' : 'text-amber-300'
                      }`}
                    />
                    <span
                      className={`absolute bottom-0.5 right-1 text-[9px] font-extrabold leading-none ${
                        isClassic ? 'text-slate-500' : 'text-slate-400'
                      }`}
                    >
                      <span className="sr-only">مايك </span>
                      {slot.slotIndex + 1}
                    </span>
                  </button>
                ) : (
                  <>
                    <div className="relative shrink-0">
                      {slot.holderAvatarMediaId ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={`/api/t/${slug}/media/${slot.holderAvatarMediaId}`}
                          alt={slot.holderNickname || 'mic'}
                          className={`h-7 w-7 rounded-lg object-cover border transition ${
                            speakingActive
                              ? 'border-emerald-400 ring-2 ring-emerald-400/60'
                              : 'border-white/20'
                          }`}
                        />
                      ) : (
                        <span
                          className={`flex h-7 w-7 items-center justify-center rounded-lg text-[11px] font-extrabold text-white transition ${
                            speakingActive ? 'ring-2 ring-emerald-400/80' : ''
                          }`}
                          style={{ backgroundColor: slot.holderNickColor || '#d97706' }}
                        >
                          {(slot.holderNickname || '؟').slice(0, 1)}
                        </span>
                      )}
                      {speakingActive ? (
                        <span className="absolute -top-0.5 -right-0.5 h-2.5 w-2.5 rounded-full bg-emerald-400 ring-2 ring-slate-950 animate-ping" />
                      ) : remoteConn === 'connected' ? (
                        <span
                          className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-emerald-400/85 ring-1 ring-slate-950"
                          title="الصوت متصل"
                        />
                      ) : remoteConn === 'reconnecting' ? (
                        <span
                          className="absolute -top-0.5 -right-0.5 h-2 w-2 rounded-full bg-amber-400 ring-1 ring-slate-950 animate-pulse"
                          title="جاري إعادة ربط الصوت..."
                        />
                      ) : null}
                    </div>

                    <div className="flex flex-col min-w-0 leading-tight">
                      <span
                        className="max-w-20 truncate text-[11px] font-extrabold"
                        style={{ color: slot.holderNickColor || '#ffffff' }}
                      >
                        {slot.holderDecoratedNick || slot.holderNickname}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 text-[9px] font-semibold ${
                          isEffectiveMuted
                            ? 'text-rose-300'
                            : speakingActive
                              ? 'text-emerald-300'
                              : remoteConn === 'reconnecting'
                                ? 'text-amber-300'
                                : 'text-slate-400'
                        }`}
                      >
                        {slot.isMutedByMod ? (
                          'مكتوم'
                        ) : isMine && selfMuted ? (
                          'صامت'
                        ) : speakingActive ? (
                          <>
                            <Radio className="h-2.5 w-2.5 animate-pulse" />
                            <span>يتحدث الآن</span>
                          </>
                        ) : remoteConn === 'reconnecting' ? (
                          'إعادة ربط...'
                        ) : (
                          `مايك ${slot.slotIndex + 1}`
                        )}
                      </span>
                    </div>

                    {isMine && (
                      <div className="flex items-center gap-0.5">
                        {!slot.isMutedByMod && (
                          <button
                            type="button"
                            onClick={() => {
                              unlockSharedAudioContext();
                              setSelfMuted((v) => !v);
                            }}
                            className={`rounded-lg p-1 transition ${
                              selfMuted
                                ? 'bg-amber-500/25 text-amber-300 hover:bg-amber-500/35'
                                : 'bg-white/10 text-slate-200 hover:bg-white/20'
                            }`}
                            title={selfMuted ? 'فتح الميكروفون' : 'كتم ميكروفونك مؤقتاً'}
                          >
                            {selfMuted ? (
                              <MicOff className="h-3.5 w-3.5" />
                            ) : (
                              <Mic className="h-3.5 w-3.5" />
                            )}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleLeaveMic(slot.slotIndex)}
                          className="rounded-lg bg-rose-500/20 p-1 text-rose-300 hover:bg-rose-500/35"
                          title="ترك المايك"
                        >
                          <PhoneOff className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    )}

                    {canControlMics && !isMine && (
                      <div className="flex items-center gap-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            postMicAction({
                              action: slot.isMutedByMod ? 'mod_unmute' : 'mod_mute',
                              roomId: room.id,
                              slotIndex: slot.slotIndex,
                            })
                          }
                          className="rounded-lg p-1 text-amber-300 hover:bg-amber-500/20"
                          title={slot.isMutedByMod ? 'فك كتم المايك' : 'كتم المايك'}
                        >
                          {slot.isMutedByMod ? (
                            <Mic className="h-3.5 w-3.5" />
                          ) : (
                            <MicOff className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            postMicAction({
                              action: 'mod_pull',
                              roomId: room.id,
                              slotIndex: slot.slotIndex,
                            })
                          }
                          className="rounded-lg bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold text-rose-300 hover:bg-rose-500/35"
                          title="سحب المايك"
                        >
                          سحب
                        </button>
                      </div>
                    )}
                  </>
                )}
              </div>
            );
          })}
        </div>
        )}

        {/* Live Watch Party / Broadcast Controls right inside the Top Mic Bar */}
        {showWatchControls && (
          <div className="mr-auto flex shrink-0 items-center gap-1.5">
            {activeRoomWatchSession && onFocusWatchParty && (
              <button
                type="button"
                data-testid="micbar-live-watch-btn"
                onClick={() => onFocusWatchParty(activeRoomWatchSession.id)}
                className={`flex ${collapsed ? 'h-7 px-2 text-[10px]' : 'h-11 px-3 text-xs'} shrink-0 items-center gap-1.5 rounded-xl border border-rose-400/70 bg-gradient-to-l from-rose-600 to-amber-600 font-extrabold text-white shadow-md hover:opacity-95 transition active:scale-95`}
                title={`مشاهدة البث المباشر: ${activeRoomWatchSession.mediaTitle}`}
              >
                <span className="h-2 w-2 rounded-full bg-white animate-ping" />
                <Tv className={collapsed ? 'h-3.5 w-3.5 shrink-0' : 'h-4 w-4 shrink-0'} />
                <span className="max-w-[110px] sm:max-w-[160px] truncate">
                  بث مباشر: {activeRoomWatchSession.mediaTitle}
                </span>
              </button>
            )}
            {canHostWatchParty && onOpenWatchParty && (
              <button
                type="button"
                data-testid="micbar-start-watch-btn"
                onClick={onOpenWatchParty}
                className={`flex ${collapsed ? 'h-7 px-2 text-[10px]' : 'h-11 px-3 text-xs'} shrink-0 items-center gap-1.5 rounded-xl border border-amber-400/60 bg-amber-500/20 font-extrabold text-amber-200 hover:bg-amber-500/30 transition active:scale-95`}
                title="فتح استوديو البث المباشر والمشاهدة المشتركة للغرفة"
              >
                <Tv className={collapsed ? 'h-3.5 w-3.5 shrink-0 text-amber-300' : 'h-4 w-4 shrink-0 text-amber-300'} />
                <span>{activeRoomWatchSession ? 'تغيير البث' : 'بث مباشر'}</span>
              </button>
            )}
          </div>
        )}
      </div>

      {statusNotice && (
        <p className="mt-1 text-[11px] text-amber-300">{statusNotice}</p>
      )}

      {/* Visually-hidden (never display:none!) remote audio players with mobile autoplay recovery */}
      {Object.entries(remoteStreams).map(([memberId, stream]) => (
        <RemoteMicAudio
          key={memberId}
          stream={stream}
          muted={muteAllLocal}
          playTrigger={audioPlayTrigger}
          onAutoplayBlocked={() => setAudioUnlockNeeded(true)}
        />
      ))}
    </section>
  );
}

function RemoteMicAudio({
  stream,
  muted,
  playTrigger,
  onAutoplayBlocked,
}: {
  stream: MediaStream;
  muted: boolean;
  playTrigger: number;
  onAutoplayBlocked: () => void;
}) {
  const ref = useRef<HTMLAudioElement | null>(null);
  const onBlockedRef = useRef(onAutoplayBlocked);
  useEffect(() => {
    onBlockedRef.current = onAutoplayBlocked;
  }, [onAutoplayBlocked]);

  // Attach MediaStream ONLY when `stream` itself changes (never reset on mute toggle!)
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (el.srcObject !== stream) {
      el.srcObject = stream;
    }

    const tryPlay = () => {
      if (!el || el.muted) return;
      const p = el.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err: unknown) => {
          const name = err instanceof Error ? err.name : '';
          if (name === 'NotAllowedError') {
            onBlockedRef.current();
          }
        });
      }
    };

    tryPlay();

    // Automatically resume playback if a mobile track briefly unmutes after ICE recovery
    const tracks = stream.getAudioTracks();
    for (const track of tracks) {
      track.addEventListener('unmute', tryPlay);
    }
    stream.addEventListener('addtrack', tryPlay);

    return () => {
      for (const track of tracks) {
        track.removeEventListener('unmute', tryPlay);
      }
      stream.removeEventListener('addtrack', tryPlay);
    };
  }, [stream]);

  // Update muted flag independently without resetting srcObject
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    el.muted = muted;
    if (!muted) {
      el.volume = 1.0;
      const p = el.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err: unknown) => {
          const name = err instanceof Error ? err.name : '';
          if (name === 'NotAllowedError') {
            onBlockedRef.current();
          }
        });
      }
    }
  }, [muted, playTrigger]);

  return (
    <audio
      ref={ref}
      autoPlay
      playsInline
      className="sr-only"
    />
  );
}

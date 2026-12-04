'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Maximize2,
  Mic,
  MicOff,
  Minimize2,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
  Volume2,
} from 'lucide-react';
import { buildTenantFetchHeaders } from './fingerprint';
import {
  IceCandidateBatcher,
  acquireVoiceAudioStream,
  extractIceCandidatesFromPayload,
  getRtcConfiguration,
  optimizeOpusSdp,
  tuneAudioSender,
  unlockSharedAudioContext,
} from './webrtc-utils';
import type { ChatMemberDTO, WebRtcSignalDTO } from './types';

export interface ActiveCallSession {
  callId: string;
  peerMemberId: number;
  peerNickname: string;
  callMode: 'audio' | 'video';
  direction: 'outgoing' | 'incoming';
  status: 'ringing' | 'connecting' | 'connected' | 'ended';
}

interface WebRtcCallModalProps {
  slug: string;
  selfMemberId: number;
  incomingSignals: WebRtcSignalDTO[];
  outgoingRequest: { target: ChatMemberDTO; mode: 'audio' | 'video' } | null;
  onClearOutgoing: () => void;
}

export function WebRtcCallModal({
  slug,
  incomingSignals,
  outgoingRequest,
  onClearOutgoing,
}: WebRtcCallModalProps) {
  const [call, setCall] = useState<ActiveCallSession | null>(null);
  const [micMuted, setMicMuted] = useState(false);
  const [camOff, setCamOff] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [reconnecting, setReconnecting] = useState(false);
  const [audioUnlockNeeded, setAudioUnlockNeeded] = useState(false);
  const [minimized, setMinimized] = useState(true);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const processedSignalIdRef = useRef<number>(0);
  const signalQueueRef = useRef<Promise<void>>(Promise.resolve());
  const activeCallIdRef = useRef<string | null>(null);
  const callRef = useRef<ActiveCallSession | null>(null);
  const disconnectTimerRef = useRef<number | null>(null);
  const iceRestartCountRef = useRef<number>(0);
  const iceBatcherRef = useRef<IceCandidateBatcher | null>(null);

  function updateCallSession(next: ActiveCallSession | null) {
    activeCallIdRef.current = next?.callId ?? null;
    callRef.current = next;
    setCall(next);
  }

  function cleanupCallMedia() {
    if (disconnectTimerRef.current !== null) {
      window.clearTimeout(disconnectTimerRef.current);
      disconnectTimerRef.current = null;
    }
    iceRestartCountRef.current = 0;
    iceBatcherRef.current?.clear();
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.onicecandidate = null;
      pcRef.current.oniceconnectionstatechange = null;
      pcRef.current.onconnectionstatechange = null;
      pcRef.current.ontrack = null;
      pcRef.current.close();
      pcRef.current = null;
    }
    remoteStreamRef.current = null;
    pendingIceRef.current = [];
    setReconnecting(false);
    setAudioUnlockNeeded(false);
  }

  useEffect(() => {
    return () => {
      activeCallIdRef.current = null;
      callRef.current = null;
      cleanupCallMedia();
    };
  }, []);

  async function sendSignal(params: {
    callId: string;
    toMemberId: number;
    callMode: 'audio' | 'video';
    signalType: 'ring' | 'offer' | 'answer' | 'ice' | 'accept' | 'reject' | 'hangup';
    payload?: Record<string, unknown>;
  }) {
    await fetch(`/api/t/${encodeURIComponent(slug)}/webrtc/signal`, {
      method: 'POST',
      headers: buildTenantFetchHeaders({ 'content-type': 'application/json' }),
      body: JSON.stringify({
        callId: params.callId,
        toMemberId: params.toMemberId,
        callMode: params.callMode,
        signalType: params.signalType,
        payload: params.payload ?? {},
      }),
    });
  }

  useEffect(() => {
    const batcher = new IceCandidateBatcher((key, candidates) => {
      // key format: `${callId}|${peerId}|${mode}`
      const [callId, peerIdStr, modeStr] = key.split('|');
      const peerId = Number(peerIdStr);
      const callMode: 'audio' | 'video' = modeStr === 'video' ? 'video' : 'audio';
      if (!callId || activeCallIdRef.current !== callId || !Number.isFinite(peerId)) {
        return;
      }
      void sendSignal({
        callId,
        toMemberId: peerId,
        callMode,
        signalType: 'ice',
        payload: { candidates },
      }).catch(() => {});
    }, 140);
    iceBatcherRef.current = batcher;
    return () => {
      batcher.clear();
      iceBatcherRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [slug]);

  function tryPlayRemoteMedia() {
    if (remoteAudioRef.current && remoteAudioRef.current.srcObject) {
      remoteAudioRef.current.muted = false;
      remoteAudioRef.current.volume = 1.0;
      const p = remoteAudioRef.current.play();
      if (p && typeof p.catch === 'function') {
        p.catch((err: unknown) => {
          const name = err instanceof Error ? err.name : '';
          if (name === 'NotAllowedError') {
            setAudioUnlockNeeded(true);
          }
        });
      }
    }
    if (remoteVideoRef.current && remoteVideoRef.current.srcObject) {
      const p = remoteVideoRef.current.play();
      if (p && typeof p.catch === 'function') {
        p.catch(() => {});
      }
    }
  }

  async function acquireMedia(
    mode: 'audio' | 'video',
    expectedCallId: string
  ): Promise<MediaStream | null> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('تعذر الوصول إلى الميكروفون أو الكاميرا في هذا المتصفح');
      return null;
    }
    try {
      const stream = await acquireVoiceAudioStream(mode === 'video');
      if (activeCallIdRef.current !== expectedCallId) {
        stream.getTracks().forEach((t) => t.stop());
        return null;
      }
      localStreamRef.current = stream;
      if (localVideoRef.current && mode === 'video') {
        localVideoRef.current.srcObject = stream;
      }
      return stream;
    } catch {
      if (activeCallIdRef.current !== expectedCallId) {
        return null;
      }
      if (mode === 'video') {
        try {
          const audioOnly = await acquireVoiceAudioStream(false);
          if (activeCallIdRef.current !== expectedCallId) {
            audioOnly.getTracks().forEach((t) => t.stop());
            return null;
          }
          localStreamRef.current = audioOnly;
          setErrorMsg('تعذر تشغيل الكاميرا — تم المتابعة بالصوت فقط');
          return audioOnly;
        } catch {
          setErrorMsg('تعذر الوصول إلى الميكروفون أو الكاميرا');
          return null;
        }
      }
      setErrorMsg('تعذر الوصول إلى الميكروفون');
      return null;
    }
  }

  function createPeerConnection(
    callId: string,
    peerMemberId: number,
    callMode: 'audio' | 'video'
  ): RTCPeerConnection {
    const pc = new RTCPeerConnection(getRtcConfiguration());
    pcRef.current = pc;

    if (localStreamRef.current) {
      localStreamRef.current
        .getTracks()
        .forEach((t) => pc.addTrack(t, localStreamRef.current!));
      void tuneAudioSender(pc);
    }

    pc.ontrack = (ev) => {
      const stream = ev.streams[0] ?? new MediaStream([ev.track]);
      remoteStreamRef.current = stream;
      if (remoteVideoRef.current && callMode === 'video') {
        remoteVideoRef.current.srcObject = stream;
      }
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = stream;
      }
      tryPlayRemoteMedia();
      ev.track.addEventListener('unmute', tryPlayRemoteMedia);
    };

    const batchKey = `${callId}|${peerMemberId}|${callMode}`;
    pc.onicecandidate = (ev) => {
      if (activeCallIdRef.current !== callId) return;
      if (ev.candidate) {
        iceBatcherRef.current?.push(batchKey, ev.candidate.toJSON());
      } else {
        iceBatcherRef.current?.flush(batchKey);
      }
    };

    const attemptIceRestart = async () => {
      if (activeCallIdRef.current !== callId) return;
      if (callRef.current?.direction !== 'outgoing') return;
      if (iceRestartCountRef.current >= 3) return;
      iceRestartCountRef.current += 1;
      try {
        const offer = await pc.createOffer({ iceRestart: true });
        if (activeCallIdRef.current !== callId) return;
        await pc.setLocalDescription({
          type: offer.type,
          sdp: optimizeOpusSdp(offer.sdp),
        });
        if (activeCallIdRef.current !== callId) return;
        await sendSignal({
          callId,
          toMemberId: peerMemberId,
          callMode,
          signalType: 'offer',
          payload: { sdp: pc.localDescription?.toJSON() },
        });
      } catch {
        // ignore transient restart failure
      }
    };

    pc.oniceconnectionstatechange = () => {
      if (activeCallIdRef.current !== callId) return;
      const st = pc.iceConnectionState;
      if (st === 'connected' || st === 'completed') {
        iceRestartCountRef.current = 0;
        setReconnecting(false);
        if (disconnectTimerRef.current !== null) {
          window.clearTimeout(disconnectTimerRef.current);
          disconnectTimerRef.current = null;
        }
        tryPlayRemoteMedia();
      } else if (st === 'disconnected') {
        setReconnecting(true);
        if (disconnectTimerRef.current === null) {
          disconnectTimerRef.current = window.setTimeout(() => {
            disconnectTimerRef.current = null;
            if (
              pc.iceConnectionState === 'disconnected' ||
              pc.iceConnectionState === 'failed'
            ) {
              void attemptIceRestart();
            }
          }, 3500);
        }
      } else if (st === 'failed') {
        setReconnecting(true);
        void attemptIceRestart();
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected' && activeCallIdRef.current === callId) {
        setReconnecting(false);
        setCall((prev) => {
          if (!prev || prev.callId !== callId) return prev;
          const next = { ...prev, status: 'connected' as const };
          callRef.current = next;
          return next;
        });
        tryPlayRemoteMedia();
      }
    };

    return pc;
  }

  // Handle outgoing call request from parent
  useEffect(() => {
    if (!outgoingRequest) return;
    unlockSharedAudioContext();
    const { target, mode } = outgoingRequest;
    if (activeCallIdRef.current) {
      cleanupCallMedia();
    }
    const callId = crypto.randomUUID();

    void (async () => {
      setErrorMsg(null);
      setElapsedSec(0);
      setMicMuted(false);
      setCamOff(false);
      setReconnecting(false);
      setAudioUnlockNeeded(false);
      // Voice calls start compact/floating immediately so user can browse chat & switch rooms;
      // video calls start expanded (still non-blocking) with 1-tap PiP minimize.
      setMinimized(mode === 'audio');
      updateCallSession({
        callId,
        peerMemberId: target.id,
        peerNickname: target.decoratedNick,
        callMode: mode,
        direction: 'outgoing',
        status: 'ringing',
      });
      await acquireMedia(mode, callId);
      if (activeCallIdRef.current !== callId) {
        onClearOutgoing();
        return;
      }
      await sendSignal({
        callId,
        toMemberId: target.id,
        callMode: mode,
        signalType: 'ring',
      });
      onClearOutgoing();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [outgoingRequest]);

  // Call duration timer
  useEffect(() => {
    if (!call || call.status !== 'connected') return;
    const timer = window.setInterval(() => {
      setElapsedSec((s) => s + 1);
    }, 1000);
    return () => window.clearInterval(timer);
  }, [call]);

  // Ensure local/remote streams attach reliably once <video> / <audio> elements mount
  useEffect(() => {
    if (
      call?.callMode === 'video' &&
      localVideoRef.current &&
      localStreamRef.current &&
      localVideoRef.current.srcObject !== localStreamRef.current
    ) {
      localVideoRef.current.srcObject = localStreamRef.current;
    }
    if (
      call?.callMode === 'video' &&
      remoteVideoRef.current &&
      remoteStreamRef.current &&
      remoteVideoRef.current.srcObject !== remoteStreamRef.current
    ) {
      remoteVideoRef.current.srcObject = remoteStreamRef.current;
      tryPlayRemoteMedia();
    }
    if (
      remoteAudioRef.current &&
      remoteStreamRef.current &&
      remoteAudioRef.current.srcObject !== remoteStreamRef.current
    ) {
      remoteAudioRef.current.srcObject = remoteStreamRef.current;
      tryPlayRemoteMedia();
    }
  }, [call?.callMode, call?.status, minimized]);

  // Process incoming 1-on-1 WebRTC signals
  useEffect(() => {
    const newSignals = incomingSignals.filter(
      (s) => s.callMode !== 'mic' && s.id > processedSignalIdRef.current
    );
    if (newSignals.length === 0) return;

    for (const sig of newSignals) {
      processedSignalIdRef.current = Math.max(processedSignalIdRef.current, sig.id);
      const mode: 'audio' | 'video' = sig.callMode === 'video' ? 'video' : 'audio';

      signalQueueRef.current = signalQueueRef.current
        .then(async () => {
          if (sig.signalType === 'ring') {
            if (activeCallIdRef.current && activeCallIdRef.current !== sig.callId) {
              await sendSignal({
                callId: sig.callId,
                toMemberId: sig.fromMemberId,
                callMode: mode,
                signalType: 'reject',
              }).catch(() => {});
              return;
            }
            setErrorMsg(null);
            setElapsedSec(0);
            setMicMuted(false);
            setCamOff(false);
            setReconnecting(false);
            setAudioUnlockNeeded(false);
            setMinimized(mode === 'audio');
            updateCallSession({
              callId: sig.callId,
              peerMemberId: sig.fromMemberId,
              peerNickname: sig.fromNickname || `عضو #${sig.fromMemberId}`,
              callMode: mode,
              direction: 'incoming',
              status: 'ringing',
            });
            return;
          }

          if (!activeCallIdRef.current || sig.callId !== activeCallIdRef.current) {
            return;
          }

          if (sig.signalType === 'accept') {
            if (callRef.current?.direction !== 'outgoing') {
              return;
            }
            updateCallSession({
              ...callRef.current,
              status: 'connecting',
            });
            const pc = createPeerConnection(sig.callId, sig.fromMemberId, mode);
            const offer = await pc.createOffer();
            if (activeCallIdRef.current !== sig.callId) return;
            await pc.setLocalDescription({
              type: offer.type,
              sdp: optimizeOpusSdp(offer.sdp),
            });
            if (activeCallIdRef.current !== sig.callId) return;
            await sendSignal({
              callId: sig.callId,
              toMemberId: sig.fromMemberId,
              callMode: mode,
              signalType: 'offer',
              payload: { sdp: pc.localDescription?.toJSON() },
            });
            return;
          }

          if (sig.signalType === 'offer' && sig.payloadJson.sdp) {
            const currentCall = callRef.current;
            if (
              !currentCall ||
              (currentCall.direction === 'incoming' && currentCall.status === 'ringing')
            ) {
              return;
            }
            const pc =
              pcRef.current ??
              createPeerConnection(sig.callId, sig.fromMemberId, mode);
            await pc.setRemoteDescription(
              new RTCSessionDescription(
                sig.payloadJson.sdp as RTCSessionDescriptionInit
              )
            );
            if (activeCallIdRef.current !== sig.callId) return;
            while (pendingIceRef.current.length > 0) {
              const cand = pendingIceRef.current.shift();
              if (cand) {
                await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
              }
            }
            const answer = await pc.createAnswer();
            if (activeCallIdRef.current !== sig.callId) return;
            await pc.setLocalDescription({
              type: answer.type,
              sdp: optimizeOpusSdp(answer.sdp),
            });
            if (activeCallIdRef.current !== sig.callId) return;
            await sendSignal({
              callId: sig.callId,
              toMemberId: sig.fromMemberId,
              callMode: mode,
              signalType: 'answer',
              payload: { sdp: pc.localDescription?.toJSON() },
            });
            if (activeCallIdRef.current === sig.callId && callRef.current) {
              updateCallSession({
                ...callRef.current,
                status: 'connected',
              });
            }
            return;
          }

          if (sig.signalType === 'answer' && sig.payloadJson.sdp) {
            const pc = pcRef.current;
            if (pc) {
              await pc.setRemoteDescription(
                new RTCSessionDescription(
                  sig.payloadJson.sdp as RTCSessionDescriptionInit
                )
              );
              if (activeCallIdRef.current !== sig.callId) return;
              while (pendingIceRef.current.length > 0) {
                const cand = pendingIceRef.current.shift();
                if (cand) {
                  await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
                }
              }
              if (activeCallIdRef.current === sig.callId && callRef.current) {
                updateCallSession({
                  ...callRef.current,
                  status: 'connected',
                });
              }
            }
            return;
          }

          if (sig.signalType === 'ice') {
            const candidates = extractIceCandidatesFromPayload(sig.payloadJson);
            if (candidates.length === 0) return;
            const pc = pcRef.current;
            if (pc && pc.remoteDescription) {
              for (const cand of candidates) {
                await pc.addIceCandidate(new RTCIceCandidate(cand)).catch(() => {});
              }
            } else {
              pendingIceRef.current.push(...candidates);
            }
            return;
          }

          if (sig.signalType === 'reject' || sig.signalType === 'hangup') {
            cleanupCallMedia();
            updateCallSession(null);
          }
        })
        .catch(() => {
          // keep signal queue alive on transient RTCPeerConnection errors
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingSignals]);

  async function handleAccept() {
    unlockSharedAudioContext();
    const active = callRef.current ?? call;
    if (!active) return;
    const callId = active.callId;
    updateCallSession({ ...active, status: 'connecting' });
    await acquireMedia(active.callMode, callId);
    if (activeCallIdRef.current !== callId) {
      return;
    }
    createPeerConnection(callId, active.peerMemberId, active.callMode);
    await sendSignal({
      callId,
      toMemberId: active.peerMemberId,
      callMode: active.callMode,
      signalType: 'accept',
    });
  }

  async function handleRejectOrHangup() {
    const active = callRef.current ?? call;
    if (!active) return;
    const signalType =
      active.direction === 'incoming' && active.status === 'ringing'
        ? 'reject'
        : 'hangup';
    cleanupCallMedia();
    updateCallSession(null);
    await sendSignal({
      callId: active.callId,
      toMemberId: active.peerMemberId,
      callMode: active.callMode,
      signalType,
    }).catch(() => {});
  }

  function toggleMute() {
    const next = !micMuted;
    setMicMuted(next);
    if (localStreamRef.current) {
      localStreamRef.current.getAudioTracks().forEach((t) => {
        t.enabled = !next;
      });
    }
  }

  function toggleCamera() {
    const next = !camOff;
    setCamOff(next);
    if (localStreamRef.current) {
      localStreamRef.current.getVideoTracks().forEach((t) => {
        t.enabled = !next;
      });
    }
  }

  if (!call) return null;

  const mm = String(Math.floor(elapsedSec / 60)).padStart(2, '0');
  const ss = String(elapsedSec % 60).padStart(2, '0');

  const statusLabel = reconnecting
    ? 'جاري إعادة ربط الصوت...'
    : call.status === 'ringing'
      ? call.direction === 'incoming'
        ? 'مكالمة واردة...'
        : 'جاري الرنين...'
      : call.status === 'connecting'
        ? 'جاري الاتصال...'
        : `${mm}:${ss}`;

  const isIncomingRinging =
    call.direction === 'incoming' && call.status === 'ringing';

  return (
    <div
      className={`fixed top-[60px] z-[78] pointer-events-none flex px-2.5 ${
        minimized && call.callMode === 'video'
          ? 'left-0 justify-start'
          : 'inset-x-0 justify-center'
      }`}
    >
      {/* Audio element stays permanently mounted across minimize/expand so sound never cuts! */}
      <audio ref={remoteAudioRef} autoPlay playsInline className="sr-only" />

      {minimized ? (
        /* Compact Non-Blocking Floating Bar (Voice) / Mini PiP Card (Video) */
        <div
          data-testid="webrtc-call-modal"
          className={`pointer-events-auto rounded-2xl border shadow-2xl overflow-hidden ${
            call.status === 'connected'
              ? 'border-emerald-400/50 bg-slate-900/95'
              : 'border-amber-400/50 bg-slate-900/95'
          } ${call.callMode === 'video' ? 'w-64 sm:w-72' : 'w-full max-w-md'}`}
        >
          {call.callMode === 'video' && (
            <div className="relative h-28 w-full bg-black">
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className="h-full w-full object-cover"
              />
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className="absolute bottom-1.5 right-1.5 h-11 w-16 rounded-lg border border-white/25 bg-slate-950 object-cover shadow"
              />
            </div>
          )}

          <div className="flex items-center justify-between gap-2 px-3 py-2">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                  reconnecting
                    ? 'bg-amber-400 animate-ping'
                    : call.status === 'connected'
                      ? 'bg-emerald-400 animate-pulse'
                      : 'bg-amber-400 animate-pulse'
                }`}
              />
              <div className="min-w-0 text-right leading-tight">
                <div className="flex items-center gap-1.5">
                  <span className="truncate text-xs font-extrabold text-white">
                    {call.peerNickname}
                  </span>
                  <span className="shrink-0 rounded bg-white/10 px-1.5 py-0.5 text-[9px] font-bold text-amber-300">
                    {call.callMode === 'video' ? 'مكالمة فيديو' : 'اتصال صوتي'}
                  </span>
                </div>
                <p className="mt-0.5 text-[10px] font-semibold text-emerald-300 truncate">
                  {statusLabel}
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              {isIncomingRinging ? (
                <>
                  <button
                    type="button"
                    onClick={handleAccept}
                    className="inline-flex items-center gap-1 rounded-full bg-emerald-600 px-3 py-1.5 text-[11px] font-bold text-white shadow hover:bg-emerald-500"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    <span>قبول</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleRejectOrHangup}
                    className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white shadow hover:bg-rose-500"
                  >
                    <PhoneOff className="h-3.5 w-3.5" />
                    <span>رفض</span>
                  </button>
                </>
              ) : (
                <>
                  <button
                    type="button"
                    onClick={toggleMute}
                    title={micMuted ? 'إلغاء كتم المايك' : 'كتم المايك'}
                    className={`rounded-full p-2 border transition ${
                      micMuted
                        ? 'border-rose-500/50 bg-rose-500/20 text-rose-300'
                        : 'border-white/15 bg-slate-800 text-white hover:bg-slate-700'
                    }`}
                  >
                    {micMuted ? <MicOff className="h-3.5 w-3.5" /> : <Mic className="h-3.5 w-3.5" />}
                  </button>

                  {call.callMode === 'video' && (
                    <button
                      type="button"
                      onClick={toggleCamera}
                      title={camOff ? 'تشغيل الكاميرا' : 'إيقاف الكاميرا'}
                      className={`rounded-full p-2 border transition ${
                        camOff
                          ? 'border-rose-500/50 bg-rose-500/20 text-rose-300'
                          : 'border-white/15 bg-slate-800 text-white hover:bg-slate-700'
                      }`}
                    >
                      {camOff ? <VideoOff className="h-3.5 w-3.5" /> : <Video className="h-3.5 w-3.5" />}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setMinimized(false)}
                    title="توسيع نافذة المكالمة"
                    className="rounded-full border border-white/15 bg-slate-800 p-2 text-slate-200 hover:bg-slate-700"
                  >
                    <Maximize2 className="h-3.5 w-3.5" />
                  </button>

                  <button
                    type="button"
                    onClick={handleRejectOrHangup}
                    className="inline-flex items-center gap-1 rounded-full bg-rose-600 px-3 py-1.5 text-[11px] font-bold text-white shadow hover:bg-rose-500"
                  >
                    <PhoneOff className="h-3.5 w-3.5" />
                    <span>إنهاء</span>
                  </button>
                </>
              )}
            </div>
          </div>

          {audioUnlockNeeded && (
            <div className="border-t border-white/10 bg-amber-500/15 px-3 py-1.5 text-center">
              <button
                type="button"
                onClick={() => {
                  unlockSharedAudioContext();
                  setAudioUnlockNeeded(false);
                  tryPlayRemoteMedia();
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-amber-500 px-3 py-1 text-[11px] font-extrabold text-slate-950 animate-pulse"
              >
                <Volume2 className="h-3.5 w-3.5" />
                <span>اضغط لتفعيل الصوت</span>
              </button>
            </div>
          )}

          {errorMsg && (
            <p className="border-t border-white/10 bg-amber-950/70 px-3 py-1 text-center text-[11px] text-amber-200">
              {errorMsg}
            </p>
          )}
        </div>
      ) : (
        /* Expanded Floating Card (still non-blocking outside the card + 1-tap minimize!) */
        <div
          data-testid="webrtc-call-modal"
          className="pointer-events-auto w-full max-w-sm rounded-3xl border border-white/15 bg-slate-900 p-4 text-center shadow-2xl"
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-[11px] font-semibold text-amber-300">
              {call.callMode === 'video' ? 'مكالمة فيديو' : 'اتصال صوتي'}
            </span>
            <button
              type="button"
              onClick={() => setMinimized(true)}
              title="تصغير للتصفح والكتابة في الشات"
              className="inline-flex items-center gap-1 rounded-lg border border-white/15 bg-slate-800 px-2 py-1 text-[10px] font-bold text-slate-200 hover:bg-slate-700"
            >
              <Minimize2 className="h-3 w-3" />
              <span>تصغير للتصفح</span>
            </button>
          </div>

          <h3 className="text-base font-extrabold text-white">{call.peerNickname}</h3>
          <p className="mt-0.5 text-xs text-emerald-300 font-semibold">{statusLabel}</p>

          {audioUnlockNeeded && (
            <button
              type="button"
              onClick={() => {
                unlockSharedAudioContext();
                setAudioUnlockNeeded(false);
                tryPlayRemoteMedia();
              }}
              className="mt-2.5 inline-flex items-center gap-1.5 rounded-xl bg-amber-500 px-3.5 py-1.5 text-xs font-extrabold text-slate-950 animate-pulse"
            >
              <Volume2 className="h-4 w-4" />
              <span>اضغط لتفعيل الصوت</span>
            </button>
          )}

          {errorMsg && (
            <p className="mt-2 rounded-lg bg-amber-950/60 px-3 py-1.5 text-xs text-amber-200">
              {errorMsg}
            </p>
          )}

          {call.callMode === 'video' && (
            <div className="mt-3 grid grid-cols-2 gap-2">
              <video
                ref={remoteVideoRef}
                autoPlay
                playsInline
                className="aspect-video w-full rounded-xl bg-black object-cover"
              />
              <video
                ref={localVideoRef}
                autoPlay
                playsInline
                muted
                className="aspect-video w-full rounded-xl bg-slate-950 object-cover"
              />
            </div>
          )}

          <div className="mt-4 flex items-center justify-center gap-3">
            {isIncomingRinging ? (
              <>
                <button
                  type="button"
                  onClick={handleAccept}
                  className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-5 py-2 text-xs font-bold text-white shadow-lg hover:bg-emerald-500"
                >
                  <Phone className="h-4 w-4" />
                  <span>قبول</span>
                </button>
                <button
                  type="button"
                  onClick={handleRejectOrHangup}
                  className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-5 py-2 text-xs font-bold text-white shadow-lg hover:bg-rose-500"
                >
                  <PhoneOff className="h-4 w-4" />
                  <span>رفض</span>
                </button>
              </>
            ) : (
              <>
                <button
                  type="button"
                  onClick={toggleMute}
                  className={`rounded-full p-2.5 border transition ${
                    micMuted
                      ? 'border-rose-500/40 bg-rose-500/20 text-rose-300'
                      : 'border-white/15 bg-slate-800 text-white'
                  }`}
                >
                  {micMuted ? <MicOff className="h-4 w-4" /> : <Mic className="h-4 w-4" />}
                </button>

                {call.callMode === 'video' && (
                  <button
                    type="button"
                    onClick={toggleCamera}
                    className={`rounded-full p-2.5 border transition ${
                      camOff
                        ? 'border-rose-500/40 bg-rose-500/20 text-rose-300'
                        : 'border-white/15 bg-slate-800 text-white'
                    }`}
                  >
                    {camOff ? <VideoOff className="h-4 w-4" /> : <Video className="h-4 w-4" />}
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleRejectOrHangup}
                  className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-5 py-2 text-xs font-bold text-white shadow-lg hover:bg-rose-500"
                >
                  <PhoneOff className="h-4 w-4" />
                  <span>إنهاء</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

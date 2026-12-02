'use client';

import React, { useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  Phone,
  PhoneOff,
  Video,
  VideoOff,
} from 'lucide-react';
import { buildTenantFetchHeaders } from './fingerprint';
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

const RTC_CONFIG: RTCConfiguration = {
  iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
};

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

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);
  const processedSignalIdRef = useRef<number>(0);
  const signalQueueRef = useRef<Promise<void>>(Promise.resolve());

  function cleanupCallMedia() {
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((t) => t.stop());
      localStreamRef.current = null;
    }
    if (pcRef.current) {
      pcRef.current.close();
      pcRef.current = null;
    }
    remoteStreamRef.current = null;
    pendingIceRef.current = [];
  }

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

  async function acquireMedia(mode: 'audio' | 'video'): Promise<MediaStream | null> {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setErrorMsg('تعذر الوصول إلى الميكروفون أو الكاميرا في هذا المتصفح');
      return null;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: mode === 'video',
      });
      localStreamRef.current = stream;
      if (localVideoRef.current && mode === 'video') {
        localVideoRef.current.srcObject = stream;
      }
      return stream;
    } catch {
      if (mode === 'video') {
        try {
          const audioOnly = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: false,
          });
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
    const pc = new RTCPeerConnection(RTC_CONFIG);
    pcRef.current = pc;

    if (localStreamRef.current) {
      localStreamRef.current
        .getTracks()
        .forEach((t) => pc.addTrack(t, localStreamRef.current!));
    }

    pc.ontrack = (ev) => {
      const stream = ev.streams[0];
      if (!stream) return;
      remoteStreamRef.current = stream;
      if (remoteVideoRef.current && callMode === 'video') {
        remoteVideoRef.current.srcObject = stream;
      }
      if (remoteAudioRef.current) {
        remoteAudioRef.current.srcObject = stream;
      }
    };

    pc.onicecandidate = (ev) => {
      if (ev.candidate) {
        void sendSignal({
          callId,
          toMemberId: peerMemberId,
          callMode,
          signalType: 'ice',
          payload: { candidate: ev.candidate.toJSON() },
        });
      }
    };

    pc.onconnectionstatechange = () => {
      if (pc.connectionState === 'connected') {
        setCall((prev) => (prev ? { ...prev, status: 'connected' } : prev));
      }
    };

    return pc;
  }

  // Handle outgoing call request from parent
  useEffect(() => {
    if (!outgoingRequest) return;
    const { target, mode } = outgoingRequest;
    const callId = crypto.randomUUID();

    void (async () => {
      setErrorMsg(null);
      setElapsedSec(0);
      setMicMuted(false);
      setCamOff(false);
      setCall({
        callId,
        peerMemberId: target.id,
        peerNickname: target.decoratedNick,
        callMode: mode,
        direction: 'outgoing',
        status: 'ringing',
      });
      await acquireMedia(mode);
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
    }
    if (
      remoteAudioRef.current &&
      remoteStreamRef.current &&
      remoteAudioRef.current.srcObject !== remoteStreamRef.current
    ) {
      remoteAudioRef.current.srcObject = remoteStreamRef.current;
    }
  }, [call?.callMode, call?.status]);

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
            setErrorMsg(null);
            setElapsedSec(0);
            setCall({
              callId: sig.callId,
              peerMemberId: sig.fromMemberId,
              peerNickname: sig.fromNickname || `عضو #${sig.fromMemberId}`,
              callMode: mode,
              direction: 'incoming',
              status: 'ringing',
            });
            return;
          }

          if (sig.signalType === 'accept') {
            setCall((prev) =>
              prev && prev.callId === sig.callId
                ? { ...prev, status: 'connecting' }
                : prev
            );
            const pc = createPeerConnection(sig.callId, sig.fromMemberId, mode);
            const offer = await pc.createOffer();
            await pc.setLocalDescription(offer);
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
            const pc =
              pcRef.current ??
              createPeerConnection(sig.callId, sig.fromMemberId, mode);
            await pc.setRemoteDescription(
              new RTCSessionDescription(
                sig.payloadJson.sdp as RTCSessionDescriptionInit
              )
            );
            while (pendingIceRef.current.length > 0) {
              const cand = pendingIceRef.current.shift();
              if (cand) await pc.addIceCandidate(new RTCIceCandidate(cand));
            }
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await sendSignal({
              callId: sig.callId,
              toMemberId: sig.fromMemberId,
              callMode: mode,
              signalType: 'answer',
              payload: { sdp: pc.localDescription?.toJSON() },
            });
            setCall((prev) =>
              prev && prev.callId === sig.callId
                ? { ...prev, status: 'connected' }
                : prev
            );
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
              while (pendingIceRef.current.length > 0) {
                const cand = pendingIceRef.current.shift();
                if (cand) await pc.addIceCandidate(new RTCIceCandidate(cand));
              }
              setCall((prev) =>
                prev && prev.callId === sig.callId
                  ? { ...prev, status: 'connected' }
                  : prev
              );
            }
            return;
          }

          if (sig.signalType === 'ice' && sig.payloadJson.candidate) {
            const cand = sig.payloadJson.candidate as RTCIceCandidateInit;
            const pc = pcRef.current;
            if (pc && pc.remoteDescription) {
              await pc.addIceCandidate(new RTCIceCandidate(cand));
            } else {
              pendingIceRef.current.push(cand);
            }
            return;
          }

          if (sig.signalType === 'reject' || sig.signalType === 'hangup') {
            cleanupCallMedia();
            setCall(null);
          }
        })
        .catch(() => {
          // keep signal queue alive on transient RTCPeerConnection errors
        });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [incomingSignals]);

  async function handleAccept() {
    if (!call) return;
    setCall({ ...call, status: 'connecting' });
    await acquireMedia(call.callMode);
    createPeerConnection(call.callId, call.peerMemberId, call.callMode);
    await sendSignal({
      callId: call.callId,
      toMemberId: call.peerMemberId,
      callMode: call.callMode,
      signalType: 'accept',
    });
  }

  async function handleRejectOrHangup() {
    if (!call) return;
    const signalType =
      call.direction === 'incoming' && call.status === 'ringing'
        ? 'reject'
        : 'hangup';
    await sendSignal({
      callId: call.callId,
      toMemberId: call.peerMemberId,
      callMode: call.callMode,
      signalType,
    }).catch(() => {});
    cleanupCallMedia();
    setCall(null);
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

  return (
    <div
      data-testid="webrtc-call-modal"
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4"
    >
      <div className="w-full max-w-md rounded-3xl border border-white/15 bg-slate-900 p-6 text-center shadow-2xl">
        <p className="text-xs font-semibold text-amber-300 mb-1">
          {call.callMode === 'video' ? 'مكالمة فيديو' : 'اتصال صوتي'}
        </p>
        <h3 className="text-lg font-extrabold text-white">{call.peerNickname}</h3>
        <p className="mt-1 text-xs text-slate-400">
          {call.status === 'ringing'
            ? call.direction === 'incoming'
              ? 'مكالمة واردة...'
              : 'جاري الرنين...'
            : call.status === 'connecting'
            ? 'جاري الاتصال...'
            : `${mm}:${ss}`}
        </p>

        {errorMsg && (
          <p className="mt-2 rounded-lg bg-amber-950/60 px-3 py-1.5 text-xs text-amber-200">
            {errorMsg}
          </p>
        )}

        {call.callMode === 'video' && (
          <div className="mt-4 grid grid-cols-2 gap-2">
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

        <audio ref={remoteAudioRef} autoPlay playsInline className="hidden" />

        <div className="mt-6 flex items-center justify-center gap-3">
          {call.direction === 'incoming' && call.status === 'ringing' ? (
            <>
              <button
                type="button"
                onClick={handleAccept}
                className="inline-flex items-center gap-1.5 rounded-full bg-emerald-600 px-5 py-2.5 text-xs font-bold text-white shadow-lg hover:bg-emerald-500"
              >
                <Phone className="h-4 w-4" />
                <span>قبول</span>
              </button>
              <button
                type="button"
                onClick={handleRejectOrHangup}
                className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-5 py-2.5 text-xs font-bold text-white shadow-lg hover:bg-rose-500"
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
                className={`rounded-full p-3 border transition ${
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
                  className={`rounded-full p-3 border transition ${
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
                className="inline-flex items-center gap-1.5 rounded-full bg-rose-600 px-5 py-2.5 text-xs font-bold text-white shadow-lg hover:bg-rose-500"
              >
                <PhoneOff className="h-4 w-4" />
                <span>إنهاء</span>
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
